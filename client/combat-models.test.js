import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { installCombatModels } from './combat-models.js';

function rpkAsset() {
  const scene = new Group(), factory = new Group(); factory.name = 'RPK_74'; scene.add(factory);
  for (const name of ['Receiver', 'Barrel', 'Handguard', 'GasSystem', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Bipod']) {
    const component = new Group(); component.name = name; factory.add(component);
  }
  const attachments = new Group(); attachments.name = 'RPK attachments'; scene.add(attachments);
  return { scene, scenes: [scene, attachments] };
}

test('combat art loads the optional carbine, M200 and RPK models', async () => {
  const requested = [];
  const part = { clone: () => ({ clone: part.clone }) };
  const GH = { debug: { vm: { ctx: { buildGun: () => ({ id: 'smg' }) }, guns: {} } } };
  installCombatModels(GH, {
    load: async name => {
      requested.push(name);
      return name === 'rpk.glb' ? rpkAsset() : { scene: { getObjectByName: () => part } };
    },
  });
  assert.deepEqual(await GH.combatModels, { operator: true, carbine: true, m200: true, rpk: true });
  assert.deepEqual(requested, ['hotel-carbine.glb', 'm200.glb', 'rpk.glb']);
});

test('RPK uses its own model parts while retaining the native arms, magazines and animation shell', async () => {
  const root = new Group(), nativeArm = new Group(); nativeArm.name = 'armR'; root.add(nativeArm);
  const vm = {
    id: 'ar', guns: {},
    ctx: { buildGun(id, options) {
      const gunRoot = root.clone();
      return { id, root: gunRoot, build: options?.build ?? { camo: 'factory' }, parts: { mag: new Group() }, anchors: { muzzle: new Vector3(), sight: new Vector3(), gripR: new Group(), gripL: new Group() }, hip: { pos: new Vector3() } };
    } },
  };
  const scene = new Group(), factory = new Group(); factory.name = 'RPK_74'; scene.add(factory);
  for (const name of ['Receiver', 'Barrel', 'Handguard', 'GasSystem', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Bipod']) {
    const part = new Group(); part.name = name;
    const marker = new Group(); marker.name = 'factory-' + name; part.add(marker); factory.add(part);
  }
  const attachments = new Group(); attachments.name = 'RPK attachments'; scene.add(attachments);
  for (const name of ['rpk75', 'rpkquiet', 'rpkscope', 'rpkfold', 'rpkfoldstock']) {
    const part = new Group(); part.name = name;
    const marker = new Group(); marker.name = 'variant-' + name; part.add(marker); attachments.add(part);
  }
  const GH = { debug: { vm, rpkArt: { build: () => ({ optic: 'rpkscope', muzzle: 'rpkquiet', underbarrel: 'rpkfold', magazine: 'rpk75', stock: 'rpkfoldstock' }) } } };
  const carbine = new Group();
  for (const name of ['Frame', 'Magazine', 'Stock', 'Muzzle']) { const part = new Group(); part.name = name; carbine.add(part); }
  installCombatModels(GH, { load: async name => name === 'rpk.glb' ? { scene, scenes: [scene, attachments] } : ({ scene: name === 'm200.glb' ? new Group() : carbine }) });
  await GH.combatModels;
  const gun = vm.ctx.buildGun('rpk');
  assert.equal(gun.id, 'rpk');
  assert.equal(gun.root.name, 'RPK');
  assert.equal(gun.root.getObjectByName('armR') !== null, true);
  assert.ok(gun.parts.mag.getObjectByName('variant-rpk75'));
  assert.ok(gun.root.getObjectByName('variant-rpkquiet'));
  assert.ok(gun.root.getObjectByName('variant-rpkscope'));
  assert.deepEqual(gun.anchors.muzzle.toArray(), [0, .066, -1.073]);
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
    load: async name => name === 'rpk.glb' ? rpkAsset() : ({ scene: name === 'm200.glb' ? m200Scene : carbineScene }),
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

test('a saved M200 primary is rebuilt with both arms after optional art loads', async () => {
  const clip = new Group();
  const saved = { id: 'm200', root: new Group(), build: { camo: 'factory' } };
  clip.add(saved.root);
  const requested = [];
  const vm = {
    id: 'm200', gun: saved, guns: { saved }, clip,
    ctx: {
      buildGun(id) {
        requested.push(id);
        const root = new Group();
        for (const name of ['armR', 'armL']) { const arm = new Group(); arm.name = name; root.add(arm); }
        return { id, root, build: {}, parts: { mag: new Group() }, anchors: { muzzle: new Vector3(), sight: new Vector3() }, hip: { pos: new Vector3() }, arms: { right: true, left: true } };
      },
    },
    build(ids, builds) { for (const id of ids) { const gun = this.ctx.buildGun(id, { build: builds[id] }); this.guns[id] = gun; clip.add(gun.root); } },
    show(id) { this.gun = this.guns[id]; },
  };
  const carbine = new Group();
  for (const name of ['Frame', 'Magazine', 'Stock', 'Muzzle']) { const part = new Group(); part.name = name; carbine.add(part); }
  const GH = { debug: { vm } };
  installCombatModels(GH, { load: async name => name === 'rpk.glb' ? rpkAsset() : ({ scene: name === 'm200.glb' ? new Group() : carbine }) });
  await GH.combatModels;
  assert.deepEqual(requested, ['ar']);
  assert.notEqual(vm.gun, saved);
  assert.deepEqual(vm.gun.arms, { right: true, left: true });
  assert.ok(vm.gun.root.getObjectByName('armR'));
  assert.ok(vm.gun.root.getObjectByName('armL'));
  assert.equal(saved.root.parent, null);
});
