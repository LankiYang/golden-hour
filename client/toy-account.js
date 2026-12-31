import { ProgressLedger } from "./progress-ledger.js";

const CLOUD_PREFIX = "gh_kills_v1_";
const COMPONENT_KEY = "gh_toy_component_v1";
const LOCAL_PREFIX = "gh_toy_pending_v1_";
const SDK_URL = "https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js";
const MAX_SCORE = 16777215;
export const DEFAULT_PLAYER_NAME = "干员";
const loaders = new WeakMap();
class ChangedAccount extends Error {}

function browserStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
function randomComponent() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) throw Error("random unavailable");
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function toyURL(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "www.bilibilitoy.com" ||
      ((url.hostname === "bilibili.com" || url.hostname.endsWith(".bilibili.com")) && /^\/toy(?:\/|$)/.test(url.pathname)));
  } catch { return false; }
}
export function inToy(window, document) {
  return [window?.location?.href, document?.referrer, ...Array.from(window?.location?.ancestorOrigins ?? [])].some(toyURL);
}
export function loadSDK(window, document) {
  if (window?.toy) return Promise.resolve(window.toy);
  if (!document?.createElement) return Promise.reject(Error("document unavailable"));
  if (loaders.has(document)) return loaders.get(document);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const finish = (error) => {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      if (error) { script.remove(); reject(error); }
      else resolve(window.toy);
    };
    const timer = setTimeout(() => finish(Error("SDK timeout")), 15000);
    script.src = SDK_URL;
    script.async = true;
    script.onload = () => finish(window.toy ? null : Error("SDK unavailable"));
    script.onerror = () => finish(Error("SDK load failed"));
    try { (document.head ?? document.documentElement).appendChild(script); } catch (error) { finish(error); }
  });
  loaders.set(document, promise);
  promise.catch(() => loaders.delete(document));
  return promise;
}
function counts(value) {
  if (!value || !Number.isSafeInteger(value.online) || value.online < 0 ||
      !Number.isSafeInteger(value.training) || value.training < 0 ||
      !Number.isSafeInteger(value.online + value.training)) throw Error("invalid ledger");
  return { online: value.online, training: value.training };
}
function merge(a, b) {
  return { online: Math.max(a.online, b.online), training: Math.max(a.training, b.training) };
}
function equal(a, b) { return a.online === b.online && a.training === b.training; }
function cloudComponents(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("invalid cloud storage");
  const components = new Map();
  let online = 0, training = 0;
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith(CLOUD_PREFIX)) continue;
    if (typeof value !== "string") throw Error("invalid cloud component");
    const component = counts(JSON.parse(value));
    online += component.online;
    training += component.training;
    counts({ online, training });
    components.set(key, component);
  }
  return components;
}
function errorText(stage, error) {
  if (error?.type === "not_logged_in" || String(error?.code ?? "") === "-101")
    return "请先登录 B站并授权 Toy 身份，单人训练无需登录。";
  if (error?.type === "http_error" && String(error?.message || "").includes("getUserProfile is unauthorized"))
    return "Toy 身份未获授权，请登录 B站并确认平台授权后重试。";
  if (error?.type === "user_denied")
    return "未授权 Toy 身份，可直接单人训练，联机对战需要授权。";
  if (String(error?.message || "").includes("toy id not available"))
    return "Toy 平台未提供当前作品上下文，请从正式 B站 Toy 页面打开并登录后重试。";
  // SDK errors can contain account or cloud payloads. Only expose the numeric code.
  const raw = error?.code ?? error?.errorCode;
  const code = /^\d{1,9}$/.test(String(raw)) ? `（错误码 ${raw}）` : "";
  return `${stage}失败${code}，可稍后手动重试；未同步进度仍保留。`;
}
function requiresLogin(error) {
  return error?.type === "not_logged_in" || String(error?.code ?? "") === "-101" ||
    (error?.type === "http_error" && String(error?.message || "").includes("getUserProfile is unauthorized")) ||
    String(error?.message || "").includes("toy id not available");
}

