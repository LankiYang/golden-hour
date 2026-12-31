import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createMatchCore } from './match-core.js';
import { STEP } from './simulation.js';

// Already decoded packets. No Worker, room service, asset fetch, DOM or 3D
// engine is needed to feed the same prediction and game event handlers.
const mapData = { mapId: 'yard', version: '2', colliders: [] };
const modeId = 'tdm';
const room = { type: 'room', mapId: mapData.mapId, mapVersion: mapData.version, modeId, round: 1 };
function harness() {
  const connection = new EventTarget();
  const commands = [], inputs = [];
  let leaves = 0;
  Object.assign(connection, {
    id: 7,
    input(cmd) { inputs.push(cmd); },
    async send(cmd) { commands.push(cmd); },
    leave() { leaves++; },
  });
  function emit(type, detail) {
    connection.dispatchEvent(new CustomEvent(type, { detail }));
  }
  function released() {
    assert.equal(leaves, 1);
    for (const type of ['event', 'snapshot', 'disconnected'])
      assert.equal(getEventListeners(connection, type).length, 0, type);
  }
  return { connection, commands, inputs, emit, released };
}

test('a prepared adapter can deliver the first frame synchronously and own no host clock', async () => {
  const { connection, emit, inputs, commands, released } = harness();
  const controller = new AbortController();
  const events = [];
  const row = Object.freeze({ id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0,
    weapon: 'ar', ammo: 30, reserve: 90, reload: 0, cooldown: 0, ack: 0, shotAck: 0 });
  let joins = 0;
  const match = createMatchCore({
    mapData, modeId, connection, signal: controller.signal, onEvent: e => events.push(e),
    connect(net) {
      joins++;
      assert.equal(net, connection);
      emit('event', { type: 'welcome', inputSeq: 45, weapons: [{ id: 'ar', mag: 30, interval: .1, reload: 2 }] });
      emit('event', room);
      emit('snapshot', { tick: 8, time: 100, remaining: 1000, phase: 'live', players: [row], scores: [0, 0] });
    },
  });
  assert.equal(joins, 0);
  const joining = match.start();
  assert.equal(match.start(), joining);
  assert.equal(await joining, match.state);
  assert.equal(joins, 1);
  const { me, snapshots } = match.update(STEP, { fire: true, forward: 1, yawDelta: .25 });
  assert.equal(snapshots.a.byId.get(me.id), row);
  assert.equal(inputs[0].seq, 46);
  assert.equal(inputs[0].yaw, .25);
  assert.equal(me.ammo, 29);
  assert.equal(row.ammo, 30);
  assert.equal(commands[0].type, 'shot');
  assert.equal(events.at(-1).local, true);
  match.setPaused(true);
  assert.equal(inputs.at(-1).forward, 0);
  match.setPaused(false);
  emit('event', { type: 'damage', id: me.id, hp: 54 });
  assert.equal(me.hp, 54);
  match.dispose();
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  controller.abort();
  emit('event', { type: 'damage', id: me.id, hp: 0 });
  assert.equal(me.hp, 54);
  released();
});

test('a failed start rejects once, clears its timer and releases subscriptions', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const errors = [];
  for (const kind of ['throw', 'reject', 'mismatch', 'timeout', 'abort']) {
    const { connection, emit, released } = harness();
    const controller = new AbortController();
    const match = createMatchCore({
      mapData, modeId, connection, signal: controller.signal, onError: e => errors.push(e),
      connect() {
        if (kind === 'throw') throw Error(kind);
        if (kind === 'reject') return Promise.reject(Error(kind));
        if (kind === 'mismatch') emit('event', { ...room, mapVersion: '1' });
      },
    });
    const joining = match.start();
    if (kind === 'abort') controller.abort();
    if (kind === 'timeout') t.mock.timers.tick(45000);
    const reason = { mismatch: /地图或模式/, timeout: /超时/, abort: { name: 'AbortError' } }[kind];
    await assert.rejects(joining, reason ?? new RegExp(kind));
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    t.mock.timers.tick(45000);
    match.dispose();
    released();
  }
  assert.deepEqual(errors, []);
});

