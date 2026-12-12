import { test } from 'node:test';
import assert from 'node:assert/strict';
import { radarOffset } from './modes/defusal-view.js';

test('defusal radar preserves local offsets and follows clockwise minimap rotation', () => {
  assert.deepEqual(radarOffset(13, -17, 0, 55), [13, -17]);
  assert.deepEqual(radarOffset(13, -17, Math.PI/2, 55), [17, 13]);
  assert.deepEqual(radarOffset(13, -17, -Math.PI/2, 55), [-17, -13]);
});

test('distant objectives remain inside the minimap and preserve their bearing', () => {
  assert.deepEqual(radarOffset(400, -200, 0, 60), [60, -30]);
  for (const radius of [38, 55, 90]) {
    for (let i = 0; i < 360; i++) {
      const yaw = Math.PI * i / 180;
      const [x, y] = radarOffset(500, 0, yaw, radius);
      assert.equal(Math.max(Math.abs(x), Math.abs(y)), radius);
      assert.ok(Math.abs(x * Math.sin(yaw) - y * Math.cos(yaw)) < 1);
    }
  }
});
