import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, decodeCosmeticEvent, decodeSnapshot } from "./net.js";
import { loadApiConfig } from "./api-config.js";
import { World, motion, SPRINT, CROUCH, SLIDE } from "./simulation.js";

test("reject malformed, truncated, future-version and nonfinite snapshots", () => {
  assert.equal(decodeSnapshot(new Uint8Array(12)), null);
  const b = new Uint8Array(88),
    v = new DataView(b.buffer);
  v.setUint16(0, 0x4748, true);
  v.setUint8(2, 1);
  v.setUint8(3, 2);
  v.setUint8(13, 1);
  assert.equal(decodeSnapshot(b).players.length, 1);
  assert.equal(decodeSnapshot(b.subarray(0, 87)), null);
  v.setFloat32(32, NaN, true);
  assert.equal(decodeSnapshot(b), null);
  v.setFloat32(32, 0, true);
  v.setUint8(2, 2);
  assert.equal(decodeSnapshot(b), null);
});
test("decode authoritative flags, sequence, weapons and countdown", () => {
  const b = new Uint8Array(88),
    v = new DataView(b.buffer);
  v.setUint16(0, 0x4748, true);
  v.setUint8(2, 1);
  v.setUint8(3, 2);
  v.setUint8(13, 1);
  v.setUint8(12, 1);
  v.setUint32(18, 3000, true);
  v.setUint32(24, 42, true);
  v.setUint32(28, 99, true);
  v.setFloat32(32, -12.5, true);
  v.setUint8(81, 1 | 2 | 8 | 64 | 128);
  v.setUint8(82, 2);
  v.setUint8(83, 40);
  v.setUint16(86, 250, true);
  const s = decodeSnapshot(b);
  assert.equal(s.phase, "countdown");
  assert.equal(s.remaining, 3000);
  assert.equal(s.players[0].id, 42);
  assert.equal(s.players[0].ack, 99);
  assert.equal(s.players[0].x, -12.5);
  assert.equal(s.players[0].weapon, "shotgun");
  assert.ok(s.players[0].crouch);
  assert.ok(s.players[0].connected);
  assert.ok(s.players[0].bot);
  assert.equal(s.players[0].sliding, true);
  assert.equal(s.players[0].slideCooldown, 0.4);
  assert.equal(s.players[0].slideTime, 0.25);
});
test("decode disposable remote shot packets without accepting malformed combat events", () => {
  const b = new Uint8Array(36), v = new DataView(b.buffer);
  v.setUint16(0, 0x4748, true);
  v.setUint8(2, 1); v.setUint8(3, 3); v.setUint32(4, 42, true); v.setUint8(8, 1);
  [1, 1.62, -3, 0, 0, -1].forEach((value, index) => v.setFloat32(12 + index * 4, value, true));
  const event = decodeCosmeticEvent(b);
  assert.deepEqual({ ...event, y: 1.62 }, { type: "shot", id: 42, weapon: "smg",
    x: 1, y: 1.62, z: -3, dx: 0, dy: 0, dz: -1 });
  assert.ok(Math.abs(event.y - 1.62) < 1e-6);
  v.setFloat32(12, NaN, true);
  assert.equal(decodeCosmeticEvent(b), null);
  assert.equal(decodeCosmeticEvent(b.subarray(0, 35)), null);
});
test("optional shot acknowledgements do not change legacy snapshot decoding", () => {
  const b = new Uint8Array(92), v = new DataView(b.buffer);
  v.setUint16(0, 0x4748, true);
  v.setUint8(2, 1); v.setUint8(3, 4); v.setUint8(13, 1);
  v.setUint32(88, 0x01234567, true);
  assert.equal(decodeSnapshot(b).players[0].shotAck, 0x01234567);
  assert.equal(decodeSnapshot(b.subarray(0, 88)), null);
  v.setUint8(3, 2);
  assert.equal(decodeSnapshot(b.subarray(0, 88)).players[0].shotAck, undefined);
});
test("disposable shot datagrams reach the event lane without advancing snapshot state", async () => {
  const b = new Uint8Array(36), v = new DataView(b.buffer);
  v.setUint16(0, 0x4748, true); v.setUint8(2, 1); v.setUint8(3, 3); v.setUint32(4, 9, true);
  [0, 1.6, -2, 0, 0, -1].forEach((value, index) => v.setFloat32(12 + index * 4, value, true));
  const connection = new Connection();
  connection.generation = 1; connection.intentional = true;
  const events = [];
  connection.addEventListener("event", ({ detail }) => events.push(detail));
  const readable = new ReadableStream({ start(controller) { controller.enqueue(b); controller.close(); } });

  await connection.readSnapshots(readable, 1);

  assert.equal(events.length, 1);
  assert.equal(events[0].type, "shot");
  assert.equal(events[0].id, 9);
  assert.equal(connection.latestTick, 0);
});
test("decode the appended M200 weapon index", () => {
  const bytes = new Uint8Array(88), view = new DataView(bytes.buffer);
  view.setUint16(0, 0x4748, true);
  view.setUint8(2, 1);
  view.setUint8(3, 2);
  view.setUint8(13, 1);
  view.setUint8(82, 4);
  assert.equal(decodeSnapshot(bytes).players[0].weapon, "m200");
});
const floor = { min: [-100, -1, -100], max: [100, 0, 100] };
test("client prediction matches Go fixed-step conformance trace", () => {
  const w = new World([floor]),
    m = motion({ x: 0, y: 0.01, z: 0 });
  for (let i = 0; i < 120; i++)
    w.move(m, { forward: 1, right: 0, yaw: 0, buttons: 0 });
  assert.ok(Math.abs(m.z - -8.943333333333333) < 1e-9);
  assert.equal(m.y, 0);
});
test("sprint plus a crouch press enters slide, then respects its hold cutoff and cooldown", () => {
  const w = new World([floor]),
    m = motion({ x: 0, y: 0.01, z: 0 }),
    sprint = { forward: 1, right: 0, yaw: 0, buttons: SPRINT };
  for (let i = 0; i < 20; i++) w.move(m, sprint);
  assert.ok(Math.hypot(m.vx, m.vz) > 5.2);

  w.move(m, { ...sprint, buttons: SPRINT | CROUCH | SLIDE });
  assert.equal(m.sliding, true);
  assert.ok(Math.hypot(m.vx, m.vz) > 8.5);
  for (let i = 0; i < 20; i++) w.move(m, { ...sprint, buttons: SPRINT | CROUCH | SLIDE });
  assert.equal(m.sliding, false);
  assert.equal(m.crouch, true);
  assert.ok(m.slideCooldown > 0);

  w.move(m, { ...sprint, buttons: SPRINT | SLIDE });
  assert.equal(m.sliding, false, "a repeated slide request cannot bypass cooldown");
});
test("another crouch edge cannot restart a slide already in progress", () => {
  const w = new World([floor]),
    m = motion({ x: 0, y: 0.01, z: 0 }),
    sprint = { forward: 1, right: 0, yaw: 0, buttons: SPRINT };
  for (let i = 0; i < 20; i++) w.move(m, sprint);
  w.move(m, { ...sprint, buttons: SPRINT | SLIDE });
  const initialSlideTime = m.slideTime;
  w.move(m, sprint);
  w.move(m, { ...sprint, buttons: SPRINT | SLIDE });
  assert.equal(m.sliding, true);
  assert.ok(m.slideTime > initialSlideTime, "the second press must not reset slide momentum");
});
test("a sprint slide request waits for speed without converting into crouch", () => {
  const w = new World([floor]),
    m = motion({ x: 0, y: 0.01, z: 0, vz: -3 }),
    request = { forward: 1, right: 0, yaw: 0, buttons: SPRINT | CROUCH | SLIDE };
  w.move(m, request);
  assert.equal(m.sliding, false);
  assert.equal(m.crouch, false, "keep the request eligible while sprint speed builds");
  for (let i = 0; i < 10 && !m.sliding; i++) w.move(m, request);
  assert.equal(m.sliding, true, "the held request should trigger when speed crosses the threshold");
});
test("prediction stops at walls and normalizes diagonal movement", () => {
  const w = new World([floor, { min: [-2, 0, -4], max: [2, 3, -3] }]),
    m = motion({ x: 0, y: 0.01, z: 0 });
  for (let i = 0; i < 120; i++)
    w.move(m, { forward: 1, right: 0, yaw: 0, buttons: 0 });
  assert.ok(m.z >= -2.681);
  const a = motion({ x: 0, y: 0.01, z: 0 }),
    b = motion(a),
    open = new World([floor]);
  for (let i = 0; i < 60; i++) {
    open.move(a, { forward: 1, right: 0, yaw: 0, buttons: 0 });
    open.move(b, { forward: 1, right: 1, yaw: 0, buttons: 0 });
  }
  assert.ok(Math.abs(Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)) < 1e-9);
});

