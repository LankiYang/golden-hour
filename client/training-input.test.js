import test from 'node:test';
import assert from 'node:assert/strict';
import { createControls } from './training-controls.js';
import { touchLookDelta } from './touch-layout.js';
import { TrainingKeyBindings, trainingBindings, trainingPreferences } from './training-input.js';

function emit(target, type, data = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), data);
  target.dispatchEvent(event);
  return event;
}

function harness(prefs = {}, extra = {}, host) {
  const saved = { 'gh-input-devices-v1': prefs, ...extra }, reads = [], writes = [];
  const doc = new EventTarget(), win = new EventTarget(), frames = new Map();
  const node = key => Object.assign(new EventTarget(), {
    ownerDocument: doc, dataset: { key }, captured: new Set(), focus() {},
    setPointerCapture(id) { this.captured.add(id); }, hasPointerCapture(id) { return this.captured.has(id); },
    releasePointerCapture(id) { this.captured.delete(id); }, setAttribute(name, value) { this[name] = value; },
  });
  const canvas = node(), move = node(), touch = node(), tip = node(), pause = node();
  move.firstElementChild = { style: {} };
  move.getBoundingClientRect = () => ({ left: -56, top: -56, width: 112, height: 112 });
  const actions = { fire: node('fire'), ads: node('ads'), melee: node('melee'), sprint: node('sprint') };
  if (host?.classic) Object.assign(actions, { k9: node('k9'), dive: node('dive') });
  touch.querySelectorAll = () => Object.values(actions);
  let id = 0, pauses = 0, resumes = 0;
  const pad = { index: 0, id: 'pad', mapping: 'standard', connected: true,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  Object.assign(win, {
    navigator: { getGamepads: () => [pad] }, document: doc, screen: {}, DeviceMotionEvent: class {},
    isSecureContext: true, setTimeout, clearTimeout,
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    localStorage: {
      getItem(key) { reads.push(key); return JSON.stringify(saved[key]); },
      setItem(key) { writes.push(key); },
    },
  });
  doc.defaultView = win;
  doc.hasFocus = () => true;
  doc.querySelector = selector => ({ touch, move, tip, pause })[selector.slice(1)];
  doc.exitPointerLock = () => { doc.pointerLockElement = null; emit(doc, 'pointerlockchange'); };
  canvas.requestPointerLock = () => { doc.pointerLockElement = canvas; emit(doc, 'pointerlockchange'); };
  const controller = new AbortController();
  const controls = createControls(canvas, () => { pauses++; controls.disable(); }, controller.signal,
    () => { resumes++; controls.enable(false); }, host && { ...host, root: { querySelector: doc.querySelector } });
  function frame() {
    for (const [id, cb] of [...frames]) { frames.delete(id); cb(); }
  }
  const finger = (target, pointerId, type = 'pointerdown', x = 0, y = 0) =>
    emit(target, type, { pointerId, pointerType: 'touch', clientX: x, clientY: y });
  return { controls, actions, win, canvas, touch, move, pad, reads, writes, controller, frame, frames, finger, saved, pause,
    get pauses() { return pauses; }, get resumes() { return resumes; } };
}

test('classic dive and K9 are one-shot edges on keyboard, touch and pad, never carried across deployment', () => {
  const { controls, win, finger, actions, pad } = harness({}, {}, { classic: true });
  controls.enable(false);
  const read = (live = true) => {
    const { dive, k9 } = controls.read(false, 1, .016, live);
    return [dive, k9];
  };
  emit(win, 'keydown', { code: 'KeyX' });
  emit(win, 'keydown', { code: 'Digit3' });
  assert.deepEqual(read(false), [false, false]);
  assert.deepEqual(read(), [false, false]);
  emit(win, 'keyup', { code: 'KeyX' });
  emit(win, 'keyup', { code: 'Digit3' });
  emit(win, 'keydown', { code: 'KeyZ' });
  emit(win, 'keydown', { code: 'KeyB' });
  assert.deepEqual(read(), [true, true]);
  assert.deepEqual(read(), [false, false]);
  finger(actions.dive, 1);
  finger(win, 1, 'pointerup');
  finger(actions.k9, 2);
  finger(win, 2, 'pointercancel');
  assert.deepEqual(read(), [true, false]);
  pad.buttons[13].pressed = pad.buttons[14].pressed = true;
  assert.deepEqual(read(), [true, true]);
  assert.deepEqual(read(), [false, false]);
  controls.disable();
  const normal = harness();
  normal.controls.enable(false);
  assert.equal(normal.controls.bindings.has('KeyB'), false);
  assert.equal(normal.controls.read().dive, undefined);
});

test('unavailable storage uses standalone defaults, saved keys take priority and old global handlers never run', () => {
  const denied = { getItem() { throw Error('blocked'); } };
  const keys = trainingBindings(denied);
  assert.equal(keys.get('KeyQ'), 'swap');
  assert.equal(keys.get('KeyG'), 'grenade');
  assert.equal(trainingPreferences(denied).aim.touch.mode, 'toggle');
  const h = harness({ aim: { keyboard: { mode: 'toggle', auto: true } } }, {
    'gh-key-bindings-v1': { version: 1, bindings: { fire: ['KeyQ'], ads: ['Mouse3'], score: ['KeyI'] } },
  });
  const c = h.controls;
  c.enable(false);
  emit(h.win, 'keydown', { code: 'KeyQ' });
  emit(h.win, 'keyup', { code: 'KeyQ' });
  const shot = c.read();
  assert.ok(shot.fire && shot.ads && !shot.equip && !shot.grenade);
  assert.equal(c.read().ads, false);
  emit(h.canvas, 'mousedown', { button: 3 });
  emit(h.win, 'mouseup', { button: 3 });
  assert.equal(c.read().ads, true);
  assert.equal(c.read(false, 1, .01, false).ads, false);
  assert.equal(c.read().ads, false);
  assert.equal(emit(h.win, 'keydown', { code: 'KeyI' }).defaultPrevented, true);
  assert.equal(c.read().scoreboard, true);
  emit(h.win, 'keyup', { code: 'KeyI' });
  assert.equal(c.read().scoreboard, false);
  emit(h.canvas, 'wheel', { deltaY: 1 });
  assert.equal(c.read().equip, 'swap');
  assert.equal(c.read().equip, undefined);
  emit(h.win, 'keydown', { code: 'KeyP' });
  assert.equal(h.pauses, 1);
  assert.equal(h.win.GHInput, undefined);
  assert.deepEqual(h.reads.sort(), ['gh-gyro-aim-v1', 'gh-input-devices-v1', 'gh-key-bindings-v1', 'gh-touch-layout-v1']);
  assert.deepEqual(h.writes, []);
});

test('saved touch mode supports simultaneous move, fire, look and melee. Cancelled taps never change aim', () => {
  const h = harness({ mode: 'touch' }, { 'gh-touch-layout-v1': { version: 1, fireLook: false, sensitivity: 2 } });
  const { controls: c, actions, win, finger } = h;
  c.enable(false);
  assert.equal(h.touch.hidden, false);
  finger(actions.ads, 1);
  finger(win, 1, 'pointercancel');
  assert.equal(c.read().ads, false);
  finger(actions.ads, 2);
  finger(win, 2, 'pointerup');
  finger(h.move, 3);
  finger(actions.fire, 4);
  finger(h.canvas, 5, 'pointerdown', 600);
  finger(actions.melee, 6);
  finger(win, 3, 'pointermove', 0, -54);
  finger(win, 4, 'pointermove', 50);
  finger(win, 5, 'pointermove', 610);
  const state = c.read();
  assert.ok(state.fire && state.ads && state.sprint && state.melee);
  assert.equal(state.yawDelta, -touchLookDelta(10, 0, 2).x * .00235);
  finger(win, 4, 'lostpointercapture');
  assert.equal(c.read().fire, false);
  assert.equal(c.read().forward, 1);
  c.disable();
  assert.equal(h.move.firstElementChild.style.transform, '');
  c.configure({ aim: { touch: { mode: 'hold' } } });
  c.enable(false);
  assert.equal(c.read().ads, false);
  finger(actions.ads, 7);
  assert.equal(c.read().ads, true);
  finger(win, 7, 'pointerup');
  assert.equal(c.read().ads, false);
  assert.deepEqual(h.writes, []);
});

test('cancelled contacts discard only their own unsampled actions, including auto aim', () => {
  for (const type of ['pointercancel', 'lostpointercapture']) {
    const h = harness({ mode: 'touch', aim: { touch: { mode: 'hold', auto: true } } }, {}, {});
    const { controls, finger, actions, win } = h;
    controls.enable(true);
    finger(actions.fire, 1);
    finger(actions.melee, 2);
    finger(win, 1, type);
    const cancelled = controls.read();
    assert.ok(!cancelled.fire && !cancelled.ads && cancelled.melee);
    finger(win, 2, 'pointerup');
    finger(actions.ads, 3);
    finger(win, 3, type);
    assert.equal(controls.read().ads, false);

    // A completed tap can share a frame and even a pointer ID with the next contact.
    finger(actions.fire, 1);
    finger(win, 1, 'pointerup');
    finger(actions.fire, 1);
    finger(win, 1, type);
    assert.equal(controls.read().fire, true);
    assert.equal(controls.read().fire, false);
    h.controller.abort();
  }
});

test('cancelling a sprint contact restores the preceding toggle state', () => {
  const { controls, finger, actions, win, controller } = harness({ mode: 'touch' });
  controls.enable(true);
  finger(actions.sprint, 1);
  finger(win, 1, 'pointercancel');
  assert.equal(controls.read().sprint, false);
  assert.equal(actions.sprint['aria-pressed'], 'false');
  finger(actions.sprint, 2);
  finger(win, 2, 'pointerup');
  assert.equal(controls.read().sprint, true);
  finger(actions.sprint, 3);
  finger(win, 3, 'lostpointercapture');
  assert.equal(controls.read().sprint, true);
  assert.equal(actions.sprint['aria-pressed'], 'true');
  controller.abort();
});

test('standard pad selects itself on input, holds View, toggles sprint, swaps once and requires neutral on resume', () => {
  const h = harness({ aim: { gamepad: { mode: 'toggle' } } });
  const { controls: c, pad } = h;
  c.enable(false);
  emit(h.win, 'keydown', { code: 'Tab' });
  assert.equal(c.read().scoreboard, true);
  emit(h.win, 'keyup', { code: 'Tab' });
  assert.equal(c.read().scoreboard, false);
  pad.axes[1] = -1;
  for (const n of [3, 6, 8, 10]) pad.buttons[n].pressed = true;
  const state = c.read();
  assert.equal(c.device, 'gamepad');
  assert.ok(state.ads && state.scoreboard && !state.sprint && state.forward === 1);
  assert.equal(state.equip, 'swap');
  assert.equal(c.read().equip, undefined);
  for (const button of pad.buttons) button.pressed = false;
  assert.equal(c.read().ads, true);
  pad.buttons[6].pressed = true;
  assert.equal(c.read().ads, false);
  pad.buttons[6].pressed = false;
  pad.buttons[10].pressed = true;
  assert.equal(c.read().sprint, true);
  pad.buttons[9].pressed = true;
  c.read();
  h.frame();
  assert.equal(h.pauses, 1);
  assert.equal(h.resumes, 0);
  pad.buttons[9].pressed = false;
  h.frame();
  pad.buttons[9].pressed = true;
  h.frame();
  assert.equal(h.resumes, 1);
  assert.equal(h.frames.size, 0);
  pad.buttons[7].value = .8;
  assert.equal(c.read().fire, false);
  pad.axes[1] = 0;
  pad.buttons[7].value = 0;
  for (const button of pad.buttons) button.pressed = false;
  c.read();
  pad.buttons[7].value = .8;
  assert.equal(c.read().fire, true);
  pad.connected = false;
  assert.equal(c.read().fire, false);
  assert.equal(h.pauses, 2);
});

test('gamepad motion respects time, deadzone, optics, inversion and manual device overrides', () => {
  const h = harness({ mode: 'gamepad', sensitivity: 2, invertY: true, deadzone: .3 });
  const { controls: c, pad } = h;
  c.enable(true);
  c.read();
  pad.axes[2] = .2;
  assert.ok(!c.read().yawDelta);
  pad.axes[2] = 1;
  for (const fps of [10, 30, 60, 120]) {
    let total = 0;
    for (let i = 0; i < fps; i++) total += c.read(true, 2, 1 / fps).yawDelta;
    assert.ok(Math.abs(total + 2.8) < 1e-9);
  }
  pad.axes = [0, 0, 0, 1];
  assert.ok(c.read().pitchDelta > 0);
  c.configure({ mode: 'keyboard', deadzone: 1 });
  assert.equal(c.preferences.deadzone, .35);
  assert.ok(!c.read().pitchDelta);
  assert.deepEqual(h.writes, []);
});

test('gyro samples are active only in selected mode and stop on abort without modifying shared settings', async () => {
  const h = harness({ mode: 'touch' }, { 'gh-gyro-aim-v1': { enabled: true, mode: 'ads' } });
  const { controls: c, win } = h;
  c.enable(false);
  c.read();
  function sample(timeStamp) {
    c.gyro.sample({ rotationRate: { alpha: 0, beta: 91 }, timeStamp });
  }
  sample(0); sample(50);
  assert.ok(!c.read().yawDelta);
  h.finger(h.actions.ads, 1);
  h.finger(win, 1, 'pointerup');
  assert.equal(c.read().ads, true);
  sample(100); sample(150);
  assert.ok(Math.abs(c.read(true, 2).yawDelta - Math.PI / 80) < 1e-10);
  c.gyro.disable();
  await c.gyro.enable();
  h.controller.abort();
  assert.equal(c.gyro.listening, false);
  assert.deepEqual(h.writes, []);
});

test('Start is ignored in a dialog, manual resume reselects the device and exit cancels polling', () => {
  const h = harness();
  const { controls: c, pad } = h;
  c.enable(false);
  c.read();
  pad.buttons[9].pressed = true;
  c.read();
  pad.buttons[9].pressed = false;
  h.frame();
  const doc = h.win.document, lookup = doc.querySelector;
  doc.querySelector = selector => selector === 'dialog[open]' ? {} : lookup(selector);
  pad.buttons[9].pressed = true;
  h.frame();
  assert.equal(h.resumes, 0);
  doc.querySelector = lookup;
  c.enable(true);
  assert.equal(c.device, 'touch');
  assert.equal(h.frames.size, 0);
  pad.buttons[9].pressed = false;
  c.read();
  pad.buttons[9].pressed = true;
  c.read();
  assert.equal(h.frames.size, 1);
  c.disable();
  assert.equal(h.frames.size, 0);
});

test('per-page edits preserve slot order, resolve conflicts only on confirmation and reset standalone Q', () => {
  const h = harness({}, { 'gh-key-bindings-v1': { version: 1, bindings: { grenade: ['KeyI'] } } });
  const { controls: c, win } = h;
  const keys = new TrainingKeyBindings(c.bindings);
  assert.equal(keys.label('grenade'), 'I');
  const before = new Map(c.bindings);
  assert.equal(keys.assign('grenade', 0, 'KeyR').conflict.id, 'reload');
  assert.deepEqual(c.bindings, before);
  assert.equal(keys.assign('grenade', 0, 'Escape').error, 'invalid');
  assert.deepEqual(c.bindings, before);
  keys.assign('grenade', 0, 'KeyR', { replace: true });
  assert.equal(keys.label('reload'), '未绑定');
  assert.equal(c.bindings.get('KeyR'), 'grenade');
  assert.equal(c.bindings.has('KeyI'), false);
  c.enable(false);
  emit(win, 'keydown', { code: 'KeyR' });
  const state = c.read();
  assert.ok(state.grenade && !state.reload);
  c.disable();
  keys.assign('grenade', 1, 'Mouse4', { replace: true });
  keys.assign('grenade', 0, 'Mouse4');
  assert.deepEqual(keys.bindings.grenade, ['Mouse4', 'KeyR']);
  assert.equal(keys.label('grenade'), '鼠标侧键 2');
  keys.assign('grenade', 0, null);
  assert.equal(keys.label('grenade'), 'R');
  keys.reset();
  assert.deepEqual(c.bindings, trainingBindings());
  assert.equal(keys.label('swap'), 'Q');
  assert.equal(keys.label('grenade'), 'G');
  assert.equal(c.bindings.get('Mouse4'), 'melee');
  assert.deepEqual(h.writes, []);
});

test('rebinding score, wheel and mouse immediately updates control input without touching shared keys', () => {
  const { controls: c, win, canvas, writes } = harness();
  const keys = new TrainingKeyBindings(c.bindings);
  keys.assign('score', 0, 'KeyO');
  keys.assign('fire', 0, 'Mouse2', { replace: true });
  keys.assign('grenade', 0, 'WheelUp', { replace: true });
  c.enable(false);
  emit(win, 'keydown', { code: 'Tab' });
  assert.equal(c.read().scoreboard, false);
  emit(win, 'keydown', { code: 'KeyO' });
  emit(canvas, 'mousedown', { button: 2 });
  emit(canvas, 'wheel', { deltaY: -1 });
  const frame = c.read();
  assert.ok(frame.scoreboard && frame.grenade && frame.fire && !frame.ads && !frame.equip);
  emit(win, 'keyup', { code: 'KeyO' });
  emit(win, 'mouseup', { button: 2 });
  const next = c.read();
  assert.ok(!next.scoreboard && !next.grenade && !next.fire);
  assert.deepEqual(writes, []);
});

test('only start look on the right, track swipes across the midpoint, and clear held fire when opening scores', () => {
  const h = harness({ mode: 'touch' });
  h.canvas.clientWidth = 800;
  const { controls, finger, win, actions, canvas } = h;
  controls.enable(true);
  finger(canvas, 1, 'pointerdown', 100, 80);
  finger(win, 1, 'pointermove', 450, 80);
  assert.equal(Math.abs(controls.read().yawDelta), 0);
  finger(canvas, 2, 'pointerdown', 580, 80);
  finger(win, 2, 'pointermove', 320, 80);
  assert.ok(controls.read().yawDelta > 0);
  finger(win, 2, 'pointermove', 480, 80);
  assert.ok(controls.read().yawDelta < 0);
  finger(actions.fire, 3);
  assert.ok(controls.read().fire);
  assert.equal(controls.read(false, 1, .016, true, true).fire, false);
  assert.equal(controls.read().fire, false);
  h.controller.abort();
});

test('opening standings with a keyboard releases held touch controls even if the board stays tapped open', () => {
  const { controls, finger, actions, win, controller } = harness({ mode: 'touch' }, {}, {});
  controls.enable(true);
  finger(actions.fire, 1);
  assert.equal(controls.read().fire, true);
  emit(win, 'keydown', { code: 'Tab' });
  const board = controls.read();
  assert.ok(board.scoreboard && !board.fire);
  assert.equal(actions.fire.captured.size, 0);
  emit(win, 'keyup', { code: 'Tab' });
  assert.equal(controls.read(false, 1, .016, true, true).fire, false);
  finger(actions.fire, 2);
  assert.equal(controls.read().fire, false);
  finger(actions.fire, 3);
  assert.equal(controls.read().fire, true);
  controller.abort();
});

test('custom stick uses its visible centre, scaled travel and dead zone, and resets with capture on rotation', () => {
  const h = harness({ mode: 'touch' });
  const { controls, finger, actions, move, win } = h;
  controls.configureLayout({ controls: { stick: { x: .9, y: .75, size: 164 } } }, { left: 50, width: 800, height: 400 });
  move.getBoundingClientRect = () => ({ left: 688, top: 218, width: 164, height: 164 });
  controls.enable(true);
  finger(move, 1, 'pointerdown', 765, 300);
  assert.equal(controls.read().right, 0);
  finger(win, 1, 'pointermove', 800, 300);
  assert.ok(Math.abs(controls.read().right - (.5 - .12) / .88) < 1e-7);
  finger(actions.sprint, 2);
  finger(win, 2, 'pointerup');
  assert.equal(controls.read().sprint, true);
  assert.equal(controls.read().sprint, true);
  finger(h.canvas, 3, 'pointerdown', 530, 180);
  finger(win, 3, 'pointermove', 550, 180);
  assert.ok(!controls.read().yawDelta, 'right side is reserved for the moved stick');
  finger(h.canvas, 4, 'pointerdown', 440, 180);
  finger(win, 4, 'pointermove', 800, 180);
  assert.ok(controls.read().yawDelta < 0);
  finger(actions.fire, 5);
  assert.ok(controls.read().fire);
  controls.configureLayout(null, { left: 0, width: 400, height: 800 });
  assert.equal(move.captured.size, 0);
  assert.equal(actions.fire.captured.size, 0);
  assert.equal(move.firstElementChild.style.transform, '');
  const state = controls.read();
  assert.ok(!state.sprint && !state.fire && !state.right);
  assert.equal(controls.layout.controls.stick.x, .9);
  assert.deepEqual(h.writes, []);
});

test('fire and free-look never double camera input, including when the first finger lifts', () => {
  const { controls, actions, finger, canvas, win } = harness({ mode: 'touch' });
  controls.enable(true);
  finger(canvas, 1, 'pointerdown', 500, 180);
  finger(actions.fire, 2, 'pointerdown', 700, 200);
  finger(win, 2, 'pointermove', 720, 220);
  finger(win, 1, 'pointermove', 510, 180);
  const first = controls.read();
  assert.ok(first.fire && !first.pitchDelta);
  assert.equal(first.yawDelta, -touchLookDelta(10, 0, 1).x * .00235);
  finger(win, 1, 'pointerup');
  finger(win, 2, 'pointermove', 725, 220);
  assert.equal(controls.read().yawDelta, -touchLookDelta(5, 0, 1).x * .00235);
  finger(win, 2, 'pointercancel');
  assert.equal(controls.read().fire, false);
});

test('hosted input adopts a pre-acquired pointer lock and fresh lobby preferences on each resume', () => {
  let settings = { initialDevice: 'keyboard', bindings: new Map([['KeyJ', 'fire']]) };
  const h = harness({}, {}, { getSettings: () => settings });
  const { canvas, controls, win, pause } = h, doc = win.document;
  canvas.requestPointerLock();
  controls.disable(); // Preparing the round must preserve a lobby-owned lock.
  assert.equal(doc.pointerLockElement, canvas);
  controls.enable(false);
  emit(win, 'keydown', { code: 'KeyJ' });
  assert.equal(controls.read().fire, true);
  doc.exitPointerLock();
  assert.equal(h.pauses, 1);
  settings = { initialDevice: 'gamepad', bindings: new Map([['KeyJ', 'reload']]),
    preferences: { aim: { touch: { mode: 'hold' } } }, gyro: { sensitivity: 2, mode: 'always' },
    layout: { version: 1, controls: { fire: { x: .18, size: 74 } }, fireLook: false } };
  controls.enable(false);
  assert.equal(controls.device, 'gamepad');
  assert.equal(controls.bindings.get('KeyJ'), 'reload');
  assert.equal(controls.layout.controls.fire.size, 74);
  assert.equal(controls.layout.fireLook, false);
  assert.equal(controls.gyro.preferences.sensitivity, 2);
  assert.equal(controls.preferences.aim.touch.mode, 'hold');
  emit(pause, 'click');
  assert.equal(h.pauses, 2);
  controls.enable(true);
  assert.equal(controls.device, 'touch');
  assert.deepEqual(h.writes, []);
});

test('a pointer lock granted after focus loss cannot trap the mouse over the hosted pause menu', () => {
  const h = harness({}, {}, {});
  const { canvas, controls, win, controller } = h;
  const grant = canvas.requestPointerLock;
  canvas.requestPointerLock = () => {};
  controls.enable(false);
  emit(win, 'blur');
  grant();
  assert.equal(h.pauses, 1);
  assert.equal(win.document.pointerLockElement, null);
  canvas.requestPointerLock = grant;
  controls.enable(false);
  assert.equal(win.document.pointerLockElement, canvas);
  controller.abort();
  assert.equal(win.document.pointerLockElement, null);
});

test('touch-generated mouse events cannot move the camera or release a physical trigger', () => {
  const { controls, canvas, win, controller } = harness();
  controls.enable(false);
  emit(canvas, 'mousedown', { button: 0 });
  assert.equal(controls.read().fire, true);
  const sourceCapabilities = { firesTouchEvents: true };
  emit(win, 'mousemove', { movementX: 13, movementY: 6, sourceCapabilities });
  emit(win, 'mouseup', { button: 0, sourceCapabilities });
  const held = controls.read();
  assert.ok(held.fire && !held.yawDelta && !held.pitchDelta);
  emit(win, 'mouseup', { button: 0 });
  assert.equal(controls.read().fire, false);
  controller.abort();
});

test('an unlocked gameplay click retries capture without duplicating requests or consuming the shot', async () => {
  const { canvas, controls, win } = harness({}, {}, {});
  let requests = 0;
  const lock = canvas.requestPointerLock;
  canvas.requestPointerLock = () => {
    if (++requests === 1) return Promise.reject(new Error('Denied'));
    lock();
  };
  controls.enable(false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 1);
  emit(canvas, 'mousedown', { button: 0, sourceCapabilities: { firesTouchEvents: true } });
  assert.equal(requests, 1);
  emit(canvas, 'mousedown', { button: 0 });
  emit(win, 'mouseup', { button: 0 });
  assert.equal(requests, 2);
  assert.equal(win.document.pointerLockElement, canvas);
  assert.equal(controls.read().fire, true);
  assert.equal(controls.read().fire, false);
  emit(canvas, 'mousedown', { button: 2 });
  assert.equal(requests, 2);
  controls.disable();
});

test('cooperative controls poll interaction while downed and keep the torch on a fresh live press', () => {
  const { controls, win, canvas, writes, controller } = harness({}, {}, { cooperative: true });
  controls.enable(false);
  const down = () => controls.read(false, 1, .016, false);
  emit(win, 'keydown', { code: 'KeyH' });
  emit(win, 'keydown', { code: 'KeyL' });
  const first = down();
  assert.ok(first.interact && !first.torch);
  emit(win, 'keydown', { code: 'KeyH', repeat: true });
  assert.equal(down().interact, false);
  assert.equal(controls.read().torch, false);
  emit(win, 'keyup', { code: 'KeyL' });
  emit(win, 'keydown', { code: 'KeyL' });
  assert.equal(controls.read().torch, true);
  assert.equal(controls.read().torch, false);

  // The lobby can change bindings in pause. Its assignment wins over L.
  controls.syncSettings({ bindings: new Map([['KeyL', 'reload'], ['Mouse4', 'interact']]) });
  emit(win, 'keyup', { code: 'KeyL' });
  emit(win, 'keydown', { code: 'KeyL' });
  emit(canvas, 'mousedown', { button: 4 });
  emit(win, 'mouseup', { button: 4 });
  const custom = controls.read();
  assert.ok(custom.reload && custom.interact && !custom.torch);
  assert.equal(controls.read().interact, false);
  assert.deepEqual(writes, []);
  controller.abort();
});

test('LB activates the cooperative offer once, with neutral rearming, and remains grenade for teams', () => {
  for (const cooperative of [true, false]) {
    const { controls, pad, controller } = harness({ mode: 'gamepad' }, {}, { cooperative });
    controls.enable(false);
    const read = () => controls.read(false, 1, .016, false);
    read();
    pad.buttons[4].pressed = true;
    const tap = read();
    assert.equal(!!tap.interact, cooperative);
    assert.equal(tap.grenade, !cooperative);
    assert.ok(!read().interact);
    controls.disable();
    controls.enable(false);
    const ignored = read();
    assert.ok(!ignored.interact && !ignored.grenade);
    pad.buttons[4].pressed = false;
    read();
    pad.buttons[4].pressed = true;
    assert.equal(!!read().interact, cooperative);
    controller.abort();
  }
});

test('manual drag respects the player choice through clicks, and the next round can own a new lobby lock', () => {
  const h = harness({}, {}, {});
  const { canvas, controls, win, controller } = h, doc = win.document;
  canvas.requestPointerLock();
  controls.enable(false, true);
  assert.equal(doc.pointerLockElement, null);
  emit(win, 'mousemove', { buttons: 0, movementX: 12, movementY: 8 });
  assert.ok(!controls.read().yawDelta);
  emit(canvas, 'mousedown', { button: 0 });
  emit(win, 'mousemove', { buttons: 1, movementX: 12, movementY: 8 });
  const sample = controls.read();
  assert.ok(sample.fire && sample.yawDelta < 0 && sample.pitchDelta < 0);
  assert.equal(doc.pointerLockElement, null);
  canvas.requestPointerLock(); // A stale lock cannot force the player out of drag mode.
  assert.equal(doc.pointerLockElement, null);
  controls.disable();
  controls.rearm();
  canvas.requestPointerLock();
  assert.equal(doc.pointerLockElement, canvas);
  controls.enable(false);
  assert.equal(doc.pointerLockElement, canvas);
  assert.equal(controls.read().fire, false);
  assert.equal(h.pauses, 0);
  doc.exitPointerLock();
  assert.equal(h.pauses, 1);
  controller.abort();
});

test('a hosted controller never steals a pointer lock from another element', () => {
  const { canvas, controls, win, controller } = harness({}, {}, {});
  const doc = win.document, other = {};
  doc.pointerLockElement = other;
  controls.enable(false);
  emit(canvas, 'mousedown', { button: 0 });
  assert.equal(doc.pointerLockElement, other);
  controller.abort();
  assert.equal(doc.pointerLockElement, other);
});
