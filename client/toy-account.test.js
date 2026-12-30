import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { ToyAccount } from "./toy-account.js";
import { emptyProfile } from "./progress-ledger.js";

if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

function storage() {
  const values = new Map();
  return {
    values,
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
  };
}
function locks() {
  const queues = new Map();
  return {
    request(name, options, operation) {
      const current = (queues.get(name) ?? Promise.resolve()).then(operation);
      queues.set(name, current.catch(() => {}));
      return current;
    },
  };
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
function platform() {
  const users = new Map();
  const calls = { profiles: 0, reads: 0, writes: [], scores: [], lists: 0, mine: 0 };
  const faults = { read: null, write: null, score: null, rank: null, mine: null };
  function user(id) {
    if (!users.has(id)) users.set(id, { cloud: {}, score: 0 });
    return users.get(id);
  }
  function sdk(id = "first", { openId = true, writable = true } = {}) {
    const service = {
      id,
      async isSupport() { return writable; },
      async getUserProfile() {
        calls.profiles++;
        return { nickname: "相同昵称", avatar: "", ...(openId ? { toyOpenId: service.id } : {}) };
      },
      async getCloudStorage() {
        calls.reads++;
        if (faults.read) throw faults.read;
        return { ...user(service.id).cloud };
      },
      async setCloudStorage(items) {
        calls.writes.push({ id: service.id, items: { ...items } });
        if (faults.write) throw faults.write;
        if (service.beforeWrite) await service.beforeWrite();
        Object.assign(user(service.id).cloud, items);
      },
      async submitScore({ board, score }) {
        assert.equal(board, 1);
        calls.scores.push({ id: service.id, score });
        if (faults.score) throw faults.score;
        user(service.id).score = Math.max(user(service.id).score, score);
      },
      async getMyRank() {
        calls.mine++;
        if (faults.mine) throw faults.mine;
        const score = user(service.id).score;
        return { ranked: score > 0, rank: score > 0 ? 1 : 0, score };
      },
      async getRankList() {
        calls.lists++;
        if (faults.rank) throw faults.rank;
        return [...users.values()].filter((entry) => entry.score > 0)
          .map((entry, i) => ({ rank: i + 1, score: entry.score, nickname: "玩家", avatar: "" }));
      },
    };
    return service;
  }
  return { sdk, user, calls, faults };
}
function account(service, options = {}) {
  return new ToyAccount({ sdk: service, storage: storage(), locks: locks(), ...options });
}

test("numeric profile fields cannot replace the Toy-scoped OpenID", async () => {
  const toy = platform(), service = toy.sdk();
  service.getUserProfile = async () => ({ nickname: "相同昵称", uid: 8848 });
  const ledger = account(service);
  await ledger.authorize();
  assert.equal(ledger.state.authenticated, false);
  assert.equal(ledger.identityKey, null);
  assert.equal(ledger.uid, null);
  assert.equal(ledger.state.uid, null);
  assert.equal(ledger.onlineIdentityKey, null);
});

test("SDK Toy OpenID is accepted as the online UID when no numeric UID is exposed", async () => {
  const toy = platform(), ledger = account(toy.sdk("toy-open-id-only"));
  await ledger.authorize();
  assert.equal(ledger.state.authenticated, true);
  assert.equal(ledger.identityKey, "toy-open-id-only");
  assert.equal(ledger.uid, "toy-open-id-only");
  assert.equal(ledger.onlineIdentityKey, "toy-open-id-only");
});

test("optional numeric fields cannot override the SDK Toy OpenID", async () => {
  const toy = platform(), service = toy.sdk("toy-open-id-fallback");
  service.getUserProfile = async () => ({ nickname: "相同昵称", uid: "", toyOpenId: service.id });
  const ledger = account(service);
  await ledger.authorize();
  assert.equal(ledger.onlineIdentityKey, "toy-open-id-fallback");
});

test("standalone pages have no online identity and never trust URL values", () => {
  const first = new ToyAccount({
    window: { location: { href: "https://example.test/?uid=attacker&name=spoof" } },
    document: { referrer: "" },
  });
  assert.equal(first.onlineIdentityKey, null);
  assert.equal(first.playerName, "干员");
});

test("native growth, loadout, explicit legacy import and leaderboard kills share one verified cloud batch", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  await ledger.authorize();
  const delta = emptyProfile(); delta.xp = 800; delta.matches = delta.wins = 1;
  delta.kills = delta.weapons.ar.kills = 2; delta.weapons.ar.headshots = 1;
  const legacy = emptyProfile(); legacy.xp = 400; legacy.kills = legacy.weapons.pistol.kills = 3;
  const reads = toy.calls.reads;
  await ledger.recordProgress(delta); await ledger.record("training", 2);
  await ledger.importLegacy(legacy);
  await ledger.saveLoadout({ primary: "smg", builds: { ar: { optic: "irons" } } });
  assert.equal(toy.calls.reads, reads); assert.equal(toy.calls.writes.length, 0, "kills never send individual SDK writes");
  await ledger.flush();
  assert.equal(toy.calls.writes.length, 1);
  assert.equal(Object.keys(toy.calls.writes[0].items).length, 4);
  const anotherDevice = account(toy.sdk()); await anotherDevice.authorize();
  assert.equal(anotherDevice.state.progress.xp, 1200);
  assert.equal(anotherDevice.state.progress.kills, 5);
  assert.equal(anotherDevice.state.progress.weapons.ar.headshots, 1);
  assert.equal(anotherDevice.state.loadout.primary, "smg");
  assert.equal(toy.user("first").score, 2, "legacy/anonymous growth never retroactively enters the leaderboard");
});

