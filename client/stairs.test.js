import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { Engine } from './engine.js';
import { createMatchCore } from './match-core.js';
import { World, STEP, SPRINT, JUMP, motion } from './simulation.js';
import { positionTrainingCamera } from './training-scene.js';

const floor = { min: [-10, -1, -20], max: [10, 0, 10] };
const tread = (top, z = -1) => ({ min: [-2, 0, -25], max: [2, top, z] });
const input = { forward: 1, right: 0, yaw: 0, buttons: 0 };

test('ascending stairs lands on each real tread without airborne frames or vertical rebound', () => {
  for (const buttons of [0, SPRINT]) {
    const world = new World([floor, ...Array.from({ length: 12 }, (_, i) => tread((i + 1) * .18, -1 - i * .5))]);
    const m = motion({ x: 0, y: 0, z: 0 });
    let totalRise = 0;
    for (let i = 0; i < 150; i++) {
      const before = m.y;
      totalRise += world.move(m, { ...input, buttons });
      assert.equal(m.ground, true, 'ordinary stairs must not produce jump/land events');
      assert.equal(m.vy, 0);
      assert.ok(m.y >= before, 'ascending cannot fall back from the 42 cm test height');
      assert.ok(m.y - before <= .18 + 1e-9);
    }
    assert.ok(Math.abs(m.y - 2.16) < 1e-9);
    assert.ok(Math.abs(totalRise - 2.16) < 1e-9);
  }
});

test('the 42 cm step limit, ceiling clearance and airborne collisions remain enforced', () => {
  for (const { top, ceiling, jump, climbs } of [
    { top: .42, climbs: true }, { top: .421, climbs: false },
    { top: .18, ceiling: true, climbs: false }, { top: .18, jump: true, climbs: false },
  ]) {
    const colliders = [floor, tread(top)];
    if (ceiling) colliders.push({ min: [-2, 1.9, -15], max: [2, 3, -1] });
    const world = new World(colliders);
    const m = motion({ x: 0, y: 0, z: -.67, vz: -4.6 });
    const rise = world.move(m, { ...input, buttons: jump ? JUMP : 0 });
    assert.equal(rise > 0, climbs);
    if (climbs) { assert.equal(m.y, top); assert.equal(m.ground, true); }
    else assert.equal(m.z, -.67);
  }
});

test('native stair camera smoothing is continuous at 30, 60, 120 and 144 FPS', () => {
  for (const hz of [30, 60, 120, 144]) {
    let now = 0, cameraY = 0, maxRise = 0;
    const engine = new Engine({ writer: {}, input() {} }, { now: () => now, runtime: { updateCamera: dt => p._camera(dt) } });
    engine.phase = 'live';
    engine.world = new World([floor, ...Array.from({ length: 12 }, (_, i) => tread((i + 1) * .18, -1 - i * .5))]);
    engine.predicted = motion({ x: 0, y: 0, z: 0 });
    engine.previousPosition = { x: 0, y: 0, z: 0 };
    engine.visualVelocity = { x: 0, z: 0 };
    const vec = () => ({ set() {} });
    const p = engine.player = {
      e: { x: 0, y: 0, z: 0, onGround: true }, pos: vec(), vel: vec(), alive: true,
      yaw: 0, adsK: 0, stance: 'stand', pvx: 0, pvz: 0, stepOff: 0,
      sprinting: false, sprintTime: 0, airTime: 0, stepPhase: 0, bobAmt: 0, accR: 0, accF: 0, ev: {},
      _footfall() {}, _land() { assert.fail('no landing impulse on stairs'); },
      _camera(dt) { // Exact native stepOff decay, isolated from intentional head bob.
        this.stepOff *= Math.exp(-13 * dt);
        const y = this.e.y + this.stepOff;
        assert.ok(y >= cameraY - 1e-8, 'the camera must not dip between stair ticks');
        maxRise = Math.max(maxRise, y - cameraY);
        cameraY = y;
      },
    };
    engine.ctx = p.ctx = { hotel: { inPool: () => false, pool: {} }, audio: {} };
    engine.input = { held: () => false };
    engine.readInput = () => ({ ...input, seq: ++engine.seq });
    engine.renderRemotes = () => {};
    for (let i = 0; i < 3 * hz; i++) { now += 1000 / hz; engine.update(1 / hz, { blocksSprint: () => false }); }
    assert.ok(cameraY > 2.15);
    assert.ok(maxRise < .09, 'a tread cannot create a single-frame 18–42 cm camera jump');
    assert.ok(Number.isFinite(p.stepOff));
  }
});

