import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeStartupPack } from './startup-pack.js';
import { loadStandaloneThree } from './three-runtime.js';
import { createViewmodelPass } from './viewmodel-pass.js';
import { loadWeaponModel } from './weapon-model.js';
import { createWeaponView } from './weapon-view.js';

function host() {
  const vmScene = {}, vmCamera = {};
  return {
    vmScene, vmCamera, vmBlurPass: { enabled: true },
    vmPass: { scene: vmScene, camera: vmCamera, enabled: true },
  };
}

function weapon() {
  const layer = { scene: {}, camera: {} };
  return { ...layer, preparePass: () => layer };
}

test('a switch borrows only the pass inputs and restores the original pair once', () => {
  const gfx = host(), rifle = weapon(), pistol = weapon();
  const { present, restore } = createViewmodelPass(gfx);
  const { vmScene, vmCamera, vmPass, vmBlurPass } = gfx;
  for (const view of [rifle, rifle, pistol]) {
    assert.equal(present(view), true);
    assert.equal(vmPass.scene, view.scene);
    assert.equal(vmPass.camera, view.camera);
    assert.equal(vmBlurPass.enabled, false);
    assert.equal(gfx.vmScene, vmScene);
    assert.equal(gfx.vmCamera, vmCamera);
  }
  restore();
  assert.equal(vmPass.scene, vmScene);
  assert.equal(vmPass.camera, vmCamera);
  assert.equal(vmBlurPass.enabled, true);
  vmPass.scene = pistol.scene;
  restore();
  assert.equal(vmPass.scene, pistol.scene);
});

test('missing rigs, failed preparation and a disabled host pass yield immediately', () => {
  const gfx = host(), rifle = weapon();
  const { present } = createViewmodelPass(gfx);
  for (const unavailable of [null, { preparePass: () => null }, { preparePass() { throw Error('lost'); } }]) {
    assert.equal(present(rifle), true);
    assert.equal(present(unavailable), false);
    assert.equal(gfx.vmPass.scene, gfx.vmScene);
    assert.equal(gfx.vmPass.camera, gfx.vmCamera);
    assert.equal(gfx.vmBlurPass.enabled, true);
  }
  assert.equal(present(rifle), true);
  gfx.vmPass.enabled = false;
  assert.equal(present(rifle), false);
  assert.equal(gfx.vmPass.enabled, false);
  assert.equal(gfx.vmPass.scene, gfx.vmScene);
  assert.equal(gfx.vmBlurPass.enabled, true);
  gfx.vmPass = null;
  assert.equal(present(rifle), false);
});

test('a rebuilt composer releases old references and respects each blur setting', () => {
  const gfx = host(), rifle = weapon();
  const { present, restore } = createViewmodelPass(gfx);
  const before = { ...gfx };
  present(rifle);
  Object.assign(gfx, host(), { vmBlurPass: null });
  assert.equal(present(rifle), true);
  assert.equal(before.vmPass.scene, before.vmScene);
  assert.equal(before.vmPass.camera, before.vmCamera);
  assert.equal(before.vmBlurPass.enabled, true);
  assert.equal(gfx.vmPass.scene, rifle.scene);
  gfx.vmBlurPass = { enabled: false };
  assert.equal(present(rifle), true);
  restore();
  assert.equal(gfx.vmPass.scene, gfx.vmScene);
  assert.equal(gfx.vmPass.camera, gfx.vmCamera);
  assert.equal(gfx.vmBlurPass.enabled, false);
});

test('a scoped M200 keeps its own empty layer until the HUD gives way to the rifle', async t => {
  const { self, createImageBitmap } = globalThis;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => Object.assign(globalThis, { self, createImageBitmap }));
  const THREE = await loadStandaloneThree();
  const fetcher = async url => new Response(readFileSync(url));
  const pack = readFileSync(new URL('../assets/startup-pack.bin', import.meta.url));
  const { arms } = await decodeStartupPack(pack.buffer, null, { armsOnly: true });
  const weaponModel = await loadWeaponModel({ THREE, id: 'm200', fetcher });
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 16 / 9);
  const view = await createWeaponView({ THREE, scene, camera, arms, weaponModel, fetcher });
  t.after(() => { view.dispose(); weaponModel.dispose(); });
  const gfx = host(), { present } = createViewmodelPass(gfx);
  const layer = view.preparePass();
  assert.notEqual(layer.camera, camera);
  assert.notEqual(layer.scene, scene);
  camera.aspect = 4 / 3;
  scene.environment = new THREE.Texture();
  view.update(1 / 60, { ads: 1 });
  assert.equal(present(view), true);
  assert.equal(view.preparePass(), layer);
  assert.equal(gfx.vmPass.scene, layer.scene);
  assert.equal(gfx.vmPass.scene.visible, false);
  assert.equal(gfx.vmPass.scene.environment, scene.environment);
  assert.equal(gfx.vmPass.camera.aspect, camera.aspect);
  assert.equal(gfx.vmBlurPass.enabled, false);
  assert.equal(camera.fov, 70);
  assert.equal(camera.zoom, 1);
  view.update(1 / 60, { ads: 0 });
  assert.equal(present(view), true);
  assert.equal(gfx.vmPass.scene.visible, true);
  view.update(0, { alive: false });
  assert.equal(present(view), false);
  assert.equal(gfx.vmPass.scene, gfx.vmScene);
  view.update(0, { alive: true });
  assert.equal(present(view), true);
  view.dispose();
  assert.equal(present(view), false);
  assert.equal(gfx.vmPass.camera, gfx.vmCamera);
  assert.equal(layer.scene.environment, null);
});
