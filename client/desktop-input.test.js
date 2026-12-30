import { test } from "node:test";
import assert from "node:assert/strict";
import { installDesktopInput } from "./desktop-input.js";
import { Engine } from "./engine.js";

function fixture() {
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.defaultView = win;
  doc.hidden = false;
  doc.hasFocus = () => true;
  doc.pointerLockElement = null;
  const canvas = new EventTarget();
  canvas.ownerDocument = doc;
  canvas.style = {};
  const captures = new Set();
  canvas.setPointerCapture = (id) => captures.add(id);
  canvas.hasPointerCapture = (id) => captures.has(id);
  canvas.releasePointerCapture = (id) => captures.delete(id);
  canvas.focus = () => {};
  const input = {
    el: canvas, enabled: true, locked: false,
    keys: new Set(), down: new Set(), up: new Set(),
    touchKeys: new Set(), touchDown: new Set(), touchUp: new Set(),
    mx: 0, my: 0, wheel: 0,
    touchForward: 0, touchRight: 0, touchMx: 0, touchMy: 0, touchActive: false,
    unlock() { this.locked = false; doc.pointerLockElement = null; },
  };
  const pages = [];
  const runtime = {
    game: { state: "playing", timeScale: 1 },
    input, ctx: { hud: { show: (page) => pages.push(page) }, audio: { init() {} }, match: {} },
  };
  const desktop = installDesktopInput(runtime);
  return { win, doc, canvas, input, runtime, desktop, captures, pages };
}

function key(win, code, modifiers = {}, target) {
  const event = new Event("keydown", { cancelable: true });
  Object.assign(event, { code, ...modifiers });
  if (target) event.composedPath = () => [target];
  win.dispatchEvent(event);
  return event;
}

function dirty(input) {
  for (const field of ["keys", "down", "up", "touchKeys", "touchDown", "touchUp"])
    input[field].add("Mouse0");
  for (const field of ["mx", "my", "wheel", "touchForward", "touchRight", "touchMx", "touchMy"])
    input[field] = 9;
  input.touchActive = true;
}

function assertClean(input) {
  for (const field of ["keys", "down", "up", "touchKeys", "touchDown", "touchUp"])
    assert.equal(input[field].size, 0, field);
  for (const field of ["mx", "my", "wheel", "touchForward", "touchRight", "touchMx", "touchMy"])
    assert.equal(input[field], 0, field);
  assert.equal(input.touchActive, false);
}

test("gameplay bookmark and selection chords are cancelled without hiding game key events", () => {
  const { win, input } = fixture();
  const delivered = [];
  win.addEventListener("keydown", (event) => delivered.push(event.code));
  for (const [code, modifiers] of [
    ["KeyD", { ctrlKey: true }],
    ["KeyS", { ctrlKey: true, shiftKey: true }],
    ["KeyD", { ctrlKey: true, repeat: true }],
    ["Tab", {}], ["Space", {}], ["ArrowUp", {}],
  ]) {
    const event = key(win, code, modifiers);
    assert.equal(event.defaultPrevented, true, code);
    assert.equal(input.acceptKeyboard(event), true, code);
  }
  assert.deepEqual(delivered, ["KeyD", "KeyS", "KeyD", "Tab", "Space", "ArrowUp"]);
});

test("menus, editable controls and browser escape chords retain default behavior", () => {
  const { win, input, runtime } = fixture();
  for (const [code, modifiers] of [
    ["F11", {}], ["F12", { repeat: true }],
    ["KeyW", { ctrlKey: true }], ["KeyT", { ctrlKey: true, shiftKey: true }],
    ["KeyR", { ctrlKey: true }], ["KeyD", { altKey: true }],
    ["KeyD", { metaKey: true }],
  ]) {
    const event = key(win, code, modifiers);
    assert.equal(event.defaultPrevented, false, code);
    assert.equal(input.acceptKeyboard(event), false, code);
  }
  for (const target of [{ closest: () => ({}) }, { isContentEditable: true }]) {
    const event = key(win, "KeyD", { ctrlKey: true }, target);
    assert.equal(event.defaultPrevented, false);
    assert.equal(input.acceptKeyboard(event), false);
  }
  runtime.game.state = "menu";
  const event = key(win, "KeyD", { ctrlKey: true });
  assert.equal(event.defaultPrevented, false);
  assert.equal(input.acceptKeyboard(event), false);
});

