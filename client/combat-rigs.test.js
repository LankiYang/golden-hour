import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTrainingScene } from './training-scene.js';
import { loadStandaloneThree } from './three-runtime.js';
import { WEAPON_IDS } from './weapon-catalog.js';

const THREE = await loadStandaloneThree();
const side = { weapon: 'pistol', build: { magazine: 'ext' } };
const player = (id, weapon = 'ar', changes) => ({
  id, weapon, team: id % 2, x: id, y: 0, z: 0, eyeY: 1.62, yaw: 0, pitch: 0, vx: 0, vz: 0,
  connected: true, alive: true, life: 1, deaths: 0, ground: true, reload: 0, ...changes,
});
const frame = players => ({ players, byId: new Map(players.map(p => [p.id, p])) });

// Only file-backed assets and the loader's own blob URLs are allowed here.
// Exercise the real operator and arm rigs without requiring a WebGL context.
function fixture(t, options) {
  const { self, fetch, createImageBitmap } = globalThis;
  const images = [], requests = [], env = { images, requests };
  const signal = new AbortController().signal;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => {
    const image = { width: 1, height: 1, closed: 0, close() { this.closed++; } };
    images.push(image);
    return image;
  };
  globalThis.fetch = async (url, init) => {
    if (new URL(url.url ?? url).protocol === 'blob:') return fetch(url, init);
    assert.equal(url.protocol, 'file:');
    const file = url.pathname.split('/').pop();
    requests.push(file);
    return await env.request?.(file, init.signal) ?? new Response(await readFile(url));
  };
  const gfx = { camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(), quality: 'medium',
    renderer: { shadowMap: {}, info: { render: {}, memory: {} } } };
  const surface = { gfx, configure() {}, resize() {}, dispose() {} };
  const scene = createTrainingScene({ THREE, surface, signal, audio: { play() {} }, policy: { textureLimit: 512 },
    networked: true, ...options });
  t.after(() => {
    scene.dispose();
    Object.assign(globalThis, { self, fetch, createImageBitmap });
    assert.equal(gfx.scene.children.length, 0);
    assert.ok(images.length && images.every(image => image.closed === 1));
  });
  env.scene = scene;
  env.prepare = () => scene.prepare({ id: 'hotel' },
    { mapData: { spawns: [{ pos: [0, 0, 0] }] }, world: { raycast: () => null } });
  env.tick = (me, players = [], previous = players) => {
    env.state = { me, players, phase: 'live', shotAge: Infinity, draw: 0, meleeTime: 0,
      snapshots: { a: frame([me, ...previous]), b: frame([me, ...players]), t: .5 } };
    return scene.update(.016, env.state, {});
  };
  env.drain = () => t.waitFor(() => assert.deepEqual(scene.stats().pendingActorWeapons, []), { timeout: 10000 });
  env.prepare();
  return env;
}

test('networked team scene shares one startup and keeps all ten factory weapons across rounds', async t => {
  const env = fixture(t);
  const { scene, tick, requests, drain } = env;
  await Promise.all([scene.models('ar', {}, side), scene.models('pistol', side.build, { weapon: 'ar' })]);
  assert.equal(scene.stats().weaponModel, 'pistol');
  const me = player(1), others = WEAPON_IDS.slice(1).map((id, i) => player(i + 2, id));
  tick(me, others);
  assert.equal(scene.stats().pendingActorWeapons.length, 2);
  for (let i = 0; i < 6 && scene.stats().pendingActorWeapons.length; i++) {
    await drain();
    tick(me, others);
  }
  const { remoteActors, actorModels, actors, actorWeapons } = scene.stats();
  assert.deepEqual(new Set(actorModels), new Set(WEAPON_IDS));
  assert.equal(actors, 9);
  assert.deepEqual(remoteActors.map(p => [p.id, p.team, p.weapon, p.requestedWeapon, p.motion]),
    others.map(p => [p.id, p.team, p.weapon, p.weapon, 'Idle']));
  assert.equal(actorWeapons[4], 'pistol');
  assert.equal(new Set(requests).size, requests.length);
  const count = requests.length;
  scene.contextLost();
  scene.recover(false);
  scene.reset();
  assert.deepEqual(scene.stats().remoteActors, []);
  env.prepare();
  tick(me, others);
  assert.deepEqual(scene.stats().actorWeapons, actorWeapons);
  assert.equal(requests.length, count);
});

test('a snapshot ahead of a local GLB never uses the old optic, fire animation or weapon', async t => {
  const env = fixture(t);
  const { scene, tick, requests, drain } = env;
  await scene.models('ar', { optic: 'holo' }, side);
  tick(player(1));
  const gate = Promise.withResolvers();
  env.request = file => file === 'scar.glb' ? gate.promise : undefined;
  const primary = scene.models('scar', { magazine: 'scar30' }, side);
  const me = player(1, 'scar'), other = player(2, 'scar');
  for (let i = 0; i < 10; i++) {
    const motion = tick(me, [other]);
    assert.equal(motion.optic, undefined);
    assert.equal(scene.stats().weaponModel, undefined);
  }
  scene.event({ type: 'shot', local: true, id: 1, weapon: 'scar', x: 0, y: 1, z: 0,
    dx: 0, dy: 0, dz: -1, pellets: 1 }, me, env.state);
  assert.deepEqual(scene.stats().pendingActorWeapons, ['scar']);
  tick(player(1, 'pistol'), [other]);
  assert.equal(scene.stats().weaponModel, 'pistol');
  gate.resolve();
  await primary;
  await drain();
  assert.equal(scene.stats().weaponModel, 'pistol', 'the sidearm is still in hand');
  tick(me, [other]);
  assert.equal(scene.stats().magazineModel, 'scar30');
  assert.equal(scene.stats().actorWeapons[2], 'scar');
  assert.equal(requests.filter(file => file === 'scar.glb').length, 1, 'both views share a pending decode');
  for (let i = 0; i < 20; i++) {
    tick(player(1, 'pistol'), [other]);
    assert.equal(scene.stats().magazineModel, 'ext');
    tick(me, [other]);
    assert.equal(scene.stats().magazineModel, 'scar30');
  }
  assert.equal(requests.filter(file => file === 'scar.glb').length, 1);
});

