import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeSnapshot } from "./snapshot-codec.js";

function snapshot(count) {
  const bytes = new Uint8Array(24 + count * 68);
  bytes.set([0x48, 0x47, 1, 4]);
  bytes.set([2, count], 12);
  return bytes;
}

function compact(bytes) {
  const packet = [0, ...bytes.subarray(0, 24)];
  packet[4] = 5;
  for (let i = 24; i < bytes.length; i += 8) {
    const index = packet.length;
    packet.push(0);
    for (let bit = 0; bit < 8; bit++) {
      if (!bytes[i + bit]) continue;
      packet[index] |= 1 << bit;
      packet.push(bytes[i + bit]);
    }
  }
  return Uint8Array.from(packet).subarray(1);
}

test("fixed player fields, counters and ACKs retain their wire offsets", () => {
  const bytes = snapshot(2), view = new DataView(bytes.buffer);
  const offset = 24 + 64;
  view.setUint32(offset, 42, true);
  view.setUint32(offset + 4, 0x12345678, true);
  [-1, 2, 3, 4, -5, 6, .5, -.25].forEach((value, i) => view.setFloat32(offset + 8 + 4 * i, value, true));
  [98, 29, 120, 7, 2, 712, 1300, 640].forEach((value, i) => view.setUint16(offset + 40 + 2 * i, value, true));
  bytes.set([1, 0b10101101, 1, 33], offset + 56);
  view.setUint16(offset + 60, 490, true);
  view.setUint16(offset + 62, 310, true);
  view.setUint32(bytes.length - 4, 0x81234567, true);
  const expected = {
    id: 42, ack: 0x12345678, x: -1, y: 2, z: 3, vx: 4, vy: -5, vz: 6, yaw: .5, pitch: -.25,
    hp: 98, ammo: 29, reserve: 120, kills: 7, deaths: 2, score: 712, respawn: 1300, reload: 640,
    team: 1, alive: true, crouch: false, ground: true, connected: true, protected: false,
    jumpHeld: true, bot: false, sliding: true, weapon: "smg", slideCooldown: .33, cooldown: 490, slideTime: .31,
  };
  for (const packet of [bytes.buffer, compact(bytes)]) {
    assert.deepEqual(decodeSnapshot(packet).players[1], { ...expected, shotAck: 0x81234567 });
  }
  bytes[3] = 2;
  assert.deepEqual(decodeSnapshot(bytes.subarray(0, -8)).players[1], expected);
});

test("interleaved connections never inherit prior bytes or modify retained frames", () => {
  const full = snapshot(10), empty = snapshot(1);
  full.fill(1, 24);
  for (let i = 0; i < 10; i++) full.fill(0, 24 + 64 * i + 16, 24 + 64 * i + 40);
  const a = compact(full), b = compact(empty);
  const retained = decodeSnapshot(a);
  assert.deepEqual(retained, decodeSnapshot(full));
  assert.equal(decodeSnapshot(a.subarray(0, -1)), null);
  assert.deepEqual(decodeSnapshot(b), decodeSnapshot(empty));
  assert.deepEqual(decodeSnapshot(compact(snapshot(10))), decodeSnapshot(snapshot(10)));
  assert.deepEqual(retained, decodeSnapshot(full));
});

test("every motion and aim component rejects non-finite values in both layouts", () => {
  for (let offset = 32; offset < 64; offset += 4) {
    for (const value of [NaN, Infinity, -Infinity]) {
      const bytes = snapshot(1);
      new DataView(bytes.buffer).setFloat32(offset, value, true);
      assert.equal(decodeSnapshot(bytes), null);
      assert.equal(decodeSnapshot(compact(bytes)), null);
    }
  }
});
