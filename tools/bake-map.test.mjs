import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { installCanvasEnvironment } from './map-source/canvas-env.mjs';

test('offline GLB export preserves opaque canvas texture pixels', async () => {
  installCanvasEnvironment();
  const image = createCanvas(8, 8), ctx = image.getContext('2d');
  ctx.fillStyle = '#be6327'; ctx.fillRect(0, 0, 8, 8);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(image) })));
  const bytes = Buffer.from(await new GLTFExporter().parseAsync(scene, { binary: true }));
  const jsonLength = bytes.readUInt32LE(12), gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength));
  const view = gltf.bufferViews[gltf.images[0].bufferView];
  const png = bytes.subarray(28 + jsonLength + view.byteOffset, 28 + jsonLength + view.byteOffset + view.byteLength);
  const decoded = await loadImage(png), canvas = createCanvas(8, 8);
  canvas.getContext('2d').drawImage(decoded, 0, 0);
  assert.deepEqual(Array.from(canvas.getContext('2d').getImageData(4, 4, 1, 1).data), [190, 99, 39, 255]);
});
