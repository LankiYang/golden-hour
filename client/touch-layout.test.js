import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTROL_DEFS, defaultLayout, normalizeLayout, controlRect, overlappingControls, readLayout, saveLayout, canStartLook, touchLookDelta, LAYOUT_KEY } from "./touch-layout.js";
import { TouchControls } from "./touch-controls.js";
import { TouchInput } from "./touch-input.js";

test("layouts survive storage and resizing, keeping complete hit boxes in the safe viewport", () => {
  const layout = defaultLayout();
  layout.controls.fire = { x: 0.98, y: 0.02, size: 118, opacity: 0.4 };
  layout.controls.stick.x = 0.2;
  layout.sensitivity = 1.75;
  const entries = new Map(), storage = { setItem: (k, v) => entries.set(k, v), getItem: k => entries.get(k) };
  assert.equal(saveLayout(storage, layout), true);
  assert.ok(entries.has(LAYOUT_KEY));
  for (const [width, height] of [[667, 375], [844, 390], [1024, 768], [1366, 1024]]) {
    const restored = readLayout(storage, width, height);
    assert.deepEqual(restored, layout);
    for (const item of Object.values(restored.controls)) {
      const rect = controlRect(item, width, height);
      assert.ok(rect.left >= 0 && rect.top >= 0);
      assert.ok(rect.left + rect.size <= width && rect.top + rect.size <= height);
      assert.ok(rect.size >= 44);
    }
  }
});

test("invalid or unavailable storage falls back without losing playable minimum hit sizes", () => {
  assert.deepEqual(readLayout({ getItem: () => "broken" }, 844, 390), defaultLayout());
  assert.deepEqual(readLayout({ getItem: () => { throw Error("denied"); } }, 844, 390), defaultLayout());
  assert.equal(saveLayout(null, defaultLayout()), false);
  assert.equal(saveLayout({ setItem: () => { throw Error("quota"); } }, defaultLayout()), false);
  const result = normalizeLayout({ version: 1, sensitivity: Infinity, controls: {
    fire: { size: 2, x: -2, y: Infinity, opacity: 0 }, stick: { size: 999 }, unknown: { size: 99 },
  } });
  assert.equal(result.sensitivity, 1);
  assert.equal(result.controls.fire.size, 44);
  assert.equal(result.controls.fire.x, 0);
  assert.equal(result.controls.fire.opacity, 0.25);
  assert.equal(result.controls.stick.size, 180);
  assert.equal(Object.keys(result.controls).length, CONTROL_DEFS.length);
  assert.deepEqual(normalizeLayout({ version: 999 }), defaultLayout());
});

test("look begins only on the right half and uses CSS-pixel sensitivity with slower ADS", () => {
  const bounds = { left: 24, width: 800 };
  assert.equal(canStartLook(423, bounds), false);
  assert.equal(canStartLook(424, bounds), true);
  assert.equal(canStartLook(700, bounds, true), false);
  assert.equal(canStartLook(825, bounds), false);
  assert.deepEqual(touchLookDelta(10, -5, 1), { x: 20, y: -10 });
  assert.deepEqual(touchLookDelta(10, -5, 2, true), { x: 26, y: -13 });
});

test("editor can warn about overlapping hit boxes before saving a relocated control", () => {
  const layout = defaultLayout();
  assert.deepEqual(overlappingControls(layout, "fire", 844, 390), []);
  layout.controls.fire.x = layout.controls.aim.x;
  layout.controls.fire.y = layout.controls.aim.y;
  assert.ok(overlappingControls(layout, "fire", 844, 390).includes("瞄准"));
});

