import { test } from 'node:test';
import assert from 'node:assert/strict';
import { k9Icon, medalCount, medalList } from './report-medals.js';

const doc = {
  createElement(tag) {
    return {
      tag, attrs: {}, children: [],
      set innerHTML(_) { assert.fail('Medals must not interpret markup'); },
      setAttribute(key, value) { this.attrs[key] = String(value); },
      append(...items) { this.children.push(...items); },
    };
  },
  createElementNS(ns, tag) {
    assert.equal(ns, 'http://www.w3.org/2000/svg');
    return this.createElement(tag);
  },
};

test('medal rows sort by tier, quantity and then first award, with one counter per title', () => {
  const medals = Object.freeze({
    'POINT BLANK': 12, KNOCKOUT: 2, HEADSHOT: 2, LONGSHOT: 7, 'FURY KILL': 1, BLOODTHIRSTY: 3,
    'TRIPLE KILL': 1, MERCILESS: 1, 'FRENZY KILL': 2, FRAGGED: 4, 'DOUBLE KILL': 1,
  });
  const list = medalList(doc, medals);
  assert.equal(list.className, 'e-medals');
  assert.equal(medalCount(medals), 36);
  assert.deepEqual(list.children.map(row => {
    assert.equal(row.className, 'em');
    const [icon, count] = row.children;
    assert.equal(icon.tag, 'svg');
    assert.equal(icon.attrs.class, 'medal-svg');
    assert.equal(icon.attrs.viewBox, '0 0 64 64');
    assert.equal(icon.attrs['aria-hidden'], 'true');
    assert.equal(count.tag, 'b');
    return row.title + count.textContent;
  }), ['五杀×2', '无情×1', '嗜血×3', '四杀×1', '三杀×1', '远距离击杀×7',
    '手雷击杀×4', '击倒×2', '爆头×2', '双杀×1', '贴脸击杀×12']);
});

test('movement, survival and K9 medals keep their labels and tiers', () => {
  const list = medalList(doc, {
    AIRBORNE: 7, 'K9 TAKEDOWN': 2, 'K9 DESTROYED': 3, 'DIVE KILL': 1,
    SURVIVOR: 4, 'SLIDE KILL': 10, 'PACK LEADER': 1,
  });
  assert.deepEqual(list.children.map(row => row.title),
    ['群首', '击毁 K9', 'K9 击倒', '扑杀', '滑铲击杀', '空中击杀', '绝境求生']);
  const icon = k9Icon(doc);
  assert.equal(icon.attrs.class, 'ic');
  assert.equal(icon.attrs.viewBox, '0 0 24 24');
  const dog = list.children[2].children[0].children.at(-1).children[0];
  assert.deepEqual(icon.children.map(n => n.attrs.d), dog.children.map(n => n.attrs.d));
  assert.equal(icon.children[1].attrs.style, 'fill:var(--k9v,currentColor)');
});

test('each tier has its own frame, metal, dark plate and glyph color', () => {
  for (const [name, color, highlight, edges] of [
    ['POINT BLANK', '#f0c08a', '#e2a56c', []],
    ['HEADSHOT', '#f4f8fa', '#f4f8fa', [2]],
    ['BLOODTHIRSTY', '#fff0b0', '#fff0b0', [12]],
    ['MERCILESS', '#ffe0a8', '#fff1d6', [24, 12]],
  ]) {
    const svg = medalList(doc, { [name]: 1 }).children[0].children[0];
    const [defs, ...layers] = svg.children;
    const [metal, plate] = defs.children;
    assert.equal(metal.children[0].attrs['stop-color'], highlight);
    const glyph = layers.pop();
    assert.equal(glyph.attrs.color, color);
    assert.equal(glyph.attrs.fill, 'currentColor');
    assert.ok(glyph.children.length > 0);
    const [outer, inset, center] = layers.splice(-3);
    assert.equal(outer.attrs.fill, `url(#${metal.attrs.id})`);
    assert.equal(inset.attrs.fill, '#120c08');
    assert.equal(center.attrs.fill, `url(#${plate.attrs.id})`);
    assert.equal(center.attrs.stroke, outer.attrs.fill);
    assert.deepEqual(layers.map(layer => layer.attrs.d.match(/[ML]/g).length), edges);
  }
});

test('multikill glyphs show chain size and matching diamonds independently of award count', () => {
  for (const [name, size] of [['DOUBLE KILL', 2], ['TRIPLE KILL', 3], ['FURY KILL', 4], ['FRENZY KILL', 5]]) {
    const [svg, count] = medalList(doc, { [name]: 9 }).children[0].children;
    const [digit, ...diamonds] = svg.children.at(-1).children;
    assert.equal(digit.tag, 'text');
    assert.equal(digit.textContent, String(size));
    assert.equal(diamonds.length, size);
    assert.equal(count.textContent, '×9');
  }
});

test('the total and empty state skip unknown, inherited or malformed awards', () => {
  const invalid = {
    __proto__: { MERCILESS: 4 },
    ['__proto__']: 8, constructor: 7, '<svg onload="boom()">': 3, HEADSHOT: 0, 'DOUBLE KILL': -1,
    'TRIPLE KILL': 1.5, KNOCKOUT: '5', LONGSHOT: Infinity, FRAGGED: NaN, AIRBORNE: Number.MAX_SAFE_INTEGER + 1,
  };
  for (const medals of [undefined, null, {}, invalid]) {
    const list = medalList(doc, medals);
    assert.equal(medalCount(medals), 0);
    assert.equal(list.children.length, 1);
    assert.equal(list.children[0].className, 'none');
    assert.equal(list.children[0].textContent, '本局无勋章');
  }
  invalid.HEADSHOT = 3;
  assert.equal(medalCount(invalid), 3);
  assert.deepEqual(medalList(doc, invalid).children.map(node => node.title), ['爆头']);
});
