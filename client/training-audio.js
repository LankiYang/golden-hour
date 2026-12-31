import { incomingBearing } from './training-feedback.js';

// Dry, mono transients. The crack, filtered noise and low pressure impulse
// share a single envelope and a single source, including on automatic fire.
//                seconds, cutoff Hz, body, crack, impact Hz
const envelopes = {
  shot:         [.28, 850, 1.7, .94, 115],
  heavy:        [.39, 610, 2.1, .83, 88],
  compact:      [.17, 1350, 1.2, .86, 156],
  scatter:      [.41, 1250, 1.9, .78, 78],
  suppressed:   [.14, 510, 1.5, .12, 165],
  blast:        [1.36, 260, 3.2, .57, 62],
  click:        [.075, 5100, .86, .55, 0],
  step:         [.16, 560, 1.75, .16, 92],
  melee:        [.19, 1100, 1.2, .08, 0],
  hit:          [.078, 7400, .74, .74, 440],
  kill:         [.19, 3100, 1.22, .92, 315],
  hurt:         [.23, 450, 1.9, .36, 104],
  reload:       [.17, 2250, 1.36, .43, 0],
  countdown:    [.102, 720, .36, .29, 1120],
};

function render(context, [duration, cutoff, body, crack, impact]) {
  const hz = context.sampleRate;
  const buffer = context.createBuffer(1, Math.ceil(hz * duration), hz);
  const data = buffer.getChannelData(0);
  const damping = 1 - Math.exp(-2 * Math.PI * cutoff / hz);
  let low = 0, phase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / data.length, noise = Math.random() * 2 - 1;
    low += (noise - low) * damping;
    phase += 2 * Math.PI * impact / hz * (1 - .61 * t);
    const pressure = Math.sin(phase) * .6 * (1 - t);
    const sample = low * body + pressure + noise * crack * Math.exp(-42 * t);
    data[i] = Math.tanh(sample) * (1 - t) ** 3;
  }
  return buffer;
}

export function createEffectsAudio({ sharedContext, volume } = {}) {
  const buffers = new Map(), voices = new Set();
  let context, output, limiter, enabled = false, active = true, disposed = false, generation = 0;

  function release(voice, stop = false) {
    if (!voices.delete(voice)) return;
    voice.source.onended = null;
    if (stop) voice.source.stop();
    for (const node of voice.nodes) node.disconnect();
  }
  function silence() {
    generation++;
    for (const voice of voices) release(voice, true);
  }
  function enable(on) {
    if (disposed) return;
    if (on && !enabled) generation++;
    enabled = on;
    if (!on) {
      silence();
      if (!sharedContext) void context?.suspend?.().catch(() => {});
      return;
    }
    // Unlock on the start gesture, even while the round is still loading.
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context && !sharedContext) return;
    if (!context) {
      try { context = sharedContext || new Context(); } catch { return; }
      output = context.createGain();
      // Co-located shots can sum coherently. Leave 5x input headroom
      // and softly limit their sum without a look-ahead or delayed tail.
      if (context.createWaveShaper) {
        limiter = context.createWaveShaper();
        limiter.curve = Float32Array.from({ length: 2049 }, (_, i) => .96 * Math.tanh((i / 1024 - 1) * 5 / .96));
        limiter.connect(context.destination);
      }
      output.gain.value = limiter ? .65 / 5 : .65;
      output.connect(limiter ?? context.destination);
      for (const [key, envelope] of Object.entries(envelopes)) buffers.set(key, render(context, envelope));
    }
    void context.resume().catch(() => {});
  }
  function setActive(playing) {
    if (playing === active) return;
    active = playing;
    if (!active) {
      silence();
      if (!sharedContext) void context?.suspend?.().catch(() => {});
    } else {
      generation++;
      if (enabled) void context?.resume().catch(() => {});
    }
  }
  function play(key, level, rate = 1, { pan = 0, cutoff, priority = 1 } = {}) {
    if (!active || !enabled || disposed || context?.state !== 'running' || !buffers.has(key) ||
        !Number.isFinite(level) || level < .008 || !Number.isFinite(pan)) return;
    // A distant burst must never evict a close shot or a hit confirmation.
    if (voices.size >= 16) {
      let weakest;
      for (const v of voices) {
        if (!weakest || v.priority < weakest.priority || (v.priority === weakest.priority && v.level < weakest.level))
          weakest = v;
      }
      if (priority < weakest.priority || (priority === weakest.priority && level < weakest.level)) return;
      release(weakest, true);
    }
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = buffers.get(key);
    source.playbackRate.value = rate * (.97 + .06 * Math.random());
    gain.gain.value = level * (volume?.() ?? 1);
    const nodes = [source, gain];
    if (cutoff && context.createBiquadFilter) {
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = Math.min(context.sampleRate / 2, cutoff);
      filter.Q.value = -3;
      nodes.push(filter);
    }
    if ((pan || cutoff) && context.createStereoPanner) {
      const stereo = context.createStereoPanner();
      stereo.pan.value = pan;
      nodes.push(stereo);
    }
    for (let i = 0; i < nodes.length; i++) nodes[i].connect(nodes[i + 1] ?? output);
    const voice = { nodes, source, priority, level };
    voices.add(voice);
    source.onended = () => release(voice);
    source.start();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    silence();
    buffers.clear();
    output?.disconnect();
    limiter?.disconnect();
    if (!sharedContext) void context?.close().catch(() => {});
    context = output = limiter = null;
  }
  return { enable, setActive, play, dispose, get generation() { return generation; } };
}

