import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import * as THREE from 'three';
import { createShellFilters } from './shell-filters.js';

function fixture() {
  const canvas = Object.assign(new EventTarget(), { width: 960, height: 540 });
  const camera = new THREE.PerspectiveCamera(70, 16/9, .1, 100);
  const copies = [], draws = [], freed = [];
  const renderer = {
    domElement: canvas, autoClear: true,
    copyFramebufferToTexture(texture) {
      assert.ok(texture.isFramebufferTexture);
      if (copies.at(-1) !== texture) texture.addEventListener('dispose', () => freed.push('texture'));
      copies.push(texture);
    },
    render(quad, view) {
      assert.equal(this.autoClear, false);
      assert.equal(view, camera);
      const { material, geometry } = quad, uniforms = material.uniforms;
      if (draws.at(-1)?.quad !== quad) {
        geometry.addEventListener('dispose', () => freed.push('quad'));
        material.addEventListener('dispose', () => freed.push('material'));
      }
      draws.push({ quad, edge: uniforms.edge.value, grain: uniforms.grain.value, turn: uniforms.turn.value.clone() });
    },
  };
  const settings = { motionBlur: 'off', adsEdgeBlur: 'off', filmGrain: 'off' };
  const gfx = { renderer, camera, quality: 'medium' };
  const filters = createShellFilters(THREE, gfx, settings);
  return { gfx, renderer, copies, draws, freed, filters, settings, canvas, camera };
}

test('off, low quality, and unaimed frames do no framebuffer work', () => {
  const { gfx, copies, draws, filters, settings, canvas } = fixture();
  filters.draw(.01, 1);
  settings.adsEdgeBlur = 'on';
  filters.draw(.01, 1);
  gfx.quality = 'ultra';
  filters.draw(.01, 0);
  gfx.quality = 'low';
  settings.filmGrain = 'on';
  filters.draw(.01, 1);
  assert.deepEqual(copies, []);
  assert.deepEqual(draws, []);
  gfx.quality = 'high';
  filters.draw(.01, 1);
  assert.equal(copies.length, 1);
  assert.equal(draws.length, 1);
  assert.equal(draws[0].edge, 2.5);
  assert.equal(draws[0].grain, 1);
  filters.dispose();
  assert.equal(getEventListeners(canvas, 'webglcontextlost').length, 0);
});

test('directional blur wraps the yaw seam, bounds long trails, and skips still frames or camera cuts', () => {
  const { settings, camera, filters, draws } = fixture();
  settings.motionBlur = 'high';
  camera.rotation.y = Math.PI - .02;
  filters.draw(.016, 0);
  camera.rotation.y = -Math.PI + .02;
  camera.rotation.x = .02;
  filters.draw(.016, 0);
  const trail = draws[0].turn;
  assert.ok(trail.x > 0 && trail.y < 0);
  assert.ok(Math.hypot(trail.x * 960, trail.y * 540) <= 8.00001);
  filters.draw(.016, 0);
  camera.rotation.y = 0;
  filters.draw(.016, 0);
  camera.rotation.y = .1;
  filters.draw(.4, 0);
  assert.equal(draws.length, 1);
  filters.dispose();
});

test('a borrowed canvas keeps one frame texture, reallocates on resize and recovers after context loss', () => {
  const { settings, filters, copies, canvas, freed, renderer } = fixture();
  settings.filmGrain = 'on';
  filters.draw(.02, 0);
  filters.draw(.02, 1);
  assert.equal(copies[0], copies[1]);
  assert.equal(renderer.autoClear, true);
  canvas.width = 1200;
  filters.draw(.02, 0);
  assert.deepEqual(copies[2].image, { width: 1200, height: 540 });
  assert.deepEqual(freed, ['texture']);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.deepEqual(freed, ['texture', 'texture', 'quad', 'material']);
  filters.draw(.02, 0);
  assert.notEqual(copies[2], copies[3]);
  filters.dispose();
  filters.dispose();
  filters.draw(.02, 0);
  assert.equal(copies.length, 4);
  assert.deepEqual(freed, ['texture', 'texture', 'quad', 'material', 'texture', 'quad', 'material']);
});
