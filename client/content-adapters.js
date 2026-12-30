import { defusalRules, cooperativeRules } from "./round-hud.js";
import { mapSceneAdapter, registerMapScene } from "./maps/scene-registry.js";
import { prepareGltfScene } from "./maps/gltf-scene.js";
import { prepareTrainingWorld } from "./maps/training-world.js";
import { prepareMapHud } from "./maps/map-hud.js";
import { prepareTeamHud, teamLobby } from './modes/teams.js';
import { prepareHardpointHud } from './modes/hardpoint.js';
import { prepareDefusalHud, defusalLobby } from './modes/defusal.js';

import { prepareZombies, zombieLobby } from './modes/zombies.js';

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

registerMapScene("gltf", { prepareTrainingWorld, async prepare(context) {
  const sceneCleanup = await prepareGltfScene(context);
  try {
    const hudCleanup = prepareMapHud(context);
    return () => { try { hudCleanup(); } finally { sceneCleanup(); } };
  } catch (failure) { sceneCleanup(); throw failure; }
} });
registerModeAdapter("teams", { async prepare(context) { return prepareTeamHud(context); }, lobby: teamLobby });
registerModeAdapter("hardpoint", { async prepare(context) { return prepareHardpointHud(context); }, lobby: teamLobby });
registerModeAdapter("defusal", { actions: ["interact"], prepare: prepareDefusalHud, lobby: defusalLobby, roundHud: defusalRules });
registerModeAdapter('zombies', {
  actions: ['interact'], prepare: prepareZombies, lobby: zombieLobby, roundHud: cooperativeRules, cooperative: true, switchMap: true,
  hint(id) {
    if (id === 'cordon-relay') return '3 分钟内依次守住 A、B、C。圈内有感染者时暂停上传，波间整备 3 秒。';
    if (id === 'cordon') return '1–4 人合作 · 尸潮随人数增强，清场后整备 5 秒。';
    return '最多四人合作 · 中途加入将在下一轮整备入场。';
  },
});
