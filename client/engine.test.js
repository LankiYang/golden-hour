import { syncActionClip } from "./native-room.js";
import { actionsFor } from "./action-policy.js";
import { test } from "node:test";
import { getEventListeners } from "node:events";
import assert from "node:assert/strict";
import { hotelScene } from "./maps/hotel-scene.js";
import { Engine } from "./engine.js";
import { OnlineKills } from "./online-kills.js";
import { bindNativeRuntime } from "./native-runtime.js";
import { STEP, SPRINT, CROUCH, SLIDE, JUMP } from "./simulation.js";
import { World } from './simulation.js';
import { Vector3 } from 'three';

function fixture() {
  const vector = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } });
  let time = 0;
  const p = {
    e: { x: 0, y: 0, z: 0, h: 1.8, onGround: true }, pos: vector(), vel: vector(),
    alive: true, yaw: 0, adsK: 0, stance: "stand", pvx: 6.9, pvz: 0,
    sprinting: false, sprintTime: 0, airTime: 0, stepPhase: 0, bobAmt: 0,
    ev: { stance: 0, sprint: 0, sprintEnd: 0 }, accR: 0, accF: 0,
    _footfall() {}, _camera() {},
  };
  const ctx = p.ctx = {
    hotel: { inPool: () => false, pool: { water: 0 } }, audio: {},
    settings: {}, match: { actors: [], bots: [] }, botCtx: { createCharacter() {} },
    arsenal: { slots: [{ def: { id: "ar" } }] },
    hud: { e: { hpname: {} } },
  };
  const debug = { player: p, ctx, input: { locked: false, touchActive: false, held: () => false },
    gfx: { scene: { children: [] } }, match: ctx.match };
  const runtime = bindNativeRuntime({ debug, G: {}, three: {} }, { nativeScene: hotelScene });
  const engine = new Engine({ id: 1, writer: {}, input() {} }, { now: () => time, runtime });
  const update = engine.update.bind(engine);
  engine.update = (dt, arsenal) => { time += dt * 1000; return update(dt, arsenal); };
  engine.active = true;
  engine.phase = "live";
  engine.roundStarted = true;
  engine.count = 0;
  engine.previousPosition = { x: 0, y: 0, z: 0 };
  engine.visualVelocity = { x: 6.9, z: 0 };
  engine.predicted = { x: 0, y: 0, z: 0, vx: 6.9, vy: 0, vz: 0, ground: true, crouch: false };
  engine.readInput = () => ({ seq: ++engine.seq });
  engine.world = { move(m) { m.x += m.vx * STEP; } };
  engine.renderRemotes = () => {};
  const ars = { blocksSprint: () => false };
  const snapshot = (x) => engine.snapshot({ phase: "live", remaining: 1000, scores: [0, 0], time: 100,
    players: [{ ...engine.predicted, id: 1, x, alive: true, hp: 100, team: 0,
      ack: engine.seq, weapon: "ar", reload: 0, ammo: 30, reserve: 150 }] });
  return { engine, p, ars, snapshot, debug };
}

test('online M200 equipment sends attachment IDs and uses the returned magazine spec', () => {
  const { engine, debug } = fixture();
  const build = { magazine: 'm200ext', optic: 'm200long', muzzle: 'm200quiet' };
  Object.assign(debug, { m200Art: { build: () => build } });
  const slot = { def: { id: 'm200', mag: 8, reserve: 40, mobility: .78, adsMove: .5084 }, ammo: 8 };
  engine.ctx.arsenal = { slots: [slot], def: slot.def };
  assert.deepEqual(engine.equipCommand('m200'), { type: 'equip', weapon: 'm200', m200Build: build });
  engine.applyEvent({ type: 'loadout', weapons: [{ id: 'm200', interval: 60/38, mag: 8, reserve: 40, pellets: 1 }] });
  assert.equal(slot.def.mag, 8);
  assert.equal(slot.def.reserve, 40);
  assert.equal(slot.def.rpm, 38);
  const world = new World([{ min: [-100, -1, -100], max: [100, 0, 100] }]);
  const state = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ground: true };
  for (let tick=0;tick<60;tick++) world.move(state, { forward: 1, right: 0, yaw: 0, buttons: 8 }, engine.movement());
  assert.ok(Math.abs(state.vz + 4.6*.65*.78*.5084) < 1e-8);
});

test('reconnecting M200 players restore their authoritative attachments until the next deployment', () => {
  const { engine, debug } = fixture();
  const build = { optic: 'm200long', magazine: 'm200ext' };
  const shown = [];
  engine.ctx.vm = { id: 'm200', show(id, restored) {
    assert.equal(slot.def.build, restored, 'the arsenal must own the restored build before the viewmodel is shown');
    shown.push([id, restored]);
  } };
  Object.assign(debug, { m200Art: { stats: (id, restored) => ({ id, build: restored, mobility: .78, adsMove: .5084, zoom: 4.4025 }) } });
  const slot = { def: { id: 'm200', build: { camo: 'field', magazine: 'std' } } };
  engine.ctx.arsenal.slots = [slot];
  engine.applyEvent({ type: 'welcome', weapons: [{ id: 'm200', interval: 60/38, mag: 8, reserve: 40, pellets: 1 }], m200Build: build });
  assert.equal(slot.def.mag, 8);
  assert.equal(slot.def.zoom, 4.4025);
  assert.deepEqual(slot.def.build, { camo: 'field', ...build });
  assert.deepEqual(shown, [['m200', slot.def.build]]);
});

test('online empty reload waits for a refill and suppresses repeated reload requests', () => {
  const { engine } = fixture(), commands = [];
  const slot = { def: { id: 'pistol' }, ammo: 0, reserve: 90 };
  const arsenal = engine.ctx.arsenal = { slot, slots: [slot], state: 'ready', clip: {} };
  engine.ctx.vm = { release() {} };
  engine.nativeRoom = { reload() { engine.ctx.arsenal.state = 'reload'; } };
  engine.net.send = async command => { commands.push(command.type); };
  const frame = (reload, ammo, reserve) => engine.reconcileAmmo({ weapon: 'pistol', alive: true, reload, ammo, reserve });

  engine.startReload();
  frame(0, 0, 90); // Snapshot sent before the reload command arrived.
  frame(10, 0, 90);
  frame(0, 0, 90); // A rounded timer can reach zero before the reserve is spent.
  engine.startReload();
  assert.deepEqual(commands, ['reload']);
  assert.equal(arsenal.state, 'reload');
  assert.equal(slot.ammo, 0);

  frame(0, 15, 75);
  assert.equal(arsenal.state, 'ready');
  assert.equal(engine.reloadRequest, null);
  assert.equal(slot.ammo, 15);
});

test('old snapshots cannot restore ammo for a shot still in flight', async () => {
  const { engine } = fixture();
  const [slot] = engine.ctx.arsenal.slots;
  const commands = [];
  engine.net.send = async command => commands.push(command);
  const frame = (ammo, shotAck) => engine.reconcileAmmo({ weapon: 'ar', alive: true, ammo, reserve: 150, shotAck });
  frame(2, 0);
  engine.sendShot(new Vector3(0, 0, -1), 'ar');
  frame(2, 0);
  assert.equal(slot.ammo, 1);
  engine.sendShot(new Vector3(0, 0, -1), 'ar');
  frame(1, 1);
  assert.equal(slot.ammo, 0, 'first shot is confirmed and the last round is still in flight');
  frame(1, 2);
  assert.equal(slot.ammo, 1, 'an acknowledged rejection restores only the rejected round');
  assert.deepEqual(commands.map(c => c.shotSeq), [1, 2]);
});

test('a refilled magazine confirms reload when the in-progress snapshots never arrived', () => {
  const { engine } = fixture();
  const oldSlot = { def: { id: 'ar' }, ammo: 0, reserve: 30 };
  const newSlot = { def: { id: 'pistol' }, ammo: 0, reserve: 90 };
  const arsenal = engine.ctx.arsenal = { slot: newSlot, slots: [oldSlot, newSlot], state: 'ready' };
  engine.ctx.vm = { release() {} };
  engine.nativeRoom = { reload() { engine.ctx.arsenal.state = 'reload'; } };
  engine.net.send = async () => {};

  engine.startReload();
  engine.reconcileAmmo({ weapon: 'ar', alive: true, reload: 0, ammo: 30, reserve: 0 });
  assert.equal(arsenal.state, 'reload', 'a snapshot for a different weapon cannot end this reload');
  engine.reconcileAmmo({ weapon: 'pistol', alive: true, reload: 0, ammo: 15, reserve: 75 });
  assert.equal(arsenal.state, 'ready');
  assert.equal(newSlot.reserve, 75);
});

