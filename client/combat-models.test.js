import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installCombatModels } from './combat-models.js';

test('combat art keeps native operators and only loads the optional carbine', async () => {
  const requested = [];
  const part = { clone: () => ({ clone: part.clone }) };
  const GH = { debug: { vm: { ctx: { buildGun: () => ({ id: 'smg' }) }, guns: {} } } };
  installCombatModels(GH, {
    load: async name => {
      requested.push(name);
      return { scene: { getObjectByName: () => part } };
    },
  });
  assert.deepEqual(await GH.combatModels, { operator: true, carbine: true });
  assert.deepEqual(requested, ['hotel-carbine.glb']);
});
