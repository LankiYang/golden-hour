import { beginReload, reloadComplete } from "./reload-sync.js";
import { recoverWeapon, refreshRecoveryCooldown } from "./weapon-recovery.js";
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
import { DEFAULT_PRIMARY_WEAPON, WEAPON_BY_ID } from "./weapon-catalog.js";
import { appliedBuild, appliedBuildFields, attachmentIDs, joinBuildFields } from "./online-builds.js";
import { clearInputState, releaseDragAim, dragHint } from "./desktop-input.js";
import { requestPointerLock } from "./pointer-lock.js";
import { updateLocomotion } from "./locomotion.js";
import { effectWorld } from './impact-surfaces.js';
import { glassCollider } from './glass-state.js';
import { setTeamPerspective, resetTeamRadar } from "./allegiance.js";
import { applyCombatFeedback, meleePropFeedback, shotFeedback } from "./online-feedback.js";
import { consumeStairRise, recordStairRise, rememberInput, replayMotion, resetStairRise, smoothCorrection } from "./local-prediction.js";
import { cooperativeRules, countdown, hideShotStats, roundRules, showReportNotice, showRoundResult, startRoundHud, syncMatchHud } from "./round-hud.js";
import { RoundRecord } from "./round-record.js";
import { ONLINE_TIMING } from './session-timing.js';
import { SessionEquipment } from "./session-equipment.js";
import { SnapshotStream } from "./snapshot-stream.js";
import { createRemoteSeat, removeRemote, pruneRemotes, syncActors, renderRemoteFrame, samePlayer } from "./remote-actors.js";

const CROUCH_KEYS = ["KeyC", "ControlLeft", "ControlRight"];
function held(input, code, alias) {
  return input.keys.has(code) || input.touchKeys.has(code) ||
    (alias !== undefined && (input.keys.has(alias) || input.touchKeys.has(alias)));
}

const LIGHT_STOCK = Object.freeze({ mobility: 1.03, adsMove: 1.12 });
/**
 * The session owns simulation, transport and room state. A renderer supplies
 * stable game, ctx (HUD, audio, arsenal), player and input handles. Scene,
 * camera and weapon work is delegated through the injected runtime.
 * Standalone prediction needs no renderer. Entering a room requires one.
 */
export class Engine extends EventTarget {
  roundStats = true;
  #record;

  setConnection(connection) {
    this.resetEnding();
    this.#record = new RoundRecord();
    this.net = connection;
    this.timing = connection?.timing ?? ONLINE_TIMING;
    this.stream = new SnapshotStream(this.timing.interpolationMs);
    this.rebaseMotion = false;
    this.lastSnapshot = null;
  }

