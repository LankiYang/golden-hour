import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from './simulation.js';

test('character feet use selected-map floors and platforms without snapping to overhead geometry', () => {
  const world = new World([
    { min: [-10, -1, -10], max: [10, 0, 10] },
    { min: [1, 0, 1], max: [2, .8, 2] },
    { min: [1, 4, 1], max: [2, 5, 2] },
    { min: [-1, 0, -1], max: [0, 2, 0], noMove: true },
  ]);
  assert.equal(world.groundAt(1.5, 1.5, 1), .8);
  assert.equal(world.groundAt(1.5, 1.5, 0), 0);
  assert.equal(world.groundAt(-.5, -.5, 2), 0);
  assert.equal(world.groundAt(15, 15, 0), -Infinity);
});
