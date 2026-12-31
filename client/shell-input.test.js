import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { createShellInput } from './shell-input.js';
import { createMatchLayer } from './match-layer.js';
import { hostedInput } from './match-view.js';
import { createControls } from './training-controls.js';

const emit = (target, type, props) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));

function page(t, { mobile = false, denied = false } = {}) {
  const doc = new EventTarget(), win = new EventTarget(), frames = new Map(), saved = new Map();
  const pad = { id: 'standard', mapping: 'standard', index: 0, connected: true,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  const calls = { polls: 0, locks: 0, back: 0, resumes: 0, directions: 0 };
  const classes = new Set();
  function node() {
    const selectors = new Map();
    return Object.assign(new EventTarget(), {
      ownerDocument: doc, dataset: {}, children: [], firstElementChild: { style: {} },
      append(...items) { this.children.push(...items); },
      remove() { doc.body.children = doc.body.children.filter(item => item !== this); },
      setAttribute(k, v) { this[k] = v; }, getBoundingClientRect: () => ({}),
      querySelector(selector) {
        if (selector === '#hud' || selector === '.ammo kbd') return null;
        if (!selectors.has(selector)) selectors.set(selector, node());
        return selectors.get(selector);
      },
      querySelectorAll: () => [], attachShadow: node, focus() {},
      requestPointerLock() { calls.locks++; doc.pointerLockElement = this; emit(doc, 'pointerlockchange'); },
    });
  }
  Object.assign(doc, {
    defaultView: win, body: node(), documentElement: node(), hasFocus: () => true, createElement: node,
    getElementById(id) { return doc.body.children.find(el => el.id === id); },
    exitPointerLock() { doc.pointerLockElement = null; emit(doc, 'pointerlockchange'); },
  });
  doc.body.classList = {
    toggle(name, active) { if (active) classes.add(name); else classes.delete(name); },
    remove(...names) { for (const name of names) classes.delete(name); },
  };
  let frame = 0;
  Object.assign(win, {
    document: doc, innerWidth: 844, innerHeight: 390, isSecureContext: true,
    screen: {}, DeviceMotionEvent: class {}, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: mobile }),
    navigator: { getGamepads() { calls.polls++; return [pad]; } },
    requestAnimationFrame(fn) { frames.set(++frame, fn); return frame; },
    cancelAnimationFrame(id) { frames.delete(id); },
    localStorage: { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v) },
  });
  if (denied) Object.defineProperty(win, 'localStorage', { get() { throw Error('storage denied'); } });
  const menus = {
    page: 'main', root: { classList: { contains() { return !menus.page; } } },
    pages: { main: node(), pause: node() }, _key() { calls.directions++; },
    back() { calls.back++; }, cb: { onResume() { calls.resumes++; } },
  };
  const runtime = { independent: true, game: { state: 'menu' }, ctx: { hud: { menus } },
    borrowCanvas: () => () => {} };
  const shell = createShellInput(runtime, { doc });
  t.after(shell.dispose);
  function tick() {
    for (const [id, fn] of [...frames]) { frames.delete(id); fn(frame * 16); }
  }
  function match() {
    const life = new AbortController();
    const screen = createMatchLayer(runtime, life.signal, doc);
    screen.borrow();
    screen.attach();
    screen.bindInput(portrait => { if (portrait) pause(); });
    const controls = createControls(screen.target, pause, life.signal, null,
      { root: screen.root, getSettings: () => hostedInput(runtime) });
    function pause() {
      controls.disable();
      runtime.game.state = 'paused';
      menus.page = 'pause';
    }
    function play() {
      runtime.game.state = 'loading'; // the host does not advance a second game
      menus.page = null;
      controls.enable(runtime.touch.enabled);
    }
    function close() {
      life.abort();
      screen.dispose();
      runtime.game.state = 'menu';
      menus.page = 'main';
    }
    t.after(close);
    return { play, pause, close, controls, target: screen.target };
  }
  return { ...shell, win, doc, calls, menus, frames, pad, classes, saved, tick, match, runtime };
}

