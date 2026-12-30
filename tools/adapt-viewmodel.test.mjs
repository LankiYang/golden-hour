import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Group, Object3D, Vector3 } from 'three';
import { configureRifleGrip } from '../client/first-person-grip.js';
import { hydrateGrips } from '../client/startup-geometry.js';
import { adaptViewmodel } from './adapt-viewmodel.mjs';

// Exercise the actual shipped weapon builder with real Three transforms.
// No renderer or artificial copy of the dormant-root optimization is used.
const source = readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
const start = source.indexOf('var Qw=class') + 'var Qw='.length;
assert.ok(start > 6, 'native viewmodel class missing');
const end = source.indexOf('var ', start);
const Viewmodel = vm.runInNewContext('(' + source.slice(start, end).trim().replace(/;$/, '') + ')', {
  Ke: Group, Zi: () => ({}), e5: id => id,
});

test('dormant weapons skip transforms and active muzzle transforms recover after a swap', () => {
  let visits = 0;
  const gun = () => {
    const root = new Group(), muzzle = new Object3D();
    root.position.set(.1, -.2, -.3); muzzle.position.set(0, 0, -1);root.add(muzzle);
    const update = muzzle.updateMatrix;
    muzzle.updateMatrix = function() { visits++; update.call(this); };
    return { root, muzzle };
  };
  const view = { guns: {}, clip: new Group(), ctx: { buildGun: gun }, _precompile() {} };
  Viewmodel.prototype.build.call(view, ['ar', 'smg']);
  view.clip.position.set(1, 2, 3);view.clip.updateMatrixWorld(true);
  assert.equal(visits, 0, 'unequipped weapon hierarchies should not be traversed');
  const ar = view.guns.ar, smg = view.guns.smg;
  ar.root.visible = true;view.clip.updateMatrixWorld(true);
  assert.equal(visits, 1);
  assert.deepEqual(new Vector3().setFromMatrixPosition(ar.muzzle.matrixWorld).toArray().map(n => +n.toFixed(8)), [1.1, 1.8, 1.7]);
  ar.root.visible = false;smg.root.visible = true;view.clip.position.x = 5;
  view.clip.updateMatrixWorld(true);
  assert.equal(visits, 2, 'only the newly equipped hierarchy updates');
  assert.deepEqual(new Vector3().setFromMatrixPosition(smg.muzzle.matrixWorld).toArray().map(n => +n.toFixed(8)), [5.1, 1.8, 1.7]);
  // Explicit anchor queries retain the original updateWorldMatrix behavior,
  // including access to a dormant weapon during authoring/preparation.
  ar.muzzle.getWorldPosition(new Vector3());
  assert.equal(visits, 3);
  assert.deepEqual(new Vector3().setFromMatrixPosition(ar.muzzle.matrixWorld).toArray().map(n => +n.toFixed(8)), [5.1, 1.8, 1.7]);
  const count = Object.keys(view.guns).length;
  Viewmodel.prototype.build.call(view, ['ar']);
  assert.equal(Object.keys(view.guns).length, count);
});

test('first-person hand shader omits wrist palm inflation and preserves native pistol sprint pose', () => {
  assert.equal(adaptViewmodel(source), source, 'adaptViewmodel is idempotent on shipped dist/game.js');
  assert.ok(source.includes('e.customProgramCacheKey=()=>"gh-arm-10"'));
  assert.ok(source.includes('ghThenar=e.userData.thenar??{value:[0,0]}'), 'uncalibrated hands use the original surface');
  const pad = source.indexOf('ghPad( ghPos, objectNormal');
  assert.ok(pad > source.indexOf('objectNormal + aNrm2') && pad < source.indexOf('int ja = int( aBend.x'));
  assert.ok(!source.includes('gh-arm-9'), 'legacy wrist-bulge shader gh-arm-9 must not be present');
  assert.ok(!source.includes('wristDepth'), 'palm-side wrist inflation displacement must not be present');
  assert.ok(
    source.includes('if(this.id==="pistol"){v+=E*(-.035*this.sprintF'),
    'pistol retains native one-handed upright sprint pose while rifles stay lowered',
  );
});

