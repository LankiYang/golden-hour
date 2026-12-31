import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createMatchLayer, overlayStyles } from './match-layer.js';
import { createOnlineMatchView } from './online-match-view.js';
import { createWebGLContext, installWebGLRecovery } from './webgl-context.js';

function host() {
  const gl = { lost: false, isContextLost() { return this.lost; } };
  const canvas = Object.assign(new EventTarget(), { getContext: () => gl });
  createWebGLContext(canvas, 'webgl2');
  const calls = [];
  const runtime = {
    gfx: { renderer: { domElement: canvas, getContext: () => gl, shadowMap: {}, setRenderTarget() {} },
      _build() {}, resize() {}, snapExposure() {}, render() {}, async restoreEnvironment() {} },
    ctx: { hud: { menus: { cb: {} } } },
    input: { down: new Set(['Mouse0']) },
    borrowCanvas() { calls.push('borrow'); return () => calls.push('return'); },
  };
  const doc = {
    getElementById() {},
    createElement() { return { ownerDocument: doc, append() {}, remove() {}, attachShadow: () => ({}) }; },
  };
  const create = () => createMatchLayer(runtime, new AbortController().signal, doc);
  return { runtime, create, canvas, gl, calls };
}

test('a lost or rebuilding lobby cannot lend its canvas until the shared graphics are ready', async t => {
  const { runtime, create, canvas, gl, calls } = host();
  const recovery = installWebGLRecovery(runtime, () => {});
  t.after(() => recovery.dispose());
  gl.lost = true;
  assert.throws(() => create().borrow(), /显卡/); // The browser has not dispatched the event yet.
  canvas.dispatchEvent(new Event('webglcontextlost'));
  gl.lost = false;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.throws(() => create().borrow(), /显卡/);
  assert.deepEqual(calls, []);
  assert.ok(runtime.input.down.has('Mouse0'));
  await new Promise(resolve => setImmediate(resolve));
  const retry = create();
  retry.borrow();
  retry.dispose();
  assert.deepEqual(calls, ['borrow', 'return']);
});

test('a context lost while importing a mode is caught before mounting its HUD or controls', async () => {
  const { runtime, create, gl, canvas } = host();
  const screen = create();
  screen.borrow();
  const scene = new AbortController();
  const opening = createOnlineMatchView({ runtime, target: screen.target, root: screen.root,
    signal: scene.signal, adapter: { async view() {} } });
  gl.lost = true;
  canvas.dispatchEvent(new Event('webglcontextlost'));
  await assert.rejects(opening, /显卡/);
  assert.equal(getEventListeners(scene.signal, 'abort').length, 0);
  screen.dispose();
});

test('stylesheet cancellation, failure and success release all link and abort handlers', async () => {
  for (const outcome of ['abort', 'error', 'success']) {
    const controller = new AbortController(), { signal } = controller;
    const links = [];
    const root = { ownerDocument: { createElement: () => ({}) }, append(link) { links.push(link); } };
    const loading = overlayStyles(root, signal, 'modes/hardpoint-view', '样式加载失败');
    links[0].onload();
    if (outcome === 'abort') {
      controller.abort();
      await assert.rejects(loading, { name: 'AbortError' });
    } else if (outcome === 'error') {
      links[1].onerror();
      await assert.rejects(loading, /样式加载失败/);
    } else {
      for (const link of links.slice(1)) link.onload();
      await loading;
    }
    assert.equal(getEventListeners(signal, 'abort').length, 0);
    assert.ok(links.every(link => !link.onload && !link.onerror));
  }
});
