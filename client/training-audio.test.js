import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createEffectsAudio, createTrainingFx } from './training-fx.js';
import { createCombatSounds } from './training-audio.js';
import { standalonePreset } from './weapon-presets.js';
import { WEAPON_IDS } from './weapon-catalog.js';

function fixture() {
  const calls = [];
  const audio = { play(key, level, rate = 1, options = {}) { calls.push({ key, level, rate, ...options }); } };
  const me = { id: 1, x: 0, y: 0, z: 0, yaw: 0, eyeY: 1.62, life: 1, alive: true, ground: true, weapon: 'ar', reserve: 30 };
  const state = { phase: 'live', players: [], me };
  const sounds = createCombatSounds(audio);
  const event = (e, preset) => sounds.event(e, me, preset, state);
  const update = (speed = 0) => sounds.update(.1, me, speed, state);
  return { calls, audio, me, state, sounds, event, update };
}

test('all ten weapon reports differ, a suppressor only changes the local report and no shot echo plays', () => {
  const { event, calls, me } = fixture();
  const shot = { type: 'shot', local: true, id: me.id };
  for (const weapon of WEAPON_IDS) event({ ...shot, weapon }, standalonePreset(weapon));
  assert.equal(new Set(calls.map(c => [c.key, c.rate].join())).size, WEAPON_IDS.length);
  const quiet = standalonePreset('ar', { muzzle: 'suppressor' });
  event({ ...shot, weapon: 'ar' }, quiet);
  assert.equal(calls.at(-1).key, 'suppressed');
  assert.ok(calls.at(-1).level < calls[0].level);
  event({ ...shot, weapon: 'ar', local: false }, quiet);
  assert.equal(calls.length, WEAPON_IDS.length + 1);
  event({ ...shot, weapon: 'ar', local: false, id: 2, x: 2, y: 1, z: 0 }, quiet);
  assert.equal(calls.at(-1).key, 'shot');
});

test('the listener turns with the camera, distant and rear shots are filtered', () => {
  const { event, calls, me } = fixture();
  const shoot = (x, z) => event({ type: 'shot', id: 2, weapon: 'pistol', x, y: 1, z });
  shoot(4, 0);
  shoot(32, 0);
  shoot(0, -4);
  shoot(0, 4);
  me.yaw = Math.PI;
  shoot(4, 0);
  const [near, far, front, back, turned] = calls;
  assert.ok(near.pan > .8 && turned.pan < -.8);
  assert.ok(far.level < near.level && far.cutoff < near.cutoff);
  assert.ok(back.cutoff < front.cutoff && front.pan === 0);
});

test('pellets share one hit marker, a fatal hit becomes one kill and self damage is never a hit', () => {
  const { event, calls, update } = fixture();
  const hit = { type: 'damage', id: 2, attacker: 1, amount: 12 };
  event(hit);
  event({ ...hit, head: true });
  event(hit);
  update();
  assert.equal(calls[0].key, 'hit');
  assert.ok(calls[0].rate > 1);
  event(hit);
  event({ ...hit, hp: 0 });
  event({ type: 'kill', killer: 1, victim: 2 });
  event({ ...hit, attacker: 3 });
  update();
  event({ ...hit, id: 1, attacker: 2, dir: [1, 0, 0] });
  event({ ...hit, id: 1 });
  update();
  update();
  assert.deepEqual(calls.map(c => c.key), ['hit', 'kill', 'hurt']);
  assert.ok(calls[2].pan < 0);
});

test('classic K9 repeated pellet hits share one confirmation and destruction uses the last known position', () => {
  const { state, me, event, calls, update } = fixture();
  state.classic = { k9: [{ team: 1, x: -3, y: 0, z: -1 }] };
  event({ type: 'k9', action: 'spawn', team: 1 });
  for (let i = 0; i < 6; i++) event({ type: 'k9', action: 'hit', team: 1, killer: me.id });
  update();
  event({ type: 'k9', action: 'destroyed', team: 1, killer: me.id });
  assert.deepEqual(calls.map(c => c.key), ['countdown', 'hit', 'blast']);
  assert.ok(calls[2].pan < 0);
});

