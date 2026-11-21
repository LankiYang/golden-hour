import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from './simulation.js';

test('cosmetic ray broadphase crosses cells, respects noRay, and returns the first surface normal', () => {
  const world = new World([
    { min: [3, 0, -1], max: [4, 3, 1], noRay: true },
    { min: [8, 0, -1], max: [9, 3, 1], surf: 'metal' },
    { min: [12, 0, -1], max: [13, 3, 1] },
  ]);
  const hit = world.raycast({ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 20);
  assert.equal(hit.distance, 8);
  assert.equal(hit.surface, 'metal');
  assert.deepEqual(hit.normal, { x: -1, y: 0, z: 0 });
  assert.equal(world.raycast({ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 7), null);
  assert.equal(world.raycast({ x: 0, y: 4, z: 0 }, { x: 1, y: 0, z: 0 }, 20), null);
});

test('vertical, negative and diagonal rays terminate with the correct contact', () => {
  const world = new World([{ min: [-8, -1, -8], max: [8, 0, 8] }, { min: [-9, 0, -9], max: [-8, 3, -8] }]);
  assert.equal(world.raycast({ x: 0, y: 2, z: 0 }, { x: 0, y: -1, z: 0 }).distance, 2);
  assert.deepEqual(world.raycast({ x: 0, y: 2, z: 0 }, { x: 0, y: -1, z: 0 }).normal, { x: 0, y: 1, z: 0 });
  const dir = { x: -Math.SQRT1_2, y: 0, z: -Math.SQRT1_2 };
  assert.ok(Math.abs(world.raycast({ x: 4, y: 1, z: 4 }, dir).distance - 12 * Math.SQRT2) < 1e-9);
});