for (const terminal of ['round-end', 'room']) {
  test('network ' + terminal + ' before the first snapshot settles startup without a later timeout', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    for (const cooperative of [false, true]) {
      const { connection, emit, released, inputs, commands } = harness();
      const errors = [];
      const active = { ...room, phase: 'live', modeId: cooperative ? 'cordon' : modeId };
      const match = createMatchCore({
        mapData, modeId: active.modeId, connection, networked: true, cooperative,
        onError: error => errors.push(error),
        connect() {
          emit('event', { type: 'welcome', weapons: [] });
          emit('event', active);
        },
      });
      const started = match.start();
      const result = { scores: [4, 3], winner: 0, round: active.round };
      emit('event', terminal === 'room' ? { ...active, ...result, phase: 'over' } : { ...result, type: terminal });
      emit('snapshot', { tick: 10, phase: 'live', players: [{ id: 7, alive: true }] });
      t.mock.timers.tick(45001);
      const state = await started;
      assert.equal(state, match.state);
      assert.equal(state.phase, 'over');
      assert.equal(state.me, null);
      assert.deepEqual(state.scores, result.scores);
      assert.equal(state.winner, 0);
      assert.deepEqual(errors, []);
      match.update(STEP, { forward: 1, fire: true });
      assert.deepEqual(inputs, []);
      assert.deepEqual(commands, []);
      assert.equal(getEventListeners(connection, 'event').length, 1, 'the room still owns the session');
      match.dispose();
      released();
    }
  });
}

test('an initial equip rejection stops the load instead of opening with a different gun', async () => {
  const { connection, emit, commands, released } = harness();
  const match = createMatchCore({
    mapData, modeId, connection,
    connect() {
      emit('event', { type: 'welcome', weapons: [] });
      emit('event', { type: 'equip-rejected', requested: 'rpk' });
    },
  });
  await assert.rejects(match.start({ initialEquip: 'rpk' }), /无法装备/);
  assert.deepEqual(commands, [{ type: 'equip', weapon: 'rpk' }]);
  released();
});

test('the first-person melee clock holds on pause, contacts once and resets on death or a new life', async t => {
  const { connection, emit, commands } = harness();
  const events = [];
  const frame = (tick, alive) => emit('snapshot', {
    tick, time: tick * STEP * 1000, remaining: 5000, phase: 'live', scores: [0, 0],
    players: [{ id: 7, x: 0, y: 0, z: 0, alive, hp: alive ? 100 : 0, pitch: 0, yaw: 0,
      weapon: 'ar', ammo: 30, reserve: 90, reload: 0, cooldown: 0, ack: 0 }],
  });
  const match = createMatchCore({ mapData, modeId, connection, onEvent: e => events.push(e), connect() {
    emit('event', { type: 'welcome', weapons: [{ id: 'ar', mag: 30, interval: .1, reload: 2 }] });
    emit('event', room);
    frame(2, true);
  } });
  t.after(() => match.dispose());
  const state = await match.start();
  assert.equal(state.meleeTime, 0);
  match.update(.01, { melee: true });
  assert.equal(state.meleeTime, .45);
  assert.equal(events.at(-1).type, 'melee');
  match.update(.1, { fire: true });
  match.setPaused(true);
  match.update(.5);
  assert.equal(state.meleeTime, .35);
  match.setPaused(false);
  match.update(.084, { fire: true });
  assert.equal(commands.length, 0);
  match.update(.001, { yaw: .2 });
  assert.equal(commands[0].yaw, .2);
  assert.ok(Math.abs(state.meleeTime - .265) < 1e-8);
  for (let i = 0; i < 3; i++) match.update(.1, { fire: true });
  assert.deepEqual(commands.map(c => c.type), ['melee']);
  assert.equal(state.meleeTime, 0);
  match.update(.01, { fire: true });
  assert.equal(commands.at(-1).type, 'shot');
  match.update(.01, { melee: true });
  match.update(.08);
  emit('event', { type: 'kill', victim: 7, killer: 8, respawn: 3 });
  assert.equal(state.meleeTime, 0);
  frame(60, false);
  frame(240, true);
  match.update(.1);
  match.update(.1);
  assert.equal(state.meleeTime, 0);
  assert.deepEqual(commands.map(c => c.type), ['melee', 'shot']);
});

test('local single-shot buffer never predicts two unconfirmed rounds across a render hitch', async t => {
  const { connection, emit, commands } = harness();
  const row = { id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0,
    weapon: 'smg', ammo: 48, reserve: 240, reload: 0, cooldown: 0, ack: 0, shotAck: 0 };
  const frame = (tick, shotAck) => emit('snapshot', { tick, time: tick * STEP * 1000, remaining: 5000,
    phase: 'live', players: [{ ...row, shotAck, ammo: row.ammo - shotAck }], scores: [0, 0] });
  const match = createMatchCore({
    mapData, modeId, connection,
    connect() {
      emit('event', { type: 'welcome', weapons: [{ id: 'smg', mag: 48, interval: 60 / 780, reload: 1.87 }] });
      emit('event', room);
      frame(2, 0);
    },
  });
  t.after(() => match.dispose());
  await match.start({ waitForShotAck: true });
  const fire = dt => match.update(dt, { fire: true });
  fire(1 / 60);
  frame(4, 0);
  fire(1 / 12);
  fire(1 / 144);
  assert.equal(commands.length, 1);
  assert.equal(match.state.me.ammo, 47);
  frame(8, 1);
  fire(1 / 144);
  assert.equal(commands.length, 2);
  assert.equal(match.state.me.ammo, 46);
  frame(10, 2);
  assert.equal(match.state.me.ammo, 46);
});

