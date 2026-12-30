import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batchCarbine } from './weapon-view.js';
import { createSceneDisposer } from './maps/map-scene.js';
import { createActorView } from './actor-view.js';
import { loadStandaloneThree } from './three-runtime.js';

const T = await loadStandaloneThree();
const { mergeGeometries } = await import('./vendor/buffer-geometry-utils.js');
const { GLTFLoader } = await import('./vendor/gltf-loader.js');
const { MeshoptDecoder } = await import('./vendor/meshopt-decoder.js');

// Run the production loaders against both shipped models. Only browser image
// decoding is stubbed. The skin, clips, matrices and compressed gun are real.
async function setup(t) {
  const original = { self: globalThis.self, bitmap: globalThis.createImageBitmap };
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => {
    globalThis.self = original.self;
    globalThis.createImageBitmap = original.bitmap;
  });
  const file = await readFile(new URL('../assets/models/hotel-carbine.glb', import.meta.url));
  const model = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file.buffer, '');
  const worldGun = batchCarbine(T, model.scene, mergeGeometries);
  t.after(createSceneDisposer(worldGun));
  const scene = new T.Scene(), camera = new T.PerspectiveCamera();
  const view = await createActorView({ THREE: T, scene, camera, worldGun,
    fetcher: async url => new Response(await readFile(url)) });
  t.after(() => view.dispose());
  return { view, scene, camera, worldGun };
}

const player = (id, team = 0) => ({ id, team, x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0,
  ground: true, alive: true, connected: true, reload: 0 });
const frame = players => ({ players, byId: new Map(players.map(p => [p.id, p])) });
const sample = (...players) => ({ a: frame(players), b: frame(players), t: 1 });

test('shared body and rifle batches keep independent skins, relative colours and lifetimes', async t => {
  const { view, scene, worldGun, camera } = await setup(t);
  const shots = sample(player(1), player(2), player(3, 1), { ...player(4), connected: false });
  view.update(.02, shots, 1, 0);
  assert.deepEqual([...view.actors.keys()], [2, 3]);
  const ally = view.actors.get(2), enemy = view.actors.get(3);
  assert.equal(scene.children.find(o => o.isInstancedMesh).count, 2);
  assert.equal(ally.body.skeleton.bones.length, 18);
  assert.notEqual(ally.body.skeleton, enemy.body.skeleton);
  assert.equal(ally.body.geometry, enemy.body.geometry);
  assert.equal(ally.body.geometry.groups.length, 0);
  assert.equal(ally.gun.geometry, enemy.gun.geometry);
  assert.equal(ally.body.material.normalMap.isTexture, true);
  const blue = ally.body.material, red = enemy.body.material;
  assert.notEqual(blue, red);
  view.update(.02, shots, 1, 1);
  assert.equal(ally.body.material, red);
  assert.equal(enemy.body.material, blue);
  const near = ally.gun.geometry;
  camera.position.set(0, 0, 24);
  view.update(.02, shots, 1, 1);
  assert.ok(ally.gun.geometry.index.count < near.index.count / 4);
  assert.equal(near, worldGun.geometry);
  assert.equal(ally.gun.material, worldGun.material);
  let shared = 0, borrowed = 0, bones = 0;
  for (const obj of [ally.body.geometry, blue, red, ally.gun.geometry])
    obj.addEventListener('dispose', () => shared++);
  worldGun.geometry.addEventListener('dispose', () => borrowed++);
  ally.gun.material.addEventListener('dispose', () => borrowed++);
  ally.body.skeleton.computeBoneTexture();
  ally.body.skeleton.boneTexture.addEventListener('dispose', () => bones++);
  view.update(.02, sample(player(3, 1)), 1, 1);
  assert.equal(bones, 1);
  assert.equal(ally.root.parent, null);
  view.reset();
  assert.equal(scene.children.length, 0);
  assert.equal(shared, 0);
  view.update(.02, shots, 1, 1);
  assert.equal(view.actors.get(2).body.geometry, ally.body.geometry);
  view.dispose();
  view.dispose();
  view.update(.02, shots, 1, 0);
  assert.equal(shared, 4);
  assert.equal(borrowed, 0);
  assert.equal(view.actors.size, 0);
  assert.equal(scene.children.length, 0);
});

test('movement cycles hold both wrists on the weapon through aim, recoil, death and respawn', async t => {
  const { view } = await setup(t);
  const a = { ...player(2), yaw: Math.PI - .05 };
  const b = { ...a, x: 1, yaw: -Math.PI + .05 };
  view.update(.02, { a: frame([a]), b: frame([b]), t: .5 }, 1, 0);
  const rig = view.actors.get(2);
  const wrist = name => rig.gun.worldToLocal(rig.body.skeleton.getBoneByName(name)
    .getWorldPosition(new T.Vector3()));
  const right = wrist('HandR'), left = wrist('HandL');
  assert.ok(right.distanceTo(new T.Vector3(0, -.031, -.014)) < .05);
  assert.ok(left.distanceTo(new T.Vector3(0, 0, -.2)) < .06);
  assert.equal(rig.root.position.x, .5);
  assert.ok(Math.abs(Math.sin(rig.root.rotation.y / 2)) < .001);
  const head = () => rig.body.skeleton.getBoneByName('head').getWorldPosition(new T.Vector3()).y;
  const standing = head();
  for (const [name, vx, crouch] of [['Walk', 2, false], ['Run', 6, false],
    ['CrouchWalk', 2, true], ['Crouch', 0, true]]) {
    const current = sample({ ...b, vx, crouch, pitch: .37 });
    for (let i = 0; i < 15; i++) view.update(.02, current, 1, 0);
    assert.equal(rig.motion, name);
    assert.ok(wrist('HandL').distanceTo(left) < 1e-5);
    assert.ok(wrist('HandR').distanceTo(right) < 1e-5);
  }
  assert.ok(head() < standing - .3);
  const assertHitbox = height => {
    const centre = rig.body.skeleton.getBoneByName('head').localToWorld(new T.Vector3(0, .09, 0));
    const hit = rig.root.position.clone();
    hit.y += height - .17;
    assert.ok(centre.distanceTo(hit) < .065, 'helmet must remain inside the server head sphere');
  };
  assertHitbox(1.2);
  const slide = sample({ ...b, sliding: true, vx: -5 });
  for (let i = 0; i < 15; i++) view.update(.02, slide, 1, 0);
  assert.equal(rig.motion, 'Slide');
  assertHitbox(.95);
  view.fire(2);
  view.update(.02, sample(b), 1, 0);
  assert.ok(rig.muzzle.visible);
  const dead = { ...b, alive: false };
  view.update(.3, sample(dead), 1, 0);
  assert.ok(rig.root.visible && !rig.muzzle.visible && rig.root.rotation.z < 0);
  view.update(1.2, sample(dead), 1, 0);
  assert.equal(rig.root.visible, false);
  view.update(.02, { a: frame([dead]), b: frame([{ ...b, x: 30 }]), t: .1 }, 1, 0);
  assert.ok(rig.root.visible && !rig.muzzle.visible);
  assert.equal(rig.root.position.x, 30);
  assert.equal(rig.root.rotation.z, 0);
});

test('actor download fails explicitly and respects cancelled sessions', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(createActorView({ THREE: T, signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(createActorView({ THREE: T, fetcher: async () => new Response(null, { status: 404 }) }), /404/);
});