test("map-specific bounds clamp predicted movement to the selected room world", () => {
  const world = new World([floor], { minX: -4, maxX: 4, minZ: -3, maxZ: 3 });
  const player = motion({ x: 0, y: 0.01, z: 0 });
  for (let i = 0; i < 120; i++) world.move(player, { forward: 1, right: 0, yaw: 0, buttons: 0 });
  assert.ok(player.z >= -3 && player.z <= 3);
  assert.ok(player.x >= -4 && player.x <= 4);
});

const transportGlobals = new WeakMap();
function mockTransport(t, { ready, open, write, inputWrite, close, modernDatagrams = false } = {}) {
  const transports = [];
  class Transport {
    constructor() {
      transports.push(this);
      this.ready = ready ? ready(this) : Promise.resolve();
      this.closed = new Promise((resolve) => { this.finish = resolve; });
      this.stream = {
        readable: new ReadableStream({ start: (c) => { this.events = c; } }),
        writable: new WritableStream({
          write: (bytes) => {
            const event = JSON.parse(new TextDecoder().decode(bytes));
            if (write) return write(this, event);
            if (event.type === "hello") this.event({ type: "welcome", id: 7, room: "ABCD1234", resume: "test-session" });
            if (event.type === "leave") this.event({ type: "left" });
          },
        }),
      };
      this.datagrams = {
        readable: new ReadableStream({ start: (c) => { this.snapshots = c; } }),
      };
      const outgoing = new WritableStream({ write: (bytes) => {
        this.inputPacket = Uint8Array.from(bytes);
        return inputWrite?.(this, bytes);
      } });
      if (modernDatagrams) this.datagrams.createWritable = () => outgoing;
      else this.datagrams.writable = outgoing;
    }
    event(value) { this.events.enqueue(new TextEncoder().encode(JSON.stringify(value) + "\n")); }
    createBidirectionalStream() { return open ? open(this) : Promise.resolve(this.stream); }
    close() {
      this.didClose = true;
      this.events.close();
      this.snapshots.close();
      this.finish();
      close?.();
    }
  }
  if (!transportGlobals.has(t)) {
    const original = new Map(["WebTransport", "isSecureContext"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    transportGlobals.set(t, original);
    t.after(() => {
      for (const [key, descriptor] of original)
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
    });
  }
  for (const [key, value] of [["WebTransport", Transport], ["isSecureContext", true]]) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  return transports;
}
const hello = { name: "test", create: true };
const config = { url: "https://localhost:8443/connect" };
function playerFrame(id, tick = 1) {
  const bytes = new Uint8Array(88), view = new DataView(bytes.buffer);
  bytes.set([0x48, 0x47, 1, 2]);
  view.setUint32(4, tick, true);
  bytes[13] = 1;
  view.setUint32(24, id, true);
  return bytes;
}

test("a resume welcome without local snapshots cannot replenish the retry budget", { timeout: 2000 }, async t => {
  const transports = mockTransport(t, { write(transport, command) {
    if (command.type !== "hello") return;
    transport.event({ type: "welcome", id: 7, room: "ABCD1234", resume: "keep-seat" });
    transport.snapshots.enqueue(playerFrame(command.resume ? 99 : 7));
  } });
  const connection = new Connection({ snapshotTimeoutMs: 20 });
  t.after(() => connection.leave());
  connection.recovery.delays = [0, 0];
  const stopped = new Promise(resolve => connection.addEventListener("disconnected", resolve, { once: true }));
  await connection.connect(hello, config);
  connection.fail(connection.generation);
  await stopped;
  assert.equal(connection.metrics.snapshots, 1);
  assert.equal(transports.length, 3);
  assert.ok(transports.every(transport => transport.didClose));
  assert.equal(connection.writer, null);
  assert.equal(connection.recovery.timer, null);
});

test("a failed UDP resume reserves time for socket fallback within the same deadline", async t => {
  mockTransport(t);
  const approved = await loadApiConfig(undefined, "https://test.invalid", async () => ({
    ok: true, json: async () => ({ ...config, websocket: true }),
  }));
  const socket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: class {} });
  t.after(() => socket ? Object.defineProperty(globalThis, "WebSocket", socket) : delete globalThis.WebSocket);
  const connection = new Connection();
  const attempts = [], retries = [];
  let now = 0;
  connection.recovery.now = () => now;
  connection.recovery.schedule = (fn, delay) => { retries.push(fn); now += delay; return fn; };
  connection.config = approved;
  connection.hello = { resume: "keep-seat" };
  connection.metrics.transport = "webtransport";
  connection.intentional = false;
  connection.connectAttempt = async (message, config, kind, { timeoutMs }) => {
    assert.equal(message.resume, "keep-seat");
    attempts.push({ kind, at: now, timeoutMs });
    now += timeoutMs;
    connection.generation += 2;
    throw Error("timeout");
  };
  const failures = [];
  connection.addEventListener("disconnected", e => failures.push(e.detail));
  connection.reconnect(0);
  await retries.shift()();
  assert.deepEqual(attempts.map(a => a.kind), ["webtransport", "websocket"]);
  assert.ok(attempts[1].timeoutMs > 0 && attempts[1].at < 12000);
  assert.ok(now + 6000 <= 20000);
  assert.equal(failures.length, 1);
  assert.equal(retries.length, 0);
});

