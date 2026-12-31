import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createStandaloneMatch } from './standalone-match.js';
import { createHostedTrainingReport } from './hosted-training-report.js';
import { loadSoloFiles } from './solo-map.js';
import { loadTrainingCatalog, teamTraining } from './maps/training-catalog.js';
import { standalonePreset } from './weapon-presets.js';
import { STEP } from './simulation.js';
import '../assets/training/wasm_exec.js';

const read = path => readFile(new URL('../assets/' + path, import.meta.url));
const map = JSON.parse(await read('maps/favela/1/manifest.json'));
const tdmCatalog = { maps: [{ id: map.id, modes: ['tdm'] }], modes: [{ id: 'tdm', clientAdapter: 'teams' }] };

// A deterministic worker queue. The production transport, snapshot decoder,
// collision solver and compressed Go binary all participate in the match.
function workerHarness(t) {
  const prior = globalThis.Worker;
  t.after(() => { globalThis.Worker = prior; });
  let worker;
  globalThis.Worker = class {
    messages = [];
    stops = 0;
    constructor(url) {
      worker = this;
      this.url = url;
    }
    postMessage(data) { this.messages.push(data); }
    emit(data) { this.onmessage({ data }); }
    terminate() { this.stops++; }
  };
  return () => worker;
}

const fetchLocal = async url => new Response(await readFile(url));
async function simulation(t, { arena = map, modeId, fetcher = fetchLocal } = {}) {
  const current = workerHarness(t);
  const events = [];
  const opening = createStandaloneMatch({ map: arena, modeId, difficulty: 'recruit', onEvent: e => events.push(e) });
  const worker = current();
  assert.equal(worker.url.searchParams.get('map'), arena.id);
  assert.equal(worker.url.searchParams.get('version'), arena.version);
  const module = await WebAssembly.compile(gunzipSync(await read('training/solo.bin')));
  globalThis.soloMap = arena.id;
  globalThis.soloVersion = arena.version;
  globalThis.soloFiles = await loadSoloFiles(arena.id, arena.version, fetcher);
  globalThis.postMessage = data => worker.emit(data);
  // Advance both wall and monotonic time with the host. Otherwise Go drops
  // movement as stale after 250 ms when the test runs faster than real time.
  let elapsed = 0;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.method(performance, 'now', () => elapsed);
  const go = new Go();
  void go.run(await WebAssembly.instantiate(module, go.importObject));
  const match = await opening;
  t.after(() => match.dispose());
  const { state } = match;
  assert.equal(match.mapData.sceneSHA256, arena.sceneSHA256);
  assert.equal(state.me, null);
  assert.equal(worker.messages.length, 0);
  const commands = [];
  let paused = false;
  function flush() {
    while (worker.messages.length) {
      const { kind, value } = worker.messages.shift();
      if (kind === 'pause') paused = value;
      else if (kind === 'input') {
        globalThis.soloInput(value.seq, value.forward, value.right, value.yaw, value.pitch, value.buttons);
      } else {
        if (kind === 'command') commands.push(value);
        globalThis.soloCommand(kind, JSON.stringify(value));
      }
    }
  }
  function tick() {
    elapsed += STEP * 1000;
    t.mock.timers.tick(17);
    if (!paused) globalThis.soloStep();
  }
  function advance(frames, input = {}, renderEvery = 1) {
    for (let i = 0; i < frames; i++) {
      if (i % renderEvery === 0) match.update(STEP * renderEvery, input);
      flush();
      tick();
    }
  }
  // Several input frames can arrive before a single 60 Hz worker step.
  let fraction = 0;
  function render(hz, input = {}) {
    fraction += 1 / (STEP * hz);
    while (fraction >= 1 - 1e-8) {
      tick();
      fraction--;
    }
    match.update(1 / hz, input);
    flush();
  }

  return { match, events, worker, state, advance, render, commands };

}

test('standalone worker runs Favela TDM from explicit deployment through live weapon and equipment commands', async t => {
  const { match, events, worker, state, advance, commands } = await simulation(t);
  const joining = match.start();
  assert.equal(match.start(), joining);
  advance(6, { fire: true, grenade: true });
  assert.equal(await joining, state);
  assert.equal(state.phase, 'countdown');
  assert.equal(state.players.length, 9);
  assert.equal(state.room.difficulty, 'recruit');
  assert.equal(state.me.life, 1);
  assert.equal(state.me.grenades, 2);
  assert.equal(state.me.eyeY, state.me.y + 1.62);
  assert.deepEqual(commands, [{ type: 'scene-ready', round: state.room.round }]);
  assert.ok(state.snapshots.a.byId.has(state.me.id));
  assert.notEqual(state.snapshots.b.byId.get(state.me.id), state.me);
  assert.ok(state.scoreLimit > 0);
  advance(190);
  assert.equal(state.phase, 'live');
  assert.ok(state.timeLeft > 0);
  const { yaw, ammo, x, z } = state.me;
  advance(1, { fire: true, yawDelta: .13, pitchDelta: -.2, ads: true });
  assert.equal(state.me.yaw, yaw + .13);
  assert.equal(state.me.pitch, -.2);
  assert.equal(state.me.ammo, ammo - 1);
  assert.ok(state.ads);
  assert.equal(events.filter(e => e.type === 'shot' && e.local).length, 1);
  advance(14, { fire: true, forward: 1 });
  assert.ok(Math.hypot(state.me.x - x, state.me.z - z) > .1);
  assert.ok(state.me.ammo <= ammo - 3);
  advance(3, { reload: true });
  assert.equal(commands.filter(e => e.type === 'reload').length, 1);
  assert.ok(state.me.reloading);
  advance(40);
  assert.ok(state.me.reloadProgress > 0 && state.me.reloadProgress < 1);
  match.setPaused(true);
  const tick = state.tick;
  advance(180, { fire: true, grenade: true });
  assert.equal(state.tick, tick);
  assert.equal(state.me.grenades, 2);
  match.setPaused(false);
  advance(100);
  assert.equal(state.me.reloading, false);
  assert.equal(state.me.ammo, ammo);
  advance(35, { grenade: true, pitch: .4 });
  assert.equal(state.me.grenades, 1);
  assert.equal(commands.filter(e => e.type === 'use-equipment').length, 1);
  assert.ok(events.some(e => e.type === 'grenade'));
  assert.equal(match.equip('pistol'), true);
  advance(30);
  assert.equal(state.me.weapon, 'pistol');
  assert.equal(state.me.grenades, 1);
  advance(24, { fire: true });
  assert.equal(commands.filter(e => e.type === 'shot' && e.weapon === 'pistol').length, 1);
  advance(10, { melee: true });
  assert.equal(commands.filter(e => e.type === 'melee').length, 0);
  advance(20, { melee: true });
  assert.equal(commands.filter(e => e.type === 'melee').length, 1);

  match.dispose();
  match.dispose();
  assert.equal(worker.stops, 1);
  assert.equal(match.equip('ar'), false);
  assert.equal(match.update(STEP, { fire: true }), state);
  assert.equal(worker.messages.length, 0);
});

