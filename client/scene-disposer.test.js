import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSceneDisposer, scopeSceneShadows, shaderTextures } from './scene-disposer.js';

test('teardown revisits mutated materials without releasing borrowed shader samplers', () => {
  const log = [];
  function texture(id) {
    return { isTexture: true, dispose: () => log.push(id), source: { data: { close: () => log.push('close ' + id) } } };
  }
  const shared = texture('shared'), original = texture('original');
  const a = { map: original, dispose: () => log.push('a') };
  const b = { map: shared, dispose: () => log.push('b') };
  const mesh = { material: [a, b] };
  const scene = { traverse: visit => { visit(mesh); visit(mesh); } };
  const dispose = createSceneDisposer({ scene, scenes: [scene] });
  a.map = shared;
  a.normalMap = texture('normal');
  a[shaderTextures] = [texture('external')];
  b.uniforms = { atlas: { value: [shared, texture('runtime')] } };
  mesh.material = a;
  dispose();
  dispose();
  const expected = ['original', 'normal', 'shared', 'runtime'];
  assert.deepEqual(log.sort(), [...expected, ...expected.map(id => 'close ' + id), 'a', 'b'].sort());
});

test('an opaque map can never leave a borrowed sampler on the lobby shadow pass', () => {
  const root = new THREE.Group();
  const map = new THREE.Texture(), geometry = new THREE.BoxGeometry();
  const materials = [{ map }, { map }, { map, alphaTest: .5 }, {}, { map }];
  const [a, b, cutout, flat, custom] = materials.map(options => new THREE.Mesh(geometry, new THREE.MeshBasicMaterial(options)));
  const ownedByHost = custom.customDepthMaterial = new THREE.MeshDepthMaterial();
  const released = [];
  ownedByHost.addEventListener('dispose', () => released.push('host'));
  root.add(a, b, cutout, flat, custom);
  const release = createSceneDisposer(root);
  scopeSceneShadows(THREE, root);
  assert.ok(a.customDepthMaterial?.isMeshDepthMaterial);
  assert.equal(a.customDepthMaterial.depthPacking, THREE.RGBADepthPacking);
  assert.equal(b.customDepthMaterial, a.customDepthMaterial);
  assert.equal(cutout.customDepthMaterial, undefined);
  assert.equal(flat.customDepthMaterial, undefined);
  assert.equal(custom.customDepthMaterial, ownedByHost);
  a.customDepthMaterial.map = map;
  a.customDepthMaterial.addEventListener('dispose', () => released.push('depth'));
  map.addEventListener('dispose', () => released.push('map'));
  release();
  assert.deepEqual(released.sort(), ['depth', 'map']);
});