// The online server identity must be the Toy-scoped OpenID returned by the SDK.
// Numeric profile fields are not accepted as protocol identity.
function profileUID(user) {
  return profileOpenID(user);
}
function profileOpenID(user) {
  const value = user?.toyOpenId;
  if (typeof value !== "string") return null;
  const openId = value.trim();
  return openId && openId.length <= 128 && !/[\u0000-\u001f\u007f]/.test(openId) ? openId : null;
}

/**
 * Per-browser grow-only cloud components; the board receives their absolute sum.
 * Only ready identities accept records. Without a Toy-scoped profile identity, unsynced records are
 * page-local and a new authorization is an identity boundary, never a nickname match.
 * All methods are asynchronous; flush failures resolve with an error state, while
 * ranks rejects so consumers cannot mistake an unavailable board for an empty one.
 */
export class ToyAccount extends EventTarget {
  constructor({ sdk = null, storage = browserStorage(), locks = globalThis.navigator?.locks,
    window = globalThis.window ?? globalThis, document = globalThis.document } = {}) {
    super();
    this._sdk = sdk;
    this._injected = !!sdk;
    this._storage = storage;
    this.progress = new ProgressLedger(storage);
    this._locks = locks;
    this._window = window;
    this._document = document;
    this._state = Object.freeze({ status: "anonymous", authenticated: false, loginRequired: false, uid: null, nickname: "", total: 0, online: 0, training: 0, sync: "idle", message: "单人训练无需登录。登录并授权 B站身份后可联机并同步云档。" });
    this._queue = Promise.resolve();
    this._prepare = null;
    this._authorization = null;
    this._prepared = false;
    this._writable = false;
    this._scoreWritable = false;
    this._identity = null;
    this._component = null;
    this._own = { online: 0, training: 0 };
    this._unsavedKills = new Map();
    this._cloud = new Map();
    this._score = null;
    this._needsScore = false;
    this._rankCache = null;
    this._rankRequest = null;
    this._flushRequest = null;
    this._retryAfter = 0;
    this._warning = "";
  }
  get state() { return this._state; }
  get isToy() { return this._injected || inToy(this._window, this._document); }
  get playerName() { return this.state.authenticated ? this.state.nickname : this.isToy ? "匿名干员" : DEFAULT_PLAYER_NAME; }
  get sdk() { return this._sdk; }
  get identityKey() { return this._identity?.uid ?? null; }
  // A standalone page, an unauthenticated Toy session, or a profile without
  // an SDK account identifier has no online identity and cannot join a room.
  get onlineIdentityKey() { return this.state.authenticated ? this.identityKey : null; }
  get uid() { return this._identity?.uid ?? null; }
  _change(patch) {
    this._state = Object.freeze({ ...this._state, ...patch });
    this.dispatchEvent(new Event("change"));
  }
  _enqueue(operation) {
    const result = this._queue.then(operation);
    this._queue = result.catch(() => {});
    return result;
  }
  _lock(name, operation) {
    return this._locks?.request ? this._locks.request(name, { mode: "exclusive" }, operation) : operation();
  }
  _accountLock(operation) {
    return this._lock(`gh-toy-kills-v1:${this._identity.openId ? encodeURIComponent(this._identity.openId) : "session"}`, operation);
  }
  async _componentID() {
    if (this._component) return;
    await this._lock("gh-toy-component-v1", () => {
      try {
        const saved = this._storage?.getItem(COMPONENT_KEY);
        if (saved && /^[a-zA-Z0-9_-]{8,128}$/.test(saved)) this._component = saved;
        else {
          this._component = randomComponent();
          this._storage?.setItem(COMPONENT_KEY, this._component);
        }
        if (!this._storage) this._warning = "浏览器存储不可用，未同步击杀仅在当前页面保留。";
      } catch {
        this._component ??= randomComponent();
        this._storage = null;
        this._warning = "浏览器存储不可用，未同步击杀仅在当前页面保留。";
      }
    });
  }
  _localKey() {
    return this._identity.openId ? `${LOCAL_PREFIX}${encodeURIComponent(this._identity.openId)}_${this._component}` : null;
  }
  _readLocal() {
    const key = this._localKey();
    const pending = this._unsavedKills.get(key);
    const own = pending ? merge(this._own, pending) : this._own;
    if (!key || !this._storage) return own;
    let raw;
    try { raw = this._storage.getItem(key); } catch {
      this._warning = "本地读取失败，未同步击杀仅在当前页面保留。";
      return own;
    }
    return raw === null ? own : merge(own, counts(JSON.parse(raw)));
  }
  _persist() {
    const key = this._localKey();
    if (!key) return;
    // Retain only unconfirmed counts when local storage is absent or throws.
    let saved = false;
    try {
      if (this._storage) {
        this._storage.setItem(key, JSON.stringify(this._own));
        saved = true;
      }
    } finally {
      if (!saved && this._killsPending()) this._unsavedKills.set(key, this._own);
      else this._unsavedKills.delete(key);
    }
  }
  _totals(own = this._own) {
    let online = own.online, training = own.training;
    for (const [key, value] of this._cloud) {
      if (key === CLOUD_PREFIX + this._component) continue;
      online += value.online;
      training += value.training;
    }
    return counts({ online, training });
  }
  _showCounts(patch = {}) {
    // Earlier records may finish saving to their original local key while a
    // new login waits in the queue. Only the restore may publish counts then.
    if (!this.state.authenticated && !patch.authenticated) return;
    const { online, training } = this._totals();
    this._change({ online, training, total: online + training,
      progress: this.progress.ready ? this.progress.snapshot() : null,
      loadout: this.progress.preferences?.value ?? null,
      progressSync: !this.progress.ready ? "idle" : !this._writable ? "readonly" : this.progress.pending() ? "pending" : "synced",
      ...patch });
  }
  prepare() {
    if (this._prepared) return Promise.resolve(this.state);
    if (this._prepare) return this._prepare;
    this._prepare = (async () => {
      if (!this.isToy) return this.state;
      this._change({ status: "loading", message: "正在连接 Toy 平台…" });
      try {
        this._sdk ??= await loadSDK(this._window, this._document);
        const [cloud, score] = await Promise.all([
          this._sdk.isSupport("setCloudStorage"), this._sdk.isSupport("submitScore"),
        ]);
        this._writable = cloud === true;
        this._scoreWritable = score === true;
        this._prepared = true;
        this._change({ status: "anonymous", loginRequired: false, sync: this._writable ? "idle" : "readonly",
          message: this._writable ? "单人训练无需登录。登录并授权 B站身份后可联机并同步云档。" : "当前 Toy 环境只读，不能保存击杀或提交排行榜。" });
      } catch (error) {
        this._change({ status: "anonymous", sync: "error", message: errorText("Toy SDK 连接或能力检测", error) });
      }
      return this.state;
    })().finally(() => { this._prepare = null; });
    return this._prepare;
  }
  // The host can change accounts while a match is running. The cloud API
  // operates on the host session, not on our per-account local storage key.
  async _verifyOwner(identity) {
    let current;
    try { current = profileOpenID(await this._sdk.getUserProfile()); }
    catch (error) {
      if (requiresLogin(error) || error?.type === "user_denied") throw new ChangedAccount();
      throw error;
    }
    if (!current || current !== identity.openId) throw new ChangedAccount();
  }
  _owns(identity) {
    // authorize() drops authentication synchronously, before the replacement
    // identity can be installed by the serialized restore.
    return !!identity && identity === this._identity && this.state.authenticated;
  }
  verifyOnlineIdentity() {
    const identity = this._identity;
    return this._enqueue(async () => {
      const changed = Error("B站账号已变化，请重新同步身份后进入房间。");
      if (!this._owns(identity)) throw changed;
      try { await this._verifyOwner(identity); }
      catch (error) {
        if (!this._owns(identity)) throw changed;
        if (!(error instanceof ChangedAccount)) throw Error(errorText("联机身份确认", error));
        this._stopForAccountChange();
        throw changed;
      }
      if (!this._owns(identity)) throw changed;
      return identity.uid;
    });
  }
  // The host may have changed while waiting for a lock or upload. Check at
  // dispatch as well as after reads, before merging any account-scoped data.
  // The SDK cannot bind an in-flight request to a specific OpenID.
  async _requestAs(identity, request, { restoring = false } = {}) {
    const current = () => restoring ? identity === this._identity : this._owns(identity);
    if (!current()) throw new ChangedAccount();
    await this._verifyOwner(identity);
    if (!current()) throw new ChangedAccount();
    try {
      const result = await request();
      if (!current()) throw new ChangedAccount();
      return result;
    } catch (error) {
      if (requiresLogin(error)) throw new ChangedAccount();
      throw error;
    }
  }
  async _readCloudForSync(identity) {
    const data = await this._requestAs(identity, () => this._sdk.getCloudStorage());
    await this._verifyOwner(identity);
    if (!this._owns(identity)) throw new ChangedAccount();
    return data;
  }
  // A rank failure is recoverable after a good cloud read. An owner mismatch
  // is not. Verify after the last SDK read even when no score needs uploading.
  async _readPersonalRank(identity) {
    let mine, error;
    try { mine = await this._sdk.getMyRank({ board: 1, period: "all" }); }
    catch (cause) {
      if (requiresLogin(cause)) throw new ChangedAccount();
      error = cause || Error("rank unavailable");
    }
    if (identity !== this._identity) throw new ChangedAccount();
    await this._verifyOwner(identity);
    return { mine, error };
  }
  _stopForAccountChange({ deferReset = false } = {}) {
    const identity = this._identity;
    const reset = () => {
      if (identity !== this._identity) return;
      this._identity = null;
      this._cloud = new Map();
      this._own = { online: 0, training: 0 };
      this.progress.reset();
    };
    // A manual rank refresh runs outside the save queue. Let earlier records
    // finish on their original local key, but revoke permission to write now.
    const stopped = deferReset ? this._enqueue(reset) : reset();
    this._rankCache = null;
    this._change({ status: "error", authenticated: false, loginRequired: false, uid: null, nickname: "",
      online: 0, training: 0, total: 0, progress: null, loadout: null, sync: "error", progressSync: "error",
      message: "B站账号已变化，已停止同步。请重新同步身份。" });
    return stopped;
  }
  // Only an explicit menu retry may repeat a failed baseline read.
  retrySync() {
    return this.state.status === "error" && this.state.authenticated ? this.authorize() : this.flush();
  }
  authorize() {
    if (!this.isToy) return Promise.resolve(this.state);
    if (this._authorization) return this._authorization;
    // Invoke the SDK in the user-action turn when prepare() already completed.
    let profile;
    if (this._prepared) {
      try { profile = Promise.resolve(this._sdk.getUserProfile()); } catch (error) { profile = Promise.reject(error); }
      profile.catch(() => {});
    }
    this._rankCache = null;
    this._change({ status: "authorizing", missingContext: false, authenticated: false, loginRequired: false, uid: null, nickname: "", online: 0, training: 0, total: 0,
      progress: null, loadout: null, progressSync: "loading", message: "正在读取 Toy 身份与成长云档…" });
    this._authorization = this._enqueue(async () => {
      let stage = "Toy 授权", player, rank;
      try {
        if (!this._prepared) await this.prepare();
        if (!this._prepared) throw Error("SDK unavailable");
        const user = await (profile ?? this._sdk.getUserProfile());
        if (!user || typeof user.nickname !== "string" || !user.nickname.trim()) throw Error("invalid profile");
        const uid = profileUID(user);
        const openId = profileOpenID(user);
        if (!uid) throw Error("toy id not available");
        const previous = this._identity;
        const cloudIdentity = openId ?? uid;
        const retained = cloudIdentity && previous?.openId === cloudIdentity ? this._own : { online: 0, training: 0 };
        if (previous?.openId !== cloudIdentity) this.progress.reset();
        this._identity = { uid, openId: cloudIdentity };
        this._own = retained;
        this._cloud = new Map();
        this._score = null;
        this._needsScore = true;
        this._rankCache = null;
        this._warning = !this._storage ? "浏览器存储不可用，未同步击杀仅在当前页面保留。"
          : !cloudIdentity ? "平台未提供稳定用户标识，未同步击杀仅在当前页面保留。" : "";
        this._retryAfter = 0;
        player = { authenticated: true, loginRequired: false, uid, nickname: user.nickname };
        await this._componentID();
        stage = "云档读取";
        await this._accountLock(async () => {
          const data = await this._requestAs(this._identity, () => this._sdk.getCloudStorage(), { restoring: true });
          // Verify after the last read before installing either result.
          if (this._scoreWritable) rank = await this._readPersonalRank(this._identity);
          else await this._verifyOwner(this._identity);
          this._cloud = cloudComponents(data);
          this.progress.open({ identity: cloudIdentity, component: this._component, data });
          this._own = merge(this._cloud.get(CLOUD_PREFIX + this._component) ?? { online: 0, training: 0 }, this._readLocal());
          this._totals();
          try { this._persist(); } catch { this._warning = "本地保存失败，未同步击杀仅在当前页面保留。"; }
        });
        // Restore the actual board high-water mark, including a component upload whose score submission failed.
        stage = "个人榜位读取";
        if (rank?.error) throw rank.error;
        this._score = rank ? this._rankScore(rank.mine) : 0;
        this._needsScore = this._scoreWritable && this._totals().online + this._totals().training > this._score;
        this._showCounts({ ...player, status: "ready", sync: this._writable ? (this._pending() ? "pending" : "synced") : "readonly",
          message: this._writable ? this._warning : "当前 Toy 环境只读，不能保存击杀或提交排行榜。" });
      } catch (error) {
        if (error instanceof ChangedAccount) {
          this._stopForAccountChange();
          return this.state;
        }
        if (stage === "Toy 授权") {
          player = null;
          this._identity = null;
          this._own = { online: 0, training: 0 };
          this._cloud = new Map();
          this.progress.reset();
          this._rankCache = null;
        }
        // A failed rank read must not discard a successfully loaded ledger or its authenticated identity.
        const ready = stage === "个人榜位读取";
        const missingContext = String(error?.message || "").includes("toy id not available") &&
          this._window?.location?.pathname?.startsWith("/toy/preview/") === true;
        const failure = { ...player, status: ready ? "ready" : "error", missingContext,
          loginRequired: !missingContext && stage === "Toy 授权" && requiresLogin(error), sync: "error",
          message: errorText(stage, error) + (!ready && player ? " 云档尚未就绪，击杀暂不计入排行榜；成长以本地试玩保存，可在恢复后选择导入。" : "") };
        if (ready) this._showCounts(failure);
        else this._change(failure);
      }
      return this.state;
    }).finally(() => { this._authorization = null; });
    return this._authorization;
  }
  _killsPending() {
    return !equal(this._own, this._cloud.get(CLOUD_PREFIX + this._component) ?? { online: 0, training: 0 });
  }
  _pending() {
    return this._killsPending() || this._needsScore || this.progress.pending();
  }
  _progressOperation(operation) {
    if (this.state.status !== "ready" || !this.progress.ready) return Promise.resolve(false);
    const identity = this._identity;
    return this._enqueue(async () => {
      if (this._identity !== identity) return false;
      try {
        await this._accountLock(() => operation(this.progress));
        const sync = !this._writable ? "readonly" : this._pending() ? "pending" : "synced";
        this._showCounts({ sync, message: this.progress.warning || this._warning });
        return true;
      } catch (error) {
        this._change({ sync: "error", progressSync: "error", message: errorText("成长存档保存", error) });
        return false;
      }
    });
  }
  recordProgress(delta) { return this._progressOperation(store => store.record(delta)); }
  recordUnlocks(unlocks) { return this._progressOperation(store => store.recordUnlocks(unlocks)); }
  archiveRecoveredUnlocks() {
    if (this.state.status !== "ready" || !this.progress.ready || !this._writable) return Promise.resolve(false);
    return this._progressOperation(store => store.archiveRecoveredUnlocks());
  }
  saveLoadout(value) { return this._progressOperation(store => store.saveLoadout(value)); }
  importLegacy(value) { return this._progressOperation(store => store.importLegacy(value)); }
  _rankScore(mine) {
    if (!mine || typeof mine.ranked !== "boolean") throw Error("invalid rank");
    if (!mine.ranked) return 0;
    if (!Number.isInteger(mine.score) || mine.score < 0 || mine.score > MAX_SCORE) throw Error("invalid score");
    return mine.score;
  }
  record(mode, delta) {
    if (this.state.status !== "ready" || !["online", "training"].includes(mode) || !Number.isSafeInteger(delta) || delta <= 0) return Promise.resolve(false);
    const identity = this._identity;
    return this._enqueue(async () => {
      if (this._identity !== identity) return false;
      try {
        return await this._accountLock(() => {
          this._own = this._readLocal();
          const next = { ...this._own, [mode]: this._own[mode] + delta };
          this._totals(next);
          this._own = next;
          let failure = "";
          try { this._persist(); } catch (error) { failure = errorText("本地保存", error); }
          this._showCounts({ sync: failure ? "error" : this._writable ? "pending" : "readonly",
            message: failure || (this._writable ? this._warning : "当前 Toy 环境只读，不能保存击杀或提交排行榜。") });
          return true;
        });
      } catch (error) {
        this._change({ sync: "error", message: errorText("击杀累计", error) });
        return false;
      }
    });
  }
  flush() {
    // Only adjacent requests cover the same records. A later settlement
    // must wait for any kills or progress queued during the previous save.
    if (this._flushRequest?.tail === this._queue) return this._flushRequest.promise;
    if (Date.now() < this._retryAfter) return Promise.resolve(this.state);
    if (this.state.status !== "ready") return Promise.resolve(this.state);
    const identity = this._identity;
    const promise = this._enqueue(async () => {
      if (!this._owns(identity) || Date.now() < this._retryAfter) return this.state;
      if (!this._writable) {
        this._change({ sync: "readonly", message: "当前 Toy 环境只读，不能保存击杀或提交排行榜。" });
        return this.state;
      }
      let stage = "云档读取";
      try {
        await this._accountLock(async () => {
          this._own = this._readLocal();
          if (!this._pending()) return;
          this._change({ sync: "syncing", message: "正在同步成长云档与战绩…" });
          const data = await this._readCloudForSync(identity);
          this._cloud = cloudComponents(data);
          this.progress.mergeCloud(data);
          this.progress.mergeLocal();
          const key = CLOUD_PREFIX + this._component;
          this._own = merge(this._own, this._cloud.get(key) ?? { online: 0, training: 0 });
          try { this._persist(); } catch { this._warning = "本地保存失败，未同步击杀仅在当前页面保留。"; }
          const writes = this.progress.writes();
          if (this._killsPending()) writes[key] = JSON.stringify(this._own);
          if (Object.keys(writes).length) {
            stage = "云档保存";
            await this._requestAs(identity, () => this._sdk.setCloudStorage(writes));
            this._needsScore = this._scoreWritable;
            stage = "云档汇总读取";
            const confirmedData = await this._readCloudForSync(identity);
            this._cloud = cloudComponents(confirmedData);
            this.progress.mergeCloud(confirmedData);
            if (this.progress.pending()) throw Error("growth write not confirmed");
            this.progress.persist();
            const confirmed = this._cloud.get(key);
            if (writes[key] && (!confirmed || confirmed.online < this._own.online || confirmed.training < this._own.training)) throw Error("cloud write not confirmed");
            if (writes[key]) this._unsavedKills.delete(this._localKey());
            if (confirmed) this._own = merge(this._own, confirmed);
          }
          const { online, training } = this._totals();
          const total = online + training;
          if (this._scoreWritable && (this._score === null || total > this._score)) {
            this._needsScore = true;
            stage = "个人榜位读取";
            const { mine, error } = await this._readPersonalRank(identity);
            if (error) throw error;
            this._score = Math.max(this._score ?? 0, this._rankScore(mine));
            if (total > this._score) {
              stage = total > MAX_SCORE ? "排行榜提交（累计击杀超出平台上限 16777215）" : "排行榜提交";
              if (total > MAX_SCORE) throw Error("score exceeds platform range");
              await this._requestAs(identity, () => this._sdk.submitScore({ board: 1, score: total }));
              this._score = total;
            }
          }
          this._needsScore = false;
          this._rankCache = null;
          this._showCounts({ sync: "synced", message: this.progress.warning || this._warning || (!this._scoreWritable ? "成长云档已保存；当前环境不支持提交排行榜。" : "") });
        });
      } catch (error) {
        if (!this._owns(identity)) return this.state;
        if (error instanceof ChangedAccount) {
          this._stopForAccountChange();
          return this.state;
        }
        if (Number(error?.code ?? error?.errorCode) === 307044) this._retryAfter = Date.now() + 30000;
        this._showCounts({ sync: "error", message: errorText(stage, error) });
      }
      return this.state;
    }).finally(() => {
      if (this._flushRequest?.promise === promise) this._flushRequest = null;
    });
    this._flushRequest = { tail: this._queue, promise };
    return promise;
  }
  ranks({ refresh = false } = {}) {
    if (!refresh && this._rankCache) return Promise.resolve(this._rankCache);
    if (this._rankRequest) return this._rankRequest;
    const identity = this._identity;
    const authorized = this.state.authenticated;
    const current = () => identity === this._identity && authorized === this.state.authenticated;
    this._rankRequest = (async () => {
      await this.prepare();
      try {
        if (!this._prepared) throw Error("SDK unavailable");
        const list = await this._sdk.getRankList({ board: 1, period: "all", limit: 20 });
        if (!Array.isArray(list) || !list.every((entry) => Number.isInteger(entry.rank) && entry.rank > 0 &&
          Number.isInteger(entry.score) && typeof entry.nickname === "string" && typeof entry.avatar === "string")) throw Error("invalid rank list");
        if (!current()) throw new ChangedAccount();
        const { mine, error } = authorized ? await this._readPersonalRank(identity) : { mine: null };
        if (error) throw error;
        if (mine) this._rankScore(mine);
        const result = { list, mine };
        if (!current()) throw new ChangedAccount();
        this._rankCache = result;
        return result;
      } catch (error) {
        if (!current()) throw Error("账号已切换，请重新读取排行榜。");
        if (error instanceof ChangedAccount) {
          await this._stopForAccountChange({ deferReset: true });
          throw Error("账号已切换，请重新读取排行榜。");
        }
        this._change({ message: errorText("排行榜读取", error) });
        throw Error(this.state.message);
      }
    })().finally(() => { this._rankRequest = null; });
    return this._rankRequest;
  }
}
