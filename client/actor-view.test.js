import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWeaponModel } from './weapon-model.js';
import { createActorView } from './actor-view.js';
import { createSceneDisposer } from './scene-disposer.js';
import { sculptFieldKit } from './operator-field-kit.js';
import { decodeSnapshot } from './snapshot-codec.js';
import { loadStandaloneThree } from './three-runtime.js';

const T = await loadStandaloneThree();

// Run the production loaders against the shipped models. Only browser image
// decoding is stubbed. The skin, clips, matrices and compressed gun are real.
async function setup(t, includeRpk = false) {
  const original = { self: globalThis.self, bitmap: globalThis.createImageBitmap };
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => {
    globalThis.self = original.self;
    globalThis.createImageBitmap = original.bitmap;
  });
  const requests = [];
  const fetcher = async url => {
    requests.push(url.pathname.split('/').pop());
    return new Response(await readFile(url));
  };
  const weaponModel = await loadWeaponModel({ THREE: T, id: 'ar', fetcher });
  const rpk = includeRpk && await loadWeaponModel({ THREE: T, id: 'rpk', fetcher });
  const weaponModels = rpk ? new Map([['ar', weaponModel], ['rpk', rpk]]) : undefined;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera();
  const view = await createActorView({ THREE: T, scene, camera, weaponModel, weaponModels, fetcher });
  t.after(() => { view.dispose(); weaponModel.dispose(); if (rpk) rpk.dispose(); });
  assert.deepEqual(requests, ['hotel-carbine.glb', ...(rpk ? ['rpk.glb'] : []), 'hotel-operator.glb']);
  return { view, scene, camera, weaponModel, worldGun: weaponModel.mesh, rpk, fetcher };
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