test("growth remains account-scoped and durable after a failed or unconfirmed cloud write", async () => {
  for (const unconfirmed of [false, true]) {
    const toy = platform(), disk = storage(), service = toy.sdk();
    const ledger = account(service, { storage: disk }); await ledger.authorize();
    const delta = emptyProfile(); delta.kills = delta.weapons.shotgun.kills = 4;
    await ledger.recordProgress(delta);
    if (unconfirmed) service.setCloudStorage = async () => {};
    else toy.faults.write = { code: 307043 };
    await ledger.flush();
    assert.equal(ledger.state.sync, "error"); assert.equal(ledger.state.progressSync, "pending");
    const anotherUser = account(toy.sdk("second"), { storage: disk }); await anotherUser.authorize();
    assert.equal(anotherUser.state.progress.kills, 0);
    toy.faults.write = null;
    const recovered = account(toy.sdk(), { storage: disk }); await recovered.authorize();
    assert.equal(recovered.state.progress.kills, 4);
    await recovered.flush(); assert.equal(recovered.state.progressSync, "synced");
    const remote = account(toy.sdk()); await remote.authorize(); assert.equal(remote.state.progress.kills, 4);
  }
});

test("cloud growth can save when score submission is unsupported", async () => {
  const toy = platform(), service = toy.sdk();
  service.isSupport = async name => name !== "submitScore";
  const ledger = account(service); await ledger.authorize();
  const delta = emptyProfile(); delta.xp = 350;
  await ledger.recordProgress(delta); await ledger.flush();
  assert.equal(ledger.state.progressSync, "synced"); assert.equal(toy.calls.writes.length, 1);
  assert.equal(toy.calls.scores.length, 0);
  const remote = account(toy.sdk()); await remote.authorize(); assert.equal(remote.state.progress.xp, 350);
});

// Assertions target durable totals and visible failure states, not SDK argument forwarding.
test("anonymous play and invalid deltas never enter an authenticated ledger", async () => {
  const toy = platform();
  const ledger = account(toy.sdk());
  await ledger.prepare();
  assert.equal(toy.calls.profiles, 0);
  assert.equal(await ledger.record("training", 20), false);
  await ledger.flush();
  assert.equal(toy.calls.writes.length, 0);
  const activation = ledger.authorize();
  assert.equal(ledger.authorize(), activation, "concurrent requests share one login");
  await activation;
  assert.equal(toy.calls.profiles, 2, "authorize and verify the owner of the returned baseline");
  assert.equal(toy.calls.reads, 1);
  for (const [mode, delta] of [["training", 0], ["online", -1], ["training", 1.5], ["other", 3]]) {
    assert.equal(await ledger.record(mode, delta), false);
  }
  await ledger.record("online", 3);
  await ledger.record("training", 2);
  await ledger.flush();
  assert.deepEqual([ledger.state.online, ledger.state.training, ledger.state.total], [3, 2, 5]);
  assert.equal(toy.user("first").score, 5);
});