test('standalone training cancels loading or a pending join and rejects mismatched maps', async t => {
  const current = workerHarness(t);
  const controller = new AbortController();
  const loading = createStandaloneMatch({ map, signal: controller.signal });
  controller.abort();
  await assert.rejects(loading, { name: 'AbortError' });
  assert.equal(current().stops, 1);

  const mismatch = createStandaloneMatch({ map });
  current().emit({ type: 'ready', map: { mapId: map.id, version: map.version, sceneSHA256: 'wrong' } });
  await assert.rejects(mismatch, /版本/);
  assert.equal(current().stops, 1);

  const opening = createStandaloneMatch({ map });
  current().emit({ type: 'ready', map: { ...map, mapId: map.id, colliders: [] },
    catalog: tdmCatalog });
  const match = await opening;
  const joining = match.start();
  match.dispose();
  await assert.rejects(joining, { name: 'AbortError' });
  await assert.rejects(match.start(), { name: 'AbortError' });
  assert.equal(current().stops, 1);
});

test('prewarm failure, cancelled handoff and a non-default primary each release their worker exactly once', async t => {
  const current = workerHarness(t);
  const ready = { type: 'ready', map: { ...map, mapId: map.id, colliders: [] }, catalog: tdmCatalog };

  const failed = new AbortController();
  const loading = createStandaloneMatch({ map, signal: failed.signal });
  current().emit({ type: 'failed', message: 'prewarm failed' });
  await assert.rejects(loading, /prewarm failed/);
  assert.equal(getEventListeners(failed.signal, 'abort').length, 0);
  assert.equal(current().stops, 1);

  const cancelled = new AbortController();
  const handingOff = createStandaloneMatch({ map, signal: cancelled.signal });
  current().emit(ready);
  cancelled.abort(); // Before the resolved load promise resumes.
  await assert.rejects(handingOff, { name: 'AbortError' });
  assert.equal(current().stops, 1);

  const active = new AbortController();
  const opening = createStandaloneMatch({ map, weapon: 'scar', signal: active.signal });
  const worker = current();
  worker.emit(ready);
  const match = await opening;
  assert.equal(getEventListeners(active.signal, 'abort').length, 1);
  assert.equal(worker.messages.length, 0);
  const joining = match.start();
  assert.equal(worker.messages[0].value.primary, 'scar');
  worker.emit({ type: 'welcome', id: 7 });
  assert.deepEqual(worker.messages[1], { kind: 'command', value: { type: 'equip', weapon: 'scar' } });
  active.abort();
  await assert.rejects(joining, { name: 'AbortError' });
  match.dispose();
  assert.equal(worker.stops, 1);
});

// Small kind-4 snapshots let the test choose exact death/respawn and round
// boundaries independently of bot decisions in the real integration above.
function frame(tick, { alive = true, yaw = 0, ack = 0, ammo = 30 } = {}) {
  const bytes = new Uint8Array(24 + 64 + 4);
  const v = new DataView(bytes.buffer);
  v.setUint16(0, 0x4748, true);
  bytes[2] = 1;
  bytes[3] = 4;
  v.setUint32(4, tick, true);
  v.setUint32(8, Math.round(tick * STEP * 1000), true);
  bytes[12] = 2;
  bytes[13] = 1;
  v.setUint32(24, 7, true);
  v.setFloat32(24 + 32, yaw, true);
  v.setUint16(24 + 40, alive ? 100 : 0, true);
  v.setUint16(24 + 42, ammo, true);
  v.setUint16(24 + 44, 150, true);
  bytes[24 + 57] = alive ? 13 : 12;
  v.setUint32(24 + 64, ack, true);
  return bytes;
}

async function liveMatch(t) {
  const current = workerHarness(t);
  const events = [];
  const opening = createStandaloneMatch({ map, onEvent: e => events.push(e) });
  const worker = current();
  const glass = [{ id: 0, axis: 0, pos: 2, a0: -1, a1: 1, y0: 0, y1: 2 }];
  worker.emit({ type: 'ready', map: { ...map, mapId: map.id, colliders: [], glass },
    catalog: tdmCatalog });
  const match = await opening;
  t.after(() => match.dispose());
  const { state } = match;
  const joining = match.start();
  const room = { type: 'room', room: 1, phase: 'live', round: 1, modeId: 'tdm', mapId: map.id,
    mapVersion: map.version, modeState: { equipment: [{ id: 'frag', perLife: 2 }] } };
  worker.emit({ type: 'welcome', id: 7, weapons: [{ id: 'ar', mag: 30, interval: .1, reload: 2 }] });
  worker.emit(room);
  worker.emit(frame(2));
  await joining;
  return { match, state, worker, room, events };
}

