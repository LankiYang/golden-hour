import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { Connection, WEAPONS } from './net.js';
import { createNetworkMatch } from './network-match.js';
import { createTrainingFeedback } from './training-feedback.js';
import { ADS, STEP } from './simulation.js';
import { balance } from './weapon-balance.js';

const mapData = { mapId: 'yard', version: '2', colliders: [] };
const room = { type: 'room', room: 'ABC', round: 3, phase: 'live', mapId: 'yard', mapVersion: '2', modeId: 'tdm' };
const clockStart = 1000;

// Kind 5 omits zero bytes within each packet. It never depends on the
// previous datagram, even when the ACK and the magazine both go back to zero.
function packet(tick, weapon, { ammo, reserve = 150, ack = 0, shotAck = 0, cooldown = 0, reload = 0 }) {
  const bytes = new Uint8Array(92), v = new DataView(bytes.buffer);
  bytes.set([0x48, 0x47, 1, 4]);
  v.setUint32(4, tick, true);
  v.setUint32(8, tick * STEP * 1000, true);
  bytes.set([2, 1], 12);
  v.setUint32(18, 30000, true);
  v.setInt8(22, -1);
  v.setUint32(24, 7, true);
  v.setUint32(28, ack, true);
  v.setUint16(64, 100, true);
  v.setUint16(66, ammo, true);
  v.setUint16(68, reserve, true);
  v.setUint16(78, reload, true);
  bytes[81] = 1 | 4 | 8;
  bytes[82] = WEAPONS.indexOf(weapon);
  v.setUint16(84, cooldown, true);
  v.setUint32(88, shotAck, true);
  if (tick % 4 === 0) return bytes;
  const compact = [...bytes.subarray(0, 24)];
  compact[3] = 5;
  for (let i = 24; i < bytes.length; i += 8) {
    const mask = compact.push(0) - 1;
    for (let k = 0; k < 8; k++) if (bytes[i + k]) {
      compact[mask] |= 1 << k;
      compact.push(bytes[i + k]);
    }
  }
  return Uint8Array.from(compact);
}

// Run the real Connection readers, queues, handshake and recovery over two
// in-memory lanes. The room forwards accepted snapshots and reliable events.
async function session(t, weapon, initial) {
  const net = new Connection();
  const { stats: { rpm, mag }, reload } = balance[weapon];
  const spec = { id: weapon, interval: 60 / rpm, mag, reload };
  const commands = [], inputs = [], events = [], errors = [], feedback = createTrainingFeedback();
  let now = 0, welcome, match;
  const at = ms => { now = ms; };
  t.mock.method(performance, 'now', () => clockStart + now);
  const writable = write => ({ getWriter: () => ({ write }) });
  class Transport {
    closed = new Promise(resolve => { this.finish = resolve; });
    stream = {
      readable: new ReadableStream({ start: c => { this.events = c; } }),
      writable: writable(data => {
        const command = JSON.parse(new TextDecoder().decode(data));
        if (command.type === 'hello') this.event({ type: 'welcome', room: room.room, id: 7,
          resume: 'seat', inputSeq: command.resume ? 80 : 0, weapons: [spec] });
        else if (command.type === 'leave') this.event({ type: 'left' });
        else commands.push({ ...command, sentAt: now });
      }),
    };
    datagrams = {
      readable: new ReadableStream({ start: c => { this.frames = c; } }),
      writable: writable(bytes => {
        const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        const dropped = inputs.length % 3 === 1;
        inputs.push({ seq: v.getUint32(4, true), forward: v.getFloat32(8, true), buttons: bytes[24], sentAt: now, dropped });
        return !dropped;
      }),
    };
    createBidirectionalStream() { return this.stream; }
    event(e) { this.events.enqueue(new TextEncoder().encode(JSON.stringify(e) + '\n')); }
    close() { this.events.close(); this.frames.close(); this.finish(); }
  }
  for (const [key, value] of [['WebTransport', Transport], ['isSecureContext', true]]) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  net.addEventListener('event', ({ detail }) => {
    if (match) match.event(detail);
    else welcome = detail;
  });
  net.addEventListener('snapshot', ({ detail }) => match.snapshot(detail));
  t.after(async () => {
    match?.dispose();
    await net.leave();
    assert.deepEqual(errors, []);
  });
  await net.connect({ sceneSync: true }, { url: 'https://127.0.0.1/connect', compactSnapshots: true });
  match = createNetworkMatch({ net, mapData, room, welcome, loadout: { slots: { primary: weapon, secondary: 'pistol' } },
    onEvent(event) {
      events.push(event);
      if (match?.state.me) feedback.event(event, match.state.me, match.state);
    }, onError: error => errors.push(error) });
  const frame = async (tick, row) => {
    net.transport.frames.enqueue(packet(tick, weapon, row));
    await flush();
  };
  await frame(120, { ammo: mag, ...initial });
  const { me } = await match.start();
  return { net, match, me, at, frame, commands, inputs, events, feedback, spec };
}

