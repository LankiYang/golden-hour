import { MatchProgress } from './online-kills.js';
import { SOLO_TIMING } from './session-timing.js';
import { decodeSnapshot } from './net.js';
import { RoomSession } from './room-session.js';
import { WEAPON_PROTOCOL_LIMITS } from './weapon-catalog.js';

// Same session/scene lifecycle as multiplayer. The transport is a disposable
// worker with a single local player, including on retry after a match.
class SoloConnection extends EventTarget {
  constructor(map) { super(); this.map = map; }
  timing = SOLO_TIMING;
  latestTick = 0;
  checkSupport() {
    if (!globalThis.Worker || !globalThis.WebAssembly || !globalThis.DecompressionStream)
      throw Error('当前浏览器不支持单人模拟，请更新浏览器。');
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, {detail})); }
  load() {
    return this.pending ??= new Promise((resolve, reject) => {
      this.reject = reject;
      const url = new URL('./solo-worker.js', import.meta.url);
      url.searchParams.set('map', this.map.id);
      url.searchParams.set('version', this.map.version);
      const worker = this.worker = new Worker(url, {type:'module'});
      const fail = message => {
        if (worker !== this.worker) return;
        this.reject(Error(message));
        this.emit('disconnected', message);
      };
      this.timer = setTimeout(() => fail('单人模拟加载超时'), 45000);
      worker.onmessageerror = () => fail('单人模拟数据读取失败');
      worker.onerror = event => fail(event.message || '无法启动单人模拟器');
      worker.onmessage = ({data}) => {
        if (worker !== this.worker) return;
        if (data instanceof Uint8Array) {
          const frame = decodeSnapshot(data);
          if (frame && frame.tick > this.latestTick) {
            this.latestTick = frame.tick;
            this.emit('snapshot', frame);
          }
          return;
        }
        const e = typeof data === 'string' ? JSON.parse(data) : data;
        if (e.type === 'failed') return fail(e.message);
        if (e.type === 'ready') {
          clearTimeout(this.timer);
          return resolve(e);
        }
        if (e.type === 'welcome') this.id = e.id;
        this.emit('event', e);
      };
    });
  }
  async connect(hello) {
    this.writer = true;
    this.worker.postMessage({kind:'join', value:{...hello, weaponProtocol:WEAPON_PROTOCOL_LIMITS.length, shotAcks:true}});
  }
  async send(value) { this.worker?.postMessage({kind:'command',value}); }
  input(value) { this.worker?.postMessage({kind:'input',value}); }
  setPaused(value) { this.worker?.postMessage({kind:'pause',value}); }
  async leave() {
    clearTimeout(this.timer);
    this.reject?.(new DOMException('已退出训练', 'AbortError'));
    this.writer = false;
    this.worker?.terminate();
    this.worker = null;
  }
}

const noop = () => {};
export function createSoloSession({engine, account, progression, loading, map, mode, difficulty, onExit}) {
  const net = new SoloConnection(map);
  const previous = engine.net;
  const session = new RoomSession({
    net, engine, loading, account, authorize:noop, config:noop,
    // RoomSession excludes cooperative rounds from team progression.
    onlineKills: new MatchProgress(account, 'training', progression),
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