test('only the local worker holds a fresh tap at the truncated five-tick cutoff, and interruptions discard it', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const action of ['tap', 'continuous', 'expired', 'pause', 'reload', 'swap', 'respawn', 'network']) {
    const { connection, emit, commands } = harness();
    const frame = (tick, cooldown, alive = true) => emit('snapshot', {
      tick, time: tick * STEP * 1000, remaining: 3000, phase: 'live', scores: [0, 0],
      players: [{ id: 7, x: 0, y: 0, z: 0, alive, hp: 100, pitch: 0, yaw: 0, weapon: 'ar',
        ammo: tick === 2 ? 30 : 29, reserve: 90, reload: 0, cooldown, ack: 0, shotAck: tick === 2 ? 0 : 1 }],
    });
    const match = createMatchCore({ mapData, modeId, connection, connect() {
      emit('event', { type: 'welcome', weapons: [{ id: 'ar', mag: 30, interval: .1, reload: 2 }, { id: 'pistol' }] });
      emit('event', room);
      frame(2, 0);
    } });
    t.after(() => match.dispose());
    await match.start({ waitForShotAck: action !== 'network' });
    const shots = () => commands.filter(c => c.type === 'shot').length;
    match.update(STEP, { fire: true });
    frame(4, 83); // 83.9 ms would still be outside Go's 83.33 ms window.
    match.update(.1, { fire: action === 'continuous' });
    match.update(STEP, { fire: true });
    if (action === 'network') {
      assert.equal(shots(), 2, 'other adapters retain the original render clock');
      continue;
    }
    assert.equal(shots(), 1, action);
    assert.equal(match.state.me.ammo, 29);
    if (action === 'expired') now += 200; // Real time, even if the next frame delta is capped.
    if (action === 'pause') { match.setPaused(true); match.setPaused(false); }
    if (action === 'reload') {
      match.update(STEP, { reload: true });
      emit('event', { type: 'reload-rejected', nonce: 1 });
    }
    if (action === 'swap') {
      assert.equal(match.equip('pistol'), true);
      emit('event', { type: 'equip-rejected' });
    }
    if (action === 'respawn') frame(6, 0, false);
    frame(8, 0);
    match.update(STEP);
    assert.equal(shots(), action === 'tap' ? 2 : 1, action);
  }
});

test('the M12 insert timer cannot hide an earlier shot cooldown or delay an interruptible shell', async t => {
  const { connection, emit, commands } = harness();
  const frame = (tick, cooldown, reload = 0) => emit('snapshot', {
    tick, time: tick * STEP * 1000, remaining: 3000, phase: 'live', scores: [0, 0],
    players: [{ id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0, weapon: 'shotgun',
      ammo: tick === 2 || tick >= 36 ? 3 : 2, reserve: tick >= 36 ? 24 : 25,
      reload, cooldown, ack: 0, shotAck: tick === 2 ? 0 : 1 }],
  });
  const match = createMatchCore({ mapData, modeId, connection, connect() {
    emit('event', { type: 'welcome', weapons: [{ id: 'shotgun', mag: 6, interval: .8, reloadStep: .4 }] });
    emit('event', room);
    frame(2, 0);
  } });
  t.after(() => match.dispose());
  await match.start({ waitForShotAck: true });
  // Fire at tick 2 (ready at 50), then begin a 24-tick insert at tick 12.
  match.update(STEP, { fire: true });
  frame(4, 766);
  match.update(.1);
  match.update(.1, { reload: true });
  frame(14, 600, 366);
  for (let i = 0; i < 7; i++) match.update(.1);
  // The next insert ends at tick 60, masking the old shot deadline.
  frame(42, 300, 300);
  match.update(STEP, { fire: true });
  assert.equal(match.state.me.reloading, true);
  assert.deepEqual(commands.map(c => c.type), ['shot', 'reload']);
  frame(48, 200, 200);
  match.update(STEP);
  assert.equal(match.state.me.reloading, false);
  assert.deepEqual(commands.map(c => c.type), ['shot', 'reload', 'shot']);
});