test("resuming waits for this seat before announcing success and leave cancels the wait", async t => {
  const transports = mockTransport(t);
  const connection = new Connection();
  const statuses = [];
  connection.addEventListener("status", e => statuses.push(e.detail));
  await connection.connect(hello, config);
  const retries = [];
  connection.recovery.schedule = fn => { retries.push(fn); return fn; };
  connection.fail(connection.generation);
  const first = retries.shift()();
  await new Promise(resolve => setImmediate(resolve));
  transports[1].snapshots.enqueue(playerFrame(9, 10));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(connection.recovery.attempt, 1);
  assert.equal(connection.latestTick, 0);
  assert.notEqual(statuses.at(-1), "已连接");
  transports[1].snapshots.enqueue(playerFrame(7));
  await first;
  assert.equal(statuses.at(-1), "已连接");
  assert.equal(connection.recovery.attempt, 0);
  assert.equal(connection.latestTick, 1);

  connection.fail(connection.generation);
  const second = retries.shift()();
  await new Promise(resolve => setImmediate(resolve));
  await connection.leave();
  await second;
  assert.equal(connection.writer, null);
  assert.equal(connection.recovery.timer, null);
  assert.equal(retries.length, 0);
  assert.equal(statuses.filter(s => s === "已连接").length, 2);
});

