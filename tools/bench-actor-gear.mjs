// node tools/bench-actor-gear.mjs [--mobile]
// Real models and rig updates. Estimate one main pass before culling, without a GPU.
// Bytes count the assembled weapons' vertex and index buffers for both LODs only.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { readActorGear } from '../client/actor-gear.js';
import { createActorPool } from '../client/actor-pool.js';
import { createActorView } from '../client/actor-view.js';
import { loadStandaloneThree } from '../client/three-runtime.js';
import { WEAPON_ATTACHMENT_CHOICES, WEAPON_IDS } from '../client/weapon-catalog.js';
import { loadWeaponModel } from '../client/weapon-model.js';

const THREE = await loadStandaloneThree(), mobile = process.argv.includes('--mobile');
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
const files = [], images = [], diagnostics = [];
globalThis.GHDiagnostics = { record: event => diagnostics.push(event) };
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => {
  const image = { width: 1, height: 1, closed: 0, close() { this.closed++; } };
  images.push(image);
  return image;
};
const fetcher = async url => {
  files.push(url.pathname.split('/').pop());
  return new Response(await readFile(url));
};

// Track ownership without retaining the discarded meshes or their buffers.
const seen = new WeakSet(), released = new WeakSet();
const live = { factory: 0, near: 0, far: 0, materials: 0 }, total = { ...live };
let variantBytes = 0, peakBytes = 0, peakPending = 0;
function watch(resource, kind) {
  assert.ok(!released.has(resource), 'reused a disposed resource');
  if (seen.has(resource)) return;
  seen.add(resource);
  live[kind]++;
  total[kind]++;
  const bytes = kind === 'near' || kind === 'far'
    ? [resource.index, ...Object.values(resource.attributes)].reduce((sum, a) => sum + a.array.byteLength, 0) : 0;
  variantBytes += bytes;
  peakBytes = Math.max(peakBytes, variantBytes);
  resource.addEventListener('dispose', () => {
    assert.ok(!released.has(resource), 'double disposal');
    released.add(resource);
    live[kind]--;
    variantBytes -= bytes;
  });
}
async function loadModel(id, build) {
  const model = await loadWeaponModel({ THREE, id, build, fetcher });
  watch(model.mesh.geometry, build ? 'near' : 'factory');
  watch(model.mesh.material, 'materials');
  return model;
}

// Preload every factory so the measured changes isolate the cost of builds.
const models = new Map();
for (const id of WEAPON_IDS) models.set(id, await loadModel(id));
const view = await createActorView({ THREE, scene, camera, fetcher, weaponModels: models, weaponModel: models.get('ar') });
const pool = createActorPool({ view, models, policy: { mobile }, loadModel });
const seats = Array.from({ length: 9 }, (_, i) => i);
const samples = [];
function buildFor(weapon, seed) {
  const build = {};
  for (const [slot, choices] of Object.entries(WEAPON_ATTACHMENT_CHOICES[weapon])) {
    if (!choices.length) continue;
    build[slot] = choices[seed % choices.length];
    seed = Math.floor(seed / choices.length);
  }
  return build;
}

