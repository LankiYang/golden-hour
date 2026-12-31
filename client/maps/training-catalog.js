import { nativeScene, mapSceneAdapter } from '../content-adapters.js';
import { validateMapData } from '../catalog.js';
import { loadMapRegistry, readMapManifest, readJSON } from './map-registry.js';
import { trainingByMap } from '../training-modes.js';
export { teamTraining, trainingByMap } from '../training-modes.js';

const base = new URL('../../assets/maps/', import.meta.url);

export async function loadTrainingCatalog(fetcher = fetch) {
  const signal = AbortSignal.timeout(8000);
  const registry = await loadMapRegistry(signal, fetcher);
  const refs = new Map(registry.maps.map(map => [map.id, map]));
  const profiles = trainingByMap(registry.training, refs, registry.teamVariants);
  const maps = await Promise.all(registry.maps.filter(ref => profiles.has(ref.id)).map(async ({ id, version }) => {
    const training = profiles.get(id);
    const manifest = await readMapManifest(registry, { id, version }, signal, fetcher);
    return { ...manifest, training };
  }));
  const available = maps.filter(map => {
    const adapter = mapSceneAdapter(map.clientScene);
    if (!map.training || !adapter) return false;
    if (map.training.classic && adapter !== nativeScene && typeof adapter.prepareTrainingWorld !== 'function')
      throw Error('地图不支持经典训练 ' + map.id);
    return true;
  });
  if (!refs.has(registry.defaultMap) || !available.length) throw Error('缺少默认训练地图。');
  const first = available.find(map => map.id === registry.defaultMap) ?? available[0];
  return { defaultMap: first.id, maps: available };
}

export async function loadTrainingMap(map, signal, fetcher = fetch) {
  const folder = new URL(map.id + '/' + map.version + '/', base);
  const [world, gameplay] = await Promise.all([
    readJSON(new URL('world.json', folder), signal, fetcher),
    readJSON(new URL('gameplay.json', folder), signal, fetcher),
  ]);
  // Offline JSON can omit the false flags emitted by the Go map API.
  if (Array.isArray(world.colliders)) {
    for (const box of world.colliders) {
      if (!box || typeof box !== 'object') continue;
      if (!('noMove' in box)) box.noMove = false;
      if (!('noRay' in box)) box.noRay = false;
    }
  }
  const data = validateMapData({ ...world, ...map, mapId: map.id }, map.id, map.version);
  const { minX, maxX, minZ, maxZ } = data.bounds;
  const spawns = gameplay.spawns;
  if (!spawns?.length || ![0, 1].every(team => spawns.some(spawn => spawn?.team === team)) ||
      !spawns.every(spawn => {
        if (!Array.isArray(spawn?.pos) || spawn.pos.length !== 3 || !spawn.pos.every(Number.isFinite)) return false;
        const [x, , z] = spawn.pos;
        return x >= minX && x <= maxX && z >= minZ && z <= maxZ &&
          [0, 1].includes(spawn.team) && (spawn.yaw === undefined || Number.isFinite(spawn.yaw));
      }) || !data.nodes.length)
    throw Error('单人训练地图缺少出生点或导航路线。');
  return { ...data, spawns };
}
