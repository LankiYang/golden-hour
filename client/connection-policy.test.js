import { test } from "node:test";
import assert from "node:assert/strict";
import { ReconnectPolicy, transportOrder } from "./connection-policy.js";
import { loadApiConfig } from "./api-config.js";

function clock(now) {
  const queue = [], delays = [];
  const policy = new ReconnectPolicy({
    now,
    schedule(fn, delay) { delays.push(delay); queue.push(fn); return fn; },
    cancel(fn) { queue.splice(queue.indexOf(fn), 1); },
  });
  return { policy, queue, delays };
}

test("recover a disconnected room at most four times and stop immediately on a rejected resume", async () => {
  const { policy, queue, delays } = clock();
  const errors = [];
  const offline = async () => { throw Error("offline"); };
  policy.retry(offline, message => errors.push(message));
  policy.retry(offline, message => errors.push(message));
  while (queue.length) await queue.shift()();
  assert.deepEqual(delays, [500, 1000, 2000, 4000]);
  assert.equal(errors.length, 1);
  policy.reset();
  policy.retry(async () => { throw Object.assign(Error("expired"), { application: true }); }, s => errors.push(s));
  await queue.shift()();
  assert.equal(errors.at(-1), "expired");
  assert.equal(queue.length, 0);
});

test("retry delays and handshakes share the same seat deadline, including a suspended tab", async () => {
  let now = 0, starts = 0, failures = 0;
  const { policy, queue } = clock(() => now);
  const budget = policy.remainingMs;
  assert.ok(budget + 6000 <= 20000);
  const offline = async () => { starts++; now = budget - 500; throw Error("offline"); };
  const failed = () => failures++;
  policy.retry(offline, failed);
  now = 500;
  await queue.shift()();
  assert.equal(failures, 1, "do not schedule the next 1s delay with only 500ms left");
  assert.equal(queue.length, 0);

  policy.reset();
  policy.retry(offline, failed);
  now += budget + 1;
  await queue.shift()();
  assert.equal(starts, 1, "a late callback must not start a stale handshake");
  assert.equal(failures, 2);
});

test("leaving cancels both scheduled and already running recovery attempts", async () => {
  const { policy, queue } = clock();
  let reject;
  const connect = () => new Promise((_, fail) => { reject = fail; });
  policy.retry(connect, assert.fail);
  policy.reset();
  assert.equal(queue.length, 0);
  policy.retry(connect, assert.fail);
  const task = queue.shift()();
  policy.reset();
  reject(Error("stale transport"));
  await task;
  assert.equal(queue.length, 0);
});

test("prefer the last socket for resume, respect WebRTC preference and require approved fallback origins", async () => {
  const config = await loadApiConfig(undefined, "https://game.invalid", async () => ({
    ok: true, json: async () => ({ rtc: { url: "/api/rtc" }, websocket: true }),
  }));
  const browser = { WebTransport() {}, WebSocket() {}, RTCPeerConnection() {} };
  assert.deepEqual(transportOrder(config, false, null, browser), ["webtransport", "webrtc", "websocket"]);
  assert.deepEqual(transportOrder(config, true, "websocket", browser), ["websocket", "webtransport", "webrtc"]);
  assert.deepEqual(transportOrder(config, true, "webrtc", browser), ["webrtc", "websocket", "webtransport"]);
  assert.deepEqual(transportOrder(config, true, "webtransport", browser), ["webtransport", "websocket", "webrtc"]);
  assert.deepEqual(transportOrder({ ...config }, true, "webrtc", browser), ["webrtc", "webtransport"]);
  assert.deepEqual(transportOrder(config, true, "websocket", { WebSocket() {} }), ["websocket"]);
  config.preferredTransport = "webrtc";
  assert.deepEqual(transportOrder(config, false, null, browser), ["webrtc", "websocket"]);
  assert.deepEqual(transportOrder({ ...config }, false, null, browser), ["webrtc"]);
});

test("browser timers run with their window as receiver", t => {
  let cancelled = false;
  t.mock.method(globalThis, "setTimeout", function () {
    assert.equal(this, globalThis);
    return 17;
  });
  t.mock.method(globalThis, "clearTimeout", function (timer) {
    assert.equal(this, globalThis);
    assert.equal(timer, 17);
    cancelled = true;
  });
  const policy = new ReconnectPolicy();
  policy.retry(assert.fail, assert.fail);
  policy.reset();
  assert.equal(cancelled, true);
});
