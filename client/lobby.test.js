import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { RoomDirectory, joinHello } from "./lobby.js";

const summary = { room: "ABCD1234", hostName: "干员", phase: "live", humans: 2, bots: 8, capacity: 10, joinable: true };
function harness(options = {}) {
  const sources = [], changes = [], timers = [];
  let now = 0, nextTimer = 0;
  const schedule = (callback, delay) => {
    const id = ++nextTimer;
    timers.push({ id, callback, at: now + delay, cancelled: false });
    return id;
  };
  const cancelSchedule = (id) => {
    const timer = timers.find((entry) => entry.id === id);
    if (timer) timer.cancelled = true;
  };
  const advance = (duration) => {
    const until = now + duration;
    while (true) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const index = timers.findIndex((timer) => !timer.cancelled && timer.at <= until);
      if (index < 0) break;
      const [timer] = timers.splice(index, 1);
      now = timer.at;
      timer.callback();
    }
    now = until;
  };
  class Source {
    constructor(url, init) {
      this.url = url;
      this.init = init;
      this.listeners = new Map();
      this.closed = 0;
      sources.push(this);
    }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    close() { this.closed++; }
    emit(type, data) { this.listeners.get(type)?.({ data: JSON.stringify(data) }); }
  }
  const directory = new RoomDirectory({
    origin: "https://approved.test",
    pageURL: "https://toy.test/game/index.html?api-origin=https://evil.test",
    EventSource: Source,
    retryDelays: [10, 20],
    firstSnapshotTimeoutMs: 50,
    schedule,
    cancelSchedule,
    onChange: (change) => changes.push(change),
    ...options,
  });
  return { directory, sources, changes, advance };
}

test("directory opens only when active, uses the HTML-approved origin and no credentials", () => {
  const { directory, sources, changes } = harness();
  assert.equal(sources.length, 0);
  directory.setActive(false);
  assert.equal(sources.length, 0);
  directory.setActive(true);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, "https://approved.test/api/rooms/events");
  assert.deepEqual(sources[0].init, { withCredentials: false });
  assert.deepEqual(changes.at(-1), { state: "loading", rooms: [] });
  for (let i = 0; i < 120; i++) directory.setActive(true);
  assert.equal(sources.length, 1);
  sources[0].emit("rooms", { type: "rooms", rooms: [], apiOrigin: "https://evil.test" });
  assert.deepEqual(changes.at(-1), { state: "ready", rooms: [] });
  sources[0].emit("rooms", { type: "rooms", rooms: [summary] });
  assert.deepEqual(changes.at(-1), { state: "ready", rooms: [summary] });
  const largerRoom = { ...summary, room: "ABCD4321", mapId: "warehouse", modeId: "battle-royale", humans: 11, bots: 0, capacity: 64 };
  sources[0].emit("rooms", { type: "rooms", rooms: [largerRoom] });
  assert.deepEqual(changes.at(-1), { state: "ready", rooms: [largerRoom] });
});

test("leaving the hall or backgrounding cancels old callbacks; return requests a fresh initial snapshot", () => {
  const { directory, sources, changes } = harness();
  directory.setActive(true);
  const previous = sources[0];
  previous.emit("rooms", { type: "rooms", rooms: [summary] });
  directory.setActive(false);
  assert.equal(previous.closed, 1);
  const count = changes.length;
  previous.emit("rooms", { type: "rooms", rooms: [] });
  previous.emit("error");
  assert.equal(changes.length, count);
  directory.setActive(true);
  assert.equal(sources.length, 2);
  assert.deepEqual(changes.at(-1), { state: "loading", rooms: [] });
  previous.emit("rooms", { type: "rooms", rooms: [summary] });
  previous.emit("error");
  assert.deepEqual(changes.at(-1), { state: "loading", rooms: [] });
  sources[1].emit("rooms", { type: "rooms", rooms: [] });
  assert.equal(changes.at(-1).state, "ready");
});

test("directory retries connection failures twice and recovers when a retry receives the room snapshot", () => {
  const { directory, sources, changes, advance } = harness();
  directory.setActive(true);
  sources[0].emit("rooms", { type: "rooms", rooms: [summary] });
  sources[0].emit("error");
  assert.equal(changes.at(-1).state, "loading");
  assert.match(changes.at(-1).message, /1\/2/);
  assert.deepEqual(changes.at(-1).rooms, []);
  assert.equal(sources[0].closed, 1);
  advance(10);
  assert.equal(sources.length, 2);
  sources[1].emit("rooms", { type: "rooms", rooms: [summary] });
  assert.equal(changes.at(-1).state, "ready");
  assert.equal(changes.at(-1).trustURL, undefined);
  sources[1].emit("error");
  assert.match(changes.at(-1).message, /1\/2/, "success resets the retry budget for later disconnects");
  advance(10);
  assert.equal(sources.length, 3);
  sources[2].emit("rooms", { type: "rooms", rooms: [summary] });
  assert.deepEqual(changes.at(-1), { state: "ready", rooms: [summary] });
});