test("repeated flush and reload replay absolute components without multiplying kills", async () => {
  const toy = platform(), disk = storage(), mutex = locks();
  const first = account(toy.sdk(), { storage: disk, locks: mutex });
  await first.authorize();
  await first.record("training", 7);
  await first.flush();
  const writes = toy.calls.writes.length, scores = toy.calls.scores.length, reads = toy.calls.reads;
  await Promise.all([first.flush(), first.flush(), first.flush()]);
  assert.deepEqual([toy.calls.writes.length, toy.calls.scores.length, toy.calls.reads], [writes, scores, reads]);
  const reloaded = account(toy.sdk(), { storage: disk, locks: mutex });
  await reloaded.authorize();
  await reloaded.flush();
  assert.equal(reloaded.state.total, 7);
  assert.equal(toy.user("first").score, 7);
  assert.equal(toy.calls.scores.length, scores);
  assert.equal(toy.calls.writes.length, writes);
});

test("pending counts are isolated by open ID even when SDK nicknames are identical", async () => {
  const toy = platform(), disk = storage();
  const service = toy.sdk("first"), ledger = account(service, { storage: disk });
  await ledger.authorize();
  await ledger.record("online", 9);
  service.id = "second";
  await ledger.authorize();
  assert.equal(ledger.state.total, 0);
  await ledger.record("training", 2);
  await ledger.flush();
  assert.equal(toy.user("second").score, 2);
  assert.equal(toy.user("first").score, 0);
  service.id = "first";
  await ledger.authorize();
  assert.deepEqual([ledger.state.online, ledger.state.training], [9, 0]);
  await ledger.flush();
  assert.equal(toy.user("first").score, 9);
});

test("a profile without Toy OpenID cannot start or record account progress", async () => {
  const toy = platform(), disk = storage();
  const first = account(toy.sdk("first", { openId: false }), { storage: disk });
  await first.authorize();
  assert.equal(first.state.authenticated, false);
  assert.equal(first.state.loginRequired, true);
  assert.equal(first.onlineIdentityKey, null);
  assert.equal(await first.record("online", 8), false);
  assert.equal(disk.values.size, 0);
  assert.equal(toy.calls.reads, 0);
  assert.equal(toy.calls.writes.length, 0);
  assert.match(first.state.message, /正式 B站 Toy 页面/);
});

test("different devices add independent mode components and never overwrite each other's keys", async () => {
  const toy = platform();
  const a = account(toy.sdk()), b = account(toy.sdk());
  await Promise.all([a.authorize(), b.authorize()]);
  await a.record("online", 4);
  await a.flush();
  await b.record("training", 6);
  await b.flush();
  assert.equal(Object.keys(toy.user("first").cloud).length, 2);
  assert.equal(toy.user("first").score, 10);
  assert.deepEqual([b.state.online, b.state.training], [4, 6]);
  assert.equal(Object.keys(toy.calls.writes[0].items).length, 1);
  assert.equal(Object.keys(toy.calls.writes[1].items).length, 1);
  assert.notEqual(Object.keys(toy.calls.writes[0].items)[0], Object.keys(toy.calls.writes[1].items)[0]);
});

test("same-browser Web Locks merge the latest durable component before concurrent records and flushes", async () => {
  const toy = platform(), disk = storage(), mutex = locks();
  const a = account(toy.sdk(), { storage: disk, locks: mutex });
  const b = account(toy.sdk(), { storage: disk, locks: mutex });
  await Promise.all([a.authorize(), b.authorize()]);
  await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).record(i % 3 ? "training" : "online", 1)));
  await Promise.all([a.flush(), b.flush()]);
  assert.equal(toy.user("first").score, 20);
  assert.equal(Object.keys(toy.user("first").cloud).length, 1);
  assert.equal(toy.calls.scores.length, 1, "the second tab must observe the already-submitted absolute total");
  const own = JSON.parse(Object.values(toy.user("first").cloud)[0]);
  assert.deepEqual(own, { online: 7, training: 13 });
});

