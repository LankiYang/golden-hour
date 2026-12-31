import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankProgress, xpForRank } from '../rank-progress.js';
import { rankTimeline } from './rank-timeline.js';

function report(xp, gained, withAnimations = true) {
  const sounds = [], animations = [];
  function animate(frames, options) {
    const animation = {
      frames, ...options, paused: false, cancelled: 0,
      pause() { this.paused = true; }, cancel() { this.cancelled++; },
    };
    animations.push(animation);
    return animation;
  }
  const node = tag => ({
    tag, textContent: '', style: {}, children: [], isConnected: true,
    animate: withAnimations ? animate : undefined,
    setAttribute() {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
  });
  const fields = Object.fromEntries(['bar', 'lv', 'tt', 'next', 'into', 'up', 'emb'].map(id => [id, node(id)]));
  const page = {
    isConnected: true,
    ownerDocument: { createElementNS: (_, tag) => node(tag) },
    querySelector: selector => fields[selector.slice(3)],
  };
  const award = Object.freeze({
    gained, before: Object.freeze(rankProgress(xp)), after: Object.freeze(rankProgress(xp + gained)),
  });
  const step = rankTimeline(page, award, name => sounds.push(name));
  return { ...fields, page, award, step, sounds, animations };
}

test('early and out-of-order frames cannot rewind the bar or restart a completed report', () => {
  const { step, bar, lv, tt, next, into, up, sounds } = report(200, 600);
  assert.equal(step(-.008), false);
  assert.equal(lv.textContent, '1');
  assert.equal(tt.textContent, '新兵');
  assert.equal(next.textContent, '军衔 2');
  assert.equal(into.textContent, '200 / 1,000 经验');
  assert.equal(step(1.7), false);
  assert.equal(bar.style.transform, 'scaleX(0.2)');
  step(2.4);
  const halfway = bar.style.transform;
  assert.ok(Math.abs(Number(halfway.slice(7, -1)) - .725) < 1e-12);
  for (const t of [-1, NaN, 2.2]) assert.equal(step(t), false);
  assert.equal(bar.style.transform, halfway);
  assert.equal(into.textContent, '200 / 1,000 经验');
  for (const t of [3.1, 0, 2.6, Infinity]) {
    assert.equal(step(t), true);
    assert.equal(bar.style.transform, 'scaleX(0.8)');
    assert.equal(into.textContent, '800 / 1,000 经验');
  }
  assert.equal(up.style.opacity, '0');
  assert.deepEqual(sounds, []);
});

test('a promotion swaps the badge and title once, then fills the new rank from zero', () => {
  const { step, bar, lv, tt, next, into, up, emb, sounds, animations } = report(11000, 3250);
  step(0);
  assert.equal(tt.textContent, '新兵');
  assert.equal(step(2.59), false);
  assert.equal(lv.textContent, '5');
  assert.equal(step(2.6), false);
  assert.equal(bar.style.transform, 'scaleX(1)');
  assert.equal(lv.textContent, '6');
  assert.equal(tt.textContent, '干员');
  assert.equal(next.textContent, '军衔 7');
  assert.equal(into.textContent, '2,250 / 4,500 经验');
  assert.equal(up.textContent, '军衔提升');
  assert.equal(up.style.opacity, '1');
  const [badge] = emb.children;
  assert.equal(badge.tag, 'svg');
  for (const t of [2.6, 1.5, 2.7]) assert.equal(step(t), false);
  assert.equal(bar.style.transform, 'scaleX(0)');
  assert.ok(animations.every(a => a.paused && Math.abs(a.currentTime - 100) < 1e-8));
  step(3.25);
  assert.ok(Math.abs(Number(bar.style.transform.slice(7, -1)) - .4375) < 1e-12);
  assert.equal(step(3.9), true);
  assert.equal(bar.style.transform, 'scaleX(0.5)');
  assert.equal(emb.children[0], badge);
  assert.deepEqual(sounds, ['rankup']);
  assert.deepEqual(animations.map(a => a.duration), [520, 300]);
});

test('a single low-FPS frame can finish several ranks without replaying missed effects', () => {
  const { step, bar, up, lv, tt, into, sounds, animations } = report(0, xpForRank(11) + 100);
  step(0);
  assert.equal(step(8), true);
  assert.equal(lv.textContent, '11');
  assert.equal(tt.textContent, '专精');
  assert.equal(into.textContent, '100 / 8,000 经验');
  assert.equal(up.textContent, '军衔提升 ×10');
  assert.equal(bar.style.transform, 'scaleX(0.0125)');
  assert.equal(step(2.6), true);
  assert.deepEqual(sounds, ['rankup']);
  assert.deepEqual(animations, []);
});

test('reduced motion jumps straight to the cap silently and capped XP keeps accumulating', () => {
  const cap = xpForRank(55);
  for (const xp of [cap - 100, cap + 200]) {
    const { step, bar, up, into, lv, tt, next, sounds, animations } = report(xp, 1000);
    assert.equal(step(Infinity), true);
    assert.equal(step(2.6), true);
    assert.equal(lv.textContent, '55');
    assert.equal(tt.textContent, '传奇');
    assert.equal(next.textContent, '满级');
    assert.equal(into.textContent, xp < cap ? '额外 900 经验' : '额外 1,200 经验');
    assert.equal(up.style.opacity, xp < cap ? '1' : '0');
    assert.equal(bar.style.transform, 'scaleX(1)');
    assert.deepEqual(sounds, []);
    assert.deepEqual(animations, []);
  }
});

test('reaching the cap keeps the bar full throughout the promotion, including with extra XP', () => {
  const cap = xpForRank(55);
  for (const extra of [0, 250]) {
    const { step, bar, next, into, sounds } = report(cap - 350, 350 + extra);
    step(0);
    for (const seconds of [2.6, 2.7, 2.8, 3.1, 3.9]) {
      step(seconds);
      assert.equal(next.textContent, '满级');
      assert.equal(into.textContent, `额外 ${extra} 经验`);
      assert.equal(bar.style.transform, 'scaleX(1)');
    }
    assert.deepEqual(sounds, ['rankup']);
  }
});

test('the cap label replaces the next rank and the display drops the internal one-point span', () => {
  const cap = xpForRank(55);
  const promotion = report(cap - 600, 600);
  promotion.step(0);
  assert.equal(promotion.next.textContent, '军衔 55');
  assert.match(promotion.into.textContent, / \/ [\d,]+ 经验$/);
  promotion.step(2.6);
  assert.equal(promotion.next.textContent, '满级');
  assert.equal(promotion.into.textContent, '额外 0 经验');
  assert.equal(promotion.award.after.span, 1);

  const capped = report(cap, 250);
  capped.step(0);
  assert.equal(capped.into.textContent, '额外 0 经验');
  capped.step(3.1);
  assert.equal(capped.into.textContent, '额外 250 经验');
  assert.equal(capped.next.textContent, '满级');
  assert.equal(capped.bar.style.transform, 'scaleX(1)');
  assert.deepEqual(capped.sounds, []);
});

test('detaching a report or replacing its progress column permanently retires the old timeline', () => {
  for (const key of ['page', 'bar']) {
    const view = report(500, 500);
    view.step(0);
    view[key].isConnected = false;
    assert.equal(view.step(2.6), true);
    view[key].isConnected = true;
    assert.equal(view.step(5), true);
    assert.equal(view.lv.textContent, '1');
    assert.deepEqual(view.sounds, []);
  }
  assert.equal(rankTimeline({ querySelector: () => null }, undefined)(0), true);
});

test('disposing cancels only the two promotion effects and also works without Web Animations', () => {
  for (const supported of [true, false]) {
    const { step, animations, sounds, up, bar } = report(500, 500, supported);
    step(2.7);
    assert.equal(bar.style.transform, 'scaleX(0)');
    assert.equal(up.style.opacity, '1');
    step.dispose();
    step.dispose();
    assert.equal(step(4), true);
    assert.deepEqual(animations.map(a => a.cancelled), supported ? [1, 1] : []);
    assert.deepEqual(sounds, ['rankup']);
  }
});
