import { joinHello } from "./lobby.js";
import { MatchReportGate } from "./online-results.js";
import { RoomScene } from "./room-scene.js";
import { modeAdapter } from "./content-adapters.js";
import { roundRules } from "./round-hud.js";

export function friendlyError(error) {
  const text = String(error?.message || error || "").trim();
  return !text || /^(failed to fetch|load failed|networkerror|fetch failed|the operation was aborted)/i.test(text)
    ? "无法连接到联机服务器，请检查网络后重试。" : text;
}

// Own the complete lifetime of a join, including auth, transport and the
// first usable room. Only its owner may publish success or restore the menu.
export class RoomSession {
  constructor({ net, engine, account, onlineKills, loading, getMap, config, authorize, createUI, timeout = 45000 }) {
    Object.assign(this, { net, engine, account, onlineKills, loading, config, authorize, timeout });
    this.phase = "idle";
    this.recovering = false;
    const ui = this.ui = createUI(this);
    this.reports = new MatchReportGate();
    const syncRoom = () => {
      if (this.scene.ready && !this.recovering) this.setup?.resolve();
      ui.render();
    };
    this.scene = new RoomScene({
      net, engine, loading, getMap, catalog: options => ui.catalog(options),
      onReady: syncRoom,
      onError: error => this.fail(Error("地图资源加载失败：" + error.message)),
    });
    net.addEventListener("event", ({ detail }) => this.event(detail));
    net.addEventListener("snapshot", ({ detail }) => this.snapshot(detail));
    net.addEventListener("interrupted", () => {
      if (!this.accepting) return;
      this.recovering = true;
      this.scene.baseline();
      loading.hide();
      if (this.inMatch) engine.pause();
      ui.render();
    });
    net.addEventListener("recovered", () => {
      if (!this.accepting) return;
      this.recovering = false;
      syncRoom();
    });
    net.addEventListener("status", ({ detail }) => {
      if (!this.accepting) return;
      ui.status(detail);
      if (loading.active && loading.value < 10) loading.update(loading.value, detail);
    });
    net.addEventListener("error", ({ detail }) => {
      if (this.accepting) ui.error(friendlyError(detail));
    });
    net.addEventListener("disconnected", ({ detail }) => this.fail(Error(detail)));
  }
  get room() { return this.scene.room; }
  get busy() { return this.phase === "joining" || this.phase === "leaving"; }
  get accepting() { return this.phase === "joining" || this.phase === "joined"; }
  get inMatch() { return this.room?.phase === "live" || this.room?.phase === "countdown"; }
  get current() { return this.room?.players.find(p => p.id === this.net.id); }
  get canStart() {
    return this.phase === "joined" && !this.recovering && !!this.net.writer && this.scene.ready &&
      !!this.room && !this.inMatch && this.current?.id === this.room.host;
  }

