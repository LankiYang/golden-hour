import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { trimStaticBatch } from './maps/gltf-scene.js';

test('static batch trimming respects transformed meshes and restores indices between cameras', () => {
  const g = new T.BufferGeometry();
  const positions = [], indices = [];
  for (const x of [-30, -15, 0, 15, 30]) {
    const i = positions.length / 3;
    positions.push(x, 0, 0, x + 1, 0, 0, x, 1, 0);
    for (let n = 0; n < 128; n++) indices.push(i, i+1, i+2);
  }
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  const mesh = new T.Mesh(g, new T.MeshBasicMaterial());
  mesh.position.set(15, 0, -5);
  mesh.updateMatrixWorld();
  trimStaticBatch(mesh, T);
  const cam = new T.PerspectiveCamera(70, 1, 0.1, 100);
  for (const [x, first, count] of [[0, 1, 1], [30, 3, 1], [90, 5, 0]]) {
    cam.position.x = x;
    cam.updateMatrixWorld();
    mesh.onBeforeRender(null, null, cam);
    assert.deepEqual(g.drawRange, { start: first * 384, count: count * 384 });
    mesh.onAfterRender();
    assert.deepEqual(g.drawRange, { start: 0, count: Infinity });
  }
});

test('restoring a WebGL context preserves shared map batches, skeletons and shader texture sources', async () => {
  const { releaseLostContext, shaderTextures } = await import('./scene-disposer.js');
  const g = new T.BoxGeometry();
  const coords = Array.from(g.index.array);
  g.setIndex(Array(128).fill(coords).flat());
  g.clearGroups();
  let closes = 0;
  const map = new T.Texture({ close() { closes++; } });
  const custom = new T.Texture({ close() { closes++; } });
  const m = new T.MeshStandardMaterial({ map });
  m[shaderTextures] = [map, custom];
  const scene = new T.Scene(), mesh = new T.Mesh(g, m);
  scene.add(mesh, new T.Mesh(g, m));
  mesh.skeleton = new T.Skeleton([]);
  mesh.skeleton.computeBoneTexture();
  const bone = mesh.skeleton.boneTexture;
  const environment = new T.WebGLRenderTarget(32, 32);
  scene.environment = environment.texture;
  trimStaticBatch(mesh, T, true);
  const draw = mesh.onBeforeRender;
  assert.notEqual(draw, T.Object3D.prototype.onBeforeRender);
  const camera = new T.PerspectiveCamera();
  mesh.onBeforeRender(null, null, camera);
  mesh.onAfterRender();
  const counts = new Map();
  for (const obj of [g, m, bone, map, custom, environment]) {
    counts.set(obj, 0);
    obj.addEventListener('dispose', () => counts.set(obj, counts.get(obj) + 1));
  }
  for (let i = 1; i <= 2; i++) {
    releaseLostContext(scene);
    assert.deepEqual([...counts.values()], [i, i, i, i, i, i]);
    assert.equal(mesh.onBeforeRender, draw);
    assert.equal(mesh.skeleton.boneTexture, bone);
    assert.equal(closes, 0);
    mesh.onBeforeRender(null, null, camera);
    mesh.onAfterRender();
  }
  g.dispose();
  assert.equal(mesh.onBeforeRender, T.Object3D.prototype.onBeforeRender);
});
