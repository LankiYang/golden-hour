import { setRoomActions, restoreNativeActions } from "./action-policy.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEY_ACTIONS, KEY_BINDINGS_KEY, KeyBindings, BoundInput, normalizeBindings, validBinding, bindingLabel } from "./key-bindings.js";
import { installDesktopInput, clearInputState } from "./desktop-input.js";
import { Engine } from "./engine.js";
import { SPRINT, SLIDE, JUMP, ADS } from "./simulation.js";

function memory(value) {
  let raw = value;
  return { getItem: key => key === KEY_BINDINGS_KEY ? raw : null, setItem(key, data) { assert.equal(key, KEY_BINDINGS_KEY); raw = data; } };
}
function input() {
  return { keys: new Set(), down: new Set(), up: new Set(), touchKeys: new Set(), touchDown: new Set(), touchUp: new Set(),
    enabled: true, locked: true, touchForward: 0, touchRight: 0 };
}

test("default bindings are unique, preserve legacy alternatives and distinguish weapon slots from cycling", () => {
  const b = new KeyBindings();
  const all = Object.values(b.bindings).flat();
  assert.equal(new Set(all).size, all.length);
  for (const action of KEY_ACTIONS) assert.deepEqual(b.bindings[action.id], action.defaults);
  assert.equal(b.byCode.get("Digit1").code, "Digit1");
  assert.equal(b.byCode.get("Digit2").code, "Digit2");
  assert.equal(b.byCode.get("WheelUp").code, "KeyE");
  assert.equal(b.byCode.get("Mouse2").code, "Mouse1");
  assert.equal(b.byCode.get("KeyH").id, "interact");
  assert.equal(b.byCode.get("KeyG").code, "KeyG");
  assert.equal(b.byCode.get("KeyQ").code, "KeyG");
});

test("conflicts never mutate bindings until explicitly replaced, then persist and reload without duplicates", () => {
  const storage = memory(), b = new KeyBindings({ storage });
  const before = JSON.stringify(b.bindings);
  assert.equal(b.assign("jump", 0, "KeyR").conflict.id, "reload");
  assert.equal(JSON.stringify(b.bindings), before);
  assert.deepEqual(b.assign("jump", 0, "KeyR", { replace: true }), { saved: true });
  assert.deepEqual(b.bindings.reload, []);
  assert.deepEqual(new KeyBindings({ storage }).bindings, b.bindings);
  assert.equal(b.byCode.has("Space"), false);
  b.reset();
  assert.deepEqual(b.bindings, normalizeBindings());
});

test("malformed storage and forbidden keys fall back safely without modifying other storage", () => {
  for (const raw of ["{", "null", "[]", '{"version":3}', '{"version":1,"bindings":null}'])
    assert.deepEqual(new KeyBindings({ storage: memory(raw) }).bindings, normalizeBindings());
  const b = new KeyBindings({ storage: { getItem() { throw Error(); }, setItem() { throw Error(); } } });
  assert.deepEqual(b.assign("reload", 0, "KeyH", { replace: true }), { saved: false });
  assert.equal(b.byCode.get("KeyH").id, "reload");
  for (const code of ["Escape", "F5", "F6", "F10", "F11", "F12", "AltLeft", "MetaLeft", "Delete", "Backspace", "bad", null]) {
    assert.equal(validBinding(code), false);
    assert.deepEqual(b.assign("reload", 0, code === null ? "bad" : code), { error: "invalid" });
  }
  assert.equal(bindingLabel("Mouse2"), "鼠标右键");
  assert.equal(bindingLabel("Numpad1"), "小键盘 1");
});

test("normalization keeps explicit unbinding, caps alternatives, drops duplicates and gives saved custom keys priority", () => {
  const b = normalizeBindings({ reload: ["KeyW", "KeyH", "KeyJ", "KeyK", "KeyL"], melee: ["KeyH", "Escape"], jump: [] });
  assert.deepEqual(b.forward, ["ArrowUp"]);
  assert.deepEqual(b.reload, ["KeyW", "KeyH", "KeyJ", "KeyK"]);
  assert.deepEqual(b.melee, []);
  assert.deepEqual(b.interact, [], "new defaults must preserve a saved custom H binding");
  assert.deepEqual(b.jump, []);
  assert.deepEqual(new KeyBindings().assign("unknown", 0, "KeyH"), { error: "invalid" });
  assert.deepEqual(new KeyBindings().assign("reload", 4, "KeyH"), { error: "invalid" });
});

test("two physical alternatives hold one action until both release, repeats add no extra edges", () => {
  const b = new KeyBindings(), i = input(), bound = new BoundInput(i, b);
  bound.press("ShiftLeft"); i.down.clear();
  bound.press("ShiftLeft"); bound.press("ShiftRight");
  assert.equal(i.down.size, 0);
  bound.release("ShiftLeft");
  assert.ok(i.keys.has("ShiftLeft")); assert.equal(i.up.size, 0);
  bound.release("ShiftRight");
  assert.equal(i.keys.size, 0); assert.ok(i.up.has("ShiftLeft"));
});

