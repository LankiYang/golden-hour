import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createNetworkMatch } from './network-match.js';
import { STEP } from './session-timing.js';

const mapData = { mapId: 'yard', version: '2', colliders: [] };
const room = { type: 'room', room: 'abc', round: 3, phase: 'live', mapId: 'yard', mapVersion: '2',
  modeId: 'tdm', modeAdapter: 'teams', modeState: { equipment: [{ id: 'frag', perLife: 2 }] } };
const welcome = { type: 'welcome', id: 7, room: room.room, inputSeq: 12, weapons: [
  { id: 'ar', mag: 30, interval: .1, reload: 2 }, { id: 'smg', mag: 48, interval: .08, reload: 2 },
  { id: 'pistol', mag: 12, interval: .2, reload: 1 },
] };
const loadout = { slots: { primary: 'ar', secondary: 'pistol' }, handling: {} };
function frame(tick, player, phase = 'live') {
  const row = Object.freeze({ id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0,
    weapon: 'ar', ammo: 30, reserve: 90, reload: 0, cooldown: 0, ack: 12, shotAck: 0, ...player });
  return { tick, time: tick * STEP * 1000, remaining: 5000, phase, players: [row], scores: [0, 0] };
}

function session(t, options = {}) {
  const controller = new AbortController();
  const commands = [], inputs = [], events = [], errors = [], lifecycle = [];
  const net = Object.assign(new EventTarget(), {
    id: 7, writer: {}, metrics: { rttMs: 40 },
    connect() { lifecycle.push('connect'); }, leave() { lifecycle.push('leave'); },
    setPaused() { lifecycle.push('pause'); },
    async send(command) { commands.push(command); }, input(command) { inputs.push(command); },
  });
  const match = createNetworkMatch({ net, mapData, room, welcome, loadout, signal: controller.signal,
    onEvent: event => events.push(event), onError: error => errors.push(error), ...options });
  for (const type of ['event', 'snapshot', 'interrupted', 'disconnected'])
    assert.equal(getEventListeners(net, type).length, 0);
  t.after(() => {
    match.dispose();
    assert.deepEqual(lifecycle, []);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  });
  return { controller, net, match, commands, inputs, events, errors };
}

test('a round consumes the prepared seat once, leaving deployment and transport ownership with the room', async t => {
  const deploying = { ...room, phase: 'countdown', deploying: true };
  const { match, net, commands, inputs, events, errors } = session(t, { room: deploying,
    loadout: { ...loadout, initialEquip: 'ar', waitForShotAck: true } });
  assert.deepEqual(events, [welcome, deploying]);
  const ready = match.start();
  assert.equal(ready, match.start());
  net.dispatchEvent(new CustomEvent('snapshot', { detail: frame(2) }));
  assert.equal(match.state.me, null);
  match.snapshot(frame(4, { shotAck: 18, ack: 60 }, 'countdown'));
  assert.equal(await ready, match.state);
  match.update(2 * STEP, { fire: true });
  assert.deepEqual(commands, []);
  match.event(room);
  match.event({ ...room, round: 4 });
  match.event({ type: 'round-end', round: 2 });
  match.event({ type: 'error', message: '对局中不能换队' });
  match.snapshot(frame(6, { shotAck: 18, ack: 60 }));
  assert.equal(match.state.room, room);
  match.update(2 * STEP, { fire: true, forward: 1 });
  assert.deepEqual(commands.map(c => [c.type, c.shotSeq]), [['shot', 19]]);
  assert.ok(inputs[0].seq > 60);
  assert.equal(match.state.me.ammo, 29);
  assert.equal(events.at(-1).local, true);
  match.setPaused(true);
  assert.equal(inputs.at(-1).forward, 0);
  match.snapshot(frame(8, { shotAck: 19, ammo: 29, hp: 42 }));
  assert.equal(match.state.me.hp, 42);
  match.setPaused(false);
  match.event({ type: 'loadout', weapons: welcome.weapons });
  match.configureLoadout({ slots: { primary: 'smg', secondary: 'pistol' }, handling: {} });
  assert.ok(match.equip('smg'));
  assert.deepEqual(commands.at(-1), { type: 'equip', weapon: 'smg' });
  assert.deepEqual(errors, []);
});

