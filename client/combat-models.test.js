import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { installCombatModels } from './combat-models.js';

test('combat art loads the optional carbine and M200 models', async () => {
  const requested = [];
  const part = { clone: () => ({ clone: part.clone }) };
  const GH = { debug: { vm: { ctx: { buildGun: () => ({ id: 'smg' }) }, guns: {} } } };
  installCombatModels(GH, {
    load: async name => {
      requested.push(name);
      return { scene: { getObjectByName: () => part } };
    },
  });
  assert.deepEqual(await GH.combatModels, { operator: true, carbine: true, m200: true });
  assert.deepEqual(requested, ['hotel-carbine.glb', 'm200.glb']);
});

test('M200 model uses native firing behavior with its own mesh and sight line', async () => {
  const vmRoot = new Group();
  const nativeMesh = new Group();
  vmRoot.add(nativeMesh);
  const vm = {
    guns: {},
    ctx: {
      buildGun(id) {
        return {
          id,
          root: vmRoot,
          build: { camo: 'field', stock: 'std' },
          parts: { mag: new Group() },
          anchors: { muzzle: new Vector3(), sight: new Vector3(), eject: new Vector3() },
          hip: { pos: new Vector3() },
        };
      },
    },
  };
  const GH = { debug: { vm } };
  const m200Scene = new Group();
  m200Scene.name = 'M200 scene';
  const carbineScene = new Group();
  for (const name of ['Frame', 'Magazine', 'Stock', 'Muzzle']) {
    const part = new Group();
    part.name = name;
    carbineScene.add(part);
  }
  const builtWith = [];
  const originalBuild = vm.ctx.buildGun;
  vm.ctx.buildGun = function (id, options) {
    builtWith.push(id);
    return originalBuild.call(this, id, options);
  };
  installCombatModels(GH, {
    load: async name => ({ scene: name === 'm200.glb' ? m200Scene : carbineScene }),
  });
  await GH.combatModels;

  const gun = vm.ctx.buildGun('m200', { detail: 'view' });
  assert.deepEqual(builtWith, ['ar']);
  assert.equal(gun.id, 'm200');
  assert.equal(nativeMesh.visible, false);
  assert.equal(gun.root.children.at(-1).name, 'M200 scene');
  assert.deepEqual(gun.anchors.muzzle.toArray(), [0, 0.04, -0.84]);
  assert.deepEqual(gun.anchors.sight.toArray(), [0, 0.1113, -0.13]);
});
