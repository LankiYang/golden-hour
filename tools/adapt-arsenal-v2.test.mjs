import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptArsenalV2, marker, weaponSlotTable } from './adapt-arsenal-v2.mjs';

test('Arsenal v2 adaptation is applied, idempotent, and preserves legacy Obsidian progression', () => {
  const source = fs.readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
  assert.ok(source.includes(marker));
  assert.equal(adaptArsenalV2(source), source);
  for (const id of ['acr', 'vector', 'scar', 'mk14']) {
    assert.ok(source.includes(`Ya.${id}={id:"${id}"`), `missing Ya.${id}`);
    assert.ok(source.includes(`hR.${id}=`), `missing hR.${id}`);
    assert.ok(source.includes(`gu.${id}=`), `missing gu.${id}`);
    for (const choices of Object.values(weaponSlotTable[id])) {
      for (const attId of choices) {
        if (attId !== 'irons' && attId !== 'none') {
          assert.ok(source.includes(`${attId}:`), `missing attachment option ${attId}`);
        }
      }
    }
  }
  // Legacy Obsidian protection must remain intact for original 4 + M200 veterans
  assert.ok(source.includes('let ghGoldRoster=o==="m200"?["ar","smg","shotgun","pistol","m200"]:["ar","smg","shotgun","pistol"].includes(o)?["ar","smg","shotgun","pistol"]:Ol'));
});
