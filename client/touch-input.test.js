import { test } from "node:test";
import assert from "node:assert/strict";
import { TouchInput, stickVector } from "./touch-input.js";

function inputState() {
  return {
    keys: new Set(["KeyW", "Mouse0"]),
    down: new Set(["KeyW"]),
    mx: 7,
    my: -3,
    touchKeys: new Set(),
    touchDown: new Set(),
    touchUp: new Set(),
    touchForward: 0,
    touchRight: 0,
    touchMx: 0,
    touchMy: 0,
  };
}

test("stick has a dead zone, proportional speed and a unit circle limit", () => {
  assert.deepEqual(stickVector(2, -3, 40), { x: 0, y: 0, forward: 0, right: 0 });
  const slow = stickVector(0, -20, 40);
  assert.equal(slow.right, 0);
  assert.ok(Math.abs(slow.forward - 0.38 / 0.88) < 1e-12);
  const diagonal = stickVector(300, -400, 40);
  assert.ok(Math.abs(Math.hypot(diagonal.forward, diagonal.right) - 1) < 1e-12);
  assert.deepEqual([diagonal.x, diagonal.y], [24, -32]);
  assert.deepEqual(stickVector(10, 10, 0), { x: 0, y: 0, forward: 0, right: 0 });
});

test("a short tap retains its press edge until the game consumes the frame", () => {
  const input = inputState(), touch = new TouchInput(input);
  touch.press("Space");
  touch.release("Space");
  assert.equal(input.touchKeys.has("Space"), false);
  assert.equal(input.touchDown.has("Space"), true);
  assert.equal(input.touchUp.has("Space"), true);
});

test("releasing fire keeps independent aiming and physical key holds intact", () => {
  const input = inputState(), touch = new TouchInput(input);
  touch.press("Mouse0");
  touch.toggle("Mouse1");
  touch.release("Mouse0");
  assert.equal(input.touchKeys.has("Mouse1"), true);
  assert.equal(input.keys.has("Mouse0"), true);
  assert.equal(input.keys.has("KeyW"), true);
});

test("pause, cancellation and rotation discard all touch state but preserve keyboard and mouse", () => {
  const input = inputState(), touch = new TouchInput(input);
  touch.press("Mouse0");
  touch.toggle("ShiftLeft");
  touch.toggle("KeyC");
  touch.pulse("KeyG");
  touch.move(1, 1);
  touch.look(30, 20);
  touch.reset();
  assert.deepEqual([...input.touchKeys], []);
  assert.deepEqual([...input.touchDown], []);
  assert.deepEqual([...input.touchUp], []);
  assert.deepEqual([input.touchForward, input.touchRight, input.touchMx, input.touchMy], [0, 0, 0, 0]);
  assert.deepEqual([...input.keys], ["KeyW", "Mouse0"]);
  assert.deepEqual([...input.down], ["KeyW"]);
  assert.deepEqual([input.mx, input.my], [7, -3]);
});