test('incoming audio agrees with the HUD without revealing the position of a grenade thrower', () => {
  const { state, event, calls, update } = fixture();
  state.players = [{ id: 2, x: 5, z: 0 }];
  const damage = { type: 'damage', attacker: 2, id: 1, amount: 31 };
  event({ ...damage, weapon: 'frag' });
  update();
  event(damage);
  state.players[0].x = -5;
  update();
  assert.equal(calls[0].pan, 0);
  assert.ok(calls[1].pan > .8);
});

test('only confirmed magazine and shell transfers sound, interruption cancels the close', () => {
  const { me, event, calls, update } = fixture();
  const start = { type: 'reload', id: 1 };
  me.reloading = true;
  event({ type: 'reload-rejected', id: 1 });
  update();
  event(start);
  update();
  me.reloading = false;
  me.reserve -= 5;
  update();
  me.weapon = 'shotgun';
  me.reloading = me.individualReload = true;
  event(start);
  for (let i = 0; i < 2; i++) {
    me.reserve--;
    update();
    update();
  }
  me.reloading = false;
  update();
  me.weapon = 'pistol';
  me.reserve = 4;
  update();
  assert.deepEqual(calls.map(c => c.key), ['reload', 'click', 'reload', 'click', 'click']);
  assert.notEqual(calls[1].rate, calls[3].rate);
});

test('held deployment and repeated snapshots do not retrigger countdown or the start cue', () => {
  const { state, calls, update } = fixture();
  Object.assign(state, { phase: 'countdown', room: { deploying: true }, timeLeft: 3 });
  update();
  assert.equal(calls.length, 0);
  state.room.deploying = false;
  for (const value of [3, 2.9, 2, 1.05, 1, .1, 0]) { state.timeLeft = value; update(); }
  state.phase = 'live';
  update();
  update();
  assert.deepEqual(calls.map(c => c.key), Array(4).fill('countdown'));
  assert.ok(calls[3].rate > calls[2].rate);
});

test('steps follow travel, omit wall pushes, respawns, sliding and distant actors', () => {
  const { me, state, calls, update } = fixture();
  const remote = { ...me, id: 2, x: -4, vx: 5 };
  state.players = [remote];
  for (let i = 0; i < 8; i++) update();
  assert.equal(calls.length, 0);
  for (let i = 0; i < 4; i++) { remote.x += .5; update(1); }
  assert.deepEqual(calls.map(c => c.key), ['step', 'step']);
  assert.ok(calls.some(c => c.pan < 0));
  me.sliding = true;
  for (const x of [7, 40, 41, 42]) { remote.x = x; update(1); }
  remote.alive = false;
  for (const x of [4, 5, 6]) { remote.x = x; update(); }
  assert.equal(calls.length, 2);
});

test('training FX routes one spatial grenade bounce and explosion and keeps the visual effects disposable', () => {
  const { me, state, audio, calls } = fixture();
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.y = me.eyeY;
  const gfx = { scene, camera, renderer: { domElement: { height: 500 } } };
  const fx = createTrainingFx({ THREE, gfx, audio, world: {} });
  const grenade = { type: 'grenade', id: 8, pos: [2, 1, -1] };
  for (const e of [grenade, { ...grenade, bounce: true }, { ...grenade, explode: true }])
    fx.event(e, me, null, state);
  fx.update(.016, me, 0, false, state);
  assert.deepEqual(calls.map(c => c.key), ['click', 'blast']);
  assert.ok(calls.every(c => c.pan > 0));
  fx.dispose();
  assert.equal(scene.children.length, 0);
});