test('pause releases movement and action edges on the host while preserving aim and input order', async t => {
  const { match, state, worker } = await liveMatch(t);
  match.update(STEP, { forward: 1, right: -1, ads: true, yawDelta: .7, pitchDelta: .3, jump: true, reload: true });
  const seq = worker.messages.at(-1).value.seq;
  match.setPaused(true);
  match.setPaused(true);
  assert.equal(state.ads, false);
  assert.deepEqual(worker.messages.slice(-2), [
    { kind: 'input', value: { seq: seq + 1, forward: 0, right: 0, yaw: .7, pitch: .3, buttons: 0 } },
    { kind: 'pause', value: true },
  ]);
  worker.emit(frame(4, { ammo: 22 }));
  match.setPaused(false);
  match.update(STEP, { reload: true });
  assert.equal(worker.messages.at(-2).value.seq, seq + 2);
  assert.equal(worker.messages.at(-2).value.buttons, 0);
  assert.equal(worker.messages.at(-1).value.type, 'reload');
});

test('receipts, respawn, glass and the final score obey authoritative round boundaries', async t => {
  const { match, state, worker, room, events } = await liveMatch(t);
  match.update(STEP, { fire: true, yawDelta: .4 });
  worker.emit(frame(4));
  assert.equal(state.me.ammo, 29);
  assert.equal(state.me.yaw, .4);
  worker.emit(frame(6, { ack: 1, ammo: 29 }));
  assert.equal(state.me.ammo, 29);
  match.update(STEP, { reload: true });
  assert.ok(state.reloading);
  worker.emit({ type: 'reload-rejected', nonce: 1 });
  assert.equal(state.reloading, false);
  worker.emit({ type: 'damage', id: 7, hp: 65.025 });
  assert.equal(state.me.hp, 66);
  worker.emit({ type: 'grenade-stock', round: 1, remaining: 2 });
  worker.emit({ type: 'grenade-stock', round: 1, remaining: 1 });
  worker.emit({ type: 'grenade-stock', round: 1, remaining: 1 });
  worker.emit({ type: 'grenade-stock', round: 0, remaining: 0 });
  assert.deepEqual(events.filter(e => e.type === 'grenade-stock').map(e => e.remaining), [1]);
  worker.emit(room);
  assert.equal(state.me.grenades, 1);
  worker.emit({ type: 'glass', round: 1, revision: 3, pane: { id: 0, broken: true } });
  worker.emit({ type: 'glass', round: 1, revision: 2, pane: { id: 0, broken: false } });
  assert.equal(match.world.colliders[0].noMove, true);
  worker.emit({ type: 'kill', victim: 7, killer: 8, respawn: 3, scores: [0, 1] });
  assert.deepEqual(state.scores, [0, 1]);
  assert.equal(state.me.alive, false);
  assert.equal(state.me.respawn, 3000);
  worker.emit(frame(8, { alive: false }));
  const count = worker.messages.length;
  match.update(STEP, { grenade: true, fire: true });
  assert.equal(worker.messages.length, count);
  worker.emit(frame(188, { yaw: -1.5 }));
  assert.equal(state.me.life, 2);
  assert.equal(state.me.yaw, -1.5);
  assert.equal(state.me.grenades, 2);
  worker.emit({ type: 'round-end', scores: [40, 32], winner: 0 });
  worker.emit(frame(190));
  assert.equal(state.phase, 'over');
  assert.deepEqual(state.scores, [40, 32]);
  assert.equal(state.winner, 0);
  assert.deepEqual(worker.messages.at(-1), { kind: 'pause', value: true });
});

// Independent expectations for the actual shipped simulator, including the
// legacy RPK channel and the newer per-weapon attachment map.
for (const [weapon, magazine, capacity, reserve, reload] of [
  ['rpk', 'rpk40', 40, 120, 3.2], ['rpk', 'rpk75', 75, 150, 4.2],
  ['acr', 'acr30', 30, 150, 2.2], ['acr', 'acr45', 45, 180, 2.53],
  ['scar', 'scar20', 20, 100, 2.5], ['scar', 'scar30', 30, 120, 2.9],
  ['vector', 'vec25', 25, 150, 1.85], ['vector', 'vec40', 40, 200, 2.183],
  ['mk14', 'mk1420', 20, 100, 2.6], ['mk14', 'mk1430', 30, 120, 3.016],
]) {
  test('Go WASM applies ' + magazine + ' before first play and confirms the first shot after reload', async t => {
    const { match, events, state, advance, commands } = await simulation(t);
    const choice = standalonePreset(weapon, { magazine });
    assert.equal(choice.capacity, capacity);
    const start = match.start(choice);
    advance(10);
    await start;
    const welcome = events.find(e => e.type === 'welcome');
    const applied = weapon === 'rpk' ? welcome.rpkBuild : welcome.weaponBuilds[weapon];
    const { camo, ...parts } = choice.build;
    assert.deepEqual(applied, parts);
    const spec = welcome.weapons.find(w => w.id === weapon);
    assert.equal(spec.mag, capacity);
    assert.ok(Math.abs(spec.reload - reload) < .00001);
    assert.equal(state.me.weapon, weapon);
    assert.equal(state.me.ammo, capacity);
    assert.equal(state.me.reserve, reserve);
    assert.ok(state.players.some(p => p.bot && p.weapon === 'rpk'));
    advance(195);
    assert.equal(state.phase, 'live');
    advance(1, { fire: true });
    advance(14);
    assert.equal(state.me.shotAck, 1);
    assert.equal(state.me.ammo, capacity - 1);
    advance(1, { reload: true });
    advance(Math.floor(reload * .5 / STEP));
    assert.equal(state.me.reloading, true);
    assert.ok(Math.abs(state.me.reloadProgress - .5) < .06);
    advance(Math.ceil(reload * .5 / STEP) + 12);
    assert.equal(state.me.reloading, false);
    assert.equal(state.me.ammo, capacity);
    assert.equal(state.me.reserve, reserve - 1);
    advance(1, { fire: true });
    advance(12);
    assert.equal(state.me.shotAck, 2);
    assert.equal(state.me.ammo, capacity - 1);
    assert.equal(commands.filter(e => e.type === 'reload').length, 1);
    advance(24, { fire: true });
    advance(10);
    const rounds = commands.filter(e => e.type === 'shot').length;
    if (weapon === 'mk14') assert.equal(rounds, 3, 'one round per trigger pull');
    else assert.ok(rounds >= (weapon === 'vector' ? 9 : 6), weapon + ': ' + rounds);
    assert.equal(state.me.shotAck, rounds);
    assert.equal(state.me.ammo, capacity + 1 - rounds, 'host and predicted ammo after firing');
  });
}