test('online countdown plays native 3/2/1 and go once, with no false go on a live late join', () => {
  const { engine } = fixture(), calls = [];
  engine.ctx.audio.ui = sound => calls.push(sound);
  engine.ctx.hud.count = () => {};
  engine.count = -1;
  const frame = (phase, remaining) => engine.snapshot({ phase, remaining, scores: [0, 0], time: 100,
    players: [{ ...engine.predicted, id: 1, alive: true, hp: 100, team: 0, ack: engine.seq, weapon: 'ar', reload: 0 }] });
  engine.room = { ...engine.room, phase: 'countdown', players: [], deploying: true };
  frame('countdown', 3000);
  assert.deepEqual(calls, [], 'no countdown behind the loading screen');
  engine.room.deploying = false;
  frame('countdown', 3000); frame('countdown', 2950); frame('countdown', 2000);
  frame('countdown', 1000); frame('live', 240000); frame('live', 239900);
  assert.deepEqual(calls, ['countdown', 'countdown', 'countdown', 'go']);
  calls.length = 0; engine.count = -1; frame('live', 120000);
  assert.deepEqual(calls, [], 'joining a live game must not replay go');
});

test('touch and gamepad deployments unlock audio during the click before async loading', () => {
  const calls = [];
  const runtime = { ctx: { audio: { init: () => calls.push('unlock') } }, input: {},
    touch: { enabled: true }, devices: { effective: 'touch' } };
  const engine = new Engine({}, { runtime });
  engine.prepareDeployment();
  runtime.touch.enabled = false;
  runtime.devices.effective = 'gamepad';
  engine.prepareDeployment();
  assert.deepEqual(calls, ['unlock', 'unlock']);
});

test('online traces stop at cover and never predict damage or hit markers', () => {
  const engine = new Engine({ id: 1 });
  const calls = [];
  const player = engine.player = { pos: new Vector3(), team: 0, alive: true };
  const enemy = { pos: new Vector3(0, 0, -10), team: 1, alive: true, e: { h: 1.8 } };
  engine.world = new World([{ min: [-2, 0, -6], max: [2, 3, -5], surf: 'metal' }]);
  engine.ctx = { match: { actors: [player, enemy] },
    fx: { tracer: (_, end) => calls.push(['trace', end.clone()]), impact: (surf, point, normal, floor) => calls.push(['wall', surf, point.clone(), normal.clone(), floor]) },
    audio: { impact: surf => calls.push(['sound', surf]) },
    hud: { hit() { throw Error('a cosmetic trace cannot confirm damage'); } } };
  const origin = new Vector3(0, 1.62, 0), dir = new Vector3(0, 0, -1);
  engine.shotFeedback(player, origin, dir, origin, 140);
  assert.equal(calls[0][1].z, -5);
  assert.deepEqual(calls[1].slice(0, 2), ['wall', 'metal']);
  assert.equal(calls[1][3].z, 1);
  assert.ok(Number.isFinite(calls[1][4]));
  enemy.pos.z = -3; calls.length = 0;
  engine.shotFeedback(player, origin, dir, origin, 140);
  assert.equal(calls.length, 1, 'do not put wall effects behind a visible actor');
  assert.ok(Math.abs(calls[0][1].z - (-3 + Math.sqrt(.19 ** 2 - .01 ** 2))) < 1e-9);
});

test('authoritative damage restores native flesh/body feedback and keeps confirmations local to the shooter', () => {
  const engine = new Engine({ id: 1 });
  const calls = [];
  engine.player = { pos: new Vector3() };
  engine.ctx = {
    fx: { impact: (surface, point) => calls.push(['impact', surface, point.toArray()]), bodyHit: (point, dir, dead, head) => calls.push(['body', point.toArray(), dir.toArray(), dead, head]) },
    audio: { impact: surface => calls.push(['sound', surface]) }, hud: { hit: (...args) => calls.push(['marker', ...args]) },
  };
  const event = { type: 'damage', id: 2, attacker: 1, weapon: 'ar', hp: 0, head: true, point: [0, 1.63, -5], dir: [0, 0, -1] };
  engine.applyEvent(event);
  assert.deepEqual(calls, [['marker', true, false, false], ['impact', 'flesh', event.point], ['body', event.point, event.dir, true, true], ['sound', 'flesh']]);
  calls.length = 0;
  engine.applyEvent({ ...event, attacker: 3 });
  assert.equal(calls.some(call => call[0] === 'marker'), false);
  assert.equal(calls.some(call => call[0] === 'body'), true);
  calls.length = 0;
  engine.applyEvent({ ...event, point: [NaN, 0, 0], dir: [Infinity, 0, 0], attacker: 3 });
  assert.equal(calls.length, 0, 'invalid/unknown contacts cannot send NaNs into particles');
  engine.applyEvent({ type: 'damage', id: 1, attacker: 1, weapon: 'frag', hp: 47 });
  assert.equal(engine.player.health, 47);
  assert.equal(calls.length, 0, 'self damage must not show a hit marker');
});

test('hit confirmation survives broken particles, audio and string-shaped player ids', () => {
  const engine = new Engine({ id: 7 });
  const calls = [];
  const brokenEffect = name => () => { calls.push(name); throw Error(name); };
  engine.player = { pos: new Vector3() };
  engine.ctx = {
    fx: { impact: brokenEffect('impact'), bodyHit: brokenEffect('body') },
    audio: { impact: brokenEffect('audio') },
    hud: { hit: (...args) => calls.push(args) },
  };

  engine.applyEvent({ type: 'damage', id: 8, attacker: '7', weapon: 'ar', hp: 20, head: false,
    point: [0, 1, -2], dir: [0, 0, -1] });

  assert.deepEqual(calls, [[false, false, false], 'impact', 'body', 'audio']);
  engine.applyEvent({ type: 'kill', victim: 8, killer: '7', head: false });
  assert.deepEqual(calls.at(-1), [false, true, false], 'missing victim rig cannot hide a confirmed kill');
});

test('bot shots inside collision proxies or ending on actors never make wall marks', () => {
  const engine = new Engine({ id: 1 });
  const bot = { id: 2, team: 1, alive: true, pos: new Vector3() };
  const player = engine.player = { id: 1, team: 0, alive: true, pos: new Vector3(0, 0, -2) };
  let impacts = 0, traces = 0, resets = 0;
  engine.ctx = { match: { actors: [player, bot] }, fx: { tracer() { traces++; }, impact() { impacts++; }, reset() { resets++; } }, audio: {} };
  engine.world = new World([{ min: [-1, 0, -1], max: [1, 3, 1] }]);
  engine.shotFeedback(bot, new Vector3(0, 1.6, 0), new Vector3(0, 0, -1));
  assert.equal(impacts, 0);
  engine.world = new World([{ min: [-1, 0, -6], max: [1, 3, -5] }]);
  engine.shotFeedback(bot, new Vector3(0, 1.6, 0), new Vector3(0, 0, -1));
  assert.equal(impacts, 0); assert.equal(traces, 2);
  engine.applyEvent({ type: 'round-start' });
  assert.equal(resets, 1, 'new rounds clear old particles and pooled wall marks');
});

function endingFixture() {
  const { engine, p, ars } = fixture();
  const timers = new Map(), calls = [];
  let nextTimer = 0;
  engine.setTimer = (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; };
  engine.clearTimer = id => timers.delete(id);
  engine.game = { state: "playing", timeScale: 1 };
  engine.ctx.setTimeScale = value => { engine.game.timeScale = value; calls.push(["scale", value]); };
  engine.ctx.hud.matchEnd = (...args) => calls.push(["report", ...args]);
  engine.ctx.audio.ui = sound => calls.push(["sound", sound]);
  engine.input.keys = new Set(["KeyW"]);
  engine.input.unlock = () => {
    assert.equal(engine.game.state, "over", "unlock cannot reopen Pause");
    calls.push(["unlock"]);
  };
  const elapse = () => { const timer = [...timers.values()][0]; timers.clear(); timer.fn(); };
  return { engine, p, ars, timers, calls, elapse };
}

test("round-end plays the native 2.6 second outro before unlocking and showing the awarded result once", () => {
  const { engine, ars, timers, calls, elapse } = endingFixture();
  engine.event({ type: "round-end" });
  const award = { xp: 123 };
  engine.finishRound(0, award);
  engine.finishRound(0, award);
  engine.pause(); // Pointer loss / Escape cannot interrupt the outro.
  for (let i = 0; i < 10; i++) engine.update(STEP * .22, ars);
  assert.equal(engine.phase, "over");
  assert.equal(engine.game.state, "playing");
  assert.equal(engine.game.timeScale, .22);
  assert.equal(engine.ctx.match.state, "ending");
  assert.equal(engine.input.keys.size, 0);
  assert.equal(engine.input.enabled, false);
  assert.equal(engine.pending.length, 0, "the cosmetic outro sends no simulation input");
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, 2600);
  assert.deepEqual(calls, [["scale", .22]]);
  elapse();
  assert.equal(engine.game.state, "over");
  assert.equal(engine.game.timeScale, 1);
  assert.equal(engine.ctx.match.state, "over");
  assert.deepEqual(calls.slice(1), [["scale", 1], ["unlock"], ["sound", "victory"], ["report", 0, engine.ctx.match, award]]);
  engine.finishRound(0, award);
  assert.equal(calls.filter(c => c[0] === "report").length, 1);
});