// Sample the listener when the sound starts. The camera looks down -Z,
// with right vector (cos(yaw), 0, -sin(yaw)). Short cues behind the listener
// lose some high end even when both channels have equal level.
function direction(me, dx, dz) {
  const cos = Math.cos(me.yaw), sin = Math.sin(me.yaw);
  const range = Math.max(.001, Math.hypot(dx, dz));
  return { pan: .91 * (dx * cos - dz * sin) / range, rear: Math.max(0, (dx * sin + dz * cos) / range) };
}

const shots = {
  ar: ['shot', .54, 1], acr: ['shot', .51, 1.12], scar: ['heavy', .59, 1.13],
  rpk: ['heavy', .57, 1], mk14: ['heavy', .63, .88], m200: ['heavy', .79, .7],
  smg: ['compact', .46, 1.08], vector: ['compact', .42, .93], pistol: ['compact', .44, 1.25],
  shotgun: ['scatter', .72, .89],
};

// All cadence and gameplay state here is per round. No timers can fire
// after pause, weapon switch or respawn. Only the buffer bank spans rounds.
export function createCombatSounds(audio) {
  const strides = new Map();
  let listener, step = 0, countdown, pending, wound, generation, reload, lastTick;
  function at(key, level, rate, p, scale, priority = 0) {
    if (!listener || !p) return;
    const dx = p.x - listener.x, dz = p.z - listener.z;
    const distance = Math.hypot(dx, p.y - (listener.eyeY ?? listener.y), dz);
    const { pan, rear } = direction(listener, dx, dz);
    const cutoff = 17000 / (1 + .045 * distance + 2 * rear);
    audio.play(key, level / (1 + distance / scale), rate, { pan, cutoff, priority });
  }
  function event(e, me, preset, state) {
    if (!me || state?.paused) return;
    listener = me;
    if (e.type === 'shot') {
      if (!e.local && e.id === me.id) return;
      const [key, level, rate] = shots[e.weapon] ?? shots.ar;
      if (!e.local) at(key, level * .84, rate, e, 7);
      else if (preset?.flashScale < 1) audio.play('suppressed', level * .45, rate, { priority: 2 });
      else audio.play(key, level, rate, { priority: 2 });
    }
    // The host emits damage per pellet and kill after the fatal pellet.
    // Flush one confirmation per frame, preferring the strongest result.
    const equipmentHit = e.type === 'k9' && e.action === 'hit' && e.killer === me.id;
    if (e.type === 'damage' || e.type === 'kill' || e.type === 'zombie-hit' || equipmentHit) {
      if (generation !== audio.generation) pending = wound = null;
      generation = audio.generation;
      if (equipmentHit) {
        pending ??= e;
      } else if (e.type === 'zombie-hit') {
        if (e.attacker === me.id && (e.kill || (!pending?.kill && (!pending || e.head)))) pending = e;
      } else if (e.type === 'kill') {
        if (e.killer === me.id && e.victim !== me.id) pending = e;
      } else if (e.id === me.id) {
        if (!wound || e.amount > wound.amount)
          wound = { amount: e.amount, bearing: incomingBearing(e, me, state?.players, state?.zombies) };
      } else if (e.attacker === me.id && pending?.type !== 'kill' && (!pending || e.head)) pending = e;
    }
    if (e.type === 'reload') {
      if (e.id === me.id) {
        reload = { weapon: me.weapon, life: me.life, reserve: me.reserve };
        audio.play('reload', .36, .92);
      } else at('reload', .25, .95, state?.players?.find(p => p.id === e.id), 3);
    }
    if (e.type === 'grenade-stock') audio.play('click', .36, .7);
    if (e.type === 'melee' && e.local) audio.play('melee', .45);
    if (e.type === 'k9') {
      if (e.action === 'ready' || e.action === 'spawn')
        audio.play('countdown', .46, e.team === me.team ? 1.75 : .6, { priority: 2 });
      if (e.action === 'destroyed') at('blast', .42, 2, state?.classic?.k9?.find(dog => dog.team === e.team), 6);
    }
  }
  function feedback(me) {
    if (generation === audio.generation) {
      if (pending) {
        const kill = pending.type === 'kill' || pending.kill;
        audio.play(kill ? 'kill' : 'hit', kill ? .66 : .48, pending.type === 'k9' ? 1.48 : pending.head ? 1.3 : 1,
          { priority: 3 });
      }
      if (wound) {
        const pan = wound.bearing === undefined ? 0 : .91 * Math.sin(wound.bearing + me.yaw);
        audio.play('hurt', .57, .96, { pan, priority: 3 });
      }
    }
    pending = wound = null;
    // A reserve change confirms a magazine transfer or one tube insert.
    // Aborted reloads don't leave behind a delayed closing sound.
    if (reload && me.alive && reload.weapon === me.weapon && reload.life === me.life) {
      if (me.reserve < reload.reserve) {
        reload.reserve = me.reserve;
        audio.play('click', .39, me.individualReload ? .84 : .63);
      }
      if (me.reloading) return;
    }
    reload = null;
  }
  function update(dt, me, speed, state) {
    listener = me;
    if (state?.paused) { pending = wound = null; return; }
    feedback(me);
    if (state?.phase === 'countdown') {
      if (state.room?.deploying) return;
      const seconds = Math.ceil(state.timeLeft);
      if (seconds >= 1 && seconds <= 3 && seconds !== countdown) {
        audio.play('countdown', .39);
        countdown = seconds;
      }
      return;
    }
    if (state && state.phase !== 'live') return;
    if (countdown) { audio.play('countdown', .49, 1.4); countdown = 0; }
    if (me.alive && me.ground && speed > .1 && !me.sliding) {
      step += speed * dt * 3;
      if (step >= 1) { step %= 1; audio.play('step', me.crouch ? .06 : .17, .88); }
    } else step = 0;

    // Use actual snapshot displacement. Repeated snapshots, wall pushes and
    // teleports cannot generate a burst of phantom steps.
    const players = state?.players;
    if (!players || (state.tick != null && state.tick === lastTick)) return;
    lastTick = state.tick;
    for (const id of strides.keys()) if (!players.some(p => p.id === id)) strides.delete(id);
    for (const p of players) {
      if (p.id === me.id || !p.alive || !p.ground || p.sliding || p.connected === false ||
          (p.x - me.x) ** 2 + (p.z - me.z) ** 2 > 18 ** 2) {
        strides.delete(p.id);
        continue;
      }
      const stride = strides.get(p.id);
      if (!stride) {
        strides.set(p.id, { x: p.x, z: p.z, travel: 0 });
        continue;
      }
      const distance = Math.hypot(p.x - stride.x, p.z - stride.z);
      stride.x = p.x;
      stride.z = p.z;
      stride.travel = distance > 2 ? 0 : stride.travel + distance;
      if (stride.travel >= 1.65) {
        stride.travel %= 1.65;
        at('step', p.crouch ? .08 : .29, .95, p, 3.3);
      }
    }
  }
  return { event, update,
    bounce: p => at('click', .42, .59, p, 4),
    explosion: p => at('blast', .95, 1, p, 14, 1),
  };
}