test("scene-synced recovery waits for both a fresh room and a local snapshot in either order", async t => {
  const transports = mockTransport(t);
  const connection = new Connection();
  t.after(() => connection.leave());
  const retries = [], recovered = [];
  connection.recovery.schedule = fn => { retries.push(fn); return fn; };
  connection.addEventListener("recovered", () => recovered.push(connection.generation));
  await connection.connect({ ...hello, sceneSync: true }, config);
  for (const roomFirst of [true, false]) {
    connection.fail(connection.generation);
    const retry = retries.shift()();
    await new Promise(resolve => setImmediate(resolve));
    const transport = transports.at(-1);
    const room = () => transport.event({ type: "room", room: "ABCD1234", host: 7 });
    const snapshot = () => transport.snapshots.enqueue(playerFrame(7));
    const [first, second] = roomFirst ? [room, snapshot] : [snapshot, room];
    first();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(connection.writer);
    assert.equal(recovered.includes(connection.generation), false);
    second();
    await retry;
    assert.equal(recovered.at(-1), connection.generation);
  }
  assert.equal(recovered.length, 2);
});

test("a missing room after resume expires even when snapshots are arriving", { timeout: 2000 }, async t => {
  mockTransport(t, { write(transport, command) {
    if (command.type !== "hello") return;
    transport.event({ type: "welcome", id: 7, room: "ABCD1234", resume: "keep-seat" });
    if (command.resume) transport.snapshots.enqueue(playerFrame(7));
  } });
  const connection = new Connection({ snapshotTimeoutMs: 20 });
  t.after(() => connection.leave());
  const retries = [], transitions = [];
  connection.recovery.delays = [0];
  connection.recovery.schedule = fn => { retries.push(fn); return fn; };
  for (const name of ["interrupted", "recovered", "disconnected"])
    connection.addEventListener(name, () => transitions.push(name));
  await connection.connect({ ...hello, sceneSync: true }, config);
  connection.fail(connection.generation);
  await retries.shift()();
  assert.equal(connection.metrics.snapshots, 1);
  assert.deepEqual(transitions, ["interrupted", "disconnected"]);
  assert.equal(connection.writer, null);
});

