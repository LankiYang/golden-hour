import { test } from "node:test";
import assert from "node:assert/strict";
import { requestPointerLock } from "./pointer-lock.js";

function fixture() {
  const doc = new EventTarget();
  doc.pointerLockElement = null;
  const canvas = { ownerDocument: doc };
  const lock = () => {
    doc.pointerLockElement = canvas;
    doc.dispatchEvent(new Event("pointerlockchange"));
  };
  return { doc, canvas, lock };
}

test("Safari's void API completes only after the canvas owns pointer lock", async () => {
  const { canvas, lock } = fixture();
  let called = false, complete = false;
  canvas.requestPointerLock = () => { called = true; };
  const request = requestPointerLock(canvas).then(() => { complete = true; });
  assert.equal(called, true, "request stays within the caller's user gesture");
  await Promise.resolve();
  assert.equal(complete, false);
  lock();
  await request;
  assert.equal(complete, true);
});

test("Safari's event-only failure rejects, then an explicit retry can lock", async () => {
  const { doc, canvas, lock } = fixture();
  canvas.requestPointerLock = () => {};
  const failed = assert.rejects(requestPointerLock(canvas), /浏览器未允许/);
  doc.dispatchEvent(new Event("pointerlockerror"));
  await failed;
  canvas.requestPointerLock = lock;
  await requestPointerLock(canvas);
  assert.equal(doc.pointerLockElement, canvas);
});

test("fulfilled Promise with a different canvas locked is not success", async () => {
  const { doc, canvas } = fixture();
  canvas.requestPointerLock = () => Promise.resolve();
  const failed = assert.rejects(requestPointerLock(canvas, { timeoutMs: 10 }), /浏览器未允许/);
  doc.pointerLockElement = {};
  doc.dispatchEvent(new Event("pointerlockchange"));
  await failed;
});

test("Promise rejection and synchronous exceptions both surface as failures", async () => {
  for (const kind of ["promise", "throw"]) {
    const { canvas } = fixture();
    canvas.requestPointerLock = () => {
      if (kind === "throw") throw Error("denied");
      return Promise.reject(Error("denied"));
    };
    await assert.rejects(requestPointerLock(canvas), /denied/);
  }
});

test("cancellation cleans listeners and consumes a late rejected API Promise", async () => {
  const { doc, canvas, lock } = fixture();
  let rejectAPI;
  canvas.requestPointerLock = () => new Promise((_, reject) => { rejectAPI = reject; });
  const controller = new AbortController();
  const failed = assert.rejects(requestPointerLock(canvas, { signal: controller.signal }), { name: "AbortError" });
  controller.abort();
  await failed;
  rejectAPI(Error("late failure"));
  canvas.requestPointerLock = lock;
  await requestPointerLock(canvas);
  doc.dispatchEvent(new Event("pointerlockerror"));
});
