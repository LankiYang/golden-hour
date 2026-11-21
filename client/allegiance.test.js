import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTeamPerspective, syncTeamRadar, resetTeamRadar } from './allegiance.js';

test('the viewer scope changes with the local team and clears when leaving', () => {
  const root = { dataset: {} };
  setTeamPerspective(root, 1);
  assert.equal(root.dataset.teamView, '1');
  setTeamPerspective(root, 0);
  assert.equal(root.dataset.teamView, '0');
  setTeamPerspective(root, undefined);
  assert.equal('teamView' in root.dataset, false);
  setTeamPerspective(null, 0);
});

test('radar drops changed teams, preserves unchanged players, and resets between sessions', () => {
  let removed = 0, cancelled = 0;
  const marker = () => ({ el: { remove() { removed++; } },
    anim: { cancel() { cancelled++; } }, ring: { cancel() { cancelled++; } } });
  const map = { blips: [] }, actors = [{ id: 1, team: 0 }, { id: 2, team: 1 }];
  syncTeamRadar(map, actors);
  map.blips[1] = marker();
  syncTeamRadar(map, actors);
  assert.equal(removed, 0);
  actors[1].team = 0;
  syncTeamRadar(map, actors);
  assert.equal(removed, 1);
  assert.equal(cancelled, 2);
  map.blips[1] = marker();
  resetTeamRadar(map);
  assert.equal(map.blips.length, 0);
  assert.equal(removed, 2);
  map.blips[1] = marker();
  syncTeamRadar(map, actors);
  assert.equal(removed, 3, 'a subsequent session discards native markers too');
});
