import { joinHello } from "./lobby.js";
import { MatchReportGate } from "./online-results.js";
import { RoomScene } from "./room-scene.js";
import { modeAdapter } from "./content-capabilities.js";
import { roundRules } from "./round-hud.js";

const unavailableSelection = "所选地图与模式当前不可用，请重新选择。";
// Older servers identify a retired selection only by the hello rejection.
const legacySelectionErrors = new Set(["所选地图不可用", "所选模式不可用", "地图不支持所选模式"]);

export function friendlyError(error) {
  const text = String(error?.message || error || "").trim();
  return !text || /^(failed to fetch|load failed|networkerror|fetch failed|the operation was aborted)/i.test(text)
    ? "无法连接到联机服务器，请检查网络后重试。" : text;
}

// Own the complete lifetime of a join, including auth, transport and the
// first usable room. Only its owner may publish success or restore the menu.
export class RoomSession {
  constructor({ net, engine, account, onlineKills, loading, getMap, config, authorize, createUI, preparePresentation, timeout = 45000 }) {
    Object.assign(this, { net, engine, account, onlineKills, loading, config, authorize, timeout });
    this.phase = "idle";
    this.recovering = false;
    this.recoveries = 0;
    const ui = this.ui = createUI(this);
    this.reports = new MatchReportGate();
    const syncRoom = () => {
      if (this.scene.ready && !this.recovering) {
        // A slow mount applies its buffered snapshot just before onReady.
        engine.holdDeployment = false;
        if (this.pendingPrimary != null) this.updateLoadout(this.pendingPrimary);
        const setup = this.setup;
        this.setup = null;
        setup?.resolve();
      }
      ui.render();
    };
    this.scene = new RoomScene({
      net, engine, loading, getMap, preparePresentation, catalog: options => ui.catalog(options),
      onReady: syncRoom,
      onError: error => this.fail(Error("地图资源加载失败：" + error.message)),
    });
    net.addEventListener("event", ({ detail }) => this.event(detail));
    net.addEventListener("snapshot", ({ detail }) => this.snapshot(detail));
    net.addEventListener("interrupted", () => {
      if (!this.accepting) return;
      this.recoveries++;
      this.setRecovering(true);
      this.scene.baseline();
      loading.hide();
      // A state datagram can start the round before its reliable room event.
      if (this.inMatch || (engine.roundStarted && engine.game?.state === "playing")) {
        engine.holdDeployment = true;
        engine.pause();
      }
      ui.render();
    });
    net.addEventListener("recovered", () => {
      if (!this.accepting) return;
      this.setRecovering(false);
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
  setRecovering(active) {
    if (this.recovering === active) return;
    this.recovering = active;
    this.ui.recovery?.(active);
  }
  get connected() {
    // A writer exists before the resumed room and its first snapshot arrive.
    return this.phase === "joined" && !this.recovering && !!this.net.writer && this.scene.ready;
  }
  get canResume() { return this.connected && this.inMatch && this.engine.resumeReady !== false; }
  get canStart() {
    return this.connected && !!this.room && !this.inMatch && this.current?.id === this.room.host;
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
      // Catalog updates can move the highlighted card while login is pending.
      // A quick or create click belongs to the player's original selection.
      const listed = mode === "listed";
      const requested = ui.selection();
      if (deploying && (!account.isToy || account.state.authenticated)) engine.prepareDeployment();
      const uid = await this.authorize();
      signal.throwIfAborted();
      this.onlineKills.bindOwner?.(uid);
      // The display name, account and kit must describe the same join, even
      // if a platform callback switches users while map content is loading.
      const checkOwner = () => {
        signal.throwIfAborted();
        if (this.onlineKills.changedAccount) throw Error("登录账号已切换，请重新进入房间。");
      };
      loading.begin(listed ? "正在获取房间地图" : requested.mapName, listed ? "" : requested.modeName);
      if (deploying && !engine.deploymentRequested) engine.prepareDeployment();
      const [config, cached] = await Promise.all([this.config(), ui.catalog()]);
      checkOwner();
      // A removed playlist is rejected before the server sends a room event.
      // Refresh the picker here so the next click can use a current selection.
      let catalog = cached;
      if (config?.catalogRevision !== undefined && cached.catalogRevision !== config.catalogRevision) {
        catalog = await this.scene.refreshForJoin(config.catalogRevision, signal);
        checkOwner();
      }
      const selected = requested.mapId ? requested : ui.selection();
      const selection = listed ? {} : { mapId: selected.mapId, modeId: selected.modeId || catalog.defaultMode };
      if (!listed && !catalog.maps.some(map => map.id === selection.mapId && map.modes.includes(selection.modeId)))
        throw Error(unavailableSelection);
      await engine.enter(engine.ctx.settings.primary, signal, ui.entryPage);
      checkOwner();
      const primary = engine.primary ?? engine.ctx.settings.primary;
      const setup = new Promise((resolve, reject) => { this.setup = { resolve, reject }; });
      setup.catch(() => {});
      const hello = joinHello(mode, account.playerName, roomID, selection, { uid });
      hello.sceneSync = true;
      if (engine.roundStats === true) hello.roundStats = true;
      if (engine.actorGear === true) hello.actorGear = true;
      hello.primary = primary;
      Object.assign(hello, engine.joinBuilds(primary));
      if (!listed) hello.difficulty = selected.difficulty;
      try { await net.connect(hello, config); }
      catch (error) {
        if (listed || !config || config.catalogRevision !== undefined ||
            !error?.application || !legacySelectionErrors.has(error.message)) throw error;
        checkOwner();
        await ui.catalog({ force: true });
        throw Error(unavailableSelection);
      }
      signal.throwIfAborted();
      timer = setTimeout(() => this.setup?.reject(Error("等待地图与房间状态超时，请重试。")), this.timeout);
      await setup;
      checkOwner();
      clearTimeout(timer);
      if (listed && engine.deploymentRequested && !this.inMatch) engine.cancelDeployment();
      const initial = engine.loadoutCommand(engine.primary ?? primary);
      // A failed first equip may already have been delivered. If the
      // connection is resuming this seat, trust the restored slot and do
      // not tear down its retry loop or replay an uncertain command.
      const beforeWrite = this.recoveries;
      try { await net.send(initial); }
      catch (error) {
        if (signal.aborted || this.recoveries === beforeWrite && !this.recovering) throw error;
      }
      if (this.recovering) {
        timer = setTimeout(() => this.setup?.reject(Error("等待房间恢复超时，请重试。")), this.timeout);
        await new Promise((resolve, reject) => { this.setup = { resolve, reject }; });
      }
      checkOwner();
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
      this.engine.holdDeployment = false;
      this.engine.exit();
      this.engine.loadoutKey = this.pendingPrimary = null;
      this.setRecovering(false);
      this.phase = "idle";
      this.ui.left(error && friendlyError(error));
    }
  }
  // A new writer exists before a recovered connection has its seat back.
  // Keep only an explicit menu change while offline. Never resend a slot
  // change merely because an old seat (possibly used by a bot) resumed.
  updateLoadout(primary) {
    const { engine, net } = this;
    if (this.phase !== "joined" || !engine.active || !this.room || this.onlineKills.changedAccount) return;
    if (!this.connected || net.handshake) {
      this.pendingPrimary = primary;
      return;
    }
    this.pendingPrimary = null;
    const loadout = engine.loadoutCommand(primary);
    const key = JSON.stringify(loadout);
    if (key === engine.loadoutKey) return;
    engine.loadoutKey = key;
    engine.primary = engine.supportedPrimary(primary);
    if (!this.inMatch) {
      engine.previewLoadout?.(engine.primary);
      return this.command(loadout);
    }
    // Active lives keep both their reserve and magazine. The server applies
    // any changed parts on spawn, not on the next switch to a secondary.
    const { type, weapon, ...parts } = loadout;
    return this.command({ type: "loadout", ...parts });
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
    if (e.type === "round-end" && ((e.id != null && e.id !== net.id) ||
        (e.winner != null && ![-1, 0, 1].includes(e.winner)))) return;
    if (e.type === "round-start" || e.type === "welcome") scene.baseline(e.type);
    // Resume includes a fresh room, but doesn't replay missed round-starts.
    if (e.type === "room" && scene.awaitingRoom === "welcome" && this.room &&
        e.room === this.room.room && e.round > this.room.round)
      engine.resetRound({ resuming: true });
    engine.event(e);
    if (e.type === "actor-gear") return; // Visual state has no role in progression or settlement.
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
    if (!engine.active || (!me && !engine.presentResult) || e.phase !== "over") return;
    const rules = roundRules(e, adapter);
    if (rules.matchFinished && !rules.matchFinished(e)) return;
    if (!this.reports.claim(e)) return;
    if (engine.presentResult) {
      engine.presentResult(e, settlement);
      return;
    }
    engine.ctx.match.scores = e.scores;
    engine.ctx.match.scoreLimit = e.scoreLimit || 40;
    for (const { id, name, team, kills, deaths, score } of e.players) {
      const actor = engine.actor(id);
      if (actor) Object.assign(actor, { name, team, kills, deaths, score });
    }
    const outcome = e.winner < 0 ? -1 : e.winner === me.team ? 0 : 1;
    // Co-op has private shot counters but no PvP growth panel. Both belong
    // to the owner who joined this session, including in local training.
    engine.finishRound(outcome, settlement?.award, e.modeState, settlement?.score,
      coop ? undefined : this.onlineKills, this.onlineKills);
  }
  snapshot(s) {
    if (!this.accepting) return;
    if (!this.scene.snapshot(s)) return;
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
