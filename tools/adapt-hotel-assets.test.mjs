import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptHotelAssets, marker } from './adapt-hotel-assets.mjs';

test('baked hotel renderer adaptation is guarded and idempotent', () => {
  const source = fs.readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
  assert.ok(source.includes(marker), 'dist/game.js includes baked hotel boot hook');
  assert.ok(source.includes('globalThis.GHBoot?.loadBakedHotel'), 'dist/game.js calls GHBoot.loadBakedHotel');
  assert.equal(adaptHotelAssets(source), source, 'adaptHotelAssets is idempotent');
});
