import { MELEE_TIMING, ONLINE_TIMING } from './session-timing.js';
import { PaneCollisions } from './glass-state.js';
import { consumeStairRise, recordStairRise, rememberInput, replayMotion, resetStairRise, smoothCorrection } from './local-prediction.js';
import { ADS, CROUCH, JUMP, SLIDE, SPRINT, STEP, World, clamp } from './simulation.js';
import { SnapshotStream } from './snapshot-stream.js';
import { balance } from './weapon-balance.js';
import { WEAPON_BY_ID } from './weapon-catalog.js';

const axes = ['x', 'y', 'z'];
const shotBufferTicks = 5; // internal/game/game.go: shotBufferWindow
const tapWindowMs = 150;
const staleInputMs = 250; // Go also releases movement when input is this old.
const meleeRecovery = MELEE_TIMING.duration - MELEE_TIMING.contact;

function fragLimit(mode) {
  const value = mode?.equipment === undefined ? mode?.grenadesPerLife :
    mode.equipment.find(slot => slot.id === 'frag')?.perLife;
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

// One core serves one round. connect() starts a worker or attaches a private
// adapter to an already joined room. RoomSession owns the network transport,
// scene-ready handshake and recovery across rounds.
export function createMatchCore({
  connection: net, mapData, modeId, cooperative = false, networked = false, classic = false, connect, signal,
  onEvent = () => {}, onError = () => {}, onDeployment,
}) {
  signal?.throwIfAborted();
  const panes = new PaneCollisions(mapData.glass || []);
  const world = new World(mapData.colliders.concat(panes.boxes), mapData.bounds, mapData.requireSupport === true);
  const listeners = new AbortController();
  const stream = new SnapshotStream(net.timing?.interpolationMs);
  const state = {
    phase: 'ready', tick: 0, timeLeft: 0, winner: -1, scores: [0, 0], scoreLimit: 0,
    me: null, players: [], room: null, snapshots: null, paused: false, ads: false, reloading: false, draw: 0, stepOff: 0,
  };
  // The infected use a separate snapshot list and a slower reliable status
  // stream. Neither is part of the player roster or team progression.
  let cueLeft = 0, interacted = false, ended = false;
  if (cooperative) Object.assign(state, { coop: null, coopAge: 0, cue: null, zombies: [] });
  // Only the local solo worker supplies classic poses. Pair its side message
  // with the corresponding binary snapshot before changing the eye height.
  const classicSolo = classic && !networked && !cooperative;
  let classicFrame, lowStance = false;
  // Adapter-supplied presentation timings are local only. The host enforces
  // the actual shot interval, magazine capacity and reload completion.
  let handling, slots, waitForShotAck, workerReadyTick = 0, tapUntil = 0;
  function configureLoadout(options) {
    if (listeners.signal.aborted) return;
    ({ handling, slots } = options);
  }
  function movement(id) {
    if (handling?.[id]?.movement) return handling[id].movement;
    return WEAPON_BY_ID[id].build?.stockMovementOnly ? undefined : balance[id].stats;
  }
  function resetCycle() {
    tapUntil = 0;
    state.shotAge = Infinity;
    state.meleeTime = 0;
    state.reloadQueued = false;
  }
  resetCycle();
  let initialEquip, startPromise, resolveStart, rejectStart, startTimeout, readyRound;
  function completeStart() {
    clearTimeout(startTimeout);
    resolveStart(state);
    resolveStart = rejectStart = null;
  }
  function dispose(reason) {
    if (listeners.signal.aborted) return;
    listeners.abort();
    clearTimeout(startTimeout);
    rejectStart?.(reason ?? listeners.signal.reason);
    resolveStart = rejectStart = null;
    stream.reset();
    pending.length = shots.length = 0;
    void net.leave();
  }
  function fail(error) {
    if (listeners.signal.aborted) return;
    const joining = !!rejectStart;
    dispose(error);
    if (!joining) onError(error);
  }

  const specs = new Map(), pending = [], shots = [];
  const previous = {}, error = {}, velocity = {}, stairs = {};
  let predicted, accumulator = 0, seq = 0, shotSeq = 0, nonce = 0;
  let jumpRequest = 0, slideRequest = 0, jumpHeld = false;
  let fireDelay = 0, switchTo, afterShot, reloadRequest, grenadeDelay = 0;
  let fireHeld = false, reloadHeld = false, grenadeHeld = false, meleeHeld = false;
  let receivedAt = -Infinity, updatedAt = 0, readyAt = 0, nextInput = 0, interruptUntil = 0;
  let reloadReserve = 0, reloadDeadline = 0, inferredRTT = 0;
  function stale(now) {
    return networked && now - receivedAt > staleInputMs;
  }
  function clearInput() {
    afterShot = null;
    tapUntil = 0;
    jumpRequest = slideRequest = 0;
    state.ads = jumpHeld = fireHeld = reloadHeld = grenadeHeld = meleeHeld = false;
    if (networked) {
      pending.length = 0;
      resetCycle();
    }
  }
  function rebase() {
    // A resumed seat retains its life and equipment. Its previous commands,
    // interpolation clock and unconfirmed shots belong to the old connection.
    stream.reset();
    clearInput();
    shots.length = shotSeq = nextInput = inferredRTT = 0;
    receivedAt = -Infinity;
    predicted = switchTo = reloadRequest = null;
    accumulator = readyAt = grenadeDelay = state.draw = state.stepOff = 0;
    state.snapshots = null;
    state.players = [];
    state.reloading = false;
    if (cooperative) {
      state.coop = state.cue = null;
      state.zombies = [];
      interacted = false;
    }
  }
  function send(command, shot) {
    const sent = net.send(command);
    if (networked && shot) {
      // A blocked writer may release the first command long after the
      // trigger. Start the next network interval from actual delivery to
      // the transport, even if its original animation has already ended.
      void sent.then(at => { shot.sentAt = Number.isFinite(at) ? at : performance.now(); }, fail);
    } else void sent.catch(fail);
  }
  function interact() {
    const self = state.coop?.self;
    if (!cooperative || listeners.signal.aborted || state.paused || state.phase !== 'live' || stale(performance.now()) ||
        !state.me || !self?.interaction || self.acting || self.spectator || interacted) return false;
    // An old drone prompt can outlive the standing snapshot by a few ticks.
    // Wait for the actual downed offer before sending a self-revive.
    if (!state.me.alive && !(self.down > state.coopAge)) return false;
    interacted = true;
    send({ type: 'coop-interact' });
    return true;
  }
  function start(options = {}) {
    if (listeners.signal.aborted) return Promise.reject(listeners.signal.reason);
    if (startPromise) return startPromise;
    initialEquip = networked ? undefined : options.initialEquip;
    configureLoadout(options);
    waitForShotAck = !networked && options.waitForShotAck;
    // Install the pending join before invoking the adapter. It can deliver
    // the first snapshot or a disconnect synchronously from connect().
    startPromise = new Promise((resolve, reject) => {
      resolveStart = resolve;
      rejectStart = reject;
    });
    startTimeout = setTimeout(() => fail(Error('对局启动超时。')), 45000);
    try { Promise.resolve(connect(net, options)).catch(fail); }
    catch (error) { fail(error); }
    return startPromise;
  }
  function setPaused(value) {
    if (listeners.signal.aborted || state.paused === value || state.phase === 'over') return;
    state.paused = value;
    if (value) {
      clearInput();
      // Release the last movement input even when there is no host pause.
      const me = state.me;
      if (me?.alive && state.phase === 'live' && predicted)
        net.input({ seq: ++seq, forward: 0, right: 0, buttons: 0, yaw: me.yaw, pitch: me.pitch });
    }
    if (!networked) net.setPaused?.(value);
  }
  // Go buffers one shot until its fire interval expires. Either of these
  // commands can cancel that shot, even if both arrived on the same tick.
  // Hold one tap until the host confirms the last round. Reload has
  // its own host-side queue and must not be delayed here.
  function interruptWeapon(command) {
    tapUntil = 0;
    if ((networked || (waitForShotAck && command.type !== 'melee')) && shots.length) {
      afterShot = command;
      if (networked) interruptUntil = performance.now() + staleInputMs + latency();
      return;
    }
    afterShot = null;
    if (command.type === 'melee') {
      resetCycle();
      state.meleeTime = MELEE_TIMING.duration;
      reloadRequest = null;
      setReload(0);
      onEvent({ type: 'melee', local: true, id: state.me.id });
      return;
    } else if (command.type === 'equip') {
      switchTo = command.weapon;
    } else {
      resetCycle();
      grenadeDelay = .5;
      fireDelay = Math.max(fireDelay, .25);
      reloadRequest = null;
      setReload(0);
    }
    send(command);
  }
  function equip(id) {
    if (listeners.signal.aborted || state.paused || !state.me?.alive || state.phase !== 'live' || stale(performance.now()) ||
        (slots && id !== slots.primary && id !== slots.secondary) || !specs.has(id) || id === state.me.weapon || switchTo || afterShot || state.meleeTime > 0) return false;
    interruptWeapon({ type: 'equip', weapon: id });
    return true;
  }
  function setReload(remaining) {
    const me = state.me;
    state.reloading = me.reloading = !!(reloadRequest || remaining);
    const spec = specs.get(me.weapon);
    me.individualReload = !!spec?.reloadStep;
    const duration = spec?.reloadStep || spec?.reload;
    me.reloadProgress = remaining && duration ? clamp(1 - remaining / (1000 * duration), 0, 1) : 0;
  }
  function finish(e) {
    ended = true;
    resetCycle();
    state.phase = 'over';
    state.winner = e.winner ?? state.winner;
    state.scores = e.scores ?? state.scores;
    state.ads = false;
    if (cooperative) {
      state.cue = null;
      state.zombies = [];
    }
    // A reliable round-end or final roster can beat every datagram. No
    // spawn frame can arrive after finish, so retire the startup timer now.
    if (networked && resolveStart) completeStart();
    if (!networked) net.setPaused?.(true);
  }
  function receive(e) {
    const me = state.me;
    if (cooperative || networked) {
      // One core serves a single round. The worker's initial lobby has round
      // zero, then round-start arrives before the first countdown roster.
      const room = state.room;
      if (room?.phase === 'over' || (room?.room != null && e.room != null && room.room !== e.room) ||
          (room?.round > 0 && e.round != null && e.round !== room.round)) return;
      if (state.phase === 'over' && e.type !== 'round-end' && !(e.type === 'room' && e.phase === 'over')) {
        // The last datagram may beat reliable feedback, or be the only
        // final message before a disconnect. Let the same seat recover its
        // report without rebasing movement or reopening the finished round.
        if (networked && !ended) {
          const resume = e.type === 'welcome' && e.room === room?.room && e.id === net.id;
          if (resume || e.type === 'damage' || e.type === 'kill' || (cooperative && e.type === 'zombie-hit'))
            onEvent(e);
        }
        return;
      }
    }
    if (networked && stream.defer(e, performance.now())) return;
    panes.receive(e);
    switch (e.type) {
      case 'classic':
        if (classicSolo && e.tick > state.tick) classicFrame = e;
        return;
      case 'k9':
        if (!classicSolo || state.phase !== 'live') return;
        break;
      case 'error':
        if (networked) return; // RoomSession owns command and connection errors.
        return fail(Error(e.message));
      case 'welcome':
      case 'loadout':
        if (networked && e.type === 'welcome') {
          rebase();
          seq = e.inputSeq || 0;
        } else seq = Math.max(seq, e.inputSeq || 0);
        for (const spec of e.weapons || []) specs.set(spec.id, spec);
        if (e.type === 'welcome' && initialEquip) send({ type: 'equip', weapon: initialEquip });
        break;
      case 'room':
        if (e.mapId !== mapData.mapId || e.mapVersion !== mapData.version || e.modeId !== modeId)
          return fail(Error('房间与所选地图或模式不一致。'));
        if (e.round < state.room?.round) return;
        state.room = cooperative && e.phase === 'over' && !e.modeState
          ? { ...e, modeState: state.room?.modeState } : e;
        state.scoreLimit = e.scoreLimit;
        // The host can end a round between snapshots. The final room
        // includes the deciding kill and score even after the worker pauses.
        if (e.phase === 'over' && (networked || me)) {
          const seat = me && e.players?.find(p => p.id === me.id);
          if (seat) for (const field of ['score', 'kills', 'deaths'])
            if (Number.isSafeInteger(seat[field])) me[field] = seat[field];
          if ((networked || cooperative) && !ended) finish(e);
        }
        break;
      case 'coop-state':
      case 'coop-cue':
        if (!cooperative || !state.room?.round || e.round !== state.room.round ||
            (state.phase !== 'live' && state.room.phase !== 'live')) return;
        if (e.type === 'coop-state') {
          state.coop = e;
          state.coopAge = 0;
          interacted = false;
        } else {
          if (!(e.seconds > 0 && Number.isFinite(e.seconds))) return;
          state.cue = e;
          cueLeft = e.seconds;
        }
        break;
      case 'zombie-hit':
        // Go supplies point, dir, zone and kill on this one event. Forward
        // it intact without synthesizing a player kill or predicting score.
        if (!cooperative || state.phase !== 'live') return;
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
        if (resolveStart && initialEquip && e.requested === initialEquip)
          return fail(Error('无法装备所选武器。'));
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
        if (me && e.victim === me.id && (!networked || me.alive)) {
          resetCycle();
          if (networked) clearInput();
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
        if (networked && ended) return;
        if (cooperative) {
          if (!state.room?.round || ended) return;
          if (e.modeState) state.room = { ...state.room, modeState: e.modeState };
        }
        finish(e);
        break;
    }
    onEvent(e);
  }

  // Keep authoritative packets immutable for the remote actor interpolator.
  // Only the local presentation is corrected from the acknowledged inputs.
  function snapshot(frame) {
    if ((cooperative || networked) && (state.room?.phase === 'over' || (state.me && frame.tick <= state.tick))) return;
    if (networked) {
      if (!state.room || !startPromise || ended || frame.phase === 'lobby' ||
          (frame.phase === 'countdown' && state.phase === 'live') || (state.phase === 'over' && frame.phase !== 'over') ||
          (frame.round != null && frame.round !== state.room.round)) return;
      const self = frame.players.find(p => p.id === net.id);
      // A late datagram from before a reliable kill must not grant a
      // fresh life, ammunition and grenades during the respawn countdown.
      if (!self || self.deaths < state.me?.deaths) return;
    }
    const now = performance.now();
    if (stale(now)) clearInput();
    // K9 hit checks rewind to the same displayed tick as the other actors.
    // Include the matched poses in history without modifying a wire packet.
    const paired = classicSolo && classicFrame?.tick === frame.tick;
    const row = stream.push(paired ? { ...frame, classic: classicFrame } : frame, now).get(net.id);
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
    if (paired) {
      state.classic = classicFrame;
      classicFrame = null;
      lowStance = live && row.alive && state.classic.stance !== 'stand';
    }
    if (cooperative) state.zombies = live ? frame.zombies ?? [] : [];
    const me = state.me ??= { life: 0, grenades: 0 };
    const restoring = networked && !predicted;
    const spawn = row.alive && (!me.alive || (networked && row.deaths > me.deaths));
    const yaw = spawn || !predicted ? row.yaw : me.yaw;
    const pitch = spawn || !predicted ? row.pitch : me.pitch;
    if (spawn || !row.alive) {
      if (networked) clearInput();
      pending.length = shots.length = 0;
      jumpRequest = slideRequest = grenadeDelay = 0;
      jumpHeld = false;
      state.ads = false;
      switchTo = null;
      if (spawn) {
        me.life++;
        me.grenadeLimit = fragLimit(state.room.modeState);
        me.grenades = me.grenadeLimit;
      }
    }
    if (spawn || !row.alive || row.weapon !== me.weapon || !live || restoring) {
      afterShot = null;
      reloadRequest = null;
      resetCycle();
      fireDelay = networked ? 0 : row.cooldown / 1000;
      state.draw = live && !spawn && !restoring && row.alive && row.weapon !== me.weapon ? 1 : 0;
    }
    if (row.weapon === switchTo) switchTo = null;
    if (row.jumpHeld) jumpRequest = 0;
    if (row.sliding) slideRequest = 0;
    Object.assign(me, row, { yaw, pitch });
    if (networked) {
      // Input ACKs survive resume. Shot ACKs survive a new round on the
      // same connection but restart from zero after a new welcome.
      seq = Math.max(seq, row.ack || 0);
      // ApplyInput only accepts a gap of 1024. If the upstream datagrams
      // alone went missing, recover before the next batch of up to six
      // steps would leave every subsequent input outside that window.
      if (seq - row.ack > 1024 - 6) {
        seq = row.ack;
        nextInput = pending.length = 0;
      }
      const maxPending = Math.ceil((staleInputMs + latency()) / (STEP * 1000));
      if (pending.length > maxPending) pending.splice(0, pending.length - maxPending);
      shotSeq = Math.max(shotSeq, row.shotAck || 0);
      me.shotAck = row.shotAck;
      receivedAt = now;
      syncCooldown(row, now);
      if (reloadRequest && (me.reserve < reloadReserve || now >= reloadDeadline)) reloadRequest = null;
    }
    if (!live || row.shotAck === undefined) shots.length = 0;
    if (waitForShotAck) {
      // An ACK means received, not fired. The worker can run behind the
      // render clock. Keep its cooldown on its own timeline, rounding up
      // because the wire format truncates milliseconds.
      const spec = specs.get(row.weapon);
      if (spec?.reloadStep && row.reload && row.cooldown <= row.reload) {
        // During a shell insert Go reports the later of the insert and the
        // previous shot deadline. Retain the latter across inserts, even if
        // the first ACK arrived together with the reload.
        if (shots.length && shots[0].seq <= row.shotAck) workerReadyTick = frame.tick + spec.interval / STEP;
      } else workerReadyTick = frame.tick + ((row.cooldown || 0) + 1) / (1000 * STEP);
    }
    while (shots.length && shots[0].seq <= row.shotAck) shots.shift();
    for (const shot of shots) if (shot.weapon === row.weapon && me.ammo > 0) me.ammo--;
    if (me.reload) reloadRequest = null;
    setReload(live && row.alive && state.meleeTime <= 0 ? me.reload : 0);

    const before = predicted;
    if (lowStance) pending.length = 0;
    predicted = replayMotion(row, pending, world, movement(row.weapon), live);
    if (!before || spawn || !row.alive || lowStance || !smoothCorrection(before, predicted, previous, error)) {
      if (!lowStance || spawn) accumulator = 0;
      resetStairRise(stairs);
      state.stepOff = 0;
      velocity.x = predicted.vx;
      velocity.z = predicted.vz;
      for (const k of axes) {
        previous[k] = predicted[k];
        error[k] = 0;
      }
    }
    present(0);
    // Deliver early effects against the first complete roster without
    // re-applying damage or deaths already represented by that snapshot.
    if (networked && !stream.ready) stream.flush(now, onEvent);
    // Never expose a transient slot-zero snapshot with the selected gun in hand.
    if (resolveStart && (!initialEquip || row.weapon === initialEquip)) completeStart();

    // A decoded spawn is insufficient on slow GPUs. The presentation host
    // acknowledges after the selected weapon and the scene are on screen.
    const room = state.room;
    if (!networked && !resolveStart && room.deploying && frame.phase === 'countdown' && readyRound !== room.round) {
      const round = readyRound = room.round;
      let acknowledged = false;
      const ready = () => {
        if (acknowledged || listeners.signal.aborted || state.room?.round !== round ||
            state.phase !== 'countdown' || !state.room.deploying) return;
        acknowledged = true;
        send({ type: 'scene-ready', round });
      };
      if (onDeployment) onDeployment(ready);
      else ready();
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
    me.eyeY = me.y + (lowStance ? state.classic.eye : me.sliding ? .72 : me.crouch ? 1.04 : 1.62);
    // Mirror the native camera's decay independently of combat eye height.
    // Limit parallax on tightly spaced steps to one maximum climb (42 cm).
    state.stepOff = Math.max(-.42, (state.stepOff - consumeStairRise(stairs, alpha)) * Math.exp(-13 * dt));
  }

  function latency() {
    return clamp(net.metrics?.rttMs || inferredRTT, 0, staleInputMs);
  }
  function syncCooldown(row, now) {
    // The first ping can trail the first burst. Until then use an ACK with
    // a running cooldown, subtracting the elapsed part of that interval
    // and half a simulation step for scheduling uncertainty.
    if (!net.metrics?.rttMs && row.cooldown && !row.reload) {
      const shot = shots.find(s => s.seq === row.shotAck && s.weapon === row.weapon);
      if (shot && row.cooldown <= shot.interval * 1000)
        inferredRTT = now - shot.sentAt - (shot.interval + STEP / 2) * 1000 + row.cooldown;
    }
    // A snapshot travels one way and a new command travels back. Compare
    // their deadlines on the local monotonic clock, never against uptime
    // from another machine. Round truncated cooldown milliseconds up.
    const origin = now - latency();
    const spec = specs.get(row.weapon);
    if (spec?.reloadStep && row.reload && row.cooldown <= row.reload) {
      // The insert can be interrupted but cannot cancel an earlier shot.
      if (shots[0]?.seq <= row.shotAck) readyAt = origin + spec.interval * 1000;
    } else readyAt = row.cooldown ? origin + row.cooldown + 1 : 0;
    if (state.paused) {
      state.draw = 0;
      fireDelay = 0;
    }
  }
  function networkBlocked(now, weapon, spec) {
    // A pending write differs from an unacknowledged command already on
    // its way to the server. Do not build a burst behind a stalled writer.
    if (net.metrics?.queuedCommands > 0) return true;
    // Do not serialize automatic fire behind a round trip. Project each
    // unconfirmed shot only once and leave space for Go's single buffer
    // slot, even on guns whose interval is shorter than five ticks.
    let deadline = readyAt;
    for (const shot of shots) {
      if (shot.weapon !== weapon) continue;
      if (now - shot.sentAt > staleInputMs + latency()) return true;
      deadline = Math.max(deadline, shot.sentAt) + shot.interval * 1000;
    }
    const window = Math.min(shotBufferTicks * STEP, spec.interval - STEP);
    return deadline - now > window * 1000;
  }

  function move(dt, input) {
    const me = state.me;
    // The host consumes the latest input on its own clock. Preserve short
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
    // Sample movement before the dive command even on a sub-tick frame.
    // The normal movement solver cannot predict the worker's dive arc,
    // belly slide or crawl. Keep sending steering without replaying them.
    const dive = classicSolo && input.dive;
    let directionNeeded = dive;
    while (accumulator >= STEP || directionNeeded) {
      directionNeeded = false;
      const cmd = {
        seq: ++seq, forward: clamp(input.forward || 0, -1, 1), right: clamp(input.right || 0, -1, 1),
        yaw: me.yaw, pitch: me.pitch, buttons,
      };
      if (accumulator < STEP || lowStance) {
        if (accumulator >= STEP) accumulator -= STEP;
        net.input(cmd);
        continue;
      }
      accumulator -= STEP;
      for (const k of axes) previous[k] = predicted[k];
      recordStairRise(stairs, world.move(predicted, cmd, movement(me.weapon)));
      // Walking into a wall leaves desired speed in the solver. Drive the
      // weapon and footsteps with the displacement that actually occurred.
      velocity.x = (predicted.x - previous.x) / STEP;
      velocity.z = (predicted.z - previous.z) / STEP;
      rememberInput(pending, cmd);
      if (!networked || cmd.seq >= nextInput) {
        if (networked) nextInput = cmd.seq + (net.timing?.inputEveryTicks || ONLINE_TIMING.inputEveryTicks);
        net.input(cmd);
      }
    }
    if (dive) send({ type: 'dive' });
    if (classicSolo && input.k9) send({ type: 'k9' });
    present(dt);
  }

  function combat(dt, input, now) {
    const me = state.me, spec = specs.get(me.weapon);
    const pressed = input.fire && !fireHeld;
    let fire = pressed || (input.fire && balance[me.weapon].stats.auto);
    const cycle = handling?.[me.weapon]?.cycle;
    if (cycle) state.shotAge += dt;
    const reload = state.reloadQueued || (input.reload && !reloadHeld);
    const grenade = input.grenade && !grenadeHeld;
    const melee = input.melee && !meleeHeld;
    // Preserve cadence across frame boundaries without banking idle time.
    // Carry up to one render frame of overshoot for continuous fire.
    // A single simulation tick loses rounds at 20–30 fps. Stay within
    // the host buffer and never accrue credit while otherwise blocked.
    const continuous = fire && fireHeld && !me.reloading && !switchTo && !state.draw && state.meleeTime <= 0;
    fireDelay = Math.max(continuous ? -Math.min(dt, 4 * STEP) : 0, fireDelay - dt);
    // When a fast automatic gun spans fewer than two render frames, a
    // single tick of lead avoids missing a whole frame. Carry that time
    // into the next interval so the sustained fire rate cannot increase.
    const lead = networked && continuous && spec?.interval < 2 * dt ? STEP : 0;
    fireHeld = input.fire;
    reloadHeld = input.reload;
    grenadeHeld = input.grenade;
    meleeHeld = input.melee;
    grenadeDelay -= dt;
    state.draw = Math.max(0, state.draw - dt / .35);
    if (!spec || switchTo) return;
    if (networked && now >= interruptUntil) afterShot = null;
    if (afterShot) {
      if (!shots.length) interruptWeapon(afterShot);
      return;
    }
    if (slots && input.equip) {
      const swap = me.weapon === slots.primary ? slots.secondary : slots.primary;
      const next = input.equip === 'swap' ? swap : slots[input.equip];
      if (equip(next)) return;
    }
    const { id, yaw, pitch, weapon } = me;
    if (melee && state.meleeTime <= 0) {
      interruptWeapon({ type: 'melee' });
      return;
    }
    if (state.meleeTime > 0) {
      // Drive the strike and the hand pose from the same clock. A frame may
      // straddle contact or even the entire recovery. Emit contact only once.
      const next = state.meleeTime - dt;
      if (state.meleeTime > meleeRecovery + 1e-7 && next <= meleeRecovery + 1e-7)
        send({ type: 'melee', tick: stream.viewTick(now, state.tick), yaw, pitch });
      state.meleeTime = next > 1e-7 ? next : 0;
      return;
    }
    if (grenade && grenadeDelay <= 0 && me.grenades > 0) {
      const command = state.room.modeState.equipment === undefined ?
        { type: 'throw-grenade' } : { type: 'use-equipment', equipment: 'frag' };
      interruptWeapon({ ...command, round: state.room.round, yaw, pitch });
      return;
    }
    state.reloadQueued = false;
    if (networked || waitForShotAck) {
      // Hold a fresh tap only when the local gun is otherwise ready. Never
      // queue a burst after releasing automatic fire or interrupt a shell
      // insert before the host can actually accept the round.
      if (reload) tapUntil = 0;
      if (tapUntil > now) fire = true;
      const blocked = networked ? fireDelay > lead || networkBlocked(now, weapon, spec) :
        shots.length || workerReadyTick - state.tick > shotBufferTicks;
      if (blocked) {
        if (pressed && !reload && fireDelay <= (networked ? tapWindowMs / 1000 : 0) &&
            !state.draw && me.ammo && (!me.reloading || spec.reloadStep))
          tapUntil = now + tapWindowMs;
        if (me.ammo) fire = false;
      } else tapUntil = 0;
    }
    if (me.reloading) {
      // Tube-fed guns can fire a confirmed shell before the next insert.
      // Treat a shot as an interruption only when the host can accept it.
      if (!spec.reloadStep || !fire || !me.ammo || fireDelay > 0) return;
      reloadRequest = null;
      setReload(0);
    }
    if ((reload || (fire && !me.ammo)) && me.ammo < spec.mag && me.reserve > 0) {
      if (cycle && state.shotAge < cycle.duration) {
        state.reloadQueued = true;
        return;
      }
      reloadRequest = ++nonce;
      if (networked) {
        reloadReserve = me.reserve;
        reloadDeadline = now + (spec.reload || 2) * 1000 + 500 + latency();
      }
      setReload(0);
      send({ type: 'reload', weapon, nonce });
      return;
    }
    if (!fire || fireDelay > lead || !me.ammo || state.draw > 0) return;
    if (cycle) state.shotAge = 0;
    fireDelay += spec.interval;
    me.ammo--;
    let shot;
    if (me.shotAck !== undefined) {
      shot = { seq: ++shotSeq, weapon, sentAt: now, interval: spec.interval };
      shots.push(shot);
      if (shots.length > 64) shots.shift();
    }
    send({ type: 'shot', weapon, tick: stream.viewTick(now, state.tick), shotSeq, yaw, pitch }, shot);
    const cos = Math.cos(pitch);
    // Visual pellet data stays local. One trigger still sends one command.
    onEvent({ type: 'shot', local: true, id, weapon, x: me.x, y: me.eyeY, z: me.z,
      dx: -Math.sin(yaw) * cos, dy: Math.sin(pitch), dz: -Math.cos(yaw) * cos,
      pellets: spec.pellets, spread: spec.spread, range: spec.range });
  }

  function update(dt, input = {}) {
    const me = state.me;
    if (listeners.signal.aborted || !me || state.paused || state.phase === 'over') return state;
    const now = performance.now();
    if (stale(now)) {
      clearInput();
      return state;
    }
    if (networked) {
      if (now - updatedAt > staleInputMs) clearInput();
      updatedAt = now;
    }
    state.snapshots = stream.sample(now);
    if (cooperative && state.phase === 'live') {
      if (state.coop) state.coopAge += dt;
      if (state.cue && (cueLeft -= dt) <= 0) state.cue = null;
      if (input.interact) interact();
    }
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
  signal?.addEventListener('abort', () => dispose(signal.reason), { once: true, signal: listeners.signal });
  listen('event', receive);
  listen('snapshot', snapshot);
  listen('disconnected', message => fail(Error(message)));
  return { mapData, world, state, start, update, equip, interact, setPaused, configureLoadout, dispose };
}
