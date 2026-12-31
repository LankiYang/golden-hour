import { mapProfile } from './maps/map-profiles.js';
import { standaloneSceneSupported } from './maps/standalone.js';
import { createCordonSpectator } from './modes/cordon-spectator-view.js';
import { ONLINE_TIMING } from './session-timing.js';
import { defaultTrainingMode, trainingAdapter } from './training-modes.js';

// RoomScene resolves both records from the same server catalog. Only that
// catalog can register an online team variant, scoped to its advertised maps.
export function networkMode(map, mode) {
  if (!standaloneSceneSupported(map)) throw Error('联机对局暂不支持此地图版本。');
  if (!mode || !Array.isArray(map.modes) || !map.modes.includes(mode.id))
    throw Error('此地图不支持所选联机模式。');

  const variant = mode.clientAdapter === 'teams' && mode.id !== 'classic';
  const adapter = trainingAdapter(mode.id) ?? (variant ? trainingAdapter(defaultTrainingMode) : null);
  if (!adapter || adapter.clientAdapter !== mode.clientAdapter ||
      (adapter.actorSet && adapter.actorSet !== mapProfile(map.id, map.version).actorSet))
    throw Error('联机对局暂不支持此地图与模式组合。');

  const result = { ...adapter, name: mode.name, cooperative: !!adapter.cooperative,
    gunsmithHint: adapter.cooperative ? '主枪下局生效 ›' : '下次出生生效 ›' };
  if (adapter.cooperative) {
    result.view = async () => {
      const create = await adapter.view();
      return options => create({ ...options, timing: ONLINE_TIMING, createSpectator: createCordonSpectator });
    };
  }
  return Object.freeze(result);
}