function mockContext(t) {
  const previous = globalThis.AudioContext;
  t.after(() => {
    if (previous === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = previous;
  });
  const sources = [], buffers = [], contexts = [];
  const node = () => ({
    connect(next) { this.next = next; }, disconnect() { this.next = null; },
  });
  globalThis.AudioContext = class {
    constructor() { this.state = 'suspended'; this.sampleRate = 44100; this.destination = {}; contexts.push(this); }
    createBuffer(channels, length) {
      assert.equal(channels, 1);
      const data = new Float32Array(length);
      buffers.push(data);
      return { getChannelData: () => data };
    }
    createGain() { return { ...node(), gain: {} }; }
    createWaveShaper() { return this.limiter = node(); }
    createStereoPanner() { return { ...node(), pan: {} }; }
    createBiquadFilter() { return { ...node(), frequency: {}, Q: {} }; }
    createBufferSource() {
      return { ...node(), playbackRate: {}, start() { sources.push(this); }, stop() { this.stopped = true; } };
    }
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
  };
  return { sources, buffers, contexts };
}

test('one bank of finite samples, bounded voices, priorities, and cleanup on end, pause, mute and exit', t => {
  const { sources, buffers, contexts } = mockContext(t);
  const audio = createEffectsAudio();
  audio.enable(false);
  assert.equal(contexts.length, 0);
  audio.setActive(false);
  audio.enable(true);
  const count = buffers.length;
  const { curve } = contexts[0].limiter;
  assert.equal(curve[1024], 0);
  assert.ok(curve.every(v => Math.abs(v) < 1));
  assert.ok(count && buffers.every(data => data.some(v => v !== 0) && data.every(v => Math.abs(v) <= 1)));
  audio.play('shot', .5);
  assert.equal(sources.length, 0);
  audio.setActive(true);
  audio.play('shot', .5, 1, { cutoff: 4000, pan: -.7 });
  const filter = sources[0].next.next;
  assert.equal(filter.frequency.value, 4000);
  assert.equal(filter.next.pan.value, -.7);
  sources[0].onended();
  assert.equal(sources[0].next, null);
  assert.equal(filter.next, null);
  for (let i = 0; i < 16; i++) audio.play('shot', .3);
  audio.play('step', .05, 1, { priority: 0 });
  assert.equal(sources.length, 17);
  audio.play('hit', .4, 1, { priority: 3 });
  assert.ok(sources[1].stopped);
  assert.equal(sources.filter(s => s.next).length, 16);
  audio.setActive(false);
  assert.ok(sources.slice(1).every(s => s.stopped && !s.next));
  assert.equal(contexts[0].state, 'suspended');
  audio.setActive(true);
  audio.play('click', .3);
  audio.enable(false);
  assert.ok(sources.at(-1).stopped);
  const length = sources.length;
  audio.setActive(false);
  audio.setActive(true);
  audio.play('click', .3);
  assert.equal(sources.length, length);
  audio.enable(true);
  assert.equal(buffers.length, count);
  audio.play('step', .3);
  audio.dispose();
  audio.dispose();
  audio.enable(true);
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].state, 'closed');
  assert.equal(contexts[0].limiter.next, null);
  assert.ok(sources.at(-1).stopped);
});

test('a pending pre-pause hit cannot leak into the resumed match', t => {
  const { sources } = mockContext(t);
  const audio = createEffectsAudio();
  const { me, state } = fixture();
  const sounds = createCombatSounds(audio);
  audio.enable(true);
  sounds.event({ type: 'damage', attacker: 1, id: 2 }, me, null, state);
  audio.setActive(false);
  sounds.event({ type: 'damage', attacker: 1, id: 2 }, me, null, state);
  audio.setActive(true);
  sounds.update(.05, me, 0, state);
  assert.equal(sources.length, 0);
  audio.dispose();
});

test('borrowed audio context survives a pause, mute and complete match teardown', t => {
  const { contexts, sources } = mockContext(t);
  const host = new AudioContext();
  const audio = createEffectsAudio({ sharedContext: host, volume: () => .5 });
  audio.enable(true);
  audio.play('shot', .5);
  assert.equal(sources.length, 1);
  audio.setActive(false);
  assert.equal(host.state, 'running');
  assert.equal(sources[0].stopped, true);
  audio.setActive(true);
  audio.enable(false);
  assert.equal(host.state, 'running');
  audio.dispose();
  assert.equal(host.state, 'running');
  assert.deepEqual(contexts, [host]);
});

test('co-op pellets produce one local confirmation and spatialize a bite from the infected snapshot', () => {
  const { calls, event, update, state } = fixture();
  const hit = { type: 'zombie-hit', attacker: 1, id: 4, weapon: 'shotgun' };
  event({ ...hit, attacker: 3, kill: true });
  update();
  assert.equal(calls.length, 0);
  event(hit);
  event({ ...hit, head: true, kill: true });
  event(hit);
  update();
  assert.deepEqual(calls.map(({key}) => key), ['kill']);
  state.zombies = [{ id: 4, x: 1, z: 0 }];
  event({ type: 'damage', id: 1, attacker: 4, weapon: 'zombie', amount: 20 });
  update();
  assert.equal(calls[1].key, 'hurt');
  assert.ok(calls[1].pan > .8);
});
