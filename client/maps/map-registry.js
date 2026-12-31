import { mapProfile } from './map-profiles.js';

// Read the same versioned manifest in a room, offline training or a bare viewer.
const base = new URL('../../assets/maps/', import.meta.url);
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function validSceneDescriptor(map) {
  if (map.clientScene !== 'gltf' && !map.sceneAsset) return true;
  const env = map.environment;
  return map.sceneAsset === `assets/maps/${map.mapId || map.id}/${map.version}/scene.glb` &&
    /^[0-9a-f]{64}$/.test(map.sceneSHA256 || '') && Number.isInteger(map.sceneBytes) && map.sceneBytes >= 20 && map.sceneBytes <= 64 * 1024 * 1024 &&
    !!env && /^[0-9a-f]{6}$/i.test(env.background || '') && /^[0-9a-f]{6}$/i.test(env.fogColor || '') &&
    Number.isFinite(env.fogDensity) && env.fogDensity >= 0 && env.fogDensity <= 1;
}

export async function readJSON(url, signal, fetcher) {
  const response = await fetcher(url, { credentials: 'omit', signal });
  if (!response.ok) throw Error('无法读取地图资源。');
  return response.json();
}

export async function loadMapRegistry(signal, fetcher = fetch) {
  const registry = await readJSON(new URL('catalog.json', base), signal, fetcher);
  if (registry.schema !== 1 || !Array.isArray(registry.maps) || !registry.maps.length ||
      new Set(registry.maps.map(map => map?.id)).size !== registry.maps.length ||
      !registry.maps.every(map => typeof map?.id === 'string' && ID.test(map.id) &&
        typeof map.version === 'string' && VERSION.test(map.version)))
    throw Error('地图目录无效。');
  return registry;
}

export async function readMapManifest(registry, { id, version }, signal, fetcher = fetch) {
  // Source checkouts may serve the unexpanded authoring catalog.
  const manifest = registry.manifests?.[id] ??
    await readJSON(new URL(id + '/' + version + '/manifest.json', base), signal, fetcher);
  if (manifest?.schema !== 1 || manifest.id !== id || manifest.version !== version || !manifest.name ||
      manifest.worldAsset !== 'world.json' || manifest.gameplayAsset !== 'gameplay.json' ||
      !validSceneDescriptor(manifest))
    throw Error('地图配置无效。');
  return manifest;
}

// Consistent entry shot for free camera and pre-match. The training worker
// already carries spawn data, while the viewer can skip the collision file.
export function mapCamera(map, spawns) {
  const camera = mapProfile(map.id, map.version).entryCamera;
  if (camera) return camera.slice();
  if (!spawns?.length) return null;
  const { pos, yaw = 0 } = spawns[0];
  // gameplay.json stores arrays. PublicMap sends a Go Vec in the worker.
  const [x, y, z] = Array.isArray(pos) ? pos : [pos?.X, pos?.Y, pos?.Z];
  if (![x, y, z, yaw].every(Number.isFinite)) throw Error('无效的出生点。');
  return [x, y + 1.65, z, yaw, 0, 70];
}
