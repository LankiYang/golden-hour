// This legacy launcher can be imported without the compatibility lobby.
// Its RoomScene needs the native map and HUD mounts before the worker joins.
import './content-adapters.js';
import { MatchProgress, watchTrainingOwner } from './online-kills.js';
import { RoomSession } from './room-session.js';
import { SoloConnection } from './solo-connection.js';

// Bind the selected profile before the worker loads. Keep watching through
// the final flush and results screen, until RoomSession closes this worker.
function soloProgress(account, progression) {
  const owner = watchTrainingOwner(account);
  let match = new MatchProgress(account, 'training', progression, () => !owner.changedAccount);
  return {
    account,
    get changedAccount() { return owner.changedAccount; },
    get confirmedKills() { return match?.confirmedKills; },
    event(event, playerID) {
      return match?.event(event, playerID);
    },
    reset() {
      owner.dispose();
      match = null;
    },
  };
}

const noop = () => {};
export function createSoloSession({engine, account, progression, loading, map, mode, difficulty, onExit}) {
  const net = new SoloConnection(map);
  const previous = engine.net;
  const session = new RoomSession({
    net, engine, loading, account, authorize:noop, config:noop,
    // RoomSession excludes cooperative rounds from team progression.
    onlineKills: soloProgress(account, progression),
    async getMap(id,version) {
      const data = (await net.load()).map;
      if (id !== map.id || version !== map.version || data.mapId !== id || data.version !== version || data.sceneSHA256 !== map.sceneSHA256)
        throw Error('单人地图版本不一致，请刷新游戏。');
      return data;
    },
    createUI: () => ({
      // Opening the online menu also starts its public room subscription.
      entryPage: "training",
      selection: () => ({mapId:map.id,mapName:map.name,modeId:mode.id,modeName:mode.name,difficulty}),
      catalog: async () => (await net.load()).catalog,
      busy:noop, render:noop, status:noop, clearError:noop, refreshRoster:noop,
      isCoop:()=>!!map.training.cooperative, joined:noop, error:message=>session.fail(Error(message)),
      left(message) {
        if (engine.net !== net) return;
        engine.setConnection(previous);
        onExit(message);
      },
    }),
  });
  engine.setConnection(net);
  return session;
}
