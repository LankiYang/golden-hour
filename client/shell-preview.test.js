import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { installGunsmithPreview } from './shell-preview.js';
import { loadStandaloneThree } from './three-runtime.js';
import { loadWeaponModel } from './weapon-model.js';
import { ATTACHMENT_SLOTS, WEAPON_IDS } from './weapon-catalog.js';

const T = await loadStandaloneThree();

class Element extends EventTarget {
  dataset = {};
  style = {};
  children = [];
  classes = new Set();
  classList = {
    contains: key => this.classes.has(key),
    toggle: (key, on) => on ? this.classes.add(key) : this.classes.delete(key),
  };
  constructor(left, top, width, height) {
    super();
    this.rect = { left, top, width, height, bottom: top + height };
  }
  getBoundingClientRect() { return this.rect; }
  setAttribute(name, value) { this[name] = String(value); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  remove() { this.removed = true; }
  setPointerCapture(id) { this.captured = id; }
  hasPointerCapture(id) { return this.captured === id; }
  releasePointerCapture() { this.captured = null; }
  fire(type, values = {}) {
    this.dispatchEvent(Object.assign(new Event(type), values));
  }
}

function bench(t, loadModel) {
  const view = new Element(300, 90, 670, 560), stage = view.parentElement = new Element(300, 90, 670, 560);
  const svg = new Element(300, 90, 670, 560);
  const slots = ATTACHMENT_SLOTS.map((slot, i) => {
    const box = new Element(310 + i * 110, i === 2 || i === 3 ? 490 : 170, 100, 42);
    box.dataset.slot = slot;
    return box;
  });
  slots[0].classes.add('on');
  stage.querySelector = selector => selector === '#gs-lines' ? svg : null;
  stage.querySelectorAll = () => slots;
  const canvas = Object.assign(new Element(), { clientWidth: 1280, clientHeight: 720 });
  const frames = [], renderer = {
    domElement: canvas, info: { reset() {} },
    render(scene, camera) {
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      const mesh = scene.getObjectByProperty('isMesh', true);
      frames.push({ mesh, pose: mesh?.matrixWorld.clone(), camera: camera.clone() });
    },
  };
  const doc = Object.assign(new EventTarget(), {
    body: new Element(), createElement: () => new Element(), createElementNS: () => new Element(),
  });
  const image = { width: 1, height: 1, close() { assert.fail('source belongs to the lobby'); } };
  const pending = new Map();
  let ticket = 0;
  doc.defaultView = Object.assign(new EventTarget(), {
    requestAnimationFrame(callback) { pending.set(++ticket, callback); return ticket; },
    cancelAnimationFrame(key) { pending.delete(key); },
  });
  const runtime = { three: T, gfx: { renderer }, weaponCamo: () => ({ image, orm: image, repeat: 3 }) };
  const preview = installGunsmithPreview(runtime, { doc, loadModel });
  t.after(() => preview.dispose());
  return { preview, frames, view, stage, svg, slots, doc, canvas, pending, runtime };
}

test('the shell shows real loadouts in one shared scene, updates projected slot guides, and drops every lease', async t => {
  const { self, createImageBitmap } = globalThis;
  const images = [], requests = [];
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => {
    const image = { width: 1, height: 1, closed: 0, close() { this.closed++; } };
    images.push(image);
    return image;
  };
  t.after(() => Object.assign(globalThis, { self, createImageBitmap }));
  async function fetcher(url) { requests.push(url); return new Response(await readFile(url)); }
  const { preview, frames, view, svg, slots } = bench(t, options => loadWeaponModel({ ...options, fetcher }));
  assert.equal(preview.draw(0), false);
  const released = [];
  for (const id of WEAPON_IDS) {
    slots[4].hidden = id === 'pistol';
    assert.equal(await preview.render({ id }, {}, view), true, id);
    assert.equal(view.dataset.preview, 'ready');
    assert.equal(preview.draw(1), true);
    const { geometry } = frames.at(-1).mesh;
    geometry.addEventListener('dispose', () => released.push(id));
    assert.equal(svg.children.length, 10);
    assert.equal(svg.children[0].classList.contains('on'), true);
    for (const dot of svg.children.filter((_, i) => i % 2 === 1 && svg.children[i].style.display !== 'none')) {
      assert.ok(+dot.cx > 0 && +dot.cx < view.rect.width && +dot.cy > 0 && +dot.cy < view.rect.height, id);
    }
    assert.equal(svg.children[9].style.display, id === 'pistol' ? 'none' : '');
    if (id !== 'pistol') assert.ok(+svg.children[3].cx > +svg.children[9].cx, id + ' muzzle points right');
    if (id !== 'ar') continue;
    const count = frames.length;
    assert.equal(preview.draw(10), true);
    assert.equal(frames.length, count, 'idle bench did not submit a render');
    slots[0].classes.clear();
    slots[1].classes.add('on');
    await preview.render(id, {}, view);
    preview.draw(11);
    assert.equal(svg.children[2].classList.contains('on'), true);
    slots[1].classes.clear();
    slots[0].classes.add('on');
    assert.equal(frames.at(-1).mesh.geometry, geometry);
    await preview.render(id, { muzzle: 'suppressor', camo: 'dune' }, view);
    preview.draw(12);
    const painted = frames.at(-1).mesh;
    assert.ok(painted.geometry.boundingBox.min.z < geometry.boundingBox.min.z);
    assert.ok(painted.geometry.attributes.camoMask.array.some(Boolean));
    const shader = { ...T.ShaderLib.standard, uniforms: {} };
    painted.material.onBeforeCompile(shader);
    assert.equal(shader.uniforms.paintRepeat.value, 3);
    assert.equal(requests.length, 1);
    assert.ok(images.length && images.every(image => !image.closed));
  }
  preview.clear();
  preview.clear();
  assert.equal(svg.children.length, 0);
  assert.deepEqual(released, WEAPON_IDS);
  assert.ok(images.every(image => image.closed === 1));
  assert.equal(preview.draw(100), false);
});

test('touch, mouse and keyboard inspect the same mesh and restoration redraws without loading it again', async t => {
  const { preview, frames, view, doc, canvas, stage } = bench(t);
  await preview.render('smg', { magazine: 'ext' }, view);
  const pointer = { isPrimary: true, button: 0, pointerId: 2, clientX: 55, clientY: 70, pointerType: 'touch' };
  const draw = () => { preview.draw(1); return frames.at(-1); };
  const initial = draw();
  view.fire('pointerdown', pointer);
  view.fire('pointermove', { ...pointer, clientX: 90, clientY: 100 });
  view.fire('pointerup', pointer);
  assert.ok(!initial.pose.equals(draw().pose));
  for (let tap = 0; tap < 2; tap++) {
    view.fire('pointerdown', pointer);
    view.fire('pointerup', pointer);
  }
  assert.ok(initial.pose.equals(draw().pose));
  view.fire('keydown', { key: 'ArrowUp' });
  assert.ok(!initial.pose.equals(draw().pose));
  view.fire('dblclick');
  assert.ok(initial.pose.equals(draw().pose));
  const before = frames.length;
  canvas.fire('webglcontextlost');
  preview.draw(5, true);
  assert.equal(frames.length, before + 1);
  assert.equal(frames.at(-1).mesh.geometry, initial.mesh.geometry);
  doc.body.classes.add('compact-menu');
  view.rect = { left: 200, top: 50, width: 300, height: 70 };
  stage.rect = { top: 90, bottom: 170 };
  stage.fire('scroll');
  const { mesh, camera } = draw();
  const center = new T.Vector3().project(camera);
  assert.ok(Math.abs((1 - center.y) * canvas.clientHeight / 2 - 105) < .001);
  assert.equal(mesh, initial.mesh);
  view.fire('pointerdown', pointer);
  preview.clear();
  assert.equal(view.captured, null);
  assert.equal(view.dataset.preview, undefined);
  assert.equal(view.children[0].removed, true);
});

test('late decoding, failed requests, retry and closing cannot restore a stale weapon', async t => {
  const jobs = [];
  const { preview, view, frames } = bench(t, options => {
    const job = { ...Promise.withResolvers(), ...options };
    jobs.push(job);
    return job.promise;
  });
  const first = preview.render('ar', {}, view);
  const same = preview.render('ar', {}, view);
  assert.equal(jobs.length, 1);
  const next = preview.render('ar', { optic: 'prism' }, view);
  assert.equal(jobs[0].signal, jobs[1].signal);
  const swap = preview.render('pistol', {}, view);
  assert.equal(jobs[0].signal.aborted, true);
  jobs[2].reject(Error('failed'));
  assert.equal(await swap, false);
  assert.equal(view.dataset.preview, 'error');
  view.children[0].fire('click');
  const retry = preview.render('pistol', {}, view);
  const model = await loadWeaponModel({ THREE: T, id: 'pistol' });
  jobs[3].resolve(model);
  assert.equal(await retry, true);
  const stale = await loadWeaponModel({ THREE: T, id: 'smg' });
  jobs[1].resolve(stale);
  jobs[0].reject(Error('late failure'));
  assert.deepEqual(await Promise.all([first, same, next]), [false, false, false]);
  assert.throws(() => stale.mesh, /已释放/);
  assert.equal(view.dataset.preview, 'ready');
  preview.draw(1);
  assert.equal(frames[0].mesh.geometry, model.mesh.geometry);
  const pending = preview.render('pistol', { magazine: 'ext' }, view);
  preview.dispose();
  const late = await loadWeaponModel({ THREE: T, id: 'pistol', build: { magazine: 'ext' } });
  jobs[4].resolve(late);
  assert.equal(await pending, false);
  assert.ok(jobs[4].signal.aborted);
  for (const released of [model, late]) assert.throws(() => released.mesh, /已释放/);
  assert.equal(await preview.render('pistol', {}, view), false);
  assert.equal(preview.draw(20), false);
});

test('an in-round gunsmith requests only dirty frames during pause and cannot paint over resumed play', async t => {
  const { preview, frames, view, pending, runtime, doc } = bench(t);
  Object.assign(runtime, { game: { state: 'paused' }, menus: { page: 'gunsmith' }, stage: { borrowed: true } });
  let cleared = 0, lost = false;
  runtime.gfx.renderer.getContext = () => ({ isContextLost: () => lost });
  runtime.gfx.renderer.clear = () => { cleared++; };
  function tick() {
    assert.equal(pending.size, 1);
    const [[id, callback]] = pending;
    pending.delete(id);
    callback(0);
  }
  await preview.render('pistol', {}, view);
  view.fire('keydown', { key: 'ArrowLeft' });
  tick();
  assert.equal(frames.length, 1);
  assert.equal(pending.size, 0);
  doc.hidden = true;
  view.fire('dblclick');
  assert.equal(pending.size, 0);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  lost = true;
  tick();
  assert.equal(frames.length, 1);
  lost = false;
  view.fire('dblclick');
  preview.clear();
  assert.equal(cleared, 1);
  assert.equal(pending.size, 0);
  runtime.game.state = 'menu'; // Connected waiting room still holds the canvas.
  await preview.render('pistol', {}, view);
  tick();
  assert.equal(frames.length, 2);
  view.fire('dblclick');
  runtime.game.state = 'loading';
  tick();
  assert.equal(frames.length, 2);
  preview.dispose();
  assert.equal(cleared, 1);
});