for (const action of ['swap', 'grenade', 'pause', 'respawn']) {
  test('an early round precedes ' + action + ' without losing a tap or replaying a stale command', async t => {
    const { connection, emit, commands } = harness();
    const row = { id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0,
      weapon: 'ar', ammo: 30, reserve: 90, reload: 0, cooldown: 0, ack: 0 };
    const frame = (tick, shotAck, alive = true) => emit('snapshot', { tick, time: tick * STEP * 1000,
      remaining: 5000, phase: 'live', players: [{ ...row, alive, shotAck, ammo: row.ammo - shotAck }], scores: [0, 0] });
    const match = createMatchCore({ mapData, modeId, connection, connect() {
      emit('event', { type: 'welcome', weapons: [{ id: 'ar', mag: 30, interval: .1 }, { id: 'pistol' }] });
      emit('event', { ...room, modeState: { equipment: [{ id: 'frag', perLife: 2 }] } });
      frame(1, 0);
    } });
    t.after(() => match.dispose());
    await match.start({ waitForShotAck: true, slots: { primary: 'ar', secondary: 'pistol' } });
    match.update(1 / 240, { fire: true });
    match.update(1 / 240, action === 'grenade' ? { grenade: true, yaw: .4 } : { equip: 'swap' });
    frame(2, 0);
    match.update(STEP, { yaw: .7 });
    assert.deepEqual(commands.map(c => c.type), ['shot']);
    if (action === 'pause') { match.setPaused(true); match.setPaused(false); }
    if (action === 'respawn') frame(3, 0, false);
    frame(4, 1);
    match.update(STEP);
    match.update(STEP);
    if (action === 'swap') assert.deepEqual(commands.slice(1), [{ type: 'equip', weapon: 'pistol' }]);
    else if (action === 'grenade') assert.deepEqual(commands.slice(1),
      [{ type: 'use-equipment', equipment: 'frag', round: 1, yaw: .4, pitch: 0 }]);
    else assert.equal(commands.length, 1);
  });
}

test('a final room between snapshots corrects the winning score without mutating snapshot history', async t => {
  const { connection, emit } = harness();
  const row = { id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0,
    weapon: 'ar', ammo: 20, reserve: 90, reload: 0, cooldown: 0, ack: 0, kills: 27, deaths: 1, score: 2700 };
  const match = createMatchCore({ mapData, modeId, connection, connect() {
    emit('event', { type: 'welcome', weapons: [{ id: 'ar', mag: 30, interval: .1 }] });
    emit('event', room);
    emit('snapshot', { tick: 14, time: 250, remaining: 3000, phase: 'live', players: [row], scores: [39, 31] });
  } });
  t.after(() => match.dispose());
  await match.start();
  emit('event', { type: 'kill', killer: 7, victim: 8, kills: 28, scores: [40, 31] });
  emit('event', { type: 'round-end', winner: 0, scores: [40, 31] });
  emit('event', { ...room, phase: 'over', players: [{ id: 7, kills: 28, deaths: 1, score: 2800 }] });
  assert.equal(match.state.me.score, 2800);
  assert.equal(match.state.me.kills, 28);
  assert.equal(row.score, 2700);
});

test('deployment waits for the selected weapon and one presentation, ignoring stale callbacks', async () => {
  for (const cancel of [false, true]) {
    const { connection, emit, commands } = harness();
    const view = [];
    const row = { id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0,
      ammo: 30, reserve: 90, reload: 0, cooldown: 0, ack: 0, shotAck: 0 };
    const frame = (tick, weapon) => emit('snapshot', { tick, time: tick * 1000 * STEP,
      remaining: 3000, phase: 'countdown', players: [{ ...row, weapon }], scores: [0, 0] });
    const match = createMatchCore({
      mapData, modeId, connection, onDeployment: ready => view.push(ready),
      connect() {
        emit('event', { type: 'welcome', weapons: [] });
        emit('event', { ...room, deploying: true });
        frame(2, 'ar');
      },
    });
    const joining = match.start({ initialEquip: 'smg' });
    assert.equal(view.length, 0);
    frame(4, 'smg');
    await joining;
    frame(6, 'smg');
    assert.equal(view.length, 1);
    assert.deepEqual(commands, [{ type: 'equip', weapon: 'smg' }]);
    if (cancel) match.dispose();
    view[0]();
    view[0]();
    assert.deepEqual(commands.slice(1), cancel ? [] : [{ type: 'scene-ready', round: 1 }]);
    match.dispose();
  }
});

