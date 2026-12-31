import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { WEAPON_IDS } from '../client/weapon-catalog.js';
import { engineArmoury } from './package-toy.mjs';
import { factoryIconKey, mergeStudioIcons, syncFactoryIcons, verifyWeaponIcons } from './armoury-icons.mjs';

const source = await readFile(new URL('../assets/armoury.json', import.meta.url));
const full = JSON.parse(source);

test('both menus use a distinct transparent silhouette, drawing and card per factory model', async () => {
  verifyWeaponIcons(full);
  assert.deepEqual(syncFactoryIcons(full), full);
  const compact = JSON.parse(engineArmoury(source, full.source));
  verifyWeaponIcons(compact, { aliases: false });
  const flat = new Map(compact.flat);
  const pixels = { sil: new Set(), line: new Set(), shaded: new Set() };
  for (const id of ['frag', ...WEAPON_IDS]) {
    const { sil, line, aspect, len } = flat.get(id);
    assert.ok(len > 0 && Number.isFinite(len));
    for (const [kind, uri] of Object.entries({ sil, line, shaded: compact.shaded[id] })) {
      const image = sharp(Buffer.from(uri.split(',')[1], 'base64'));
      const { width, height, hasAlpha } = await image.metadata();
      assert.ok(hasAlpha, id + ' ' + kind + ' has no alpha');
      if (kind !== 'shaded') assert.ok(Math.abs(height - width / aspect) <= 2, id + ' aspect');
      // Compare what the player sees, even if compression or metadata differs.
      const rgba = await image.resize(160, 80, { fit: 'contain', background: '#0000' }).raw().toBuffer();
      let visible = 0;
      for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 128) visible++;
      assert.ok(visible > 100 && visible < 160 * 80, id + ' ' + kind + ' is blank');
      pixels[kind].add(createHash('sha256').update(rgba).digest('hex'));
    }
  }
  for (const [kind, set] of Object.entries(pixels)) assert.equal(set.size, 1 + WEAPON_IDS.length, kind);
});

test('a legacy studio bake preserves imported factory drawings and refreshes their aliases', () => {
  const legacy = structuredClone(full);
  legacy.source = 'current';
  const key = factoryIconKey('vector');
  const flat = new Map(legacy.flat);
  flat.set('vector', { ...flat.get('ar'), id: 'vector' });
  flat.delete(key);
  legacy.flat = [...flat];
  legacy.shaded.vector = legacy.shaded.ar;
  legacy.cards = [];
  const repaired = mergeStudioIcons(legacy, full);
  verifyWeaponIcons(repaired);
  assert.equal(repaired.source, legacy.source);
  assert.equal(repaired.shaded.vector, full.shaded.vector);
  assert.deepEqual(new Map(repaired.flat).get(key), new Map(full.flat).get('vector'));
  assert.deepEqual(repaired.swatches, legacy.swatches);
  assert.equal(factoryIconKey('pistol'), 'pistol|irons.none.none.std.-|factory');
});

test('rejects even a single cloned drawing, an obsolete build alias or a missing weapon', () => {
  for (const kind of ['line', 'sil', 'shaded']) {
    const clone = structuredClone(full);
    const flat = new Map(clone.flat);
    if (kind === 'shaded') clone.shaded.scar = clone.shaded.ar;
    else flat.get('scar')[kind] = flat.get('ar')[kind];
    assert.throws(() => verifyWeaponIcons(syncFactoryIcons(clone)), /Duplicate .*ar and scar/);
  }
  const missing = structuredClone(full);
  missing.cards = missing.cards.filter(([id]) => id !== factoryIconKey('m200'));
  assert.throws(() => verifyWeaponIcons(missing), /factory preview for m200/);
  missing.flat = missing.flat.filter(([id]) => id !== 'm200');
  delete missing.shaded.m200;
  const migrated = syncFactoryIcons(missing);
  assert.ok(!new Map(migrated.flat).has('m200'));
  assert.throws(() => verifyWeaponIcons(migrated), /Missing artwork for m200/);
});