for (const optic of ['m200scope', 'm200prism', 'm200long']) {
  for (const [magazine, ammo, reserve, reload] of [
    ['std', 5, 25, 2.8], ['m200ext', 8, 40, 3.164], ['m200fast', 5, 25, 2.324],
  ]) {
    test('M200 ' + optic + '/' + magazine + ' queues one reload during cycling, respects pause and fires again', async t => {
      const { match, events, state, advance, commands } = await simulation(t);
      const preset = standalonePreset('m200', { optic, magazine });
      const joining = match.start(preset);
      advance(10);
      await joining;
      const welcome = events.find(e => e.type === 'welcome');
      const spec = welcome.weapons.find(w => w.id === 'm200');
      assert.equal(welcome.m200Build.optic, optic);
      assert.equal(welcome.m200Build.magazine, magazine);
      assert.ok(Math.abs(spec.reload - reload) < 1e-5);
      assert.equal(state.me.weapon, 'm200');
      assert.equal(state.me.ammo, ammo);
      assert.equal(state.me.reserve, reserve);
      advance(195);
      advance(32, { ads: true });
      advance(1, { fire: true, ads: true });
      advance(12, { fire: true, ads: true });
      assert.equal(state.me.shotAck, 1);
      assert.equal(state.me.ammo, ammo - 1);
      advance(1, { reload: true, ads: true });
      advance(10, { ads: true });
      assert.equal(state.reloadQueued, true);
      assert.equal(state.me.reloading, false);
      const age = state.shotAge;
      match.setPaused(true);
      advance(120);
      assert.equal(state.shotAge, age);
      match.setPaused(false);
      advance(48);
      assert.equal(commands.some(e => e.type === 'reload'), false);
      advance(10);
      assert.ok(state.me.reloading);
      assert.equal(state.reloadQueued, false);
      advance(Math.round(reload / STEP / 2));
      assert.ok(Math.abs(state.me.reloadProgress - .5) < .09);
      advance(Math.ceil(reload / STEP / 2) + 6);
      assert.equal(state.me.reloading, false);
      assert.equal(state.me.ammo, ammo);
      assert.equal(state.me.reserve, reserve - 1);
      advance(110, { fire: true });
      assert.equal(state.me.shotAck, 2);
      assert.equal(state.me.ammo, ammo - 1);
      assert.equal(commands.filter(c => c.type === 'reload').length, 1);
      assert.equal(commands.filter(c => c.type === 'shot').length, 2);
    });
  }
}

test('M200 waits for the Go cooldown when the render clock gets 200 ms ahead', async t => {
  const { match, state, advance, commands, events } = await simulation(t);
  const joining = match.start(standalonePreset('m200'));
  advance(196);
  await joining;
  const shots = () => events.filter(e => e.type === 'shot' && e.local).length;
  advance(1, { fire: true });
  advance(2);
  assert.equal(state.me.shotAck, 1);
  // Stall only the worker, then let both clocks run normally. This leaves
  // plenty of newer snapshots, but the renderer thinks the gun is ready.
  for (let i = 0; i < 12; i++) match.update(STEP);
  advance(82);
  assert.ok(state.me.cooldown > 170 && state.me.cooldown < 190);
  advance(1, { fire: true });
  assert.equal(state.me.ammo, 4);
  assert.equal(shots(), 1);
  assert.ok(state.shotAge > 1.5);
  advance(3);
  assert.equal(state.me.shotAck, 1);
  assert.equal(state.me.ammo, 4);
  // Releasing the trigger still sends this one tap once Go can buffer it.
  advance(16);
  assert.equal(shots(), 2);
  assert.equal(commands.filter(c => c.type === 'shot').length, 2);
  assert.equal(state.me.shotAck, 2);
  assert.equal(state.me.ammo, 3);
  assert.ok(state.me.cooldown > 1300);
});

for (const action of ['melee', 'grenade']) {
  test('M200 drops a queued reload on ' + action + ' without blocking the next shot', async t => {
    const { match, state, advance, commands } = await simulation(t);
    const joining = match.start(standalonePreset('m200'));
    advance(10);
    await joining;
    advance(195);
    advance(1, { fire: true });
    advance(14);
    advance(1, { reload: true });
    assert.ok(state.reloadQueued);
    advance(1, { [action]: true });
    assert.equal(state.reloadQueued, false);
    assert.equal(state.shotAge, Infinity);
    advance(100);
    assert.equal(commands.some(c => c.type === 'reload'), false);
    assert.equal(state.me.reloading, false);
    advance(1, { fire: true });
    advance(10);
    assert.equal(state.me.shotAck, 2);
    assert.equal(state.me.ammo, 3);
  });
}

