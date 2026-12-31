import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankProgress } from '../rank-progress.js';
import { startReportAnimation } from './report-animation.js';

const award = { before: rankProgress(0), after: rankProgress(1850), gained: 1850 };

function scene(options = {}) {
  const sounds = [], animations = [], removed = new Set();
  function element() {
    return {
      style: {}, dataset: {}, append() {}, setAttribute() {}, replaceChildren() {},
      animate(frames, timing) {
        const animation = {
          node: this, frames, timing, cancellations: 0,
          pause() { this.paused = true; },
          cancel() { this.cancellations++; },
        };
        animations.push(animation);
        return animation;
      },
    };
  }
  function number(value, parents, fmt) {
    const node = element();
    node.textContent = '0';
    node.dataset = { roll: String(value), fmt };
    node.closest = selector => parents.includes(selector) ? {} : null;
    return node;
  }
  const team = number(40, []), score = number(1250, ['.e-col'], '1');
  const xp = number(1850, ['.e-col', '.e-xp'], '1');
  const accuracy = number(64, ['.e-col', '.e-stats > div:nth-child(5)']);
  const columns = [element(), element(), element()];
  const camos = ['1', '0.625', '1'].map(to => {
    const bar = element();
    bar.dataset.to = to;
    return Object.assign(element(), { bar, classList: { contains: s => s === 'new' && to === '1' },
      querySelector: s => s === '.xpbar i' ? bar : null });
  });
  const selectors = ['.e-k', '.e-t', '.e-rule', '.e-s', '.e-btns', '.legend',
    '#e-bar', '#e-lv', '#e-tt', '#e-into', '#e-next', '#e-up', '#e-emb'];
  const nodes = Object.fromEntries(selectors.map(s => [s, element()]));
  const page = {
    ownerDocument: { createElementNS: element },
    contains: node => !removed.has(node),
    querySelector: selector => nodes[selector] ?? null,
    querySelectorAll: selector => ({
      '[data-roll]': [team, score, xp, accuracy], '.e-camo': camos, '.e-col': columns,
    })[selector] ?? [],
  };
  const controller = startReportAnimation(page, { award, sound: s => sounds.push(s), ...options });
  return { controller, page, removed, sounds, animations, nodes, columns, camos, team, score, xp, accuracy };
}

test('the menu clock controls the staggered entrance and all score rolls, at double speed', () => {
  const { controller, animations, team, score, xp, nodes } = scene({ speed: 2 });
  assert.ok(animations.every(a => a.paused && a.currentTime === 0));
  assert.deepEqual(animations.map(a => a.timing.delay), [80, 120, 500, 760, 1150, 1290, 1430, 1900, 2100]);
  assert.doesNotMatch(JSON.stringify(animations.map(a => a.frames)), /blur/);
  for (const dt of [-.008, Infinity, NaN, 0]) controller.update(dt);
  assert.equal(controller.finished, false);
  assert.equal(animations[1].currentTime, 0);
  controller.update(.65);
  assert.equal(animations[4].currentTime, 1300);
  assert.deepEqual([team.textContent, score.textContent, xp.textContent], ['35', '0', '0']);
  controller.update(.3);
  assert.deepEqual([team.textContent, score.textContent, xp.textContent], ['40', '1,094', '1,120']);
  controller.update(1);
  assert.equal(controller.finished, true);
  assert.deepEqual([team.textContent, score.textContent, xp.textContent], ['40', '1,250', '1,850']);
  assert.equal(nodes['#e-bar'].style.transform, 'scaleX(' + award.after.t + ')');
});

