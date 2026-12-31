import { test } from "node:test";
import assert from "node:assert/strict";
import { SnapshotStream } from "./snapshot-stream.js";
import { rememberInput, replayMotion, smoothCorrection } from "./local-prediction.js";
import { renderRemoteFrame } from "./remote-actors.js";
import { Vector3 } from "three";

test("a stream bounds history and interpolates by identity across reordered datagrams", () => {
  const stream = new SnapshotStream();
  for (let frame = 0; frame < 30; frame++) {
    const actor = { id: 2, x: frame, y: 0, z: 0, yaw: 0, pitch: 0, vx: 1, vz: 0,
      alive: true, connected: true, ground: true };
    const other = { id: 3, x: 500 };
    const players = frame % 2 ? [actor, other] : [other, actor];
    stream.push(Object.freeze({ players, time: frame * 40, tick: frame * 2 }), frame * 40);
  }
  assert.equal(stream.history.length, 12);
  const remote = { state: { pos: new Vector3() }, actor: { pos: new Vector3() },
    rig: { root: {}, update() {} } };
  renderRemoteFrame(new Map([[2, remote]]), stream.sample(1160), 1 / 60);
  assert.equal(remote.actor.pos.x, 26.5);
  assert.equal(stream.viewTick(1160, 0), 52);
  stream.reset();
  assert.equal(stream.sample(1200), null);
  assert.equal(stream.viewTick(1200, 42), 42);
  stream.push({ time: 150, tick: 9, players: [] }, 1200);
  assert.equal(stream.timeAt(1200), 50);
});

test("a stalled server cannot rewind commands behind the snapshot already on screen", () => {
  for (const shotBeforeStall of [false, true]) {
    const stream = new SnapshotStream(100);
    stream.push({ tick: 58, time: 966, players: [] }, 966);
    stream.push({ tick: 60, time: 1000, players: [] }, 1000);
    assert.equal(stream.sample(1100).t, 1);
    if (shotBeforeStall) assert.equal(stream.viewTick(1100, 0), 60);
    // The host ticker skipped updates. Its timestamp advanced 100 ms,
    // but it recorded only two more ticks of target position history.
    stream.push({ tick: 62, time: 1100, players: [] }, 1101);
    const frame = stream.sample(1101);
    assert.equal(frame.b.tick, 60);
    assert.equal(frame.t, 1);
    assert.equal(stream.viewTick(1101, 0), 60);
    assert.equal(stream.viewTick(1201, 0), 62);
    stream.reset();
    stream.push({ tick: 10, time: 166, players: [] }, 2000);
    assert.equal(stream.viewTick(2000, 0), 4, "fresh connections retain the normal delay");
  }
});

test("two shots aimed at the same interpolated pose never go backwards in tick order", () => {
  const stream = new SnapshotStream(100);
  stream.push({ tick: 60, time: 1000, players: [] }, 1000);
  stream.push({ tick: 62, time: 1033, players: [] }, 1033);
  const first = stream.sample(1116);
  assert.equal(stream.viewTick(1116, 0), 61);
  stream.push({ tick: 64, time: 1116, players: [] }, 1117);
  assert.deepEqual(stream.sample(1117), first);
  assert.equal(stream.viewTick(1117, 0), 61);
});

test("the 32-bit server millisecond clock can wrap without dropping interpolation", () => {
  for (const delay of [50, 100]) {
    const stream = new SnapshotStream(delay);
    for (let i = 0; i < 24; i++) {
      const now = Math.floor(i * 1000 / 30);
      const time = (2 ** 32 - 150 + now) >>> 0;
      const tick = 2000 + 2 * i;
      stream.push(Object.freeze({ time, tick, players: [] }), now);
      const { a, b, t } = stream.sample(now);
      if (i >= 4) {
        const shown = a.tick + (b.tick - a.tick) * t;
        assert.ok(Math.abs(shown - (tick - delay * .06)) < .06);
      }
      assert.equal(stream.viewTick(now, 0), tick - delay * .06);
    }
    stream.reset();
    stream.push({ time: 150, tick: 9, players: [] }, 900);
    assert.equal(stream.timeAt(900), 150 - delay);
  }
});

test("buffered feedback expires on the same clock and never leaks across resets", () => {
  const stream = new SnapshotStream(), seen = [];
  stream.defer({ type: "kill", id: 1 }, 0);
  stream.reset();
  assert.equal(stream.defer({ type: "spawn" }, 5), true);
  stream.defer({ type: "damage", id: 2 }, 10);
  stream.defer({ type: "damage", id: 3 }, 11);
  stream.flush(1511, e => seen.push(e.id));
  stream.flush(1511, e => seen.push(e.id));
  assert.deepEqual(seen, [3]);
  assert.equal(stream.defer({ type: "spawn" }, 1600), false);
});

test("local prediction replays only unacknowledged input and reuses the queue", () => {
  const pending = [], applied = [];
  const world = { move: (m, input) => { applied.push(input.seq); m.x++; } };
  for (let seq = 1; seq <= 125; seq++) rememberInput(pending, { seq });
  assert.equal(pending.length, 120);
  const me = { x: 10, y: 0, z: 1, alive: true, ack: 123 };
  assert.equal(replayMotion(me, pending, world, null, true).x, 12);
  assert.deepEqual(applied, [124, 125]);
  assert.deepEqual(pending.map(i => i.seq), applied);
  assert.equal(replayMotion(me, pending, world, null, false).x, 10);
  assert.equal(replayMotion({ ...me, alive: false }, pending, world, null, true).x, 10);
  assert.equal(me.x, 10);
  const previous = { x: 9, y: 0, z: 1 }, error = { x: 0, y: 0, z: 0 };
  assert.equal(smoothCorrection(me, { ...me, x: 12 }, previous, error), false);
  assert.equal(previous.x, 9);
  assert.equal(smoothCorrection(me, { ...me, x: 10.5 }, previous, error), true);
  assert.equal(previous.x + error.x, 9);
});