test('the field helmet, vest and relative team tapes share one compact Meridian skin', async t => {
  const { view } = await setup(t);
  const actor = { ...player(2, 1), weapon: 'ar' };
  view.update(.02, sample(actor), 1, 0);
  const { root, body } = view.actors.get(2);
  const { geometry, skeleton } = body;
  const { skinIndex, skinWeight, color, opponent, finish, position } = geometry.attributes;
  // Stay inside the unmodified operator's vertex and triangle budgets.
  assert.ok(position.count <= 25821 && geometry.index.count <= 19916 * 3);
  assert.equal(new Set(geometry.index.array).size, position.count);
  assert.equal(geometry.groups.length, 0);
  for (const a of Object.values(geometry.attributes)) {
    assert.equal(a.count, position.count);
    assert.ok(a.array.every(Number.isFinite));
  }
  const colors = new Set(), lenses = [], pouches = [];
  for (let i = 0; i < position.count; i++) {
    const bone = skeleton.bones[skinIndex.getX(i)].name;
    if (bone === 'head' && finish.getX(i) < .25) lenses.push(i);
    if (bone === 'chest' && position.getZ(i) > .21) {
      assert.equal(skinWeight.getX(i), 1);
      pouches.push(i);
    }
    if (color.getZ(i) === opponent.getZ(i)) continue;
    assert.ok(color.getZ(i) > color.getX(i) && opponent.getX(i) > opponent.getZ(i));
    colors.add(bone);
  }
  assert.ok(pouches.length > 0, 'magazine pouches must extend beyond the front of the carrier');
  assert.deepEqual(colors, new Set(['UpperArmL', 'ForearmL', 'UpperArmR', 'ForearmR', 'chest']));
  // Measure the actual amber shield in head space, including the raised
  // bridge. Its front faces +Z, opposite to the native bind orientation.
  const shield = sculptFieldKit(T).vertices.filter(v => v.rough < .25);
  assert.ok(lenses.length > 0);
  assert.equal(lenses.length, shield.length);
  const head = skeleton.getBoneByName('head'), v = new T.Vector3();
  for (const pose of [{}, { crouch: true }, { sliding: true, vx: -6 }]) {
    const frame = sample({ ...actor, ...pose, yaw: .72, pitch: -.18 });
    for (let i = 0; i < 14; i++) view.update(.02, frame, 1, 0);
    root.updateMatrixWorld(true);
    const fromBody = head.matrixWorld.clone().invert().multiply(body.matrixWorld);
    for (const [j, i] of lenses.entries()) {
      const { p, r, g, b } = shield[j];
      const expected = new T.Vector3(-p.x, p.y - 1685 + 90, -p.z).multiplyScalar(.001);
      assert.ok(body.getVertexPosition(i, v).applyMatrix4(fromBody).distanceTo(expected) < 1e-5);
      assert.ok(v.fromBufferAttribute(color, i).distanceTo(new T.Vector3(r, g, b)) < 1e-5);
    }
  }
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

test('running keeps the helmet near the head volume without moving planted ankles or twisting the neck', async t => {
  const { view } = await setup(t);
  const { GLTFLoader } = await import('./vendor/gltf-loader.js');
  const bytes = await readFile(new URL('../assets/models/hotel-operator.glb', import.meta.url));
  const source = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  t.after(createSceneDisposer(source));
  const reference = source.scene.getObjectByName('root');
  const mixer = new T.AnimationMixer(reference);
  mixer.clipAction(source.animations.find(c => c.name === 'Run')).play();
  const frame = sample({ ...player(2), vz: -6.25, weapon: 'ar' });
  const target = new T.Vector3(0, 1.8 - .17, 0);
  const heights = [], offsets = [];
  // At 1.25x stride speed, 120 Hz samples each of 18 key intervals four times.
  for (let i = 1; i <= 72; i++) {
    view.update(1 / 120, frame, 1, 0);
    const { root, body, motion } = view.actors.get(2);
    assert.equal(motion, 'Run');
    const bone = name => body.skeleton.getBoneByName(name);
    const centre = bone('head').localToWorld(new T.Vector3(0, .09, 0));
    heights.push(centre.y);
    offsets.push(centre.distanceTo(target));
    if (i % 4) continue;
    mixer.setTime(i / 96);
    for (const name of ['pelvis', 'chest', 'neck', 'head']) {
      assert.ok(bone(name).quaternion.angleTo(reference.getObjectByName(name).quaternion) < .001, name);
    }
    for (const name of ['FootL', 'FootR']) {
      const actual = root.worldToLocal(bone(name).getWorldPosition(new T.Vector3()));
      const expected = reference.getObjectByName(name).getWorldPosition(new T.Vector3());
      assert.ok(actual.distanceTo(expected) < 1e-5, name);
    }
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > .05, 'retain vertical stride motion');
  assert.ok(Math.max(...offsets) < .1, 'the helmet centre must stay within 10 cm throughout a stride');
});

test('snapshot weapon switches reuse the skeleton and put both wrists and flash on the equipped rifle', async t => {
  const { view, rpk, worldGun } = await setup(t, true);
  const rifleman = { ...player(2, 1), weapon: 'ar' };
  const gunner = { ...rifleman, weapon: 'rpk', bot: true };
  view.update(.02, sample(rifleman), 1, 0);
  const rig = view.actors.get(2), { body, gun, mixer, muzzle } = rig;
  const wrist = name => gun.worldToLocal(body.skeleton.getBoneByName(name).getWorldPosition(new T.Vector3()));
  const arL = wrist('HandL'), arR = wrist('HandR');
  const arMuzzle = muzzle.position.clone(), stock = gun.position.clone();
  view.fire(2);
  view.update(.02, sample(rifleman), 1, 0);
  assert.ok(muzzle.visible);
  view.update(.02, { a: frame([rifleman]), b: frame([gunner]), t: .3 }, 1, 0);
  assert.equal(rig, view.actors.get(2));
  assert.equal(rig.weaponId, 'rpk');
  assert.equal(rig.body, body);
  assert.equal(rig.gun, gun);
  assert.equal(rig.mixer, mixer);
  assert.equal(gun.geometry, rpk.mesh.geometry);
  assert.equal(gun.material, rpk.mesh.material);
  assert.ok(!muzzle.visible);
  assert.deepEqual(muzzle.position.toArray(), [0, .041, -.977]);
  assert.ok(gun.position.z > stock.z);
  const right = wrist('HandR'), left = wrist('HandL');
  // References measured on the actual RPK pistol grip and fore-end.
  assert.ok(right.distanceTo(new T.Vector3(.029, -.064, .161)) < .01);
  assert.ok(left.distanceTo(new T.Vector3(-.025, -.027, -.176)) < .01);
  view.fire(2);
  for (let i = 0; i < 80; i++) {
    view.update(.02, sample({ ...gunner, vx: i < 20 ? 6 : 2, yaw: i * .06, pitch: Math.sin(i * .1),
      crouch: i >= 20 && i < 40, sliding: i >= 40 && i < 60, reload: i >= 60 ? 300 : 0 }), 1, 0);
    if (!i) assert.ok(muzzle.visible);
    assert.ok(wrist('HandR').distanceTo(right) < 1e-5);
    assert.ok(wrist('HandL').distanceTo(left) < 1e-5);
  }
  view.update(.02, sample({ ...gunner, weapon: 'smg' }), 1, 0);
  assert.equal(rig.weaponId, 'ar');
  assert.equal(gun.geometry, worldGun.geometry);
  assert.equal(gun.material, worldGun.material);
  assert.ok(wrist('HandR').distanceTo(arR) < 1e-5);
  assert.ok(wrist('HandL').distanceTo(arL) < 1e-5);
  assert.ok(muzzle.position.equals(arMuzzle));
  assert.ok(gun.position.equals(stock));
});

test('actors share each weapon LOD across rounds and release only their own geometry', async t => {
  const { view, camera, rpk, worldGun } = await setup(t, true);
  const gunner = { ...player(2, 1), weapon: 'rpk' };
  const squad = sample(gunner, { ...gunner, id: 3, team: 0 }, { ...player(4), weapon: 'ar' });
  camera.position.z = 20;
  view.update(.02, squad, 1, 0);
  const a = view.actors.get(2), b = view.actors.get(3), c = view.actors.get(4);
  const far = a.gun.geometry, carbineFar = c.gun.geometry;
  assert.equal(a.weaponId, 'rpk');
  assert.equal(b.weaponId, 'rpk');
  assert.equal(c.weaponId, 'ar');
  assert.equal(b.gun.geometry, far);
  assert.notEqual(far, carbineFar);
  assert.equal(a.gun.material, rpk.mesh.material);
  assert.ok(far.index.count < rpk.mesh.geometry.index.count * .5);
  for (const [key, source] of Object.entries(rpk.mesh.geometry.attributes)) {
    if (key === 'movingPart') continue;
    assert.equal(far.attributes[key].count, far.attributes.position.count);
    assert.equal(far.attributes[key].itemSize, source.itemSize);
    assert.equal(far.attributes[key].normalized, source.normalized);
  }
  let freed = 0, borrowed = 0;
  for (const geometry of [far, carbineFar]) geometry.addEventListener('dispose', () => freed++);
  for (const model of [rpk.mesh, worldGun]) {
    model.geometry.addEventListener('dispose', () => borrowed++);
    model.material.addEventListener('dispose', () => borrowed++);
  }
  camera.position.z = 15.5;
  view.update(.02, squad, 1, 0);
  assert.equal(a.gun.geometry, far);
  camera.position.z = 12;
  view.update(.02, squad, 1, 0);
  assert.equal(a.gun.geometry, rpk.mesh.geometry);
  view.reset();
  camera.position.z = 22;
  view.update(.02, squad, 1, 0);
  assert.equal(view.actors.get(2).gun.geometry, far);
  assert.equal(freed, 0);
  view.dispose();
  view.dispose();
  assert.equal(freed, 2);
  assert.equal(borrowed, 0);
});

// Measure the actual skinned glove in gun space. A correct wrist position
// alone can leave the fingers pointing away from a vertical foregrip.
function gloveBounds({ root, gun, body }, name, visit) {
  root.updateMatrixWorld(true);
  const hand = body.skeleton.bones.indexOf(body.skeleton.getBoneByName(name));
  const { skinIndex, skinWeight } = body.geometry.attributes;
  const bounds = new T.Box3(), v = new T.Vector3();
  for (let i = 0; i < skinIndex.count; i++) {
    if (skinIndex.getX(i) !== hand || skinWeight.getX(i) < .5) continue;
    bounds.expandByPoint(gun.worldToLocal(body.localToWorld(body.getVertexPosition(i, v))));
    visit?.(v);
  }
  return bounds;
}

// Palm contacts and muzzle centres measured on the delivered GLBs, in metres.
const rifles = [
  { id: 'acr', magazines: ['acr30', 'acr45'], support: [0, .005, -.24], muzzle: [0, .050, -.742] },
  { id: 'vector', magazines: ['vec25', 'vec40'], support: [0, -.065, -.246], muzzle: [0, .014, -.412] },
  { id: 'scar', magazines: ['scar20', 'scar30'], support: [0, .010, -.26], muzzle: [0, .052, -.752] },
  { id: 'mk14', magazines: ['mk1420', 'mk1430'], support: [0, .013, -.25], muzzle: [0, .054, -.798] },
];

for (const [variant, label] of ['factory', 'extended'].entries()) {
  test('late ' + label + ' models re-equip live actors and share one world build per weapon ID', async t => {
    const { view, camera, weaponModel, fetcher } = await setup(t);
    const squad = rifles.map(({ id }, i) => ({ ...player(i + 3, 1), weapon: id, bot: true }));
    const current = { ...player(2), weapon: 'ar' };
    const tick = () => view.update(.02, sample(current, ...squad), 1, 0);
    tick();
    const rig = view.actors.get(2), { gun, body, mixer, muzzle } = rig;
    assert.ok([...view.actors.values()].every(actor => actor.weaponId === 'ar'));
    assert.equal(view.addWeaponModel(weaponModel), false);
    let freed = 0, borrowed = 0;
    const lods = new Set();
    for (const [i, spec] of rifles.entries()) {
      const { id, magazines } = spec;
      const load = magazine => loadWeaponModel({ THREE: T, id, build: { magazine }, fetcher });
      const model = await load(magazines[variant]);
      t.after(() => model.dispose());
      assert.equal(view.addWeaponModel(model), true);
      const duplicate = await load(magazines[1 - variant]);
      assert.equal(view.addWeaponModel(duplicate), false);
      duplicate.dispose();
      const { geometry, material } = model.mesh;
      for (const resource of [geometry, material]) resource.addEventListener('dispose', () => borrowed++);
      const bot = view.actors.get(i + 3);
      assert.equal(bot.weaponId, 'ar');
      current.weapon = id;
      camera.position.z = 2;
      tick();
      assert.equal(view.actors.get(2), rig);
      assert.equal(view.actors.get(i + 3), bot);
      assert.equal(rig.body, body);
      assert.equal(rig.mixer, mixer);
      assert.equal(rig.gun, gun);
      assert.equal(rig.weaponId, id);
      assert.equal(bot.weaponId, id);
      assert.equal(gun.geometry, geometry);
      assert.equal(gun.material, material);
      assert.equal(bot.gun.geometry, geometry);
      assert.equal(muzzle.visible, false);
      assert.deepEqual(muzzle.position.toArray(), spec.muzzle);
      assert.equal(muzzle.parent, gun);
      geometry.computeBoundingBox();
      assert.ok(Math.abs(geometry.boundingBox.min.z - muzzle.position.z) < .002);
      assert.ok(gloveBounds(rig, 'HandR').containsPoint(new T.Vector3(0, -.055, .11)));
      const support = gloveBounds(rig, 'HandL');
      assert.ok(support.containsPoint(new T.Vector3(...spec.support)));
      if (id === 'vector') assert.ok(support.max.z < -.16 && support.max.y < 0 && support.min.y < -.095);
      view.fire(2);
      camera.position.z = 21;
      Object.assign(current, { pitch: .4, vx: 6, yaw: i + .5 });
      tick();
      assert.ok(muzzle.visible && !bot.muzzle.visible);
      assert.ok(gloveBounds(rig, 'HandL').min.distanceTo(support.min) < 1e-5);
      const far = gun.geometry;
      assert.equal(bot.gun.geometry, far);
      assert.ok(far.index.count > 0 && far.index.count < geometry.index.count / 3);
      assert.equal(far.attributes.rifleFinish.count, far.attributes.position.count);
      assert.equal(far.attributes.rifleFinish.normalized, true);
      far.addEventListener('dispose', () => freed++);
      lods.add(far);
    }
    assert.equal(lods.size, rifles.length);
    view.reset();
    tick();
    assert.ok([...view.actors.values()].every(actor => lods.has(actor.gun.geometry)));
    assert.equal(freed, 0);
    view.dispose();
    view.dispose();
    assert.equal(view.addWeaponModel(weaponModel), false);
    assert.equal(freed, rifles.length);
    assert.equal(borrowed, 0);
  });
}

// The stock bot rotation does not issue an M200. Exercise the live wire slot
// without changing the host loadouts or assuming a particular attachment.
function wirePlayers(...slots) {
  const bytes = new Uint8Array(24 + 68 * slots.length);
  bytes.set([0x48, 0x47, 1, 4]);
  bytes[12] = 2;
  bytes[13] = slots.length;
  for (const [i, slot] of slots.entries()) {
    const offset = 24 + i * 64;
    bytes[offset] = i + 2;
    bytes[offset + 40] = 100;
    bytes[offset + 57] = 1 | 4 | 8 | 64;
    bytes[offset + 58] = slot;
  }
  return decodeSnapshot(bytes).players;
}

test('slot 4 equips the registered M200 build and retains the long silhouette and bolt in its LOD', async t => {
  const { view, fetcher, camera, rpk, worldGun } = await setup(t, true);
  const players = wirePlayers(4, 4, 5);
  const tick = () => view.update(.02, sample(...players), 1, 0);
  tick();
  const a = view.actors.get(2), b = view.actors.get(3), { gun, muzzle } = a;
  assert.equal(gun.geometry, worldGun.geometry);
  const load = (optic, magazine) => loadWeaponModel({ THREE: T, id: 'm200', build: { optic, magazine }, fetcher });
  const model = await load('m200long', 'm200ext');
  t.after(() => model.dispose());
  assert.equal(view.addWeaponModel(model), true);
  const duplicate = await load('m200prism', 'm200fast');
  assert.equal(view.addWeaponModel(duplicate), false);
  duplicate.dispose();
  tick();
  assert.equal(view.actors.get(2), a);
  assert.equal(view.actors.get(4).gun.material, rpk.mesh.material);
  assert.equal(gun.geometry, model.mesh.geometry);
  assert.equal(gun.geometry, b.gun.geometry);
  assert.notEqual(gun.material, b.gun.material);
  assert.equal(gun.material.normalMap, model.mesh.material.normalMap);
  assert.deepEqual(muzzle.position.toArray(), [0, .04, -.84]);
  const support = gloveBounds(a, 'HandL');
  assert.ok(support.containsPoint(new T.Vector3(0, .01, -.19)));
  assert.ok(support.min.z > -.28 && support.max.z < -.13, 'support glove between bipod and magazine');
  assert.ok(gloveBounds(a, 'HandR').containsPoint(new T.Vector3(0, -.055, .105)));
  camera.position.z = 22;
  tick();
  const far = gun.geometry;
  assert.ok(far.index.count < model.mesh.geometry.index.count / 3);
  assert.equal(far, b.gun.geometry);
  assert.equal(far.attributes.movingPart.itemSize, 3);
  assert.ok(far.attributes.movingPart.array.some((v, i) => i % 3 === 2 && v === 1));
  far.computeBoundingBox();
  assert.ok(Math.abs(far.boundingBox.min.z - muzzle.position.z) < .004 && far.boundingBox.max.z > .39);

  let privateMaterials = 0, lod = 0, borrowed = 0;
  for (const m of [gun.material, b.gun.material]) m.addEventListener('dispose', () => privateMaterials++);
  for (const m of [model.mesh.geometry, model.mesh.material]) m.addEventListener('dispose', () => borrowed++);
  far.addEventListener('dispose', () => lod++);
  view.reset();
  assert.deepEqual([privateMaterials, lod, borrowed], [2, 0, 0]);
  view.dispose();
  view.dispose();
  assert.deepEqual([privateMaterials, lod, borrowed], [2, 1, 0]);
});

test('M200 firing hand follows the individual bolt and resets on switch, death or reload', async t => {
  const { view, fetcher, camera, worldGun } = await setup(t);
  const model = await loadWeaponModel({ THREE: T, id: 'm200', fetcher });
  t.after(() => model.dispose());
  view.addWeaponModel(model);
  const players = wirePlayers(4, 4);
  const tick = (dt = .02) => view.update(dt, sample(...players), 1, 0);
  tick();
  const a = view.actors.get(2), b = view.actors.get(3), { gun, body, muzzle } = a;
  const wrist = name => gun.worldToLocal(body.skeleton.getBoneByName(name).getWorldPosition(new T.Vector3()));
  const right = wrist('HandR'), left = wrist('HandL');
  const material = gun.material;
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
  material.onBeforeCompile(shader);
  const motion = shader.uniforms.m200Bolt.value;
  view.fire(2);
  tick();
  assert.ok(muzzle.visible && !b.muzzle.visible);
  camera.position.z = 22;
  Object.assign(players[0], { vx: 6, yaw: 1.2, pitch: .45 });
  tick(.25);
  const raised = wrist('HandR');
  assert.ok(raised.y - right.y > .08 && motion.y > .7 && motion.z < .001);
  tick(.25);
  assert.ok(!muzzle.visible && !b.muzzle.visible);
  assert.equal(motion.z, .075);
  assert.ok(Math.abs(wrist('HandR').z - raised.z - motion.z) < 1e-5);
  assert.ok(gloveBounds(a, 'HandR').containsPoint(new T.Vector3(.076, .045, .213)));
  assert.ok(wrist('HandL').distanceTo(left) < 1e-5);
  assert.deepEqual(b.bolt.motion.toArray(), [1, 0, 0]);
  tick(.75);
  assert.deepEqual(motion.toArray(), [1, 0, 0]);
  assert.ok(wrist('HandR').distanceTo(right) < 1e-5);

  camera.position.z = 2;
  for (const interrupt of [{ weapon: 'ar' }, { alive: false }, { reload: 1000 }]) {
    view.fire(2);
    tick(.5);
    assert.equal(motion.z, .075);
    players[0] = { ...players[0], ...interrupt };
    tick();
    if (interrupt.weapon) assert.equal(gun.material, worldGun.material);
    players[0] = wirePlayers(4)[0];
    tick();
    assert.equal(gun.material, material);
    assert.equal(gun.geometry, model.mesh.geometry);
    assert.ok(!muzzle.visible && wrist('HandR').distanceTo(right) < 1e-5);
    assert.deepEqual(motion.toArray(), [1, 0, 0]);
  }
});

const compacts = [
  { id: 'smg', slot: 1, muzzle: [0, .036, -.3525], grip: [0, -.042, .003], support: [0, .012, -.232],
    reload: 1700, feed: [0, -.10, -.125] },
  { id: 'shotgun', slot: 2, muzzle: [0, .042, -.64], grip: [0, -.030, .020], support: [0, .0145, -.384],
    reload: 2400, feed: [0, .0145, -.2375] },
  { id: 'pistol', slot: 3, muzzle: [0, .0235, -.1384], grip: [0, -.05, .012], support: [-.014, -.062, -.006],
    reload: 1300, feed: [0, -.105, .015] },
];

async function registerCompact(t, { view, fetcher }, id, magazine = 'std') {
  const model = await loadWeaponModel({ THREE: T, id, build: { magazine }, fetcher });
  t.after(() => model.dispose());
  assert.equal(view.addWeaponModel(model), true);
  return model.mesh;
}

function wristInGun({ gun, body }, name) {
  return gun.worldToLocal(body.skeleton.getBoneByName(name).getWorldPosition(new T.Vector3()));
}

for (const magazine of ['std', 'ext', 'fast']) {
  test('compact ' + magazine + ' wire builds align both gloves and flash and share animated LODs', async t => {
    const env = await setup(t);
    const { view, camera } = env;
    const specs = magazine === 'fast' ? compacts.slice(0, 1) : compacts;
    const squad = wirePlayers(...specs.flatMap(({ slot }) => [slot, slot]));
    const tick = () => view.update(.02, sample(...squad), 1, 0);
    tick();
    let borrowed = 0, released = 0, reduced = 0;
    for (const [i, spec] of specs.entries()) {
      const { id } = spec;
      const a = view.actors.get(2 + i * 2), b = view.actors.get(3 + i * 2);
      assert.equal(a.weaponId, 'ar');
      const { geometry, material } = await registerCompact(t, env, id, magazine);
      camera.position.z = 2;
      tick();
      assert.equal(a.weaponId, id);
      assert.equal(b.weaponId, id);
      assert.equal(a.gun.geometry, geometry);
      assert.equal(b.gun.geometry, geometry);
      assert.notEqual(a.gun.material, material);
      assert.notEqual(a.gun.material, b.gun.material);
      assert.deepEqual(a.muzzle.position.toArray(), spec.muzzle);
      geometry.computeBoundingBox();
      assert.ok(Math.abs(geometry.boundingBox.min.z - spec.muzzle[2]) < .002);
      const trigger = new T.Box3(), v = new T.Vector3();
      const { position, movingPart } = geometry.attributes;
      for (let j = 0; j < position.count; j++) if (movingPart.getY(j))
        trigger.expandByPoint(v.fromBufferAttribute(position, j));
      let gap = Infinity;
      const right = gloveBounds(a, 'HandR', p => { gap = Math.min(gap, trigger.distanceToPoint(p)); });
      assert.ok(gap < .001, id + ' fingertip must touch the actual trigger');
      assert.ok(right.containsPoint(new T.Vector3(...spec.grip)));
      const left = gloveBounds(a, 'HandL');
      assert.ok(left.containsPoint(new T.Vector3(...spec.support)));
      if (id === 'pistol') assert.ok(left.max.y < 0 && right.max.y < .0085, 'gloves below the slide');
      view.fire(squad[i * 2].id);
      camera.position.z = 22;
      tick();
      assert.ok(a.muzzle.visible && !b.muzzle.visible);
      const far = a.gun.geometry;
      assert.equal(b.gun.geometry, far);
      assert.ok(far.index.count > 0 && far.index.count < geometry.index.count * .5);
      assert.equal(far.attributes.compactFinish.normalized, true);
      assert.equal(far.attributes.compactFinish.count, far.attributes.position.count);
      assert.equal(far.attributes.movingPart.itemSize, 3);
      for (let channel = 0; channel < 3; channel++)
        assert.ok(far.attributes.movingPart.array.some((value, j) => j % 3 === channel && value === 1));
      far.computeBoundingBox();
      assert.ok(Math.abs(far.boundingBox.min.z - spec.muzzle[2]) < .0041);
      for (const item of [geometry, material]) item.addEventListener('dispose', () => borrowed++);
      for (const rig of [a, b]) rig.gun.material.addEventListener('dispose', () => released++);
      far.addEventListener('dispose', () => reduced++);
    }
    view.reset();
    assert.deepEqual([released, reduced, borrowed], [squad.length, 0, 0]);
    view.dispose();
    view.dispose();
    assert.deepEqual([released, reduced, borrowed], [squad.length, specs.length, 0]);
  });
}

test('the pump follows the left wrist while the slide and charging handle cycle independently', async t => {
  const env = await setup(t);
  const { view, camera } = env;
  for (const { id } of compacts) await registerCompact(t, env, id);
  const squad = wirePlayers(1, 2, 3, 2);
  const tick = dt => view.update(dt, sample(...squad), 1, 0);
  tick(.02);
  const rigs = [...view.actors.values()];
  const initial = rigs.map(r => [wristInGun(r, 'HandR'), wristInGun(r, 'HandL')]);
  const parts = rigs.map(rig => {
    const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '' };
    rig.gun.material.onBeforeCompile(shader);
    return shader.uniforms;
  });
  for (const id of [2, 3, 4]) view.fire(id);
  tick(.022);
  assert.deepEqual(parts.map(s => s.compactTravel.value), [.08, 0, .042, 0]);
  assert.deepEqual(parts.map(s => s.motion.value.w), [.004, .004, .003, 0]);
  for (let i = 0; i < 65; i++) {
    camera.position.z = i < 40 ? 22 : 2;
    Object.assign(squad[1], { vx: 6, pitch: .4, yaw: i * .05, sliding: i > 38 });
    tick(.01);
    const travel = parts[1].compactTravel.value;
    if (i === 32) assert.equal(travel, .082);
    for (const [j, rig] of rigs.entries()) {
      const [right, left] = initial[j];
      const expected = left.clone();
      if (j === 1) expected.z += travel;
      assert.ok(wristInGun(rig, 'HandL').distanceTo(expected) < .0005);
      assert.ok(wristInGun(rig, 'HandR').distanceTo(right) < .00001);
    }
    assert.equal(parts[3].compactTravel.value, 0);
  }
  assert.ok(parts.every(s => !s.compactTravel.value && !s.motion.value.lengthSq()));
});

test('compact reloads reach the magazine or shell and reset on death and weapon switches', async t => {
  const env = await setup(t);
  const { view } = env;
  const [p] = wirePlayers(1);
  const tick = (dt = .02) => view.update(dt, sample(p), 1, 0);
  let released = 0;
  for (const spec of compacts) {
    await registerCompact(t, env, spec.id);
    p.weapon = spec.id;
    tick();
    const rig = view.actors.get(2), { compact, gun } = rig;
    compact.material.addEventListener('dispose', () => released++);
    const right = wristInGun(rig, 'HandR'), left = wristInGun(rig, 'HandL');
    const fire = () => { view.fire(2); tick(spec.id === 'shotgun' ? .35 : .022); };
    fire();
    assert.ok(compact.action.value > 0);
    p.reload = .55 * spec.reload;
    tick();
    assert.ok(!rig.muzzle.visible && !compact.action.value && !compact.motion.w);
    const feed = new T.Vector3(...spec.feed).add(compact.motion);
    assert.ok(gloveBounds(rig, 'HandL').containsPoint(feed), spec.id);
    assert.ok(wristInGun(rig, 'HandR').distanceTo(right) < .00001);
    p.alive = false;
    tick();
    assert.equal(compact.motion.lengthSq(), 0);
    assert.ok(wristInGun(rig, 'HandL').distanceTo(left) < .00001);
    Object.assign(p, { alive: true, reload: 0 });
    tick();
    fire();
    p.weapon = 'ar';
    tick();
    assert.equal(gun.material, env.worldGun.material);
    assert.equal(compact.action.value, 0);
    p.weapon = spec.id;
    tick();
    assert.equal(gun.material, compact.material);
    assert.ok(!rig.muzzle.visible && wristInGun(rig, 'HandL').distanceTo(left) < .00001);
  }
  view.reset();
  assert.equal(released, 3);
});

test('a missed death clears the old life once even if the same snapshot pair is rendered again', async t => {
  const env = await setup(t);
  const { view } = env;
  await registerCompact(t, env, 'smg');
  const bolt = await loadWeaponModel({ THREE: T, id: 'm200', fetcher: env.fetcher });
  t.after(() => bolt.dispose());
  view.addWeaponModel(bolt);
  const runners = ['smg', 'm200', 'ar'].map((weapon, i) =>
    ({ ...player(i + 2), weapon, vx: 6, deaths: 0, reload: i === 2 ? 1000 : 0 }));
  view.update(.02, sample(...runners), 1, 0);
  const [smg, sniper, rifle] = view.actors.values();
  const skin = smg.body.skeleton, material = smg.gun.material;
  view.fire(3);
  view.update(.45, sample(...runners), 1, 0);
  view.fire(2);
  view.update(.016, sample(...runners), 1, 0);
  assert.ok(smg.muzzle.visible && smg.compact.action.value > 0 && sniper.bolt.motion.z > 0 && rifle.dip > .5);

  const spawned = runners.map(p => ({ ...p, x: 30, deaths: 1, vx: 0, reload: 0 }));
  const pair = { a: frame(runners), b: frame(spawned), t: .4 };
  view.update(.016, pair, 1, 0);
  assert.equal(view.actors.get(2).body.skeleton, skin);
  assert.equal(smg.gun.material, material);
  assert.equal(smg.root.position.x, 30);
  assert.equal(smg.muzzle.visible, false);
  assert.equal(smg.compact.action.value, 0);
  assert.deepEqual(sniper.bolt.motion.toArray(), [1, 0, 0]);
  assert.equal(rifle.dip, 0);
  assert.equal(rifle.motion, 'Idle');
  assert.equal(rifle.gait.rotation.y, 0);
  view.fire(2);
  view.update(.016, pair, 1, 0);
  assert.ok(smg.muzzle.visible && smg.compact.action.value > 0);
});

test('actor download fails explicitly and respects cancelled sessions', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(createActorView({ THREE: T, signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(createActorView({ THREE: T, fetcher: async () => new Response(null, { status: 404 }) }), /404/);
});

test('aborting an actor decode closes its images without touching the shared rifle', async t => {
  const { view, scene, camera, weaponModel, worldGun } = await setup(t);
  const controller = new AbortController();
  const images = [];
  globalThis.createImageBitmap = async () => {
    const image = { width: 1, height: 1, closed: 0, close() { this.closed++; } };
    images.push(image);
    controller.abort();
    return image;
  };
  let released = 0;
  worldGun.material.addEventListener('dispose', () => released++);
  await assert.rejects(createActorView({ THREE: T, scene, camera, weaponModel, signal: controller.signal,
    fetcher: async url => new Response(await readFile(url)) }), { name: 'AbortError' });
  assert.ok(images.length && images.every(image => image.closed === 1));
  view.update(.02, sample(player(2)), 1, 0);
  assert.equal(view.actors.get(2).gun.material, worldGun.material);
  assert.equal(released, 0);
});

test('only the fallen body clipping the camera is retired, with no blink before respawn', async t => {
  const { view, camera } = await setup(t);
  const close = { ...player(2), x: .10 };
  const other = { ...player(3), z: -2 };
  camera.position.set(0, 1.62, 0);
  view.update(.016, sample(close, other), 1, 0);
  const near = view.actors.get(2).root, far = view.actors.get(3).root;
  assert.ok(near.visible && far.visible);
  const down = sample({ ...close, alive: false }, { ...other, alive: false });
  view.update(.016, down, 1, 0);
  assert.equal(near.visible, false);
  assert.equal(far.visible, true);
  camera.position.x = 4;
  view.update(.15, down, 1, 0);
  assert.equal(near.visible, false);
  assert.equal(far.visible, true);
  view.update(.016, sample({ ...close, deaths: 1 }, other), 1, 0);
  assert.equal(near.visible, true);
});