test('a blocked tap waits for the host window and a rejected shot never produces a hit', async t => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const { match, commands, events } = session(t);
  match.snapshot(frame(2, { cooldown: 220 }));
  const state = await match.start();
  match.update(STEP, { fire: true });
  assert.equal(state.me.ammo, 30);
  assert.deepEqual(commands, []);
  now += 120;
  match.update(.12);
  assert.deepEqual(commands.map(c => c.type), ['shot']);
  assert.equal(state.me.ammo, 29);
  match.snapshot(frame(4, { shotAck: 1, ammo: 30 }));
  assert.equal(state.me.ammo, 30, 'an acknowledgement alone does not consume a round');
  assert.deepEqual(events.map(e => e.type), ['welcome', 'room', 'shot']);
  const hit = { type: 'damage', id: 8, attacker: 7, hp: 67 };
  match.event(hit);
  assert.equal(events.at(-1), hit);
});

test('recovery does not spend ammo offline or let a rejected old write close the resumed seat', async t => {
  const { net, match, commands, inputs, errors } = session(t);
  match.snapshot(frame(2));
  const state = await match.start();
  match.event({ type: 'grenade-stock', round: 3, remaining: 1 });
  let rejectOld;
  const send = net.send;
  net.send = command => new Promise((resolve, reject) => { commands.push(command); rejectOld = reject; });
  match.update(2 * STEP, { fire: true, forward: 1 });
  assert.equal(state.me.ammo, 29);
  const sent = inputs.length;
  net.writer = null;
  match.update(.2, { fire: true });
  assert.equal(match.equip('pistol'), false);
  match.setPaused(true);
  assert.equal(inputs.length, sent);
  assert.equal(state.me.ammo, 29);
  net.writer = {};
  net.handshake = {};
  net.send = send;
  match.event({ ...welcome, inputSeq: 75 });
  match.event(room);
  match.snapshot(frame(30, { ack: 75, ammo: 24, yaw: 1.2, x: 8 }));
  match.setPaused(false);
  match.update(.2, { fire: true });
  assert.equal(state.me.ammo, 24);
  assert.equal(state.me.grenades, 1);
  assert.equal(state.me.yaw, 1.2);
  assert.equal(state.me.x, 8);
  rejectOld(Error('旧连接已关闭'));
  await new Promise(resolve => setImmediate(resolve));
  net.handshake = null;
  match.update(2 * STEP, { fire: true });
  assert.ok(inputs.at(-1).seq > 75);
  assert.deepEqual(commands.map(c => [c.type, c.shotSeq]), [['shot', 1], ['shot', 1]]);
  assert.equal(state.me.ammo, 23);
  assert.deepEqual(errors, []);
});

test('a cooperative round accepts its own interaction and final roster only', async t => {
  const active = { ...room, modeId: 'cordon', modeAdapter: 'zombies' };
  const { match, commands, errors } = session(t, { room: active });
  match.snapshot(frame(8));
  const state = await match.start();
  const offer = { type: 'coop-state', round: 3, self: { interaction: '无人机扫描' } };
  match.event({ ...offer, room: 'elsewhere' });
  assert.equal(match.interact(), false);
  match.event(offer);
  assert.equal(match.interact(), true);
  match.event({ ...active, phase: 'over', scores: [1, 0], winner: 0, players: [{ id: 7, score: 180 }] });
  match.snapshot(frame(10));
  assert.equal(state.phase, 'over');
  assert.equal(state.me.score, 180);
  assert.deepEqual(commands, [{ type: 'coop-interact' }]);
  assert.deepEqual(errors, []);
});

test('cancelling before the first datagram is silent, while a bad room reports one startup error', async t => {
  for (const action of ['abort', 'dispose', 'mismatch']) {
    const { controller, match, errors, events } = session(t);
    const ready = match.start();
    if (action === 'mismatch') match.event({ ...room, mapVersion: '3' });
    else if (action === 'abort') controller.abort();
    else match.dispose();
    await assert.rejects(ready, action === 'mismatch' ? /地图或模式/ : { name: 'AbortError' });
    assert.equal(errors.length, action === 'mismatch' ? 1 : 0);
    match.event({ type: 'damage', id: 7, hp: 1 });
    match.snapshot(frame(2));
    assert.equal(match.state.me, null);
    assert.deepEqual(events, [welcome, room]);
  }
});
