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
