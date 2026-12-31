import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readActorGear } from './actor-gear.js';
import { createActorPool } from './actor-pool.js';
import { createActorView } from './actor-view.js';
import { SnapshotStream } from './snapshot-stream.js';
import { loadStandaloneThree } from './three-runtime.js';
import { loadWeaponModel } from './weapon-model.js';

const THREE = await loadStandaloneThree();
const player = (id, weapon = 'ar') => ({ id, weapon, team: 1, deaths: 0, connected: true, alive: true,
  ground: true, x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, reload: 0 });
const entry = (key, model, deaths = 0) => ({ key, weapon: model.id, deaths, build: model.build });

// Use the shipped operator, weapon assemblers and clips. Only browser image
// decoding is replaced. Keep the caller's leases until the view is gone.
async function setup(t) {
  const { self, createImageBitmap } = globalThis;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  const fetcher = async url => new Response(await readFile(url));
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), models = [];
  let view;
  t.after(() => {
    view?.dispose();
    for (const model of models) model.dispose();
    Object.assign(globalThis, { self, createImageBitmap });
  });
  async function load(id, build) {
    const model = await loadWeaponModel({ THREE, id, build, fetcher });
    models.push(model);
    return model;
  }
  const stock = await load('ar');
  view = await createActorView({ THREE, scene, camera, weaponModel: stock, fetcher });
  function tick(players, gear, dt = .02) {
    const frame = { players, byId: new Map(players.map(p => [p.id, p])) };
    view.update(dt, { a: frame, b: frame, t: 1 }, 1, 0, gear);
  }
  return { view, camera, tick, stock, load };
}

// Advance the 30 Hz server independently of the reliable feed and the draw
// clock. The real stream deliberately presents older poses to the viewer.
async function online(t) {
  const { view, stock, load } = await setup(t);
  const pistol = await load('pistol');
  view.addWeaponModel(pistol);
  const pool = createActorPool({ view, models: new Map([['ar', stock], ['pistol', pistol]]), loadModel: load });
  t.after(() => pool.dispose());
  const stream = new SnapshotStream();
  const self = player(1);
  const state = { tick: 0, room: { players: [player(2), player(3), self] } };
  let gear, now;
  function equip(actors, seat) {
    const message = { type: 'actor-gear', room: 'R', round: 1, actors };
    if (seat) message.seat = seat;
    gear = readActorGear(message, 'R', 1, gear);
    assert.ok(gear);
    pool.setGear(gear);
  }
  function draw(at = now) {
    pool.update(1 / 30, stream.sample(at), 1, 0, state);
  }
  function step(first, second) {
    now = Math.round(state.tick * 1000 / 60);
    state.tick += 2;
    state.players = [{ ...player(2), ...first }, { ...player(3), ...second }];
    stream.push({ time: now, tick: state.tick, players: [self, ...state.players] }, now);
    draw();
  }
  const a = { id: 2, weapon: 'ar', deaths: 0, build: { muzzle: 'suppressor' } };
  const b = { ...a, id: 3, build: { muzzle: 'comp' } };
  equip([{ ...a, id: 1 }, a, b]);
  step();
  await t.waitFor(() => assert.deepEqual(pool.stats().pendingVariants, []));
  for (let i = 1; i < 6; i++) step();
  const left = pool.actors.get(2), right = pool.actors.get(3);
  assert.equal(left.rifle.build.muzzle, 'suppressor');
  assert.equal(right.rifle.build.muzzle, 'comp');
  return { pool, state, draw, equip, step, left, right, a, b };
}