test("blur, hidden pages, pagehide and Escape discard every physical and touch input edge", () => {
  for (const cause of ["blur", "visibilitychange", "pagehide", "Escape", "pointerlockchange"]) {
    const { win, doc, input, runtime, pages } = fixture();
    dirty(input);
    input.locked = cause === "pointerlockchange";
    if (cause === "visibilitychange") {
      doc.hidden = true;
      doc.dispatchEvent(new Event(cause));
    } else if (cause === "pointerlockchange") doc.dispatchEvent(new Event(cause));
    else if (cause === "Escape") assert.equal(key(win, cause).defaultPrevented, false);
    else win.dispatchEvent(new Event(cause));
    assert.equal(runtime.game.state, "paused", cause);
    assertClean(input);
    assert.deepEqual(pages, ["pause"]);
    doc.hidden = false;
    win.dispatchEvent(new Event("focus"));
    doc.dispatchEvent(new Event("visibilitychange"));
    assert.equal(runtime.game.state, "paused", "focus alone must not resume");
    runtime.game.state = "playing"; // Explicit continue action.
    assert.equal(key(win, "KeyW").defaultPrevented, true);
    assert.equal(input.acceptKeyboard(key(win, "KeyD")), true);
  }
});

test("canvas auxiliary clicks, wheel and page drags are suppressed only during gameplay", () => {
  const { canvas, runtime } = fixture();
  for (const type of ["mousedown", "auxclick", "contextmenu", "wheel", "dragstart", "selectstart"]) {
    const event = new Event(type, { cancelable: true });
    canvas.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true, type);
  }
  runtime.game.state = "paused";
  const event = new Event("auxclick", { cancelable: true });
  canvas.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
});

test("online pause releases drag capture and all five mouse buttons before continuing", () => {
  const { runtime, input, canvas, captures } = fixture();
  const engine = new Engine(null, { runtime });
  Object.assign(engine, { active: true, lockAttempt: 0, dragMode: true,
    dragActive: true, dragging: true, dragPointer: 7, lastPointer: { x: 30, y: 40 } });
  canvas.setPointerCapture(7);
  dirty(input);
  for (let button = 0; button <= 4; button++) input.keys.add("Mouse" + button);
  engine.pause();
  assert.equal(runtime.game.state, "paused");
  assert.equal(engine.dragActive, false);
  assert.equal(engine.dragging, false);
  assert.equal(engine.lastPointer, null);
  assert.equal(captures.size, 0);
  assertClean(input);
  runtime.game.state = "playing";
  engine.enableDrag();
  assert.equal(engine.dragActive, true);
  assert.equal(engine.dragging, false);
  assertClean(input);
});

test("a pointer-lock rejection after pause cannot resume online drag aiming", async () => {
  const { runtime, input, canvas } = fixture();
  const engine = new Engine(null, { runtime });
  Object.assign(engine, { active: true, lockAttempt: 0, dragPointer: null });
  let rejectLock;
  canvas.requestPointerLock = () => new Promise((resolve, reject) => { rejectLock = reject; });
  let fallback = 0;
  engine.addEventListener("lockerror", () => fallback++);
  const request = engine.lock();
  engine.pause();
  rejectLock(Error("focus lost"));
  await request;
  assert.equal(fallback, 0);
  assert.equal(runtime.game.state, "paused");
  assertClean(input);
});