test('cooperative status, cues and hit feedback follow the active worker round and pause clock', async t => {
  for (const cooperative of [true, false]) {
    const { connection, emit, commands } = harness();
    const events = [], event = e => emit('event', e);
    const modeId = cooperative ? 'cordon' : 'tdm';
    const roster = { ...room, room: 'solo', modeId, round: 3, phase: 'live', modeState: { wave: 1 } };
    const actor = { id: 0x80000001, kind: 0, x: 0, y: 0, z: -2 };
    const row = { id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0,
      weapon: 'ar', ammo: 30, reserve: 90, reload: 0, cooldown: 0, ack: 0, kills: 0 };
    const frame = (tick, zombies, alive = true) => emit('snapshot', { tick, time: tick * STEP * 1000,
      remaining: 3000, phase: 'live', players: [{ ...row, alive }], scores: [0, 0], zombies });
    const match = createMatchCore({ mapData, modeId, cooperative, connection, onEvent: e => events.push(e),
      connect() {
        event({ type: 'welcome', weapons: [{ id: 'ar', mag: 30, interval: .1 }] });
        event(roster);
        frame(2, [actor]);
      },
    });
    t.after(() => match.dispose());
    const state = await match.start();
    const offer = { type: 'coop-state', round: 3, wave: 1, self: { interaction: '无人机扫描' } };
    const cue = { type: 'coop-cue', round: 3, direction: '北侧', seconds: 2 };
    const hit = { type: 'zombie-hit', attacker: 7, id: actor.id, kill: true, head: true, zone: 'head' };
    events.length = 0;
    event(offer);
    event(cue);
    event(hit);
    if (!cooperative) {
      assert.deepEqual(events, []);
      assert.equal(match.interact(), false);
      match.update(STEP, { interact: true });
      assert.deepEqual(commands, []);
      continue;
    }
    assert.equal(state.coop, offer);
    assert.equal(state.cue, cue);
    assert.deepEqual(state.zombies, [actor]);
    assert.deepEqual(events, [offer, cue, hit]);
    assert.equal(state.me.kills, 0);
    assert.equal(state.room, roster);
    assert.equal(match.interact(), true);
    match.update(.5, { interact: true });
    assert.deepEqual(commands, [{ type: 'coop-interact' }]);
    match.setPaused(true);
    match.update(20, { interact: true });
    assert.equal(state.coopAge, .5);
    assert.equal(state.cue, cue);
    match.setPaused(false);
    event({ ...offer, round: 2 });
    event({ ...offer, room: 'other' });
    event({ ...hit, round: 4 });
    event({ ...cue, round: 2 });
    event({ type: 'round-end', round: 2, scores: [0, 0], winner: 1 });
    assert.deepEqual(events, [offer, cue, hit]);
    assert.equal(state.coopAge, .5);
    frame(4);
    frame(2, [actor]);
    assert.deepEqual(state.zombies, []);
    match.update(1.5);
    assert.equal(state.cue, null);
    event({ ...offer });
    assert.equal(state.coopAge, 0);
    frame(6, [], false);
    assert.equal(match.interact(), false, 'a prior scan cannot consume the rescue prompt');
    event({ ...offer, self: { interaction: '自救', down: 10 } });
    match.update(STEP, { interact: true });
    assert.equal(commands.length, 2);
    const modeState = { wave: 1, result: '小队失去战斗能力', personal: { 7: { kicks: 1 } } };
    event({ type: 'round-end', round: 3, modeState, scores: [1, 0], winner: 1 });
    event({ type: 'round-end', round: 3, modeState: {}, scores: [0, 1], winner: 0 });
    assert.equal(state.room.modeState, modeState);
    assert.equal(state.winner, 1);
    const last = { ...roster, phase: 'over', players: [{ id: 7, kills: 1, score: 150, deaths: 1 }], modeState };
    event(last);
    events.length = 0;
    event(offer);
    event(cue);
    event(hit);
    event(roster);
    frame(8, [actor]);
    assert.deepEqual(events, []);
    assert.equal(state.room, last);
    assert.equal(state.room.modeState, modeState);
    assert.equal(state.me.kills, 1);
    assert.equal(state.me.score, 150);
    assert.equal(match.interact(), false);
    assert.equal(state.phase, 'over');
    assert.deepEqual(state.zombies, []);
  }
});

