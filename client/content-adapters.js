import { defusalRules, cooperativeRules } from "./round-hud.js";
import { mapSceneAdapter, registerMapScene } from "./maps/scene-registry.js";
import { prepareTeamHud, teamLobby, defusalLobby } from './modes/teams.js';

export { nativeScene, mapSceneAdapter, registerMapScene } from "./maps/scene-registry.js";

const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const modes = new Map();

export function registerModeAdapter(id, adapter) {
  if (typeof id !== "string" || !ID.test(id) || !adapter || typeof adapter.prepare !== "function")
    throw Error("无效的客户端模式适配器。");
  if (modes.has(id)) throw Error("重复的模式适配器 " + id);
  modes.set(id, adapter);
}

export function modeAdapter(id) { return modes.get(id) || null; }

export function filterClientCatalog(catalog) {
  const supportedModes = catalog.modes.filter((mode) => modes.has(mode.clientAdapter));
  const supportedModeIDs = new Set(supportedModes.map((mode) => mode.id));
  const supportedMaps = catalog.maps.map((map) => ({
    ...map,
    modes: map.modes.filter((modeID) => supportedModeIDs.has(modeID)),
  })).filter((map) => mapSceneAdapter(map.clientScene) && map.modes.length > 0);
  if (!supportedMaps.some((map) => map.id === catalog.defaultMap && map.modes.includes(catalog.defaultMode)))
    throw Error("当前客户端不支持服务器默认地图或模式。");
  return {
    ...catalog,
    maps: supportedMaps,
    modes: supportedModes.filter(mode => supportedMaps.some(map => map.modes.includes(mode.id)))
      .map(mode => {
        const adapter = modeAdapter(mode.clientAdapter);
        return { ...mode, switchMap: adapter.switchMap === true };
      }),
  };
}

// The menu needs capabilities and team labels synchronously. Only a selected
// map or mode needs its renderer, and the room may close during the import.
function lazyMode(load) {
  return async context => {
    context.signal?.throwIfAborted();
    const prepare = await load();
    context.signal?.throwIfAborted();
    return prepare(context);
  };
}

function zombieLobby(room) {
  return [{ id: 0, name: room?.modeAdapter === 'zombies' && room.modeId !== 'zombie-coop' ? '抗感染小队' : '灰港行动小队', capacity: 4 }];
}

async function prepareTrainingWorld(engine, mapData, signal) {
  signal?.throwIfAborted();
  const world = await import("./maps/training-world.js");
  signal?.throwIfAborted();
  return world.prepareTrainingWorld(engine, mapData);
}

registerMapScene("gltf", { sharedActorLayer: true, prepareTrainingWorld, async prepare(context) {
  context.signal?.throwIfAborted();
  const [{ prepareGltfScene }, { prepareMapHud }] = await Promise.all([
    import("./maps/gltf-scene.js"), import("./maps/map-hud.js"),
  ]);
  context.signal?.throwIfAborted();
  const sceneCleanup = await prepareGltfScene(context);
  try {
    context.signal?.throwIfAborted();
    const hudCleanup = prepareMapHud(context);
    return () => { try { hudCleanup(); } finally { sceneCleanup(); } };
  } catch (failure) { sceneCleanup(); throw failure; }
} });
registerModeAdapter("teams", { independentActors: true, async prepare(context) { return prepareTeamHud(context); }, lobby: teamLobby });
registerModeAdapter("hardpoint", {
  independentActors: true, lobby: teamLobby,
  prepare: lazyMode(() => import('./modes/hardpoint.js').then(m => m.prepareHardpointHud)),
});
registerModeAdapter("defusal", {
  actions: ["interact"], lobby: defusalLobby, roundHud: defusalRules,
  prepare: lazyMode(() => import('./modes/defusal.js').then(m => m.prepareDefusalHud)),
});
registerModeAdapter('zombies', {
  actions: ['interact'], independentActors: true, lobby: zombieLobby, roundHud: cooperativeRules, cooperative: true, switchMap: true,
  prepare: lazyMode(() => import('./modes/zombies.js').then(m => m.prepareZombies)),
  hint(id) {
    if (id === 'cordon-relay') return '3 分钟内依次守住 A、B、C。圈内有感染者时暂停上传，波间整备 3 秒。';
    if (id === 'cordon') return '1–4 人合作 · 尸潮随人数增强，清场后整备 5 秒。';
    return '最多四人合作 · 中途加入将在下一轮整备入场。';
  },
});