test('unlock highlights follow the row order and stop once, even with late or repeated frames', () => {
  const { controller, sounds, animations, camos } = scene();
  controller.update(2.099);
  assert.deepEqual(sounds, []);
  assert.equal(camos[0].bar.style.transform, 'scaleX(0)');
  controller.update(.001);
  assert.deepEqual(sounds, ['unlock']);
  assert.equal(camos[0].bar.style.transform, 'scaleX(1)');
  controller.update(.38);
  assert.deepEqual(sounds, ['unlock']);
  assert.equal(camos[1].bar.style.transform, 'scaleX(0.625)');
  controller.update(.12);
  assert.deepEqual(sounds, ['unlock', 'rankup']);
  controller.update(.26);
  assert.deepEqual(sounds, ['unlock', 'rankup', 'unlock']);
  controller.update(2);
  assert.equal(controller.finished, true);
  for (const dt of [-1, 0, 10]) controller.update(dt);
  controller.dispose();
  controller.dispose();
  assert.deepEqual(sounds, ['unlock', 'rankup', 'unlock']);
  assert.ok(animations.every(a => a.cancellations === 1));
});

test('reduced motion settles the whole report synchronously without animation or sound', () => {
  const { controller, animations, sounds, score, xp, camos, columns, nodes } = scene({ reducedMotion: true });
  assert.equal(controller.finished, true);
  assert.ok(columns.every(node => node.style.opacity === '1'));
  assert.equal(nodes['.e-btns'].style.opacity, '1');
  assert.equal(nodes['.e-rule'].style.transform, 'scaleX(1)');
  assert.equal(nodes['#e-lv'].textContent, '2');
  assert.equal(camos[1].bar.style.transform, 'scaleX(0.625)');
  assert.deepEqual([score.textContent, xp.textContent], ['1,250', '1,850']);
  controller.update(10);
  assert.deepEqual(animations, []);
  assert.deepEqual(sounds, []);
});

test('no award leaves account fields untouched, even if an old destination exists', () => {
  const { controller, sounds, score, xp, nodes, camos } = scene({ award: null });
  controller.update(5);
  assert.equal(controller.finished, true);
  assert.equal(score.textContent, '1,250');
  assert.equal(nodes['#e-lv'].textContent, undefined);
  assert.equal(xp.textContent, '0');
  assert.equal(camos[0].bar.style.transform, undefined);
  assert.deepEqual(sounds, []);
});

test('account revocation cancels only private cues and never restores cleared numbers', () => {
  const { controller, score, sounds, xp, accuracy, nodes, animations, camos } = scene();
  controller.update(2.1);
  controller.revoke();
  controller.revoke();
  assert.equal(controller.finished, false);
  assert.equal(animations.find(a => a.node === camos[0]).cancellations, 1);
  assert.equal(animations.find(a => a.node === nodes['.legend']).cancellations, 0);
  xp.textContent = accuracy.textContent = nodes['#e-lv'].textContent = '—';
  controller.update(5);
  assert.deepEqual([xp.textContent, accuracy.textContent, nodes['#e-lv'].textContent], ['—', '—', '—']);
  assert.equal(score.textContent, '1,250');
  assert.equal(camos[1].bar.style.transform, 'scaleX(0)');
  assert.deepEqual(sounds, ['unlock']);
  assert.equal(controller.finished, true);
});

test('leaving, rebuilding the report, or detaching the page retires every effect', () => {
  for (const leave of [
    ({ controller }) => controller.dispose(),
    ({ nodes, removed }) => removed.add(nodes['.e-t']),
    ({ page }) => { page.isConnected = false; },
  ]) {
    const s = scene();
    s.controller.update(2.6);
    const sounds = [...s.sounds], value = s.xp.textContent;
    leave(s);
    s.controller.update(10);
    assert.equal(s.controller.finished, true);
    s.controller.dispose();
    s.controller.revoke();
    assert.equal(s.xp.textContent, value);
    assert.deepEqual(s.sounds, sounds);
    assert.ok(s.animations.every(a => a.cancellations === 1));
  }
});

test('a report with no progression targets can be closed immediately', () => {
  const page = { querySelector: () => null, querySelectorAll: () => [] };
  const report = startReportAnimation(page, { award });
  assert.equal(report.finished, true);
  report.revoke();
  report.dispose();
  report.update(5);
  assert.equal(report.finished, true);
});
