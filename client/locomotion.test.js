import { test } from "node:test";
import assert from "node:assert/strict";
import { updateLocomotion } from "./locomotion.js";

function fixture() {
  const feet = [], lands = [];
  const p = {
    ctx: { hotel: { inPool: () => false, pool: { water: 0 } }, audio: { jump() {} } },
    e: { x: 0, y: 0, z: 0, onGround: true },
    vel: { x: 0, y: 0, z: -6.9 }, yaw: 0, stance: "stand", adsK: 0,
    sprinting: false, sprintTime: 0, airTime: 0, landVel: 0, kickPitch: 0,
    ev: { sprint: 0, sprintEnd: 0, jump: 0 }, stepPhase: 0, bobAmt: 1,
    accR: 0, accF: 0, pvx: 0, pvz: -6.9,
    _footfall: (...args) => feet.push(args), _land: impact => lands.push(impact),
  };
  const ars = { blocksSprint: () => false };
  const update = (dt, sprint = true, wasGrounded = true, previousVY = 0) =>
    updateLocomotion(p, dt, ars, { sprint, wasGrounded, previousVY });
  return { p, ars, feet, lands, update };
}

test("forward, strafe and diagonal match native viewmodel axes and amplitude at every yaw", () => {
  for (const yaw of [0, Math.PI / 2, -Math.PI, 0.7]) {
    const { p, update } = fixture();
    p.yaw = yaw;
    for (const [right, forward] of [[0, 4.6], [6.9, 0], [-2, -2]]) {
      p.vel.x = -Math.sin(yaw) * forward + Math.cos(yaw) * right;
      p.vel.z = -Math.cos(yaw) * forward - Math.sin(yaw) * right;
      update(1 / 60);
      assert.ok(Math.abs(p.moveX - right / 6.9) < 1e-12);
      assert.ok(Math.abs(p.moveZ - forward / 6.9) < 1e-12);
    }
  }
});

test("slower sprint cadence and footfall events stay consistent at 30, 60 and 144 FPS", () => {
  for (const hz of [30, 60, 144]) {
    const { p, feet, update } = fixture();
    p.vel.z = -7.5;
    for (let frame = 0; frame < hz * 4; frame++) update(1 / hz);
    assert.ok(Math.abs(p.stepPhase - (1.75 + 0.27 * 7.5) * 0.87 * 4) < 1e-10);
    assert.equal(feet.length, 13);
    assert.equal(p.ev.sprint, 1);
    assert.ok(Math.abs(p.sprintTime - 4) < 1e-10);
    assert.ok(feet.every(([strength, run]) => strength === 1 && run));
  }
});

test("ADS, firing/reloading sprint blocks, crouch, water and stopping release sprint once", () => {
  for (const block of ["ads", "weapon", "crouch", "water", "stop"]) {
    const { p, ars, update } = fixture();
    update(1 / 60);
    if (block === "ads") p.adsK = 0.5;
    if (block === "weapon") ars.blocksSprint = () => true;
    if (block === "crouch") p.stance = "crouch";
    if (block === "water") { p.ctx.hotel.inPool = () => true; p.e.y = -1; }
    if (block === "stop") p.vel.z = 0;
    for (let i = 0; i < 5; i++) update(1 / 60);
    assert.equal(p.sprinting, false, block);
    assert.equal(p.ev.sprintEnd, 1, block);
    assert.equal(p.sprintTime, 0, block);
  }
});

test("airborne players do not take steps; landing and idle finish use native events", () => {
  const { p, feet, lands, update } = fixture();
  p.e.onGround = false;
  p.vel.y = 7;
  update(1 / 60);
  assert.equal(p.ev.jump, 1);
  for (let i = 0; i < 20; i++) update(1 / 60, true, false);
  assert.equal(p.stepPhase, 0);
  assert.deepEqual(feet, []);
  p.e.onGround = true;
  update(1 / 60, true, false, -7);
  assert.deepEqual(lands, [7]);
  p.vel.x = p.vel.z = 0;
  p.stepPhase = 2.65;
  for (let i = 0; i < 60; i++) update(1 / 60, false);
  assert.equal(p.stepPhase, 3);
  assert.equal(p.airTime, 0);
});