test("delayed results wait for the reliable settlement without extending slow motion", () => {
  const { engine, calls, elapse } = endingFixture();
  engine.event({ type: "round-end" });
  elapse();
  assert.equal(engine.game.timeScale, 1);
  assert.equal(calls.some(c => c[0] === "report"), false);
  engine.finishRound(1, { xp: 10 });
  assert.equal(calls.filter(c => c[0] === "report").length, 1);
});

const privateWelcome = { type: "welcome", room: "A", id: 1, mapId: "arena", modeId: "tdm" };
const privateRoom = (phase, round = 3) => ({
  type: "room", room: "A", mapId: "arena", modeId: "tdm", round, phase,
  winner: phase === "over" ? 0 : -1, players: [{ id: 1, team: 0, connected: true }],
});
const privateStats = { shots: 8, hits: 3, head: 1 };
const privateEnd = { type: "round-end", round: 3, progressRound: 3, winner: 0, shotStats: privateStats };

test("native reports use the first private end for this seat and retain the local player's counters", () => {
  const { engine, p, elapse } = endingFixture();
  p.stats = Object.freeze({ shots: 31, hits: 0, head: 0 });
  assert.equal(engine.roundStats, true);
  engine.event(privateWelcome);
  engine.event(privateRoom("live"));
  const stats = { ...privateStats };
  engine.event({ ...privateEnd, shotStats: stats });
  stats.shots = 15;
  engine.event({ ...privateEnd, shotStats: stats });
  engine.event({ type: "round-start", round: 3 });
  engine.event({ type: "round-start", round: 9, room: "B" });
  assert.equal(engine.ending.shotStats, null);
  engine.event(privateRoom("over"));
  engine.finishRound(0);
  elapse();
  const first = engine.ending;
  assert.deepEqual(first.shotStats, privateStats);
  assert.deepEqual(p.stats, { shots: 31, hits: 0, head: 0 });
  engine.event({ type: "round-start", round: 4 });
  assert.equal(first.shotStats, null);
  engine.event(privateRoom("live", 4));
  engine.event(privateEnd);
  assert.equal(engine.ending, null, "a late end cannot close the rematch");
  engine.event(privateRoom("over", 4));
  engine.finishRound(0);
  assert.equal(engine.ending.shotStats, null);
});

test("defusal reports only the final combat round's cumulative private counts", () => {
  const { engine, elapse } = endingFixture();
  const modeId = "defusal", progressRound = 3;
  const roster = (phase, round, matchFinished = false) => ({
    ...privateRoom(phase, round), modeId, progressRound, modeState: { matchFinished },
  });
  engine.event({ ...privateWelcome, modeId });
  engine.event(roster("live", 3));
  engine.event(roster("over", 3));
  engine.event({ type: "round-start", round: 4, progressRound });
  engine.event(roster("live", 4));
  engine.event(privateEnd);
  assert.equal(engine.ending, null);
  engine.roundStarted = true;
  engine.event({ ...privateEnd, round: 4 });
  engine.event(roster("over", 4, true));
  engine.finishRound(0);
  elapse();
  assert.deepEqual(engine.ending.shotStats, privateStats);
});

test("unrelated, malformed and unconfirmed discharges cannot supply native shot counts", () => {
  for (const patch of [
    { local: true }, { id: 2 }, { room: "B" }, { round: 2 }, { round: 4 }, { progressRound: 2 },
    { mapId: "other" }, { modeId: "other" }, { winner: 1 }, { shotStats: undefined },
    { shotStats: { shots: 1, hits: 2, head: 0 } },
  ]) {
    const { engine } = endingFixture();
    engine.event(privateWelcome);
    engine.event(privateRoom("live"));
    engine.event({ ...privateEnd, ...patch });
    engine.event({ ...privateRoom("over"), shotStats: privateStats });
    engine.finishRound(0);
    assert.equal(engine.ending.shotStats, null, JSON.stringify(patch));
  }
});

test("only a same-seat terminal resume can restore missed counts, without granting a settlement", () => {
  for (const variant of ["valid", "received", "live", "other-seat", "new-round", "new-connection", "bad-final"]) {
    const { engine, elapse, calls } = endingFixture();
    engine.event(privateWelcome);
    engine.event(privateRoom("live"));
    if (variant === "received") engine.event(privateEnd);
    if (variant === "new-connection") engine.setConnection({ id: 1 });
    const zero = { shots: 0, hits: 0, head: 0 };
    engine.event({ ...privateWelcome, id: variant === "other-seat" ? 2 : 1, completedShots: { ...zero, round: 3 } });
    if (variant === "live") engine.event(privateRoom("live"));
    const final = privateRoom("over", variant === "new-round" ? 4 : 3);
    if (variant === "bad-final") final.players[0].bot = true;
    engine.event(final);
    engine.finishRound(0);
    elapse();
    assert.deepEqual(engine.ending.shotStats, variant === "valid" ? zero : variant === "received" ? privateStats : null, variant);
    assert.equal(engine.ending.result.award, undefined);
    assert.equal(calls.filter(c => c[0] === "report").length, 1);
  }
});

function ownedEnding() {
  const fixture = endingFixture();
  const { hud } = fixture.engine.ctx;
  const account = Object.assign(new EventTarget(), { identityKey: "A", state: { status: "ready" } });
  const progress = new OnlineKills(account);
  progress.bindOwner();
  const change = uid => {
    account.identityKey = uid;
    account.dispatchEvent(new Event("change"));
  };
  const notices = [], visibility = new Set();
  const growth = {
    ownerDocument: { createElement: () => ({ append(title, text) { this.text = text; } }) },
    replaceChildren(note) { notices.splice(0, notices.length, note.text); },
  };
  hud.stat = { base: { ar: { kills: 9 } }, unlocked: ["camo"], medals: { HEADSHOT: 1 } };
  hud.menus = {
    page: "end", pages: { end: { querySelector: key => key === ".e-cols > .e-col" ? growth : null } },
    _router: { onVisibilityChange(fn) { visibility.add(fn); return () => visibility.delete(fn); } },
  };
  const award = { gained: 700 };
  fixture.engine.event(privateWelcome);
  fixture.engine.event(privateRoom("live"));
  fixture.engine.event(privateEnd);
  fixture.engine.event(privateRoom("over"));
  fixture.engine.finishRound(0, award, null, 100, progress);
  assert.deepEqual(fixture.engine.ending.shotStats, privateStats);
  return { ...fixture, account, progress, change, notices, visibility, hud, award };
}

for (const timing of ["during slow motion", "on the end page"]) {
  test("an account switch " + timing + " hides the native award without replaying the result", () => {
    const { engine, calls, elapse, progress, change, notices, visibility, hud, award } = ownedEnding();
    if (timing === "on the end page") elapse();
    change("B");
    change("A"); // Returning to the old account cannot restore credit for this seat.
    if (timing === "during slow motion") elapse();
    engine.finishRound(0, award, null, 100, progress);
    assert.deepEqual(engine.ending.result, { outcome: 0, award: undefined, score: undefined });
    assert.equal(engine.ending.shotStats, null);
    assert.deepEqual(calls.filter(c => c[0] === "report").map(c => c[3]),
      [timing === "during slow motion" ? undefined : award]);
    assert.deepEqual(calls.filter(c => c[0] === "sound"), [["sound", "victory"]]);
    assert.deepEqual(hud.stat, { base: null, unlocked: [], medals: { HEADSHOT: 1 } });
    assert.equal(hud.menus.endT, -1, "a hidden XP panel cannot play a rank-up cue");
    assert.equal(notices.length, 1);
    assert.match(notices[0], /切换了账号/);
    assert.equal(visibility.size, 0);
    progress.reset();
  });
}

test("the native report releases its own account listener on menu navigation or round reset", () => {
  for (const leave of ["menu", "hide", "round"]) {
    const { engine, elapse, account, progress, change, notices, visibility, hud } = ownedEnding();
    const listeners = () => getEventListeners(account, "change").length;
    const before = listeners();
    elapse();
    change("A");
    assert.equal(listeners(), before + 1);
    assert.equal(visibility.size, 1);
    const lateChange = getEventListeners(account, "change").at(-1);
    if (leave === "round") engine.resetRound();
    else {
      if (leave === "hide") hud.menus.root = { classList: { contains: key => key === "hidden" } };
      else hud.menus.page = "online";
      for (const notify of visibility) notify();
    }
    assert.equal(listeners(), before);
    assert.equal(visibility.size, 0);
    change("B");
    assert.equal(progress.changedAccount, true, "the room guard still protects the next round");
    lateChange();
    assert.deepEqual(notices, []);
    progress.reset();
  }
});

test("already finished late joins and paused players go directly to the result", () => {
  for (const state of ["menu", "paused"]) {
    const { engine, calls, timers } = endingFixture();
    engine.game.state = state;
    engine.finishRound(-1);
    assert.equal(engine.game.state, "over");
    assert.equal(engine.game.timeScale, 1);
    assert.equal(timers.size, 0);
    assert.equal(calls.filter(c => c[0] === "report").length, 1);
  }
});