test("records arriving during an in-flight flush survive for the next explicit flush", async () => {
  const toy = platform(), service = toy.sdk(), ledger = account(service);
  await ledger.authorize();
  await ledger.record("online", 2);
  const entered = deferred(), release = deferred();
  service.beforeWrite = async () => { entered.resolve(); await release.promise; };
  const firstFlush = ledger.flush();
  await entered.promise;
  const nextRecord = ledger.record("training", 3);
  release.resolve();
  await Promise.all([firstFlush, nextRecord]);
  assert.equal(ledger.state.total, 5);
  assert.equal(ledger.state.sync, "pending");
  assert.equal(toy.user("first").score, 2);
  service.beforeWrite = null;
  await ledger.flush();
  assert.equal(toy.user("first").score, 5);
  assert.equal(toy.calls.scores.at(-1).score, 5);
});

test("a second flush covers kills and XP queued during an upload, coalescing only adjacent requests", async () => {
  const toy = platform(), service = toy.sdk(), ledger = account(service);
  await ledger.authorize();
  await ledger.record("online", 1);
  const entered = deferred(), release = deferred();
  service.beforeWrite = async () => { entered.resolve(); await release.promise; };
  const first = ledger.flush();
  await entered.promise;
  assert.equal(ledger.flush(), first);
  const kill = ledger.record("online", 1);
  const award = ledger.recordProgress({ ...emptyProfile(), xp: 800, matches: 1 });
  const second = ledger.flush();
  assert.equal(ledger.flush(), second);
  release.resolve();
  await first;
  assert.equal(ledger.flush(), second, "completion of the first upload must not clear the queued flush");
  await second;
  assert.equal(await kill, true);
  assert.equal(await award, true);
  assert.equal(ledger.state.sync, "synced");
  assert.deepEqual(toy.calls.scores.map(entry => entry.score), [1, 2]);
  const fresh = account(toy.sdk());
  await fresh.authorize();
  assert.equal(fresh.state.total, 2);
  assert.equal(fresh.state.progress.xp, 800);
});

test("a queued flush respects a rate limit returned by the previous upload", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  await ledger.authorize();
  await ledger.record("online", 1);
  toy.faults.write = { code: 307044 };
  const first = ledger.flush();
  const kill = ledger.record("training", 3);
  const second = ledger.flush();
  await Promise.all([first, kill, second]);
  assert.equal(toy.calls.writes.length, 1);
  assert.equal(ledger.state.total, 4);
  assert.equal(ledger.state.sync, "pending");
  assert.equal(toy.calls.scores.length, 0);
});

test("an account change during confirmation invalidates queued records and their flush", async () => {
  const toy = platform(), service = toy.sdk("A"), ledger = account(service);
  await ledger.authorize();
  await ledger.record("online", 1);
  const read = service.getCloudStorage;
  service.getCloudStorage = async () => {
    if (toy.calls.writes.length) service.id = "B";
    return read();
  };
  const first = ledger.flush();
  const kill = ledger.record("training", 3);
  const second = ledger.flush();
  await Promise.all([first, second]);
  assert.equal(await kill, false);
  assert.equal(ledger.onlineIdentityKey, null);
  assert.equal(toy.calls.writes.length, 1);
  assert.deepEqual(toy.user("B"), { cloud: {}, score: 0 });
  await ledger.authorize();
  assert.equal(ledger.onlineIdentityKey, "B");
  assert.equal(ledger.state.total, 0);
});

test("failed cloud writes retain durable pending counts for an explicit retry or page reload", async () => {
  const toy = platform(), disk = storage(), ledger = account(toy.sdk(), { storage: disk });
  await ledger.authorize();
  await ledger.record("online", 11);
  toy.faults.write = { code: 307043, message: "private payload must not be exposed" };
  await ledger.flush();
  assert.equal(ledger.state.sync, "error");
  assert.match(ledger.state.message, /307043/);
  assert.doesNotMatch(ledger.state.message, /private payload/);
  assert.equal(ledger.state.total, 11);
  assert.equal(toy.calls.writes.length, 1);
  assert.equal(toy.calls.scores.length, 0);
  toy.faults.write = null;
  const recovered = account(toy.sdk(), { storage: disk });
  await recovered.authorize();
  assert.equal(recovered.state.online, 11);
  await recovered.flush();
  assert.equal(toy.user("first").score, 11);
});