for (const [id, magazine, capacity, reserve, frames] of [
  ['smg', 'std', 32, 160, 102], ['smg', 'ext', 48, 240, 113], ['smg', 'fast', 32, 160, 82],
  ['pistol', 'std', 15, 75, 78], ['pistol', 'ext', 23, 115, 86],
  ['shotgun', 'std', 6, 30, 24], ['shotgun', 'ext', 8, 30, 20],
]) {
  test(id + '/' + magazine + ' reload end snapshot commits the ammo before accepting the next shot', async t => {
    const { match, state, advance, commands } = await simulation(t);
    const opening = match.start(standalonePreset(id, { magazine }));
    advance(210);
    await opening;
    assert.equal(state.me.weapon, id);
    assert.equal(state.me.ammo, capacity);
    assert.equal(state.me.reserve, reserve);
    advance(1, { fire: true });
    advance(51);
    advance(1, { reload: true });
    advance(frames - 3);
    assert.ok(state.me.reloading);
    assert.equal(state.me.ammo, capacity - 1);
    advance(2 + frames % 2);
    assert.equal(state.me.reloading, false);
    assert.equal(state.me.ammo, capacity);
    assert.equal(state.me.reserve, reserve - 1);
    advance(1, { fire: true });
    advance(5);
    assert.equal(commands.filter(c => c.type === 'shot').length, 2);
    assert.equal(state.me.shotAck, 2);
    assert.equal(state.me.ammo, capacity - 1);
  });
}

test('partly loaded M12 can fire, switch away during the next insert and return with that round spent', async t => {
  const { match, state, advance } = await simulation(t);
  const opening = match.start({ ...standalonePreset('shotgun'), partner: standalonePreset('pistol', { magazine: 'ext' }) });
  advance(210);
  await opening;
  for (let i = 0; i < 3; ++i) {
    advance(1, { fire: true });
    advance(51);
  }
  assert.equal(state.me.ammo, 3);
  advance(1, { reload: true });
  advance(25);
  assert.ok(state.me.reloading);
  assert.equal(state.me.ammo, 4);
  assert.equal(state.me.reserve, 29);
  advance(1, { fire: true });
  advance(51);
  assert.equal(state.me.reloading, false);
  assert.equal(state.me.ammo, 3);
  advance(1, { reload: true });
  advance(6);
  assert.ok(state.me.reloading);
  advance(1, { equip: 'secondary' });
  advance(25);
  assert.equal(state.me.weapon, 'pistol');
  assert.equal(state.me.ammo, 23);
  assert.equal(state.me.reloading, false);
  advance(1, { fire: true });
  advance(18);
  assert.equal(state.me.ammo, 22);
  advance(1, { equip: 'primary' });
  advance(27);
  assert.equal(state.me.weapon, 'shotgun');
  assert.equal(state.me.ammo, 3);
  assert.equal(state.me.reserve, 29);
  assert.equal(state.draw, 0);
  assert.equal(match.equip('acr'), false);
});

for (const [weapon, rpm, auto] of [
  ['ar', 700, true], ['smg', 780, true], ['rpk', 600, true], ['acr', 680, true],
  ['vector', 1140, true], ['scar', 520, true], ['pistol', 380, false],
  ['shotgun', 75, false], ['mk14', 340, false], ['m200', 38, false],
]) {
  test(weapon + ' held trigger matches Go cadence and confirmed magazine cost', async t => {
    const { match, state, events, advance } = await simulation(t);
    const opening = match.start(standalonePreset(weapon));
    advance(210);
    await opening;
    const spec = events.find(e => e.type === 'welcome').weapons.find(w => w.id === weapon);
    assert.ok(Math.abs(spec.interval - 60 / rpm) < 1e-6);
    // Sample at t=0 through t=70/60. Even the fastest gun has ammo left.
    const expected = auto ? 1 + Math.floor(70 * STEP / spec.interval) : 1;
    const initial = state.me.ammo;
    advance(71, { fire: true });
    advance(12);
    assert.equal(events.filter(e => e.type === 'shot' && e.local).length, expected);
    assert.equal(state.me.shotAck, expected);
    assert.equal(state.me.ammo, initial - expected);
  });
}

for (const every of [1, 2, 3, 4]) {
  test('VESPER 9 maintains 780 RPM at ' + 60 / every + ' render frames/s', async t => {
    const { match, state, advance, commands } = await simulation(t);
    const opening = match.start(standalonePreset('smg', { magazine: 'ext' }));
    advance(210);
    await opening;
    advance(180, { fire: true }, every);
    advance(8);
    assert.equal(commands.filter(c => c.type === 'shot').length, 39);
    assert.equal(state.me.shotAck, 39);
    assert.equal(state.me.ammo, 48 - 39);
  });
}

// Exercise each Go build channel with all slots populated. Include the
// secondary in the same handshake, then consume a round from each gun.
for (const [id, optic, muzzle, underbarrel, magazine, stock] of [
  ['ar', 'prism', 'comp', 'laser', 'ext', 'heavy'],
  ['smg', 'holo', 'suppressor', 'vgrip', 'ext', 'light'],
  ['shotgun', 'reflex', 'choke', 'laser', 'ext', 'heavy'],
  ['acr', 'acrprism', 'acrquiet', 'acrangled', 'acrfast', 'acrlight'],
  ['scar', 'scarholo', 'scarquiet', 'scarvgrip', 'scar30', 'scarlight'],
  ['vector', 'vecholo', 'vecquiet', 'veclaser', 'vec40', 'vecstock'],
  ['mk14', 'mk14scope', 'mk14brake', 'mk14light', 'mk14fast', 'mk14compact'],
  ['m200', 'm200long', 'm200quiet', 'm200light', 'm200ext', 'm200padded'],
  ['rpk', 'rpkscope', 'rpkbrake', 'rpkfold', 'rpkfast', 'rpkfoldstock'],
]) {
  test('Go WASM preserves the full ' + id + ' and STRIX 9 builds on both sides of a swap', async t => {
    const { match, events, state, advance } = await simulation(t);
    const primary = standalonePreset(id, { optic, muzzle, underbarrel, magazine, stock });
    const pistol = standalonePreset('pistol', { optic: 'reflex', muzzle: 'comp', underbarrel: 'laser', magazine: 'ext' });
    const opening = match.start({ ...primary, partner: pistol });
    advance(210);
    await opening;
    const hello = events.find(e => e.type === 'welcome');
    for (const preset of [primary, pistol]) {
      const { camo, ...parts } = preset.build;
      const applied = hello[preset.weapon + 'Build'] ?? hello.weaponBuilds[preset.weapon];
      assert.deepEqual(applied, parts);
      const spec = hello.weapons.find(w => w.id === preset.weapon);
      assert.equal(spec.mag, preset.capacity);
      assert.ok(Math.abs(spec.reload - preset.reloadTime) < .00001);
      assert.equal(state.me.weapon, preset.weapon);
      assert.equal(state.me.ammo, preset.capacity);
      advance(1, { fire: true });
      advance(100);
      assert.equal(state.me.ammo, preset.capacity - 1);
      advance(1, { equip: preset === primary ? 'secondary' : 'primary' });
      advance(32);
    }
    assert.equal(state.me.weapon, primary.weapon);
    assert.equal(state.me.ammo, primary.capacity - 1);
  });
}