test('partial and cumulative shot ACKs restore a rejected bullet without inventing a hit', async t => {
  const { net, match, me, at, frame, commands, feedback } = await session(t, 'ar', { shotAck: 90 });
  net.transport.event({ type: 'pong', nonce: clockStart - 180 });
  await flush();
  for (let i = 0; i < 3; i++) {
    at(i * 90);
    match.update(.09, { fire: true, yaw: i * .25 });
    await flush();
  }
  assert.deepEqual(commands.map(c => [c.shotSeq, c.yaw]), [[91, 0], [92, .25], [93, .5]]);
  assert.equal(me.ammo, 27);
  at(200);
  await frame(132, { shotAck: 91, ammo: 29, cooldown: 64 });
  assert.equal(me.ammo, 27);
  await frame(132, { shotAck: 93, ammo: 28 }); // duplicate tick
  await frame(130, { shotAck: 90, ammo: 30 }); // late datagram
  assert.equal(me.shotAck, 91);
  assert.equal(me.ammo, 27);
  at(370);
  await frame(142, { shotAck: 93, ammo: 28 });
  assert.equal(me.ammo, 28);
  assert.equal(feedback.hit, 0);
  net.transport.event({ type: 'damage', attacker: 7, id: 8, amount: 30, hp: 70, weapon: 'ar' });
  await flush();
  assert.equal(feedback.marker, 'hit');
  assert.equal(me.ammo, 28);
  assert.equal(net.metrics.snapshots, 3);
  assert.equal(net.metrics.compactSnapshots, 1);
});

test('transport loss during reload preserves the server timer and starts a fresh shot sequence', async t => {
  const { net, match, me, at, frame, commands, inputs } = await session(t, 'ar', { ammo: 1, shotAck: 45 });
  match.update(STEP, { fire: true });
  at(20);
  match.update(STEP, { fire: true });
  await flush();
  assert.deepEqual(commands.map(c => c.type), ['shot', 'reload']);
  at(100);
  await frame(126, { ammo: 0, shotAck: 46, reload: 2000, cooldown: 2000 });
  let resume;
  net.recovery.schedule = fn => { resume = fn; return fn; };
  net.fail(net.generation);
  at(900);
  match.update(.1, { fire: true, reload: true });
  const retry = resume();
  await flush();
  await frame(174, { ammo: 0, ack: 80, reload: 1200, cooldown: 1200 });
  match.update(.1, { fire: true, forward: 1 });
  net.transport.event(room);
  await retry;
  assert.equal(net.handshake, null);
  assert.equal(me.reloading, true);
  assert.equal(me.shotAck, 0);
  at(2000);
  await frame(240, { ammo: 0, ack: 80, reload: 100, cooldown: 100 });
  match.update(.1, { fire: true });
  await flush();
  assert.equal(commands.length, 2);
  assert.equal(me.ammo, 0);
  at(2100);
  await frame(246, { ammo: 30, reserve: 120, ack: 80 });
  match.update(.1, { fire: true });
  await flush();
  assert.equal(me.reloading, false);
  assert.equal(me.ammo, 29);
  assert.equal(me.reserve, 120);
  assert.deepEqual(commands.map(c => c.shotSeq), [46, undefined, 1]);
  assert.ok(inputs.at(-1).seq > 80);
  at(2140);
  await frame(248, { ammo: 29, reserve: 120, ack: 80, shotAck: 1 });
  assert.equal(me.ammo, 29);
});

