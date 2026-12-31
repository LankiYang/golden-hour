import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineLayer } from './online-layer.js';

function host(t) {
  const calls = [], mounted = new Set(), classes = new Set();
  const scene = new AbortController();
  const doc = Object.assign(new EventTarget(), {
    body: {
      classList: { contains: id => classes.has(id), add: id => classes.add(id), remove: id => classes.delete(id) },
      append(node) { mounted.add(node); calls.push('append'); },
    },
    getElementById: id => Array.from(mounted).find(el => el.id === id),
    createElement() {
      return {
        ownerDocument: doc,
        setAttribute(key, value) { this[key] = value; },
        append(...children) { this.children = children; },
        attachShadow() { return { styles: [], append(link) { this.styles.push(link); } }; },
        remove() { mounted.delete(this); },
        requestPointerLock() { calls.push('lock'); doc.grant(this); },
      };
    },
    grant(el) {
      this.pointerLockElement = el;
      this.dispatchEvent(new Event('pointerlockchange'));
    },
    exitPointerLock() { calls.push('unlock'); this.grant(null); },
  });
  const previous = globalThis.document;
  globalThis.document = doc;
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  const runtime = {
    input: { down: new Set(['Mouse0']) }, devices: { effective: 'keyboard' },
    borrowCanvas() {
      calls.push('borrow');
      if (this.busy) throw Error('画面正在使用中');
      this.busy = true;
      return () => { calls.push('return'); this.busy = false; };
    },
    touch: {
      deactivate() { calls.push('deactivate'); },
      watchMatchOrientation(listener, signal) {
        this.rotate = listener;
        signal.addEventListener('abort', () => { this.rotate = null; });
      },
    },
  };
  const options = { map: { name: '酒店' }, mode: { name: '热点争夺' },
    adapter: { style: 'modes/hardpoint-view' }, signal: scene.signal };
  const create = () => createOnlineLayer({ runtime, onPause: () => calls.push('pause') });
  return { doc, runtime, options, create, calls, scene, mounted, classes };
}

test('quick join captures synchronously while the room still owns its canvas and menu', async t => {
  const { doc, runtime, options, create, calls, scene, mounted } = host(t);
  const layer = create();
  assert.equal(mounted.size, 0);
  layer.capture();
  layer.capture();
  assert.equal(layer.layer.hidden, true);
  assert.equal(doc.pointerLockElement, layer.target);
  assert.deepEqual(calls, ['append', 'lock']);
  assert.ok(runtime.input.down.has('Mouse0'));
  const first = layer.mount(options), repeated = layer.mount(options);
  assert.deepEqual(calls, ['append', 'lock', 'borrow', 'deactivate']);
  assert.equal(runtime.input.down.size, 0);
  assert.equal(layer.target['aria-label'], '热点争夺 · 酒店');
  assert.deepEqual(layer.root.styles.map(link => link.href.split('/client/')[1]),
    ['training.css', 'training-tactics.css', 'training-layout.css', 'optic-mark.css', 'modes/hardpoint-view.css']);
  layer.root.styles.forEach(link => link.onload());
  await Promise.all([first, repeated]);
  assert.equal(layer.layer.hidden, true);
  layer.release();
  assert.equal(doc.pointerLockElement, null);
  layer.capture();
  assert.equal(doc.pointerLockElement, layer.target);
  scene.abort();
  layer.dispose();
  layer.capture();
  assert.equal(mounted.size, 0);
  assert.equal(doc.pointerLockElement, null);
  assert.deepEqual(calls.slice(4), ['unlock', 'lock', 'unlock', 'return']);
});

