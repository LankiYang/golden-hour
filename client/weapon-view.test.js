import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeStartupPack } from './startup-pack.js';
import { loadStandaloneThree } from './three-runtime.js';
import { MELEE_TIMING } from './session-timing.js';
import { balance } from './weapon-balance.js';
import { WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';
import { standalonePreset } from './weapon-presets.js';
import { loadWeaponModel } from './weapon-model.js';
import { createWeaponView } from './weapon-view.js';
import { createActorView } from './actor-view.js';

const T = await loadStandaloneThree();
const asset = file => readFileSync(new URL('../assets/' + file, import.meta.url));
const { arms } = await decodeStartupPack(asset('startup-pack.bin').buffer, undefined, { armsOnly: true });

// Exercise the real compressed model, baked grips and arms. Only decoding
// pixels needs a browser, so stand in for the two ImageBitmapLoader APIs.
async function setup(t, { id = 'ar', build, grips } = {}) {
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
  const requests = [];
  const fetcher = async url => {
    requests.push(url.pathname.split('/').pop());
    return new Response(readFileSync(url));
  };
  const weaponModel = await loadWeaponModel({ THREE: T, id, build, fetcher });
  const options = { THREE: T, camera, renderer, scene: new T.Scene(), arms, weaponModel, fetcher, grips };
  const view = await createWeaponView(options);
  weaponModel.mesh.geometry.addEventListener('dispose', () => renderer.releases++);
  t.after(() => { view.dispose(); weaponModel.dispose(); });
  view.render();
  const part = name => renderer.layer.getObjectByName(name);
  const left = part('support-hand'), right = part('trigger-hand');
  const shader = { ...T.ShaderLib.standard, uniforms: {} };
  const root = left.parent, model = part(id === 'ar' ? 'carbine' : id);
  model.material.onBeforeCompile(shader);
  const motion = shader.uniforms.motion.value;
  function triggerGap() {
    // 21 mm from the last index joint to the fingertip in this glove.
    const tip = root.worldToLocal(right.skeleton.bones[4].localToWorld(new T.Vector3(0, .021, 0)));
    const { position, movingPart } = model.geometry.attributes;
    const point = new T.Vector3();
    let min = Infinity;
    for (let i = 0; i < position.count; i++) if (movingPart.getY(i)) {
      point.fromBufferAttribute(position, i).z += motion.w;
      min = Math.min(min, point.distanceTo(tip));
    }
    return min;
  }
  return { view, weaponModel, camera, renderer, part, left, right, options, requests,
    root, model, motion, triggerGap, tilt: shader.uniforms.magTilt?.value, shader };
}

test('carbine reuses both packed skins, keeps the authored support socket and centres the reflex sight', async t => {
  const { view, weaponModel, camera, renderer, root, left, right, part } = await setup(t);
  assert.equal(left.skeleton.bones.length, 20);
  assert.notEqual(left.skeleton, right.skeleton);
  assert.equal(left.geometry.attributes.position, right.geometry.attributes.position);
  assert.equal(left.geometry.attributes.position.array, arms.geometry.attributes.position.data);
  assert.equal(left.geometry.index.count - right.geometry.drawRange.count, arms.info.stats.watchTris * 3);
  assert.equal(weaponModel.mesh.getObjectByName(left.name), undefined);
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
  const { view, weaponModel, part, left, right, motion } = await setup(t);
  const worldGun = weaponModel.mesh;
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

test('RPK uses the supplied poses, aligns its rear notch and front post and fires at the barrel tip', async t => {
  const grips = JSON.parse(asset('grips.json')).grips;
  const { view, camera, renderer, root, left, right, motion, model, requests, shader, weaponModel, triggerGap } =
    await setup(t, { id: 'rpk', grips });
  assert.ok(!requests.includes('grips.json'));
  assert.equal(model.geometry, weaponModel.mesh.geometry);
  assert.notEqual(model.material, weaponModel.mesh.material);
  assert.notEqual(model.material.customProgramCacheKey(), weaponModel.mesh.material.customProgramCacheKey());
  assert.ok(Object.values(shader.uniforms).some(u => u.value?.isTexture), 'preserve the batched material');
  const ray = new T.Raycaster();
  function hit(x, y) {
    ray.setFromCamera(new T.Vector2(x, y), renderer.eye);
    return ray.intersectObject(model, false)[0];
  }
  assert.ok(triggerGap() > .01, 'resting finger outside the trigger guard');
  for (camera.aspect of [16 / 9, 4 / 3, 19.5 / 9]) {
    view.update(1 / 60, { ads: 1, move: 1 });
    view.render();
    const wrist = left.skeleton.bones[0].getWorldPosition(new T.Vector3());
    assert.ok(root.worldToLocal(wrist).distanceTo(new T.Vector3(-.029, -.018, -.165)) < 1e-6);
    assert.equal(hit(0, .001), undefined, 'clear sight line above the post');
    assert.ok(hit(0, -.001).distance > 1, 'front post visible through the notch');
    for (const side of [-1, 1]) {
      const ear = new T.Vector3(side * .0052, .1332, .1092).applyMatrix4(root.matrixWorld).project(renderer.eye);
      assert.ok(hit(ear.x, ear.y).distance < .16, 'rear sight ear');
    }
  }
  assert.ok(triggerGap() < .005, 'finger on the trigger');
  const hand = right.skeleton.bones[0].position.clone();
  view.fire();
  view.update(1 / 60, { ads: 1 });
  view.render();
  const flash = root.children.find(child => child.material?.isShaderMaterial);
  assert.ok(flash.visible && flash.position.distanceTo(new T.Vector3(0, .041, -.977)) < 1e-5);
  assert.ok(motion.w > 0 && triggerGap() < .002, 'finger follows the trigger pull');
  assert.ok(hand.equals(right.skeleton.bones[0].position));
});

// Independent measurements on the assembled GLBs, in metres. The front
// bead, rear aperture and trigger must line up on both magazine variants.
const rifles = [
  { id: 'acr', mags: ['acr30', 'acr45'], frontZ: -.398, muzzle: [0, .050, -.742],
    support: [-.031, -.023, -.197], grip: [-.044, -.151, -.151] },
  { id: 'vector', mags: ['vec25', 'vec40'], frontZ: -.246, muzzle: [0, .014, -.412],
    support: [-.036, -.093, -.192], grip: [-.044, -.193, -.127] },
  { id: 'scar', mags: ['scar20', 'scar30'], frontZ: -.492, muzzle: [0, .052, -.752],
    support: [-.031, -.019, -.199], grip: [-.044, -.151, -.157] },
  { id: 'mk14', mags: ['mk1420', 'mk1430'], frontZ: -.664, muzzle: [0, .054, -.798],
    support: [-.034, -.018, -.195], grip: [-.044, -.151, -.153] },
];
for (const { id, mags, support, frontZ, muzzle } of rifles) for (const magazine of mags) {
  test(magazine + ' holds the fore-end, centres the iron sights and tracks the trigger', async t => {
    const { view, root, left, right, renderer, camera, model, motion, triggerGap } =
      await setup(t, { id, build: { magazine } });
    const hand = right.skeleton.bones[0], wrist = hand.position.clone();
    const socket = new T.Vector3(...support);
    const leftWrist = () => left.skeleton.bones[0].position.clone().multiply(left.scale);
    const ray = new T.Raycaster();
    function hit(x, y) {
      ray.setFromCamera(new T.Vector2(x / camera.aspect, y), renderer.eye);
      return ray.intersectObject(model, false)[0];
    }
    assert.ok(root.position.x > .075 && leftWrist().distanceTo(socket) < 1e-6);
    assert.ok(triggerGap() > .010);
    for (camera.aspect of [4 / 3, 16 / 9, 19.5 / 9]) {
      view.update(1 / 60, { ads: 1, move: 1 });
      view.render();
      const bead = root.worldToLocal(hit(0, 0).point);
      assert.ok(Math.abs(bead.z - frontZ) < .003, 'front bead visible through the rear aperture');
      for (const sign of [-1, 1]) {
        assert.equal(hit(sign * .06, 0), undefined);
        assert.ok(hit(sign * .11, 0).distance < .14, 'rear aperture ring');
      }
    }
    assert.ok(triggerGap() < .003 && leftWrist().distanceTo(socket) < 1e-6);
    const aimed = root.position.clone();
    view.fire();
    view.update(1 / 60, { ads: 1 });
    view.render();
    const flash = root.children.find(child => child.material?.isShaderMaterial);
    assert.ok(flash.visible && flash.position.distanceTo(new T.Vector3(...muzzle)) < 1e-6);
    const kick = .015 * balance[id].stats.kick / balance.ar.stats.kick;
    assert.ok(Math.abs(root.position.z - aimed.z - kick) < 1e-6);
    assert.ok(motion.w === .003 && triggerGap() < .002);
    view.update(.25);
    view.update(.25, { sprint: true, move: 1 });
    assert.ok(!flash.visible && root.rotation.y > .25 && leftWrist().distanceTo(socket) < 1e-6);
    view.update(1 / 60, { grenade: 1 });
    assert.ok(leftWrist().distanceTo(socket) > .2 && hand.position.equals(wrist));
    view.update(1 / 60);
    assert.ok(leftWrist().distanceTo(socket) < 1e-6 && hand.position.equals(wrist));
  });
}

for (const [id, magazine, grip] of [
  ['rpk', 'rpk40', [-.044, -.151, -.128]], ['rpk', 'rpk75', [-.017, -.247, -.03]],
  ...rifles.flatMap(({ id, mags, grip }) => mags.map(magazine => [id, magazine, grip])),
]) {
  test(magazine + ' follows the wrist throughout extraction and insertion without moving the world gun', async t => {
    const { view, root, left, motion, tilt, weaponModel, renderer } = await setup(t, { id, build: { magazine } });
    assert.equal(weaponModel.build.magazine, magazine);
    const wrist = left.skeleton.bones[0], support = wrist.position.clone();
    const socket = new T.Vector3().fromArray(grip);
    const axis = new T.Vector3(1, 0, 0);
    const rocking = id === 'rpk' || id === 'mk14';
    assert.equal(!!tilt, rocking);
    const rotation = tilt ?? new T.Vector2(1, 0);
    let hold;
    if (id === 'vector') {
      view.update(1 / 60, { reloading: true, reloadProgress: .1 });
      assert.ok(wrist.position.y < support.y - .1, 'clear the end of the vertical grip before turning');
      assert.ok(Math.abs(wrist.position.x - support.x) < 1e-6);
    }
    for (const reloadProgress of [.25, .3, .31, .36, .47, .54, .63, .7, .72]) {
      view.update(1 / 60, { reloading: true, reloadProgress });
      view.render();
      assert.ok(Math.abs(rotation.length() - 1) < 1e-6);
      const undo = new T.Quaternion().setFromAxisAngle(axis, -Math.atan2(rotation.y, rotation.x));
      const relative = wrist.position.clone().multiply(left.scale).sub(motion).applyQuaternion(undo);
      assert.ok(relative.distanceTo(socket) < 1e-6);
      const orientation = undo.multiply(wrist.quaternion);
      hold ??= orientation.clone();
      assert.ok(hold.angleTo(orientation) < 1e-6);
      if (reloadProgress === .3) {
        if (id === 'mk14') {
          const lug = new T.Vector3(0, -.024, -.138);
          const pivot = lug.clone().applyAxisAngle(axis, Math.atan2(rotation.y, rotation.x)).add(motion);
          assert.ok(rotation.y > 0 && pivot.distanceTo(lug) < 1e-6);
        } else if (!rocking) {
          const rake = id === 'vector' ? .28 : 0;
          assert.ok(motion.y < 0 && motion.x === 0);
          assert.ok(Math.abs(Math.atan2(motion.z, -motion.y) - rake) < 1e-6);
        }
      }
      if (reloadProgress === .47) {
        assert.ok(rocking ? rotation.y > (id === 'mk14' ? .18 : .2) : rotation.y === 0);
        const { position, movingPart } = weaponModel.mesh.geometry.attributes;
        const point = new T.Vector3();
        for (let i = 0; i < position.count; i++) if (movingPart.getX(i)) {
          point.fromBufferAttribute(position, i);
          point.set(point.x, point.y * rotation.x - point.z * rotation.y, point.y * rotation.y + point.z * rotation.x);
          point.add(motion).applyMatrix4(root.matrixWorld).project(renderer.eye);
          assert.ok(point.y < -1, 'magazine must be fully off screen at the swap');
        }
      }
    }
    view.update(1 / 60);
    assert.ok(wrist.position.equals(support));
    assert.equal(motion.lengthSq(), 0);
    assert.equal(rotation.x, 1);
    assert.equal(weaponModel.mesh.position.lengthSq(), 0);
  });
}

// Independent GLB measurements in metres. Each optic needs its own eye
// relief, and the fast magazine's loop changes the final palm contact.
const m200Sights = [
  ['m200scope', .1113, .1987], ['m200prism', .1025, .0394], ['m200long', .1201, .1393],
];
const m200Mags = [['std', -.122], ['m200ext', -.161], ['m200fast', -.136]];
for (const [optic, axis, rear] of m200Sights) for (const [magazine, floor] of m200Mags) {
  test(`M200 ${optic}/${magazine} centres the lens, yields to the HUD and seats the selected magazine`, async t => {
    const { view, camera, renderer, model, root, left, right, motion, part } =
      await setup(t, { id: 'm200', build: { optic, magazine } });
    const aperture = part('m200-aperture');
    const support = new T.Vector3(-.054, -.008, -.139);
    const wrist = () => left.skeleton.bones[0].position.clone().multiply(left.scale);
    const ray = new T.Raycaster();
    assert.ok(wrist().distanceTo(support) < 1e-6);
    assert.ok(right.skeleton.bones[0].position.distanceTo(new T.Vector3(.012, -.023, .204)) < 1e-6);
    assert.ok(root.position.distanceTo(new T.Vector3(.063, -.14, -.348)) < 1e-6);
    assert.ok(!aperture.visible && !aperture.material.colorWrite && aperture.material.depthWrite);
    let previous = 0;
    for (const ads of [.25, .46, .61, .68, .78, .81, .86, .91]) {
      camera.aspect = ads < .84 ? 4 / 3 : 19.5 / 9;
      view.update(1 / 60, { ads, move: 1, shotAge: Infinity });
      view.render();
      const { eye } = renderer;
      assert.equal(eye.aspect, camera.aspect);
      assert.ok(aperture.visible && root.position.z + rear < -.05);
      assert.ok(wrist().distanceTo(support) < 1e-6);
      const centre = aperture.getWorldPosition(new T.Vector3()).project(eye);
      const edge = aperture.localToWorld(new T.Vector3(0, 1, 0)).project(eye);
      assert.ok(edge.y - centre.y > previous, 'the clear aperture grows continuously');
      previous = edge.y - centre.y;
      if (ads < .8) continue;
      assert.ok(Math.abs(root.position.y + axis) < 1e-6 && Math.hypot(centre.x, centre.y) < 1e-6);
      ray.setFromCamera(new T.Vector2(.008 / eye.aspect, .01), eye);
      const [mask] = ray.intersectObject(aperture), [glass] = ray.intersectObject(model);
      assert.ok(mask.distance < glass.distance, 'the glass cannot cover the depth aperture');
    }
    assert.ok(previous > .92);
    assert.equal(camera.fov, 70);
    assert.equal(camera.zoom, 1);
    const clears = renderer.depthClears;
    for (const ads of [.94, 1]) {
      view.update(1 / 60, { ads });
      view.render();
      assert.equal(renderer.depthClears, clears, 'no weapon, arms or depth clear inside the full-screen sight');
    }
    for (const reloadProgress of [.25, .34, .47, .61, .72, .82]) {
      view.update(1 / 60, { reloading: true, reloadProgress });
      view.render();
      assert.equal(renderer.eye.zoom, 1);
      assert.ok(!aperture.visible && renderer.depthClears > clears);
      if (reloadProgress === .82) {
        assert.ok(wrist().distanceTo(new T.Vector3(-.017, floor - .025, -.017)) < 1e-6);
        continue;
      }
      assert.ok(wrist().sub(motion).distanceTo(new T.Vector3(-.044, -.141, -.134)) < 1e-6);
      if (reloadProgress === .47) {
        const { position, movingPart } = model.geometry.attributes;
        const point = new T.Vector3();
        for (let i = 0; i < position.count; i++) if (movingPart.getX(i)) {
          point.fromBufferAttribute(position, i).add(motion).applyMatrix4(root.matrixWorld).project(renderer.eye);
          assert.ok(point.y < -1, 'no magazine visible during the swap');
        }
      }
    }
    view.update(1 / 60);
    assert.ok(wrist().distanceTo(support) < 1e-6 && motion.lengthSq() === 0);
  });
}

test('M200 follows the simulated shot through recoil, unlocking, extraction and closing without drift', async t => {
  const { view, root, renderer, right, motion, shader, model, weaponModel, triggerGap, part } =
    await setup(t, { id: 'm200' });
  const bolt = shader.uniforms.m200Bolt.value;
  const wrist = right.skeleton.bones[0], rest = wrist.position.clone();
  const flash = root.children.find(child => child.material?.isShaderMaterial);
  const world = weaponModel.mesh;
  const hip = root.position.clone();
  assert.equal(model.geometry, world.geometry);
  assert.notEqual(model.material, world.material);
  assert.ok(triggerGap() > .01);
  view.update(0, { ads: .9 });
  view.render();
  assert.ok(triggerGap() < .003);
  view.fire();
  view.update(0, { shotAge: 0 });
  view.render();
  assert.ok(flash.visible && flash.position.distanceTo(new T.Vector3(0, .04, -.84)) < 1e-6);
  assert.ok(root.position.z > hip.z + .05 && root.rotation.x > .18);
  assert.ok(triggerGap() < .002 && motion.w === .003);
  assert.ok(wrist.position.equals(rest));
  let offset;
  for (const shotAge of [.23, .27, .34, .46, .46, .69, .86, .94, 1.02]) {
    view.update(1 / 60, { shotAge });
    assert.ok(!flash.visible && motion.w === 0);
    assert.ok(Math.abs(Math.hypot(bolt.x, bolt.y) - 1) < 1e-6);
    if (shotAge >= .27 && shotAge <= .94) assert.ok(Math.abs(Math.atan2(bolt.y, bolt.x) - .85) < 1e-6);
    if (shotAge <= .27 || shotAge >= .94) assert.equal(bolt.z, 0);
    if (shotAge === .46 || shotAge === .69) assert.equal(bolt.z, .075);
    // Keep the wrist fixed relative to the measured ball at the handle end.
    const knob = new T.Vector3(.05391, -.0535, .13848)
      .applyAxisAngle(new T.Vector3(0, 0, 1), Math.atan2(bolt.y, bolt.x));
    knob.add(new T.Vector3(0, .04, bolt.z));
    const delta = wrist.position.clone().sub(knob);
    offset ??= delta;
    assert.ok(delta.distanceTo(offset) < 1e-6 && wrist.position.distanceTo(rest) > .08);
  }
  view.update(1 / 60, { shotAge: 1.25 });
  assert.ok(wrist.position.equals(rest) && bolt.equals(new T.Vector3(1, 0, 0)));
  view.update(1 / 60, { shotAge: .5 });
  view.update(1 / 60, { alive: false });
  view.update(1 / 60);
  assert.ok(wrist.position.equals(rest) && bolt.equals(new T.Vector3(1, 0, 0)));
  assert.ok(root.matrix.elements.every(Number.isFinite));
  assert.equal(world.position.lengthSq(), 0);
  const aperture = part('m200-aperture');
  let released = 0;
  aperture.geometry.addEventListener('dispose', () => released++);
  aperture.material.addEventListener('dispose', () => released++);
  view.dispose();
  view.dispose();
  assert.equal(released, 2);
  assert.equal(renderer.releases, 0);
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
  const { view, weaponModel, renderer, motion, root, left, part } = await setup(t);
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
  let disposals = 0, materials = 0;
  left.geometry.addEventListener('dispose', () => disposals++);
  part('carbine').material.addEventListener('dispose', () => materials++);
  view.dispose();
  view.dispose();
  view.render();
  assert.equal(disposals, 1);
  assert.equal(materials, 1);
  assert.equal(renderer.releases, 0);
  weaponModel.dispose();
  weaponModel.dispose();
  assert.equal(renderer.releases, 1);
});

test('pre-cancelled loads and unsupported weapons never start asset requests', async () => {
  await assert.rejects(createWeaponView({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(createWeaponView({ id: 'unknown' }), /unknown/);
});

test('disposing and remounting the local overlay leaves remote rifles live and reuses the GLB', async t => {
  const { view, weaponModel, renderer, part, options, requests } = await setup(t);
  const actors = await createActorView(options);
  t.after(() => actors.dispose());
  view.dispose();
  const p = { id: 3, team: 1, x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, ground: true,
    connected: true, alive: true, reload: 0 };
  const snap = { players: [p], byId: new Map([[p.id, p]]) };
  actors.update(.02, { a: snap, b: snap, t: 1 }, 1, 0);
  const { gun } = actors.actors.get(p.id);
  assert.equal(gun.geometry, weaponModel.mesh.geometry);
  assert.equal(gun.material, weaponModel.mesh.material);
  await assert.rejects(createWeaponView({ ...options, id: 'scar' }), /scar/);
  await assert.rejects(createWeaponView({ ...options,
    fetcher: async () => Response.json({ grips: [] }) }), /握持/);
  const replacement = await createWeaponView(options);
  t.after(() => replacement.dispose());
  actors.dispose();
  replacement.render();
  assert.equal(part('carbine').geometry, weaponModel.mesh.geometry);
  assert.equal(part('carbine').material.map, weaponModel.mesh.material.map);
  assert.equal(requests.filter(file => file === 'hotel-carbine.glb').length, 1);
  assert.equal(renderer.releases, 0);
  replacement.dispose();
  weaponModel.dispose();
  assert.equal(renderer.releases, 1);
});

// Measured in the assembled view models. Exercise the actual skin, private
// shader and weapon mesh, including the bare stock slot on the sidearm.
const compactGuns = [
  { id: 'smg', magazines: ['std', 'ext', 'fast'], muzzle: [0, .036, -.3525], front: -.302,
    peak: .02, travel: .08, trigger: .004 },
  { id: 'shotgun', magazines: ['std', 'ext'], muzzle: [0, .042, -.64], front: -.611,
    peak: .35, travel: .082, trigger: .004 },
  { id: 'pistol', magazines: ['std', 'ext'], muzzle: [0, .0235, -.1384], front: -.1205,
    peak: .027, travel: .042, trigger: .003 },
];
const localWrist = hand => hand.skeleton.bones[0].position.clone().multiply(hand.scale);

// Include the long ocular, forward vertical grip and drum as well as the
// different stock lengths and pump/sidearm actions in the factory builds.
const actionBuilds = {
  ar: { optic: 'prism', underbarrel: 'vgrip' },
  m200: { optic: 'm200long' },
  rpk: { optic: 'rpkscope', magazine: 'rpk75' },
  mk14: { underbarrel: 'mk14vgrip' },
};
for (const id of Object.keys(WEAPON_ATTACHMENT_CHOICES)) {
  test(`${id} swings with both wrists attached and reaches full extension on the melee command`, async t => {
    const { view, root, left, right, renderer, model, motion } = await setup(t, { id, build: actionBuilds[id] });
    const hip = root.matrix.clone(), L = localWrist(left), R = localWrist(right);
    const { contact, duration } = MELEE_TIMING;
    function sample(seconds) {
      view.update(0, { melee: seconds / duration });
      assert.ok(localWrist(left).distanceTo(L) < 1e-6 && localWrist(right).distanceTo(R) < 1e-6);
      assert.equal(motion.lengthSq(), 0);
      return root.position.z;
    }
    sample(.09);
    assert.ok(root.position.x > hip.elements[12] + .05 && root.position.z > hip.elements[14]);
    const before = sample(contact - .01);
    const peak = sample(contact);
    assert.ok(peak < hip.elements[14] - .1 && root.rotation.y > .5 && root.rotation.z < -.6);
    assert.ok(peak < before && peak < sample(contact + .01));
    // The M12's long pump can pull a sleeve back across the camera even
    // when the gun itself is clear. Check both skinned arms and the GLB.
    const point = new T.Vector3();
    for (const time of [.14, contact, .25, .34, .39]) {
      sample(time);
      view.render();
      let clearance = Infinity;
      for (const mesh of [model, left, right]) {
        for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
          mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
          if (point.z > -renderer.eye.near) continue;
          point.project(renderer.eye);
          clearance = Math.min(clearance, (point.x * renderer.eye.aspect) ** 2 + point.y ** 2);
        }
      }
      assert.ok(clearance > .025 ** 2 && clearance < .6 ** 2, 'visible swing with an unobstructed centre at ' + time);
    }
    sample(duration);
    assert.ok(root.matrix.equals(hip));
  });

  test(`${id} eases through a slide, keeps its sight, recoil and reload, and resets on death`, async t => {
    const { view, root, left, motion } = await setup(t, { id, build: actionBuilds[id] });
    const hip = root.position.clone(), level = root.rotation.z;
    const ads = id === 'm200' ? .87 : 1;
    view.update(0, { ads });
    const aimed = root.matrix.clone();
    view.update(.05, { slide: true });
    const entering = root.rotation.z;
    view.update(.15, { slide: true, sprint: true, move: 1 });
    const low = root.rotation.z;
    assert.ok(low < entering && entering < level && low < level - .2 && root.position.y < hip.y - .02);
    view.update(.05, { slide: true, move: 1 });
    assert.equal(root.rotation.z, low, 'no footfalls while sliding');
    view.update(.09);
    assert.ok(low < root.rotation.z && root.rotation.z < level);
    view.update(.12);
    assert.ok(Math.abs(root.rotation.z - level) < .01);
    view.update(.2, { slide: true, ads, move: 1 });
    assert.ok(root.matrix.equals(aimed));
    view.fire();
    view.update(0, { slide: true, ads });
    assert.ok(root.position.z > aimed.elements[14] && motion.w > 0);
    assert.ok(root.children.some(child => child.material?.isShaderMaterial && child.visible));

    view.update(0, { alive: false });
    const reload = { reloading: true, reloadProgress: .47 };
    view.update(0, reload);
    const magazine = motion.clone(), wrist = localWrist(left);
    view.update(.2, { ...reload, slide: true });
    assert.ok(magazine.equals(motion) && wrist.distanceTo(localWrist(left)) < 1e-6);
    view.update(0, { slide: true, melee: MELEE_TIMING.contact / MELEE_TIMING.duration });
    assert.ok(root.position.z < hip.z - .1 && motion.lengthSq() === 0);
    view.update(0, { alive: false });
    assert.equal(view.preparePass(), null);
    view.update(0);
    assert.ok(root.rotation.z === level && root.position.distanceTo(hip) < .002);
  });
}

// Change all five slots together. Each new optic sees both a moving rig
// and the real batched geometry through the private first-person camera.
const tubes = new Set(['prism', 'rpkprism', 'rpkscope', 'acrreflex', 'acrprism',
  'scarprism', 'scarscope', 'mk14prism', 'mk14scope']);
for (const [id, slots] of Object.entries(WEAPON_ATTACHMENT_CHOICES)) {
  const count = Math.max(...Object.values(slots).map(ids => ids.length)) - 1;
  for (let i = 0; i < count; i++) {
    const build = Object.fromEntries(Object.entries(slots).map(([slot, ids]) =>
      [slot, ids.length > 1 ? ids[1 + i % (ids.length - 1)] : '']));
    const { optic, muzzle } = build;
    test(`${id}/${optic}/${muzzle} keeps the sight clear and fires from the selected muzzle`, async t => {
      const { view, renderer, camera, root, model, part, left } = await setup(t, { id, build });
      const { kickScale, flashScale } = standalonePreset(id, build);
      const bolt = id === 'm200';
      const mask = part(bolt ? 'm200-aperture' : 'optic-aperture');
      assert.equal(!!mask, bolt || tubes.has(optic));
      assert.ok(!mask?.visible);
      const wrist = localWrist(left);
      const ray = new T.Raycaster();
      const ads = bolt ? .87 : 1;
      for (camera.aspect of [4 / 3, 19.5 / 9]) {
        view.update(.05, { ads, move: 1 });
        view.render();
        const { eye } = renderer;
        assert.equal(eye.aspect, camera.aspect);
        assert.ok(localWrist(left).distanceTo(wrist) < 1e-6);
        assert.ok(Math.abs(root.position.x) < 1e-6 && Math.abs(root.rotation.y) < 1e-6);
        if (!bolt) assert.equal(eye.zoom, 1);
        if (mask) {
          assert.ok(mask.visible && mask.material.depthWrite && !mask.material.colorWrite);
          const centre = mask.getWorldPosition(new T.Vector3()).project(eye);
          assert.ok(Math.hypot(centre.x, centre.y) < 1e-6);
        }
        // The front post of an iron sight is deliberately on the axis.
        const samples = optic === 'irons' ? [[0, .01]] : [[0, 0], [.02, 0], [-.02, 0], [0, .02], [0, -.02]];
        for (const [x, y] of samples) {
          ray.setFromCamera(new T.Vector2(x / camera.aspect, y), eye);
          const [body] = ray.intersectObject(model, false);
          if (!mask) assert.equal(body, undefined, 'open frame has no baked glass or reticle');
          else {
            const [hole] = ray.intersectObject(mask, false);
            assert.ok(hole && (!body || hole.distance < body.distance), 'depth aperture clears the tube');
          }
        }
      }
      view.update(0);
      const hipZ = root.position.z;
      view.fire();
      view.update(0);
      const flash = root.children.find(child => child.material?.isShaderMaterial);
      model.geometry.computeBoundingBox();
      const ahead = id === 'ar' ? .018 : 0;
      assert.ok(flash.visible && Math.abs(model.geometry.boundingBox.min.z - flash.position.z - ahead) < .001);
      assert.equal(flash.scale.x, flashScale);
      const kick = id === 'rpk' ? 1 : balance[id].stats.kick / balance.ar.stats.kick;
      assert.ok(Math.abs(root.position.z - hipZ - .015 * kick * kickScale) < 1e-6);
      assert.ok(!mask?.visible);
      if (mask) {
        let released = 0;
        mask.geometry.addEventListener('dispose', () => released++);
        mask.material.addEventListener('dispose', () => released++);
        view.dispose();
        view.dispose();
        assert.equal(released, 2);
      }
    });
  }
}

// Measured handles and floorplates in mm. Cover the foregrip-to-magazine
// transition on the straight, rocking and compact reload paths.
for (const [id, underbarrel, magazine, wrist, floor] of [
  ['ar', 'vgrip', 'ext', [-36, -51, -216], -232],
  ['ar', 'angled', 'fast', [-28, -48, -194], -205],
  ['smg', 'vgrip', 'fast', [-36, -66, -183]],
  ['rpk', 'rpkfold', 'rpkfast', [-28, -60, -201], -239],
  ['acr', 'acrvgrip', 'acrfast', [-36, -71, -241], -230],
  ['acr', 'acrangled', 'acrfast', [-28, -64, -224], -230],
  ['vector', 'vecangled', 'vecfast', [-62, -63, -200], -277],
  ['vector', 'veclaser', 'vecfast', [-55, -68, -193], -277],
  ['scar', 'scarvgrip', 'scarfast', [-36, -72, -251], -220],
  ['mk14', 'mk14vgrip', 'mk14fast', [-36, -75, -344], -212],
]) {
  test(`${underbarrel}/${magazine} clears the fore-end and returns to the same socket`, async t => {
    const { view, left, motion, tilt, model, root, renderer } = await setup(t, { id, build: { underbarrel, magazine } });
    const rest = new T.Vector3(...wrist).multiplyScalar(.001);
    assert.ok(localWrist(left).distanceTo(rest) < 1e-6);
    function at(reloadProgress) {
      view.update(.02, { reloading: true, reloadProgress });
      return localWrist(left);
    }
    const reach = at(.1);
    if (underbarrel.endsWith('vgrip')) {
      assert.ok(reach.y < rest.y - .1 && Math.abs(reach.x - rest.x) < 1e-6);
    } else assert.ok(reach.x < rest.x - .02);
    const contact = at(.25);
    const hold = at(.47).sub(motion);
    view.render();
    const angle = tilt ? Math.atan2(tilt.y, tilt.x) : 0;
    const axis = new T.Vector3(1, 0, 0);
    assert.ok(hold.applyAxisAngle(axis, -angle).distanceTo(contact) < 1e-6);
    const { position, movingPart } = model.geometry.attributes;
    const vertex = new T.Vector3();
    for (let i = 0; i < position.count; i++) if (movingPart.getX(i)) {
      vertex.fromBufferAttribute(position, i).applyAxisAngle(axis, angle).add(motion);
      assert.ok(vertex.applyMatrix4(root.matrixWorld).project(renderer.eye).y < -1, 'magazine clears the frame');
    }
    assert.ok(at(.72).distanceTo(contact) < 1e-6);
    const palm = at(.82);
    if (floor) assert.ok(Math.abs(palm.y - (floor - 25) * .001) < 1e-6);
    assert.equal(motion.lengthSq(), 0);
    assert.ok(at(1).distanceTo(rest) < 1e-6);
  });
}

test('VESPER index clears the laser clamp without pushing the palm into the magazine well', async t => {
  const { left } = await setup(t, { id: 'smg', build: { underbarrel: 'laser' } });
  const point = new T.Vector3();
  let near = Infinity, far = -Infinity;
  for (let i = 0; i < left.geometry.attributes.position.count; i++) {
    left.getVertexPosition(i, point).multiply(left.scale);
    if (Math.abs(point.x) > .0135 || point.y < -.011 || point.y > .018) continue;
    near = Math.min(near, point.z);
    far = Math.max(far, point.z);
  }
  assert.ok(near > -.283 && far < -.139 && near < far);
});

for (const { id, magazines, muzzle, front, peak, travel, trigger } of compactGuns) for (const magazine of magazines) {
  test(`${id}/${magazine} keeps its own grips, sights, trigger and reciprocating parts aligned`, async t => {
    const grips = JSON.parse(asset('grips.json')).grips;
    const native = grips.find(g => JSON.parse(g.key)[0] === id).grips;
    const { view, model, camera, renderer, root, left, right, motion, triggerGap, shader, weaponModel, requests } =
      await setup(t, { id, build: { magazine }, grips });
    const rest = new T.Vector3().fromArray((native.support ?? native.pump).pos.vector);
    if (id !== 'pistol') rest.x += .011;
    if (id === 'smg') rest.y -= .003;
    const fire = new T.Vector3().fromArray(native.fire.pos.vector);
    const action = shader.uniforms.compactTravel;
    assert.ok(!requests.includes('grips.json'));
    assert.equal(model.geometry, weaponModel.mesh.geometry);
    assert.notEqual(model.material, weaponModel.mesh.material);
    assert.notEqual(model.material.customProgramCacheKey(), weaponModel.mesh.material.customProgramCacheKey());
    assert.ok(localWrist(left).distanceTo(rest) < 1e-6 && triggerGap() > .01);
    const ray = new T.Raycaster();
    for (camera.aspect of [4 / 3, 16 / 9, 19.5 / 9]) {
      view.update(1 / 60, { ads: 1, move: 1 });
      view.render();
      ray.setFromCamera(new T.Vector2(0, 0), renderer.eye);
      assert.ok(Math.abs(root.worldToLocal(ray.intersectObject(model, false)[0].point).z - front) < .004);
      ray.setFromCamera(new T.Vector2(0, .007), renderer.eye);
      assert.equal(ray.intersectObject(model, false).length, 0, 'clear line just above the front post');
      assert.ok(triggerGap() < .002 && localWrist(left).distanceTo(rest) < 1e-6);
    }
    const flash = root.children.find(child => child.material?.isShaderMaterial);
    const aimed = root.position.z;
    view.fire();
    view.update(peak, { ads: 1 });
    view.render();
    assert.ok(flash.visible && flash.position.distanceTo(new T.Vector3(...muzzle)) < 1e-6);
    assert.ok(root.position.z > aimed && motion.w === trigger && triggerGap() < .002);
    view.update(.7, { ads: 1, shotAge: Infinity });
    assert.equal(action.value, travel);
    const hold = rest.clone();
    if (id === 'shotgun') hold.z += travel;
    assert.ok(localWrist(left).distanceTo(hold) < 1e-6);
    assert.ok(localWrist(right).distanceTo(fire) < 1e-6);
    view.update(0, { ads: 1 });
    assert.equal(action.value, 0);
    assert.ok(!flash.visible && motion.lengthSq() === 0 && localWrist(left).distanceTo(rest) < 1e-6);
    view.update(0, { grenade: 1 });
    assert.ok(localWrist(left).distanceTo(rest) > .15 && localWrist(right).distanceTo(fire) < 1e-6);
    view.update(0);
    assert.ok(localWrist(left).distanceTo(rest) < 1e-6);
  });
}

for (const { id, magazines } of compactGuns) for (const magazine of magazines) {
  if (id === 'shotgun') continue;
  test(`${id}/${magazine} withdraws along the well, clears the frame, then seats the floorplate`, async t => {
    const { view, root, left, right, motion, weaponModel, renderer } = await setup(t, { id, build: { magazine } });
    const support = localWrist(left), grip = localWrist(right);
    let hold;
    for (const reloadProgress of [.25, .3, .4, .47, .61, .7, .72]) {
      view.update(1 / 60, { reloading: true, reloadProgress });
      view.render();
      const relative = localWrist(left).sub(motion);
      hold ??= relative;
      assert.ok(relative.distanceTo(hold) < 1e-6 && localWrist(right).distanceTo(grip) < 1e-6);
      if (reloadProgress === .3) {
        assert.ok(motion.y < 0 && motion.x === 0);
        assert.ok(Math.abs(motion.z / -motion.y - (id === 'pistol' ? .2962 : 0)) < .0001);
      }
      if (reloadProgress === .47) {
        const { position, movingPart } = weaponModel.mesh.geometry.attributes;
        const point = new T.Vector3();
        for (let i = 0; i < position.count; i++) if (movingPart.getX(i)) {
          point.fromBufferAttribute(position, i).add(motion).applyMatrix4(root.matrixWorld).project(renderer.eye);
          assert.ok(point.y < -1, 'hide the whole magazine before the swap');
        }
      }
    }
    view.update(1 / 60, { reloading: true, reloadProgress: .82 });
    const seat = localWrist(left);
    assert.ok(seat.y < hold.y && motion.lengthSq() === 0);
    view.update(1 / 60);
    assert.ok(localWrist(left).distanceTo(support) < 1e-6);
    assert.equal(weaponModel.mesh.position.lengthSq(), 0);
  });
}

test('M12 carries each shell through the gate, stays canted between rounds and releases on a shot or death', async t => {
  const { view, root, left, right, motion, shader } = await setup(t, { id: 'shotgun', build: { magazine: 'ext' } });
  const pump = localWrist(left), grip = localWrist(right), level = root.rotation.z;
  const action = shader.uniforms.compactTravel;
  function load(reloadProgress) {
    view.update(1 / 60, { reloading: true, reloadProgress });
    assert.ok(localWrist(right).distanceTo(grip) < 1e-6);
    assert.equal(action.value, 0);
    return localWrist(left);
  }
  view.fire();
  view.update(.32);
  const pickup = load(.3).sub(motion);
  assert.ok(motion.y < -.08 && root.rotation.z < -1);
  assert.ok(load(.34).sub(motion).distanceTo(pickup) < 1e-6);
  const gate = load(.5);
  assert.ok(Math.abs(motion.z - .0715) < 1e-6 && Math.hypot(motion.x, motion.y) < 1e-6);
  const pushed = load(.74);
  assert.ok(pushed.z < gate.z - .064 && motion.lengthSq() === 0);
  const tilt = root.rotation.z;
  assert.ok(load(1).distanceTo(load(0)) < 1e-6);
  assert.equal(root.rotation.z, tilt);
  assert.ok(load(.5).distanceTo(gate) < 1e-6);
  view.update(.15);
  assert.ok(localWrist(left).distanceTo(pump) < 1e-6 && motion.lengthSq() === 0);
  load(.5);
  view.fire();
  view.update(.35);
  assert.equal(root.rotation.z, level);
  assert.ok(localWrist(left).distanceTo(pump) < 1e-6 && motion.w > 0);
  view.update(0);
  assert.equal(action.value, .082);
  view.update(0, { alive: false });
  view.update(0);
  assert.ok(localWrist(left).distanceTo(pump) < 1e-6 && action.value === 0 && motion.lengthSq() === 0);
});

for (const id of ['ar', 'm200', 'smg', 'shotgun', 'pistol']) {
  test(`drawing ${id} raises the whole rig smoothly with both wrists attached`, async t => {
    const { view, root, left, right } = await setup(t, { id });
    const hip = root.position.clone(), pitch = root.rotation.x;
    const L = localWrist(left), R = localWrist(right);
    let last = -Infinity;
    for (const draw of [1, .8, .6, .4, .2, 0]) {
      view.update(0, { draw });
      assert.ok(root.position.y > last);
      if (draw === 1) assert.ok(root.position.y < hip.y - .2 && root.rotation.x < pitch - .35);
      assert.ok(localWrist(left).distanceTo(L) < 1e-6 && localWrist(right).distanceTo(R) < 1e-6);
      last = root.position.y;
    }
    assert.ok(root.position.distanceTo(hip) < 1e-6 && root.rotation.x === pitch);
  });
}