test('superseded pairs cannot release a reused pistol or roll back a newer primary', async t => {
  const env = fixture(t);
  const { scene, tick } = env;
  await scene.models('ar', {}, side);
  const gate = Promise.withResolvers();
  env.request = file => file === 'mk14.glb' ? gate.promise : undefined;
  const old = scene.models('pistol', side.build, { weapon: 'mk14' });
  tick(player(1, 'rpk'));
  await scene.models('rpk', { magazine: 'rpk75' }, side);
  assert.equal(scene.stats().magazineModel, 'rpk75');
  gate.resolve();
  await old;
  assert.equal(scene.stats().weaponModel, 'rpk');
  tick(player(1, 'pistol'));
  assert.equal(scene.stats().magazineModel, 'ext');
  tick(player(1, 'rpk'));
  assert.equal(scene.stats().magazineModel, 'rpk75');
});

test('networked survival loads humans on demand and follows only an interpolated living teammate', async t => {
  let target, watching;
  const modeView = { spectator() { return target; }, update(dt, state, input, active) { watching = active; },
    reset() {}, dispose() {} };
  const { scene, tick, requests, drain } = fixture(t, { teamActors: false, modeView, policy: { mobile: true } });
  await scene.models('ar', {}, side);
  assert.deepEqual(scene.stats().actorModels, ['ar']);
  const me = player(1, 'ar', { alive: false });
  const other = player(2, 'rpk'), ally = player(3, 'pistol', { x: 8, crouch: true, yaw: -Math.PI + .1, pitch: .5 });
  target = ally;
  tick(me, [other, ally], [other, { ...ally, x: 4, yaw: Math.PI - .1, pitch: -.25 }]);
  assert.deepEqual(scene.stats().pendingActorWeapons, ['rpk']);
  assert.deepEqual(scene.stats().camera, { x: 6, y: 1.03, z: 0, yaw: Math.PI, pitch: .125 });
  assert.equal(scene.watching.x, 6);
  assert.equal(scene.stats().spectatorId, 3);
  assert.equal(watching, true);
  assert.deepEqual(scene.stats().remoteActors.map(p => p.visible), [true, false]);
  await drain();
  target = other;
  tick(me, [other, ally]);
  assert.equal(watching, false);
  assert.equal(scene.stats().spectatorId, null);
  assert.deepEqual(scene.stats().remoteActors.map(p => p.visible), [true, true]);
  await drain();
  target = ally;
  tick(me, [other, ally]);
  assert.equal(scene.stats().actorWeapons[3], 'pistol');
  tick(player(1), [other, ally]);
  assert.equal(scene.watching, null);
  assert.equal(scene.stats().camera.y, 1.62);
  assert.ok(scene.stats().remoteActors.every(p => p.visible));
  assert.equal(requests.filter(file => file === 'rpk.glb').length, 1);
  tick(me, [other, ally]);
  scene.reset();
  assert.equal(scene.watching, null);
  assert.deepEqual(scene.stats().remoteActors, []);
});

test('solo survival retains no human templates and refetches only a failed optional rifle', async t => {
  const env = fixture(t, { teamActors: false, networked: false });
  const { scene, tick, requests } = env;
  await scene.models('ar', {}, side);
  tick(player(1), [player(2, 'scar')]);
  assert.equal(scene.stats().actors, 0);
  assert.ok(!requests.includes('hotel-operator.glb') && !requests.includes('scar.glb'));
  env.request = file => file === 'scar.glb' ? new Response('bad data') : undefined;
  await assert.rejects(scene.models('scar', {}, side));
  assert.equal(scene.stats().weaponModel, 'ar');
  env.request = undefined;
  await scene.models('scar', {}, side);
  await scene.models('ar', {}, side);
  await scene.models('scar', {}, side);
  assert.equal(requests.filter(file => file === 'scar.glb').length, 2);
  assert.equal(requests.filter(file => file === 'hotel-carbine.glb').length, 1);
});

test('leaving cancels a shared in-flight weapon and never publishes the late model', async t => {
  const env = fixture(t);
  const { scene, tick } = env;
  await scene.models('ar', {}, side);
  const gate = Promise.withResolvers();
  let request;
  env.request = (file, signal) => {
    if (file === 'vector.glb') {
      request = signal;
      return gate.promise;
    }
  };
  tick(player(1), [player(2, 'vector')]);
  const opening = scene.models('vector', {}, side);
  assert.equal(request.aborted, false);
  scene.dispose();
  assert.equal(request.aborted, true);
  gate.resolve();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.deepEqual(scene.stats().actorModels, []);
  assert.deepEqual(scene.stats().pendingActorWeapons, []);
  assert.deepEqual(scene.stats().remoteActors, []);
});