test("a newer round cancels the old outro and late live packets cannot reopen an ended round", () => {
  const { engine, calls, timers } = endingFixture();
  engine.event({ type: "round-end" });
  engine.finishRound(0);
  const staleTimer = [...timers.values()][0].fn;
  const predicted = engine.predicted;
  engine.snapshot({ phase: "live", players: [{ id: 1, x: 200 }] });
  assert.equal(engine.phase, "over");
  assert.equal(engine.predicted, predicted);
  engine.event({ type: "round-start" });
  assert.equal(engine.game.timeScale, 1);
  assert.equal(engine.ending, null);
  assert.equal(timers.size, 0);
  staleTimer();
  assert.equal(calls.some(c => c[0] === "report" || c[0] === "unlock"), false);
});

test("deploy preserves the server countdown and does not unlock gameplay early", () => {
  const engine = new Engine({ id: 1 });
  engine.active = true;
  engine.phase = "countdown";
  engine.game = { state: "menu" };
  const calls = [];
  engine.ctx = { audio: { init() {}, music: { menu() {} }, setVolumes: v => calls.push(v), ui: s => calls.push(s) },
    settings: { master: 0, sfx: .4, music: .2 }, hud: { show() {} }, match: {} };
  engine.input = { locked: true };

  engine.deploy();

  assert.equal(engine.game.state, "playing");
  assert.equal(engine.ctx.match.state, "countdown");
  assert.equal(engine.ctx.match.live, false);
  assert.deepEqual(calls, [{ master: 0, sfx: .4, music: .2 }, 'deploy'], 'native audio honors the saved mute/mix settings');
});

test("combat events wait for the first snapshot to create remote actors", () => {
  const { engine } = fixture();
  const order = [];
  engine.createRemote = (remote) => engine.remotes.set(remote.id, { team: remote.team });
  engine.syncActors = () => order.push("sync");
  engine.applyEvent = (event) => {
    assert.ok(engine.remotes.has(event.victim));
    order.push(event.type);
  };

  engine.event({ type: "kill", killer: 1, victim: 2 });
  assert.deepEqual(order, []);
  assert.equal(engine.stream.initialEvents.length, 1);

  const me = { ...engine.predicted, id: 1, alive: true, hp: 100, team: 0, ack: 0, weapon: "ar", reload: 0, ammo: 30, reserve: 150 };
  const other = { ...me, id: 2, team: 1, x: 4 };
  engine.snapshot({ phase: "live", remaining: 1000, scores: [0, 0], players: [me, other] });

  assert.deepEqual(order, ["sync", "kill"]);
  assert.equal(engine.stream.ready, true);
});

test("initial combat event buffering is bounded and drops stale effects", () => {
  const { engine } = fixture();
  let applied = 0;
  engine.applyEvent = () => applied++;
  for (let i = 0; i < 70; i++) engine.event({ type: "shot", id: i });
  assert.equal(engine.stream.initialEvents.length, 64);
  engine.stream.initialEvents[0].received = engine.now() - 2000;

  engine.stream.flush(engine.now(), event => engine.applyEvent(event));

  assert.equal(applied, 63);
  assert.equal(engine.stream.initialEvents.length, 0);
});

test("initial combat buffering preserves confirmations during a full-auto event burst", () => {
  const { engine } = fixture();
  for (let i = 0; i < 64; i++) engine.event({ type: "shot", id: i + 2 });
  engine.event({ type: "damage", id: 2, attacker: 1, hp: 60 });
  engine.event({ type: "kill", killer: 1, victim: 2 });

  assert.equal(engine.stream.initialEvents.length, 64);
  assert.equal(engine.stream.initialEvents.filter(item => item.event.type === "shot").length, 62);
  assert.deepEqual(engine.stream.initialEvents.slice(-2).map(item => item.event.type), ["damage", "kill"]);

  for (let i = 0; i < 20; i++) engine.event({ type: "shot", id: i + 20 });
  assert.equal(engine.stream.initialEvents.some(item => item.event.type === "damage"), true);
  assert.equal(engine.stream.initialEvents.some(item => item.event.type === "kill"), true);
});

test("an online slide request stays latched until the server reports sliding", () => {
  const engine = new Engine({ id: 1, writer: {}, input() {} });
  engine.active = true;
  engine.phase = "live";
  engine.player = { alive: true, yaw: 0, pitch: 0 };
  engine.predicted = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    ground: true, crouch: false, sliding: false, slideCooldown: 0 };
  engine.previousPosition = { x: 0, y: 0, z: 0 };
  engine.visualVelocity = { x: 0, z: 0 };
  engine.accumulator = 0;
  engine.error = { x: 0, y: 0, z: 0 };
  engine.pending = [];
  engine.room = { players: [] };
  engine.remotes = new Map();
  engine.stream.ready = true;
  engine.roundStarted = true;
  engine.count = 0;
  engine.ctx = {
    match: { actors: [] },
    hud: { e: { hpname: { textContent: "" } } },
    arsenal: { slots: [{ def: { id: "ar" } }] },
  };
  engine.syncActors = () => {};
  engine.input = {
    keys: new Set(["KeyW", "ShiftLeft", "KeyC"]),
    down: new Set(["KeyC"]),
    touchKeys: new Set(),
    touchDown: new Set(),
    touchForward: 0,
    touchRight: 0,
    locked: true,
  };

  const first = engine.readInput();
  engine.input.down.clear();
  const repeated = engine.readInput();

  assert.ok(first.buttons & SPRINT);
  assert.ok(first.buttons & CROUCH);
  assert.ok(first.buttons & SLIDE);
  assert.ok(repeated.buttons & SLIDE, "keep retrying until the server resolves the request");

  const snapshot = (sliding) => engine.snapshot({ phase: "live", remaining: 1000,
    scores: [0, 0], time: 100, players: [{ ...engine.predicted, id: 1,
      alive: true, hp: 100, team: 0, ack: engine.seq, sliding,
      weapon: "ar", reload: 0, ammo: 30, reserve: 150 }] });
  snapshot(false);
  assert.equal(engine.slideRequestPending, true, "input acknowledgement alone must not clear the request");
  engine.input.keys.delete("KeyC");
  const released = engine.readInput();
  assert.ok(!(released.buttons & CROUCH));
  assert.ok(released.buttons & SLIDE);
  snapshot(true);
  assert.equal(engine.slideRequestPending, false, "the authoritative slide state resolves the request");
});

test("60 Hz prediction renders continuous movement on 120 Hz and 144 Hz displays", () => {
  for (const hz of [120, 144]) {
    const { engine, p, ars } = fixture();
    let previous;
    for (let frame = 0; frame < hz; frame++) {
      engine.update(1 / hz, ars);
      if (frame > 3) assert.ok(Math.abs(p.pos.x - previous - 6.9 / hz) < 1e-10);
      previous = p.pos.x;
    }
    assert.ok(Math.abs(p.pos.x - 6.9 * (1 - STEP)) < 1e-10);
  }
});

test("pushing into a wall does not animate running at the simulation's desired velocity", () => {
  const { engine, p, ars } = fixture();
  engine.visualVelocity.x = 0;
  engine.world.move = () => {};
  for (let frame = 0; frame < 120; frame++) engine.update(1 / 120, ars);
  assert.equal(engine.predicted.vx, 6.9);
  assert.equal(p.speed, 0);
  assert.equal(p.moveX, 0);
  assert.equal(p.stepPhase, 0);
  assert.equal(p.pos.x, 0);
});

test("snapshot correction preserves both rendered interpolation endpoints", () => {
  const { engine, p, ars, snapshot } = fixture();
  engine.update(STEP * 1.5, ars);
  const before = p.pos.x;
  const correction = 0.25;
  snapshot(engine.predicted.x + correction);
  engine.update(0, ars);
  assert.ok(Math.abs(p.pos.x - before) < 1e-12);
  assert.ok(Math.abs(engine.error.x + correction) < 1e-12);
  engine.update(1 / 120, ars);
  assert.ok(p.pos.x > before, "normal interpolation continues as correction decays");
});

test("teleports discard old correction, interpolation endpoints and partial simulation time", () => {
  const { engine, p, ars, snapshot } = fixture();
  engine.update(STEP * 1.5, ars);
  engine.error = { x: .3, y: -.2, z: .4 };
  engine.stairRise = 4;
  p.stepOff = -.25;
  snapshot(15);
  assert.deepEqual(engine.error, { x: 0, y: 0, z: 0 });
  assert.equal(engine.accumulator, 0);
  assert.equal(p.stepOff, 0);
  assert.equal(engine.stairRise, 0);
  engine.update(0, ars);
  assert.equal(p.pos.x, 15);
  assert.equal(p.pos.y, 0);
  assert.equal(p.pos.z, 0);
});