async function training(t, steps, spawn = {}) {
  const commands = [], events = [];
  const connection = Object.assign(new EventTarget(), {
    id: 7, input() {}, async send(command) { commands.push(command); }, leave() {},
  });
  const emit = (type, detail) => connection.dispatchEvent(new CustomEvent(type, { detail }));
  const mapData = { mapId: 'stairs', version: '1', colliders: [floor, ...steps] };
  const row = { id: 7, alive: true, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, weapon: 'ar',
    ammo: 30, reserve: 90, reload: 0, cooldown: 0, ack: 0, shotAck: 0, ...spawn };
  const frame = (tick, changes) => emit('snapshot', { tick, time: tick * STEP * 1000, remaining: 60000,
    phase: 'live', players: [{ ...row, ...changes }], scores: [0, 0] });
  const match = createMatchCore({ connection, mapData, modeId: 'tdm', onEvent: e => events.push(e), connect() {
    emit('event', { type: 'welcome', weapons: [{ id: 'ar', mag: 30, interval: .1 }, { id: 'pistol', mag: 15, interval: .2 }] });
    emit('event', { type: 'room', mapId: 'stairs', mapVersion: '1', modeId: 'tdm', round: 1 });
    frame(2);
  } });
  t.after(() => match.dispose());
  const state = await match.start({ waitForShotAck: true });
  const camera = new PerspectiveCamera();
  function draw(dt, controls) {
    match.update(dt, controls);
    positionTrainingCamera(camera, state);
    return camera.position.y;
  }
  return { match, state, frame, draw, camera, commands, events };
}

test('training smooths each 18 cm tread at 30, 60, 120 and 144 FPS without moving the combat eye', async t => {
  for (const hz of [30, 60, 120, 144]) {
    const steps = Array.from({ length: 12 }, (_, i) => tread((i + 1) * .18, -1 - i * .5));
    const { draw, state } = await training(t, steps);
    let last = draw(0), maxRise = 0;
    for (let i = 0; i < hz * 3; i++) {
      const y = draw(1 / hz, { forward: 1 });
      assert.ok(y >= last - 1e-8, 'no dip between stair ticks');
      assert.equal(state.me.eyeY, state.me.y + 1.62);
      assert.equal(state.me.ground, true);
      maxRise = Math.max(maxRise, y - last);
      last = y;
    }
    assert.ok(maxRise < .09, `${hz} Hz rose by ${maxRise}`);
    assert.ok(Math.abs(last - (2.16 + 1.62)) < .001);
  }
});

test('replay, pause, aiming, firing down and switching guns keep one continuous stair offset', async t => {
  const { match, state, draw, frame, camera, commands, events } =
    await training(t, [tread(.18)], { z: -.67, vz: -4.6 });
  const y = draw(1.5 * STEP, { forward: 1 });
  assert.ok(state.stepOff < 0);
  frame(4); // Replay the step from the same unacknowledged starting point.
  assert.equal(draw(0), y);
  match.setPaused(true);
  assert.equal(draw(.1), y);
  match.setPaused(false);
  const next = draw(.5 * STEP, { ads: true, pitch: -1.2, yaw: .2, fire: true });
  assert.ok(next > y && next - y < .03, 'aiming must not snap to the eye height');
  const shot = events.at(-1);
  assert.equal(shot.type, 'shot');
  assert.equal(shot.y, state.me.eyeY);
  assert.equal(commands.at(-1).pitch, -1.2);
  assert.equal(commands.at(-1).yaw, .2);
  const dir = new Vector3(shot.dx, shot.dy, shot.dz);
  assert.ok(camera.getWorldDirection(new Vector3()).distanceTo(dir) < 1e-10);
  const gap = new Vector3(shot.x, shot.y, shot.z).sub(camera.position);
  assert.ok(gap.cross(dir).length() < .06, 'less than 6 cm perpendicular separation on this downwards shot');
  frame(6, { weapon: 'pistol', y: .18, z: -.83, ack: 3, shotAck: 1 });
  assert.equal(draw(0), next);
  frame(8, { alive: false, ack: 3 });
  assert.equal(draw(0), state.me.y + .82);
  frame(10, { ack: 3 });
  assert.equal(draw(0), 1.62);
  draw(2 * STEP, { forward: 1 });
  assert.ok(state.stepOff < 0);
  frame(12, { z: 5, ack: 5 });
  assert.equal(draw(0), 1.62);
  assert.equal(state.stepOff, 0);
});

test('training bounds camera lag after a hitch on tightly packed high steps', async t => {
  const steps = Array.from({ length: 10 }, (_, i) => tread((i + 1) * .4, -1 - i * .25));
  const { draw, state } = await training(t, steps, { z: -.67, vz: -7.5 });
  const sprint = { forward: 1, sprint: true };
  draw(.1, sprint);
  assert.ok(state.me.y > .8, 'multiple treads crossed in the same frame');
  let lag = 0;
  for (let i = 0; i < 50; i++) {
    const y = draw(STEP, sprint);
    lag = Math.max(lag, state.me.eyeY - y);
  }
  assert.ok(Math.abs(lag - .42) < 1e-8);
});
