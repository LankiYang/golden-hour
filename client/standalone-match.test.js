import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createStandaloneMatch } from './standalone-match.js';
import { loadSoloFiles } from './solo-map.js';
import { STEP } from './simulation.js';
import '../assets/training/wasm_exec.js';

const read = path => readFile(new URL('../assets/' + path, import.meta.url));
const map = JSON.parse(await read('maps/favela/1/manifest.json'));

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

test('standalone worker runs Favela TDM from explicit deployment through live weapon and equipment commands', async t => {
  const current = workerHarness(t);
  const events = [];
  const opening = createStandaloneMatch({ map, difficulty: 'recruit', onEvent: e => events.push(e) });
  const worker = current();
  assert.equal(worker.url.searchParams.get('map'), map.id);
  assert.equal(worker.url.searchParams.get('version'), map.version);
  const module = await WebAssembly.compile(gunzipSync(await read('training/solo.bin')));
  globalThis.soloMap = map.id;
  globalThis.soloVersion = map.version;
  globalThis.soloFiles = await loadSoloFiles(map.id, map.version, async url => new Response(await readFile(url)));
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
  assert.equal(match.mapData.sceneSHA256, map.sceneSHA256);
  assert.equal(state.me, null);
  assert.equal(worker.messages.length, 0);
  const commands = [];
  let paused = false;
  function advance(frames, input = {}) {
    for (let i = 0; i < frames; i++) {
      match.update(STEP, input);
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
      elapsed += STEP * 1000;
      t.mock.timers.tick(17);
      if (!paused) globalThis.soloStep();
    }
  }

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
    catalog: { maps: [{ id: map.id, modes: ['tdm'] }] } });
  const match = await opening;
  const joining = match.start();
  match.dispose();
  await assert.rejects(joining, { name: 'AbortError' });
  await assert.rejects(match.start(), { name: 'AbortError' });
  assert.equal(current().stops, 1);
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
    catalog: { maps: [{ id: map.id, modes: ['tdm'] }] } });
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
