import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { CAMO_CATALOG } from './camo-catalog.js';
import { createShellArt } from './shell-art.js';
import { WEAPON_IDS } from './weapon-catalog.js';

// Exercise the real optional atlas without a browser, network or renderer.
const pack = JSON.parse(await readFile(new URL('../assets/armoury.json', import.meta.url), 'utf8'));
const doc = {
  documentElement: { dataset: { bundle: pack.source } },
  createElement(tag) {
    assert.equal(tag, 'img');
    return { async decode() { this.decoded = true; } };
  },
};
const response = value => ({ ok: true, async json() { return value; } });

test('the independent lobby shares one local atlas with the gunsmith, HUD and reports', async () => {
  const requests = [], swatches = new Map();
  const art = createShellArt({ swatches }, {
    doc, async fetcher(url) { requests.push(url.href); return response(pack); },
  });
  const { flat, sil, line, card } = art;
  assert.equal(art.swatches, swatches);
  assert.equal(sil('ar'), '');
  assert.equal(await art.ready, true);
  assert.deepEqual(requests, [new URL('../assets/armoury.json', import.meta.url).href]);
  for (const id of ['frag', ...WEAPON_IDS]) {
    assert.equal(flat.get(id).id, id);
    assert.match(line(id), /^data:image\/(png|webp);/);
    assert.match(sil(id), /^data:image\/(png|webp);/);
    assert.equal(card(id), pack.shaded[id]);
  }
  for (const { id } of CAMO_CATALOG) assert.ok(swatches.get(id).decoded);
  for (const get of [sil, line, card]) assert.equal(get('__proto__'), '');
});

test('data saving, missing or stale atlases and failed images leave safe local fallbacks', async () => {
  let calls = 0;
  for (const defaultView of [{ location: { search: '?lowdata=1' } }, { navigator: { connection: { saveData: true } } }]) {
    const art = createShellArt({}, { doc: { ...doc, defaultView }, fetcher() { calls++; } });
    assert.equal(await art.ready, false);
  }
  assert.equal(calls, 0);
  for (const fetcher of [
    () => { throw Error('offline'); }, () => ({ ok: false }),
    () => response({ ...pack, source: 'wrong' }), () => response({ ...pack, flat: [] }),
  ]) {
    const art = createShellArt({}, { doc, fetcher });
    assert.equal(await art.ready, false);
    assert.equal(art.flat.size, 0);
    assert.equal(art.swatches.size, 0);
    assert.equal(art.card('ar'), '');
  }
  const bad = 'https://invalid.example/icon.png';
  const art = createShellArt({}, {
    doc: { ...doc, createElement: () => ({ decode() { throw Error('no image'); } }) },
    fetcher: () => response({ ...pack, shaded: { ...pack.shaded, mk14: bad },
      flat: [...pack.flat, ['mk14', { line: bad, sil: bad }]] }),
  });
  assert.equal(await art.ready, true);
  assert.ok(art.line('ar'));
  assert.equal(art.line('mk14'), '');
  assert.equal(art.card('mk14'), '');
  assert.equal(art.swatches.size, 0);
});