test('reliable removal before a death or weapon switch keeps the drawn gun through interpolation and the fall', async t => {
  const { pool, draw, equip, step, left, right } = await online(t);
  equip([], 2);
  draw(178); // Removal leads the next datagram.
  assert.equal(left.rifle.build.muzzle, 'suppressor');
  equip([]);
  const dead = { alive: false, deaths: 1 }, switched = { weapon: 'pistol' };
  for (let i = 0; i < 3; i++) {
    step(dead, switched);
    assert.ok(left.alive && right.alive);
    assert.equal(left.rifle.build.muzzle, 'suppressor');
    assert.equal(right.rifle.build.muzzle, 'comp');
  }
  step(dead, switched);
  assert.ok(!left.alive && left.root.visible);
  assert.equal(left.rifle.build.muzzle, 'suppressor');
  assert.equal(right.weaponId, 'pistol');
  assert.equal(right.rifle.key, undefined);
  assert.deepEqual(pool.stats().variants, [left.rifle.key]);
  for (let i = 0; i < 45; i++) step(dead, switched);
  assert.ok(!left.root.visible);
  assert.deepEqual(pool.stats().variants, []);
  for (let i = 0; i < 5; i++) step({ deaths: 1 });
  assert.ok(left.alive && !left.rifle.key && !right.rifle.key);
});

test('a roster change, an explicit stock build and a reconnect cannot revive a delayed variant', async t => {
  const { pool, state, draw, equip, step, left, right, a, b } = await online(t);
  state.room.players[0].connected = false; // AI control with connected:true in the snapshot.
  draw();
  assert.equal(left.rifle.key, undefined);
  assert.equal(right.rifle.build.muzzle, 'comp');
  equip([]);
  step();
  assert.equal(right.rifle.key, undefined, 'unchanged gun confirmed stock on next snapshot');
  state.room.players[0].connected = true;
  equip([a, b]);
  step();
  await t.waitFor(() => assert.deepEqual(pool.stats().pendingVariants, []));
  draw();
  assert.ok(left.rifle.key && right.rifle.key);
  step({ bot: true });
  assert.equal(left.rifle.key, undefined, 'latest bot frame wins over a delayed human pose');
  pool.setGear(null);
  assert.equal(pool.actors.size, 0);
  assert.deepEqual(pool.stats().variants, []);
  equip([]);
  step({}, { alive: false, deaths: 1 });
  assert.equal(pool.actors.get(3).rifle.key, undefined, 'a new baseline must not borrow from the old connection');
  assert.deepEqual(pool.stats().variants, []);
});

test('a stalled datagram stream cannot prolong gear after interpolation runs out', async t => {
  const { pool, equip, draw, left, right } = await online(t);
  equip([], 2);
  draw(178);
  assert.ok(left.rifle.key);
  draw(270);
  assert.equal(left.rifle.key, undefined);
  assert.equal(right.rifle.build.muzzle, 'comp');
  assert.deepEqual(pool.stats().variants, [right.rifle.key]);
});

