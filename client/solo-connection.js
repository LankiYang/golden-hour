import { SOLO_TIMING } from './session-timing.js';
import { decodeSnapshot } from './snapshot-codec.js';
import { WEAPON_PROTOCOL_LIMITS } from './weapon-catalog.js';

// Same session/scene lifecycle as multiplayer. The transport is a disposable
// worker with a single local player, including on retry after a match.
export class SoloConnection extends EventTarget {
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
      // Module imports can fail before the worker can post its own error.
      // A fresh worker is safe only before ready: no join, clock, awards or
      // player commands have run. The deadline belongs to both attempts.
      let ready = false, retried = false;
      const fail = message => {
        clearTimeout(this.timer);
        clearTimeout(this.retry);
        this.worker?.terminate();
        this.worker = null;
        this.writer = false;
        reject(Error(message));
        this.emit('disconnected', message);
      };
      const start = () => {
        this.retry = null;
        let worker;
        try {
          worker = this.worker = new Worker(url, { type: 'module' });
        } catch (error) {
          fail(error.message || '无法启动单人模拟器');
          return;
        }
        const error = (message, transient = false) => {
          if (worker !== this.worker) return;
          if (ready || retried || !transient) return fail(message);
          retried = true;
          worker.terminate();
          this.worker = null;
          this.retry = setTimeout(start, 200);
        };
        worker.onmessageerror = () => error('单人模拟数据读取失败');
        worker.onerror = event => {
          if (worker !== this.worker) return;
          if (!ready && !event.message) event.preventDefault?.();
          error(event.message || '无法启动单人模拟器，请检查网络后重试。', !event.message);
        };
        worker.onmessage = ({ data }) => {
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
          if (e.type === 'failed') return error(e.message, e.retryable);
          if (e.type === 'ready') {
            ready = true;
            clearTimeout(this.timer);
            return resolve(e);
          }
          if (e.type === 'welcome') this.id = e.id;
          this.emit('event', e);
        };
      };
      this.timer = setTimeout(() => fail('单人模拟加载超时'), 45000);
      start();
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
    clearTimeout(this.retry);
    this.reject?.(new DOMException('已退出训练', 'AbortError'));
    this.writer = false;
    this.worker?.terminate();
    this.worker = null;
  }
}