for (const [id, hz, interrupt] of [['ar', 144, 'swap'], ['vector', 240, 'grenade']]) {
  test(id + ' at ' + hz + ' Hz cannot cancel a buffered second shot with an immediate ' + interrupt, async t => {
    const { match, events, state, advance, render, commands } = await simulation(t);
    const gun = standalonePreset(id, { magazine: id === 'ar' ? 'ext' : 'vec40' });
    const opening = match.start(gun);
    advance(210);
    await opening;
    const shots = () => commands.filter(c => c.type === 'shot').length;
    if (hz === 144) for (let i = 0; i < 4; i++) render(hz);
    for (let i = 0; i < 60 && shots() < 2; i++) render(hz, { fire: true });
    assert.equal(shots(), 2);
    render(hz, interrupt === 'swap' ? { equip: 'swap' } : { grenade: true });
    advance(30);
    if (interrupt === 'swap') {
      assert.equal(state.me.weapon, 'pistol');
      advance(1, { equip: 'swap' });
      advance(30);
    } else {
      assert.equal(state.me.grenades, 1);
      assert.equal(commands.filter(c => c.type === 'use-equipment').length, 1);
    }
    assert.equal(events.filter(e => e.type === 'shot' && e.local).length, 2);
    assert.equal(state.me.shotAck, 2);
    assert.equal(state.me.weapon, id);
    assert.equal(state.me.ammo, gun.capacity - 2);
  });
}

test('training requires a registered presentation and a mode supported by the actual simulator', async t => {
  const current = workerHarness(t);
  await assert.rejects(createStandaloneMatch({ map, modeId: 'unknown' }), /暂不支持该模式/);
  assert.equal(current(), undefined);
  const opening = createStandaloneMatch({ map, modeId: 'hardpoint' });
  const worker = current();
  worker.emit({ type: 'ready', map: { ...map, mapId: map.id, colliders: [], glass: [] },
    catalog: { ...tdmCatalog, modes: [{ id: 'hardpoint', clientAdapter: 'hardpoint' }] } });
  await assert.rejects(opening, /不支持热点争夺/);
  assert.equal(worker.stops, 1);
  assert.equal(worker.messages.length, 0);
});

test('classic refuses an old training binary without starting a normal TDM in its place', async t => {
  const current = workerHarness(t);
  const arena = { ...map, training: { ...teamTraining, classic: true } };
  const opening = createStandaloneMatch({ map: arena, modeId: 'classic' });
  const worker = current();
  worker.emit({ type: 'ready', map: { ...map, mapId: map.id }, catalog: tdmCatalog });
  await assert.rejects(opening, /经典训练不可用/);
  assert.equal(worker.stops, 1);
  assert.equal(worker.messages.length, 0);
});

for (const id of ['hotel', 'nuketown', 'shipment', 'terminal', 'sublevel-07']) {
  test('classic WASM pairs the dive and K9 states with their actual snapshot on ' + id, async t => {
    const registry = JSON.parse(await read('maps/catalog.json'));
    const { profiles } = JSON.parse(await read('training/catalog.json'));
    const menu = await loadTrainingCatalog(url => url.pathname.endsWith('/maps/catalog.json')
      ? Response.json({ ...registry, training: { team: profiles.team, standard: profiles.standard } }) : fetchLocal(url));
    const arena = menu.maps.find(map => map.id === id);
    const { match, events, worker, state, advance, render } = await simulation(t, { arena, modeId: 'classic' });
    const joining = match.start();
    assert.equal(worker.messages[0].value.classic, true);
    assert.equal(worker.messages[0].value.modeId, 'tdm');
    advance(196);
    await joining;
    assert.equal(state.phase, 'live');
    assert.equal(state.classic.tick, state.tick);
    assert.equal(state.classic.stance, 'stand');
    assert.equal(state.players.length, 9);
    advance(1, { dive: true, k9: true });
    advance(5);
    assert.ok(events.some(e => e.type === 'k9' && e.action === 'charging'));
    assert.equal(state.classic.stance, 'prone');
    advance(1, { dive: true });
    advance(6);
    assert.equal(state.classic.stance, 'stand');
    assert.equal(state.me.eyeY, state.me.y + 1.62);
    // Aim into the arena. The hotel has an open ledge at some spawns.
    match.update(0, { yaw: Math.atan2(state.me.x, state.me.z) });
    render(240, { dive: true, forward: 1 });
    advance(5);
    assert.equal(state.classic.stance, 'dive');
    assert.equal(state.me.eyeY, state.me.y + .5);
    const frozen = state.classic;
    match.setPaused(true);
    advance(80, { dive: true });
    assert.equal(state.classic, frozen);
    match.setPaused(false);
    if (id !== 'hotel') return;
    advance(4700, {}, 4);
    assert.ok(state.classic.k9Charge > .95 && state.classic.k9Charge < 1);
    advance(100, {}, 4);
    assert.ok(events.some(e => e.type === 'k9' && e.action === 'ready'));
    assert.equal(state.classic.k9Charge, 1);
    for (let i = 0; !state.me.alive && i < 240; i++) advance(1);
    advance(1, { k9: true });
    advance(3);
    const dog = state.classic.k9.find(d => d.owner === state.me.id);
    assert.ok(dog && dog.hp > 0 && dog.battery > 0 && Number.isFinite(dog.yaw));
    assert.equal(state.classic.k9Charge, 0);
    assert.equal(state.players.length, 9);
    advance(2420, {}, 4);
    assert.ok(!state.classic.k9.some(d => d.owner === state.me.id));
    assert.ok(events.some(e => e.type === 'k9' && e.action === 'spawn' && e.team !== state.me.team));
  });
}

