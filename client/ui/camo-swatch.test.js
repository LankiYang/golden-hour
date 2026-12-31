import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { CAMO_CATALOG } from '../camo-catalog.js';
import { camoSwatch } from './camo-swatch.js';

const doc = { createElement(tag) {
  assert.equal(tag, 'canvas');
  return createCanvas(1, 1);
} };
const pixels = canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;

test('each report swatch matches the original high-quality armoury downsample', async () => {
  const pack = JSON.parse(await readFile(new URL('../../assets/armoury.json', import.meta.url), 'utf8'));
  const swatches = new Map();
  for (const [id, url] of pack.swatches) {
    const image = await loadImage(Buffer.from(url.split(',')[1], 'base64'));
    image.close = () => assert.fail('the report closed a borrowed image');
    swatches.set(id, image);
  }
  for (const { id } of CAMO_CATALOG) {
    const expected = createCanvas(64, 64);
    const ctx = expected.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(swatches.get(id), 0, 0, 64, 64);
    const actual = camoSwatch(doc, id, 64, swatches);
    assert.equal(actual.getContext('2d').imageSmoothingQuality, 'high');
    assert.deepEqual(pixels(actual), pixels(expected), id);
  }
  assert.deepEqual(pixels(camoSwatch(doc, '__proto__', 64, swatches)),
    pixels(camoSwatch(doc, 'factory', 64, swatches)));
});

test('low-data startup draws all finishes offline and gives each row its own canvas', () => {
  const patterns = new Set();
  for (const { id } of CAMO_CATALOG) {
    const first = camoSwatch(doc, id);
    assert.equal(first.width, 64);
    assert.equal(first.height, 64);
    const data = pixels(first);
    assert.equal(data[3], 0, 'transparent corner');
    assert.equal(data[(32 * 64 + 32) * 4 + 3], 255, 'painted centre');
    patterns.add(Buffer.from(data).toString('base64'));
    const second = camoSwatch(doc, id, 64, new Map([[id, { width: 0, height: 0 }]]));
    assert.notEqual(first, second);
    assert.deepEqual(pixels(second), data, id);
  }
  assert.equal(patterns.size, CAMO_CATALOG.length);
});

test('canvas dimensions stay bounded even if the 2D context is unavailable', () => {
  const unavailable = { createElement: () => ({ getContext(kind) {
    assert.equal(kind, '2d');
    return null;
  } }) };
  for (const [size, expected] of [[96, 96], [0, 64], [Infinity, 64], [4096, 128]]) {
    const row = camoSwatch(unavailable, 'gold', size);
    assert.equal(row.width, expected);
    assert.equal(row.height, expected);
  }
});
