import { defusalRules, cooperativeRules } from "./round-hud.js";
import { teamLobby, defusalLobby } from './modes/team-lobby.js';

function zombieLobby(room) {
  return [{ id: 0, name: room?.modeAdapter === 'zombies' && room.modeId !== 'zombie-coop' ? '抗感染小队' : '灰港行动小队', capacity: 4 }];
}

// Room and training catalogs need these capabilities even when no native
// mounts are installed. Keep the registered mounts separate so importing
// either entry first never resets the other entry's catalog.
const scenes = new Map([
  ['hotel', { classic: true }],
  ['gltf', { classic: true }],
]);
const modes = new Map([
  ['teams', { independentActors: true, lobby: teamLobby }],
  ['hardpoint', { independentActors: true, lobby: teamLobby }],
  ['defusal', { actions: ['interact'], lobby: defusalLobby, roundHud: defusalRules }],
  ['zombies', {
    actions: ['interact'], independentActors: true, lobby: zombieLobby, roundHud: cooperativeRules,
    cooperative: true, switchMap: true,
    hint(id) {
      if (id === 'cordon-relay') return '3 分钟内依次守住 A、B、C。圈内有感染者时暂停上传，波间整备 3 秒。';
      if (id === 'cordon') return '1–4 人合作 · 尸潮随人数增强，清场后整备 5 秒。';
      return '最多四人合作 · 中途加入将在下一轮整备入场。';
    },
  }],
]);

const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const sceneMounts = new Map(), modeMounts = new Map();

export function registerMapScene(id, adapter) {
  if (typeof id !== "string" || !ID.test(id) || typeof adapter?.prepare !== "function")
    throw Error("无效的客户端地图适配器。");
  if (sceneMounts.has(id)) throw Error("重复的地图适配器 " + id);
  sceneMounts.set(id, adapter);
}

export function registerModeAdapter(id, adapter) {
  if (typeof id !== "string" || !ID.test(id) || typeof adapter?.prepare !== "function")
    throw Error("无效的客户端模式适配器。");
  if (modeMounts.has(id)) throw Error("重复的模式适配器 " + id);
  modeMounts.set(id, modes.has(id) ? { ...modes.get(id), ...adapter } : adapter);
}

export function mapSceneAdapter(id) { return sceneMounts.get(id) ?? scenes.get(id) ?? null; }
export function modeAdapter(id) { return modeMounts.get(id) ?? modes.get(id) ?? null; }

export function supportsClassicTraining(id) {
  return scenes.get(id)?.classic === true || typeof sceneMounts.get(id)?.prepareTrainingWorld === "function";
}

export function filterClientCatalog(catalog) {
  const supportedModes = catalog.modes.filter((mode) => modeAdapter(mode.clientAdapter));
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