test('rifle grip stages upgrade the previous bundle and reject missing or duplicate builders', () => {
  const previous = source.replaceAll(',configureGrip}', '}').replace('o.configureGrip?.(d),', '');
  assert.notEqual(previous, source);
  assert.equal(adaptViewmodel(previous), source);
  assert.throws(() => adaptViewmodel(previous.replace('YJ(d),bO(d)', 'bO(d)')), /rifle grip stage/);
  assert.throws(() => adaptViewmodel(source.replace('ghPad( ghPos', 'missing( ghPos')), /rifle grip stage/);
  assert.throws(() => adaptViewmodel(previous + previous), /rifle grip stage/);
});

test('native rifle clips capture the configured grip once and return to it after release', () => {
  const entry = source.indexOf('As0().catch(');
  assert.ok(entry > 0);
  // Keep the real rig, grip loader and animation compiler. Skip only the
  // off-screen gun and grenade art, which requires browser canvas textures.
  const sandbox = {
    console, performance, AbortController, URL, URLSearchParams,
    navigator: { userAgent: '' }, location: { search: '' },
    localStorage: { getItem: () => null }, addEventListener() {},
  };
  sandbox.self = sandbox.window = sandbox;
  const buildGun = vm.runInNewContext(source.slice(0, entry) + `
    Z2 = () => new Ke;
    P4 = () => ({});
    GJ = QJ = o1 = () => ({ hard: new qs(1, 1, 1) });
    return Ky;
  })()`, sandbox);
  const { grips } = JSON.parse(readFileSync(new URL('../assets/grips.json', import.meta.url)));
  sandbox.GHBoot = {
    hydrateGrips: (id, gun, vector, quat) => hydrateGrips(id, gun, grips, vector, quat),
  };
  const build = { optic: 'irons' };
  let calls = 0;
  function configureGrip(gun) {
    calls++;
    assert.ok(gun.hip.pos && gun.arms.L && gun.arms.R);
    assert.equal(gun.clips, undefined);
    configureRifleGrip(gun, 'rpk');
  }
  const rifle = buildGun('ar', { build, configureGrip });
  const { arms, clips } = rifle;
  rifle.resetPose();
  const pad = arms.L.material.userData.thenar;
  assert.equal(arms.R.material.userData.thenar, undefined);
  const held = [...pad.value];
  assert.ok(held.every(w => w > 0));
  arms.clip.L.pos.x += .0125;
  assert.ok(pad.value.every((w, i) => Math.abs(w - held[i] / 2) < 1e-6));
  arms.clip.L.pos.copy(arms.rest.L.pos);
  assert.ok(arms.L.wrist.swing < .65, 'left wrist bends less than 38 degrees');
  assert.ok(arms.rest.L.pos.y < 0, 'the palm comes up under the handguard');
  assert.ok(arms.rest.R.pos.z > .20, 'right hand stays behind the receiver');
  for (const side of ['L', 'R']) {
    assert.ok(arms.rest[side].pos.equals(rifle.anchors['grip' + side].position));
  }
  const fingers = arms.rest.L.pose.slice();
  for (const key of ['reload', 'reloadEmpty', 'inspect', 'draw', 'throw']) {
    const clip = clips[key];
    clip.apply(clip.duration / 2);
    assert.ok(arms.clip.L.pos.distanceTo(arms.rest.L.pos) > .01, key + ' releases the grip');
    assert.deepEqual([...pad.value], [0, 0], key + ' relaxes the thumb pad');
    clip.apply(clip.duration);
    assert.deepEqual([...pad.value], held, key + ' restores contact');
    for (const side of ['L', 'R']) {
      const hand = arms.clip[side], home = arms.rest[side];
      assert.ok(hand.pos.distanceTo(home.pos) < 1e-6, key + ' returns both wrists');
      assert.ok(hand.quat.angleTo(home.quat) < 1e-5, key + ' restores wrist orientation');
    }
    assert.deepEqual(arms.clip.L.pose, fingers, key + ' restores the fingers');
  }
  const stock = buildGun('ar', { build });
  assert.equal(stock.arms.L.material.userData.thenar, undefined);
  assert.equal(stock.arms.L.mesh.geometry, arms.L.mesh.geometry, 'rifles share the original mesh');
  assert.ok(stock.arms.rest.L.pos.distanceTo(arms.rest.L.pos) > .04);
  assert.notEqual(stock.arms.cfg, arms.cfg);
  assert.equal(buildGun('ar', { detail: 'world', build, configureGrip }).arms, undefined);
  assert.equal(calls, 1);
});
