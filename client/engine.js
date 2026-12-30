import { beginReload, advanceReload, reloadComplete } from "./reload-sync.js";
import {
  World,
  STEP,
  clamp,
  JUMP,
  SPRINT,
  CROUCH,
  ADS,
  SLIDE,
} from "./simulation.js";
import { ATTACHMENT_SLOTS, DEFAULT_PRIMARY_WEAPON, EXTENDED_WEAPON_IDS, WEAPON_BY_ID } from "./weapon-catalog.js";
import { bindDragAim, clearInputState, releaseDragAim, dragHint } from "./desktop-input.js";
import { requestPointerLock } from "./pointer-lock.js";
import { updateLocomotion } from "./locomotion.js";
import { nativeSceneLayers } from './scene-layers.js';
import { ImpactSurfaces, effectWorld } from './impact-surfaces.js';
import { OnlineGlass, glassCollider } from './glass.js';
import { setTeamPerspective, resetTeamRadar } from "./allegiance.js";
import { applyCombatFeedback, feedbackRange, meleePropFeedback, shotFeedback } from "./online-feedback.js";
import { rememberInput, replayMotion, smoothCorrection } from "./local-prediction.js";
import { countdown, roundRules, showRoundResult, startRoundHud, syncMatchHud } from "./round-hud.js";
import { ONLINE_TIMING } from './session-timing.js';
import { createGrenadeView } from "./solo-grenades.js";
import { SnapshotStream } from "./snapshot-stream.js";
import { createRemote, removeRemote, pruneRemotes, syncActors, renderRemoteFrame, samePlayer } from "./remote-actors.js";

const LIGHT_STOCK = Object.freeze({ mobility: 1.03, adsMove: 1.12 });
const BUILD_FIELDS = new Set(Object.values(WEAPON_BY_ID).map(w => w.build?.field).filter(Boolean));
// The bundle is used only for rendering, models, audio and weapon animation.
// PvP simulation and authority live in the new client modules and Go server.
export class Engine extends EventTarget {
  setConnection(connection) {
    this.net = connection;
    this.timing = connection?.timing ?? ONLINE_TIMING;
    this.stream = new SnapshotStream(this.timing.interpolationMs);
    this.lastSnapshot = null;
  }

