import { readActorGear } from './actor-gear.js';
import { createOnlineKit } from './online-kit.js';
import { createOnlineLayer } from './online-layer.js';
import { createNetworkMatch } from './network-match.js';
import { networkMode } from './network-mode.js';
import { createNetworkReport } from './network-report.js';

// A map and its graphics outlive a round. Only the round owns prediction,
// HUD statistics and the frame loop. The connection, scene-ready handshake
// and progress ledger belong to RoomSession throughout, even after a resume.
const playing = phase => phase === 'countdown' || phase === 'live';
const factories = {
  layer: createOnlineLayer, match: createNetworkMatch,
  view: async options => (await import('./online-match-view.js')).createOnlineMatchView(options),
  report: createNetworkReport, mode: networkMode,
};

export class OnlineGame {
  constructor({ net, runtime, account, router, gate, getProgression, changedAccount, onError }, services = factories) {
    Object.assign(this, { net, runtime, account, router, getProgression, changedAccount, onError, services });
    this.ctx = runtime.ctx;
    this.game = runtime.game;
    this.kit = createOnlineKit({ runtime, gate });
    this.roundStats = true;
    this.actorGear = true;
    this.active = this.holdDeployment = this.deploymentRequested = false;
    this.stage = 'idle';
  }

  supportedPrimary(id) { return this.kit.supportedPrimary(id); }
  get primary() { return this.kit.supportedPrimary(); }
  set primary(id) { this.kit.select(id); }
  joinBuilds(id) { return this.kit.joinBuilds(id); }
  loadoutCommand(id) { return this.kit.loadoutCommand(id); }

  ensureLayer() {
    return this.layer ??= this.services.layer({ runtime: this.runtime, onPause: () => this.pause() });
  }
  prepareDeployment() {
    // Reserve the initiating gesture before authentication or scene loading.
    this.deploymentRequested = true;
    this.ensureLayer().capture();
  }
  cancelDeployment() {
    this.deploymentRequested = false;
    this.layer?.release();
  }
  enter(primary, signal) {
    signal.throwIfAborted();
    this.ensureLayer();
    this.primary = primary;
    this.active = true;
    this.stage = 'loading';
    document.body.classList.add('online-session');
    this.ctx.audio.init();
  }
  async prepareScene({ map, mode, mapData, signal, onProgress, onPresented }) {
    const adapter = this.services.mode(map, mode);
    const layer = this.ensureLayer();
    const owner = this.owner = { map, mode, mapData, adapter, signal, onPresented, layer };
    const fail = error => {
      if (this.owner === owner && !signal.aborted) this.onError(error);
    };
    const release = () => {
      if (this.owner !== owner) return;
      this.closeRound();
      this.owner = this.layer = null;
      try { owner.view?.dispose(); } finally { layer.dispose(); }
    };
    try {
      await layer.mount({ map, mode, adapter, signal });
      signal.throwIfAborted();
      const view = await this.services.view({
        runtime: this.runtime, router: this.router, root: layer.root, target: layer.target,
        layer: layer.layer, map, mode, adapter, signal, onProgress,
        onPause: () => this.pause(), onError: fail,
      });
      if (signal.aborted || this.owner !== owner) {
        view.dispose();
        throw signal.reason ?? new DOMException('已退出房间', 'AbortError');
      }
      owner.view = view;
      await this.models(this.kit.selection());
      signal.throwIfAborted();
      return release;
    } catch (error) {
      release();
      throw error;
    }
  }
  models(selection) {
    const owner = this.owner;
    const pair = selection.weapon === selection.slots.primary
      ? [selection.build, selection.partner.build] : [selection.partner.build, selection.build];
    const key = JSON.stringify([selection.slots.primary, ...pair]);
    if (owner.key === key) return owner.preparing;
    owner.key = key;
    // Serialize equipment changes. An older decode can neither finish last
    // nor install a borrowed model in the next room.
    const task = Promise.resolve(owner.preparing).then(async () => {
      if (owner.signal.aborted || owner.key !== key || owner !== this.owner) return;
      await owner.view.models(selection);
    });
    owner.preparing = task;
    return task;
  }