  async join(mode, roomID, deploying = mode === "quick") {
    if (this.phase !== "idle") return;
    const { ui, net, engine, account, loading } = this;
    const { signal } = this.controller = new AbortController();
    this.phase = "joining";
    ui.busy();
    ui.status("正在连接战场…");
    let timer;
    try {
      net.checkSupport();
      if (deploying && (!account.isToy || account.state.authenticated)) engine.prepareDeployment();
      const uid = await this.authorize();
      signal.throwIfAborted();
      const listed = mode === "listed";
      const names = ui.selection();
      loading.begin(listed ? "正在获取房间地图" : names.mapName, listed ? "" : names.modeName);
      if (deploying && !engine.deploymentRequested) engine.prepareDeployment();
      const [config, catalog] = await Promise.all([this.config(), ui.catalog()]);
      signal.throwIfAborted();
      const selected = ui.selection();
      const selection = listed ? {} : { mapId: selected.mapId, modeId: selected.modeId || catalog.defaultMode };
      if (!listed && !catalog.maps.some(map => map.id === selection.mapId && map.modes.includes(selection.modeId)))
        throw Error("所选地图与模式当前不可用，请重新选择。");
      await engine.enter(engine.ctx.settings.primary, signal, ui.entryPage);
      const primary = engine.primary ?? engine.ctx.settings.primary;
      signal.throwIfAborted();
      const setup = new Promise((resolve, reject) => { this.setup = { resolve, reject }; });
      setup.catch(() => {});
      const hello = joinHello(mode, account.playerName, roomID, selection, { uid });
      hello.sceneSync = true;
      hello.primary = primary;
      Object.assign(hello, engine.joinBuilds(primary));
      if (!listed) hello.difficulty = selected.difficulty;
      await net.connect(hello, config);
      signal.throwIfAborted();
      timer = setTimeout(() => this.setup?.reject(Error("等待地图与房间状态超时，请重试。")), this.timeout);
      await setup;
      signal.throwIfAborted();
      clearTimeout(timer);
      if (listed && engine.deploymentRequested && !this.inMatch) engine.cancelDeployment();
      const initial = engine.loadoutCommand(engine.primary ?? primary);
      await net.send(initial);
      signal.throwIfAborted();
      engine.loadoutKey = JSON.stringify(initial);
      engine.primary = initial.weapon ?? primary;
      this.phase = "joined";
      this.lastRosterAt = 0;
      ui.joined();
      ui.render();
    } catch (error) {
      if (!signal.aborted) await this.leave(error);
    } finally {
      clearTimeout(timer);
      if (!signal.aborted) this.setup = null;
    }
  }
  fail(error) {
    if (!this.accepting) return;
    if (this.phase === "joining" && this.setup) this.setup.reject(error);
    else void this.leave(error);
  }
  leave(error) {
    if (this.phase === "leaving") return this.closing;
    if (this.phase === "idle") return Promise.resolve();
    this.phase = "leaving";
    this.controller.abort();
    this.setup?.reject(new DOMException("已取消进入战场", "AbortError"));
    this.setup = null;
    this.loading.hide();
    this.engine.cancelDeployment();
    this.scene.cancel();
    this.ui.busy();
    this.closing = this.close(error);
    return this.closing;
  }
  async close(error) {
    try {
      await this.net.leave();
    } finally {
      this.onlineKills.reset();
      this.reports.reset();
      void this.account.flush();
      this.scene.reset();
      this.engine.exit();
      this.engine.loadoutKey = null;
      this.recovering = false;
      this.phase = "idle";
      this.ui.left(error && friendlyError(error));
    }
  }
  async command(value) {
    if (!this.accepting) return;
    const owner = this.controller;
    try { await this.net.send(value); }
    catch (error) {
      if (!owner.signal.aborted) this.commandError(error);
    }
  }
  commandError(error) {
    this.loading.hide();
    if (!this.engine.roundStarted) this.engine.cancelDeployment();
    this.ui.error(friendlyError(error));
  }
  start() {
    if (!this.canStart) return;
    this.engine.prepareDeployment();
    this.loading.begin(this.room.mapName || this.room.mapId, this.room.modeName || this.room.modeId);
    this.loading.update(94, "正在等待服务器开战");
    void this.command({ type: "start" });
  }
  event(e) {
    if (!this.accepting) return;
    const { engine, net, scene, ui, loading } = this;
    if (e.type === "round-start" || e.type === "welcome") scene.baseline();
    engine.event(e);
    const adapter = modeAdapter(e.modeAdapter || this.room?.modeAdapter);
    const coop = adapter?.cooperative || ui.isCoop(e.modeId) || ui.isCoop(this.room?.modeId);
    const settlement = coop ? undefined : this.onlineKills.event(e, net.id);
    if (e.type === "error") return this.commandError(e.message);
    if (e.type === "welcome") ui.clearError();
    if (e.type !== "room") return;
    if (loading.active || (["live", "countdown"].includes(e.phase) && !engine.roundStarted))
      loading.begin(e.mapName || e.mapId, e.modeName || e.modeId);
    scene.update(e);
    ui.render();
    const me = this.current;
    if (!engine.active || !me || e.phase !== "over") return;
    const rules = roundRules(e, adapter);
    if (rules.matchFinished && !rules.matchFinished(e)) return;
    if (!this.reports.claim(e)) return;
    engine.ctx.match.scores = e.scores;
    engine.ctx.match.scoreLimit = e.scoreLimit || 40;
    for (const { id, name, team, kills, deaths, score } of e.players) {
      const actor = engine.actor(id);
      if (actor) Object.assign(actor, { name, team, kills, deaths, score });
    }
    const outcome = e.winner < 0 ? -1 : e.winner === me.team ? 0 : 1;
    engine.finishRound(outcome, settlement?.award, e.modeState);
  }
  snapshot(s) {
    if (!this.accepting) return;
    this.scene.snapshot(s);
    if (!this.scene.ready || !this.room) return;
    this.room.scores = s.scores;
    for (const p of s.players) {
      const member = this.engine.roster?.get(p.id);
      if (member) {
        member.kills = p.kills;
        member.deaths = p.deaths;
        member.score = p.score;
      }
    }
    const now = performance.now();
    if (now - this.lastRosterAt > 500) {
      this.lastRosterAt = now;
      this.ui.refreshRoster();
    }
  }
}