  constructor(connection, { nativeScene, now = () => performance.now(),
    setTimer = (callback, delay) => setTimeout(callback, delay), clearTimer = timer => clearTimeout(timer) } = {}) {
    super();
    this.setConnection(connection);
    this.nativeScene = nativeScene;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.ending = null;
    this.stairRise = this.previousStairRise = this.renderedStairRise = 0;
    this.lastUpdateAt = null;
    this.jumpRequestUntil = 0;
    this.jumpInputHeld = false;
    this.remotes = new Map();
    this.pending = [];
    this.pendingShots = [];
    this.reloadSeq = 0;
    this.shotSeq = 0;
    this.shotAcks = false;
    this.seq = 0;
    this.accumulator = 0;
    this.active = false;
    this.error = { x: 0, y: 0, z: 0 };
    this.crouchInputHeld = false;
    this.slideRequestPending = false;
    this.slideRequestUntil = 0;
    this.lockAttempt = 0;
    this.deploymentRequested = false;
    this._propHit = { t: 0, body: null, nx: 0, ny: 0, nz: 0 };
  }
  resetNativeScene() {
    this.nativeScene?.reset?.(this.ctx, { menu: true });
  }
  resetMap(quiet = false) {
    this.grenades?.reset();
    if (this.mapRuntime?.reset) this.mapRuntime.reset({ quiet });
    else this.ctx?.fx?.reset?.();
  }
  async ready() {
    if (this.gh) return;
    let last = performance.now(),
      stage = "",
      wasVisible = !document.hidden,
      idleVisibleMs = 0;
    while (!window.GH?.ready) {
      const now = performance.now();
      const loading = document.querySelector("#ltxt")?.textContent || "";
      const failure = document.querySelector("#err");
      if (failure)
        throw Error(failure.textContent || "3D 场景初始化失败。");
      if (loading !== stage) {
        stage = loading;
        idleVisibleMs = 0;
      } else if (!document.hidden && wasVisible) {
        idleVisibleMs += Math.min(now - last, 1000);
      }
      last = now;
      wasVisible = !document.hidden;
      if (idleVisibleMs > 120000)
        throw Error(`3D 场景在“${stage || "初始化"}”阶段长时间未完成，请检查浏览器的 WebGL 与显卡驱动支持。`);
      await new Promise((r) => setTimeout(r, 50));
    }
    this.gh = window.GH;
    this.debug = this.gh.debug;
    this.ctx = this.debug.ctx;
    this.player = this.debug.player;
    this.input = this.debug.input;
    if (!this.ctx?.botCtx?.createCharacter || !this.player?._camera)
      throw Error("当前游戏构建与联机适配器不兼容。");
    this.sceneLayers = nativeSceneLayers(this.debug, this.nativeScene);
  }
  async enter(primary = DEFAULT_PRIMARY_WEAPON, signal, entryPage = "online") {
    await this.ready();
    signal?.throwIfAborted();
    if (this.active) return;
    // Clear any single-player/training destruction before mounting an online room.
    this.resetNativeScene();
    this.active = true;
    this.loadoutKey = null;
    this.specs = this.buildFields = null;
    this.resetEnding();
    this.resetStairs();
    // Debug/training cameras must never carry into an authoritative session.
    this.gh.G.freeCam = null;
    this.mapId = null;
    this.mapVersion = null;
    this.lastUpdateAt = null;
    this.jumpRequestUntil = 0;
    this.jumpInputHeld = false;
    document.body.classList.add("online-session");
    setTeamPerspective(document.body, null);
    this.primary = primary;
    this.phase = "lobby";
    this.pending = [];
    this.seq = 0;
    this.stream.reset();
    this.roster = null;
    this.crouchInputHeld = false;
    this.slideRequestPending = false;
    this.slideRequestUntil = 0;
    this.lastSpawn = null;
    this.roundStarted = false;
    this.lastSnapshot = null;
    this.reloadRequest = null;
    const { ctx, debug: d, player: p, input } = this;
    this.glass = new OnlineGlass(ctx.glass, this.gh.three);
    this.original = {
      playerUpdate: p.update,
      damage: p.damage,
      matchUpdate: ctx.match.update,
      matchDamage: ctx.match.damage,
      actors: ctx.match.actors,
      bots: ctx.match.bots,
      hudUpdate: ctx.hud.update,
      fire: ctx.combat.fire,
      melee: ctx.combat.melee,
      reload: ctx.arsenal.startReload,
      loadAmmo: ctx.arsenal._load,
      weaponEvents: ctx.arsenal._events,
      throwGrenade: ctx.arsenal._throw,
      swap: ctx.arsenal.swap,
      lockChange: input.onLockChange,
      lock: input.lock,
      primary: ctx.settings.primary,
      playerTeam: p.team,
      scores: ctx.match.scores,
      scoreLimit: ctx.match.scoreLimit,
      time: ctx.match.time,
    };
    if (!this.deploymentRequested) input.unlock();
    ctx.match.k9.clear();
    for (const bot of ctx.match.bots)
      for (const rig of bot.rigs) rig.root.visible = false;
    ctx.match.bots = [];
    ctx.match.actors = [p];
    resetTeamRadar(ctx.hud.map);
    ctx.match.update = () => {};
    ctx.match.damage = () => {};
    ctx.hud.update = (dt, state) => {
      if (!this.lastSnapshot || !this.roundStarted) return;
      if (this.gh.G.state !== "playing") {
        this.renderRemotes(dt);
        this.renderModeFrame(dt);
      }
      this.original.hudUpdate.call(ctx.hud, dt, this.grenades?.hudState(state) ?? state);
      this.modeHud?.();
      if (ctx.hud.magRoll) {
        // Online ammo is already confirmed. Finish the native number roll
        // before paint so the magazine and reserve change together.
        ctx.hud.magRoll = null;
        const counter = ctx.hud.e.mag;
        counter._v = state.ars.slot.ammo;
        counter.textContent = counter._v;
      }
    };
    p.damage = () => {};
    ctx.settings.primary = primary;
    this.resetArsenal(primary);
    // Unlock checks can replace a saved loadout during reset. Announce the
    // accepted primary before an automatic room creates its co-op seats.
    this.primary = ctx.settings.primary;
    ctx.arsenal._throw = () => this.throwGrenade();
    p.update = (dt, ars) => this.update(dt, ars);
    ctx.combat.fire = (actor, eye, dir, weapon, spread, muzzle) => {
      if (this.phase === "live" && p.alive) this.sendShot(dir, weapon.id);
      const range = feedbackRange(this.specs, weapon?.id);
      this.shotFeedback(actor, eye, dir, muzzle, range, { weapon, spread });
      return {
        point: eye.clone().addScaledVector(dir, 140),
        actor: null,
        head: false,
        any: false,
        dist: 140,
      };
    };
    ctx.combat.melee = (actor, _eye, dir) => this.melee(actor, dir);
    const arsenal = ctx.arsenal;
    arsenal.startReload = () => this.startReload();
    // Native animation cues still play, but may only mark the clip as loaded.
    // A snapshot is the only source of a refill in an online match.
    arsenal._load = () => { arsenal.loaded = true; };
    arsenal._events = () => {
      advanceReload(this.reloadRequest, arsenal);
      this.original.weaponEvents.call(arsenal);
    };
    ctx.arsenal.swap = (slot) => {
      const w = arsenal.slots[slot];
      if (!w || !p.alive) return;
      const before = arsenal.state;
      this.original.swap.call(arsenal, slot);
      if (before !== "holster" && arsenal.state === "holster") {
        this.reloadRequest = null;
        this.net.send(this.equipCommand(w.def.id)).catch(() => {});
      }
    };
    input.onLockChange = (locked) => {
      if (!locked) {
        this.releaseDrag();
        clearInputState(input);
        if (this.gh.G.state === "playing") this.pause();
      }
      this.dispatchEvent(new CustomEvent("lock", { detail: locked }));
    };
    input.lock = () => this.lock({ fallbackToDrag: true });
    this.dragMode = false;
    this.dragActive = false;
    this.dragPointer = null;
    this.controls = new AbortController();
    bindDragAim(input, this, this.controls.signal, () => input.onLockChange(false));
    ctx.hud.show("menu");
    ctx.hud.menus.go(entryPage);
    this.gh.G.state = "menu";
    this.gh.G.timeScale = 1;
    ctx.match.state = "idle";
    ctx.match.live = false;
  }
  setRoom(room, mapData, adapter, sceneAdapter) {
    this.roundHud = roundRules(room, adapter);
    if (room.phase !== "over") this.resetEnding();
    this.room = room;
    this.phase = room.phase;
    if (mapData && mapData.mapId === room.mapId && mapData.version === room.mapVersion) {
      const mapChanged = this.mapId !== mapData.mapId || this.mapVersion !== mapData.version;
      this.mapRuntime = sceneAdapter?.createRuntime?.(this) ?? null;
      this.configureGrenades(room.modeState?.grenadesPerLife);
      this._propHit.body = null;
      const colliders = this.mapRuntime?.bindColliders?.(mapData.colliders) ?? mapData.colliders;
      const panes = (mapData.glass || []).map(glassCollider);
      this.world = new World([...colliders, ...panes], mapData.bounds, mapData.requireSupport === true);
      this.glass?.attach(room, mapData.glass || [], panes);
      this.effectWorld = effectWorld(this.world);
      if (mapChanged) {
        this.resetMap(room.phase !== 'live' && room.phase !== 'countdown');
        this.impactSurfaces?.dispose();
        const scene = this.ctx?.gfx?.scene, THREE = this.gh?.three, physics = this.debug?.physics || this.ctx?.physics;
        this.impactSurfaces = scene && THREE ? new ImpactSurfaces(scene.children.filter(root =>
          root.visible && this.sceneLayers?.owners.get(root) !== 'shared'), THREE, mapData.bounds,
          [...(physics?.bodies || []).map(body => body.obj), physics?.chunkMesh, physics?.caseMesh]) : null;
      }
      this.mapId = mapData.mapId;
      this.mapVersion = mapData.version;
    }
    if (room.phase === "lobby") this.roundStarted = false;
    if (!this.active) return;
    this.roster = new Map(room.players.map(p => [p.id, p]));
    const me = this.roster.get(this.net.id);
    if (me) {
      this.player.team = me.team;
      setTeamPerspective(globalThis.document?.body, me.team);
    }
    pruneRemotes(this.remotes, this.roster, me?.team, this.sceneLayers);
  }
  // Equipment is a room rule, independent of the map and input device.
  // No allowance is granted by the native arsenal's default reset.
  configureGrenades(limit) {
    this.grenades?.reset();
    this.grenades = Number.isSafeInteger(limit) && limit > 0
      ? { limit, ...createGrenadeView(this) } : null;
    globalThis.document?.body?.classList.toggle("solo-grenades", !!this.grenades);
  }
  resetArsenal(primary, respawn = false) {
    const { arsenal } = this.ctx;
    const stock = this.grenades ? (respawn ? this.grenades.limit : arsenal.grenades) : 0;
    arsenal.reset(primary);
    arsenal.grenades = stock;
  }
  throwGrenade() {
    // Native animation calls this at release. Wait for the worker's ordered
    // stock confirmation and never run native hotel physics in a room.
    if (!this.grenades || !this.active || !this.net.writer || this.phase !== "live" ||
        this.gh.G.state !== "playing" || !this.player.alive || !this.ctx.arsenal.grenades) return;
    const { x, y, z } = this.player.viewDir;
    this.net.send({ type: "throw-grenade", round: this.room.round,
      yaw: Math.atan2(-x, -z), pitch: Math.asin(clamp(y, -1, 1)) }).catch(() => {});
  }
  deploy() {
    if (!this.active) return;
    this.deploymentRequested = false;
    this.lastUpdateAt = null;
    this.ctx.audio.init();
    this.ctx.audio.setVolumes?.({ master: this.ctx.settings.master, sfx: this.ctx.settings.sfx, music: this.ctx.settings.music });
    this.setTimeScale(1);
    this.ctx.audio.music.menu(false);
    this.ctx.audio.ui?.('deploy');
    this.ctx.hud.show(null);
    this.gh.G.state = "playing";
    this.ctx.match.state = this.phase === "over" ? "ending" : this.phase;
    this.ctx.match.live = false;
    clearInputState(this.input);
    void this.lock({ automatic: true });
  }
  prepareDeployment() {
    // Unlock Web Audio during the initiating gesture on touch/gamepad too.
    this.ctx?.audio.init();
    if (!this.input || globalThis.GHTouch?.enabled || globalThis.GHInput?.effective === "gamepad") return;
    // Capture the click's user activation before matchmaking / scene downloads.
    // Creating a waiting room never calls this method.
    this.deploymentRequested = true;
    void this.lock({ automatic: true, preparing: true });
  }
  cancelDeployment() {
    this.deploymentRequested = false;
    this.lockAttempt++;
    this.lockRequest?.controller.abort();
    this.lockRequest = null;
    if (this.input) {
      this.input.allowLock = false;
      this.input.lockAttempt = (this.input.lockAttempt || 0) + 1;
      this.input.unlock();
    }
  }
  async lock({ fallbackToDrag = false, automatic = false, preparing = false } = {}) {
    if (!(preparing && this.deploymentRequested) && (!this.active || this.gh.G.state !== "playing")) return;
    this.ctx.audio.init();
    if (globalThis.GHInput?.effective === "gamepad") {
      this.releaseDrag();
      this.dragActive = false;
      globalThis.GHInput.activate();
      return;
    }
    if (globalThis.GHTouch?.enabled) {
      this.releaseDrag();
      this.dragActive = false;
      globalThis.GHTouch.activate();
      return;
    }
    if (this.input.locked) return;
    if (this.dragActive) return;
    if (this.dragMode && !preparing) {
      this.enableDrag();
      return;
    }
    if (this.lockRequest) return;
    const attempt = ++this.lockAttempt;
    const controller = new AbortController();
    const doc = this.input.el.ownerDocument;
    this.input.allowLock = true;
    this.input.lockAttempt = (this.input.lockAttempt || 0) + 1;
    const promise = requestPointerLock(this.input.el, { signal: controller.signal });
    this.lockRequest = { controller, promise };
    try {
      await promise;
      if (attempt !== this.lockAttempt && this.gh.G.state !== "playing") this.input.unlock();
    } catch {
      if (attempt === this.lockAttempt && this.active && this.gh.G.state === "playing") {
        const focused = !doc.hidden && doc.hasFocus();
        if (fallbackToDrag && focused) {
          clearInputState(this.input);
          this.enableDrag();
          this.ctx.hud.hint?.(dragHint, 9);
        } else if (automatic && !doc.hidden) {
          // Remote starts have no local click, and downloads may outlive user
          // activation. Keep the battlefield visible; a canvas click retries.
          clearInputState(this.input);
          this.dispatchEvent(new Event("lockneeded"));
        } else {
          this.pause();
          if (focused) this.dispatchEvent(new Event("lockerror"));
        }
      }
    } finally {
      if (this.lockRequest?.controller === controller) this.lockRequest = null;
    }
  }
  enableDrag() {
    this.dragMode = true;
    this.dragActive = true;
    this.input.el.tabIndex = 0;
    this.input.el.focus({ preventScroll: true });
    this.dispatchEvent(new CustomEvent("lock", { detail: true }));
  }
  releaseDrag() {
    releaseDragAim(this.input, this);
  }
  supportedPrimary(primary = this.ctx?.settings?.primary || DEFAULT_PRIMARY_WEAPON) {
    if (this.specs?.length && !this.specs.some((w) => w.id === primary)) return DEFAULT_PRIMARY_WEAPON;
    return primary;
  }
  attachmentIDs(weapon) {
    const binding = WEAPON_BY_ID[weapon]?.build;
    const saved = this.gh?.debug?.[binding?.adapter]?.build?.(weapon);
    if (!saved) return;
    const ids = {};
    for (const slot of ATTACHMENT_SLOTS) {
      if (saved[slot]) ids[slot] = saved[slot];
    }
    return ids;
  }
  equipCommand(weapon) {
    weapon = this.supportedPrimary(weapon);
    const command = { type: "equip", weapon };
    const build = WEAPON_BY_ID[weapon]?.build;
    if (!build) return command;
    const value = this.attachmentIDs(weapon);
    if (build.field === "weaponBuilds") {
      if (value) command.weaponBuilds = { [weapon]: value };
    } else command[build.field] = value;
    return command;
  }
  loadoutCommand(primary) {
    const weapon = this.supportedPrimary(primary);
    return { type: "equip", weapon, ...this.joinBuilds(weapon) };
  }
  joinBuilds(primary) {
    const id = this.supportedPrimary(primary);
    const build = WEAPON_BY_ID[id]?.build;
    const fields = {};
    if (build && build.field !== "weaponBuilds") fields[build.field] = this.attachmentIDs(id);
    const extended = {};
    for (const weapon of EXTENDED_WEAPON_IDS) {
      const value = this.attachmentIDs(weapon);
      if (value) extended[weapon] = value;
    }
    if (Object.keys(extended).length) fields.weaponBuilds = extended;
    return fields;
  }
  movement() {
    const def = this.ctx.arsenal?.def;
    const binding = WEAPON_BY_ID[def?.id]?.build;
    if (!binding) return;
    // Original multiplayer slots use neutral speed unless a stock was
    // acknowledged. Older servers omit these slots from the build map.
    if (binding.stockMovementOnly)
      return this.buildFields?.weaponBuilds?.[def.id]?.stock === "light" ? LIGHT_STOCK : undefined;
    return def;
  }
  applySpecs() {
    for (const slot of this.ctx.arsenal.slots) {
      const id = slot.def.id;
      const binding = WEAPON_BY_ID[id]?.build;
      const adapter = binding && this.gh?.debug?.[binding.adapter];
      const field = binding && this.buildFields?.[binding.field];
      const saved = binding?.field === "weaponBuilds" ? field?.[id] : field;
      if (saved && adapter?.stats) {
        const build = { ...slot.def.build, ...saved };
        slot.def = adapter.stats(id, build);
        if (this.ctx.vm?.id === id) this.ctx.vm.show(id, build);
      }
      const spec = this.specs?.find((w) => w.id === slot.def.id);
      if (spec)
        slot.def = {
          ...slot.def,
          rpm: 60 / spec.interval,
          mag: spec.mag,
          reserve: spec.reserve,
          pellets: spec.pellets,
        };
    }
  }
  startReload() {
    const { arsenal } = this.ctx;
    if (this.phase !== "live" || this.ending || !this.player.alive || !this.net.writer ||
        arsenal.state === "reload" || this.reloadRequest?.slot === arsenal.slot) return;
    this.original.reload.call(arsenal);
    if (arsenal.state !== "reload") return;
    const weapon = arsenal.slot.def.id;
    const spec = this.specs?.find(w => w.id === weapon);
    const request = this.reloadRequest = beginReload(arsenal, spec, this.now(), ++this.reloadSeq);
    this.net.send({ type: "reload", weapon, nonce: request.nonce }).catch(() => this.finishReload(request));
  }
  sendShot(dir, weapon) {
    const command = {
      type: "shot", weapon, tick: this.serverViewTick(),
      yaw: Math.atan2(-dir.x, -dir.z), pitch: Math.asin(clamp(dir.y, -1, 1)),
    };
    let shot;
    if (this.shotAcks) {
      command.shotSeq = ++this.shotSeq;
      shot = { seq: command.shotSeq, weapon };
      this.pendingShots.push(shot);
      if (this.pendingShots.length > 64) this.pendingShots.shift();
    }
    this.net.send(command).catch(() => {
      if (shot) this.pendingShots = this.pendingShots.filter(pending => pending !== shot);
    });
  }
  reconcileAmmo(me) {
    const { arsenal } = this.ctx;
    const slot = arsenal.slots.find(w => w.def.id === me.weapon);
    this.shotAcks = me.shotAck !== undefined;
    if (!me.alive || this.phase !== "live" || !this.shotAcks) this.pendingShots.length = 0;
    else if (this.pendingShots[0]?.seq <= me.shotAck)
      this.pendingShots = this.pendingShots.filter(shot => shot.seq > me.shotAck);
    if (slot) {
      let unconfirmed = 0;
      for (const shot of this.pendingShots) if (shot.weapon === me.weapon) unconfirmed++;
      slot.ammo = unconfirmed ? Math.max(0, me.ammo - unconfirmed) : me.ammo;
      slot.reserve = me.reserve;
    }
    const request = this.reloadRequest;
    if (!me.alive || this.phase !== "live") {
      if (request) this.finishReload(request);
      return;
    }
    if (request && reloadComplete(request, slot, me, this.now())) this.finishReload(request);
  }
  finishReload(request) {
    if (this.reloadRequest !== request) return;
    this.reloadRequest = null;
    const { arsenal, vm } = this.ctx;
    if (request.slot === arsenal.slot && arsenal.state === "reload") {
      arsenal.state = "ready";
      arsenal.clip = null;
      vm.release();
      vm.gun?.resetPose?.();
    }
  }
  readInput() {
    const k = this.input.keys,
      has = (...codes) => codes.some((c) => k.has(c) || this.input.touchKeys.has(c));
    const enabled =
      !!this.net.writer &&
      (this.input.locked || this.input.touchActive || this.dragActive) &&
      this.phase === "live" &&
      this.player.alive;
    const aiming = this.input.aim?.requested() ?? has("Mouse1", "Mouse2");
    const seq = ++this.seq,
      crouchHeld = enabled && has("KeyC", "ControlLeft", "ControlRight");
    let crouchPressed = crouchHeld && !this.crouchInputHeld;
    for (const code of ["KeyC", "ControlLeft", "ControlRight"]) {
      if (this.input.down?.delete(code)) crouchPressed = true;
      if (this.input.touchDown?.delete(code)) crouchPressed = true;
    }
    this.crouchInputHeld = crouchHeld;
    const moveIntent = has("KeyW", "ArrowUp", "KeyS", "ArrowDown", "KeyA", "ArrowLeft", "KeyD", "ArrowRight") ||
      Math.hypot(this.input.touchForward || 0, this.input.touchRight || 0) > 0.01;
    const canRequestSlide = crouchPressed && enabled && has("ShiftLeft", "ShiftRight") &&
      moveIntent && !aiming && this.predicted?.ground && !this.predicted?.crouch &&
      !this.predicted?.sliding && (this.predicted?.slideCooldown || 0) <= 0;
    const now = this.now();
    const jumpHeld = enabled && has("Space");
    let jumpPressed = jumpHeld && !this.jumpInputHeld;
    if (this.input.down?.delete("Space")) jumpPressed = true;
    if (this.input.touchDown?.delete("Space")) jumpPressed = true;
    this.jumpInputHeld = jumpHeld;
    if (jumpPressed && enabled && this.predicted?.ground) this.jumpRequestUntil = now + 600;
    if (canRequestSlide) {
      this.slideRequestPending = true;
      this.slideRequestUntil = now + 600;
    } else if (this.slideRequestPending && now >= this.slideRequestUntil) {
      this.slideRequestPending = false;
      this.slideRequestUntil = 0;
    }
    if (!enabled || !this.player?.alive) {
      this.slideRequestPending = false;
      this.slideRequestUntil = 0;
      this.jumpRequestUntil = 0;
    }
    let buttons = enabled
      ? Number(jumpHeld || now < this.jumpRequestUntil) * JUMP +
        Number(has("ShiftLeft", "ShiftRight")) * SPRINT +
        Number(crouchHeld || crouchPressed) * CROUCH +
        Number(aiming) * ADS
      : 0;
    if (enabled && this.slideRequestPending) {
      buttons |= SLIDE;
    }
    return {
      seq,
      forward: enabled
        ? clamp(Number(has("KeyW", "ArrowUp")) - Number(has("KeyS", "ArrowDown")) + this.input.touchForward, -1, 1)
        : 0,
      right: enabled
        ? clamp(Number(has("KeyD", "ArrowRight")) - Number(has("KeyA", "ArrowLeft")) + this.input.touchRight, -1, 1)
        : 0,
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      buttons,
    };
  }
  renderModeFrame(dt) {
    // Mode visuals and culling use the final camera, including a followed teammate.
    this.modeSpectate?.();
    this.modeFrame?.(dt);
    this.grenades?.update(dt);
  }
  update(dt, ars) {
    const p = this.player;
    if (!this.predicted) {
      this.renderModeFrame(dt);
      return;
    }
    // Native animation dt is capped at 1/18s. Use elapsed wall time for online
    // prediction, with at most six catch-up steps after a long frame.
    const now = this.now();
    const elapsed = this.lastUpdateAt === null ? dt : Math.max(0, (now - this.lastUpdateAt) / 1000);
    this.lastUpdateAt = now;
    if (!p.alive) {
      this.input.enabled = false;
      p._deadCam(dt);
      this.renderRemotes(dt);
      this.renderModeFrame(dt);
      return;
    }
    if (!this.ending && (this.input.locked || this.input.touchActive || this.dragActive)) {
      const sens =
        0.0022 *
        this.ctx.settings.sens *
        (1 + (this.ctx.settings.adsSens - 1) * p.adsK);
      p.yaw -= (this.input.mx + this.input.touchMx) * sens;
      p.pitch = clamp(
        p.pitch - (this.input.my + this.input.touchMy) * sens * (this.ctx.settings.invertY ? -1 : 1),
        -1.5,
        1.5,
      );
    }
    this.accumulator = this.ending ? 0 : Math.min(this.accumulator + elapsed, 0.1);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      const input = this.readInput();
      const m = this.predicted;
      const wasSliding = m.sliding;
      Object.assign(this.previousPosition, { x: m.x, y: m.y, z: m.z });
      this.previousStairRise = this.stairRise;
      if (this.phase === "live" && p.alive)
        this.stairRise += this.world.move(m, input, this.movement()) || 0;
      if (m.sliding !== wasSliding) {
        if (m.sliding) {
          p.ev.slide++;
          this.ctx.audio.slideStart?.(p.e.groundCol?.surf || "marble");
        } else {
          p.ev.slideEnd++;
          this.ctx.audio.slideStop?.();
        }
      }
      // Use actual displacement: the simulation retains desired velocity at
      // walls, which must not keep the native running animation at full speed.
      this.visualVelocity.x = (m.x - this.previousPosition.x) / STEP;
      this.visualVelocity.z = (m.z - this.previousPosition.z) / STEP;
      rememberInput(this.pending, input);
      if (input.seq % this.timing.inputEveryTicks === 0) this.net.input(input);
    }
    const m = this.predicted,
      decay = Math.exp(-15 * dt);
    for (const key of ["x", "y", "z"]) this.error[key] *= decay;
    const alpha = this.ending ? 1 : this.accumulator / STEP;
    for (const key of ["x", "y", "z"])
      p.e[key] = this.previousPosition[key] + (m[key] - this.previousPosition[key]) * alpha + this.error[key];
    const wasGrounded = p.e.onGround, previousVY = p.vel.y;
    p.e.h = m.sliding ? 0.95 : m.crouch ? 1.2 : 1.8;
    p.e.onGround = m.ground;
    p.pos.set(p.e.x, p.e.y, p.e.z);
    p.vel.set(this.visualVelocity.x, m.vy, this.visualVelocity.z);
    if (this.phase === "live" && p.alive) {
      this.mapRuntime?.physics?.pushFrom?.(p.e.x, p.e.y, p.e.y + p.e.h, p.e.z, m.sliding ? 0.36 : 0.44, p.vel.x, p.vel.z);
    }
    const stance = m.crouch ? "crouch" : "stand";
    if (p.stance !== stance) p.ev.stance++;
    p.stance = stance;
    p.mode = m.sliding ? "slide" : "normal";
    updateLocomotion(p, dt, ars, {
      sprint: !m.sliding && (this.input.held("ShiftLeft") || this.input.held("ShiftRight")),
      wasGrounded, previousVY, inWater: this.mapRuntime?.inWater?.(p.e) ?? false,
    });
    // Apply the native camera's stair offset to the interpolated rise, rather
    // than all at once on a 60 Hz physics tick (which dips at high refresh rates).
    const rise = this.previousStairRise + (this.stairRise - this.previousStairRise) * alpha;
    p.stepOff = (p.stepOff || 0) - (rise - this.renderedStairRise);
    this.renderedStairRise = rise;
    p._camera(dt, ars);
    this.input.enabled =
      !!this.net.writer &&
      !this.ending &&
      this.phase === "live" &&
      p.alive &&
      (this.input.locked || this.input.touchActive || this.dragActive);
    this.renderRemotes(dt);
    this.renderModeFrame(dt);
  }
  snapshot(s) {
    if (!this.active) return;
    // Unreliable live snapshots can trail the reliable round-end message.
    // Only round-start / a new room may reopen input or cancel the outro.
    if (this.ending && s.phase !== "over") return;
    const me = s.players.find((p) => p.id === this.net.id);
    if (!me) return;
    // Establish the viewer before matchStart can draw the first HUD frame.
    this.player.team = me.team;
    setTeamPerspective(globalThis.document?.body, me.team);
    this.phase = s.phase;
    const rules = this.roundHud ?? roundRules(this.room);
    if (s.phase === "over" && (!rules.matchFinished || rules.matchFinished(this.room))) this.beginEnding();
    this.lastSnapshot = s;
    syncMatchHud(this.ctx, s, this.room, this.ending);
    if ((s.phase === "countdown" || s.phase === "live") && !this.roundStarted) {
      this.roundStarted = true;
      this.count = -1;
      startRoundHud(this.ctx, rules);
      this.deploy();
    }
    if (this.roundStarted) this.count = countdown(this.ctx, s, this.room, this.count);
    this.syncLocalPlayer(me, s.phase === "live");
    const byId = this.stream.push(s, this.now());
    pruneRemotes(this.remotes, byId, me.team, this.sceneLayers);
    for (const other of s.players)
      if (other.id !== this.net.id && !this.remotes.has(other.id))
        this.createRemote(other);
    this.syncActors(s);
    if (!this.stream.ready) this.stream.flush(this.now(), event => this.applyEvent(event));
  }
  syncLocalPlayer(me, live) {
    const wasAlive = this.player.alive,
      first = !this.predicted,
      respawn = me.alive && (!wasAlive || first);
    if (respawn) {
      this.primary = this.supportedPrimary(this.ctx.settings.primary);
      if (this.roundStarted) this.ctx.hud.respawned();
      this.player.reset();
      this.player.yaw = me.yaw;
      this.player.pitch = me.pitch;
      this.pending = [];
      this.error = { x: 0, y: 0, z: 0 };
      this.reloadRequest = null;
      this.resetArsenal(this.primary, true);
      this.primary = this.supportedPrimary(this.ctx.settings.primary);
      this.applySpecs();
      this.net.send(this.equipCommand(this.primary)).catch(() => {});
    }
    const before = this.predicted;
    if (me.sliding || !me.alive || !live) {
      this.slideRequestPending = false;
      this.slideRequestUntil = 0;
    }
    if (me.jumpHeld || !me.alive || !live) this.jumpRequestUntil = 0;
    this.predicted = replayMotion(me, this.pending, this.world, this.movement(), live);
    if (first || respawn || !smoothCorrection(before, this.predicted, this.previousPosition, this.error)) {
      this.resetStairs();
      this.error = { x: 0, y: 0, z: 0 };
      this.previousPosition = { x: this.predicted.x, y: this.predicted.y, z: this.predicted.z };
      this.visualVelocity = { x: this.predicted.vx, z: this.predicted.vz };
      this.accumulator = 0;
      this.player.e.onGround = this.predicted.ground;
    }
    this.player.health = me.hp;
    this.player.alive = me.alive;
    this.player.team = me.team;
    this.ctx.hud.e.hpname.textContent = me.team ? "余烬" : "先锋";
    this.player.kills = me.kills;
    this.player.deaths = me.deaths;
    this.player.score = me.score;
    this.player.name =
      this.roster?.get(me.id)?.name || "干员";
    this.player.def = this.ctx.arsenal.slots.find(
      (w) => w.def.id === me.weapon,
    )?.def;
    if (!me.alive) this.ctx.hud.respawnIn(me.respawn / 1000);
    this.reconcileAmmo(me);
  }
  pause() {
    if (!this.active || this.ending) return;
    this.stopInput();
    this.net?.setPaused?.(true);
    this.gh.G.state = "paused";
    this.gh.G.timeScale = 1;
    this.lockAttempt++;
    this.lockRequest?.controller.abort();
    this.lockRequest = null;
    this.input.allowLock = false;
    this.input.lockAttempt = (this.input.lockAttempt || 0) + 1;
    this.dragActive = false;
    this.releaseDrag();
    globalThis.GHTouch?.deactivate();
    this.input.enabled = false;
    clearInputState(this.input);
    this.input.unlock();
    this.ctx.hud.show("pause");
  }
  stopInput() {
    this.lastUpdateAt = null;
    this.jumpRequestUntil = 0;
    this.jumpInputHeld = false;
    this.crouchInputHeld = false;
    this.slideRequestPending = false;
    this.slideRequestUntil = 0;
    if (this.net?.writer && this.phase === "live") {
      const input = { seq: ++this.seq, forward: 0, right: 0, buttons: 0,
        yaw: this.player.yaw, pitch: this.player.pitch };
      rememberInput(this.pending, input);
      void this.net.input(input);
    }
  }
  resetStairs() {
    this.stairRise = this.previousStairRise = this.renderedStairRise = 0;
    if (this.player) this.player.stepOff = 0;
  }
  setTimeScale(value) {
    if (this.ctx?.setTimeScale) this.ctx.setTimeScale(value);
    else if (this.gh) this.gh.G.timeScale = value;
  }
  resetEnding() {
    if (!this.ending) return;
    this.clearTimer(this.ending.timer);
    this.ending = null;
    this.setTimeScale(1);
  }
  beginEnding() {
    if (this.ending) return;
    const rules = this.roundHud ?? roundRules(this.room);
    const animate = rules.finalKill !== false && this.roundStarted && this.gh.G.state === "playing";
    const ending = this.ending = { ready: false, shown: false, result: null };
    this.phase = "over";
    this.stopInput();
    clearInputState(this.input);
    this.input.enabled = false;
    this.ctx?.audio?.slideStop?.();
    const complete = () => {
      if (!this.active || this.ending !== ending) return;
      ending.ready = true;
      this.setTimeScale(1);
      this.ctx.match.state = "over";
      // Mark over before unlocking, so pointerlockchange cannot open Pause.
      this.gh.G.state = "over";
      this.dragActive = false;
      this.releaseDrag();
      globalThis.GHTouch?.deactivate();
      this.input.unlock();
      showRoundResult(this.ctx, this.ending);
    };
    if (animate) {
      this.ctx.match.state = "ending";
      this.setTimeScale(.22);
      ending.timer = this.setTimer(complete, 2600);
    } else complete();
  }
  finishRound(outcome, award, modeState) {
    this.beginEnding();
    this.ending.modeState = modeState;
    this.ending.result = { outcome, award };
    showRoundResult(this.ctx, this.ending);
  }
  melee(actor, dir) {
    if (actor !== this.player || !this.active || !this.net.writer ||
        this.phase !== "live" || !actor.alive || this.gh.G.state !== "playing")
      return null;
    // Called at the native swing's contact frame. Only aim/tick go over the
    // reliable lane; the server chooses the victim and awards damage/score.
    this.reloadRequest = null;
    this.net.send({ type: "melee", tick: this.serverViewTick(),
      yaw: Math.atan2(-dir.x, -dir.z), pitch: Math.asin(clamp(dir.y, -1, 1)),
    }).catch(() => {});
    if (this.mapRuntime?.physics && actor.eye?.clone) {
      meleePropFeedback(this, actor, actor.eye, dir);
    }
    return null;
  }
  shotFeedback(shooter, origin, dir, muzzle, range, opts) {
    shotFeedback(this, shooter, origin, dir, muzzle, range, opts);
  }
  syncActors(s) {
    syncActors(s, this.remotes, this.player, this.net.id, this.ctx, this.roster);
  }
  actor(id) {
    if (samePlayer(id, this.net.id)) return this.player;
    return this.remotes.get(id)?.actor ?? this.remotes.get(Number(id))?.actor;
  }
  createRemote(p) {
    const remote = createRemote(p, this.player, this.ctx.botCtx, this.sceneLayers,
      (x, z, y) => this.world.groundAt(x, z, y), this.gh?.readyWorldModels);
    this.remotes.set(p.id, remote);
  }
  serverViewTick(now = this.now()) {
    return this.stream.viewTick(now, this.net.latestTick);
  }
  renderRemotes(dt) {
    const frame = this.stream.sample(this.now());
    if (frame) renderRemoteFrame(this.remotes, frame, dt,
      this.phase === "live" ? this.mapRuntime?.physics : null);
  }
  event(e) {
    if (!this.active) return;
    this.glass?.receive(e, this.roundStarted && this.gh.G.state === 'playing');
    if (this.stream.defer(e, this.now())) return;
    this.applyEvent(e);
  }
  applyEvent(e) {
    if (e.type === "grenade") {
      if (this.phase === "live") this.grenades?.event(e);
      return;
    }
    if (e.type === "grenade-stock") {
      if (this.grenades && Number.isSafeInteger(e.remaining) && e.remaining >= 0 && e.remaining <= this.grenades.limit) {
        const arsenal = this.ctx.arsenal;
        if (e.remaining < arsenal.grenades) this.ctx.audio.foley("grenade_throw");
        arsenal.grenades = e.remaining;
      }
      return;
    }
    if (e.type === "reload-rejected") {
      if (this.reloadRequest && e.nonce === this.reloadRequest.nonce) this.finishReload(this.reloadRequest);
      return;
    }
    if (e.type === "equip-rejected") {
      // Co-op seats retain their primary across revives. A changed menu
      // preference applies next match, never fire against the wrong slot.
      const a = this.ctx.arsenal;
      if (a.slots[0]?.def.id !== e.requested || WEAPON_BY_ID[e.primary]?.slot !== "primary") return;
      this.reloadRequest = null;
      this.resetArsenal(e.primary);
      this.primary = a.slots[0].def.id;
      this.applySpecs();
      if (this.primary === e.primary && e.weapon !== e.primary)
        this.net.send(this.equipCommand(this.primary)).catch(() => {});
      return;
    }
    if (e.type === "zombie-hit" && (!this.roundStarted || this.phase !== "live")) return;
    if (e.type === "shot" || e.type === "damage" || e.type === "kill" || e.type === "zombie-hit") {
      applyCombatFeedback(this, e);
      return;
    }
    if (e.type === "welcome" || e.type === "round-start") {
      this.stream.reset();
      this.lastSnapshot = null;
    }
    if (e.type === "welcome") {
      this.shotAcks = false;
      this.shotSeq = 0;
      this.pendingShots.length = 0;
    }
    if (e.type === "welcome" || e.type === "loadout") {
      this.seq = Math.max(this.seq, e.inputSeq || 0);
      if (e.type === "welcome" || e.weapons) this.specs = e.weapons;
      // Older servers can send partial loadout events. A welcome starts a new baseline.
      if (e.type === "welcome" || !this.buildFields) this.buildFields = {};
      for (const field of BUILD_FIELDS) {
        if (!Object.hasOwn(e, field)) continue;
        this.buildFields[field] = field === "weaponBuilds" && e[field]
          ? { ...this.buildFields[field], ...e[field] }
          : e[field];
      }
      const effectivePrimary = this.primary ? this.supportedPrimary(this.primary) : this.primary;
      if (this.primary && effectivePrimary !== this.primary) {
        this.primary = effectivePrimary;
        if (this.ctx?.arsenal?.reset) this.resetArsenal(this.primary);
      }
      this.applySpecs();
    }
    if (e.type === "round-start") {
      this.pendingShots.length = 0;
      this.resetEnding();
      this.resetStairs();
      this.resetMap();
      this.roundStarted = false;
      this.predicted = null;
      this.reloadRequest = null;
    }
    if (e.type === "round-end") {
      this.grenades?.reset();
      this.beginEnding();
    }
    if (e.type === "spawn" && e.id === this.net.id) {
      this.pendingShots.length = 0;
      this.player.alive = false;
      this.pending = [];
      this.reloadRequest = null;
    }
  }
  exit() {
    const wasActive = this.active;
    this.active = false;
    this.mapId = null;
    this.mapVersion = null;
    this.resetEnding();
    this.resetStairs();
    this.cancelDeployment();
    if (!wasActive) return;
    this.impactSurfaces?.dispose();
    this.impactSurfaces = this.effectWorld = null;
    this.configureGrenades(0);
    this._propHit.body = null;
    this.glass?.dispose();
    this.glass = null;
    this.world = this.mapRuntime = null;
    this.resetNativeScene();
    document.body.classList.remove("online-session");
    setTeamPerspective(document.body, null);
    resetTeamRadar(this.ctx.hud.map);
    this.dragActive = false;
    this.releaseDrag();
    clearInputState(this.input);
    this.controls.abort();
    for (const id of this.remotes.keys()) removeRemote(this.remotes, id, this.sceneLayers);
    this.stream.reset();
    this.roster = null;
    this.pending = [];
    this.pendingShots.length = 0;
    this.shotAcks = false;
    this.lastSnapshot = null;
    this.reloadRequest = null;
    this.room = this.roundHud = null;
    this.lastUpdateAt = null;
    this.jumpRequestUntil = 0;
    this.jumpInputHeld = false;
    this.crouchInputHeld = false;
    this.slideRequestPending = false;
    this.slideRequestUntil = 0;
    const o = this.original,
      c = this.ctx,
      p = this.player;
    p.update = o.playerUpdate;
    p.damage = o.damage;
    p.team = o.playerTeam;
    c.match.update = o.matchUpdate;
    c.match.damage = o.matchDamage;
    c.match.actors = o.actors;
    c.match.bots = o.bots;
    c.match.scores = o.scores;
    c.match.scoreLimit = o.scoreLimit;
    c.match.time = o.time;
    c.hud.update = o.hudUpdate;
    c.combat.fire = o.fire;
    c.combat.melee = o.melee;
    c.arsenal.startReload = o.reload;
    c.arsenal._load = o.loadAmmo;
    c.arsenal._events = o.weaponEvents;
    c.arsenal._throw = o.throwGrenade;
    c.arsenal.swap = o.swap;
    this.input.onLockChange = o.lockChange;
    this.input.lock = o.lock;

    this.predicted = null;
    this.gh.G.state = "menu";
    c.match.state = "idle";
    document.querySelector("#hud").style.display = "";
    c.hud.show("menu");
    c.audio.slideStop?.();
    c.audio.music.menu(true);
    p.reset();
    c.arsenal.reset(c.settings.primary);
  }
}
