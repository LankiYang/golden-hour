import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mapPublicFiles } from './map-bundles.mjs';

test('map packaging rejects mixed scene hashes and malformed gameplay before publishing', async t => {
  const root = path.resolve(import.meta.dirname, '..'), temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gh-map-bundle-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const files = await mapPublicFiles(root);
  for (const name of files) {
    await fs.mkdir(path.dirname(path.join(temp, name)), { recursive: true });
    if (name.endsWith('.glb')) await fs.link(path.join(root, name), path.join(temp, name));
    else await fs.copyFile(path.join(root, name), path.join(temp, name));
  }
  const registry = JSON.parse(await fs.readFile(path.join(temp, 'assets/maps/catalog.json'), 'utf8'));
  const prefix = `assets/maps/sublevel-07/${registry.maps.find(ref => ref.id === 'sublevel-07').version}`;
  const manifestFile = path.join(temp, prefix, 'manifest.json');
  const original = await fs.readFile(manifestFile, 'utf8'), manifest = JSON.parse(original);
  manifest.sceneSHA256 = '0'.repeat(64);
  await fs.writeFile(manifestFile, JSON.stringify(manifest));
  await assert.rejects(mapPublicFiles(temp), /does not match manifest/);
  await fs.writeFile(manifestFile, original);
  await fs.writeFile(path.join(temp, prefix, 'gameplay.json'), JSON.stringify({ spawns: [{ pos: [0, 0, 0], team: 0 }], anchors: { 'site-a': [[0, 1]] } }));
  await assert.rejects(mapPublicFiles(temp), /gameplay anchors/);
});