test("late snapshots cannot retain removed rigs and native disposal preserves shared assets", () => {
  const { engine } = fixture();
  let liveSkeletons = 0, disposed = 0;
  const shared = { dispose() { assert.fail("cached geometry and materials must stay alive"); } };
  engine.syncActors = () => {};
  engine.stream.ready = true;
  engine.createRemote = ({ id, team }) => {
    liveSkeletons++;
    engine.remotes.set(id, {
      team,
      rig: {
        root: { removeFromParent() {}, traverse(fn) { fn({ geometry: shared, material: shared }); } },
        dispose() { liveSkeletons--; disposed++; },
      },
    });
  };
  const snapshot = (others) => engine.snapshot({ phase: "live", remaining: 1000, scores: [0, 0], time: 100,
    players: [{ ...engine.predicted, id: 1, alive: true, hp: 100, team: 0,
      ack: 0, weapon: "ar", reload: 0, ammo: 30, reserve: 150 }, ...others] });

  for (let id = 2; id < 102; id++) {
    const other = { id, team: 1 };
    snapshot([other]);
    assert.equal(liveSkeletons, 1);
    engine.setRoom({ phase: "live", players: [{ id: 1, team: 0 }] });
    assert.equal(liveSkeletons, 0);
    snapshot([other]); // A previously sent datagram arrives after the room event.
    snapshot([]); // The next current snapshot must retire that old actor again.
    assert.equal(liveSkeletons, 0);
    assert.equal(engine.remotes.size, 0);
  }
  assert.equal(disposed, 200);
});

test("room map metadata replaces the client prediction collision world by version", () => {
  const { engine } = fixture();
  let resets = 0, disposed = 0;
  engine.ctx.fx = { reset() { resets++; } };
  engine.impactSurfaces = { dispose() { disposed++; } };
  engine.world = { bounds: { minX: -31, maxX: 31, minZ: -24, maxZ: 25 } };
  const mapData = {
    mapId: "warehouse", version: "2", bounds: { minX: -12, maxX: 12, minZ: -8, maxZ: 8 },
    colliders: [{ min: [-12, -1, -8], max: [12, 0, 8], noMove: false, noRay: false }], nodes: [],
  };
  engine.setRoom({ phase: "lobby", mapId: "warehouse", mapVersion: "2", players: [] }, mapData);
  assert.equal(engine.mapId, "warehouse");
  assert.equal(engine.mapVersion, "2");
  assert.deepEqual(engine.world.bounds, mapData.bounds);
  assert.equal(engine.world.colliders.length, 1);
  assert.equal(resets, 1); assert.equal(disposed, 1);
  engine.setRoom({ phase: 'lobby', mapId: 'warehouse', mapVersion: '2', players: [] }, mapData);
  assert.equal(resets, 1, 'roster refreshes on the same map retain its surface index and effects');
  engine.setRoom({ phase: 'lobby', mapId: 'warehouse', mapVersion: '3', players: [] }, { ...mapData, version: '3' });
  assert.equal(resets, 2, 'changing map versions clears old marks');
});

test("snapshot team changes replace and dispose the old team rig", () => {
  const { engine } = fixture();
  const order = [];
  engine.syncActors = () => {};
  engine.stream.ready = true;
  engine.remotes.set(2, { team: 0, rig: {
    dispose() { order.push("dispose"); },
    root: { removeFromParent() { order.push("remove"); } },
  } });
  engine.createRemote = ({ id, team }) => {
    order.push("create");
    engine.remotes.set(id, { team });
  };
  engine.snapshot({ phase: "live", remaining: 1000, scores: [0, 0], time: 100,
    players: [{ ...engine.predicted, id: 1, alive: true, hp: 100, team: 0,
      ack: 0, weapon: "ar", reload: 0, ammo: 30, reserve: 150 }, { id: 2, team: 1 }] });

  assert.deepEqual(order, ["dispose", "remove", "create"]);
  assert.equal(engine.remotes.get(2).team, 1);
});

test("a jump tapped between network sends is repeated until authoritative confirmation", () => {
  const { engine, snapshot } = fixture();
  engine.readInput = Engine.prototype.readInput;
  engine.input = { locked: true, keys: new Set(["Space"]), down: new Set(["Space"]),
    touchKeys: new Set(), touchDown: new Set(), touchForward: 0, touchRight: 0 };
  const first = engine.readInput();
  engine.input.keys.clear();
  const sent = engine.readInput();
  assert.equal(first.seq % 2, 1);
  assert.equal(sent.seq % 2, 0);
  assert.ok(sent.buttons & JUMP, "the even network step retains the short press");
  engine.predicted.jumpHeld = true;
  snapshot(0);
  assert.ok(!(engine.readInput().buttons & JUMP), "the server's input state resolves the edge");
});

test("online physics uses elapsed time at 10 FPS and bounds catch-up after a long stall", () => {
  const { engine, ars } = fixture();
  let now = 0;
  engine.now = () => now;
  engine.lastUpdateAt = 0;
  now = 100;
  Engine.prototype.update.call(engine, 1 / 18, ars);
  assert.equal(engine.pending.length, 6);
  assert.ok(Math.abs(engine.predicted.x - 0.69) < 1e-9);
  now += 10000;
  Engine.prototype.update.call(engine, 1 / 18, ars);
  assert.ok(engine.pending.length <= 12, "returning from a stall cannot run an unbounded catch-up loop");
});

test("pausing sends neutral input immediately and clears pending action edges", () => {
  const { engine } = fixture();
  const sent = [];
  engine.net.input = input => sent.push(input);
  engine.slideRequestPending = true;
  engine.jumpRequestUntil = 1000;
  engine.stopInput();
  assert.deepEqual(sent.map(i => [i.forward, i.right, i.buttons]), [[0, 0, 0]]);
  assert.equal(engine.slideRequestPending, false);
  assert.equal(engine.jumpRequestUntil, 0);
  assert.equal(engine.lastUpdateAt, null);
});

test("a delayed newer snapshot never rewinds remote rendering time", () => {
  const { engine } = fixture();
  const now = performance.now();
  engine.stream.push({ time: 1000, players: [] }, now);
  engine.renderRemotes = Engine.prototype.renderRemotes;
  engine.renderRemotes(1 / 60);
  const first = engine.stream.renderTime;
  engine.stream.push({ time: 1033, players: [] }, now + 200);
  engine.renderRemotes(1 / 60);
  assert.ok(engine.stream.renderTime >= first);
});

test("shot and melee rewind to the server tick currently shown to the player", () => {
  let now = 1000;
  const sent = [];
  const engine = new Engine({
    id: 1, latestTick: 120, writer: {},
    send: command => { sent.push(command); return Promise.resolve(); },
  }, { now: () => now });
  engine.active = true;
  engine.phase = "live";
  engine.game = { state: "playing" };
  engine.player = { alive: true };
  engine.stream.push({ tick: 120, time: 2000, players: [] }, now);

  assert.equal(engine.serverViewTick(), 114, "the 100 ms remote interpolation offset is included");
  engine.melee(engine.player, { x: 0, y: 0, z: -1 });
  assert.equal(sent[0].tick, 114);

  now += 50;
  assert.equal(engine.serverViewTick(), 117, "the rewind timeline advances with the rendered frame");
});

test("native melee contact sends only aim/tick and waits for authoritative confirmation", () => {
  const { engine, p } = fixture();
  const commands = [], effects = [];
  engine.net.send = async command => commands.push(command);
  engine.net.latestTick = 123;
  engine.game = { state: "playing" };
  const dir = { x: 0, y: 0, z: -1 };
  assert.equal(engine.melee(p, dir), null);
  assert.deepEqual(commands, [{ type: "melee", tick: 123, yaw: -0, pitch: 0 }]);
  engine.ctx.hud.hit = () => effects.push("hit");
  engine.ctx.audio.foley = sound => effects.push(sound);
  p.addShake = () => effects.push("shake");
  assert.deepEqual(effects, []);
  engine.applyEvent({ type: "damage", id: 2, attacker: 1, weapon: "melee", hp: 0, head: false });
  assert.deepEqual(effects, ["hit", "melee_hit", "shake"]);
  engine.game.state = "paused";
  engine.melee(p, dir);
  engine.game.state = "playing";
  p.alive = false;
  engine.melee(p, dir);
  p.alive = true;
  engine.phase = "countdown";
  engine.melee(p, dir);
  assert.equal(commands.length, 1);
});

test("both player perspectives colour teammates blue and enemies red regardless of bot identity", () => {
  const vector = () => ({ set() { return this; }, clone: vector });
  for (const team of [0, 1]) {
    const { engine } = fixture();
    const palettes = [];
    Object.assign(engine.player, { team, pos: vector() });
    engine.ctx.botCtx = {
      createCharacter({ team: palette }) {
        palettes.push(palette);
        return { setWeapon() {}, root: { traverse() {} } };
      }, worldGun() {}, world: { groundAt() {} }, scene: { add() {} },
    };
    for (const bot of [false, true]) {
      engine.createRemote({ id: palettes.length+2, team, bot, alive: true, weapon: "ar" });
      engine.createRemote({ id: palettes.length+2, team: 1-team, bot, alive: true, weapon: "ar" });
    }
    assert.deepEqual(palettes, [0, 1, 0, 1]);
    assert.deepEqual([...engine.remotes.values()].map(r => r.team), [team, 1-team, team, 1-team], "HUD uses real teams, never palette indices");
  }
});

