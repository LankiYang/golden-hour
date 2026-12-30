import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from './engine.js';
import { World, STEP, SPRINT, JUMP, motion } from './simulation.js';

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