test('the lobby may become available between quick join and mounting, or stay unavailable', async t => {
  const { runtime, options, create, calls, mounted, doc } = host(t);
  const provider = runtime.borrowCanvas;
  delete runtime.borrowCanvas;
  const first = create();
  first.capture();
  await assert.rejects(first.mount(options), /大厅画面尚未就绪/);
  assert.equal(mounted.size, 0);
  assert.equal(doc.pointerLockElement, null);
  assert.ok(runtime.input.down.has('Mouse0'));
  assert.deepEqual(calls, ['append', 'lock', 'unlock']);
  const second = create();
  second.capture();
  runtime.borrowCanvas = provider;
  const ready = second.mount(options);
  second.root.styles.forEach(link => link.onload());
  await ready;
  first.dispose();
  assert.equal(doc.pointerLockElement, second.target);
  second.dispose();
  second.dispose();
  assert.deepEqual(calls.slice(3), ['append', 'lock', 'borrow', 'deactivate', 'unlock', 'return']);
});

test('a pending click reservation survives a second room attempting to mount before it', async t => {
  const { runtime, options, create, calls, mounted, doc } = host(t);
  const first = create();
  first.capture();
  await assert.rejects(create().mount(options), /使用中/);
  assert.deepEqual([...mounted], [first.layer]);
  assert.equal(doc.pointerLockElement, first.target);
  assert.ok(runtime.input.down.has('Mouse0'));
  assert.deepEqual(calls, ['append', 'lock', 'borrow', 'return']);
  first.dispose();
});

test('waiting rooms never lock, portrait pauses and aborting a load restores the lobby and mode', async t => {
  const { runtime, create, options, calls, classes, scene, mounted } = host(t);
  runtime.devices.effective = 'touch';
  options.adapter = { cooperative: true };
  const layer = create();
  layer.capture();
  assert.deepEqual(calls, []);
  const ready = layer.mount(options);
  assert.ok(classes.has('coop-session'));
  runtime.touch.rotate(true);
  runtime.touch.rotate(false);
  scene.abort();
  await assert.rejects(ready, { name: 'AbortError' });
  assert.equal(runtime.touch.rotate, null);
  assert.equal(classes.size, 0);
  assert.equal(mounted.size, 0);
  assert.deepEqual(calls, ['borrow', 'append', 'deactivate', 'pause', 'return']);
});

test('a refused second owner cannot capture, clear inputs, remove or unlock the first one', async t => {
  const { runtime, doc, create, options, calls, mounted } = host(t);
  const first = create(), second = create();
  first.capture();
  second.capture();
  second.release();
  assert.equal(doc.pointerLockElement, first.target);
  first.release();
  second.capture();
  assert.equal(doc.pointerLockElement, null);
  runtime.busy = true;
  await assert.rejects(second.mount(options), /使用中/);
  assert.ok(runtime.input.down.has('Mouse0'));
  assert.deepEqual(calls, ['append', 'lock', 'unlock', 'borrow']);
  assert.deepEqual([...mounted], [first.layer]);
  first.dispose();
});

test('late lock grants cannot trap the room menu or interfere with visible match controls', async t => {
  const { doc, create, options } = host(t);
  const layer = create();
  const ready = layer.mount(options);
  layer.root.styles.forEach(link => link.onload());
  await ready;
  layer.target.requestPointerLock = () => {};
  layer.capture();
  layer.release();
  doc.grant(layer.target);
  assert.equal(doc.pointerLockElement, null);
  layer.layer.hidden = false;
  doc.grant(layer.target);
  assert.equal(doc.pointerLockElement, layer.target);
  const foreign = {};
  doc.grant(foreign);
  layer.dispose();
  assert.equal(doc.pointerLockElement, foreign);
});

test('stylesheet failure releases only the borrowed resources and leaves existing menu classes intact', async t => {
  const { create, options, calls, classes, mounted } = host(t);
  classes.add('coop-session');
  options.adapter.cooperative = true;
  const layer = create();
  const ready = layer.mount(options);
  layer.root.styles[1].onerror();
  await assert.rejects(ready, /联机界面加载失败/);
  assert.ok(classes.has('coop-session'));
  assert.equal(mounted.size, 0);
  assert.deepEqual(calls, ['borrow', 'append', 'deactivate', 'return']);
});