test("a local team change rebuilds unchanged remote teams with their new allegiance", () => {
  const { engine } = fixture();
  const steps = [];
  engine.syncActors = () => {};
  engine.stream.ready = true;
  engine.remotes.set(2, { team: 0, visualTeam: 0, rig: {
    dispose() { steps.push("dispose"); }, root: { removeFromParent() {} },
  } });
  engine.createRemote = remote => steps.push(remote.team === engine.player.team ? "ally" : "enemy");
  engine.snapshot({ phase: "live", remaining: 1000, scores: [0, 0], time: 100,
    players: [{ ...engine.predicted, id: 1, alive: true, hp: 100, team: 1, ack: 0, weapon: "ar", reload: 0 },
      { id: 2, team: 0 }] });
  assert.deepEqual(steps, ["dispose", "enemy"]);
});

test('minimap slots discard departed actors and same-team replacements before drawing new identities', () => {
  const { engine } = fixture();
  const removed = [];
  const blip = id => ({ el: { remove() { removed.push(id); } },
    anim: { cancel() {} }, ring: { cancel() {} } });
  const map = engine.ctx.hud.map = { blips: [null, blip('training')] };
  const state = id => ({ id, team: 0, weapon: 'ar', hp: 100, alive: true, x: 0, y: 0, z: 0 });
  for (const id of [2, 3, 4]) engine.remotes.set(id, {
    actor: { def: {}, e: {}, pos: { set() {} } },
  });
  engine.syncActors({ players: [state(1), state(2), state(3)] });
  assert.deepEqual(removed, ['training'], 'old training/room markers must not survive entry');
  map.blips[1] = blip(2); map.blips[2] = blip(3);
  engine.syncActors({ players: [state(1), state(2), state(3)] });
  assert.deepEqual(removed, ['training'], 'unchanged identities keep their radar history');
  engine.syncActors({ players: [state(1), state(4)] });
  assert.deepEqual(removed, ['training', 2, 3]);
  assert.equal(map.blips[1], undefined);
  assert.equal(map.blips.length, 2, 'removed actors cannot leave visible extra markers');
});

test('a reliable lobby team change retires rigs whose viewer palette became incorrect', () => {
  const { engine } = fixture();
  engine.player.team = 0;
  engine.remotes.set(2, { team: 0, visualTeam: 0, rig: { root: { removeFromParent() {} } } });
  engine.setRoom({ phase: 'lobby', players: [{ id: 1, team: 1 }, { id: 2, team: 0 }] });
  assert.equal(engine.player.team, 1);
  assert.equal(engine.remotes.size, 0, 'do not keep the previous blue model until the next datagram');
});

test('online hotel shots and melee trigger prop physics and interactive shootables, while non-hotel maps skip hotel props', () => {
  const { engine, p } = fixture();
  engine.net.send = async () => {};
  p.pos = new Vector3();
  p.eye = new Vector3(0, 1.62, 0);
  engine.game = { state: 'playing' };
  const calls = [];
  const chair = { mat: 'wood', breakable: null };
  const vase = { mat: 'ceramic', breakable: 'ceramic' };
  let targetBody = chair;
  engine.ctx.physics = {
    raycastProps(_x, _y, _z, _dx, _dy, _dz, maxDist, out) {
      if (!targetBody || maxDist < 2) return false;
      Object.assign(out, { t: 1.5, body: targetBody, nx: 0, ny: 0, nz: 1 });
      return true;
    },
    impulse(body, ...rest) { calls.push(['impulse', body, ...rest]); },
    breakProp(body) { calls.push(['break', body]); },
    propHit(pt, mat) { calls.push(['propHit', mat, pt.z]); },
  };
  engine.ctx.fx = { tracer: (_, end) => calls.push(['tracer', end.z]), impact: (surf) => calls.push(['fxImpact', surf]), smoke: () => calls.push(['smoke']) };
  engine.ctx.audio = { impact: (surf) => calls.push(['audioImpact', surf]), propHit: (pt, mat) => calls.push(['propHit', mat, pt.z]) };

  engine.mapRuntime = hotelScene.createRuntime(engine);
  const bottle = { onShot: () => { bottle.off = true; calls.push(['onShot', 'bottle']); }, silent: true, off: false };
  engine.world = new World([{ min: [-1, 0, -6], max: [1, 3, -5], surf: 'glass', nativeCol: bottle }, { min: [-2, 0, -10], max: [2, 3, -9], surf: 'concrete' }]);

  const origin = new Vector3(0, 1.62, 0), dir = new Vector3(0, 0, -1);
  engine.shotFeedback(p, origin, dir, origin, 140, { weaponId: 'ar' });
  assert.equal(calls.find(c => c[0] === 'tracer')[1], -1.5, 'bullet stops visually at dynamic chair');
  assert.deepEqual(calls.find(c => c[0] === 'impulse').slice(0, 2), ['impulse', chair]);
  assert.ok(calls.some(c => c[0] === 'fxImpact' && c[1] === 'wood'));

  calls.length = 0;
  targetBody = vase;
  engine.melee(p, dir);
  assert.equal(calls.find(c => c[0] === 'impulse')[1], vase);
  assert.deepEqual(calls.find(c => c[0] === 'break'), ['break', vase]);

  calls.length = 0;
  targetBody = null;
  engine.shotFeedback(p, origin, dir, origin, 140, { weaponId: 'ar' });
  assert.deepEqual(calls.filter(c => c[0] === 'onShot'), [['onShot', 'bottle']]);
  assert.equal(calls.some(c => c[0] === 'audioImpact'), false, 'silent shootables do not double-play wall impact');

  calls.length = 0;
  engine.shotFeedback(p, origin, dir, origin, 140, { weaponId: 'ar' });
  assert.equal(calls.find(c => c[0] === 'tracer')[1], -9, 'broken shootables no longer block subsequent cosmetic rays');

  calls.length = 0;
  targetBody = chair;
  engine.mapRuntime = null;
  engine.shotFeedback(p, origin, dir, origin, 140, { weaponId: 'ar' });
  assert.equal(calls.some(c => c[0] === 'impulse'), false, 'GLTF maps must not hit hidden hotel props');
});

test('online hotel movement and remotes push dynamic props, and enter/round-start/exit reset hotel state', async () => {
  const { engine, p, ars } = fixture();
  const pushes = [], resets = [];
  engine.ctx.physics = {
    pushFrom: (...args) => pushes.push(args),
    reset: () => resets.push('physics'),
  };
  engine.ctx.glass = { panes: [], reset: () => resets.push('glass'), intact: {}, shards: {} };
  engine.ctx.fx = { reset: () => resets.push('fx') };
  engine.ctx.audio = { ...engine.ctx.audio, lounge: { kill: () => resets.push('loungeKill') } };
  engine.ctx.resetWorld = () => resets.push('resetWorld');
  engine.game.state = 'playing';
  engine.mapRuntime = hotelScene.createRuntime(engine);
  engine.input.locked = true;
  engine.update(1 / 60, ars);
  assert.equal(pushes.length, 1, 'local player pushes hotel props while alive in live play');

  engine.stream.push({ time: 1000, players: [{ id: 2, x: 1, y: 0, z: 2, vx: 3, vz: 0, yaw: 0, pitch: 0, alive: true, connected: true, weapon: 'ar', ground: true, reload: 0 }] }, performance.now());
  engine.remotes.set(2, { weapon: 'ar', actor: { pos: new Vector3(), yaw: 0 }, rig: { root: { visible: true, removeFromParent() {} }, setWeapon() {}, update() {} }, state: { pos: new Vector3() } });
  Engine.prototype.renderRemotes.call(engine, 1 / 60);
  assert.equal(pushes.length, 2, 'remote actors push hotel props on hotel');

  resets.length = 0;
  engine.applyEvent({ type: 'round-start' });
  assert.deepEqual(resets, ['fx', 'physics', 'resetWorld'], 'new hotel online rounds refresh broken/moved props');

  resets.length = 0;
  const oldDocument = globalThis.document;
  globalThis.document = {
    body: { dataset: {}, classList: { add() {}, remove() {}, toggle() {} } },
    querySelector: () => ({ style: {} }),
  };
  try {
    engine.active = false;
    engine.input = { keys: new Set(), touchKeys: new Set(), unlock() {}, el: { addEventListener() {} } };
    engine.ctx.match = { ...engine.ctx.match, k9: { clear() {} }, bots: [] };
    engine.ctx.hud = { ...engine.ctx.hud, show() {}, menus: { go() {} }, map: { blips: [] } };
    engine.ctx.arsenal = { slots: [{ def: { id: 'ar' } }], reset() {} };
    engine.ctx.audio = { ...engine.ctx.audio, music: { menu() {} } };
    engine.ctx.combat = {};
    engine.ctx.match.scoreLimit = 40;
    await engine.enter('ar');
    resets.length = 0;
    engine.ctx.match.scoreLimit = 180;
    p.reset = () => {};
    engine.exit();
    assert.equal(engine.ctx.match.scoreLimit, 40, 'online score limit must not leak into training');
    assert.equal(resets.includes('physics'), true);
    assert.equal(resets.includes('resetWorld'), true);
    assert.equal(resets.includes('loungeKill'), true);

    resets.length = 0;
    const pages = [];
    const nativeThrow = engine.ctx.arsenal._throw = () => {};
    engine.ctx.hud.menus.go = page => pages.push(page);
    await engine.enter('ar');
    assert.deepEqual(resets, ['fx', 'glass', 'physics', 'resetWorld', 'loungeKill', 'glass'], 'entering online mode clears prior single-player destruction');
    assert.deepEqual(pages, ['online']);
    assert.notEqual(engine.ctx.arsenal._throw, nativeThrow);
    engine.exit();
    assert.equal(engine.ctx.arsenal._throw, nativeThrow);
    pages.length = 0;
    await engine.enter('ar', undefined, 'training');
    assert.deepEqual(pages, ['training'], 'local simulation must never open the network directory');
    engine.exit();

    const prototype = { _load() {} };
    Object.setPrototypeOf(engine.ctx.arsenal, prototype);
    engine.ctx.hud.menus.go = () => { throw new Error('menu failure'); };
    await assert.rejects(engine.enter('ar'), /menu failure/);
    assert.equal(engine.active, false);
    assert.equal(engine.ctx.arsenal._throw, nativeThrow);
    assert.equal(Object.hasOwn(engine.ctx.arsenal, '_load'), false);
    assert.equal(engine.ctx.arsenal._load, prototype._load);
    assert.equal(engine.ctx.match.scoreLimit, 40);
    assert.equal(actionsFor(engine.input).k9, true);
    assert.equal(document.body.dataset.disabledActions, undefined);
    engine.exit();
  } finally {
    globalThis.document = oldDocument;
  }
});