  event(e) {
    if (e.type === 'room') {
      // A late join can finish during the first map download. Pair the first
      // playable roster on each connection with the welcome that preceded it.
      if (!this.round && playing(e.phase) && e.room === this.welcome?.room &&
          e.players.some(p => p.id === this.net.id && !p.bot && p.connected !== false) &&
          (!this.pendingRound(e) || this.mounting.welcome !== this.welcome))
        this.mounting = { first: e, welcome: this.welcome };
      return; // RoomScene forwards the validated roster through setRoom.
    }
    if (e.type === 'actor-gear') {
      // Resolve ordered appearance updates even during the initial download.
      // A new room, round or connection must start with its own baseline.
      const target = this.mounting ?? this.round;
      if (!target || target.shown || (!this.mounting && !playing(this.room?.phase))) return;
      const gear = readActorGear(e, this.welcome?.room, target.first?.round ?? target.number, target.gear);
      if (!gear) return;
      target.gear = gear;
      if (target === this.round) this.owner.view.setActorGear(gear);
      return;
    }
    if (e.type === 'round-end' && !this.round && this.pendingRound(e))
      this.mounting.end ??= e;
    if (e.type === 'welcome') {
      this.lastSnapshot = null;
      // A fresh connection with only stock weapons sends no appearance event.
      if (this.mounting) this.mounting.gear = null;
      if (this.round) {
        this.round.nextRound = false;
        this.round.gear = null;
        this.owner.view.setActorGear(null);
      }
      // Only pass public match data to the frame loop. Transport tokens stay on net.
      this.welcome = { type: 'welcome', room: e.room, id: e.id, weapons: e.weapons,
        inputSeq: e.inputSeq, completedShots: e.completedShots };
      this.kit.receive(e);
      this.round?.match.event(this.welcome);
      return;
    }
    if (e.type === 'round-start') {
      this.lastSnapshot = null;
      this.starting = e;
      return;
    }
    if (e.type === 'loadout' && e.weapons && this.welcome) this.welcome.weapons = e.weapons;
    this.kit.receive(e);
    if (e.type === 'coop-state' && (!this.round || this.round.number !== e.round)) this.coop = e;
    this.round?.match.event(e);
  }
  pendingRound(e) {
    const first = this.mounting?.first;
    return first && e.round === first.round && (e.room == null || e.room === first.room) &&
      (e.mapId == null || e.mapId === first.mapId) && (e.mapVersion == null || e.mapVersion === first.mapVersion) &&
      (e.modeId == null || e.modeId === first.modeId);
  }
  resetRound() {
    this.mounting = null;
    this.closeRound();
    this.lastSnapshot = null;
  }
  setRoom(room) {
    const pending = this.pendingRound(room) ? this.mounting : null;
    this.mounting = null;
    this.room = room;
    this.roster = new Map(room.players.map(p => [p.id, p]));
    const nextRound = this.round && this.round.number !== room.round;
    if (nextRound) this.resetRound();
    if (this.round) {
      this.round.match.event(room);
      return;
    }
    // Content is now validated. If the player joined before a map finished
    // loading, bind the original seat and replay its terminal messages once.
    const finished = pending?.final && room.phase === 'over';
    if (!playing(room.phase) && !finished) {
      this.stage = 'lobby';
      return;
    }
    const match = this.openRound(finished ? pending.first : room, nextRound, pending?.welcome);
    if (pending?.gear && !finished) {
      this.round.gear = pending.gear;
      this.owner.view.setActorGear(pending.gear);
    }
    if (pending?.end) match.event(pending.end);
    // If we resumed straight into the result, the old live roster must not
    // consume the restored shot counts. The final roster may still be in flight.
    else if (pending && pending.welcome !== this.welcome) match.event(this.welcome);
    if (finished) {
      match.event(pending.final);
      this.presentResult(pending.final, pending.settlement);
    } else if (this.holdDeployment) this.pause();
  }
  openRound(room, nextRound, welcome = this.welcome) {
    const { map, mode, mapData, adapter, view, signal } = this.owner;
    const report = this.services.report({
      runtime: this.runtime, bridge: this.getProgression(), account: this.account,
      changedAccount: this.changedAccount, router: this.router, map, mode, adapter,
      deployedPrimary: () => this.kit.deployedPrimary, notifications: view,
    });
    const current = this.round = { number: room.round, report, presented: false, nextRound };
    const fail = error => {
      if (this.round === current && !signal.aborted) this.onError(error);
    };
    this.stage = 'loading';
    this.ctx.audio.music.menu(false);
    const match = current.match = this.services.match({
      net: this.net, mapData, room, signal, cooperative: adapter.cooperative,
      welcome, loadout: this.kit.selection(), onError: fail,
      onEvent: e => {
        if (this.round !== current) return;
        report.event(e);
        if (current.match) view.event(e, current.match.state);
      },
    });
    view.prepare(match);
    if (this.starting?.round === room.round) match.event(this.starting);
    this.starting = null;
    if (this.coop?.round === room.round) match.event(this.coop);
    this.coop = null;
    return match;
  }
  get roundStarted() { return !!this.round?.match?.state.me && !this.round.shown; }
  get waitingForFrame() { return !!this.round && !this.round.presented && playing(this.room?.phase); }
  get resumeReady() {
    return this.roundStarted && !this.holdDeployment && playing(this.lastSnapshot?.phase);
  }
  snapshot(frame) {
    const current = this.round;
    if (!current || current.shown) return;
    const row = frame.players.find(p => p.id === this.net.id);
    if (!row) return;
    if (this.lastSnapshot && frame.tick <= this.lastSnapshot.tick) return;
    // The loadout message queues parts, not a primary switch. Apply the
    // menu choice once at a real spawn. A resumed seat keeps its current
    // weapon, even if the server AI changed it or reloaded while offline.
    const previous = this.lastSnapshot?.players.find(p => p.id === row.id);
    const spawned = previous && (!previous.alive || row.deaths > previous.deaths);
    this.lastSnapshot = frame;
    if (row.alive && playing(frame.phase) && (spawned || current.nextRound)) {
      // Coop wave revives preserve the active slot. Only a new match
      // should apply a primary selected with the gunsmith mid-round.
      const select = current.nextRound || !this.owner.adapter.cooperative;
      current.nextRound = false;
      const weapon = this.primary;
      if (select && row.weapon !== weapon && !this.holdDeployment)
        void this.net.send({ type: 'equip', weapon }).catch(() => {});
    }
    const selection = this.kit.selection(row.weapon);
    if (current.selection !== selection) {
      current.selection = selection;
      current.match.configureLoadout(selection);
      const task = this.models(selection);
      current.pending = task;
      task.then(() => {
        if (current.pending !== task || this.round !== current) return;
        current.pending = null;
        this.deploy(current);
      }).catch(error => { if (this.round === current) this.onError(error); });
    }
    current.match.snapshot(frame);
    if (!current.pending && !current.presented) this.deploy(current);
  }

