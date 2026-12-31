import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankEmblem } from './rank-emblem.js';

const doc = {
  createElementNS(ns, tag) {
    assert.equal(ns, 'http://www.w3.org/2000/svg');
    return {
      tag, attrs: {}, children: [],
      setAttribute(key, value) { this.attrs[key] = String(value); },
      append(...nodes) { this.children.push(...nodes); },
    };
  },
};

test('all 55 ranks keep the report shield, chevrons and centered diamond row', () => {
  const rows = [
    // First rank, chevrons, diamond top, metal highlight, side and crown paths.
    [1,  1, 26.4, '#e2a56c', 0], [6,  2, 29.5, '#e2a56c', 0], [11, 3, 32.6, '#e2a56c', 0],
    [16, 1, 27.9, '#f4f8fa', 0], [21, 2, 31.0, '#f4f8fa', 0], [26, 3, 34.1, '#f4f8fa', 0],
    [31, 1, 27.9, '#fff0b0', 1], [36, 2, 31.0, '#fff0b0', 1], [41, 3, 34.1, '#fff0b0', 1],
    [46, 1, 27.9, '#fff1d6', 2], [51, 2, 31.0, '#fff1d6', 2],
  ];
  const centers = [[24], [21.8, 26.2], [19.6, 24, 28.4], [17.4, 21.8, 26.2, 30.6], [15.2, 19.6, 24, 28.4, 32.8]];
  for (const [first, chevrons, top, color, extras] of rows) {
    for (const [offset, xs] of centers.entries()) {
      const svg = rankEmblem(doc, first + offset);
      assert.equal(svg.tag, 'svg');
      assert.equal(svg.attrs.class, 'rank-svg');
      assert.equal(svg.attrs.viewBox, '0 0 48 48');
      assert.equal(svg.attrs['aria-hidden'], 'true');
      const [defs, ...layers] = svg.children;
      assert.equal(defs.children[0].children[0].attrs['stop-color'], color);
      assert.equal(layers.length, extras + 3);
      if (extras > 0) assert.match(layers[0].attrs.d, /^M1 17/);
      if (extras > 1) assert.match(layers[1].attrs.d, /^M17 4\.5/);
      assert.match(layers.at(-3).attrs.d, /^M24 3\.5/);
      assert.match(layers.at(-2).attrs.d, /^M24 6\.7/);
      const marks = layers.at(-1).children;
      for (const mark of marks.slice(0, chevrons)) assert.match(mark.attrs.d, /^M13\.5 .*L24 /);
      const diamonds = marks.slice(chevrons).map(mark => mark.attrs.d.match(/^M([\d.]+) ([\d.]+)l/).slice(1).map(Number));
      assert.deepEqual(diamonds, xs.map(x => [x, top]));
    }
  }
});

test('simultaneous badges own their two paint references even at the same rank', () => {
  const ids = new Set();
  for (const rank of [15, 16, 16, 55]) {
    const [defs, ...layers] = rankEmblem(doc, rank).children;
    assert.equal(defs.tag, 'defs');
    const [metal, plate] = defs.children;
    assert.equal(metal.tag, 'linearGradient');
    assert.deepEqual(metal.children.map(stop => Number(stop.attrs.offset)), [0, .38, .56, 1]);
    assert.equal(plate.tag, 'radialGradient');
    assert.deepEqual(plate.children.map(stop => stop.attrs['stop-color']), ['#3a2a1c', '#0d0907']);
    for (const gradient of defs.children) {
      assert.ok(gradient.attrs.id && !ids.has(gradient.attrs.id));
      ids.add(gradient.attrs.id);
    }
    for (const layer of layers) {
      const gradient = layer === layers.at(-2) ? plate : metal;
      assert.equal(layer.attrs.fill, `url(#${gradient.attrs.id})`);
    }
  }
});

test('invalid or out-of-range levels cannot create extra marks or invalid paths', () => {
  const marks = rank => rankEmblem(doc, rank).children.at(-1).children.map(mark => mark.attrs.d);
  for (const rank of [undefined, NaN, -1, 0, '<script>']) assert.deepEqual(marks(rank), marks(1));
  for (const rank of [56, 1e6, Infinity]) assert.deepEqual(marks(rank), marks(55));
  assert.deepEqual(marks(24.75), marks(24));
});