test("score failure after successful cloud write retries the absolute score without rewriting or recounting", async () => {
  const toy = platform(), disk = storage(), ledger = account(toy.sdk(), { storage: disk });
  await ledger.authorize();
  await ledger.record("training", 5);
  toy.faults.score = { code: 500 };
  await ledger.flush();
  assert.equal(ledger.state.sync, "error");
  assert.equal(toy.calls.writes.length, 1);
  assert.equal(ledger.state.total, 5);
  toy.faults.score = null;
  const recovered = account(toy.sdk(), { storage: disk });
  await recovered.authorize();
  await recovered.flush();
  assert.equal(toy.calls.writes.length, 1);
  assert.equal(toy.user("first").score, 5);
  assert.equal(recovered.state.total, 5);
});

test("307044 retains pending data and blocks an immediate follow-up retry", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  await ledger.authorize();
  await ledger.record("online", 3);
  toy.faults.write = { code: 307044 };
  await ledger.flush();
  await ledger.flush();
  assert.equal(toy.calls.writes.length, 1);
  assert.equal(ledger.state.sync, "error");
  assert.equal(ledger.state.total, 3);
  assert.match(ledger.state.message, /307044/);
});

test("preview capability denial is ready and visibly read-only, with no cloud or score writes", async () => {
  const toy = platform(), ledger = account(toy.sdk("first", { writable: false }));
  await ledger.authorize();
  assert.equal(ledger.state.status, "ready");
  assert.equal(ledger.state.authenticated, true);
  await ledger.record("training", 4);
  await ledger.flush();
  assert.equal(ledger.state.total, 4);
  assert.equal(ledger.state.sync, "readonly");
  assert.match(ledger.state.message, /只读/);
  assert.equal(toy.calls.writes.length, 0);
  assert.equal(toy.calls.scores.length, 0);
});

test("cloud baseline failure preserves the real SDK nickname but refuses to attribute kills", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  toy.faults.read = { code: 503 };
  await ledger.authorize();
  assert.equal(ledger.state.authenticated, true);
  assert.equal(ledger.state.nickname, "相同昵称");
  assert.equal(ledger.state.status, "error");
  assert.equal(await ledger.record("training", 10), false);
  await ledger.flush();
  assert.equal(toy.calls.writes.length, 0);
  toy.faults.read = null;
  await ledger.authorize();
  assert.equal(ledger.state.status, "ready");
  assert.equal(ledger.state.total, 0);
});

test("personal rank read failure does not discard loaded kills or authenticated nickname", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  toy.faults.mine = { code: 503 };
  await ledger.authorize();
  assert.equal(ledger.state.status, "ready");
  assert.equal(ledger.state.nickname, "相同昵称");
  assert.equal(ledger.state.sync, "error");
  await ledger.record("training", 2);
  toy.faults.mine = null;
  await ledger.flush();
  assert.equal(toy.user("first").score, 2);
});

test("anonymous ranks cache until explicit refresh, and read errors are not fabricated empty rankings", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  toy.user("first").score = 7;
  const initial = await ledger.ranks();
  assert.equal(initial.list[0].score, 7);
  assert.equal(initial.mine, null);
  assert.equal(toy.calls.profiles, 0);
  assert.equal(toy.calls.mine, 0);
  await ledger.ranks();
  assert.equal(toy.calls.lists, 1);
  toy.faults.rank = { code: 503 };
  await assert.rejects(ledger.ranks({ refresh: true }), /排行榜读取失败/);
  assert.match(ledger.state.message, /503/);
  toy.faults.rank = null;
  toy.user("first").score = 9;
  const refreshed = await ledger.ranks({ refresh: true });
  assert.equal(refreshed.list[0].score, 9);
  assert.equal(toy.calls.lists, 3);
});

