import test from 'node:test';
import assert from 'node:assert/strict';
import { controlRect, defaultLayout } from './touch-layout.js';
import { trainingLayout } from './training-layout.js';

test('training uses native positions at phone and tablet sizes and clamps supplied controls to the safe area', () => {
  for (const [width, height] of [[844, 390], [667, 375], [1024, 768], [1366, 1024]]) {
    assert.deepEqual(trainingLayout(undefined, { width, height }), defaultLayout(width, height));
  }
  const saved = { version: 1, sensitivity: 1.8, fireLook: false, controls: {
    stick: { x: .91, y: .78, size: 168, opacity: .45 }, pause: { x: .01, y: 0, size: 80, opacity: .5 },
  } };
  const layout = trainingLayout(saved, { width: 320, height: 480 });
  assert.deepEqual(layout.controls.stick, saved.controls.stick);
  assert.deepEqual(layout.controls.pause, saved.controls.pause);
  assert.equal(layout.fireLook, false);
  assert.equal(layout.sensitivity, 1.8);
  assert.deepEqual(controlRect(layout.controls.pause, 320, 480), { left: 0, top: 0, size: 80 });
  assert.equal(controlRect(layout.controls.stick, 320, 480).left, 152);
});

test('compact training defaults keep all supported hit areas separate, including a partial saved layout', () => {
  for (const [width, height] of [[320, 480], [360, 720], [390, 844], [480, 320], [568, 320], [758, 369]]) {
    const { controls } = trainingLayout({ version: 1, sensitivity: 1.3 }, { width, height });
    const keys = Object.keys(controls).filter(id => !['upgrade', 'dive', 'inspect'].includes(id));
    for (const [i, id] of keys.entries()) {
      const a = controlRect(controls[id], width, height);
      assert.ok(a.size >= 44);
      for (const other of keys.slice(i + 1)) {
        const b = controlRect(controls[other], width, height);
        assert.ok(a.left + a.size <= b.left || b.left + b.size <= a.left ||
          a.top + a.size <= b.top || b.top + b.size <= a.top, width + ' ' + id + ' / ' + other);
      }
    }
  }
});