test("CORDON waits for the objective result without the PvP final-kill banner", () => {
  for (const modeId of ["cordon", "cordon-relay"]) {
    const { engine, timers, calls } = endingFixture();
    engine.room = { modeId };
    engine.event({ type: "round-end" });
    assert.equal(engine.ctx.match.state, "over");
    assert.equal(timers.size, 0);
    assert.equal(calls.some(c => c[0] === "report"), false);
    const summary = { result: "小队失去战斗能力" };
    engine.finishRound(1, undefined, summary);
    assert.equal(engine.ending.modeState, summary);
    assert.equal(calls.filter(c => c[0] === "report").length, 1);
  }
});

test("joining reads each build once and preserves legacy and keyed loadout fields", () => {
  const { engine, debug } = fixture();
  const calls = [];
  const build = id => { calls.push(id); return { optic: id }; };
  Object.assign(debug, { m200Art: { build }, rpkArt: { build } });
  const extended = ["ar", "smg", "shotgun", "pistol", "acr", "vector", "scar", "mk14"];
  const weaponBuilds = Object.fromEntries(extended.map(id => [id, { optic: id }]));
  for (const id of ["m200", "rpk", ...extended]) {
    calls.length = 0;
    const legacy = ["m200", "rpk"].includes(id) ? { [id + "Build"]: { optic: id } } : {};
    assert.deepEqual(engine.joinBuilds(id), { ...legacy, weaponBuilds });
    assert.deepEqual(calls, [...(Object.keys(legacy).length ? [id] : []), ...extended]);
    const patch = extended.includes(id) ? { weaponBuilds: { [id]: weaponBuilds[id] } } : legacy;
    assert.deepEqual(engine.equipCommand(id), { type: "equip", weapon: id, ...patch });
  }
  engine.specs = [{ id: "ar" }];
  assert.deepEqual(engine.equipCommand("scar"), { type: "equip", weapon: "ar", weaponBuilds: { ar: weaponBuilds.ar } });
});

test("partial legacy loadout updates preserve other channels until a new welcome", () => {
  const { engine, debug } = fixture();
  const seen = [];
  Object.assign(debug, { rpkArt: { stats(id, build) { seen.push(id); return { id, build }; } } });
  engine.ctx.arsenal.slots = [{ def: { id: "rpk" } }, { def: { id: "acr" } }];
  engine.applyEvent({ type: "welcome", rpkBuild: {}, weaponBuilds: { acr: {} } });
  engine.applyEvent({ type: "loadout", m200Build: {} });
  assert.deepEqual(seen, ["rpk", "acr", "rpk", "acr"]);
  engine.applyEvent({ type: "welcome", weapons: [{ id: "ar" }] });
  assert.equal(seen.length, 4);
});

test("a new round and a resumed welcome discard the previous interpolation history and delayed feedback", () => {
  for (const type of ["round-start", "welcome"]) {
    const { engine } = fixture();
    engine.stream.push({ time: 3000, tick: 180, players: [] }, 30);
    engine.stream.timeAt(40);
    engine.event({ type: "kill", victim: 2, killer: 1 });
    engine.event({ type });
    assert.equal(engine.stream.ready, false);
    assert.equal(engine.stream.history.length, 0);
    assert.equal(engine.stream.initialEvents.length, 0);
    assert.equal(engine.stream.renderTime, null);
    assert.equal(engine.lastSnapshot, null);
  }
});

test("new modes can suppress intermediate settlement and final-kill effects without an engine ID check", () => {
  const { engine, timers } = endingFixture();
  const mode = { roundHud: { matchFinished: room => room.done, finalKill: false } };
  engine.setRoom({ phase: "live", modeId: "custom", players: [], done: false }, undefined, mode);
  const me = { ...engine.predicted, id: 1, team: 0, alive: true, weapon: "ar", ack: 0, hp: 100 };
  const over = { phase: "over", players: [me], remaining: 0, scores: [1, 1] };
  engine.snapshot(over);
  assert.equal(engine.ending, null);
  engine.room.done = true;
  engine.snapshot(over);
  assert.equal(engine.ending.ready, true);
  assert.equal(timers.size, 0);
});

test('co-op pickups during reload and missing weapon snapshots cannot freeze the reload pose', () => {
  const { engine } = fixture();
  const slot = { def: { id: 'vector' }, ammo: 0, reserve: 60 };
  const arsenal = engine.ctx.arsenal = { slot, slots: [slot], state: 'ready' };
  engine.ctx.vm = { release() {} };
  engine.nativeRoom = { reload() { engine.ctx.arsenal.state = 'reload'; } };
  engine.net.send = async () => {};
  engine.startReload();
  engine.reconcileAmmo({ weapon: 'vector', alive: true, reload: 1200, ammo: 0, reserve: 90 });
  engine.reconcileAmmo({ weapon: 'vector', alive: true, reload: 0, ammo: 25, reserve: 65 });
  assert.equal(arsenal.state, 'ready');
  assert.equal(engine.reloadRequest, null);
  slot.ammo = 0;
  engine.startReload();
  engine.now = () => 4000;
  engine.reconcileAmmo({ weapon: 'ar', alive: true, reload: 0, ammo: 30, reserve: 60 });
  assert.equal(arsenal.state, 'ready');
  assert.equal(slot.ammo, 0);
});

test('a coalesced headshot refreshes the marker even when native audio is throttled', () => {
  const engine = new Engine({ id: 7 });
  const played = [];
  const hmHead = { currentTime: 91, playState: 'running', play() { played.push(this.currentTime); } };
  engine.player = { pos: new Vector3() };
  engine.ctx = { hud: { hitT: 100, a: {hmHead}, hit() {} }, fx:{}, audio:{} };
  const hit = { type: 'damage', id: 8, attacker: 7, hp: 80, head: true };
  engine.applyEvent(hit);
  engine.applyEvent({...hit,attacker: 9});
  assert.deepEqual(played, [0]);
});

test('infected hit confirmation survives missing rigs and broken effect callbacks', () => {
  const engine = new Engine({id: 2});
  engine.phase = 'live';
  engine.roundStarted = true;
  engine.player = { pos: new Vector3() };
  const marks = [];
  engine.ctx = {
    hud: {hit: (...args) => marks.push(args)},
    fx: {impact() { throw Error('discarded effect'); }},
    audio: {impact() { throw Error('unavailable audio'); }},
  };
  const hit = {type:'zombie-hit',id:2147483650,attacker:'2',head:true,kill:true,point:[1,2,3],dir:[0,0,-1]};
  engine.applyEvent(hit);
  engine.applyEvent({...hit, attacker:3});
  assert.deepEqual(marks, [[true,true,false]]);
});

test('reload rejection is scoped to one request and leaves its replacement intact', () => {
  const {engine} = fixture(), sent = [];
  const slot = {def:{id:'vector', mag:25}, ammo:0, reserve:65};
  const a = engine.ctx.arsenal = {slot, slots:[slot], state:'ready'};
  engine.ctx.vm = {release() {}};
  engine.nativeRoom = { reload() { engine.ctx.arsenal.state = 'reload'; } };
  engine.net.send = async command => sent.push(command);
  engine.startReload();
  const reject = {type:'reload-rejected', nonce:sent[0].nonce};
  assert.equal(sent[0].weapon, 'vector');
  engine.applyEvent(reject);
  assert.equal(a.state, 'ready');
  engine.startReload();
  engine.applyEvent(reject);
  assert.equal(a.state, 'reload');
  engine.reconcileAmmo({weapon:'vector', alive:false, ammo:0, reserve:65, reload:0});
  assert.equal(a.state, 'ready');
  assert.equal(a.slot.ammo, 0);
});

