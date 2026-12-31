import { joinHello } from './join-hello.js';
import { createMatchCore } from './match-core.js';
import { SoloConnection } from './solo-connection.js';
import { DEFAULT_PRIMARY_WEAPON, WEAPON_BY_ID, WEAPON_IDS } from './weapon-catalog.js';
import { boltCycle } from './m200-profile.js';
import { roundEquipment } from './training-loadouts.js';
import { defaultTrainingMode, trainingAdapter } from './training-modes.js';

// Warm the disposable worker alongside the scene. Joining is a separate step:
// the authoritative clock cannot run while the view is still loading.
export async function createStandaloneMatch({
  map, modeId = defaultTrainingMode, weapon = DEFAULT_PRIMARY_WEAPON, build, difficulty = 'regular', signal, onEvent, onError, onDeployment,
}) {
  signal?.throwIfAborted();
  const adapter = trainingAdapter(modeId, map.training);
  if (!adapter) throw Error('训练暂不支持该模式。');
  const cooperative = adapter.cooperative === true;
  if (!Object.hasOwn(WEAPON_BY_ID, weapon)) throw Error('未知武器。');
  const net = new SoloConnection(map);
  net.checkSupport();

  // leave() rejects an in-flight load. On success the core takes over the
  // abort subscription and is the sole owner of the worker from then on.
  const cancel = () => { void net.leave(); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const { map: mapData, catalog, classic } = await net.load();
    signal?.throwIfAborted();
    if (mapData.mapId !== map.id || mapData.version !== map.version || mapData.sceneSHA256 !== map.sceneSHA256)
      throw Error('单人地图版本不一致，请刷新游戏。');
    // A cached worker without the solo extension must not quietly launch
    // ordinary TDM in response to a classic selection.
    if (adapter.classic && classic !== true) throw Error('经典训练不可用，请刷新游戏。');
    const workerMode = adapter.workerMode ?? modeId;
    const mode = catalog.modes?.find(entry => entry.id === workerMode);
    if (mode?.clientAdapter !== adapter.clientAdapter ||
        !catalog.maps.find(entry => entry.id === map.id)?.modes?.includes(workerMode))
      throw Error('该地图不支持' + adapter.name + '。');
    const hello = joinHello('quick', '干员', undefined, { mapId: map.id, modeId: workerMode });
    if (adapter.classic) hello.classic = true;
    const match = createMatchCore({
      connection: net, mapData, modeId: workerMode, cooperative, classic: adapter.classic,
      signal, onEvent, onError, onDeployment,
      connect: (connection, options) => connection.connect(options.hello),
    });
    // Map preloading does not commit a loadout. A player can try another
    // preset on the ready screen without downloading the map or restarting Go.
    return { ...match, start(selected = { weapon, build }) {
      const { primary: main, secondary, fields } = roundEquipment(selected);
      const primary = main.weapon;
      const handling = Object.fromEntries([main, secondary].map(p => [p.weapon,
        { movement: p.movement, cycle: p.boltAction ? boltCycle : undefined }]));
      return match.start({
        handling,
        slots: { primary, secondary: secondary.weapon }, waitForShotAck: true,
        hello: { ...hello, ...fields, primary, difficulty, sceneSync: true, roundStats: true, individualReload: !cooperative },
        // Older workers start in wire slot zero. A redundant same-weapon
        // equip leaves the cooperative seat and its starting ammo intact.
        initialEquip: selected.weapon === WEAPON_IDS[0] ? undefined : selected.weapon,
      });
    } };
  } catch (error) {
    if (!signal?.aborted) cancel();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