test('a stalled reliable writer cannot batch predicted shots while movement stays connected', async t => {
  const { net, match, me, at, frame, commands, inputs, events } = await session(t, 'ar');
  const pending = Promise.withResolvers();
  const write = net.writer.write;
  net.writer.write = bytes => pending.promise.then(() => write(bytes));
  match.update(STEP, { fire: true, forward: 1 });
  await flush();
  for (let i = 1; i <= 2; i++) {
    at(i * 100);
    await frame(120 + 6 * i, { ammo: 30 });
    match.update(.1, { fire: true, forward: 1 });
  }
  pending.resolve();
  await flush();
  // The first shot just left the writer. A second command in this same
  // simulation tick would arrive too early even for the server buffer.
  at(205);
  match.update(.005, { fire: true, forward: 1 });
  await flush();
  assert.ok(inputs.length > 1);
  assert.deepEqual(commands.map(c => c.shotSeq), [1]);
  assert.equal(events.filter(e => e.local && e.type === 'shot').length, 1);
  assert.equal(me.ammo, 29);
  at(300);
  await frame(138, { ammo: 29, shotAck: 1 });
  match.update(.095, { fire: true, forward: 1 });
  await flush();
  assert.deepEqual(commands.map(c => c.shotSeq), [1, 2]);
  assert.equal(me.ammo, 28);
});

// Return each command in a 30 Hz snapshot after a 100 ms round trip. In
// client time a command can't be visible before sentAt + RTT. Round that
// time up to a host tick, preserving Go's one-tick grace and one shot slot.
for (const [weapon, fps, pong = true] of [['smg', 20], ['smg', 30], ['smg', 60, false], ['smg', 144], ['vector', 20]]) {
  const label = weapon + ' at ' + fps + ' fps' + (pong ? '' : ' before the first pong');
  test('moving fire keeps its cadence despite lost inputs and snapshots for ' + label, async t => {
    const { net, match, me, at, frame, commands, inputs, events, spec } = await session(t, weapon);
    const rtt = 100, tickMs = 1000 * STEP;
    if (pong) net.transport.event({ type: 'pong', nonce: clockStart - rtt });
    await flush();
    assert.equal(net.metrics.rttMs, pong ? rtt : 0);
    const fired = [];
    let nextFrame = 2, ready = 0;
    for (let i = 0; i < fps; i++) {
      const now = i * 1000 / fps;
      while (nextFrame * tickMs <= now + 1e-6) {
        const tick = nextFrame;
        nextFrame += 2;
        if (tick % 8 === 0) continue; // Lose every fourth snapshot.
        at(tick * tickMs);
        const ack = inputs.findLast(c => !c.dropped && c.sentAt + rtt <= tick * tickMs)?.seq;
        const last = fired.findLast(c => c.tick <= tick);
        const shotAck = last?.seq ?? 0, cooldown = Math.max(0, (last?.ready ?? 0) - tick);
        await frame(120 + tick, { ack, shotAck, ammo: spec.mag - shotAck, cooldown: cooldown * tickMs });
        assert.equal(me.ammo, spec.mag - commands.length);
      }
      at(now);
      match.update(1 / fps, { forward: 1, ads: true, fire: true, yaw: i / fps });
      await flush();
      if (commands.length === fired.length) continue;
      const shot = commands.at(-1);
      assert.equal(shot.shotSeq, fired.length + 1);
      assert.equal(shot.yaw, i / fps);
      assert.ok(shot.tick <= net.latestTick && shot.tick >= net.latestTick - 6);
      const arrives = Math.ceil((shot.sentAt + rtt) / tickMs - 1e-6);
      assert.ok(arrives >= (fired.at(-1)?.tick ?? 0), 'server already holds an early shot');
      assert.ok(ready - arrives <= 5 + 1e-6, 'shot outside the five-tick buffer');
      const tick = Math.max(arrives, Math.ceil(ready - 1e-6));
      ready = (tick - ready <= 1 + 1e-6 ? ready : tick) + spec.interval / STEP;
      fired.push({ seq: shot.shotSeq, tick, ready });
    }
    const expected = 1 + Math.floor((1 - 1 / fps) / spec.interval);
    assert.equal(fired.length, expected);
    assert.equal(commands.length, expected);
    assert.equal(events.filter(e => e.local && e.type === 'shot').length, expected);
    assert.ok(inputs.every(c => c.forward === 1 && c.buttons === ADS));
    assert.ok(net.metrics.inputDropped > 0 && net.metrics.snapshotGaps > 0);
    at(1200);
    await frame(192, { shotAck: expected, ammo: spec.mag - expected });
    assert.equal(me.ammo, spec.mag - expected);
  });
}