test("two failed automatic retries report offline and manual retry starts a fresh budget", () => {
  const { directory, sources, changes, advance } = harness();
  directory.retry();
  assert.equal(sources.length, 0);
  directory.setActive(true);
  sources[0].emit("error");
  advance(10);
  assert.equal(sources.length, 2);
  sources[1].emit("error");
  advance(20);
  assert.equal(sources.length, 3);
  sources[2].emit("error");
  assert.equal(changes.at(-1).state, "offline");
  assert.match(changes.at(-1).message, /重试 2 次/);
  assert.equal(changes.at(-1).trustURL, "https://approved.test/api/health");
  advance(1000);
  assert.equal(sources.length, 3, "the browser must not keep reconnecting after the two retries");

  directory.retry();
  assert.equal(sources[2].closed, 1);
  assert.equal(sources.length, 4);
  sources[3].emit("error");
  assert.match(changes.at(-1).message, /1\/2/);
  assert.equal(sources[0].closed, 1);
  sources[0].emit("error");
  sources[0].emit("rooms", { type: "rooms", rooms: [summary] });
  assert.match(changes.at(-1).message, /1\/2/);
  directory.setActive(false);
  directory.retry();
  advance(100);
  assert.equal(sources.length, 4, "leaving the hall cancels queued retries");
});

test("bad origin and unsupported EventSource fail immediately without inventing an empty hall", () => {
  const invalid = harness({ origin: "https://user:secret@evil.test" });
  invalid.directory.setActive(true);
  assert.equal(invalid.sources.length, 0);
  assert.equal(invalid.changes.at(-1).state, "offline");
  assert.equal(invalid.changes.at(-1).trustURL, null);
  const unsupported = harness({ EventSource: null });
  unsupported.directory.setActive(true);
  assert.equal(unsupported.changes.at(-1).state, "offline");
});

test("a room snapshot timeout retries twice before reporting offline", () => {
  const { directory, sources, changes, advance } = harness();
  directory.setActive(true);
  advance(50);
  assert.match(changes.at(-1).message, /1\/2/);
  advance(10);
  advance(50);
  assert.match(changes.at(-1).message, /2\/2/);
  advance(20);
  assert.equal(sources.length, 3);
  advance(50);
  assert.equal(changes.at(-1).state, "offline");
  assert.match(changes.at(-1).message, /等待房间列表超时/);
});

test("a valid snapshot cancels its timeout and manual refresh cancels the pending retry", () => {
  const { directory, sources, changes, advance } = harness();
  directory.setActive(true);
  advance(49);
  sources[0].emit("rooms", { type: "rooms", rooms: [summary] });
  advance(1000);
  assert.equal(sources.length, 1);
  assert.equal(changes.at(-1).state, "ready");
  sources[0].emit("error");
  directory.retry();
  assert.equal(sources.length, 2);
  sources[1].emit("rooms", { type: "rooms", rooms: [] });
  advance(1000);
  assert.equal(sources.length, 2, "manual refresh must not race an abandoned retry");
  assert.deepEqual(changes.at(-1), { state: "ready", rooms: [] });
});

test("malformed room summaries are rejected and retried instead of being shown as an empty hall", () => {
  const { directory, sources, changes, advance } = harness();
  directory.setActive(true);
  sources[0].emit("rooms", { type: "rooms", rooms: [{ ...summary, capacity: 256 }] });
  assert.equal(changes.at(-1).state, "loading");
  advance(10);
  sources[1].emit("rooms", { type: "rooms", rooms: [{ ...summary, humans: 0 }] });
  advance(20);
  sources[2].emit("rooms", { type: "rooms", rooms: [{ ...summary, room: "<script>" }] });
  assert.equal(changes.at(-1).state, "offline");
  sources[2].emit("rooms", { type: "rooms", rooms: [] });
  assert.equal(changes.at(-1).state, "offline", "events from a failed source are ignored");
});

test("entry creates public rooms and joins only the room selected in the hall", () => {
  assert.deepEqual(joinHello("quick", "干员"), { name: "干员", quick: true });
  assert.deepEqual(joinHello("create", "干员"), { name: "干员", create: true, public: true });
  assert.deepEqual(joinHello("create", "干员", undefined, { mapId: "warehouse", modeId: "demolition" }),
    { name: "干员", create: true, public: true, mapId: "warehouse", modeId: "demolition" });
  assert.deepEqual(joinHello("quick", "干员", undefined, { mapId: "warehouse", modeId: "demolition" }),
    { name: "干员", quick: true, mapId: "warehouse", modeId: "demolition" });
  assert.deepEqual(joinHello("listed", "干员", summary.room), { name: "干员", room: summary.room });
  assert.deepEqual(joinHello("listed", "干员", summary.room, {}, { uid: "1001" }), { name: "干员", room: summary.room, uid: "1001" });
  assert.throws(() => joinHello("listed", "干员"), /大厅/);
  assert.throws(() => joinHello("code", "干员", summary.room), /大厅/);
});

test("online lobby UI avoids legacy certificate warnings and never sends loadout before net.writer is ready", () => {
  const pvp = fs.readFileSync(new URL("./pvp.js", import.meta.url), "utf8");
  const lobby = fs.readFileSync(new URL("./online-lobby.js", import.meta.url), "utf8");
  assert.doesNotMatch(pvp + lobby, /online-trust|online-directory-trust|信任证书|检查证书|证书错误|证书信任/);
  assert.match(
    pvp,
    /if\s*\(\s*engine\.active\s*&&\s*session\.room\s*&&\s*net\.writer\s*&&\s*!session\.busy\s*&&\s*engine\.loadoutKey\s*!==\s*loadoutKey\s*\)/,
    "updateLoadout must wait for room, net.writer, and !busy so join() never flashes '尚未连接服务器'",
  );
  assert.match(
    pvp,
    /if\s*\(\s*net\.writer\s*\)\s*net\.send\(\{\s*type:\s*"ping"/,
    "background RTT pings must not invoke command() error/loading teardown",
  );
});
