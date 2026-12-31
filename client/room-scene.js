import { RoomContent } from "./room-content.js";
import { mapSceneAdapter, modeAdapter } from "./content-capabilities.js";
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
  return (id, version, signal, dataRevision, reload = false) => {
    signal.throwIfAborted();
    const key = [id, version, dataRevision].join("@");
    if (!reload && cache.has(key)) return cache.get(key);
    const fetcher = (url, options) => fetch(url, {
      ...options, cache: reload ? "reload" : options.cache,
      signal: AbortSignal.any ? AbortSignal.any([signal, options.signal]) : options.signal,
    });
    return loadMapData(origin, pageURL, id, version, fetcher, dataRevision).then(data => {
      signal.throwIfAborted();
      if (!cache.has(key) && cache.size >= 4) cache.delete(cache.keys().next().value);
      cache.set(key, data);
      return data;
    });
  };
}

function resolveAdapters(catalog, room) {
  const map = catalog.maps.find(m => m.id === room.mapId && m.version === room.mapVersion && m.clientScene === room.clientScene);
  const mode = catalog.modes.find(m => m.id === room.modeId && m.clientAdapter === room.modeAdapter);
  if (!map || !mode || !map.modes.includes(mode.id)) return null;
  const scene = mapSceneAdapter(map.clientScene), adapter = modeAdapter(mode.clientAdapter);
  return scene && adapter ? { map, mode, scene, adapter } : null;
}

// One scene owner per client. Repeated room broadcasts replace the roster,
// never the pending mount, completion handler or scene-ready acknowledgement.
export class RoomScene {
  constructor({ engine, net, loading, getMap, catalog, preparePresentation, onReady, onError }) {
    Object.assign(this, { engine, net, loading, getMap, catalog, preparePresentation, onReady, onError });
    this.content = new RoomContent();
    this.reset();
  }
  cancel() {
    this.content.reset();
    this.refreshedCatalog = null;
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
  baseline(awaitingRoom = null) {
    this.awaitingRoom = awaitingRoom;
    this.latest = null;
    this.deployment = null;
  }
  fail(request, error) {
    if (this.request !== request) return;
    this.reset();
    this.onError(error);
  }
  async refreshForJoin(revision, signal) {
    const catalog = await this.catalog({ force: true });
    signal.throwIfAborted();
    if (catalog.catalogRevision !== revision) throw Error("服务器地图与模式目录版本不匹配，请刷新大厅。");
    this.refreshedCatalog = catalog;
    return catalog;
  }
  async loadContent(room, signal) {
    // The initial selection, room descriptors and map data share one refresh.
    const refreshed = this.refreshedCatalog;
    this.refreshedCatalog = null;
    const expectedRevision = this.net?.config?.catalogRevision;
    let staleMap;
    for (const lastAttempt of refreshed ? [true] : [false, true]) {
      signal.throwIfAborted();
      const catalog = refreshed ?? await this.catalog({ force: lastAttempt });
      signal.throwIfAborted();
      if (expectedRevision !== undefined && catalog.catalogRevision !== expectedRevision) continue;
      const adapters = resolveAdapters(catalog, room);
      if (!adapters) continue;
      const { map } = adapters;
      // A legacy server can replace its scene without changing the map URL.
      const reload = !!staleMap && staleMap.dataRevision === map.dataRevision;
      let data;
      try {
        data = await this.getMap(map.id, map.version, signal, map.dataRevision, reload);
      } catch (error) {
        if (lastAttempt || error?.status !== 409) throw error;
        continue;
      }
      signal.throwIfAborted();
      if (data.clientScene === map.clientScene && data.sceneAsset === map.sceneAsset && data.sceneSHA256 === map.sceneSHA256)
        return { data, adapters };
      staleMap = map;
    }
    throw Error("房间地图、碰撞数据或模式版本不匹配，请刷新大厅。");
  }
  update(room) {
    this.awaitingRoom = null;
    const key = JSON.stringify([room.room, room.mapId, room.mapVersion, room.clientScene, room.modeId, room.modeAdapter]);
    if (this.content.key === key) {
      this.room = room;
      if (this.ready) {
        // A reused scene still prepares a new round. Its synchronous errors
        // need the same cleanup as failures during the initial async mount.
        const request = this.request;
        try {
          this.engine.setRoom(room, undefined, modeAdapter(room.modeAdapter));
          this.sync();
        } catch (error) { this.fail(request, error); }
      }
      return;
    }
    if (this.room) this.reset();
    this.room = room;
    const request = this.request = this.content.prepare(key, async signal => {
      signal.throwIfAborted();
      this.loading.update(10, "正在读取地图配置");
      const { data, adapters } = await this.loadContent(room, signal);
      signal.throwIfAborted();

      await queueSceneMount(this.engine, signal, async () => {
        const context = { engine: this.engine, room: this.room, map: adapters.map, mapData: data, signal,
          onProgress: progress => { if (!signal.aborted) this.loading.progress(progress); } };
        // Release mounted layers before engine.exit restores the native HUD,
        // even if the mode is still loading. A late result drains only itself.
        const disposers = [];
        const cleanup = () => { while (disposers.length) disposeAdapter(disposers.pop()); };
        this.cleanup = cleanup;
        try {
          // A full scene owner never installs either of the native layers.
          // Keep the same content checks, cancellation and deployment gate.
          if (this.engine.prepareScene) {
            disposers.push(await this.engine.prepareScene({ ...context, mode: adapters.mode,
              onPresented: () => {
                if (signal.aborted || !this.ready) return;
                this.finish();
                this.onReady();
              } }));
            signal.throwIfAborted();
            return;
          }
          disposers.push(await adapters.scene.prepare(context));
          signal.throwIfAborted();
          disposers.push(await adapters.adapter.prepare(context));
          signal.throwIfAborted();
          if (this.preparePresentation) {
            disposers.push(await this.preparePresentation({ ...context, mode: adapters.adapter, scene: adapters.scene }));
            signal.throwIfAborted();
          }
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
      this.sync();
      this.onReady();
    });
    request.catch(error => this.fail(request, error));
  }
  snapshot(snapshot) {
    this.latest = snapshot;
    return this.sync();
  }
  sync() {
    // A datagram can beat the room following welcome or round-start. Never
    // interpret it against the previous round's phase, roster or results.
    if (!this.ready || this.awaitingRoom) return false;
    const snapshot = this.latest;
    this.latest = null;
    // An old over packet can trail the reliable start. Starting the outro
    // again would block every spawn frame until the deployment timeout.
    if (snapshot?.phase === "over" && this.room.phase === "countdown") return false;
    if (snapshot) this.engine.snapshot(snapshot);
    this.finish();
    return true;
  }
  finish() {
    const { room, engine, net, loading } = this;
    if (engine.waitingForFrame) return;
    if (room.deploying && room.phase === "countdown") {
      // setRoom can restore the phase before the first new spawn datagram.
      if (!engine.roundStarted || engine.lastSnapshot?.phase !== "countdown" || this.deployment?.round === room.round || !net.writer) return;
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
