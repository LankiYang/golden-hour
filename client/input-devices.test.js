import { test } from "node:test";
import assert from "node:assert/strict";
import { InputDevices, INPUT_SETTINGS_KEY } from "./input-devices.js";
import { gamepadStick } from "./gamepad-controls.js";
import { BoundInput } from "./key-bindings.js";
import { TouchInput } from "./touch-input.js";
import { clearInputState } from "./desktop-input.js";

function harness({ mode = "gamepad", handheld = false } = {}) {
  const entries = new Map([[INPUT_SETTINGS_KEY, JSON.stringify({ mode })]]);
  const storage = { getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value) };
  const pad = { id: "Standard test pad", index: 0, connected: true, mapping: "standard", axes: [0,0,0,0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  let pads = [pad];
  const input = { lock() {}, enabled: true, keys: new Set(), down: new Set(), up: new Set(),
    touchKeys: new Set(), touchDown: new Set(), touchUp: new Set(), touchForward: 0, touchRight: 0, touchMx: 0, touchMy: 0 };
  const menu = [], gh = { G: { state: "playing" }, debug: { input, player: { alive: true }, ctx: {
    settings: { sens: 1 }, arsenal: { cur: 0 }, match: { state: "live" },
    hud: { show() {}, menus: { cb: { onResume() { gh.G.state = "playing"; } } } },
  } } };
  input.onLockChange = active => { if (!active) gh.G.state = "paused"; };
  input.held = code => input.enabled && (input.keys.has(code) || input.touchKeys.has(code));
  const manager = new InputDevices({ storage, handheld, getPads: () => pads });
  manager.bind(gh);
  const controller = manager.gamepad;
  controller.menu = action => menu.push(action);
  const button = (index, pressed) => { pad.buttons[index] = { pressed, value: pressed ? 1 : 0 }; };
  return { manager, controller, input, pad, gh, button, menu, entries, pads: value => { pads = value; } };
}

test("manual device choice survives reload and cannot be overwritten by touch, keyboard or controller activity", () => {
  const h = harness({ mode: "keyboard", handheld: true });
  h.manager.choose("touch");
  h.manager.choose("gamepad");
  assert.equal(h.manager.effective, "keyboard");
  h.manager.save({ mode: "touch" });
  h.manager.choose("keyboard");
  h.controller.poll(0);
  h.button(0, true);h.controller.poll(16);
  assert.equal(h.manager.effective, "touch");
  const restored = new InputDevices({ storage: { getItem: key => h.entries.get(key) } });
  assert.equal(restored.effective, "touch");
  h.manager.save({ mode: "auto" });
  h.manager.choose("keyboard");
  assert.equal(h.manager.effective, "keyboard");
  assert.equal(h.input.touchKeys.size, 0);
});

test("unavailable preference storage never blocks switching; corrupt values use safe defaults", () => {
  const manager = new InputDevices({ storage: { getItem: () => "broken", setItem() { throw Error("quota"); } } });
  assert.equal(manager.preferences.mode, "auto");
  assert.equal(manager.save({ mode: "gamepad", deadzone: Infinity, sensitivity: -99 }), false);
  assert.equal(manager.effective, "gamepad");
  assert.equal(manager.preferences.deadzone, .18);
  assert.equal(manager.preferences.sensitivity, .25);
});

test("standard pad movement, aim, fire, crouch, jump, melee and weapon switch reach native and online virtual inputs", () => {
  const h = harness();
  h.controller.poll(0);
  h.pad.axes = [1, -1, .7, -.6];
  for (const button of [0,1,2,5,6,7]) h.button(button, true);
  h.controller.poll(16);
  assert.ok(h.input.touchForward > 0 && h.input.touchRight > 0);
  assert.ok(Math.hypot(h.input.touchForward,h.input.touchRight) <= 1.00001);
  assert.ok(h.input.touchMx > 0 && h.input.touchMy < 0);
  for (const key of ["Space","KeyC","KeyR","KeyV","Mouse1","Mouse0"]) assert.ok(h.input.touchKeys.has(key), key);
  h.button(3,true);h.controller.poll(32);
  assert.ok(h.input.touchDown.has("Digit2"));
  h.pad.axes = [0,0,0,0];
  for (let i=0;i<17;i++) h.button(i,false);
  h.controller.poll(48);
  assert.equal(h.input.touchKeys.size,0);
  assert.equal(h.input.touchForward,0);
});

test("LB throws once in native and grenade-enabled solo training and stays available for defusal", () => {
  for (const [classes, modeId, expected] of [
    [[], "tdm", ["KeyG", "KeyX"]],
    [["online-session", "solo-grenades"], "tdm", ["KeyG"]],
    [["online-session"], "tdm", []],
    [["online-session"], "defusal", ["KeyH"]],
  ]) {
    const { controller, button, input } = harness();
    controller.doc = { body: { classList: { contains: name => classes.includes(name) }, dataset: { modeId } } };
    controller.poll(0);
    button(4, true);
    button(13, true);
    controller.poll(16);
    assert.deepEqual([...input.touchDown], expected);
    input.touchDown.clear();
    controller.poll(32);
    assert.equal(input.touchDown.size, 0);
  }
});

test("stick deadzone rejects drift, and look speed stays consistent at 10/30/60/120 Hz", () => {
  assert.deepEqual(gamepadStick(.05,-.04,.18),{x:0,y:0});
  assert.deepEqual(gamepadStick(NaN,Infinity,.18),{x:0,y:0});
  const totals=[];
  for (const fps of [10,30,60,120]) {
    const h=harness();h.controller.poll(0);h.pad.axes[2]=1;
    for(let frame=1;frame<=fps;frame++) h.controller.poll(frame*1000/fps);
    totals.push(h.input.touchMx);
  }
  assert.ok(Math.max(...totals)-Math.min(...totals)<1e-6);
});

test("disconnect and resumed held triggers cannot leave fire/movement stuck or shoot without a fresh neutral", () => {
  const h=harness();h.controller.poll(0);h.button(7,true);h.pad.axes[1]=-1;h.controller.poll(16);
  assert.ok(h.input.touchKeys.has("Mouse0"));
  h.pads([]);h.controller.poll(32);
  assert.equal(h.gh.G.state,"paused");
  assert.equal(h.input.touchKeys.size,0);assert.equal(h.input.touchForward,0);
  h.pads([h.pad]);h.controller.poll(48);
  h.gh.G.state="playing";h.manager.activate();h.controller.poll(64);
  assert.equal(h.input.touchKeys.size,0);
  h.button(7,false);h.pad.axes[1]=0;h.controller.poll(80);
  h.button(7,true);h.controller.poll(96);
  assert.ok(h.input.touchKeys.has("Mouse0"));
  h.controller.suspend();
  assert.equal(h.gh.G.state,"paused");assert.equal(h.input.touchKeys.size,0);
});

test("pad menus consume button edges once, repeat navigation and keep game actions empty", () => {
  const h=harness();h.gh.G.state="menu";h.controller.poll(0);
  h.button(0,true);h.controller.poll(16);h.controller.poll(32);
  h.button(0,false);h.button(13,true);h.controller.poll(48);h.controller.poll(100);h.controller.poll(448);
  h.button(13,false);h.button(1,true);h.controller.poll(470);
  assert.deepEqual(h.menu,["confirm","down","down","back"]);
  assert.equal(h.input.touchKeys.size,0);assert.equal(h.input.touchDown.size,0);
});

test("inactive and unmapped gamepads do not overwrite touch controls", () => {
  const h=harness({mode:"touch"});h.input.touchKeys.add("Mouse0");h.input.touchForward=.8;
  h.controller.poll(0);h.button(7,true);h.controller.poll(16);
  assert.ok(h.input.touchKeys.has("Mouse0"));assert.equal(h.input.touchForward,.8);
  h.pad.mapping="";h.controller.poll(32);
  assert.ok(h.input.touchKeys.has("Mouse0"));assert.equal(h.manager.effective,"touch");
});

test("aim settings preserve each device's defaults and saved choices", () => {
  const { manager, entries } = harness({ mode: "keyboard" });
  assert.deepEqual(manager.preferences.aim, {
    keyboard: { mode: "hold", auto: false }, touch: { mode: "toggle", auto: false },
    gamepad: { mode: "hold", auto: false },
  });
  manager.save({ aim: { ...manager.preferences.aim, touch: { mode: "hold", auto: true } } });
  const restored = new InputDevices({ storage: { getItem: key => entries.get(key) } });
  assert.deepEqual(restored.preferences.aim.touch, { mode: "hold", auto: true });
  assert.deepEqual(restored.preferences.aim.keyboard, { mode: "hold", auto: false });
});

test("remapped keyboard fire requests ADS independently of a manual toggle", () => {
  const { manager, input, gh } = harness({ mode: "keyboard" });
  manager.keyBindings.assign("ads", 0, "KeyI");
  manager.keyBindings.assign("fire", 0, "KeyJ");
  manager.save({ aim: { ...manager.preferences.aim, keyboard: { mode: "toggle", auto: true } } });
  const keyboard = new BoundInput(input, manager.keyBindings);
  keyboard.press("KeyI"); keyboard.release("KeyI");
  assert.ok(input.held("Mouse1"));
  keyboard.press("KeyJ"); keyboard.release("KeyJ"); input.down.clear();
  assert.ok(input.aim.requested(), "releasing fire leaves the manual latch enabled");
  keyboard.press("KeyI"); keyboard.release("KeyI");
  assert.equal(input.held("Mouse1"), false);
  keyboard.press("KeyJ");
  assert.ok(input.aim.requested());
  keyboard.release("KeyJ"); input.down.clear();
  assert.equal(input.aim.requested(), false);
  keyboard.press("KeyI"); keyboard.release("KeyI");
  gh.debug.player.alive = false;
  input.aim.endFrame();
  gh.debug.player.alive = true;
  assert.equal(input.aim.requested(), false);
});

test("touch supports momentary hold, tap toggle and clearing ADS on pause", () => {
  const { manager, input } = harness({ mode: "touch" });
  const touch = new TouchInput(input);
  touch.pulse("Mouse1");
  assert.ok(input.held("Mouse1"));
  touch.pulse("Mouse1");
  assert.equal(input.held("Mouse1"), false);
  manager.save({ aim: { ...manager.preferences.aim, touch: { mode: "hold", auto: false } } });
  touch.press("Mouse1");
  assert.ok(input.held("Mouse1"));
  touch.release("Mouse1");
  assert.equal(input.held("Mouse1"), false);
  touch.press("Mouse1");
  clearInputState(input);
  assert.equal(input.held("Mouse1"), false);
});

test("gamepad LT toggles manual ADS and RT aims only for the duration of fire", () => {
  const { manager, controller, input, button } = harness();
  manager.save({ aim: { ...manager.preferences.aim, gamepad: { mode: "toggle", auto: true } } });
  controller.poll(0);
  button(6, true); controller.poll(16);
  button(6, false); controller.poll(32);
  assert.equal(input.aim.requested(), true);
  button(6, true); controller.poll(48);
  button(6, false); controller.poll(64);
  assert.equal(input.aim.requested(), false);
  button(7, true); controller.poll(80);
  assert.equal(input.aim.requested(), true);
  input.touchDown.clear();
  button(7, false); controller.poll(96);
  assert.equal(input.aim.requested(), false);
});
