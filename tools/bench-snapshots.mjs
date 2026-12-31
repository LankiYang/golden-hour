// Run from the repository root with Node. Output is JSON.
// node tools/bench-snapshots.mjs [--baseline ../other-checkout] [--quick]
// A baseline may also be a local ES module exporting decodeSnapshot.
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { decodeSnapshot } from '../client/snapshot-codec.js';

const { values } = parseArgs({ options: { baseline: { type: 'string' }, quick: { type: 'boolean' } } });
const settings = values.quick
  ? { warmup: 300, rounds: 3, iterations: 1000 }
  : { warmup: 3000, rounds: 9, iterations: 10000 };
const decoders = { current: decodeSnapshot };
let baseline;
if (values.baseline) {
  let file = resolve(values.baseline);
  if (statSync(file).isDirectory()) {
    const codec = join(file, 'client/snapshot-codec.js');
    file = existsSync(codec) ? codec : join(file, 'client/net.js');
  }
  baseline = relative(process.cwd(), file);
  decoders.baseline = (await import(pathToFileURL(file))).decodeSnapshot;
  assert.equal(typeof decoders.baseline, 'function', 'Expected a decodeSnapshot export in ' + baseline);
}

// A deterministic sequence at 30 Hz. Every seat is a connected human with
// its own input and shot ACKs. All packet preparation is outside the timer.
function snapshot(players, infected, frame) {
  const bytes = new Uint8Array(24 + 68 * players + 14 * infected);
  const view = new DataView(bytes.buffer);
  bytes.set([0x48, 0x47, 1, 4]);
  const tick = 2000 + frame * 2;
  view.setUint32(4, tick, true);
  view.setUint32(8, Math.floor(tick * 1000 / 60), true);
  bytes.set([2, players, 22, 0, 40, 0], 12);
  view.setUint32(18, 156423 - frame * 33, true);
  bytes.set([255, infected], 22);
  for (let i = 0; i < players; i++) {
    const o = 24 + i * 64;
    view.setUint32(o, 43 + i, true);
    view.setUint32(o + 4, 1800 + frame + i, true);
    const motion = [18.76 + i * .9 + frame * .02, .4, -85.2 + i * .4 + frame * .015,
      .11 * i + .77, 0, .023 * frame - 1.5, -.21 * i - 2.1, .102];
    motion.forEach((v, j) => view.setFloat32(o + 8 + 4 * j, v, true));
    const counters = [100, 28 - i, 90, 5 + i, 4 + i, 600 + i, 0, i % 4 ? 0 : 100 + frame];
    counters.forEach((v, j) => view.setUint16(o + 40 + 2 * j, v, true));
    bytes.set([infected ? 0 : i % 2, 13, i, 0, 32], o + 56);
    view.setUint32(bytes.length - 4 * players + 4 * i, 9 + i + frame, true);
  }
  for (let i = 0; i < infected; i++) {
    const o = 24 + 64 * players + 14 * i;
    view.setUint32(o, 0x80000001 + i, true);
    for (const offset of [4, 8, 10]) view.setInt16(o + offset, 234 + i * 50 + frame * 3, true);
    bytes.set([i % 3, i % 4], o + 12);
  }
  return bytes;
}

function compact(bytes) {
  const packet = [...bytes.subarray(0, 24)];
  packet[3] = 5;
  for (let i = 24; i < bytes.length; i += 8) {
    const index = packet.length;
    packet.push(0);
    for (let bit = 0; bit < 8; bit++) {
      if (!bytes[i + bit]) continue;
      packet[index] |= 1 << bit;
      packet.push(bytes[i + bit]);
    }
  }
  assert.ok(packet.length < bytes.length);
  return Uint8Array.from(packet);
}

function measure(decode, packets, expected, iterations) {
  // Keep the last full cycle for a field-by-field check. Also consume
  // values from every decoded packet, including overwritten entries.
  const retained = new Array(packets.length);
  let checksum = 0;
  const start = performance.now();
  for (let i = 0; i < iterations; i++) {
    const index = i % packets.length;
    const frame = retained[index] = decode(packets[index]);
    checksum += frame.players[0].x + frame.players[frame.players.length - 1].shotAck +
      (frame.zombies?.[0].z ?? 0);
  }
  const us = (performance.now() - start) * 1000 / iterations;
  assert.deepEqual(retained, expected);
  return { us, checksum };
}

function benchmark(packets, expected) {
  const order = Object.keys(decoders);
  const timings = {};
  for (const name of order) {
    timings[name] = [];
    assert.deepEqual(packets.map(bytes => decoders[name](bytes)), expected);
    measure(decoders[name], packets, expected, settings.warmup);
  }
  let checksum;
  for (let round = 0; round < settings.rounds; round++) {
    for (const name of order) {
      const result = measure(decoders[name], packets, expected, settings.iterations);
      checksum ??= result.checksum;
      assert.equal(result.checksum, checksum);
      timings[name].push(+result.us.toFixed(3));
    }
    order.reverse();
  }
  const medianUs = {};
  for (const name of order) medianUs[name] = [...timings[name]].sort((a, b) => a - b)[settings.rounds >> 1];
  const lengths = packets.map(p => p.length);
  return { kind: packets[0][3], minBytes: Math.min(...lengths), maxBytes: Math.max(...lengths),
    checksum, medianUs, roundsUs: timings };
}

const frames = 64, results = [];
for (const [players, infected] of [[10, 0], [4, 22]]) {
  const raw = Array.from({ length: frames }, (_, i) => snapshot(players, infected, i));
  const expected = raw.map(bytes => structuredClone(decodeSnapshot(bytes)));
  for (const frame of expected) {
    assert.equal(frame.players.length, players);
    assert.ok(frame.players.every(p => p.connected && !p.bot));
    assert.equal(frame.zombies?.length ?? 0, infected);
  }
  for (const packets of [raw, raw.map(compact)]) {
    results.push({ players, infected, ...benchmark(packets, expected) });
  }
}
console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
  baseline, frames, ...settings, unit: 'microseconds per packet', results }, null, 2));