test("rebinding removes the old physical key while preserving canonical native, touch and gamepad inputs", () => {
  const b = new KeyBindings(), i = input(), bound = new BoundInput(i, b);
  b.assign("reload", 0, "KeyH", { replace: true });
  bound.press("KeyR"); assert.equal(i.keys.size, 0);
  bound.press("KeyH"); assert.ok(i.keys.has("KeyR")); assert.ok(i.down.has("KeyR"));
  i.touchKeys.add("KeyR"); bound.release("KeyH");
  assert.equal(i.keys.size, 0); assert.ok(i.touchKeys.has("KeyR"));
  b.assign("fire", 0, "KeyJ"); b.assign("melee", 0, "Mouse0");
  bound.press("Mouse0"); assert.ok(i.keys.has("KeyV")); assert.ok(!i.keys.has("Mouse0"));
});

test("wheel pulses survive one simulation frame and release, mouse release cannot clear a keyboard-bound fire hold", () => {
  const b = new KeyBindings(), i = input(), bound = i.boundInput = new BoundInput(i, b);
  bound.pulse("WheelUp"); assert.ok(i.keys.has("KeyE")); assert.ok(i.down.has("KeyE"));
  bound.endFrame(); assert.ok(!i.keys.has("KeyE"));
  b.assign("fire", 0, "KeyJ"); bound.press("KeyJ"); bound.press("Mouse3");
  bound.releaseMouse(); assert.ok(i.keys.has("Mouse0")); assert.ok(!i.keys.has("KeyV"));
  clearInputState(i); bound.press("KeyJ"); assert.ok(i.keys.has("Mouse0"), "reset must discard physical held bookkeeping too");
});

test("remapped physical movement, sprint, slide, jump and ADS reach authoritative PvP inputs", () => {
  const b = new KeyBindings(), i = input(), bound = new BoundInput(i, b);
  for (const [id, code] of [["forward", "KeyI"], ["sprint", "KeyU"], ["crouch", "KeyO"], ["jump", "KeyP"], ["ads", "KeyJ"]]) b.assign(id, 0, code);
  const engine = new Engine({ writer: {} });
  Object.assign(engine, { input: i, phase: "live", player: { alive: true, yaw: 0, pitch: 0 }, predicted: { ground: true } });
  bound.press("KeyI"); bound.press("KeyU"); bound.press("KeyO");
  const slide = engine.readInput();
  assert.equal(slide.forward, 1); assert.ok(slide.buttons & SPRINT); assert.ok(slide.buttons & SLIDE);
  bound.release("KeyU"); bound.press("KeyP"); bound.press("KeyJ");
  const jump = engine.readInput(); assert.ok(jump.buttons & JUMP); assert.ok(jump.buttons & ADS);
});

test("desktop hook cancels only bound gameplay keys; modifier keyup and blur cannot stick remapped controls", () => {
  const win = new EventTarget(), doc = new EventTarget(), canvas = new EventTarget(), i = input();
  Object.assign(doc, { defaultView: win, hidden: false, hasFocus: () => true });
  canvas.ownerDocument = doc; canvas.style = {};
  Object.assign(i, { el: canvas, unlock() {} });
  const runtime = { game: { state: "playing" }, input: i, ctx: { hud: { show() {} }, match: {} } };
  const b = new KeyBindings(); b.assign("forward", 0, "KeyI");
  installDesktopInput(runtime, b);
  const event = (code, rest = {}) => { const e = new Event("keydown", { cancelable: true }); Object.assign(e, { code, ...rest }); win.dispatchEvent(e); return e; };
  assert.equal(event("KeyI").defaultPrevented, true);
  assert.equal(event("KeyW").defaultPrevented, false);
  i.handleKeyboard(event("KeyI"), true); assert.ok(i.keys.has("KeyW"));
  i.handleKeyboard({ code: "KeyI", metaKey: true }, false); assert.equal(i.keys.size, 0);
  i.handleKeyboard(event("KeyI"), true); win.dispatchEvent(new Event("blur"));
  assert.equal(i.keys.size, 0); assert.equal(i.boundInput.held.size, 0); assert.equal(runtime.game.state, "paused");
  runtime.game.state = "playing";
  b.capturing = true; i.handleKeyboard(event("KeyI"), true); assert.equal(i.keys.size, 0);
});

test("room actions govern physical aliases and custom bindings without affecting other inputs", () => {
  const b = new KeyBindings(), i = input(), bound = new BoundInput(i, b);
  b.assign("grenade", 0, "KeyJ");
  setRoomActions(i, ["interact"]);
  for (const code of ["KeyJ", "KeyQ", "KeyB", "Digit3", "KeyX", "KeyH"]) bound.press(code);
  assert.deepEqual([...i.keys], ["KeyH"]);
  const native = input();
  new BoundInput(native, b).press("KeyJ");
  assert.deepEqual([...native.keys], ["KeyG"]);
  bound.release("KeyH");
  setRoomActions(i, ["grenade"]);
  bound.press("KeyH"); bound.press("KeyJ"); bound.press("KeyQ");
  assert.deepEqual([...i.keys], ["KeyG"]);
  bound.release("KeyJ"); bound.release("KeyQ");
  restoreNativeActions(i);
  bound.press("KeyB"); bound.press("KeyX");
  assert.deepEqual([...i.keys], ["KeyB", "KeyX"]);
});
