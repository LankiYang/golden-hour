import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "./engine.js";
import { STEP, SPRINT, CROUCH, SLIDE, JUMP } from "./simulation.js";
import { World } from './simulation.js';
import { Vector3 } from 'three';

function fixture() {
  const vector = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } });
  let time = 0;
  const engine = new Engine({ id: 1, writer: {}, input() {} }, { now: () => time });
  const update = engine.update.bind(engine);
  engine.update = (dt, arsenal) => { time += dt * 1000; return update(dt, arsenal); };
  engine.active = true;
  engine.phase = "live";
  engine.roundStarted = true;
  engine.count = 0;
  engine.previousPosition = { x: 0, y: 0, z: 0 };
  engine.visualVelocity = { x: 6.9, z: 0 };
  engine.predicted = { x: 0, y: 0, z: 0, vx: 6.9, vy: 0, vz: 0, ground: true, crouch: false };
  engine.input = { locked: false, touchActive: false, held: () => false };
  engine.readInput = () => ({ seq: ++engine.seq });
  engine.world = { move(m) { m.x += m.vx * STEP; } };
  const p = engine.player = {
    e: { x: 0, y: 0, z: 0, h: 1.8, onGround: true }, pos: vector(), vel: vector(),
    alive: true, yaw: 0, adsK: 0, stance: "stand", pvx: 6.9, pvz: 0,
    sprinting: false, sprintTime: 0, airTime: 0, stepPhase: 0, bobAmt: 0,
    ev: { stance: 0, sprint: 0, sprintEnd: 0 }, accR: 0, accF: 0,
    _footfall() {}, _camera() {},
  };
  engine.ctx = p.ctx = {
    hotel: { inPool: () => false, pool: { water: 0 } }, audio: {},
    settings: {}, match: { actors: [] },
    arsenal: { slots: [{ def: { id: "ar" } }] },
    hud: { e: { hpname: {} } },
  };
  engine.renderRemotes = () => {};
  const ars = { blocksSprint: () => false };
  const snapshot = (x) => engine.snapshot({ phase: "live", remaining: 1000, scores: [0, 0], time: 100,
    players: [{ ...engine.predicted, id: 1, x, alive: true, hp: 100, team: 0,
      ack: engine.seq, weapon: "ar", reload: 0, ammo: 30, reserve: 150 }] });
  return { engine, p, ars, snapshot };
}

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
  assert.equal(calls[0][1].z, -2.7);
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
  assert.deepEqual(calls, [['impact', 'flesh', event.point], ['body', event.point, event.dir, true, true], ['sound', 'flesh'], ['marker', true, false, false]]);
  calls.length = 0;
  engine.applyEvent({ ...event, attacker: 3 });
  assert.equal(calls.some(call => call[0] === 'marker'), false);
  assert.equal(calls.some(call => call[0] === 'body'), true);
  calls.length = 0;
  engine.applyEvent({ ...event, point: [NaN, 0, 0], dir: [Infinity, 0, 0], attacker: 3 });
  assert.equal(calls.length, 0, 'invalid/unknown contacts cannot send NaNs into particles');
});

test("round-end marks the game over before unlocking the pointer", () => {
  const engine = new Engine({ id: 1 });
  engine.active = true;
  engine.gh = { G: { state: "playing" } };
  engine.input = {
    keys: new Set(["KeyW"]),
    unlock() { assert.equal(engine.gh.G.state, "over"); },
  };

  engine.event({ type: "round-end" });

  assert.equal(engine.gh.G.state, "over");
  assert.equal(engine.input.keys.size, 0);
});

