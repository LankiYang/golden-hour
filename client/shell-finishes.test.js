import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CAMO_CATALOG } from './camo-catalog.js';
import { createShellFinishes } from './shell-finishes.js';
import { createWeaponCamos } from './weapon-camo.js';
import { loadStandaloneThree } from './three-runtime.js';

const field = ['dune', 'timberline', 'fracture', 'tigerstripe'];
const bytes = await readFile(new URL('../assets/startup-pack.bin', import.meta.url));

function bitmaps(t, decode) {
  const images = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'createImageBitmap', previous);
    else delete globalThis.createImageBitmap;
  });
  globalThis.createImageBitmap = async blob => {
    const image = { width: 512, height: 512, size: blob.size, closed: 0, close() { this.closed++; } };
    await decode?.(image);
    images.push(image);
    return image;
  };
  return images;
}

test('factory, prestige and invalid paints never fetch the field pack', async t => {
  bitmaps(t);
  let reads = 0;
  const store = createShellFinishes({ fetcher: () => { reads++; } });
  t.after(store.dispose);
  for (const id of ['factory', 'not-a-finish', '__proto__']) {
    assert.equal(store.prepare(id), undefined);
    assert.equal(store.get(id), undefined);
  }
  for (const { id } of CAMO_CATALOG.filter(p => p.id !== 'factory' && !field.includes(p.id))) {
    assert.equal(store.prepare(id), undefined);
    const paint = store.get(id);
    assert.equal(store.get(id), paint);
    for (const map of [paint.image, paint.orm]) {
      assert.equal(map.data.length, map.width * map.height * 4);
      assert.ok(map.data.some(channel => channel > 0 && channel < 255));
    }
    assert.equal(!!paint.emissive, id === 'obsidian');
    if (paint.emissive) assert.ok(paint.emissive.data.includes(130));
  }
  assert.equal(reads, 0);
});

test('the first gun and the first preview share actual field maps without decoding unused normals', async t => {
  const images = bitmaps(t);
  let reads = 0;
  const store = createShellFinishes({ fetcher: async url => {
    reads++;
    assert.ok(url.pathname.endsWith('/assets/startup-pack.bin'));
    return new Response(bytes);
  }, waitMs: 5000 });
  const T = await loadStandaloneThree();
  const scene = createWeaponCamos(T, store);
  const preview = createWeaponCamos(T, store);
  const initial = scene.prepare('timberline');
  assert.ok(initial instanceof Promise);
  assert.equal(initial, preview.prepare('tigerstripe'));
  await initial;
  assert.equal(reads, 1);
  assert.equal(images.length, 8);
  for (const id of field) {
    const first = scene(id), second = preview(id);
    const data = store.get(id);
    assert.ok(images.includes(data.image));
    assert.ok(images.includes(data.orm));
    assert.equal(first.textures[0].image, data.image);
    assert.equal(second.textures[0].image, data.image);
    assert.notEqual(second.textures[0], first.textures[0]);
    assert.equal(scene.prepare(id), undefined);
    first.dispose();
    second.dispose();
  }
  assert.ok(images.every(image => !image.closed));
  store.dispose();
  store.dispose();
  assert.ok(images.every(image => image.closed === 1));
  assert.equal(store.get('timberline'), undefined);
});

test('a slow field pack cannot hold up the gun and a late decode closes every bitmap on exit', async t => {
  const decode = Promise.withResolvers(), started = Promise.withResolvers();
  const images = bitmaps(t, () => { started.resolve(); return decode.promise; });
  const store = createShellFinishes({ fetcher: async () => new Response(bytes), waitMs: 10 });
  const pending = store.prepare('dune');
  await started.promise;
  await pending;
  assert.equal(store.get('dune').image.width, 256);
  assert.equal(store.prepare('tigerstripe'), pending);
  store.dispose();
  decode.resolve();
  await t.waitFor(() => assert.equal(images.filter(image => image.closed === 1).length, 8));
});

test('a corrupt image releases the other decoded maps and leaves working fallback patterns', async t => {
  let failed;
  const images = bitmaps(t, image => {
    failed ??= image.size;
    if (image.size === failed) throw Error('damaged image');
  });
  const store = createShellFinishes({ fetcher: async () => new Response(bytes), waitMs: 5000 });
  t.after(store.dispose);
  await store.prepare('tigerstripe');
  assert.ok(images.length > 0 && images.every(image => image.closed === 1));
  for (const id of field) assert.equal(store.get(id).image.width, 256);
});