  deploy(current) {
    if (!this.roundStarted || current.presented || !playing(this.room.phase)) return;
    if (this.stage === 'paused' || this.holdDeployment || this.owner.view.suspended) {
      // A hidden or recovering client must not stall everyone else's countdown.
      this.pause();
      this.presented(current);
    } else if (this.stage !== 'playing') this.resume();
  }
  presented(current) {
    if (this.round !== current || current.presented) return;
    current.presented = true;
    this.owner.onPresented();
  }
  resume(drag = false) {
    if (!this.resumeReady || this.stage === 'playing') return;
    const current = this.round, { view, layer } = this.owner;
    if (view.suspended) return;
    layer.layer.hidden = false;
    this.ctx.hud.menus.show(null);
    this.game.state = 'loading'; // the host does not advance a parallel native match
    this.stage = 'playing';
    this.deploymentRequested = false;
    current.match.setPaused(false);
    try {
      if (!view.play(drag)) return this.pause();
      if (this.stage !== 'playing') return;
      current.lastFrame = performance.now();
      const frame = now => {
        current.frameId = null;
        if (current !== this.round || this.stage !== 'playing') return;
        try {
          if (view.suspended) return this.pause();
          const dt = Math.max(0, Math.min(.1, (now - current.lastFrame) / 1000));
          current.lastFrame = now;
          const input = current.ending ? {} : view.read(dt, current.match.state);
          if (this.stage !== 'playing') return;
          const state = current.match.update(dt, input);
          if (this.round !== current || this.stage !== 'playing') return;
          view.draw(current.ending ? dt * .22 : dt, state, input);
          this.presented(current);
          if (this.round === current && this.stage === 'playing') current.frameId = requestAnimationFrame(frame);
        } catch (error) { this.onError(error); }
      };
      current.frameId = requestAnimationFrame(frame);
    } catch (error) { this.onError(error); }
  }
  stop() {
    if (this.round?.frameId != null) {
      cancelAnimationFrame(this.round.frameId);
      this.round.frameId = null;
    }
    this.owner?.view?.pause();
    this.cancelDeployment();
    if (this.layer) this.layer.layer.hidden = true;
  }
  pause() {
    const current = this.round;
    if (!current || current.ending || current.shown || this.stage === 'paused') return;
    this.stage = 'paused';
    current.match.setPaused(true);
    this.stop();
    this.game.state = 'paused';
    this.game.pausedAt = performance.now();
    this.ctx.hud.show('pause');
    this.refreshPause();
    if (current.match.state.me) this.presented(current);
  }
  refreshPause() {
    const current = this.round;
    if (current?.match && !current.shown) current.report.pause(current.match.state);
  }
  showRoom() {
    this.pause();
    this.stop();
    this.game.state = playing(this.room?.phase) ? 'paused' : 'menu';
  }
  presentResult(room, settlement) {
    const current = this.round;
    if (!current && this.pendingRound(room)) {
      this.mounting.final = room;
      this.mounting.settlement = settlement;
      return;
    }
    if (!current || current.number !== room.round || current.ending || current.shown) return;
    this.lastSnapshot = null;
    const show = () => {
      if (this.round !== current || current.shown) return;
      current.shown = true;
      this.stage = this.game.state = 'over';
      this.stop();
      this.owner.view.reset();
      if (!current.report.show(current.match.state, settlement)) {
        // A missing seat cannot produce a personal scorecard. Restore
        // actual menu controls as well as the host game state.
        this.stage = 'lobby';
        this.game.state = 'menu';
        this.ctx.hud.show('menu');
        this.ctx.hud.menus.go('online');
      }
    };
    current.ending = this.stage === 'playing' && !this.owner.adapter.cooperative;
    if (current.ending) current.timer = setTimeout(show, 2600);
    else show();
  }
  closeRound() {
    const current = this.round;
    if (!current) return;
    this.round = null;
    clearTimeout(current.timer);
    if (current.frameId != null) cancelAnimationFrame(current.frameId);
    current.match?.dispose();
    current.report.dispose();
    this.owner?.view?.reset();
  }
  exit() {
    const wasActive = this.active;
    this.active = false;
    this.stage = 'idle';
    this.closeRound();
    this.owner?.view?.dispose();
    this.layer?.dispose();
    this.kit.reset();
    this.layer = this.owner = this.room = this.roster = this.welcome = null;
    this.mounting = this.starting = this.coop = this.lastSnapshot = null;
    this.deploymentRequested = this.holdDeployment = false;
    if (!wasActive) return;
    document.body.classList.remove('online-session');
    this.game.state = 'menu';
    this.ctx.audio.music.menu(true);
    // The room session decides whether to present a connection error.
    // Visiting the room here would also refresh the lobby during a normal quit.
    this.ctx.hud.show('menu');
  }

  stats() {
    const state = this.round?.match?.state;
    const stats = this.owner?.view?.stats() ?? {};
    return {
      ...stats, actors: stats.remoteActors ?? [], active: this.active, stage: this.stage,
      phase: state?.phase ?? this.room?.phase, round: this.room?.round, map: this.room?.mapId,
      mode: this.room?.modeId, me: state?.me && { ...state.me }, ready: this.resumeReady,
      players: state?.players?.map(p => ({ ...p })), scores: state?.scores.slice(),
      remaining: state?.timeLeft, ads: state?.ads, tick: state?.tick,
      deploying: this.room?.deploying, objective: this.room?.modeState?.hillIndex,
      coop: state?.coop, zombies: state?.zombies?.length,
    };
  }
}