test("quick welcome pins reconnect to the accepted room; expired resume cannot rematch", async (t) => {
  const hellos = [];
  const transports = mockTransport(t, {
    write: (transport, event) => {
      if (event.type === "hello") {
        hellos.push(event);
        transport.event(event.resume
          ? { type: "error", message: "恢复凭证已过期" }
          : { type: "welcome", id: 7, room: "ABCD1234", resume: "test-session" });
      }
      if (event.type === "leave") transport.event({ type: "left" });
    },
  });
  const connection = new Connection();
  await connection.connect({ name: "test", quick: true }, config);
  assert.equal(connection.hello.quick, false);
  assert.equal(connection.hello.create, false);
  assert.equal(connection.hello.room, "ABCD1234");
  assert.equal(connection.hello.resume, "test-session");
  await assert.rejects(connection.connect(connection.hello, { ...config, compactSnapshots: true }), error => error.application && /过期/.test(error.message));
  assert.deepEqual(hellos, [
    { name: "test", quick: true, weaponProtocol: 3, type: "hello", cosmeticDatagrams: true, shotAcks: true, compactSnapshots: false },
    { name: "test", quick: false, create: false, room: "ABCD1234", resume: "test-session", weaponProtocol: 3, type: "hello", cosmeticDatagrams: true, shotAcks: true, compactSnapshots: true },
  ]);
  assert.equal(transports.length, 2);
  transports[0].close();
  await connection.leave();
});

for (const stage of ["TLS", "stream creation", "hello write", "welcome"]) {
  test(`connection deadline also bounds ${stage} and permits retry`, { timeout: 2000 }, async (t) => {
    const pending = () => new Promise(() => {});
    const transports = mockTransport(t, {
      ready: stage === "TLS" ? pending : undefined,
      open: stage === "stream creation" ? pending : undefined,
      write: ["hello write", "welcome"].includes(stage) ? () => stage === "hello write" ? pending() : undefined : undefined,
    });
    const connection = new Connection({ connectTimeoutMs: 20, leaveTimeoutMs: 20 });
    await assert.rejects(connection.connect(hello, config), /连接超时/);
    assert.ok(transports[0].didClose);
    assert.equal(connection.writer, null);
    assert.equal(connection.handshake, null);
    await connection.leave();
    mockTransport(t);
    await connection.connect(hello, config);
    assert.equal(connection.id, 7);
    await connection.leave();
    assert.equal(connection.writer, null);
  });
}