test("a lock request rejected without focus returns the current match to its pause menu", async () => {
  const { runtime, input, canvas, doc, pages } = fixture();
  const engine = new Engine(null, { runtime });
  Object.assign(engine, { active: true, lockAttempt: 0, dragPointer: null });
  doc.hasFocus = () => false;
  canvas.requestPointerLock = () => Promise.reject(Error("Document not focused"));
  let fallback = 0;
  engine.addEventListener("lockerror", () => fallback++);
  const previous = globalThis.document;
  globalThis.document = doc;
  try {
    dirty(input);
    await engine.lock();
    assert.equal(runtime.game.state, "paused");
    assert.deepEqual(pages, ["pause"]);
    assert.equal(fallback, 0);
    assertClean(input);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test("online Safari event-only lock failure pauses instead of enabling sticky drag mode", async () => {
  const { runtime, input, canvas, doc, pages } = fixture();
  const engine = new Engine(null, { runtime });
  Object.assign(engine, { active: true, lockAttempt: 0, dragPointer: null });
  canvas.requestPointerLock = () => {};
  let failures = 0;
  engine.addEventListener("lockerror", () => failures++);
  const request = engine.lock();
  doc.dispatchEvent(new Event("pointerlockerror"));
  await request;
  assert.equal(failures, 1);
  assert.equal(runtime.game.state, "paused");
  assert.deepEqual(pages, ["pause"]);
  assert.equal(engine.dragActive, false);
  assert.ok(!engine.dragMode);
  runtime.game.state = "playing"; // The native Continue button, a fresh user gesture.
  canvas.requestPointerLock = () => {
    doc.pointerLockElement = canvas;
    doc.dispatchEvent(new Event("pointerlockchange"));
  };
  await engine.lock();
  assert.equal(doc.pointerLockElement, canvas);
  assert.equal(runtime.game.state, "playing");
  assert.equal(failures, 1);
});

test("automatic match entry stays in first person when user activation has expired", async () => {
  const { runtime, input, canvas, doc, pages } = fixture();
  const engine = new Engine(null, { runtime });
  engine.active = true;
  canvas.requestPointerLock = () => {};
  let needed = 0;
  engine.addEventListener("lockneeded", () => needed++);

  const request = engine.lock({ automatic: true });
  doc.dispatchEvent(new Event("pointerlockerror"));
  await request;

  assert.equal(runtime.game.state, "playing");
  assert.deepEqual(pages, []);
  assert.equal(needed, 1);
  assert.ok(!engine.dragActive && !engine.dragMode);
  assertClean(input);
  canvas.requestPointerLock = () => {
    doc.pointerLockElement = canvas;
    input.locked = true;
    doc.dispatchEvent(new Event("pointerlockchange"));
  };
  await engine.lock({ automatic: true });
  assert.equal(doc.pointerLockElement, canvas, "clicking the battlefield can capture the pointer");
  assert.equal(runtime.game.state, "playing");
  assert.deepEqual(pages, []);
});

test("deployment captures a click synchronously before connection and cancellation releases it", async () => {
  const { runtime, input, canvas, doc } = fixture();
  const engine = new Engine(null, { runtime });
  runtime.game.state = "menu";
  let called = 0;
  canvas.requestPointerLock = () => {
    called++;
    doc.pointerLockElement = canvas;
    input.locked = true;
    doc.dispatchEvent(new Event("pointerlockchange"));
  };

  engine.prepareDeployment();
  assert.equal(called, 1, "capture runs before returning to the async join flow");
  assert.equal(doc.pointerLockElement, canvas);
  assert.equal(engine.active, false);
  await engine.lockRequest?.promise;
  engine.exit();
  assert.equal(doc.pointerLockElement, null, "even a cancelled pre-connection join releases the pointer");
  assert.equal(engine.deploymentRequested, false);
  assert.equal(input.allowLock, false);
});

test("native deployment stays in game when the initial lock fails and a fresh click retries", async () => {
  const { doc, canvas, input, runtime, pages } = fixture();
  const hints = [];
  runtime.ctx.hud.hint = text => hints.push(text);
  canvas.requestPointerLock = () => {};
  const failed = input.lock();
  doc.dispatchEvent(new Event("pointerlockerror"));
  await failed;
  assert.equal(runtime.game.state, "playing");
  assert.deepEqual(pages, []);
  assert.match(hints[0], /点击画面/);
  assertClean(input);
  canvas.requestPointerLock = () => {
    doc.pointerLockElement = canvas;
    doc.dispatchEvent(new Event("pointerlockchange"));
  };
  await input.lock();
  assert.equal(doc.pointerLockElement, canvas);
});

test("blur cancels an unanswered lock request without delaying the next click", async () => {
  const { win, doc, canvas, input } = fixture();
  let calls = 0;
  canvas.requestPointerLock = () => { calls++; };
  const first = input.lock();
  win.dispatchEvent(new Event("blur"));
  const second = input.lock();
  assert.equal(calls, 2);
  doc.pointerLockElement = canvas;
  doc.dispatchEvent(new Event("pointerlockchange"));
  await Promise.all([first, second]);
  assert.equal(input.allowLock, true);
});

test('visible embedded game without initial focus can retry capture, true blur still pauses', async () => {
  const { win, doc, canvas, input, runtime, pages } = fixture();
  doc.hasFocus = () => false;
  canvas.requestPointerLock = () => Promise.reject(Error('activation expired'));
  await input.lock();
  assert.equal(runtime.game.state, 'playing');
  const engine = new Engine(null, { runtime });
  engine.active = true;
  await engine.lock({automatic:true});
  assert.equal(runtime.game.state, 'playing');
  assert.deepEqual(pages, []);
  win.dispatchEvent(new Event('blur'));
  assert.deepEqual(pages, ['pause']);
});

test("native Resume in a restricted frame supports drag until Escape, then retries real lock", async () => {
  const { runtime, canvas, doc, input, win, captures } = fixture();
  runtime.game.state = "paused";
  input.onLockChange = active => { runtime.game.state = active ? "playing" : "paused"; };
  canvas.requestPointerLock = () => Promise.reject(new DOMException("sandbox", "SecurityError"));
  await input.lock();
  assert.equal(runtime.game.state, "playing");
  assert.equal(doc.pointerLockElement, null);
  assert.equal(input.locked, false);
  const pointer = (type, clientX) => canvas.dispatchEvent(Object.assign(new Event(type),
    { pointerId: 1, pointerType: "mouse", clientX, clientY: 10 }));
  pointer("pointerdown", 30);
  pointer("pointermove", 65);
  assert.equal(input.mx, 35);
  key(win, "Escape");
  assert.equal(runtime.game.state, "paused");
  assert.equal(captures.size, 0);
  pointer("pointerdown", 10);
  pointer("pointermove", 30);
  assertClean(input);
  canvas.requestPointerLock = () => {
    doc.pointerLockElement = canvas;
    doc.dispatchEvent(new Event("pointerlockchange"));
  };
  await input.lock();
  assert.equal(doc.pointerLockElement, canvas);
});

test("explicit engine Resume falls back to drag only in a focused frame", async () => {
  for (const focused of [true, false]) {
    const { runtime, canvas, doc, input } = fixture();
    const engine = new Engine(null, { runtime });
    Object.assign(engine, { active: true, lockAttempt: 0, dragPointer: null });
    doc.hasFocus = () => focused;
    canvas.requestPointerLock = () => {};
    const attempt = engine.lock({ fallbackToDrag: true });
    doc.dispatchEvent(new Event("pointerlockerror"));
    await attempt;
    assert.equal(runtime.game.state, focused ? "playing" : "paused");
    assert.equal(engine.dragActive, focused);
    assert.equal(doc.pointerLockElement, null);
  }
});
