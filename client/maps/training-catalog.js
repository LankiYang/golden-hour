import { nativeScene, mapSceneAdapter } from '../content-adapters.js';
import { validSceneDescriptor, validateMapData } from '../catalog.js';

const base = new URL('../../assets/maps/', import.meta.url);
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// Newly registered team maps inherit standard room simulation. Classic
// training is opt-in and is never advertised as a server mode.
export const teamTraining = {
  modes: [{ id: 'tdm', name: '团队死斗' }],
  difficulties: ['recruit', 'regular', 'hardened', 'veteran'],
  difficultyLabel: '人机难度', defaultDifficulty: 'regular',
};

async function readJSON(url, signal, fetcher) {
  const response = await fetcher(url, { credentials: 'omit', signal });
  if (!response.ok) throw Error('无法读取单人训练地图资源。');
  return response.json();
}

// The browser and release checks must reject the same malformed playlists.
// A map belongs to at most one profile, independent of JSON key order.
export function trainingByMap(profiles, maps) {
  const index = new Map();
  const key = id => typeof id === 'string' && ID.test(id);
  for (const profile of Object.values(profiles ?? {})) {
    if (!profile || !Array.isArray(profile.maps) || !profile.maps.length ||
        !Array.isArray(profile.modes) || !profile.modes.length ||
        !profile.modes.every(mode => key(mode?.id) && typeof mode.name === 'string' && mode.name &&
          mode.id !== 'classic' && mode.native === undefined) ||
        (profile.classic !== undefined && typeof profile.classic !== 'boolean') ||
        (profile.classic && (profile.cooperative || !profile.modes.some(mode => mode.id === 'tdm'))) ||
        new Set(profile.modes.map(mode => mode.id)).size !== profile.modes.length ||
        !Array.isArray(profile.difficulties) || !profile.difficulties.includes(profile.defaultDifficulty) ||
        !profile.difficulties.every(key) || !profile.difficultyLabel)
      throw Error('单人训练模式配置无效。');
    for (const id of profile.maps) {
      if (!maps.has(id) || index.has(id)) throw Error('单人训练地图缺失或重复 ' + id);
      const allowed = maps.get(id).modes;
      if (allowed !== undefined && (!Array.isArray(allowed) || profile.modes.some(mode => !allowed.includes(mode.id))))
        throw Error('单人训练模式与地图不兼容 ' + id);
      index.set(id, profile);
    }
  }
  for (const [id, ref] of maps) {
    if (!index.has(id) && (ref.modes === undefined || (Array.isArray(ref.modes) && ref.modes.includes('tdm'))))
      index.set(id, teamTraining);
  }
  return index;
}

export async function loadTrainingCatalog(fetcher = fetch) {
  const signal = AbortSignal.timeout(8000);
  const registry = await readJSON(new URL('catalog.json', base), signal, fetcher);
  if (registry.schema !== 1 || !Array.isArray(registry.maps) || !registry.maps.length ||
      new Set(registry.maps.map(map => map?.id)).size !== registry.maps.length ||
      !registry.maps.every(map => typeof map?.id === 'string' && ID.test(map.id) &&
        typeof map.version === 'string' && VERSION.test(map.version)))
    throw Error('单人训练地图目录无效。');
  const refs = new Map(registry.maps.map(map => [map.id, map]));
  const profiles = trainingByMap(registry.training, refs);
  const maps = await Promise.all(registry.maps.filter(ref => profiles.has(ref.id)).map(async ({ id, version }) => {
    const training = profiles.get(id);
    // Source checkouts may serve the unexpanded authoring catalog.
    const manifest = registry.manifests?.[id] ??
      await readJSON(new URL(id + '/' + version + '/manifest.json', base), signal, fetcher);
    if (manifest.schema !== 1 || manifest.id !== id || manifest.version !== version || !manifest.name ||
        manifest.worldAsset !== 'world.json' || manifest.gameplayAsset !== 'gameplay.json' ||
        !validSceneDescriptor(manifest))
      throw Error('单人训练地图配置无效。');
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
