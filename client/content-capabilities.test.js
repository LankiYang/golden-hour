import test from 'node:test';
import assert from 'node:assert/strict';

// Keep this file isolated from the native test fixtures. Loading a native
// adapter in a top-level import would hide a missing capability here.
test('training and rooms resolve built-in metadata before the native scene or HUD is imported', async () => {
  await import('./maps/training-catalog.js');
  await import('./online-lobby.js');
  await import('./room-session.js');
  const {
    filterClientCatalog, mapSceneAdapter, modeAdapter, supportsClassicTraining,
  } = await import('./content-capabilities.js');
  const catalog = {
    defaultMap: 'hotel', defaultMode: 'tdm',
    maps: [
      { id: 'hotel', clientScene: 'hotel', modes: ['tdm', 'hardpoint'] },
      { id: 'arena', clientScene: 'gltf', modes: ['tdm', 'defusal', 'cordon', 'future'] },
      { id: 'unknown', clientScene: 'future', modes: ['tdm'] },
    ],
    modes: [
      { id: 'tdm', clientAdapter: 'teams' }, { id: 'hardpoint', clientAdapter: 'hardpoint' },
      { id: 'defusal', clientAdapter: 'defusal' }, { id: 'cordon', clientAdapter: 'zombies' },
      { id: 'future', clientAdapter: 'future' },
    ],
  };
  const filtered = filterClientCatalog(catalog);
  assert.deepEqual(filtered.maps.map(map => map.id), ['hotel', 'arena']);
  assert.deepEqual(filtered.maps[1].modes, ['tdm', 'defusal', 'cordon']);
  assert.deepEqual(filtered.modes.filter(mode => mode.switchMap).map(mode => mode.id), ['cordon']);
  for (const id of ['hotel', 'gltf']) {
    assert.equal(supportsClassicTraining(id), true);
    assert.equal(mapSceneAdapter(id).prepare, undefined);
  }
  assert.equal(supportsClassicTraining('future'), false);
  assert.equal(modeAdapter('future'), null);
  const metadata = filtered.modes.map(mode => modeAdapter(mode.clientAdapter));
  assert.ok(metadata.every(adapter => !adapter.prepare));
  assert.equal(metadata[0].lobby({ capacity: 10 })[0].capacity, 5);
  assert.equal(metadata[2].roundHud.matchFinished({ modeState: { matchFinished: false } }), false);
  assert.equal(metadata[3].cooperative, true);

  // The compatibility bootstrap imports the hotel before loading the room
  // launcher. Neither step may discard catalog entries or duplicate mounts.
  const { nativeScene } = await import('./maps/scene-registry.js');
  assert.equal(mapSceneAdapter('hotel'), nativeScene);
  assert.equal(typeof nativeScene.prepare, 'function');
  assert.equal(mapSceneAdapter('gltf').prepare, undefined);
  await import('./legacy-play.js');
  assert.equal(mapSceneAdapter('hotel'), nativeScene);
  assert.equal(typeof mapSceneAdapter('gltf').prepareTrainingWorld, 'function');
  assert.deepEqual(filterClientCatalog(catalog), filtered);
  for (const [i, mode] of filtered.modes.entries()) {
    const { prepare, ...info } = modeAdapter(mode.clientAdapter);
    assert.equal(typeof prepare, 'function');
    assert.deepEqual(info, metadata[i]);
  }
  const { registerMapScene } = await import('./content-adapters.js');
  registerMapScene('custom', { prepare() {} });
  registerMapScene('classic', { prepare() {}, prepareTrainingWorld() {} });
  assert.equal(supportsClassicTraining('custom'), false);
  assert.equal(supportsClassicTraining('classic'), true);
});