test("leaving cannot hang behind a stalled write or a throwing browser close", { timeout: 2000 }, async (t) => {
  const transports = mockTransport(t, {
    write: (transport, event) => {
      if (event.type === "hello") transport.event({ type: "welcome", id: 7 });
      else return new Promise(() => {});
    },
    close: () => { throw Error("already closed"); },
  });
  const connection = new Connection({ connectTimeoutMs: 100, leaveTimeoutMs: 20 });
  await connection.connect(hello, config);
  connection.send({ type: "equip" });
  await connection.leave();
  assert.ok(transports[0].didClose);
  assert.equal(connection.writer, null);
  assert.equal(connection.datagrams, null);
  assert.equal(connection.hello, null);
});

test("a stream resolving after timeout cannot restore a failed session", { timeout: 2000 }, async (t) => {
  let finish;
  const transports = mockTransport(t, { open: () => new Promise((resolve) => { finish = resolve; }) });
  const connection = new Connection({ connectTimeoutMs: 20 });
  await assert.rejects(connection.connect(hello, config), /连接超时/);
  finish(transports[0].stream);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(connection.writer, null);
  assert.equal(connection.transport, null);
});

test("browsers with no transport in common with an older server fail before connecting", async (t) => {
  const transports = mockTransport(t);
  Object.defineProperty(globalThis, "WebTransport", { configurable: true, value: undefined });
  const connection = new Connection();
  await assert.rejects(connection.connect(hello, config), /没有可用的联机协议/);
  assert.equal(transports.length, 0);
});

test("Safari datagram streams send inputs and decode ArrayBuffer snapshots", async (t) => {
  const transports = mockTransport(t, { modernDatagrams: true });
  const connection = new Connection();
  await connection.connect(hello, config);
  await connection.input({ seq: 1, forward: 1 });
  assert.equal(transports[0].inputPacket.byteLength, 25);
  const packet = new Uint8Array(88), view = new DataView(packet.buffer);
  view.setUint16(0, 0x4748, true);
  view.setUint8(2, 1);
  view.setUint8(3, 2);
  view.setUint32(4, 1, true);
  view.setUint8(13, 1);
  view.setUint32(24, 7, true);
  view.setUint32(28, 1, true);
  transports[0].snapshots.enqueue(packet.buffer);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(connection.metrics.snapshots, 1);
  assert.equal(connection.metrics.snapshotBytes, 88);
  assert.equal(connection.metrics.ack, 1);
  await connection.leave();
});

test("stalled reliable writes bound queued commands and release them on timeout", async (t) => {
  const transports = mockTransport(t, { write(transport, event) {
    if (event.type === "hello") transport.event({ type: "welcome", id: 7, room: "ABCD1234", resume: "test-session" });
    else return new Promise(() => {});
  } });
  const connection = new Connection({ writeTimeoutMs: 20, leaveTimeoutMs: 20 });
  connection.reconnect = () => {};
  await connection.connect(hello, config);
  const queue = connection.sendQueue;
  const commands = Array.from({ length: 200 }, () => connection.send({ type: "shot" }));
  assert.ok(queue.count <= 128);
  assert.ok(queue.bytes <= 65536);
  const results = await Promise.allSettled(commands);
  assert.ok(results.some(result => result.status === "rejected"));
  assert.equal(queue.count, 0);
  assert.equal(queue.bytes, 0);
  assert.ok(transports[0].didClose);
  await connection.leave();
});