test("deploy preserves the server countdown and does not unlock gameplay early", () => {
  const engine = new Engine({ id: 1 });
  engine.active = true;
  engine.phase = "countdown";
  engine.gh = { G: { state: "menu" } };
  engine.ctx = { audio: { init() {}, music: { menu() {} } }, hud: { show() {} }, match: {} };
  engine.input = { locked: true };

  engine.deploy();

  assert.equal(engine.gh.G.state, "playing");
  assert.equal(engine.ctx.match.state, "countdown");
  assert.equal(engine.ctx.match.live, false);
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
  assert.equal(engine.initialEvents.length, 1);

  const me = { ...engine.predicted, id: 1, alive: true, hp: 100, team: 0, ack: 0, weapon: "ar", reload: 0, ammo: 30, reserve: 150 };
  const other = { ...me, id: 2, team: 1, x: 4 };
  engine.snapshot({ phase: "live", remaining: 1000, scores: [0, 0], players: [me, other] });

  assert.deepEqual(order, ["sync", "kill"]);
  assert.equal(engine.hasInitialSnapshot, true);
});

test("initial combat event buffering is bounded and drops stale effects", () => {
  const { engine } = fixture();
  let applied = 0;
  engine.applyEvent = () => applied++;
  for (let i = 0; i < 70; i++) engine.event({ type: "shot", id: i });
  assert.equal(engine.initialEvents.length, 64);
  engine.initialEvents[0].received = performance.now() - 2000;

  engine.flushInitialEvents();

  assert.equal(applied, 63);
  assert.equal(engine.initialEvents.length, 0);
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
  engine.snapshots = [];
  engine.room = { players: [] };
  engine.remotes = new Map();
  engine.hasInitialSnapshot = true;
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
  snapshot(15);
  assert.deepEqual(engine.error, { x: 0, y: 0, z: 0 });
  assert.equal(engine.accumulator, 0);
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
  engine.hasInitialSnapshot = true;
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
});

test("snapshot team changes replace and dispose the old team rig", () => {
  const { engine } = fixture();
  const order = [];
  engine.syncActors = () => {};
  engine.hasInitialSnapshot = true;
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
  engine.snapshots = [{ time: 1000, received: now, players: [] }];
  engine.renderRemotes = Engine.prototype.renderRemotes;
  engine.renderRemotes(1 / 60);
  const first = engine.remoteRenderTime;
  engine.snapshots.push({ time: 1033, received: now + 200, players: [] });
  engine.renderRemotes(1 / 60);
  assert.ok(engine.remoteRenderTime >= first);
});

test("native melee contact sends only aim/tick and waits for authoritative confirmation", () => {
  const { engine, p } = fixture();
  const commands = [], effects = [];
  engine.net.send = async command => commands.push(command);
  engine.net.latestTick = 123;
  engine.gh = { G: { state: "playing" } };
  const dir = { x: 0, y: 0, z: -1 };
  assert.equal(engine.melee(p, dir), null);
  assert.deepEqual(commands, [{ type: "melee", tick: 123, yaw: -0, pitch: 0 }]);
  engine.ctx.hud.hit = () => effects.push("hit");
  engine.ctx.audio.foley = sound => effects.push(sound);
  p.addShake = () => effects.push("shake");
  assert.deepEqual(effects, []);
  engine.applyEvent({ type: "damage", id: 2, attacker: 1, weapon: "melee", hp: 0, head: false });
  assert.deepEqual(effects, ["hit", "melee_hit", "shake"]);
  engine.gh.G.state = "paused";
  engine.melee(p, dir);
  engine.gh.G.state = "playing";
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
    const engine = new Engine({ id: 1 });
    const palettes = [];
    engine.player = { team, pos: vector() };
    engine.ctx = { botCtx: {
      createCharacter({ team: palette }) {
        palettes.push(palette);
        return { setWeapon() {}, root: { traverse() {} } };
      }, worldGun() {}, world: { groundAt() {} }, scene: { add() {} },
    } };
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
  engine.hasInitialSnapshot = true;
  engine.remotes.set(2, { team: 0, visualTeam: 0, rig: {
    dispose() { steps.push("dispose"); }, root: { removeFromParent() {} },
  } });
  engine.createRemote = remote => steps.push(remote.team === engine.player.team ? "ally" : "enemy");
  engine.snapshot({ phase: "live", remaining: 1000, scores: [0, 0], time: 100,
    players: [{ ...engine.predicted, id: 1, alive: true, hp: 100, team: 1, ack: 0, weapon: "ar", reload: 0 },
      { id: 2, team: 0 }] });
  assert.deepEqual(steps, ["dispose", "enemy"]);
});