  constructor(connection, { runtime, now = () => performance.now(),
    setTimer = (callback, delay) => setTimeout(callback, delay), clearTimer = timer => clearTimeout(timer) } = {}) {
    super();
    this.setConnection(connection);
    // A session owns its runtime. Only the composition root binds a renderer.
    this.runtime = runtime;
    if (runtime) {
      this.game = runtime.game;
      this.ctx = runtime.ctx;
      this.player = runtime.player;
      this.input = runtime.input;
      this.three = runtime.three;
      this.sceneLayers = runtime.sceneLayers;
      this.training = runtime.training;
    }
    this.equipment = new SessionEquipment(this);
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.ending = null;
    resetStairRise(this);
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
    this.holdDeployment = false;
    this._propHit = { t: 0, body: null, nx: 0, ny: 0, nz: 0 };
  }
  resetNativeScene() {
    this.runtime?.resetScene();
  }
  resetMap(quiet = false) {
    this.equipment.reset();
    if (this.mapRuntime?.reset) this.mapRuntime.reset({ quiet });
    else this.ctx?.fx?.reset?.();
  }
  async enter(primary = DEFAULT_PRIMARY_WEAPON, signal, entryPage = "online") {
    signal?.throwIfAborted();
    if (this.active) return;
    if (!this.runtime) throw new TypeError("进入房间需要游戏运行时。");
    // Clear any single-player/training destruction before mounting an online room.
    this.resetNativeScene();
    this.active = true;
    this.loadoutKey = null;
    this.specs = this.buildFields = null;
    this.resetEnding();
    this.resetStairs();
    // Debug/training cameras must never carry into an authoritative session.
    this.game.freeCam = null;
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
    try {
      this.glass = this.runtime.createGlass();
      this.equipment.configure(null);
      this.nativeRoom = this.runtime.mountRoom(this, primary, entryPage);
    } catch (error) {
      this.exit();
      throw error;
    }
  }
  setRoom(room, mapData, adapter, sceneAdapter) {
    this.roundHud = roundRules(room, adapter);
    if (room.phase !== "over") this.resetEnding();
    this.room = room;
    this.phase = room.phase;
    if (mapData && mapData.mapId === room.mapId && mapData.version === room.mapVersion) {
      const mapChanged = this.mapId !== mapData.mapId || this.mapVersion !== mapData.version;
      this.mapRuntime = sceneAdapter?.createRuntime?.(this) ?? null;
      this._propHit.body = null;
      const colliders = this.mapRuntime?.bindColliders?.(mapData.colliders) ?? mapData.colliders;
      const panes = (mapData.glass || []).map(glassCollider);
      this.world = new World([...colliders, ...panes], mapData.bounds, mapData.requireSupport === true);
      this.glass?.attach(room, mapData.glass || [], panes);
      this.effectWorld = effectWorld(this.world);
      if (mapChanged) {
        this.resetMap(room.phase !== 'live' && room.phase !== 'countdown');
        this.impactSurfaces?.dispose();
        this.impactSurfaces = this.runtime?.createImpactSurfaces?.(mapData.bounds) ?? null;
      }
      this.mapId = mapData.mapId;
      this.mapVersion = mapData.version;
    }
    if (room.phase === "lobby") this.roundStarted = false;
    if (!this.active) return;
    this.equipment.configure(room.modeState, adapter?.actions);
    this.roster = new Map(room.players.map(p => [p.id, p]));
    const me = this.roster.get(this.net.id);
    if (me) {
      this.player.team = me.team;
      setTeamPerspective(globalThis.document?.body, me.team);
    }
    pruneRemotes(this.remotes, this.roster, me?.team, this.sceneLayers);
  }
  resetArsenal(primary, respawn = false) {
    this.equipment.resetArsenal(primary, respawn);
  }
  deploy() {
    if (!this.active) return;
    this.deploymentRequested = false;
    this.lastUpdateAt = null;
    this.ctx.audio.init();
    this.ctx.audio.setVolumes?.({ master: this.ctx.settings.master, sfx: this.ctx.settings.sfx, music: this.ctx.settings.music });
    this.setTimeScale(1);
    this.ctx.audio.music.menu(false);
    this.ctx.match.state = this.phase === "over" ? "ending" : this.phase;
    this.ctx.match.live = false;
    clearInputState(this.input);
    // The restored first frame initializes the round, but only the player's
    // resume action may dismiss the interruption menu and capture input.
    if (this.holdDeployment && this.game.state === "paused") return;
    this.ctx.audio.ui?.('deploy');
    this.ctx.hud.show(null);
    this.game.state = "playing";
    void this.lock({ automatic: true });
  }
  prepareDeployment() {
    // Unlock Web Audio during the initiating gesture on touch/gamepad too.
    this.ctx?.audio.init();
    if (!this.input || this.runtime?.touch?.enabled || this.runtime?.devices?.effective === "gamepad") return;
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
    if (!(preparing && this.deploymentRequested) && (!this.active || this.game.state !== "playing")) return;
    this.ctx.audio.init();
    if (this.runtime?.devices?.effective === "gamepad") {
      this.releaseDrag();
      this.dragActive = false;
      this.runtime.devices.activate();
      return;
    }
    if (this.runtime?.touch?.enabled) {
      this.releaseDrag();
      this.dragActive = false;
      this.runtime.touch.activate();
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
      if (attempt !== this.lockAttempt && this.game.state !== "playing") this.input.unlock();
    } catch {
      if (attempt === this.lockAttempt && this.active && this.game.state === "playing") {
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
    return attachmentIDs(this.runtime?.weaponBuild(weapon));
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
  previewLoadout(primary) {
    this.resetArsenal(primary);
    this.applySpecs();
  }
  loadoutCommand(primary) {
    const weapon = this.supportedPrimary(primary);
    return { type: "equip", weapon, ...this.joinBuilds(weapon) };
  }
  joinBuilds(primary) {
    return joinBuildFields(this.runtime, this.supportedPrimary(primary));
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
      const saved = appliedBuild(this.buildFields, id);
      if (saved) this.runtime.restoreWeapon(slot, saved);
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
    this.nativeRoom.reload();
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
    const { arsenal } = this.ctx;
    if (request.slot === arsenal.slot && arsenal.state === "reload") {
      arsenal.state = "ready";
      arsenal.clip = null;
      this.runtime.releaseWeaponPose();
    }
  }
  readInput() {
    // This runs at simulation frequency, sometimes several times per frame.
    // Read key pairs once, without rest arrays or per-tick predicate closures.
    const input = this.input;
    const enabled =
      !!this.net.writer &&
      (input.locked || input.touchActive || this.dragActive) &&
      this.phase === "live" &&
      this.player.alive;
    const aiming = input.aim?.requested() ?? held(input, "Mouse1", "Mouse2");
    const seq = ++this.seq;
    const crouchHeld = enabled && (held(input, "KeyC") || held(input, "ControlLeft", "ControlRight"));
    let crouchPressed = crouchHeld && !this.crouchInputHeld;
    for (const code of CROUCH_KEYS) {
      if (input.down?.delete(code)) crouchPressed = true;
      if (input.touchDown?.delete(code)) crouchPressed = true;
    }
    this.crouchInputHeld = crouchHeld;
    const forward = enabled && held(input, "KeyW", "ArrowUp");
    const back = enabled && held(input, "KeyS", "ArrowDown");
    const left = enabled && held(input, "KeyA", "ArrowLeft");
    const right = enabled && held(input, "KeyD", "ArrowRight");
    const sprint = enabled && held(input, "ShiftLeft", "ShiftRight");
    const canRequestSlide = crouchPressed && sprint && !aiming && this.predicted?.ground &&
      !this.predicted.crouch && !this.predicted.sliding && (this.predicted.slideCooldown || 0) <= 0 &&
      (forward || back || left || right || Math.hypot(input.touchForward || 0, input.touchRight || 0) > .01);
    const now = this.now();
    const jumpHeld = enabled && held(input, "Space");
    let jumpPressed = jumpHeld && !this.jumpInputHeld;
    if (input.down?.delete("Space")) jumpPressed = true;
    if (input.touchDown?.delete("Space")) jumpPressed = true;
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
        Number(sprint) * SPRINT +
        Number(crouchHeld || crouchPressed) * CROUCH +
        Number(aiming) * ADS
      : 0;
    if (enabled && this.slideRequestPending) {
      buttons |= SLIDE;
    }
    return {
      seq,
      forward: enabled
        ? clamp(Number(forward) - Number(back) + input.touchForward, -1, 1)
        : 0,
      right: enabled
        ? clamp(Number(right) - Number(left) + input.touchRight, -1, 1)
        : 0,
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      buttons,
    };
  }
  renderModeFrame(dt) {
    // Mode visuals and culling use the final camera, including a followed teammate.
    const watching = this.modeSpectate?.() === true;
    this.modeFrame?.(dt, watching);
    this.equipment.update(dt);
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
      this.runtime.updateDeathCamera(dt);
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
      recordStairRise(this, this.phase === "live" && p.alive ? this.world.move(m, input, this.movement()) : 0);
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
    p.stepOff = (p.stepOff || 0) - consumeStairRise(this, alpha);
    this.runtime.updateCamera(dt, ars);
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
    const first = !this.predicted,
      rebase = this.rebaseMotion,
      restoring = rebase && me.alive && (live || this.phase === "countdown"),
      // The seat may have died and respawned entirely between connections.
      respawn = me.alive && (!this.player.alive || first || (restoring && me.deaths > this.player.deaths));
    this.rebaseMotion = false;
    if (respawn) {
      this.primary = this.supportedPrimary(this.ctx.settings.primary);
      if (this.roundStarted) this.ctx.hud.respawned();
      this.player.reset();
      this.player.yaw = me.yaw;
      this.player.pitch = me.pitch;
      this.pending = [];
      this.error = { x: 0, y: 0, z: 0 };
      this.reloadRequest = null;
      // An offline respawn is already equipped and may be mid-reload.
      if (!restoring) {
        this.resetArsenal(this.primary, true);
        this.primary = this.supportedPrimary(this.ctx.settings.primary);
        this.applySpecs();
        this.net.send(this.equipCommand(this.primary)).catch(() => {});
      }
    }
    const before = this.predicted;
    if (me.sliding || !me.alive || !live) {
      this.slideRequestPending = false;
      this.slideRequestUntil = 0;
    }
    if (me.jumpHeld || !me.alive || !live) this.jumpRequestUntil = 0;
    this.predicted = replayMotion(me, this.pending, this.world, this.movement(), live);
    if (first || respawn || rebase || !smoothCorrection(before, this.predicted, this.previousPosition, this.error)) {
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
    if (restoring) {
      // Co-op revives retain spent ammunition. PvP spawns replenish both slots and equipment.
      const newLife = respawn && (this.roundHud ?? roundRules(this.room)) !== cooperativeRules;
      recoverWeapon(this, me, newLife);
    } else if (this.recoverySlot) refreshRecoveryCooldown(this, me);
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
    this.game.state = "paused";
    this.game.timeScale = 1;
    this.lockAttempt++;
    this.lockRequest?.controller.abort();
    this.lockRequest = null;
    this.input.allowLock = false;
    this.input.lockAttempt = (this.input.lockAttempt || 0) + 1;
    this.dragActive = false;
    this.releaseDrag();
    this.runtime?.touch?.deactivate();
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
    resetStairRise(this);
    if (this.player) this.player.stepOff = 0;
  }
  setTimeScale(value) {
    if (this.ctx?.setTimeScale) this.ctx.setTimeScale(value);
    else if (this.game) this.game.timeScale = value;
  }
  resetEnding() {
    if (!this.ending) return;
    this.ending.shotStats = null;
    this.clearTimer(this.ending.timer);
    this.ending.releaseReport?.();
    this.ending = null;
    this.setTimeScale(1);
  }
  resetRound({ resuming = false, round } = {}) {
    // A missed start is a new life, but its current weapon and ammo already
    // belong to the restored seat. Avoid sending another local equip.
    this.rebaseMotion = resuming;
    this.pendingShots.length = 0;
    this.#record.resetRound(round);
    this.resetEnding();
    this.resetStairs();
    this.resetMap();
    this.roundStarted = false;
    this.predicted = null;
    this.reloadRequest = null;
  }
  beginEnding() {
    if (this.ending) return;
    const rules = this.roundHud ?? roundRules(this.room);
    const animate = rules.finalKill !== false && this.roundStarted && this.game.state === "playing";
    const ending = this.ending = { ready: false, shown: false, result: null, shotStats: null };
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
      this.game.state = "over";
      this.dragActive = false;
      this.releaseDrag();
      this.runtime?.touch?.deactivate();
      this.input.unlock();
      this.showEnding();
    };
    if (animate) {
      this.ctx.match.state = "ending";
      this.setTimeScale(.22);
      ending.timer = this.setTimer(complete, 2600);
    } else complete();
  }
  finishRound(outcome, award, modeState, score, progress, owner = progress) {
    this.beginEnding();
    if (this.ending.result) return;
    this.ending.modeState = modeState;
    this.ending.progress = progress;
    this.ending.owner = owner;
    // Cooperative events bypass the team ledger, including its owner check.
    owner?.checkOwner?.();
    const record = this.#record.take();
    this.ending.shotStats = owner?.changedAccount ? null : record?.shots ?? null;
    this.ending.performance = record?.performance;
    this.ending.result = { outcome, award, score };
    this.showEnding();
  }
  showEnding() {
    const ending = this.ending;
    if (!ending?.ready || !ending.result || ending.shown) return;
    const { progress, owner, result } = ending;
    const { menus, stat } = this.ctx.hud;
    const clearPrivateResult = () => {
      ending.shotStats = null;
      if (!progress) return;
      result.award = result.score = undefined;
      if (stat) {
        stat.base = null;
        stat.unlocked = [];
      }
    };
    // The final roster and the end of slow motion can arrive in either order.
    // Reuse the connection's owner check at the actual handoff to the HUD.
    owner?.checkOwner?.();
    if (owner?.changedAccount) clearPrivateResult();
    showRoundResult(this.ctx, ending);
    const page = menus?.pages?.end;
    if (!owner || !page || this.ending !== ending) return;
    if (progress && !result.award && !owner.changedAccount) showReportNotice(page, false, menus);

    // A pending save may discover an account switch after the page opens.
    // Retire the private counters and growth panel without replaying the result.
    const checkOwner = () => {
      if (!ending.releaseReport) return;
      if (menus.pages.end !== page || (menus.page && menus.page !== "end") || menus.root?.classList.contains("hidden"))
        return ending.releaseReport();
      if (!owner.changedAccount) return;
      clearPrivateResult();
      ending.releaseReport();
      if (progress) showReportNotice(page, true, menus);
      else hideShotStats(page);
    };
    const offPage = menus._router?.onVisibilityChange?.(checkOwner);
    ending.releaseReport = () => {
      offPage?.();
      owner.account?.removeEventListener?.("change", checkOwner);
      ending.releaseReport = null;
    };
    owner.account?.addEventListener?.("change", checkOwner);
    checkOwner();
  }
  melee(actor, dir) {
    if (actor !== this.player || !this.active || !this.net.writer ||
        this.phase !== "live" || !actor.alive || this.game.state !== "playing")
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
  setOnlineActorView(view) {
    if (this.onlineActorView === view) return;
    for (const id of this.remotes.keys()) removeRemote(this.remotes, id, this.sceneLayers);
    this.onlineActorView = view;
  }
  createRemote(p) {
    const remote = this.onlineActorView ? createRemoteSeat(p, this.player)
      : this.runtime.createRemote(p, (x, z, y) => this.world.groundAt(x, z, y));
    this.remotes.set(p.id, remote);
  }
  serverViewTick(now = this.now()) {
    return this.stream.viewTick(now, this.net.latestTick);
  }
  renderRemotes(dt) {
    const frame = this.stream.sample(this.now());
    if (!frame) return;
    renderRemoteFrame(this.remotes, frame, dt, this.phase === "live" ? this.mapRuntime?.physics : null);
    this.onlineActorView?.update(dt, frame, this.net.id, this.player.team);
  }
  event(e) {
    if (!this.active) return;
    this.glass?.receive(e, this.roundStarted && this.game.state === 'playing');
    // Cosmetic feedback can wait for interpolation. The ordered kill must
    // reach the report before the result, even if no render frame follows.
    if (e.type === "kill" || e.type === "zombie-hit") this.#record.elimination(e, this.net?.id);
    if (this.stream.defer(e, this.now())) return;
    this.applyEvent(e);
  }
  applyEvent(e) {
    if (e.type === "welcome" || e.type === "room") this.#record.event(e, this.net?.id);
    if ((e.type === "round-start" || e.type === "round-end") && !this.#record.acceptRoundEvent(e, this.net?.id)) return;
    this.equipment.event(e);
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
      this.recoverySlot = null;
      this.onlineActorView?.reset();
      this.onlineViewmodel?.reset();
      this.lastSnapshot = null;
    }
    if (e.type === "welcome") {
      // The previous transport's unacknowledged input no longer belongs to
      // this seat generation. Its substitute may have moved in the meantime.
      // Rebase movement and the equipped weapon on the new seat's first frame.
      this.pending.length = 0;
      this.rebaseMotion = !!this.predicted;
      this.shotAcks = false;
      this.shotSeq = 0;
      this.pendingShots.length = 0;
    }
    if (e.type === "welcome" || e.type === "loadout") {
      this.seq = Math.max(this.seq, e.inputSeq || 0);
      if (e.type === "welcome" || e.weapons) this.specs = e.weapons;
      this.buildFields = appliedBuildFields(this.buildFields, e);
      const effectivePrimary = this.primary ? this.supportedPrimary(this.primary) : this.primary;
      if (this.primary && effectivePrimary !== this.primary) {
        this.primary = effectivePrimary;
        if (this.ctx?.arsenal?.reset) this.resetArsenal(this.primary);
      }
      this.applySpecs();
    }
    if (e.type === "round-start") this.resetRound({ round: e.round });
    if (e.type === "round-end") {
      this.equipment.reset();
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
    this.#record = new RoundRecord();
    this.mapId = null;
    this.mapVersion = null;
    this.resetEnding();
    this.resetStairs();
    this.cancelDeployment();
    if (!wasActive) return;
    this.impactSurfaces?.dispose();
    this.impactSurfaces = this.effectWorld = null;
    this.equipment.dispose();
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
    this.nativeRoom?.dispose();
    this.nativeRoom = null;
    this.recoverySlot = null;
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
    const { ctx: c, player: p } = this;
    this.predicted = null;
    this.game.state = "menu";
    c.match.state = "idle";
    document.querySelector("#hud").style.display = "";
    c.hud.show("menu");
    c.audio.slideStop?.();
    c.audio.music.menu(true);
    p.reset();
    c.arsenal.reset(c.settings.primary);
  }
}