test("a single stalled reliable write times out and closes its transport", async (t) => {
  const transports = mockTransport(t, { write(transport, event) {
    if (event.type === "hello") transport.event({ type: "welcome", id: 7, room: "ABCD1234", resume: "test-session" });
    else return new Promise(() => {});
  } });
  const connection = new Connection({ writeTimeoutMs: 20 });
  connection.reconnect = () => {};
  await connection.connect(hello, config);
  await assert.rejects(connection.send({ type: "shot" }), /发送超时/);
  assert.ok(transports[0].didClose);
  assert.equal(connection.sendQueue.count, 0);
  await connection.leave();
});

test("a busy datagram lane coalesces movement and sends a final neutral pause input", async t => {
  const packets = [];
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  mockTransport(t, { inputWrite: async (_, bytes) => {
    await wait;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    packets.push([view.getUint32(4, true), view.getFloat32(8, true), view.getUint8(24)]);
  } });
  const connection = new Connection();
  await connection.connect(hello, config);
  const first = connection.input({ seq: 1, forward: 1, buttons: SPRINT });
  await connection.input({ seq: 2, forward: -1 });
  await connection.input({ seq: 3, forward: 0, buttons: 0 });
  release();
  await first;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(packets, [[1, 1, SPRINT], [3, 0, 0]]);
  assert.equal(connection.metrics.inputDropped, 1);
  assert.equal(connection.metrics.inputPackets, 2);
  await connection.leave();
});

test("a hung datagram write cannot freeze inputs or mutate packets after reconnect", async (t) => {
  const writes = [];
  mockTransport(t, { inputWrite(_transport, bytes) {
    return new Promise(resolve => writes.push({ bytes, resolve }));
  } });
  const connection = new Connection();
  await connection.connect(hello, config);
  const oldInput = connection.input({ seq: 1, forward: 1 });
  await connection.input({ seq: 2, forward: 0 });
  await new Promise(resolve => setImmediate(resolve));
  await connection.leave();
  await connection.connect(hello, config);
  const newInput = connection.input({ seq: 2, forward: -1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 2, "the new transport must send while the old write is stalled");
  assert.equal(new DataView(writes[0].bytes.buffer).getUint32(4, true), 1);
  writes[0].resolve();
  await oldInput;
  await connection.input({ seq: 3 });
  assert.equal(writes.length, 2, "the old completion cannot unlock the new transport's in-flight buffer");
  writes[1].resolve();
  await newInput;
  assert.equal(connection.metrics.inputPackets, 1);
  await connection.leave();
});

test("malformed reliable events close the failed transport instead of leaving snapshots connected", async (t) => {
  const transports = mockTransport(t);
  const connection = new Connection();
  connection.reconnect = () => {};
  await connection.connect(hello, config);
  transports[0].events.enqueue(new TextEncoder().encode("{broken}\n"));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(transports[0].didClose);
  assert.equal(connection.writer, null);
  await connection.leave();
});

test("EOF on either receive lane closes the session for recovery", async (t) => {
  for (const lane of ["events", "snapshots"]) {
    const transports = mockTransport(t);
    const connection = new Connection();
    let recoveries = 0;
    connection.reconnect = () => { recoveries++; };
    await connection.connect(hello, config);
    // Keep close idempotent when one underlying lane has already reached EOF.
    transports[0].close = () => { transports[0].didClose = true; transports[0].finish(); };
    transports[0][lane].close();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(transports[0].didClose);
    assert.equal(recoveries, 1);
    assert.equal(connection.writer, null);
    await connection.leave();
    const other = lane === "events" ? "snapshots" : "events";
    transports[0][other].close();
  }
});

test("snapshot silence recovers once even if the transport remains open", async t => {
  const transports = mockTransport(t);
  const connection = new Connection({ snapshotTimeoutMs: 20 });
  let recoveries = 0;
  connection.reconnect = () => { recoveries++; };
  await connection.connect(hello, config);
  await new Promise(resolve => setTimeout(resolve, 65));
  assert.equal(recoveries, 1);
  assert.ok(transports[0].didClose);
  assert.equal(connection.writer, null);
  assert.ok(connection.metrics.snapshotAgeMs >= 20);
  await connection.leave();
});

test("a stalled datagram lane times out even while the reliable session stays open", async t => {
  mockTransport(t, { inputWrite: () => new Promise(() => {}) });
  const connection = new Connection({ writeTimeoutMs: 20 });
  let recoveries = 0;
  connection.reconnect = () => { recoveries++; };
  await connection.connect(hello, config);
  await connection.input({ seq: 1 });
  assert.equal(connection.datagrams, null);
  assert.equal(recoveries, 1);
  await connection.leave();
});

test("co-op snapshots reject partial, duplicate and impersonating actor records", () => {
  const bytes = new Uint8Array(24 + 2 * 14);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0x4748, true);
  bytes.set([1, 2], 2);
  bytes[12] = 2;
  bytes[23] = 2;
  view.setUint32(24, 0x80000001, true);
  view.setInt16(28, -1710, true);
  view.setInt16(32, 641, true);
  view.setUint32(38, 0x80000002, true);
  bytes.set([2, 3], 50);
  const [first, second] = decodeSnapshot(bytes).zombies;
  assert.equal(first.x, -17.1);
  assert.equal(first.z, 6.41);
  assert.equal(second.kind, 2);
  assert.equal(second.attacking, true);
  assert.equal(decodeSnapshot(bytes.subarray(0, 38)), null);
  view.setUint32(38, 0x80000001, true);
  assert.equal(decodeSnapshot(bytes), null);
  view.setUint32(38, 2, true);
  assert.equal(decodeSnapshot(bytes), null);
});

