import { GlassState, glassCollider } from './glass.js';
import { joinHello } from './lobby.js';
import { rememberInput, replayMotion, smoothCorrection } from './local-prediction.js';
import { ADS, CROUCH, JUMP, SLIDE, SPRINT, STEP, World, clamp } from './simulation.js';
import { SnapshotStream } from './snapshot-stream.js';
import { SoloConnection } from './solo-connection.js';
import { balance } from './weapon-balance.js';
import { WEAPON_BY_ID } from './weapon-catalog.js';

const axes = ['x', 'y', 'z'];
const aborted = () => new DOMException('已退出训练', 'AbortError');

// Unmodified factory builds. Original slots have neutral movement in the host.
// Other weapons use the same balance input as the generated Go catalog.
function movement(id) {
  return WEAPON_BY_ID[id].build?.stockMovementOnly ? undefined : balance[id].stats;
}

function fragLimit(mode) {
  const value = mode?.equipment === undefined ? mode?.grenadesPerLife :
    mode.equipment.find(slot => slot.id === 'frag')?.perLife;
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

class PaneCollisions extends GlassState {
  constructor(defs) {
    super();
    this.boxes = defs.map(glassCollider);
  }
  resetRendering() {
    for (const box of this.boxes) box.noMove = false;
  }
  render(pane) {
    const box = this.boxes[pane.id];
    if (box) box.noMove = pane.broken;
  }
}

// Warm the disposable worker alongside the scene. Joining is a separate step:
// the authoritative clock cannot run while the view is still loading.
export async function createStandaloneMatch({
  map, weapon = 'ar', difficulty = 'regular', signal, onEvent = () => {}, onError = () => {},
}) {
  signal?.throwIfAborted();
  if (!Object.hasOwn(WEAPON_BY_ID, weapon)) throw Error('未知武器。');
  const net = new SoloConnection(map);
  net.checkSupport();
  const listeners = new AbortController();
  const stream = new SnapshotStream(net.timing.interpolationMs);
  const state = {
    phase: 'ready', tick: 0, timeLeft: 0, winner: -1, scores: [0, 0], scoreLimit: 0,
    me: null, players: [], room: null, snapshots: null, paused: false, ads: false, reloading: false,
  };
  let startPromise, resolveStart, rejectStart, startTimeout, readyRound;
  function dispose(reason = aborted()) {
    if (listeners.signal.aborted) return;
    listeners.abort();
    clearTimeout(startTimeout);
    rejectStart?.(reason);
    stream.reset();
    void net.leave();
  }
  function fail(error) {
    if (listeners.signal.aborted) return;
    const running = !rejectStart;
    dispose(error);
    if (running) onError(error);
  }
  signal?.addEventListener('abort', () => dispose(), { once: true, signal: listeners.signal });

  let mapData, world, panes;
  try {
    const ready = await net.load();
    signal?.throwIfAborted();
    mapData = ready.map;
    if (mapData.mapId !== map.id || mapData.version !== map.version || mapData.sceneSHA256 !== map.sceneSHA256)
      throw Error('单人地图版本不一致，请刷新游戏。');
    if (!ready.catalog.maps.find(entry => entry.id === map.id)?.modes.includes('tdm'))
      throw Error('该地图不支持团队死斗。');
    panes = new PaneCollisions(mapData.glass || []);
    world = new World(mapData.colliders.concat(panes.boxes), mapData.bounds, mapData.requireSupport === true);
  } catch (error) {
    dispose(error);
    throw error;
  }

  const specs = new Map(), pending = [], shots = [];
  const previous = {}, error = {}, velocity = {};
  let predicted, accumulator = 0, seq = 0, shotSeq = 0, nonce = 0;
  let jumpRequest = 0, slideRequest = 0, jumpHeld = false;
  let fireDelay = 0, switchTo, reloadRequest, meleeTime = 0, grenadeDelay = 0;
  let fireHeld = false, reloadHeld = false, grenadeHeld = false, meleeHeld = false;
  function send(command) {
    void net.send(command).catch(fail);
  }
  function start() {
    if (listeners.signal.aborted) return Promise.reject(aborted());
    return startPromise ??= new Promise((resolve, reject) => {
      resolveStart = resolve;
      rejectStart = reject;
      startTimeout = setTimeout(() => fail(Error('单人训练启动超时。')), 45000);
      const hello = joinHello('quick', '干员', undefined, { mapId: map.id, modeId: 'tdm' });
      void net.connect({ ...hello, primary: weapon, difficulty, sceneSync: true }).catch(fail);
    });
  }
  function setPaused(value) {
    if (listeners.signal.aborted || state.paused === value || state.phase === 'over') return;
    state.paused = value;
    if (value) {
      jumpRequest = slideRequest = 0;
      state.ads = jumpHeld = fireHeld = reloadHeld = grenadeHeld = meleeHeld = false;
      // Pausing stops the host clock but keeps its last input. Clear it before
      // suspension so resuming cannot repeat a movement before the next RAF.
      const me = state.me;
      if (me?.alive && state.phase === 'live')
        net.input({ seq: ++seq, forward: 0, right: 0, buttons: 0, yaw: me.yaw, pitch: me.pitch });
    }
    net.setPaused(value);
  }
  function equip(id) {
    if (listeners.signal.aborted || state.paused || !state.me?.alive || state.phase !== 'live' ||
        !specs.has(id) || id === state.me.weapon || switchTo || meleeTime > 0) return false;
    switchTo = id;
    send({ type: 'equip', weapon: id });
    return true;
  }
  function setReload(remaining) {
    const me = state.me;
    state.reloading = me.reloading = !!(reloadRequest || remaining);
    me.reloadProgress = remaining ? clamp(1 - remaining / (1000 * specs.get(me.weapon).reload), 0, 1) : 0;
  }
  function receive(e) {
    const me = state.me;
    panes.receive(e);
    switch (e.type) {
      case 'error':
        return fail(Error(e.message));
      case 'welcome':
      case 'loadout':
        seq = Math.max(seq, e.inputSeq || 0);
        for (const spec of e.weapons || []) specs.set(spec.id, spec);
        // A TDM join gives the default slot until the first equip command.
        if (e.type === 'welcome' && weapon !== 'ar') send({ type: 'equip', weapon });
        break;
      case 'room':
        if (e.mapId !== map.id || e.mapVersion !== map.version || e.modeId !== 'tdm')
          return fail(Error('单人训练房间与所选地图或模式不一致。'));
        if (e.round < state.room?.round) return;
        state.room = e;
        state.scoreLimit = e.scoreLimit;
        break;
      case 'grenade-stock':
        // A release rejected during cooldown echoes the old stock. Only a
        // confirmed decrease should trigger the throw animation and sound.
        if (!me?.alive || state.phase !== 'live' || e.round !== state.room?.round ||
            (e.equipment != null && e.equipment !== 'frag') || !Number.isSafeInteger(e.remaining) ||
            e.remaining < 0 || e.remaining >= me.grenades) return;
        me.grenades = e.remaining;
        break;
      case 'equip-rejected':
        switchTo = null;
        break;
      case 'reload-rejected':
        if (reloadRequest && e.nonce === reloadRequest) {
          reloadRequest = null;
          setReload(0);
        }
        break;
      case 'damage':
        if (me && e.id === me.id) me.hp = Math.ceil(e.hp); // Same rounding as Go snapshots.
        break;
      case 'kill':
        if (e.scores) state.scores = e.scores;
        if (me && e.killer === me.id) me.kills = e.kills;
        if (me && e.victim === me.id) {
          me.alive = false;
          me.hp = 0;
          me.deaths++;
          reloadRequest = null;
          setReload(0);
          me.respawn = e.respawn * 1000;
          state.ads = false;
        }
        break;
      case 'round-end':
        state.phase = 'over';
        state.winner = e.winner;
        state.scores = e.scores;
        state.ads = false;
        net.setPaused(true);
        break;
    }
    onEvent(e);
  }

  // Keep authoritative packets immutable for the remote actor interpolator.
  // Only the local presentation is corrected from the acknowledged inputs.
  function snapshot(frame) {
    const now = performance.now();
    const row = stream.push(frame, now).get(net.id);
    if (!row || !state.room || !startPromise || frame.phase === 'lobby') return;
    if (state.phase === 'over' && frame.phase !== 'over') return;
    state.tick = frame.tick;
    state.phase = frame.phase;
    state.timeLeft = frame.remaining / 1000;
    state.scores = frame.scores;
    state.winner = frame.winner;
    state.snapshots = stream.sample(now);
    state.players = frame.players.filter(p => p.id !== net.id);
    const live = state.phase === 'live';
    const me = state.me ??= { life: 0, grenades: 0 };
    const spawn = row.alive && !me.alive;
    const yaw = spawn || !predicted ? row.yaw : me.yaw;
    const pitch = spawn || !predicted ? row.pitch : me.pitch;
    if (spawn || !row.alive) {
      pending.length = shots.length = 0;
      jumpRequest = slideRequest = meleeTime = grenadeDelay = 0;
      jumpHeld = false;
      state.ads = false;
      switchTo = null;
      if (spawn) {
        me.life++;
        me.grenades = fragLimit(state.room.modeState);
      }
    }
    if (spawn || !row.alive || row.weapon !== me.weapon || !live) {
      reloadRequest = null;
      fireDelay = row.cooldown / 1000;
    }
    if (row.weapon === switchTo) switchTo = null;
    if (row.jumpHeld) jumpRequest = 0;
    if (row.sliding) slideRequest = 0;
    Object.assign(me, row, { yaw, pitch });
    if (!live || row.shotAck === undefined) shots.length = 0;
    while (shots.length && shots[0].seq <= row.shotAck) shots.shift();
    for (const shot of shots) if (shot.weapon === row.weapon && me.ammo > 0) me.ammo--;
    if (me.reload) reloadRequest = null;
    setReload(live && row.alive && meleeTime <= 0 ? me.reload : 0);

    const before = predicted;
    predicted = replayMotion(row, pending, world, movement(row.weapon), live);
    if (!before || spawn || !row.alive || !smoothCorrection(before, predicted, previous, error)) {
      accumulator = 0;
      velocity.x = predicted.vx;
      velocity.z = predicted.vz;
      for (const k of axes) {
        previous[k] = predicted[k];
        error[k] = 0;
      }
    }
    present(0);
    const room = state.room;
    if (room.deploying && frame.phase === 'countdown' && readyRound !== room.round) {
      readyRound = room.round;
      send({ type: 'scene-ready', round: room.round });
    }
    if (resolveStart) {
      clearTimeout(startTimeout);
      resolveStart(state);
      resolveStart = rejectStart = null;
    }
  }

  function present(dt) {
    const me = state.me;
    const alpha = accumulator / STEP, decay = Math.exp(-15 * dt);
    for (const k of axes) {
      error[k] *= decay;
      me[k] = previous[k] + (predicted[k] - previous[k]) * alpha + error[k];
    }
    me.vx = velocity.x;
    me.vy = predicted.vy;
    me.vz = velocity.z;
    me.ground = predicted.ground;
    me.crouch = predicted.crouch;
    me.sliding = predicted.sliding;
    me.eyeY = me.y + (me.sliding ? .72 : me.crouch ? 1.04 : 1.62);
  }

  function move(dt, input) {
    const me = state.me;
    // The worker consumes the latest input on its own clock. Preserve short
    // taps across a batch of steps until acknowledged, just as in Engine.
    if (input.jump && !jumpHeld && predicted.ground) jumpRequest = .6;
    jumpHeld = input.jump;
    if (input.slide && input.sprint && !state.ads && predicted.ground && !predicted.crouch &&
        !predicted.sliding && predicted.slideCooldown <= 0 && (input.forward || input.right)) slideRequest = .6;
    const buttons = (input.jump || jumpRequest > 0 ? JUMP : 0) | (slideRequest > 0 ? SLIDE : 0) | (input.crouch ? CROUCH : 0) |
      (input.sprint ? SPRINT : 0) | (state.ads ? ADS : 0);
    jumpRequest -= dt;
    slideRequest -= dt;
    accumulator = Math.min(accumulator + dt, STEP * 6);
    while (accumulator >= STEP) {
      accumulator -= STEP;
      const cmd = {
        seq: ++seq, forward: clamp(input.forward || 0, -1, 1), right: clamp(input.right || 0, -1, 1),
        yaw: me.yaw, pitch: me.pitch, buttons,
      };
      for (const k of axes) previous[k] = predicted[k];
      world.move(predicted, cmd, movement(me.weapon));
      // Walking into a wall leaves desired speed in the solver. Drive the
      // weapon and footsteps with the displacement that actually occurred.
      velocity.x = (predicted.x - previous.x) / STEP;
      velocity.z = (predicted.z - previous.z) / STEP;
      rememberInput(pending, cmd);
      net.input(cmd);
    }
    present(dt);
  }

  function combat(dt, input, now) {
    const me = state.me, spec = specs.get(me.weapon);
    const fire = input.fire && (!fireHeld || balance[me.weapon].stats.auto);
    const reload = input.reload && !reloadHeld;
    const grenade = input.grenade && !grenadeHeld;
    const melee = input.melee && !meleeHeld;
    // Preserve cadence across frame boundaries without banking idle time.
    fireDelay = Math.max(fire && fireHeld ? -STEP : 0, fireDelay - dt);
    fireHeld = input.fire;
    reloadHeld = input.reload;
    grenadeHeld = input.grenade;
    meleeHeld = input.melee;
    grenadeDelay -= dt;
    if (!spec || switchTo) return;
    const { id, yaw, pitch, weapon } = me;
    if (melee && meleeTime <= 0) {
      meleeTime = .45;
      reloadRequest = null;
      setReload(0);
      onEvent({ type: 'melee', local: true, id });
      return;
    }
    if (meleeTime > 0) {
      // Match the 185 ms contact frame and 265 ms recovery in game/melee.go.
      if (meleeTime > .265 && meleeTime - dt <= .265)
        send({ type: 'melee', tick: stream.viewTick(now, state.tick), yaw, pitch });
      meleeTime -= dt;
      return;
    }
    if (grenade && grenadeDelay <= 0 && me.grenades > 0) {
      const command = state.room.modeState.equipment === undefined ?
        { type: 'throw-grenade' } : { type: 'use-equipment', equipment: 'frag' };
      send({ ...command, round: state.room.round, yaw, pitch });
      grenadeDelay = .5;
      fireDelay = Math.max(fireDelay, .25);
      reloadRequest = null;
      setReload(0);
      return;
    }
    if (me.reloading) return;
    if ((reload || (fire && !me.ammo)) && me.ammo < spec.mag && me.reserve > 0) {
      reloadRequest = ++nonce;
      setReload(0);
      send({ type: 'reload', weapon, nonce });
      return;
    }
    if (!fire || fireDelay > 0 || !me.ammo) return;
    fireDelay += spec.interval;
    me.ammo--;
    if (me.shotAck !== undefined) {
      shots.push({ seq: ++shotSeq, weapon });
      if (shots.length > 64) shots.shift();
    }
    send({ type: 'shot', weapon, tick: stream.viewTick(now, state.tick), shotSeq, yaw, pitch });
    const cos = Math.cos(pitch);
    onEvent({ type: 'shot', local: true, id, weapon, x: me.x, y: me.eyeY, z: me.z,
      dx: -Math.sin(yaw) * cos, dy: Math.sin(pitch), dz: -Math.cos(yaw) * cos });
  }

  function update(dt, input = {}) {
    const me = state.me;
    if (listeners.signal.aborted || !me || state.paused || state.phase === 'over') return state;
    const now = performance.now();
    state.snapshots = stream.sample(now);
    if (!me.alive) return state;
    me.yaw = (input.yaw ?? me.yaw) + (input.yawDelta || 0);
    me.pitch = clamp((input.pitch ?? me.pitch) + (input.pitchDelta || 0), -1.5, 1.5);
    if (state.phase !== 'live') return state;
    state.ads = !!input.ads;
    move(dt, input);
    combat(dt, input, now);
    return state;
  }

  function listen(type, handle) {
    net.addEventListener(type, ({ detail }) => {
      try { handle(detail); } catch (error) { fail(error); }
    }, { signal: listeners.signal });
  }
  listen('event', receive);
  listen('snapshot', snapshot);
  listen('disconnected', message => fail(Error(message)));
  return { mapData, world, state, start, update, equip, setPaused, dispose };
}
