import test from 'node:test';
import assert from 'node:assert/strict';
import { World, motion, SPRINT, JUMP } from './simulation.js';

test('guarded maps allow real drops but stop at unsupported edges', () => {
  const boxes = [
    { min: [-2, -.2, -2], max: [2, 0, 2] },
    { min: [2, -2.2, -2], max: [6, -2, 2] },
  ];
  for (const guarded of [false, true]) {
    const world = new World(boxes, {}, guarded);
    const m = motion({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < 150; i++) {
      world.move(m, { forward: 1, right: 0, yaw: -Math.PI / 2,
        buttons: SPRINT | (i === 53 ? JUMP : 0) });
    }
    if (guarded) {
      assert.ok(m.ground && m.x >= 6 && m.x <= 6.32);
      assert.equal(m.y, -2);
    } else assert.ok(m.y < -5);
  }
});
