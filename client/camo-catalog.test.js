import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAMO_CATALOG, isWeaponCamo, legacyCamoUnlocked } from './camo-catalog.js';
import { CAMO_CHALLENGE_WEAPONS } from './weapon-catalog.js';

const original = ['ar', 'smg', 'shotgun', 'pistol'];
const legacy = [...original, 'm200'];
const gold = { kills: 150, headshots: 30 };

test('the camo list keeps menu order and immutable records and requirements', () => {
  assert.deepEqual(CAMO_CATALOG.map(entry => entry.id), [
    'factory', 'dune', 'timberline', 'fracture', 'tigerstripe',
    'topo', 'carbon', 'damascus', 'gold', 'obsidian',
  ]);
  assert.ok(Object.isFrozen(CAMO_CATALOG));
  for (const entry of CAMO_CATALOG) {
    assert.equal(isWeaponCamo(entry.id), true);
    assert.ok(Object.isFrozen(entry));
    if (entry.need) assert.ok(Object.isFrozen(entry.need));
  }
  for (const id of [undefined, null, '', 'GOLD', 'constructor', '__proto__', ['gold']]) {
    assert.equal(isWeaponCamo(id), false);
    assert.equal(legacyCamoUnlocked({ weapons: { ar: gold } }, 'ar', id), false);
  }
});

test('legacy thresholds use only the selected weapon and require both counters for Gold', () => {
  for (const weapon of legacy) {
    const unlocked = (id, stats) => legacyCamoUnlocked({
      kills: 999, weapons: { ar: gold, smg: gold, [weapon]: stats },
    }, weapon, id);
    assert.equal(legacyCamoUnlocked(null, weapon, 'factory'), true);
    assert.equal(unlocked('dune', undefined), false);
    for (const [id, kills] of Object.entries({ dune: 5, timberline: 15, fracture: 30, carbon: 60, damascus: 100 })) {
      assert.equal(unlocked(id, { kills: kills - 1 }), false);
      assert.equal(unlocked(id, { kills }), true);
    }
    for (const [id, headshots] of Object.entries({ tigerstripe: 5, topo: 15 })) {
      assert.equal(unlocked(id, { kills: 150, headshots: headshots - 1 }), false);
      assert.equal(unlocked(id, { kills: 150, headshots }), true);
    }
    assert.equal(unlocked('gold', { ...gold, kills: 149 }), false);
    assert.equal(unlocked('gold', { ...gold, headshots: 29 }), false);
    assert.equal(unlocked('gold', gold), true);
  }
});

test('only M200 requires a fifth Gold for Obsidian and no other weapon can substitute', () => {
  const weapons = Object.fromEntries(legacy.map(id => [id, gold]));
  for (const weapon of legacy) {
    assert.equal(legacyCamoUnlocked({ weapons }, weapon, 'obsidian'), true);
    for (const missing of legacy) {
      const profile = { weapons: { ...weapons, [missing]: undefined, rpk: gold } };
      assert.equal(legacyCamoUnlocked(profile, weapon, 'obsidian'),
        missing === 'm200' && weapon !== 'm200', weapon + ' without ' + missing);
    }
  }
});

test('unknown and challenge weapons cannot earn paint through legacy thresholds', () => {
  for (const weapon of ['unknown', 'constructor', ['ar'], ...CAMO_CHALLENGE_WEAPONS]) {
    const profile = { weapons: { [weapon]: gold } };
    for (const { id } of CAMO_CATALOG) assert.equal(legacyCamoUnlocked(profile, weapon, id), false);
  }
});
