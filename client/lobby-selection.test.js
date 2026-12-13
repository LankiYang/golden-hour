import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterClientCatalog, registerModeAdapter } from './content-adapters.js';
import { lobbySelection } from './lobby-selection.js';
import { mapProfile, previewFile } from './maps/map-profiles.js';

const arena = (id, ...modes) => ({ id, modes, clientScene: 'gltf' });
const mode = (id, clientAdapter) => ({ id, clientAdapter });
const live = filterClientCatalog({
  defaultMap: 'hotel', defaultMode: 'tdm',
  maps: [
    arena('cordon-field', 'cordon', 'cordon-relay'),
    arena('hotel', 'hardpoint', 'tdm'), arena('nuketown', 'hardpoint', 'tdm'),
    arena('shipment', 'tdm'), arena('sublevel-07', 'tdm'), arena('terminal', 'hardpoint', 'tdm'),
  ],
  modes: [mode('tdm', 'teams'), mode('hardpoint', 'hardpoint'),
    mode('cordon', 'zombies'), mode('cordon-relay', 'zombies')],
});

test('both co-op tabs route to the released stadium from any team map', () => {
  for (const map of live.maps) {
    for (const id of ['cordon', 'cordon-relay']) {
      const chosen = lobbySelection(live, map.id, id, true);
      assert.equal(chosen.mapId, 'cordon-field');
      assert.equal(chosen.modeId, id);
      assert.deepEqual([...chosen.enabled], ['cordon', 'cordon-relay']);
    }
  }
});

test('selecting a map preserves compatible modes and disables unsupported team modes', () => {
  assert.equal(lobbySelection(live, 'hotel', 'hardpoint').modeId, 'hardpoint');
  assert.equal(lobbySelection(live, 'hotel', 'cordon').modeId, 'tdm');
  const choice = lobbySelection(live, 'shipment', 'hardpoint', true);
  assert.equal(choice.mapId, 'shipment');
  assert.equal(choice.modeId, 'tdm');
  assert.equal(choice.enabled.has('hardpoint'), false);
  assert.equal(lobbySelection(live, 'cordon-field', 'tdm').modeId, 'cordon');
});

test('new adapter routes by the exact requested mode, respecting current map and catalog order', () => {
  registerModeAdapter('test-expedition', { switchMap: true, async prepare() {} });
  const catalog = filterClientCatalog({
    defaultMap: 'home', defaultMode: 'patrol',
    modes: [mode('patrol', 'teams'), mode('trek', 'test-expedition'), mode('extract', 'test-expedition')],
    maps: [arena('home', 'patrol'), arena('canyon', 'trek'), arena('bay', 'extract'), arena('pier', 'extract')],
  });
  assert.equal(lobbySelection(catalog, 'home', 'extract', true).mapId, 'bay');
  assert.equal(lobbySelection(catalog, 'pier', 'extract', true).mapId, 'pier');
  assert.equal(lobbySelection(catalog, 'retired', 'missing').modeId, 'patrol');
});

test('an absent or unsupported adapter cannot leave a clickable mode behind', () => {
  const catalog = filterClientCatalog({
    defaultMap: 'a', defaultMode: 'dm',
    maps: [arena('a', 'dm'), { ...arena('old', 'raid'), clientScene: 'not-installed' }],
    modes: [mode('dm', 'teams'), mode('raid', 'zombies')],
  });
  assert.deepEqual([...lobbySelection(catalog, 'a', 'raid', true).enabled], ['dm']);
});

test('scene options stay scoped to the authored maps and revisions', () => {
  assert.equal(mapProfile('cordon-halsey').rain, true);
  assert.ok(!mapProfile('cordon-field').rain);
  assert.ok(mapProfile('cordon-field').wetGround);
  assert.equal(mapProfile('dust2', '17').tileYaw, Math.PI / 2);
  assert.equal(mapProfile('dust2', '18').floorRevision, undefined);
  assert.equal(mapProfile('dust2', '18').tileYaw, undefined);
  assert.ok(!mapProfile('cordon-unknown').wetGround);
  assert.equal(previewFile('../private'), null);
});
