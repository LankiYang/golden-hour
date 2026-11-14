import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "./engine.js";
import { STEP } from "./simulation.js";

function fixture() {
  const vector = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } });
  const engine = new Engine({ id: 1, writer: {}, input() {} });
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
