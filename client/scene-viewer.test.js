import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import * as three from 'three';
import { createSceneViewer } from './scene-viewer.js';

test('map changes, hidden tabs and WebGL loss discard input until the next fresh press', async t => {
  const canvas = Object.assign(new EventTarget(), { width: 400, clientWidth: 400, height: 300, clientHeight: 300,
    getContext: () => ({ isContextLost: () => false }) });
  const THREE = { ...three, WebGLRenderer: class {
    domElement = canvas;
    info = { reset() {} };
    shadowMap = {};
    getPixelRatio() { return 1; }
    render() {}
    dispose() {}
  } };
  const frames = new Set();
  const step = () => {
    const pending = Array.from(frames);
    frames.clear();
    for (const frame of pending) frame(performance.now());
  };
  const { window: oldWindow, document: oldDocument, requestAnimationFrame, cancelAnimationFrame } = globalThis;
  t.after(() => Object.assign(globalThis, { window: oldWindow, document: oldDocument, requestAnimationFrame, cancelAnimationFrame }));
  Object.assign(globalThis, {
    window: new EventTarget(), document: Object.assign(new EventTarget(), { hidden: false }),
    requestAnimationFrame(frame) { frames.add(frame); return frame; },
    cancelAnimationFrame(frame) { frames.delete(frame); },
  });
  const bytes = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{}] }));
  const map = { id: 'test', version: '1', clientScene: 'gltf', sceneAsset: 'assets/maps/test/1/scene.glb',
    sceneBytes: bytes.length, sceneSHA256: createHash('sha256').update(bytes).digest('hex'),
    environment: { background: 'cccccc', fogColor: 'bbbbbb', fogDensity: 0 } };
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  const viewer = createSceneViewer({ THREE, canvas, dpr: 1 });
  t.after(viewer.dispose);
  const pose = [0, 1, 5, 0, 0, 60];
  const forward = (repeat = false) => window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW', repeat }));
  const strayInput = () => {
    forward();
    canvas.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: 120, deltaMode: 0 }));
  };
  const checkIdle = () => {
    forward(true);
    step();
    assert.equal(viewer.camera.position.z, 5);
    assert.equal(frames.size, 0);
  };
  await viewer.load(map, pose);
  forward();
  const switching = viewer.load(map, pose);
  strayInput();
  await switching;
  checkIdle();
  for (const hidden of [true, false]) {
    document.hidden = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
    if (hidden) strayInput();
  }
  checkIdle();
  forward();
  canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  strayInput();
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  checkIdle();
  forward();
  step();
  assert.ok(viewer.camera.position.z < 5);
  window.dispatchEvent(new Event('blur'));
  forward(true);
  step();
  assert.equal(frames.size, 0);
});