test("unrelated pages remain anonymous and never load the SDK or request authorization", async () => {
  const ledger = new ToyAccount({ storage: storage(), window: { location: { href: "https://example.com/toy/" } },
    document: { referrer: "", createElement() { assert.fail("must not inject the Toy SDK outside Toy"); } } });
  await ledger.prepare();
  await ledger.authorize();
  assert.equal(ledger.isToy, false);
  assert.equal(ledger.playerName, "干员");
  assert.equal(ledger.state.status, "anonymous");
  assert.equal(ledger.state.sync, "idle", "standalone gameplay must not produce a Toy authorization error");
  assert.equal(ledger.state.authenticated, false);
  assert.equal(await ledger.record("online", 1), false);
});

test("a full cloud key quota never triggers automatic removal of another component", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  for (let i = 0; i < 128; i++) toy.user("first").cloud[`gh_kills_v1_device_${i}`] = JSON.stringify({ online: 1, training: 0 });
  const original = { ...toy.user("first").cloud };
  await ledger.authorize();
  await ledger.record("training", 2);
  toy.faults.write = { code: 128 };
  await ledger.flush();
  assert.equal(ledger.state.sync, "error");
  assert.equal(ledger.state.total, 130);
  assert.deepEqual(toy.user("first").cloud, original);
  assert.equal(toy.calls.scores.length, 0);
});

test("SDK load failure leaves anonymous play available without requesting a profile", async () => {
  const document = {
    referrer: "",
    createElement() { return { remove() {} }; },
    head: { appendChild(script) { queueMicrotask(() => script.onerror()); } },
  };
  const ledger = new ToyAccount({ storage: storage(), document,
    window: { location: { href: "https://www.bilibilitoy.com/game" } } });
  await ledger.prepare();
  assert.equal(ledger.state.status, "anonymous");
  assert.equal(ledger.state.authenticated, false);
  assert.equal(ledger.state.sync, "error");
  assert.equal(await ledger.record("training", 3), false);
});

test("malformed existing components block writes instead of silently deleting historical kills", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  toy.user("first").cloud.gh_kills_v1_other = "not valid JSON";
  await ledger.authorize();
  assert.equal(ledger.state.status, "error");
  assert.equal(ledger.state.authenticated, true);
  assert.equal(await ledger.record("online", 3), false);
  await ledger.flush();
  assert.equal(toy.calls.writes.length, 0);
  assert.equal(toy.user("first").cloud.gh_kills_v1_other, "not valid JSON");
});

test("unavailable browser storage keeps in-page pending kills and reports the durability limitation", async () => {
  const toy = platform();
  const ledger = account(toy.sdk(), { storage: { getItem() { throw Error("denied"); }, setItem() { throw Error("denied"); } } });
  await ledger.authorize();
  assert.equal(ledger.state.status, "ready");
  assert.match(ledger.state.message, /当前页面/);
  await ledger.record("training", 4);
  await ledger.flush();
  assert.equal(ledger.state.total, 4);
  assert.equal(toy.user("first").score, 4);
  assert.match(ledger.state.message, /当前页面/);
});

test("totals beyond the SDK score range remain durable and are not clamped into a misleading rank", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  await ledger.authorize();
  await ledger.record("online", 16777216);
  await ledger.flush();
  assert.equal(ledger.state.total, 16777216);
  assert.equal(ledger.state.sync, "error");
  assert.match(ledger.state.message, /16777215/);
  assert.equal(toy.calls.writes.length, 1);
  assert.equal(toy.calls.scores.length, 0);
});

test("a failed replacement authorization cannot keep attributing play to the previous Toy identity", async () => {
  const toy = platform(), service = toy.sdk(), ledger = account(service);
  await ledger.authorize();
  await ledger.record("online", 4);
  service.getUserProfile = async () => { throw { code: -101 }; };
  await ledger.authorize();
  assert.equal(ledger.state.authenticated, false);
  assert.equal(ledger.state.loginRequired, true);
  assert.equal(ledger.state.nickname, "");
  assert.equal(ledger.state.total, 0);
  assert.equal(await ledger.record("training", 2), false);
  await ledger.flush();
  assert.equal(toy.user("first").score, 0);
});

test("a refused profile permission does not masquerade as a logged-out session", async () => {
  const toy = platform(), service = toy.sdk(), ledger = account(service);
  service.getUserProfile = async () => { throw { type: "user_denied" }; };
  await ledger.authorize();
  assert.equal(ledger.state.authenticated, false);
  assert.equal(ledger.state.loginRequired, false);
  assert.match(ledger.state.message, /未授权 Toy 身份/);
});