test('a final cooperative roster is sufficient to stop the worker and retain its authoritative totals', async t => {
  const { connection, emit } = harness();
  const modeId = 'cordon-relay', pauses = [];
  connection.setPaused = value => pauses.push(value);
  const row = { id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0,
    weapon: 'ar', ammo: 10, reserve: 90, reload: 0, cooldown: 0, ack: 0, kills: 2, score: 250 };
  const roster = { ...room, modeId, phase: 'live' };
  const frame = { tick: 2, time: 100, remaining: 500, phase: 'live', players: [row], scores: [2, 0] };
  const match = createMatchCore({ mapData, modeId, cooperative: true, connection, connect() {
    emit('event', { type: 'welcome', weapons: [{ id: 'ar', mag: 30, interval: .1 }] });
    emit('event', roster);
    emit('snapshot', frame);
  } });
  t.after(() => match.dispose());
  const state = await match.start();
  const modeState = { result: '限时守点完成', wave: 2 };
  emit('event', { ...roster, phase: 'over', modeState, winner: 0, scores: [3, 0],
    players: [{ id: 7, kills: 3, score: 400 }] });
  emit('event', { type: 'round-end', round: 1, winner: 1, scores: [0, 0] });
  emit('snapshot', { ...frame, phase: 'over', tick: 4 });
  assert.equal(state.phase, 'over');
  assert.equal(state.room.modeState, modeState);
  assert.equal(state.me.score, 400);
  assert.equal(state.winner, 0);
  assert.deepEqual(state.scores, [3, 0]);
  assert.deepEqual(pauses, [true]);
});

test('the current shotgun build changes cosmetic traces only, never the shot command', async () => {
  const { connection, emit, commands, released } = harness();
  const events = [];
  const spec = { id: 'shotgun', mag: 6, interval: .8, reload: 2.4, pellets: 8, range: 45, spread: .045 };
  const match = createMatchCore({ mapData, modeId, connection, onEvent: e => events.push(e), connect() {
    emit('event', { type: 'welcome', weapons: [spec] });
    emit('event', room);
    emit('snapshot', { tick: 8, time: 100, remaining: 1000, phase: 'live', scores: [0, 0],
      players: [{ id: 7, x: 0, y: 0, z: 0, alive: true, hp: 100, pitch: 0, yaw: 0, weapon: spec.id,
        ammo: 6, reserve: 30, reload: 0, cooldown: 0, ack: 0, shotAck: 0 }] });
  } });
  await match.start();
  const spread = .045 * .72 * .74;
  emit('event', { type: 'loadout', weapons: [{ ...spec, spread }] });
  match.update(STEP, { fire: true });
  assert.equal(commands.length, 1);
  const [shot] = commands;
  assert.equal(shot.type, 'shot');
  assert.equal(match.state.me.ammo, 5);
  const effect = events.at(-1);
  assert.equal(effect.local, true);
  for (const [field, value] of Object.entries({ spread, range: 45, pellets: 8 })) {
    assert.equal(effect[field], value);
    assert.equal(Object.hasOwn(shot, field), false);
  }
  match.dispose();
  released();
});

function remoteHarness(t, { weapon = 'ar', interval = .1, rttMs = 0, spawn, phase = 'live' } = {}) {
  const { connection, commands, inputs, emit } = harness();
  const events = [], pauses = [];
  let now = 800;
  t.mock.method(performance, 'now', () => now);
  connection.metrics = { rttMs };
  connection.setPaused = paused => pauses.push(paused);
  const roster = { ...room, room: 'online', phase, deploying: phase === 'countdown',
    modeState: { equipment: [{ id: 'frag', perLife: 2 }] } };
  const welcome = { type: 'welcome', inputSeq: 6, weapons: [
    { id: weapon, mag: 30, interval, reload: 2 }, { id: 'pistol', mag: 15, interval: .16, reload: 1.3 },
  ] };
  const event = value => emit('event', value);
  const row = { id: 7, alive: true, hp: 100, deaths: 0, kills: 2, x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, ground: true, weapon, ammo: 30, reserve: 90,
    ack: 6, shotAck: 0, cooldown: 0, reload: 0, ...spawn };
  const frame = (tick, patch = {}, extra = {}) => emit('snapshot', {
    tick, time: 2800000 + Math.floor(tick * STEP * 1000), phase: 'live', scores: [2, 0], remaining: 5000,
    players: [Object.freeze({ ...row, ...patch }), { id: 8 }], ...extra,
  });
  const match = createMatchCore({
    networked: true, connection, modeId, mapData, onEvent: e => events.push(e),
    connect() { event(welcome); event(roster); frame(60, {}, { phase }); },
  });
  t.after(() => match.dispose());
  const started = match.start({ slots: { primary: weapon, secondary: 'pistol' },
    waitForShotAck: false, initialEquip: 'pistol' });
  function advance(ms, input = {}) {
    now += ms;
    return match.update(Math.min(ms / 1000, .1), input);
  }
  return { match, state: match.state, commands, inputs, events, pauses, welcome, roster,
    frame, event, advance, started, elapse(ms) { now += ms; } };
}