test('same rifle, different builds only mount on the matching live seat, weapon and life', async t => {
  const { view, tick, stock, load } = await setup(t);
  const quiet = await load('ar', { optic: 'prism', muzzle: 'suppressor', underbarrel: 'vgrip', magazine: 'ext' });
  const short = await load('ar', { muzzle: 'comp', underbarrel: 'angled' });
  const smg = await load('smg');
  view.addWeaponModel(smg);
  const squad = [player(1), player(2), player(3), player(4), player(5, 'smg')];
  const gear = new Map([[1, entry('short', short)], [2, entry('quiet', quiet)], [3, entry('short', short)],
    ['4', entry('quiet', quiet)], [5, { ...entry('quiet', quiet), weapon: 'smg' }]]);
  tick(squad, gear);
  assert.equal(view.actors.has(1), false);
  const [a, b, c, d] = view.actors.values();
  const skin = a.body.skeleton;
  assert.equal(a.gun.geometry, stock.mesh.geometry);
  view.fire(2);
  assert.equal(view.addWeaponVariant('quiet', quiet), true);
  assert.equal(view.addWeaponVariant('quiet', short), false);
  assert.equal(view.addWeaponVariant('short', short), true);
  assert.equal(view.addWeaponModel(quiet), false);
  tick(squad, gear);
  assert.equal(a.body.skeleton, skin);
  assert.equal(a.weaponId, 'ar');
  assert.equal(a.rifle.key, 'quiet');
  assert.equal(a.rifle.build, quiet.build);
  assert.equal(a.gun.geometry, quiet.mesh.geometry);
  assert.equal(b.gun.geometry, short.mesh.geometry);
  assert.equal(c.gun.geometry, stock.mesh.geometry);
  assert.equal(d.gun.geometry, smg.mesh.geometry);
  assert.ok(a.muzzle.visible && !b.muzzle.visible);
  assert.equal(a.muzzle.position.z, -.616);
  assert.equal(b.muzzle.position.z, -.504);
  assert.ok(a.muzzle.scale.z < b.muzzle.scale.z / 2);
  assert.ok(skin.getBoneByName('HandL').quaternion.angleTo(c.body.skeleton.getBoneByName('HandL').quaternion) > .5);
  assert.equal(quiet.mesh.parent, null);
  assert.equal(quiet.mesh.children.length, 0);
  squad[2].bot = true;
  tick(squad, gear);
  assert.equal(b.gun.geometry, stock.mesh.geometry, 'the snapshot can announce a bot before a new appearance list');
  squad[2].bot = false;
  tick(squad, gear);
  assert.equal(b.gun.geometry, short.mesh.geometry);

  squad[1].deaths++;
  gear.get(3).weapon = 'smg';
  tick(squad, gear);
  assert.equal(a.rifle.key, undefined);
  assert.equal(a.rifle.build, stock.build);
  assert.equal(a.gun.geometry, stock.mesh.geometry);
  assert.equal(b.gun.geometry, stock.mesh.geometry);
  assert.ok(!a.muzzle.visible && a.muzzle.scale.equals(c.muzzle.scale));
  gear.get(2).deaths++;
  tick(squad, gear);
  assert.equal(a.gun.geometry, quiet.mesh.geometry);
  tick(squad);
  assert.equal(a.gun.geometry, stock.mesh.geometry);
});

test('a shared variant survives the visible fall, then releases its far mesh exactly once', async t => {
  const { view, tick, camera, stock, load } = await setup(t);
  const model = await load('rpk', { muzzle: 'rpkquiet', magazine: 'rpk75' });
  const players = [player(2, 'rpk'), player(3, 'rpk')];
  const gear = new Map(players.map(p => [p.id, entry('drum', model)]));
  view.addWeaponVariant('drum', model);
  camera.position.z = 20;
  tick(players, gear);
  const [a, b] = view.actors.values(), far = a.gun.geometry;
  assert.equal(far, b.gun.geometry);
  assert.ok(far.index.count < model.mesh.geometry.index.count);
  assert.equal(a.muzzle.position.z, -1.073);
  let borrowed = 0, released = 0, lost = 0;
  for (const item of [model.mesh.geometry, model.mesh.material, stock.mesh.geometry])
    item.addEventListener('dispose', () => borrowed++);
  far.addEventListener('dispose', event => event.gpuOnly ? lost++ : released++);
  camera.position.z = 0;
  tick(players, gear);
  assert.equal(a.gun.geometry, model.mesh.geometry);
  view.contextLost();
  assert.deepEqual([lost, released, borrowed], [1, 0, 0]);
  view.fire(2);
  Object.assign(players[0], { alive: false, deaths: 1 });
  players[1].connected = false;
  tick(players, undefined, .3);
  assert.ok(a.root.visible && !a.muzzle.visible && !b.root.parent);
  assert.equal(view.removeWeaponVariant('drum'), false);
  tick(players, undefined, 1.2);
  assert.ok(!a.root.visible && !a.rifle.key);
  assert.equal(a.gun.geometry, stock.mesh.geometry);
  assert.equal(view.removeWeaponVariant('drum'), true);
  assert.equal(view.removeWeaponVariant('drum'), true);
  view.contextLost();
  view.dispose();
  assert.deepEqual([lost, released, borrowed], [1, 1, 0]);
  assert.equal(view.addWeaponVariant('drum', model), false);
});

