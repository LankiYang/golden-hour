import { RoomContent } from "./room-content.js";
import { mapSceneAdapter, modeAdapter } from "./content-adapters.js";
import { loadMapData } from "./catalog.js";

export function disposeAdapter(cleanup) {
  if (typeof cleanup !== "function") return;
  try { cleanup(); } catch { globalThis.GHDiagnostics?.record("room-cleanup-error"); }
}

// A new solo session and the online lobby own different RoomScene instances,
// but both use the same renderer as classic training. A decoder can outlive
// cancellation. Finish its cleanup before another adapter touches that engine.
const mounts = new WeakMap();
export function queueSceneMount(engine, signal, prepare) {
  const previous = mounts.get(engine) ?? Promise.resolve();
  const request = previous.then(() => {
    signal.throwIfAborted();
    return prepare();
  });
  // Only keep a completion barrier. Errors still reach the initiating caller.
  mounts.set(engine, request.then(() => {}, () => {}));
  return request;
}

export function mapLoader(origin, pageURL) {
  const cache = new Map();
  return (id, version, signal) => {
    const key = id + "@" + version;
    if (cache.has(key)) return cache.get(key);
    const fetcher = (url, options) => fetch(url, {
      ...options, signal: AbortSignal.any ? AbortSignal.any([signal, options.signal]) : options.signal,
    });
    return loadMapData(origin, pageURL, id, version, fetcher).then(data => {
      signal.throwIfAborted();
      if (cache.size >= 4) cache.delete(cache.keys().next().value);
      cache.set(key, data);
      return data;
    });
  };
}

function resolveAdapters(catalog, room, data) {
  const map = catalog.maps.find(m => m.id === room.mapId && m.version === room.mapVersion && m.clientScene === room.clientScene);
  const mode = catalog.modes.find(m => m.id === room.modeId && m.clientAdapter === room.modeAdapter);
  if (!map || !mode || !map.modes.includes(mode.id)) return null;
  if (data.clientScene !== map.clientScene || data.sceneAsset !== map.sceneAsset || data.sceneSHA256 !== map.sceneSHA256)
    return null;
  const scene = mapSceneAdapter(map.clientScene), adapter = modeAdapter(mode.clientAdapter);
  return scene && adapter ? { map, scene, adapter } : null;
}

// One scene owner per client. Repeated room broadcasts replace the roster,
// never the pending mount, completion handler or scene-ready acknowledgement.
export class RoomScene {
  constructor({ engine, net, loading, getMap, catalog, onReady, onError }) {
    Object.assign(this, { engine, net, loading, getMap, catalog, onReady, onError });
    this.content = new RoomContent();
    this.reset();
  }
  cancel() {
    this.content.reset();
    this.request = null;
    this.baseline();
  }
  reset() {
    this.cancel();
    this.cleanup?.();
    this.cleanup = null;
    this.room = null;
    this.ready = false;
  }
  baseline() {
    this.latest = null;
    this.deployment = null;
  }
  update(room) {
    const key = JSON.stringify([room.room, room.mapId, room.mapVersion, room.clientScene, room.modeId, room.modeAdapter]);
    if (this.content.key === key) {
      this.room = room;
      if (this.ready) {
        this.engine.setRoom(room, undefined, modeAdapter(room.modeAdapter));
        this.finish();
      }
      return;
    }
    if (this.room) this.reset();
    this.room = room;
    const request = this.request = this.content.prepare(key, async signal => {
      signal.throwIfAborted();
      this.loading.update(10, "正在读取地图配置");
      const data = await this.getMap(room.mapId, room.mapVersion, signal);
      signal.throwIfAborted();
      let adapters = resolveAdapters(await this.catalog(), room, data);
      if (!adapters) {
        signal.throwIfAborted();
        adapters = resolveAdapters(await this.catalog({ force: true }), room, data);
      }
      signal.throwIfAborted();
      if (!adapters) throw Error("房间地图、碰撞数据或模式版本不匹配，请刷新大厅。");

      await queueSceneMount(this.engine, signal, async () => {
        const context = { engine: this.engine, room: this.room, map: adapters.map, mapData: data, signal,
          onProgress: progress => { if (!signal.aborted) this.loading.progress(progress); } };
        // Release mounted layers before engine.exit restores the native HUD,
        // even if the mode is still loading. A late result drains only itself.
        const disposers = [];
        const cleanup = () => { while (disposers.length) disposeAdapter(disposers.pop()); };
        this.cleanup = cleanup;
        try {
          disposers.push(await adapters.scene.prepare(context));
          signal.throwIfAborted();
          disposers.push(await adapters.adapter.prepare(context));
          signal.throwIfAborted();
        } catch (error) {
          if (this.cleanup === cleanup) this.cleanup = null;
          cleanup();
          throw error;
        }
      });
      signal.throwIfAborted();
      this.loading.update(90, "正在准备对局");
      this.engine.setRoom(this.room, data, adapters.adapter, adapters.scene);
      this.ready = true;
      this.loading.update(96, "正在同步出生位置");
      if (this.latest) {
        const snapshot = this.latest;
        this.latest = null;
        this.engine.snapshot(snapshot);
      }
      this.finish();
      this.onReady();
    });
    request.catch(error => {
      if (this.request !== request) return;
      this.reset();
      this.onError(error);
    });
  }
  snapshot(snapshot) {
    if (!this.ready) {
      this.latest = snapshot;
      return;
    }
    this.engine.snapshot(snapshot);
    this.finish();
  }
  finish() {
    const { room, engine, net, loading } = this;
    if (room.deploying && room.phase === "countdown") {
      if (!engine.roundStarted || engine.phase !== "countdown" || this.deployment?.round === room.round || !net.writer) return;
      const token = this.deployment = { round: room.round };
      loading.present(() => {
        if (this.deployment !== token || !this.room?.deploying || this.room.round !== token.round) return;
        if (!net.writer) { this.deployment = null; return; }
        void net.send({ type: "scene-ready", round: token.round }).catch(() => {
          if (this.deployment === token) this.deployment = null;
        });
      });
    } else if (this.deployment && this.deployment.round === room.round) {
      this.deployment = null;
      loading.hide();
    } else if (engine.roundStarted || (room.phase !== "countdown" && room.phase !== "live")) {
      loading.finish();
    }
  }
}