async function change(round, name, weapons, seeds) {
  const players = seats.map(i => ({ id: i + 2, team: i % 2, weapon: weapons[i], deaths: round - 1,
    x: i - 4, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, reload: 0, alive: true, connected: true, ground: true }));
  const b = { players, byId: new Map(players.map(p => [p.id, p])) };
  const actors = seeds ? players.map(({ id, weapon, deaths }, i) =>
    ({ id, weapon, deaths, build: buildFor(weapon, seeds[i]) })) : [];
  const gear = readActorGear({ type: 'actor-gear', room: 'x', round, actors }, 'x', round);
  assert.equal(gear.size, actors.length);
  const expected = new Set([...gear.values()].map(item => item.key));
  pool.setGear(gear);
  function tick(z) {
    camera.position.set(0, 1.5, z);
    pool.update(1 / 60, { a: b, b, t: 1 }, 1, 0);
    for (const { gun, rifle } of pool.actors.values()) {
      watch(rifle.far, rifle.key ? 'far' : 'factory');
      watch(gun.material, 'materials');
      assert.ok(gun.geometry === (z > 16 ? rifle.far : rifle.mesh.geometry));
      assert.ok(!released.has(gun.geometry));
    }
    const stats = pool.stats();
    assert.deepEqual(stats.failedVariants, []);
    peakPending = Math.max(peakPending, stats.pendingVariants.length);
    assert.ok(peakPending <= (mobile ? 1 : 2));
    return stats;
  }
  let stats = tick(8);
  for (let i = 0; stats.pendingVariants.length && i < 12; i++) {
    await setImmediate();
    stats = tick(8);
  }
  assert.equal(stats.actors.length, 9);
  assert.deepEqual(stats.pendingVariants, []);
  assert.deepEqual(new Set(stats.variants), expected);
  assert.equal(live.near, expected.size);
  assert.equal(live.far, expected.size);
  const near = new Set(), far = new Set();
  let nearTriangles = 0, farTriangles = 0, calls = 0;
  for (const { id, weapon, variant, build } of stats.actors) {
    const request = gear.get(id), rig = pool.actors.get(id);
    assert.equal(weapon, b.byId.get(id).weapon);
    assert.equal(variant, request?.key ?? null);
    assert.deepEqual(build, request?.build ?? models.get(weapon).build);
    assert.equal(rig.gun.geometry === models.get(weapon).mesh.geometry, !request);
    near.add(rig.gun.geometry);
    nearTriangles += rig.gun.geometry.index.count / 3;
  }
  scene.traverseVisible(node => {
    if (node.isMesh) calls += Array.isArray(node.material) ? node.geometry.groups.length : 1;
  });
  assert.equal(calls, 19, 'nine bodies, nine guns and one instanced contact shadow');
  tick(24);
  for (const { gun } of pool.actors.values()) {
    far.add(gun.geometry);
    farTriangles += gun.geometry.index.count / 3;
  }
  assert.equal(near.size, expected.size || new Set(weapons).size);
  assert.equal(far.size, near.size);
  assert.ok(farTriangles < nearTriangles);
  const loads = total.near;
  pool.setGear(readActorGear({ type: 'actor-gear', room: 'x', round, actors }, 'x', round));
  assert.deepEqual(tick(8).pendingVariants, []);
  assert.equal(total.near, loads);
  samples.push({ round, name, variants: expected.size, variantBytes, calls, nearTriangles, farTriangles });
}

for (let round = 1; round <= 3; round++) {
  const rifles = seats.map(() => 'ar');
  await change(round, 'factory', rifles);
  await change(round, 'distinct', rifles, seats.map(i => round * 9 + i));
  await change(round, 'shared', rifles, seats.map(i => 1 + i % 3));
  const mix = shift => seats.map(i => WEAPON_IDS[(i + shift) % WEAPON_IDS.length]);
  await change(round, 'mixed', mix(round), seats.map(i => 1 + i));
  await change(round, 'cleared', mix(round));
  await change(round, 'switched', mix(round + 2), seats.map(i => 10 + i));
  if (round < 3) pool.reset();
  else { pool.dispose(); pool.dispose(); }
  assert.equal(scene.children.length, 0);
  assert.equal(live.near + live.far, 0);
  assert.equal(live.materials, models.size);
  assert.equal(variantBytes, 0);
  for (const model of models.values()) {
    assert.ok(!released.has(model.mesh.geometry) && !released.has(model.mesh.material));
  }
}
for (const model of models.values()) model.dispose();
assert.ok(Object.values(live).every(n => n === 0));
assert.ok(images.length && images.every(image => image.closed === 1));
assert.equal(new Set(files).size, files.length);
assert.deepEqual(diagnostics, []);
console.log(JSON.stringify({ mobile, files, bitmaps: images.length, frames: pool.stats().frames,
  peakPending, peakBytes, total, live, samples }, null, 2));