test('a network round inherits input and shot sequences and reconciles rejections exactly once', async t => {
  const { match, started, state, commands, inputs, events, frame, advance } = remoteHarness(t, {
    phase: 'countdown', spawn: { ack: 1507, shotAck: 731 },
  });
  assert.equal(await started, state);
  advance(20, { fire: true });
  assert.deepEqual(commands, [], 'the room owner handles deployment and the initial selection');
  assert.equal(inputs.length, 0);
  frame(62);
  advance(40, { fire: true, forward: 1 });
  assert.equal(commands[0].shotSeq, 732);
  assert.equal(commands[0].tick, 58, 'command targets the interpolated view, not local uptime');
  assert.equal(inputs[0].seq, 1508);
  assert.equal(state.me.ammo, 29);
  frame(64);
  assert.equal(state.me.ammo, 29, 'an unprocessed command stays predicted');
  frame(68, { shotAck: 732, ammo: 30 });
  assert.equal(state.me.ammo, 30, 'processed but rejected');
  const samples = state.snapshots;
  frame(66, { ammo: 1 });
  frame(68, { ammo: 0 });
  frame(70, {}, { players: [{ id: 8 }] });
  assert.equal(state.tick, 68);
  assert.equal(state.snapshots, samples);
  assert.equal(state.me.ammo, 30);
  advance(100, { fire: true });
  assert.equal(commands[1].shotSeq, 733);
  frame(72, { shotAck: 733, ammo: 29 });
  assert.equal(state.me.ammo, 29);
  assert.equal(events.filter(e => e.type === 'shot' && e.local).length, 2);
  assert.deepEqual(state.players.map(p => p.id), [8]);
  assert.equal(match.equip('smg'), false);
});

test('a restored live seat keeps confirmed grenades and resets stale actions, aim, movement and shot numbering', t => {
  const { match, state, commands, inputs, frame, event, welcome, advance, pauses } = remoteHarness(t);
  event({ type: 'grenade-stock', remaining: 1, round: 1 });
  advance(50, { fire: true, forward: 1, yawDelta: 2 });
  advance(5, { equip: 'swap' });
  assert.equal(commands.length, 1);
  match.setPaused(true);
  assert.equal(inputs.at(-1).forward, 0);
  assert.deepEqual(pauses, [], 'no remote pause command');
  const before = inputs.length;
  event({ ...welcome, inputSeq: 90 });
  match.setPaused(false);
  assert.equal(match.equip('pistol'), false);
  advance(80, { fire: true, forward: 1 });
  assert.equal(inputs.length, before);
  frame(70, { ack: 95, x: .7, yaw: -.4, pitch: .1, ammo: 12, cooldown: 300, reload: 300 });
  assert.equal(state.me.x, .7);
  assert.equal(state.me.yaw, -.4);
  assert.equal(state.me.pitch, .1);
  assert.equal(state.me.grenades, 1);
  assert.equal(state.me.life, 1);
  assert.equal(state.me.reloading, true);
  assert.equal(state.snapshots.a.tick, 70);
  advance(20, { fire: true });
  assert.equal(inputs[before].seq, 96);
  assert.equal(commands.length, 1);
  frame(90, { ack: 96 });
  advance(20, { fire: true });
  assert.deepEqual(commands.map(c => [c.type, c.shotSeq]), [['shot', 1], ['shot', 1]]);
  event(welcome);
  frame(100, { yaw: 1, deaths: 1 });
  assert.equal(state.me.yaw, 1);
  assert.equal(state.me.life, 2);
  assert.equal(state.me.grenades, 2, 'the substitute died and respawned while offline');
});

test('network cooldown uses a bounded travel estimate, holds one short tap and expires stale input', t => {
  const { match, state, commands, frame, advance, elapse } = remoteHarness(t, {
    spawn: { cooldown: 183 }, rttMs: 100,
  });
  advance(0, { fire: true });
  assert.equal(state.me.ammo, 30, 'a truncated 183 ms could be outside the server buffer');
  advance(2);
  assert.equal(commands.length, 1, 'fresh tap reaches the legal window after transit');
  frame(62, { ammo: 29, shotAck: 1, cooldown: 300 });
  advance(100);
  advance(5, { fire: true });
  elapse(160);
  frame(72, { ammo: 29, shotAck: 1, cooldown: 0 });
  advance(2);
  assert.equal(commands.length, 1, 'no delayed tap after the 150 ms window');
  advance(20, { fire: true });
  advance(5, { grenade: true });
  assert.equal(commands.length, 2);
  elapse(300);
  advance(10, { fire: true });
  assert.equal(match.equip('pistol'), false);
  frame(92, { ammo: 28, shotAck: 2, cooldown: 0 });
  advance(20);
  assert.deepEqual(commands.map(c => c.type), ['shot', 'shot']);
  advance(10, { melee: true });
  match.setPaused(true);
  match.setPaused(false);
  advance(100);
  advance(100);
  assert.equal(commands.length, 2, 'no stale contact after a pause');
});

