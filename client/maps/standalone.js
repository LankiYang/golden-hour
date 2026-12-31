import { loadMapRegistry, readMapManifest, readJSON, validSceneDescriptor } from './map-registry.js';
import { mapProfile } from './map-profiles.js';
import { defaultTrainingMode as trainingMode, trainingAdapter, trainingByMap } from '../training-modes.js';

// A viewer can show more scenes than the standalone TDM adapter can run.
// Capabilities come from the release catalog, never from a UI profile.
export { trainingMode };

// Keep the menu and both independent entry points on the same capability
// check. A classic-only manifest may have no GLB at all.
const adapters = new Map([
  ['gltf', { load: () => import('./map-scene.js').then(m => m.mountMapScene) }],
  ['hotel', {
    supports: map => (map.id ?? map.mapId) === 'hotel' && map.version === '3',
    load: () => import('./hotel-standalone.js').then(m => m.mountStandaloneHotel),
    previewGlass: true,
  }],
]);

export function standaloneSceneSupported(map) {
  const adapter = adapters.get(map?.clientScene);
  return !!adapter && !!map.sceneAsset && validSceneDescriptor(map) && (adapter.supports?.(map) ?? true);
}

export async function mountStandaloneScene(options, { viewer = false } = {}) {
  const { mapData, signal } = options;
  if (!standaloneSceneSupported(mapData)) throw Error('暂不支持此地图版本。');
  const adapter = adapters.get(mapData.clientScene);
  const mount = await adapter.load();
  signal?.throwIfAborted();
  // Training already receives live panes from the simulation. Only a bare
  // viewer of a scene with separate panes needs a second source of glass.
  if (!viewer || !adapter.previewGlass) return mount(options);
  const url = new URL('../../' + mapData.sceneAsset, import.meta.url);
  const [{ glass }, { createStandaloneGlass }] = await Promise.all([
    readJSON(new URL('world.json', url), signal, fetch), import('../standalone-glass.js'),
  ]);
  signal?.throwIfAborted();
  const world = await mount(options);
  try {
    signal?.throwIfAborted();
    const panes = createStandaloneGlass({ THREE: options.THREE, scene: options.gfx.scene, defs: glass });
    return { ...world, dispose() { try { panes.dispose(); } finally { world.dispose(); } } };
  } catch (error) { world.dispose(); throw error; }
}

export async function standaloneMaps(signal, { trainingOnly = false, fetcher = fetch } = {}) {
  const registry = await loadMapRegistry(signal, fetcher);
  const refs = new Map(registry.maps.map(map => [map.id, map]));
  const profiles = trainingByMap(registry.training, refs, registry.teamVariants);
  const maps = await Promise.all(registry.maps.map(async ref => {
    const profile = profiles.get(ref.id);
    const canTrain = !!profile && !!trainingAdapter(trainingMode, profile);
    if (trainingOnly && !canTrain) return null;
    const map = await readMapManifest(registry, ref, signal, fetcher);
    return standaloneSceneSupported(map) ? { ...map, canTrain } : null;
  }));
  return maps.filter(Boolean);
}

export function defaultScene(maps) {
  return maps.find(m => mapProfile(m.id, m.version).featuredScene) ?? maps[0];
}