test('imports and lobby gestures do not activate the legacy runtime or take the mouse', async t => {
  const { doc, win, devices, calls, classes, frames, dispose } = page(t);
  globalThis.window = win;
  globalThis.document = doc;
  try {
    await import('./input-devices.js?inert');
    await import('./touch-controls.js?inert');
    assert.equal(globalThis.GHInput, undefined);
    assert.equal(globalThis.GHTouch, undefined);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
  assert.equal(doc.body.dataset.inputMode, 'keyboard');
  assert.equal(doc.getElementById('touch-controls'), undefined);
  emit(win, 'pointerdown', { pointerType: 'pen' });
  assert.ok(classes.has('touch-device'));
  emit(win, 'keydown', { code: 'KeyW' });
  assert.equal(devices.effective, 'keyboard');
  devices.save({ mode: 'touch' });
  emit(win, 'pointerdown', { pointerType: 'mouse' });
  assert.equal(devices.effective, 'touch');
  assert.equal(calls.locks, 0);
  assert.equal(getEventListeners(win, 'mousemove').length, 0);
  dispose();
  assert.equal(doc.body.children.length, 0);
  assert.equal(classes.size, 0);
  assert.equal(frames.size, 0);
  assert.equal(getEventListeners(win, 'pointerdown').length, 0);
});

test('a hosted round owns keyboard and mouse lock, rereads bindings and releases on return', t => {
  const { devices, win, doc, calls, match, input } = page(t);
  devices.keyBindings.assign('fire', 0, 'KeyJ');
  const game = match();
  assert.equal(calls.locks, 0);
  game.play();
  assert.equal(calls.locks, 1);
  assert.equal(doc.pointerLockElement, game.target);
  emit(win, 'keydown', { code: 'KeyJ' });
  assert.ok(game.controls.read().fire);
  assert.equal(input.keys.size, 0);
  game.pause();
  assert.equal(doc.pointerLockElement, null);
  devices.keyBindings.assign('fire', 0, 'KeyO');
  emit(win, 'keydown', { code: 'KeyO' });
  game.play();
  emit(win, 'keydown', { code: 'KeyJ' });
  assert.equal(game.controls.read().fire, false);
  emit(win, 'keydown', { code: 'KeyO' });
  emit(win, 'keyup', { code: 'KeyO' });
  assert.equal(game.controls.read().fire, true);
  assert.equal(game.controls.read().fire, false);
  game.close();
  assert.equal(doc.pointerLockElement, null);
  assert.equal(getEventListeners(win, 'mousemove').length, 0);
  assert.equal(calls.locks, 2);
});

test('reopening the shell reads v1 bindings, aim, gyro and layout without rewriting any preferences', t => {
  const { runtime, doc, devices, touch, saved, dispose, frames } = page(t);
  devices.save({ mode: 'touch', aim: { touch: { mode: 'hold', auto: true } } });
  devices.keyBindings.assign('fire', 0, 'KeyJ');
  touch.setLayout({ ...touch.layout, sensitivity: 1.75, fireLook: false });
  touch.gyro.save({ mode: 'always', sensitivity: 1.5 });
  const before = new Map(saved);
  dispose();
  const next = createShellInput(runtime, { doc });
  t.after(next.dispose);
  const settings = hostedInput(runtime);
  assert.equal(settings.initialDevice, 'touch');
  assert.equal(settings.bindings.get('KeyJ'), 'fire');
  assert.deepEqual(settings.preferences.aim.touch, { mode: 'hold', auto: true });
  assert.equal(settings.layout.sensitivity, 1.75);
  assert.equal(settings.layout.fireLook, false);
  assert.deepEqual(settings.gyro, { enabled: false, mode: 'always', sensitivity: 1.5 });
  assert.deepEqual(saved, before);
  assert.equal(frames.size, 1);
});

test('gamepad polls transfer to the match, held Start cannot resume or fire behind a menu', t => {
  const { pad, tick, calls, match, devices, menus, input } = page(t);
  tick();
  pad.buttons[1].pressed = true;
  tick();
  assert.equal(devices.effective, 'gamepad');
  assert.equal(calls.back, 1);
  pad.buttons[1].pressed = false;
  const game = match();
  game.play();
  const before = calls.polls;
  tick();
  assert.equal(calls.polls, before);
  game.controls.read();
  assert.equal(calls.polls, before + 1);
  pad.axes[0] = 1;
  pad.buttons[9].pressed = true;
  game.controls.read();
  assert.equal(menus.page, 'pause');
  tick();
  assert.equal(calls.resumes, 0);
  assert.equal(calls.directions, 0);
  pad.axes[0] = 0;
  pad.buttons[9].pressed = false;
  tick();
  pad.axes[0] = 1;
  tick();
  assert.equal(calls.directions, 1);
  pad.axes[0] = 0;
  pad.buttons[9].pressed = pad.buttons[7].pressed = true;
  tick();
  tick();
  assert.equal(calls.resumes, 1);
  assert.equal(input.touchKeys.size, 0);
  pad.buttons[9].pressed = false;
  game.play();
  assert.equal(game.controls.read().fire, false);
  pad.buttons[7].pressed = false;
  game.controls.read();
  pad.buttons[7].pressed = true;
  assert.equal(game.controls.read().fire, true);
  assert.equal(calls.locks, 0);
});

test('touch layout and gyro transfer without storage, portrait pauses and quit restores the lobby', async t => {
  const { touch, calls, match, win, menus, devices } = page(t, { mobile: true, denied: true });
  assert.equal(devices.effective, 'touch');
  assert.equal(touch.setLayout({ ...touch.layout, sensitivity: 2, fireLook: false }), false);
  await touch.gyro.enable();
  assert.equal(getEventListeners(win, 'devicemotion').length, 1);
  const game = match();
  assert.equal(getEventListeners(win, 'devicemotion').length, 0);
  game.play();
  assert.equal(game.controls.layout.sensitivity, 2);
  assert.equal(game.controls.layout.fireLook, false);
  assert.equal(game.controls.gyro.preferences.enabled, true);
  assert.equal(getEventListeners(win, 'devicemotion').length, 1);
  win.innerHeight = 900;
  emit(win, 'resize');
  assert.equal(touch.rotate.hidden, false);
  assert.equal(touch.rotateQuitButton.hidden, false);
  assert.equal(menus.page, 'pause');
  assert.equal(getEventListeners(win, 'devicemotion').length, 0);
  win.innerHeight = 390;
  emit(win, 'resize');
  assert.equal(menus.page, 'pause');
  game.close();
  assert.equal(touch.rotateQuitButton.hidden, true);
  assert.equal(calls.locks, 0);
});