test('network interrupts protect an early shot, and a missed reload timer cannot pin the weapon', t => {
  const { state, commands, advance, frame } = remoteHarness(t);
  advance(20, { fire: true });
  advance(5, { equip: 'swap' });
  frame(62);
  advance(20);
  assert.equal(commands.length, 1);
  frame(64, { shotAck: 1, ammo: 29 });
  advance(20);
  assert.deepEqual(commands[1], { type: 'equip', weapon: 'pistol' });
  frame(66, { weapon: 'pistol', ammo: 9, shotAck: 1, cooldown: 350 });
  advance(20, { reload: true });
  assert.equal(state.me.reloading, true);
  frame(68, { weapon: 'pistol', ammo: 9, shotAck: 1 });
  assert.equal(state.me.reloading, true);
  frame(160, { weapon: 'pistol', ammo: 15, reserve: 84, shotAck: 1 });
  assert.equal(state.me.reloading, false);
  assert.equal(state.me.ammo, 15);
});

test('a late datagram cannot revive a killed seat or reopen a settled network room', t => {
  const { state, frame, event, roster, commands, advance } = remoteHarness(t);
  event({ type: 'kill', victim: 7, killer: 8, respawn: 3, round: 1 });
  frame(62);
  advance(20, { fire: true });
  assert.equal(state.me.alive, false);
  assert.equal(commands.length, 0);
  frame(66, { alive: false, deaths: 1 });
  frame(250, { deaths: 1 });
  assert.equal(state.me.life, 2);
  event({ ...roster, phase: 'over', winner: 1, scores: [9, 10],
    players: [{ id: 7, score: 350, kills: 3, deaths: 1 }] });
  frame(252, { deaths: 1 });
  advance(20, { fire: true });
  assert.equal(state.phase, 'over');
  assert.deepEqual(state.scores, [9, 10]);
  assert.equal(state.me.score, 350);
  assert.equal(commands.length, 0);
});

test('the terminal datagram still permits a resume receipt until the reliable result arrives', t => {
  const { state, frame, event, events, commands, inputs, welcome, roster, advance } = remoteHarness(t);
  frame(62, { kills: 3 }, { phase: 'over', scores: [3, 0] });
  const resume = { ...welcome, id: 7, room: roster.room, inputSeq: 82,
    completedShots: { round: roster.round, shots: 4, hits: 3, head: 1 } };
  const previous = events.length;
  event({ ...resume, room: 'other' });
  event({ ...resume, id: 8 });
  event(resume);
  assert.deepEqual(events.slice(previous), [resume]);
  assert.equal(state.phase, 'over');
  assert.deepEqual(state.scores, [3, 0]);
  advance(30, { fire: true, forward: 1 });
  frame(64, {}, { phase: 'live' });
  assert.equal(state.phase, 'over');
  assert.equal(inputs.length, 0);
  assert.equal(commands.length, 0);
  event({ ...roster, phase: 'over', winner: 0, scores: [3, 0] });
  event(resume);
  assert.deepEqual(events.slice(previous).map(e => e.type), ['welcome', 'room']);
});

test('the deciding hit can follow an over datagram but cannot reopen input or change the final score', t => {
  const { state, frame, event, events, commands, advance } = remoteHarness(t);
  frame(62, { kills: 3 }, { phase: 'over', scores: [3, 0] });
  const damage = { type: 'damage', attacker: 7, id: 8, hp: 0 };
  const kill = { type: 'kill', killer: 7, victim: 8, kills: 3, round: 1 };
  event(damage);
  event(kill);
  assert.deepEqual(events.slice(-2), [damage, kill]);
  event({ type: 'round-end', round: 1, scores: [3, 0] });
  event(kill);
  frame(64);
  advance(20, { fire: true });
  assert.equal(events.at(-1).type, 'round-end');
  assert.deepEqual(state.scores, [3, 0]);
  assert.equal(commands.length, 0);
});

test('an upstream movement outage cannot exhaust the server input sequence window', t => {
  const { inputs, frame, advance } = remoteHarness(t);
  for (let i = 1; i <= 180; i++) {
    advance(100, { forward: 1 });
    frame(60 + i * 6);
  }
  const latest = inputs.at(-1);
  assert.ok(latest.seq > 6 && latest.seq <= 6 + 1024);
  frame(1142, { ack: latest.seq });
  advance(40, { right: 1 });
  assert.ok(inputs.at(-1).seq > latest.seq);
  assert.equal(inputs.at(-1).right, 1);
});
