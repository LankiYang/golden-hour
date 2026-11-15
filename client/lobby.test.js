import { test } from "node:test";
import assert from "node:assert/strict";
import { RoomDirectory, joinHello } from "./lobby.js";

const summary = { room: "ABCD1234", hostName: "干员", phase: "live", humans: 2, bots: 8, capacity: 10, joinable: true };
function harness(options = {}) {
  const sources = [], changes = [];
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
    onChange: (change) => changes.push(change),
    ...options,
  });
  return { directory, sources, changes };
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

test("directory failure clears stale rooms, exposes approved manual trust entry, and recovers on SSE updates", () => {
  const { directory, sources, changes } = harness();
  directory.setActive(true);
  sources[0].emit("rooms", { type: "rooms", rooms: [summary] });
  sources[0].emit("error");
  assert.equal(changes.at(-1).state, "offline");
  assert.deepEqual(changes.at(-1).rooms, []);
  assert.equal(changes.at(-1).trustURL, "https://approved.test/api/health");
  assert.equal(sources[0].closed, 0, "native EventSource owns reconnection while visible");
  sources[0].emit("rooms", { type: "rooms", rooms: [summary] });
  assert.equal(changes.at(-1).state, "ready");
  assert.equal(changes.at(-1).trustURL, undefined);
});

test("manual retry replaces the source without allowing stale updates, and never opens while inactive", () => {
  const { directory, sources, changes } = harness();
  directory.retry();
  assert.equal(sources.length, 0);
  directory.setActive(true);
  directory.retry();
  assert.equal(sources[0].closed, 1);
  assert.equal(sources.length, 2);
  sources[0].emit("error");
  sources[0].emit("rooms", { type: "rooms", rooms: [summary] });
  assert.deepEqual(changes.at(-1), { state: "loading", rooms: [] });
  sources[1].emit("rooms", { type: "rooms", rooms: [summary] });
  assert.equal(changes.at(-1).state, "ready");
  directory.setActive(false);
  directory.retry();
  assert.equal(sources.length, 2);
});

test("bad origin, unsupported EventSource and malformed summaries fail without inventing an empty hall", () => {
  const invalid = harness({ origin: "https://user:secret@evil.test" });
  invalid.directory.setActive(true);
  assert.equal(invalid.sources.length, 0);
  assert.equal(invalid.changes.at(-1).state, "offline");
  assert.equal(invalid.changes.at(-1).trustURL, null);
  const unsupported = harness({ EventSource: null });
  unsupported.directory.setActive(true);
  assert.equal(unsupported.changes.at(-1).state, "offline");
  const { directory, sources, changes } = harness();
  directory.setActive(true);
  for (const rooms of [null, [{ ...summary, capacity: 256 }], [{ ...summary, humans: 0 }], [{ ...summary, room: "<script>" }]]) {
    sources[0].emit("rooms", { type: "rooms", rooms });
    assert.equal(changes.at(-1).state, "offline");
  }
  sources[0].emit("rooms", { type: "rooms", rooms: [] });
  assert.equal(changes.at(-1).state, "ready");
});

test("entry creates public rooms and joins only the room selected in the hall", () => {
  assert.deepEqual(joinHello("quick", "干员"), { name: "干员", quick: true });
  assert.deepEqual(joinHello("create", "干员"), { name: "干员", create: true, public: true });
  assert.deepEqual(joinHello("create", "干员", undefined, { mapId: "warehouse", modeId: "demolition" }),
    { name: "干员", create: true, public: true, mapId: "warehouse", modeId: "demolition" });
  assert.deepEqual(joinHello("quick", "干员", undefined, { mapId: "warehouse", modeId: "demolition" }),
    { name: "干员", quick: true, mapId: "warehouse", modeId: "demolition" });
  assert.deepEqual(joinHello("listed", "干员", summary.room), { name: "干员", room: summary.room });
  assert.throws(() => joinHello("listed", "干员"), /大厅/);
  assert.throws(() => joinHello("code", "干员", summary.room), /大厅/);
});