test('a refused primary after revival restores the locked seat without changing menu preferences', () => {
  const {engine} = fixture();
  const ctx = engine.ctx;
  ctx.settings.primary = 'acr';
  ctx.arsenal = {slots:[{def:{id:'acr'}}], reset(id) { this.slots = [{def:{id}}]; }};
  const event = {type:'equip-rejected', requested:'acr', primary:'vector', weapon:'vector'};
  engine.applyEvent(event);
  assert.equal(engine.primary, 'vector');
  assert.equal(ctx.arsenal.slots[0].def.id, 'vector');
  assert.equal(ctx.settings.primary, 'acr');
  engine.applyEvent({...event, primary:'ar'});
  assert.equal(engine.primary, 'vector');
});

test("grenades follow mode and life across room snapshots, loadout changes and exit", () => {
  const {engine,p,snapshot} = fixture();
  const sent = [], cues = [];
  engine.net.send = async command => sent.push(command);
  engine.ctx.audio.foley = name => cues.push(name);
  engine.ctx.settings.primary = 'ar';
  engine.ctx.arsenal.reset = function() { this.grenades = 2; };
  engine.ctx.hud.respawned = () => {};
  engine.game = {state:'playing'};
  p.reset = () => {};
  p.viewDir = new Vector3(0,.5,-Math.sqrt(.75));
  const {arsenal} = engine.ctx;
  const room = {round:4,players:[],mapId:'test',mapVersion:'1',phase:'live'};
  const map = {mapId:'test',version:'1',colliders:[]};
  engine.setRoom(room,map);
  engine.resetArsenal('ar',true);
  engine.equipment.release('grenade');
  assert.equal(arsenal.grenades,0);
  assert.deepEqual(sent,[]);
  const granted = {...room,modeState:{equipment:[{id:'frag',perLife:2}]}};
  engine.setRoom(granted);
  const policy = actionsFor(engine.input);
  assert.equal(policy.grenade, true);
  p.alive = false;
  snapshot(0);
  assert.equal(arsenal.grenades,2);
  sent.length = 0;
  engine.game.state = 'paused';
  engine.equipment.release('grenade');
  engine.game.state = 'playing';
  engine.equipment.release('grenade');
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'use-equipment');
  assert.equal(sent[0].equipment,'frag');
  assert.equal(sent[0].round,4);
  assert.ok(Math.abs(sent[0].pitch-Math.PI/6)<1e-6);
  assert.equal(arsenal.grenades,2, 'wait for stock confirmation');
  engine.applyEvent({type:'grenade-stock',remaining:0,equipment:'frag',round:3});
  engine.applyEvent({type:'grenade-stock',remaining:0,equipment:'other',round:4});
  assert.equal(arsenal.grenades,2, 'wrong round and other equipment are ignored');
  for (const remaining of [1,1,2,7,-1]) engine.applyEvent({type:'grenade-stock',remaining,equipment:'frag',round:4});
  engine.setRoom(structuredClone(granted));
  assert.equal(actionsFor(engine.input),policy,'repeated room events preserve held controls');
  engine.resetArsenal('ar');
  snapshot(0);
  assert.equal(arsenal.grenades,1,'changing weapon cannot refill');
  engine.applyEvent({type:'grenade-stock',remaining:0});
  engine.equipment.release('grenade');
  assert.equal(sent.length,1);
  assert.deepEqual(cues,['grenade_throw','grenade_throw']);
  p.alive = false;
  snapshot(0);
  assert.equal(arsenal.grenades,2);
  engine.setRoom(room);
  assert.equal(arsenal.grenades,0, 'revoking a grant clears the equipped slot immediately');
  engine.resetArsenal('ar',true);
  engine.applyEvent({type:'grenade-stock',remaining:2});
  assert.equal(arsenal.grenades,0, 'unrelated room ignores late stock');
});

test("explicit room equipment wins over a legacy grant, and legacy workers still receive their release", () => {
  const {engine,p} = fixture();
  const sent = [];
  engine.ctx.arsenal.reset = () => {};
  engine.net.send = async command => sent.push(command);
  engine.room = { round: 3 };
  engine.game = { state: 'playing' };
  p.viewDir = new Vector3(0,0,-1);
  for (const equipment of [[], null, [{id:'unknown', perLife:2}], [{id:'frag', perLife:0}]]) {
    engine.equipment.configure({ equipment, grenadesPerLife:2 }, ['interact']);
    engine.resetArsenal('ar', true);
    engine.equipment.release('grenade');
    assert.equal(actionsFor(engine.input).grenade, false);
    assert.equal(actionsFor(engine.input).interact, true);
  }
  assert.equal(sent.length,0);
  engine.equipment.configure({ grenadesPerLife:2 });
  engine.resetArsenal('ar', true);
  engine.equipment.release('grenade');
  assert.equal(actionsFor(engine.input).interact, false);
  assert.equal(sent[0].type,'throw-grenade');
});

test("room clips catch up after a slow frame without advancing a paused worker or overriding reload", () => {
  for (const state of ["draw", "holster", "throw"]) {
    const arsenal = { state, clipT: .05, clipDur: 1.2 };
    syncActionClip(arsenal, 120, 126);
    assert.equal(arsenal.clipT, .05, "snapshot jitter");
    syncActionClip(arsenal, 120, 150);
    assert.equal(arsenal.clipT, .5);
    syncActionClip(arsenal, 120, 150);
    syncActionClip(arsenal, 120, 118);
    assert.equal(arsenal.clipT, .5);
    syncActionClip(arsenal, 120, 300);
    assert.equal(arsenal.clipT, 1.2);
  }
  const reload = { state: "reload", clipT: .05, clipDur: 2 };
  syncActionClip(reload, 120, 300);
  assert.equal(reload.clipT, .05);
});

test('restoring a live seat drops old movement prediction without respawning or changing weapons', () => {
  const { engine, p, debug } = fixture();
  const sidearm = { def: { id: 'pistol', mag: 15 }, ammo: 14, reserve: 75 };
  debug.ctx.arsenal.slots.push(sidearm);
  debug.ctx.arsenal.slot = sidearm;
  engine.pending.push({ seq: 41, forward: 1 }, { seq: 42, right: 1 });
  engine.seq = 42;
  engine.error.x = .15;
  engine.accumulator = .014;
  engine.stairRise = engine.previousStairRise = .2;
  engine.shotSeq = 9;
  engine.pendingShots.push({ seq: 9, weapon: 'pistol' });
  p.yaw = .47;
  const sample = x => ({ ...engine.predicted, id: 1, x, vx: 0, z: -.32,
    alive: true, hp: 92, team: 0, ack: 40, weapon: 'pistol', reload: 0, ammo: 13, reserve: 75, shotAck: 0 });
  let moves = 0;
  engine.world.move = () => { moves++; };
  engine.applyEvent({ type: 'welcome', inputSeq: 40, weapons: [{ id: 'ar' }, { id: 'pistol', mag: 15 }] });
  engine.syncLocalPlayer(sample(.71), true);
  assert.equal(moves, 0);
  assert.equal(engine.pending.length, 0);
  assert.equal(engine.seq, 42);
  assert.equal(engine.shotSeq, 0);
  assert.equal(engine.pendingShots.length, 0);
  assert.deepEqual(engine.previousPosition, { x: .71, y: 0, z: -.32 });
  assert.deepEqual(engine.error, { x: 0, y: 0, z: 0 });
  assert.equal(engine.accumulator, 0);
  assert.equal(engine.stairRise, 0);
  assert.equal(debug.ctx.arsenal.slot, sidearm);
  assert.equal(sidearm.ammo, 13);
  assert.equal(p.yaw, .47);
  engine.syncLocalPlayer(sample(.91), true);
  assert.ok(Math.abs(engine.error.x + .2) < 1e-6, 'ordinary packets after recovery are still smoothed');
});

test("a missed round start restores the new spawn without equipping over its authoritative sidearm", () => {
  const { engine, p, debug } = fixture();
  const { arsenal } = debug.ctx;
  const sent = [];
  engine.net.send = async command => sent.push(command);
  debug.ctx.settings.primary = "ar";
  debug.ctx.vm = { show() {}, release() {} };
  p.reset = () => {};
  arsenal.reset = () => {
    arsenal.slots = [{ def: { id: "ar" } }, { def: { id: "pistol", mag: 15 } }];
    arsenal.slot = arsenal.slots[0];
  };
  const me = { ...engine.predicted, id: 1, x: 19, yaw: 1.2, pitch: 0, team: 0, alive: true,
    hp: 81, deaths: 0, ack: 81, weapon: "pistol", ammo: 8, reserve: 60, cooldown: 125, shotAck: 0 };
  engine.event({ type: "welcome", inputSeq: 81 });
  engine.resetRound({ resuming: true });
  engine.syncLocalPlayer(me, true);
  assert.deepEqual([engine.net.id, engine.seq, p.yaw, engine.predicted.x], [1, 81, 1.2, 19]);
  assert.deepEqual([arsenal.cur, arsenal.slots[1].ammo, arsenal.slots[1].reserve, arsenal.cool], [1, 8, 60, .125]);
  assert.deepEqual(sent, []);
});
