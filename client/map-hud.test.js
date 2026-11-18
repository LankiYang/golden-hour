import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapRaycast } from './maps/map-hud.js';

test('map HUD occlusion follows selected-map boxes, including parallel rays and ray exclusions', () => {
  const raycast = mapRaycast([
    { min: [1, 0, -1], max: [2, 3, 1], noRay: true },
    { min: [4, 0, -1], max: [5, 3, 1] },
    { min: [8, 0, -1], max: [9, 3, 1] },
  ]);
  assert.deepEqual(raycast(0, 1, 0, 1, 0, 0, 10), { dist: 4 });
  assert.equal(raycast(0, 1, 0, 1, 0, 0, 3), false);
  assert.equal(raycast(0, 4, 0, 1, 0, 0, 10), false);
  assert.equal(raycast(0, 1, 0, -1, 0, 0, 10), false);
  assert.deepEqual(raycast(10, 1, 0, -1, 0, 0, 10), { dist: 1 });
});