test('compact swaps preserve the shot, time the actual magazine and drop private uniforms', async t => {
  const { view, tick, load } = await setup(t);
  const factory = await load('smg');
  const large = await load('smg', { muzzle: 'suppressor', magazine: 'ext', underbarrel: 'vgrip' });
  const fast = await load('smg', { muzzle: 'comp', magazine: 'fast' });
  view.addWeaponModel(factory);
  view.addWeaponVariant('large', large);
  view.addWeaponVariant('fast', fast);
  const squad = [player(2, 'smg'), player(3, 'smg')];
  const gear = new Map(squad.map(p => [p.id, entry('large', large)]));
  tick(squad);
  const [a, b] = view.actors.values(), stockMaterial = a.gun.material;
  view.fire(2);
  tick(squad, gear, .022);
  assert.equal(a.gun.geometry, large.mesh.geometry);
  assert.equal(a.muzzle.position.z, -.465);
  assert.ok(a.muzzle.visible && a.compact.action.value === .08 && !b.compact.action.value);
  assert.notEqual(a.gun.material, large.mesh.material);
  assert.notEqual(a.gun.material, b.gun.material);
  assert.notEqual(a.gun.material, stockMaterial);
  let released = 0;
  for (const rig of [a, b]) rig.gun.material.addEventListener('dispose', () => released++);
  gear.set(2, entry('fast', fast));
  for (const p of squad) p.reload = 1020;
  tick(squad, gear);
  assert.equal(released, 1);
  assert.equal(a.gun.geometry, fast.mesh.geometry);
  assert.ok(a.compact.reloading && !a.muzzle.visible && !a.compact.action.value);
  // 1.02 s remaining is before withdrawal for the fast magazine and
  // already at full travel for the extended magazine.
  assert.equal(a.compact.motion.lengthSq(), 0);
  assert.equal(b.compact.motion.y, -.33);
  assert.equal(view.removeWeaponVariant('large'), false);
  a.gun.material.addEventListener('dispose', () => released++);
  tick(squad);
  assert.equal(a.gun.material, stockMaterial);
  assert.equal(released, 3);
  assert.ok(view.removeWeaponVariant('large') && view.removeWeaponVariant('fast'));
  view.dispose();
  assert.equal(released, 3);
});

test('M200 finishes have independent bolts across late loads, repeated switches and reset', async t => {
  const { view, tick, load } = await setup(t);
  const factory = await load('m200');
  const quiet = await load('m200', { muzzle: 'm200quiet', optic: 'm200long' });
  const brake = await load('m200', { muzzle: 'm200brake', optic: 'm200prism' });
  view.addWeaponModel(factory);
  view.addWeaponVariant('quiet', quiet);
  view.addWeaponVariant('brake', brake);
  const squad = [player(2, 'm200'), player(3, 'm200')];
  const gear = new Map(squad.map(p => [p.id, entry('quiet', quiet)]));
  tick(squad);
  const [a, b] = view.actors.values();
  const stockMaterial = a.gun.material;
  view.fire(2);
  tick(squad, gear, .5);
  assert.notEqual(a.gun.material, stockMaterial);
  assert.notEqual(a.gun.material, b.gun.material);
  assert.equal(a.bolt.motion.z, .075);
  assert.equal(b.bolt.motion.z, 0);
  assert.equal(a.muzzle.position.z, -.945);
  let released = 0;
  for (let i = 0; i < 4; i++) {
    a.gun.material.addEventListener('dispose', () => released++);
    gear.set(2, i % 2 ? entry('quiet', quiet) : entry('brake', brake));
    tick(squad, gear);
    assert.equal(released, i + 1);
    assert.equal(a.gun.geometry, (i % 2 ? quiet : brake).mesh.geometry);
  }
  assert.equal(a.bolt.motion.z, .075);
  squad[0].reload = 1000;
  tick(squad, gear);
  assert.equal(a.bolt.motion.z, 0);
  for (const rig of [a, b]) rig.gun.material.addEventListener('dispose', () => released++);
  view.reset();
  assert.equal(released, 6);
  assert.ok(view.removeWeaponVariant('quiet') && view.removeWeaponVariant('brake'));
  assert.ok(view.addWeaponVariant('quiet', quiet));
  tick(squad, gear);
  assert.equal(view.actors.get(2).gun.geometry, quiet.mesh.geometry);
  view.dispose();
  assert.ok(view.removeWeaponVariant('quiet'));
  assert.equal(released, 6);
});
