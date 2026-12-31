import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceScope, boltCycle, m200BoltPose, scopedFov, scopeZoom } from './m200-profile.js';

test('held ADS leaves the sight during the bolt cycle and resumes only after closing', () => {
  const aim = (progress, age, held = true) => advanceScope(progress, .04, .4, held, age);
  assert.equal(aim(1, 0), 1);
  assert.equal(aim(1, boltCycle.lift), .875);
  assert.equal(aim(0, boltCycle.close), 0);
  assert.ok(Math.abs(aim(0, boltCycle.resume) - .1) < 1e-10);
  assert.equal(aim(0, boltCycle.duration, false), 0);
  assert.equal(aim(1, Infinity, false), .875);
  assert.deepEqual(m200BoltPose(boltCycle.duration), { hand: 0, lift: 0, pull: 0 });
});

test('scope magnification measures the same on screen for every camera FOV', () => {
  for (const base of [56, 70, 95]) {
    const focal = fov => 1 / Math.tan(fov * Math.PI / 360);
    for (const zoom of [2.34, 3, 4.65]) {
      let last = 1;
      for (let i = 0; i <= 100; ++i) {
        const ratio = scopeZoom(zoom, i / 100);
        const view = scopedFov(base, ratio);
        assert.ok(ratio >= last);
        assert.ok(Math.abs(focal(view) / focal(base) - ratio) < 1e-10);
        last = ratio;
      }
      assert.equal(last, zoom);
    }
  }
});