test("string-form Bilibili logged-out codes still request login", async () => {
  const toy = platform(), service = toy.sdk(), ledger = account(service);
  service.getUserProfile = async () => { throw { code: "-101" }; };
  await ledger.authorize();
  assert.equal(ledger.state.loginRequired, true);
  assert.match(ledger.state.message, /请先登录 B站/);
});

test("guest training stays available when the online login request fails", async () => {
  const toy = platform(), sdk = toy.sdk(), ledger = account(sdk);
  sdk.getUserProfile = async () => { throw {type:"not_logged_in"}; };
  await ledger.prepare();
  assert.match(ledger.state.message, /单人训练无需登录/);
  await ledger.authorize();
  assert.match(ledger.state.message, /单人训练无需登录/);
  assert.equal(ledger.onlineIdentityKey, null);
  assert.equal(await ledger.record("training", 3), false);
  await ledger.flush();
  assert.equal(toy.calls.writes.length, 0);
});

test("switching SDK accounts before settlement cannot upload another player's pending progress", async () => {
  const toy = platform(), disk = storage(), service = toy.sdk("A");
  const first = account(service, { storage: disk });
  await first.authorize();
  const delta = emptyProfile();
  delta.xp = 1550;
  delta.kills = delta.weapons.ar.kills = 4;
  await first.recordProgress(delta);
  await first.record("online", 4);
  service.id = "B";
  await first.flush();
  assert.deepEqual(toy.user("B"), { cloud: {}, score: 0 });
  assert.equal(toy.calls.writes.length, 0);
  assert.equal(first.onlineIdentityKey, null);
  const restored = account(toy.sdk("A"), { storage: disk });
  await restored.authorize();
  assert.equal(restored.state.progress.xp, 1550);
  await restored.flush();
  assert.equal(toy.user("A").score, 4);
});

test("a failed baseline read can be retried from the profile without saving an empty profile", async () => {
  const toy = platform(), ledger = account(toy.sdk());
  const original = emptyProfile();
  original.xp = 4310;
  toy.user("first").cloud.gh_growth_v1_older = JSON.stringify({ v:1, p:original });
  toy.faults.read = { code: 503 };
  await ledger.authorize();
  toy.faults.read = null;
  await ledger.retrySync();
  assert.equal(ledger.state.progress?.xp, 4310);
  assert.equal(toy.calls.writes.length, 0);
});

test("a preview missing the work context does not suggest that logging in will restore cloud data", async () => {
  const toy = platform(), service = toy.sdk();
  service.getUserProfile = async () => { throw Error("toy id not available on host"); };
  const ledger = account(service, { window: { location: { pathname: "/toy/preview/example/index.html" } } });
  await ledger.authorize();
  assert.equal(ledger.state.missingContext, true);
  assert.equal(ledger.state.loginRequired, false);
  assert.equal(ledger.state.authenticated, false);
  await ledger.flush();
  assert.equal(toy.calls.reads, 0);
  assert.equal(toy.calls.writes.length, 0);
});

test("identity changes during baseline, write confirmation and leaderboard lookup fail closed", async () => {
  for (const stage of ["baseline", "confirmation", "score"]) {
    const toy = platform(), sdk = toy.sdk("A"), disk = storage();
    const original = sdk.getCloudStorage;
    sdk.getCloudStorage = async () => {
      if (stage === "baseline" || (stage === "confirmation" && toy.calls.writes.length)) sdk.id = "B";
      return original();
    };
    const ledger = account(sdk, { storage: disk });
    await ledger.authorize();
    if (stage !== "baseline") {
      if (stage === "score") sdk.getMyRank = async () => { sdk.id = "B"; return { ranked: false }; };
      await ledger.record("online", 8);
      await ledger.flush();
    }
    assert.equal(ledger.onlineIdentityKey, null, stage);
    assert.equal(ledger.state.sync, "error");
    assert.deepEqual(toy.user("B"), { cloud: {}, score: 0 });
    assert.equal(toy.calls.scores.length, 0);
  }
});