function variantRelease(timeLimit = 120) {
  const mode = { id: 'blitz', name: '速战' };
  const registry = {
    schema: 1, defaultMap: map.id, defaultMode: mode.id,
    maps: [{ id: map.id, version: map.version, modes: [mode.id] }],
    teamVariants: [{ ...mode, scoreLimit: 12, timeLimit }],
    training: { short: { ...teamTraining, modes: [mode], maps: [map.id] } },
  };
  const fetcher = url => url.pathname.endsWith('/maps/catalog.json') ? Response.json(registry) : fetchLocal(url);
  return { modeId: mode.id, fetcher };
}

test('a released team variant requires matching worker metadata before joining', async t => {
  const { modeId, fetcher } = variantRelease();
  const [arena] = (await loadTrainingCatalog(fetcher)).maps;
  const current = workerHarness(t);
  for (const clientAdapter of ['zombies', 'hardpoint', undefined]) {
    const opening = createStandaloneMatch({ map: arena, modeId });
    const worker = current();
    worker.emit({ type: 'ready', map: { ...map, mapId: map.id },
      catalog: { maps: [{ id: map.id, modes: [modeId] }], modes: [{ id: modeId, clientAdapter }] } });
    await assert.rejects(opening, /不支持速战/);
    assert.equal(worker.stops, 1);
    assert.equal(worker.messages.length, 0);
  }
});

test('the shipped worker runs a team variant without adding TDM or its equipment', async t => {
  const { modeId, fetcher } = variantRelease();
  const [arena] = (await loadTrainingCatalog(fetcher)).maps;
  const { match, state, advance } = await simulation(t, { arena, modeId, fetcher });
  const joining = match.start();
  advance(6);
  await joining;
  assert.equal(state.room.modeId, modeId);
  assert.equal(state.room.modeAdapter, 'teams');
  assert.equal(state.scoreLimit, 12);
  assert.equal(state.room.timeLimit, 120);
  assert.equal(state.me.grenades, 0);
  assert.equal(state.players.length, 9);
});

test('a rejected shot restores ammo and stays out of the final report in the shipped worker', async t => {
  const { modeId, fetcher } = variantRelease(1);
  const [arena] = (await loadTrainingCatalog(fetcher)).maps;
  const { match, worker, events, state, advance } = await simulation(t, { arena, modeId, fetcher });
  const joining = match.start();
  advance(196);
  await joining;
  assert.equal(state.phase, 'live');
  const ammo = state.me.ammo;
  match.update(STEP, { fire: true });
  assert.equal(state.me.ammo, ammo - 1);
  // Simulate a stale weapon on the wire. Go processes this sequence without firing.
  const shot = worker.messages.find(e => e.value?.type === 'shot').value;
  assert.notEqual(shot.weapon, 'pistol');
  shot.weapon = 'pistol';
  advance(12);
  assert.equal(state.me.shotAck, 1);
  assert.equal(state.me.ammo, ammo);
  advance(1, { fire: true, pitch: 1.5 });
  advance(6);
  assert.equal(state.me.shotAck, 2);
  assert.equal(state.me.ammo, ammo - 1);
  advance(60);
  assert.equal(state.room.phase, 'over');
  assert.equal(events.filter(e => e.type === 'shot' && e.local).length, 2);
  const expected = { shots: 1, hits: 0, head: 0 };
  assert.deepEqual(events.find(e => e.type === 'round-end').shotStats, expected);
  let result;
  const report = createHostedTrainingReport({ ctx: { hud: {}, audio: {} },
    renderResult: (hud, data) => { result = data; } });
  events.forEach(report.onEvent);
  assert.ok(report.show(state));
  assert.deepEqual(result.match.player.stats, expected);
});

for (const location of ['terminal/4', 'nuketown/3', 'hotel/3']) {
  test('Go training runs, freezes and rotates the actual hardpoint on ' + location, async t => {
    const arena = JSON.parse(await read('maps/' + location + '/manifest.json'));
    const { match, state, advance, commands } = await simulation(t, { arena, modeId: 'hardpoint' });
    const joining = match.start();
    advance(6);
    await joining;
    assert.equal(state.phase, 'countdown');
    assert.equal(state.room.modeId, 'hardpoint');
    assert.equal(state.players.length, 9);
    assert.equal(state.scoreLimit, 180);
    assert.equal(state.me.grenadeLimit, 0);
    assert.equal(state.me.grenades, 0);
    const first = state.room.modeState;
    assert.equal(first.hillIndex, 0);
    assert.ok(first.hillRadius > 0 && first.nextRadius > 0);
    advance(186);
    assert.equal(state.phase, 'live');
    assert.ok(state.room.modeState.remaining >= 59, 'first hill should start with a full minute');
    const initial = state.me.ammo;
    advance(10, { fire: true, grenade: true });
    assert.ok(state.me.ammo < initial);
    assert.ok(!commands.find(command => ['throw-grenade', 'use-equipment'].includes(command.type)));
    match.setPaused(true);
    const frozenTick = state.tick;
    advance(180);
    assert.equal(state.tick, frozenTick);
    match.setPaused(false);
    // Use the same authoritative simulation even when rendering at only 15 Hz.
    advance(3650, {}, 4);
    assert.equal(state.room.modeState.hillIndex, first.nextIndex);
    assert.equal(state.room.modeState.hillName, first.nextName);
    assert.equal(state.room.modeState.hillRadius, first.nextRadius);
    assert.equal(commands.filter(command => command.type === 'scene-ready').length, 1);
  });
}

