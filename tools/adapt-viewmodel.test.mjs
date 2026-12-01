import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Group, Object3D, Vector3 } from 'three';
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
  assert.ok(source.includes('e.customProgramCacheKey=()=>"gh-arm-8"'), 'shipped hand shader uses native gh-arm-8');
  assert.ok(!source.includes('gh-arm-9'), 'legacy wrist-bulge shader gh-arm-9 must not be present');
  assert.ok(!source.includes('wristDepth'), 'palm-side wrist inflation displacement must not be present');
  assert.ok(
    source.includes('if(this.id==="pistol"){v+=E*(-.035*this.sprintF'),
    'pistol retains native one-handed upright sprint pose while rifles stay lowered',
  );
});