test("handshake stream read errors reject connect cleanly without emitting premature error events", async t => {
  mockTransport(t, {
    write: (transport, event) => {
      if (event.type === "hello") {
        transport.events.enqueue(new TextEncoder().encode("{bad-json\n"));
      }
    },
  });
  const connection = new Connection({ connectTimeoutMs: 200 });
  const errors = [];
  connection.addEventListener("error", ({ detail }) => errors.push(detail));
  await assert.rejects(connection.connect(hello, config));
  assert.deepEqual(errors, [], "handshake rejection should not leak an extra error event before fallback/catch");
  await connection.leave();
});

test("leave interrupts an unfinished handshake without waiting for the transport timeout", { timeout: 1500 }, async t => {
  const transports = mockTransport(t, { ready: () => new Promise(() => {}) });
  const connection = new Connection({ connectTimeoutMs: 12000 });
  const connecting = connection.connect(hello, config);
  const cancelled = assert.rejects(connecting, /取消/);
  await connection.leave();
  await cancelled;
  assert.equal(transports.length, 1);
  assert.ok(transports[0].didClose);
  assert.equal(connection.hello, null);
  assert.equal(connection.writer, null);
  assert.equal(connection.recovery.timer, null);
});

test("compact frames restore independent co-op state and shot ACKs, rejecting bad masks", () => {
  const raw = new Uint8Array(24 + 64 + 14 + 4);
  raw.set([0x48, 0x47, 1, 4]);
  raw[12] = 2;
  raw[13] = raw[23] = 1;
  const view = new DataView(raw.buffer);
  view.setUint32(24, 42, true);
  view.setFloat32(32, -13.5, true);
  view.setUint32(88, 0x80000003, true);
  view.setUint32(102, 0x81020000, true);
  const encoded = [0, ...raw.subarray(0, 24)];
  encoded[4] = 5;
  for (let start = 24; start < raw.length; start += 8) {
    const group = raw.subarray(start, start + 8);
    encoded.push(group.reduce((mask, b, i) => mask | ((b !== 0) << i), 0), ...group.filter(Boolean));
  }
  const packet = Uint8Array.from(encoded).subarray(1);
  assert.deepEqual(decodeSnapshot(packet), decodeSnapshot(raw));
  assert.equal(decodeSnapshot(packet.subarray(0, -1)), null);
  assert.equal(decodeSnapshot(Uint8Array.of(...packet, 0)), null);
  packet[packet.length - 3] |= 128;
  assert.equal(decodeSnapshot(packet), null);
});