for (const modeId of ['cordon', 'cordon-relay']) {
  test(modeId + ' runs a solo wave, drone, self-revive and final report in the shipped Go worker', async t => {
    // The server adds the optional map to its browser catalog at launch.
    // Supply the same manifest and compressed simulation without a server.
    const { field } = JSON.parse(await read('training/catalog.json'));
    const arena = JSON.parse(await read('../content/cordon-field/1/manifest.json'));
    const fetcher = url => url.pathname.endsWith('/maps/catalog.json')
      ? Response.json({ schema: 1, maps: [field], manifests: { [field.id]: arena } }) : fetchLocal(url);
    const { match, state, advance, commands, events } = await simulation(t, { arena, modeId, fetcher });
    const joining = match.start(standalonePreset('shotgun'));
    advance(6, { interact: true, fire: true });
    await joining;
    assert.equal(state.room.modeId, modeId);
    assert.equal(state.room.difficulty, 'recruit');
    assert.deepEqual(state.players, []);
    assert.equal(state.me.weapon, 'shotgun');
    assert.equal(state.me.reserve, 90);
    assert.equal(state.me.individualReload, false);
    assert.equal(state.me.grenadeLimit, 0);
    assert.deepEqual(commands, [{ type: 'equip', weapon: 'shotgun' }, { type: 'scene-ready', round: state.room.round }]);
    advance(204);
    assert.equal(state.phase, 'live');
    const ammo = state.me.ammo;
    advance(6, { fire: true, grenade: true, pitch: 1.5 }); // First discharge deliberately misses.
    assert.equal(state.me.shotAck, 1);
    assert.equal(state.me.ammo, ammo - 1);
    advance(1, { equip: 'secondary' });
    advance(36);
    assert.equal(state.me.weapon, 'pistol');
    assert.equal(state.me.ammo + state.me.reserve, 30);
    advance(1, { equip: 'primary' });
    advance(125);
    assert.equal(state.me.ammo, ammo - 1);
    assert.ok(state.zombies.length > 0);
    assert.equal(state.coop.wave, 1);
    assert.equal(state.coop.relay?.required, modeId === 'cordon-relay' ? 12 : undefined);
    assert.equal(state.coop.self.interaction, '无人机扫描');
    const { tick, coopAge } = state;
    match.setPaused(true);
    advance(120, { interact: true });
    assert.equal(state.tick, tick);
    assert.equal(state.coopAge, coopAge);
    assert.equal(match.interact(), false);
    match.setPaused(false);
    advance(1, { interact: true });
    advance(24);
    assert.equal(state.coop.flight?.job, 'scan');
    assert.equal(state.coop.self.drones, 0);

    // Fire at the first attacker once it stops to strike. The victim is
    // absent from the player roster, and each pellet has its own result.
    for (let i = 0; i < 1800 && !state.zombies.some(z => z.attacking); i++) advance(4, {}, 4);
    const target = state.zombies.find(z => z.attacking);
    assert.ok(target);
    const dx = target.x - state.me.x, dz = target.z - state.me.z;
    advance(1, { fire: true, yaw: Math.atan2(-dx, -dz),
      pitch: Math.atan2(target.y + 1.1 - state.me.eyeY, Math.hypot(dx, dz)) });
    advance(4);
    const hits = events.filter(e => e.type === 'zombie-hit');
    assert.ok(hits.some(e => e.attacker === state.me.id && e.weapon === 'shotgun'));
    assert.equal(state.me.kills, hits.filter(e => e.kill).length);

    // No injected damage or forced clock expiry. Wait for the actual AI
    // and the authoritative rescue action, then accept it while downed.
    for (let i = 0; i < 1800 && (state.me.alive || !state.coop.self.down); i++) advance(4, {}, 4);
    assert.equal(state.me.alive, false);
    assert.equal(state.coop.self.interaction, '自救');
    assert.ok(match.interact());
    assert.equal(match.interact(), false);
    advance(30);
    assert.equal(state.coop.self.acting, '自救');
    assert.equal(match.interact(), false);
    advance(280);
    assert.equal(state.me.life, 2);
    assert.equal(state.me.alive, true);
    assert.ok(state.me.hp > 0);
    assert.equal(commands.filter(c => c.type === 'coop-interact').length, 2);
    assert.ok(!commands.some(c => c.type === 'throw-grenade' || c.type === 'use-equipment'));
    for (let i = 0; i < 1800 && state.phase !== 'over'; i++) advance(4, {}, 4);
    assert.equal(state.room.phase, 'over');
    assert.equal(state.room.modeState.result, '小队失去战斗能力');
    assert.ok(state.room.modeState.personal[state.me.id]);
    assert.equal(events.filter(e => e.type === 'round-end').length, 1);
    const { shotStats } = events.find(e => e.type === 'round-end');
    assert.equal(shotStats.shots, 2);
    assert.equal(shotStats.hits, 1);
    assert.equal(shotStats.head, Number(hits.some(e => e.head)));
    assert.ok(!events.some(e => e.type === 'kill'));
    assert.equal(match.interact(), false);
  });
}
