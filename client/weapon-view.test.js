import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeStartupPack } from './startup-pack.js';
import { loadStandaloneThree } from './three-runtime.js';
import { createWeaponView } from './weapon-view.js';

const T = await loadStandaloneThree();
const asset = file => readFileSync(new URL('../assets/' + file, import.meta.url));
const { arms } = await decodeStartupPack(asset('startup-pack.bin').buffer, undefined, { armsOnly: true });

// Exercise the real compressed model, baked grips and arms. Only decoding
// pixels needs a browser, so stand in for the two ImageBitmapLoader APIs.
async function setup(t) {
  const { self, createImageBitmap } = globalThis;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => Object.assign(globalThis, { self, createImageBitmap }));
  const camera = new T.PerspectiveCamera(70, 16 / 9);
  const renderer = {
    autoClear: true, depthClears: 0, releases: 0,
    clearDepth() { this.depthClears++; },
    render(layer, eye) {
      assert.equal(this.autoClear, false);
      this.layer = layer;
      this.eye = eye;
      layer.updateMatrixWorld(true);
    },
  };
  const view = await createWeaponView({ THREE: T, camera, renderer, scene: new T.Scene(), arms,
    fetcher: async url => new Response(readFileSync(url)) });
  view.worldGun.geometry.addEventListener('dispose', () => renderer.releases++);
  t.after(() => view.dispose());
  view.render();
  const part = name => renderer.layer.getObjectByName(name);
  const left = part('support-hand'), right = part('trigger-hand');
  const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>' };
  part('carbine').material.onBeforeCompile(shader);
  return { view, camera, renderer, part, left, right, root: left.parent, motion: shader.uniforms.motion.value };
}

test('carbine reuses both packed skins, keeps the authored support socket and centres the reflex sight', async t => {
  const { view, camera, renderer, root, left, right, part } = await setup(t);
  assert.equal(left.skeleton.bones.length, 20);
  assert.notEqual(left.skeleton, right.skeleton);
  assert.equal(left.geometry.attributes.position, right.geometry.attributes.position);
  assert.equal(left.geometry.attributes.position.array, arms.geometry.attributes.position.data);
  assert.equal(left.geometry.index.count - right.geometry.drawRange.count, arms.info.stats.watchTris * 3);
  assert.equal(view.worldGun.getObjectByName(left.name), undefined);
  const wrist = new T.Vector3(-.035, -.001, -.194);
  const hip = root.position.clone();
  camera.aspect = 4 / 3;
  for (let frame = 0; frame <= 20; frame++) {
    view.update(1 / 60, { ads: frame / 20, move: 1 });
    view.render();
    const hand = left.skeleton.bones[0].getWorldPosition(new T.Vector3());
    assert.ok(root.worldToLocal(hand).distanceTo(wrist) < 1e-6);
    assert.ok(left.material.userData.thenar.value[1] > .79);
  }
  assert.equal(renderer.eye.aspect, camera.aspect);
  assert.ok(root.position.distanceTo(hip) > .1);
  assert.ok(Math.abs(root.position.x) < 1e-6 && Math.abs(root.position.y + .108) < .003);
  assert.ok(Math.abs(root.rotation.y) < 1e-6);
  assert.equal(camera.fov, 70);
  // Central rays through the reflex window must be unobstructed, while
  // the four outer rays must strike the left/right/top/bottom of its frame.
  const ray = new T.Raycaster();
  function blocked(x, y) {
    ray.setFromCamera(new T.Vector2(x / camera.aspect, y), renderer.eye);
    return ray.intersectObject(part('carbine'), false).length > 0;
  }
  assert.equal(blocked(0, 0), false);
  for (const side of [-1, 1]) {
    assert.equal(blocked(.09 * side, 0), false);
    assert.equal(blocked(0, .09 * side), false);
    assert.equal(blocked(.16 * side, 0), true);
    assert.equal(blocked(0, .16 * side), true);
  }
});

test('left hand carries the magazine while the shared third-person carbine stays assembled', async t => {
  const { view, part, left, right, motion } = await setup(t);
  const { worldGun } = view;
  assert.equal(part('carbine').geometry, worldGun.geometry);
  assert.notEqual(part('carbine').material, worldGun.material);
  const weights = worldGun.geometry.attributes.movingPart;
  assert.ok(weights.array.some((v, i) => v && !(i % 2)));
  assert.ok(weights.array.some((v, i) => v && i % 2));
  const relativeGrip = () => left.skeleton.bones[0].position.clone().multiply(left.scale).sub(motion);
  view.update(1 / 60, { reloading: true, reloadProgress: .25 });
  const hold = relativeGrip();
  for (const reloadProgress of [.28, .4, .5, .61, .7]) {
    view.update(1 / 60, { reloading: true, reloadProgress });
    assert.ok(relativeGrip().distanceTo(hold) < 1e-6);
    assert.ok(motion.y < 0);
    assert.equal(worldGun.position.lengthSq(), 0);
    assert.equal(left.material.userData.thenar.value[1], 0);
    for (const hand of [left, right]) for (const bone of hand.skeleton.bones)
      assert.ok(Math.abs(bone.quaternion.length() - 1) < 1e-6);
  }
  view.update(1 / 60, { reloading: false });
  assert.equal(motion.lengthSq(), 0);
  assert.ok(left.material.userData.thenar.value[1] > .79);
});

test('throw follow-through releases the support hand and returns to its grip without shifting the firing hand', async t => {
  const { view, left, right } = await setup(t);
  const L = left.skeleton.bones[0], R = right.skeleton.bones[0];
  const support = L.position.clone(), trigger = R.position.clone();
  const thumb = left.skeleton.bones[14].quaternion.clone();
  view.update(1 / 60, { grenade: 1 });
  assert.ok(L.position.distanceTo(support) > .2);
  assert.ok(left.skeleton.bones[14].quaternion.angleTo(thumb) > .05);
  assert.ok(R.position.equals(trigger));
  assert.equal(left.material.userData.thenar.value[1], 0);
  view.update(1 / 60);
  assert.ok(L.position.equals(support));
  assert.ok(left.skeleton.bones[14].quaternion.angleTo(thumb) < 1e-6);
});

test('local recoil releases on death, the overlay restores renderer state and resources release once', async t => {
  const { view, renderer, motion, root, left } = await setup(t);
  const hipZ = root.position.z;
  view.fire();
  view.update(1 / 60);
  assert.ok(root.position.z > hipZ);
  assert.ok(motion.w > 0);
  view.update(1 / 60, { alive: false });
  view.render();
  assert.equal(renderer.depthClears, 1);
  view.update(1 / 60);
  assert.ok(Math.abs(root.position.z - hipZ) < 1e-6);
  renderer.render = () => { throw Error('lost context'); };
  assert.throws(() => view.render(), /lost context/);
  assert.equal(renderer.autoClear, true);
  let disposals = 0;
  left.geometry.addEventListener('dispose', () => disposals++);
  view.dispose();
  view.dispose();
  view.render();
  assert.equal(disposals, 1);
  assert.equal(renderer.releases, 1);
});

test('pre-cancelled loads and unsupported weapons never start asset requests', async () => {
  await assert.rejects(createWeaponView({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(createWeaponView({ id: 'unknown' }), /unknown/);
});