function harness() {
  const element = (action, rect = { left: 0, top: 240, width: 112, height: 112 }) => ({
    dataset: action ? { action } : {}, disabled: false, capture: new Set(),
    closest() { return action ? this : null; }, contains(other) { return this === other; },
    hasAttribute() { return false; }, getBoundingClientRect: () => rect,
    setPointerCapture(id) { this.capture.add(id); }, hasPointerCapture(id) { return this.capture.has(id); },
    releasePointerCapture(id) { this.capture.delete(id); }, style: { setProperty() {} },
  });
  const controls = Object.create(TouchControls.prototype);
  Object.assign(controls, { enabled: true, portrait: false, interactive: true, online: false,
    pointers: new Map(), owners: new Map(), vector: {}, lookVector: {}, lookOwner: null,
    gyro: { reset() {} },
    layout: defaultLayout(), stick: element(), look: element(), buttons: new Map(),
    update() {}, viewport: () => ({ left: 0, width: 844, height: 390 }),
    gh: { debug: { player: { adsK: 0 }, ctx: { settings: { sens: 1, adsSens: 1 } } } },
  });
  const input = { keys: new Set(["KeyW"]), touchKeys: new Set(), touchDown: new Set(), touchUp: new Set(), touchMx: 0, touchMy: 0 };
  controls.state = new TouchInput(input);
  const event = (target, id, x, y = 200) => ({ target, pointerId: id, pointerType: "touch", clientX: x, clientY: y, preventDefault() {} });
  return { controls, input, element, event };
}

test("a movement pointer cannot turn, and a captured right-side gesture can cross the screen without jumping", () => {
  const { controls: c, input, event } = harness();
  c.pointerDown(event(c.look, 1, 300));
  assert.equal(c.pointers.size, 0);
  c.pointerDown(event(c.stick, 1, 56, 260));
  c.pointerMove(event(c.stick, 1, 85, 250));
  assert.equal(input.touchMx, 0);
  assert.ok(input.touchForward > 0);
  c.pointerDown(event(c.look, 2, 600));
  c.pointerMove(event(c.look, 2, 400));
  assert.equal(input.touchMx, -400);
  c.pointerDown(event(c.look, 3, 700));
  assert.equal(c.pointers.has(3), false);
  c.pointerEnd(event(c.look, 2, 400));
  assert.equal(c.lookOwner, null);
  assert.ok(input.touchForward > 0, "lifting look must not stop movement");
});

test("simultaneous fire and free-look own separate inputs and never double camera movement", () => {
  const { controls: c, input, element, event } = harness();
  const fire = element("fire");
  c.pointerDown(event(c.look, 1, 600));
  c.pointerDown(event(fire, 2, 750));
  assert.ok(input.touchKeys.has("Mouse0"));
  c.pointerMove(event(fire, 2, 760));
  assert.equal(input.touchMx, 0);
  c.pointerMove(event(c.look, 1, 610));
  assert.equal(input.touchMx, 20);
  c.pointerEnd(event(c.look, 1, 610));
  c.pointerMove(event(fire, 2, 765));
  assert.equal(input.touchMx, 30, "fire takes over from its last coordinate, without a jump");
  c.reset();
  assert.equal(input.touchKeys.size, 0);
  assert.equal(input.touchMx, 0);
  assert.equal(c.pointers.size, 0);
  assert.equal(c.lookOwner, null);
  assert.ok(input.keys.has("KeyW"));
});

test("a relocated left fire button can opt out of turning while the right half still aims", () => {
  const { controls: c, input, element, event } = harness();
  c.layout.fireLook = false;
  const fire = element("fire");
  c.pointerDown(event(fire, 1, 100));
  c.pointerMove(event(fire, 1, 150));
  assert.equal(input.touchMx, 0);
  assert.ok(input.touchKeys.has("Mouse0"));
  c.pointerDown(event(c.look, 2, 600));
  c.pointerMove(event(c.look, 2, 610));
  assert.equal(input.touchMx, 20);
  c.pointerEnd(event(fire, 1, 150));
  assert.equal(input.touchKeys.has("Mouse0"), false);
  assert.equal(c.lookOwner, 2);
});
