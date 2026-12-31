import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareClassicTraining } from "./classic-training.js";
import { nativeScene, registerMapScene, registerModeAdapter } from "./content-adapters.js";
import { Engine } from "./engine.js";
import { mapLoader } from "./room-scene.js";
import { RoomSession } from "./room-session.js";

const tick = () => new Promise(resolve => setImmediate(resolve));
const pending = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const map = { id: "testmap", version: "1", modes: ["tdm"], clientScene: "testmap" };
const catalog = { maps: [map], modes: [{ id: "tdm", clientAdapter: "testmode" }] };
function room(patch = {}) {
  return { type: "room", mapId: map.id, mapVersion: map.version, clientScene: map.clientScene, modeId: "tdm",
    modeAdapter: "testmode", room: "A", round: 1, players: [{ id: 4, team: 0 }], host: 4, phase: "lobby", ...patch };
}
registerMapScene("testmap", { prepare: context => context.engine.mount(context) });
registerModeAdapter("testmode", { prepare: context => context.engine.mountMode(context) });

function fixture({ authorize, connect, mount, preparePresentation, getMap, engine: sharedEngine, timeout = 500 } = {}) {
  const log = [], commands = [], frames = [], errors = [];
  const net = Object.assign(new EventTarget(), {
    id: 4, writer: {}, checkSupport() {},
    async connect(hello, config) {
      this.config = config;
      log.push(hello);
      if (connect) return connect(session);
      session.event(room());
    },
    async leave() { log.push("leave"); },
    async send(value) { commands.push(value); },
  });
  const engine = sharedEngine ?? {
    ctx: { settings: { primary: "ar" }, match: {} }, log,
    mount: mount || (() => { log.push("mount"); return () => log.push("dispose-scene"); }),
    mountMode() { return () => log.push("dispose-mode"); },
    prepareDeployment() { this.deploymentRequested = true; }, cancelDeployment() { this.deploymentRequested = false; },
    enter() { this.active = true; }, exit() { this.active = false; log.push("exit"); },
    joinBuilds() {}, equipCommand() { return { type: "equip" }; }, loadoutCommand() { return { type: "equip" }; }, event() {},
    setRoom(data) { log.push("room:" + data.round); },
    snapshot(s) { log.push("snapshot:" + s.tick); this.lastSnapshot = s; this.phase = s.phase; this.roundStarted = true; },
    actor() {}, finishRound() { log.push("results"); }, pause() { log.push("paused"); },
  };
  const loading = { update() {}, begin() {}, hide() {}, finish() {}, present(fn) { frames.push(fn); } };
  const session = new RoomSession({
    net, engine, loading, timeout, preparePresentation, getMap: getMap || (() => map), config: () => ({}),
    onlineKills: { event() {}, reset() {} }, account: { playerName: "test", flush() {} },
    authorize: authorize || (() => "test-uid"),
    createUI: () => ({
      busy() {}, render() {}, error: message => errors.push(message), status() {}, clearError() {},
      isCoop: () => false, refreshRoster() {}, catalog: () => catalog,
      selection: () => ({ mapId: "testmap", modeId: "tdm", difficulty: "regular" }),
      joined: () => log.push("joined"), left: error => { if (error) errors.push(error); },
    }),
  });
  return { session, net, engine, log, commands, frames, errors };
}

const revA = "0123456789abcdef", revB = "fedcba9876543210";
const revised = (dataRevision, patch) => ({ ...catalog, maps: [{ ...map, dataRevision, ...patch }] });
function geometry(maxX, patch) {
  return { ok: true, json: async () => ({
    mapId: map.id, version: map.version, clientScene: map.clientScene,
    bounds: { minX: 0, maxX, minZ: 0, maxZ: 8 },
    colliders: [{ min: [0, -1, 0], max: [maxX, 0, 8], noMove: false, noRay: false }],
    nodes: [], ...patch,
  }) };
}
function mapFixture(t, fetcher) {
  const requests = [], mounted = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push([url.search, init.cache]);
    return fetcher(requests.length);
  });
  const state = fixture({
    getMap: mapLoader("https://api.test", "https://toy.test/play"),
    mount({ mapData }) { mounted.push(mapData.bounds.maxX); },
  });
  return { ...state, requests, mounted };
}

test("HTTP and in-page map caches distinguish changed collisions at the same scene version", async t => {
  const { session, requests, mounted, errors } = mapFixture(t, n => geometry(n));
  for (const rev of [revA, revA, revB, undefined, revA]) {
    session.ui.catalog = () => revised(rev);
    await session.join("quick");
    await session.leave();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(mounted, [1, 1, 2, 3, 1]);
  assert.deepEqual(requests, [
    ["?v=1&rev=" + revA, "force-cache"], ["?v=1&rev=" + revB, "force-cache"], ["?v=1", "force-cache"],
  ]);
});

test("fresh connection config invalidates a warm catalog and cached collisions only when the catalog changes", async t => {
  const { session, requests, mounted, errors } = mapFixture(t, n => geometry(n));
  const first = { ...revised(revA), catalogRevision: "1111111111111111" };
  const second = { ...revised(revB), catalogRevision: "2222222222222222" };
  let current, cached;
  const reads = [];
  session.config = () => ({ catalogRevision: current.catalogRevision });
  session.ui.catalog = ({ force = false } = {}) => {
    if (!cached || force) {
      reads.push(force);
      cached = current;
    }
    return cached;
  };
  for (current of [first, first, second, second]) {
    await session.join("quick");
    await session.leave();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(reads, [false, true]);
  assert.deepEqual(mounted, [1, 1, 2, 2]);
  assert.deepEqual(requests, [["?v=1&rev=" + revA, "force-cache"], ["?v=1&rev=" + revB, "force-cache"]]);
});

test("removed maps and modes refresh the picker before hello and require a new click", async () => {
  for (const [action, mapId, modeId] of [["quick", "retired", "tdm"], ["create", map.id, "blitz"]]) {
    const { session, log, errors } = fixture();
    let cached = { catalogRevision: revA, maps: [{ ...map, id: mapId, modes: [modeId] }] };
    let refreshes = 0;
    session.config = () => ({ catalogRevision: revB });
    session.ui.selection = () => ({ mapId: cached.maps[0].id, modeId: cached.maps[0].modes[0] });
    session.ui.catalog = ({ force } = {}) => {
      if (force) {
        refreshes++;
        cached = { ...catalog, catalogRevision: revB };
      }
      return cached;
    };
    await session.join(action);
    assert.equal(session.phase, "idle");
    assert.deepEqual(log, ["leave", "exit"], "never send the retired pair or silently join its replacement");
    assert.match(errors[0], /重新选择/);
    assert.deepEqual(session.ui.selection(), { mapId: map.id, modeId: "tdm" });
    await session.join(action);
    assert.equal(session.phase, "joined");
    assert.equal(log[2][action], true);
    assert.equal(refreshes, 1);
    await session.leave();
  }
});

test("a listed join ignores the retired picker choice and spends at most one refresh even on 409", async t => {
  const { session, requests, log, errors } = mapFixture(t, () => ({ status: 409 }));
  session.config = () => ({ catalogRevision: revB });
  session.ui.selection = () => ({ mapId: "retired", modeId: "blitz" });
  const reads = [];
  session.ui.catalog = ({ force = false } = {}) => {
    reads.push(force);
    return force ? { ...revised(revB), catalogRevision: revB } : revised(revA);
  };
  await session.join("listed", "A");
  assert.equal(log[0].room, "A");
  assert.equal(log[0].mapId, undefined);
  assert.deepEqual(reads, [false, true]);
  assert.deepEqual(requests, [["?v=1&rev=" + revB, "force-cache"]]);
  assert.match(errors[0], /地图数据已更新/);
});

test("a late pre-join refresh cannot connect or change the next room after cancellation", async () => {
  const { session, log, errors } = fixture();
  const delayed = pending();
  session.config = () => ({ catalogRevision: revB });
  session.ui.catalog = ({ force } = {}) => force ? delayed.promise : revised(revA);
  const first = session.join("quick");
  await tick();
  assert.deepEqual(log, []);
  await session.leave();
  session.config = () => ({});
  session.ui.catalog = () => catalog;
  await session.join("quick");
  delayed.resolve({ ...revised(revB), catalogRevision: revB });
  await first;
  assert.equal(session.phase, "joined");
  assert.equal(log.filter(entry => entry.quick).length, 1);
  assert.deepEqual(errors, []);
  await session.leave();
});

test("legacy hello rejections refresh only for a retired selection and never retry a join automatically", async () => {
  for (const [message, application, retired] of [
    ["所选地图不可用", true, true], ["所选模式不可用", true, true], ["地图不支持所选模式", true, true],
    ["所选地图不可用", false, false], ["服务器房间已满", true, false],
  ]) {
    let refreshes = 0;
    const { session, errors, log } = fixture({ connect() { throw Object.assign(Error(message), { application }); } });
    session.ui.catalog = ({ force } = {}) => {
      if (force) refreshes++;
      return catalog;
    };
    await session.join("quick");
    assert.equal(session.phase, "idle");
    assert.equal(log.filter(entry => entry.quick).length, 1);
    assert.equal(refreshes, retired ? 1 : 0);
    if (retired) assert.match(errors[0], /重新选择/);
    else assert.equal(errors[0], message);
  }
});

test("an outdated or unversioned catalog after one refresh must not mount a cached map", async t => {
  const { session, requests, mounted, errors } = mapFixture(t, n => geometry(n));
  const old = { ...revised(revA), catalogRevision: "1111111111111111" };
  session.ui.catalog = () => old;
  await session.join("quick");
  await session.leave();
  session.config = () => ({ catalogRevision: "2222222222222222" });
  for (const stale of [old, revised(revA)]) {
    let refreshes = 0;
    session.ui.catalog = ({ force } = {}) => {
      if (force) refreshes++;
      return stale;
    };
    await session.join("quick");
    assert.equal(session.phase, "idle");
    assert.equal(refreshes, 1);
    assert.match(errors.at(-1), /不匹配/);
  }
  assert.deepEqual(mounted, [1]);
  assert.equal(requests.length, 1);
});

test("a 409 refreshes the catalog once and mounts only the new revision after reconnect", async t => {
  const refresh = pending();
  const { session, requests, mounted, net, errors } = mapFixture(t, n => n === 1 ? { status: 409 } : geometry(8));
  let refreshes = 0;
  session.ui.catalog = ({ force } = {}) => {
    if (!force) return revised(revA);
    refreshes++;
    return refresh.promise;
  };
  const joining = session.join("quick");
  await tick();
  net.dispatchEvent(new Event("interrupted"));
  session.event(room());
  net.dispatchEvent(new Event("recovered"));
  refresh.resolve(revised(revB));
  await joining;
  assert.equal(refreshes, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(mounted, [8]);
  assert.deepEqual(requests, [["?v=1&rev=" + revA, "force-cache"], ["?v=1&rev=" + revB, "force-cache"]]);
  await session.leave();
});

test("a mismatched directory is refreshed before any map download and consumes the same retry as a 409", async t => {
  const { session, requests, mounted, errors } = mapFixture(t, () => ({ status: 409 }));
  let refreshes = 0;
  session.ui.catalog = ({ force } = {}) => {
    if (!force) return revised(revA, { version: "0" });
    refreshes++;
    return revised(revB);
  };
  await session.join("quick");
  assert.equal(refreshes, 1);
  assert.deepEqual(requests, [["?v=1&rev=" + revB, "force-cache"]]);
  assert.deepEqual(mounted, []);
  assert.equal(session.phase, "idle");
  assert.equal(errors.length, 1);
});

test("ordinary map errors never refresh the catalog or retry the download", async t => {
  const { session, requests, errors } = mapFixture(t, () => ({ status: 503 }));
  let refreshes = 0;
  session.ui.catalog = ({ force } = {}) => {
    if (force) refreshes++;
    return revised(revA);
  };
  await session.join("quick");
  assert.equal(refreshes, 0);
  assert.equal(requests.length, 1);
  assert.match(errors[0], /碰撞数据暂不可用/);
});

test("leaving during a catalog refresh prevents a late retry in the next room", async t => {
  const refresh = pending();
  const { session, requests, mounted, errors } = mapFixture(t, n => n === 1 ? { status: 409 } : geometry(n));
  session.ui.catalog = ({ force } = {}) => force ? refresh.promise : revised(revA);
  const first = session.join("quick");
  await tick();
  const aborted = session.scene.request;
  await session.leave();
  session.ui.catalog = () => revised(revB);
  await session.join("quick");
  refresh.resolve(revised(revA));
  await Promise.all([first, assert.rejects(aborted, { name: "AbortError" })]);
  assert.deepEqual(mounted, [2]);
  assert.deepEqual(errors, []);
  assert.equal(requests.length, 2);
  await session.leave();
});

test("a mismatched legacy scene bypasses both stale caches once, then reuses corrected data", async t => {
  const { session, requests, mounted } = mapFixture(t, n => n === 1 ? geometry(1, { clientScene: "old" }) : geometry(2));
  await session.join("quick");
  await session.leave();
  await session.join("quick");
  assert.deepEqual(requests, [["?v=1", "force-cache"], ["?v=1", "reload"]]);
  assert.deepEqual(mounted, [2, 2]);
  await session.leave();
});

test("leaving during a map request prevents a late response overwriting the next room's cache", async t => {
  const late = pending();
  const { session, requests, mounted, errors } = mapFixture(t, n => n === 1 ? late.promise : geometry(2));
  session.ui.catalog = () => revised(revA);
  const first = session.join("quick");
  await tick();
  const aborted = session.scene.request;
  await session.leave();
  await session.join("quick");
  late.resolve(geometry(1));
  await Promise.all([first, assert.rejects(aborted, { name: "AbortError" })]);
  await session.leave();
  await session.join("quick");
  assert.deepEqual(mounted, [2, 2]);
  assert.deepEqual(errors, []);
  assert.equal(requests.length, 2);
  await session.leave();
});

test("repeated broadcasts mount once with the latest roster and snapshot, acknowledge only after presentation", async () => {
  const data = pending();
  const { session, frames, commands, log } = fixture({ getMap: () => data.promise });
  const joining = session.join("quick");
  await tick();
  for (let i = 1; i <= 30; i++) {
    session.event(room({ phase: "countdown", deploying: true, round: i }));
    session.snapshot({ tick: i, phase: "countdown", players: [] });
  }
  data.resolve(map);
  await joining;
  assert.deepEqual(log.slice(1), ["mount", "room:30", "snapshot:30", "joined"]);
  assert.equal(log[0].quick, true);
  assert.equal(log[0].uid, "test-uid");
  assert.equal(frames.length, 1);
  session.event(room({ phase: "countdown", deploying: true, round: 30 }));
  assert.equal(frames.length, 1);
  assert.deepEqual(commands, [{ type: "equip" }]);
  frames[0]();
  assert.deepEqual(commands.at(-1), { type: "scene-ready", round: 30 });
  session.event({ type: "round-start" });
  session.event(room({ phase: "countdown", deploying: true, round: 31 }));
  await session.leave();
  frames.at(-1)();
  assert.equal(commands.length, 2);
  assert.equal(log.filter(x => x === "mount").length, 1);
  assert.ok(log.indexOf("dispose-mode") < log.indexOf("dispose-scene"));
});

test("cancel during auth does not connect later, double leave shares one teardown", async () => {
  const auth = pending();
  const { session, log } = fixture({ authorize: () => auth.promise });
  const joined = session.join("quick");
  const one = session.leave(), two = session.leave();
  assert.equal(one, two);
  await one;
  auth.resolve("test-uid");
  await joined;
  assert.deepEqual(log, ["leave", "exit"]);
  assert.equal(session.phase, "idle");
});

test("rejoining waits for an old decoder's cleanup without applying its stale error", async () => {
  const old = pending();
  let counter = 0;
  const { session, log, errors } = fixture({ mount: ({ engine }) => {
    engine.log.push("mount:" + ++counter);
    return counter === 1 ? old.promise : null;
  } });
  const first = session.join("create");
  await tick();
  await session.leave();
  const second = session.join("create");
  await tick();
  assert.equal(counter, 1);
  old.resolve(() => log.push("release-old"));
  await Promise.all([first, second]);
  assert.equal(session.phase, "joined");
  assert.ok(log.indexOf("release-old") < log.indexOf("mount:2"));
  assert.deepEqual(errors, []);
  await session.leave();
});

test("leaving during mode loading unwinds the map HUD before engine exit, even on immediate rejoin", async () => {
  const mode = pending();
  const { session, engine, log, errors } = fixture();
  const native = () => "native";
  let update = native, original;
  engine.enter = () => {
    original = update;
    update = () => original();
  };
  engine.exit = () => { update = original; log.push("exit"); };
  engine.mount = () => {
    const online = update;
    update = () => online();
    return () => { update = online; log.push("dispose-scene"); };
  };
  const mountMode = engine.mountMode;
  engine.mountMode = () => mode.promise;
  const first = session.join("quick");
  await tick();
  const request = session.scene.request;
  await session.leave();
  assert.deepEqual(log.slice(1), ["leave", "dispose-scene", "exit"]);
  assert.equal(update, native);

  mode.resolve(() => log.push("dispose-late-mode"));
  await Promise.all([first, assert.rejects(request, { name: "AbortError" })]);
  assert.deepEqual(log.slice(1), ["leave", "dispose-scene", "exit", "dispose-late-mode"]);
  engine.mountMode = mountMode;
  await session.join("quick");
  assert.equal(session.phase, "joined");
  assert.equal(update(), "native");
  assert.deepEqual(errors, []);
  await session.leave();
  assert.equal(update, native);
});

test("host start, listed join, final settlement and terminal recovery respect the current session", async () => {
  const { session, log, net, commands, errors } = fixture();
  await session.join("create");
  assert.equal(log[0].create, true);
  assert.equal(log[0].public, true);
  assert.deepEqual(commands, [{ type: "equip" }]);
  session.event(room({ host: 3 }));
  session.start();
  assert.equal(commands.length, 1);
  session.event(room());
  session.start();
  assert.equal(commands.at(-1).type, "start");
  session.event(room({ phase: "over" }));
  session.event(room({ phase: "over" }));
  assert.equal(log.filter(x => x === "results").length, 1);
  net.dispatchEvent(new CustomEvent("disconnected", { detail: "expired" }));
  await tick();
  assert.equal(session.phase, "idle");
  assert.deepEqual(errors, ["expired"]);
  await session.join("listed", "A", true);
  assert.deepEqual(log.find(x => x.room === "A"), { name: "test", room: "A", uid: "test-uid", sceneSync: true, primary: "ar" });
  assert.equal(session.engine.deploymentRequested, false);
  await session.leave();
});

test("host start is disabled immediately on interruption and uses the resumed roster", async () => {
  const { session, net, commands, engine } = fixture();
  let enabled;
  session.ui.render = () => { enabled = session.canStart; };
  await session.join("create");
  assert.equal(enabled, true);
  for (const host of [3, 4]) {
    net.writer = null;
    net.dispatchEvent(new Event("interrupted"));
    assert.equal(enabled, false);
    net.writer = {};
    session.event({ type: "welcome" });
    session.event(room({ host }));
    assert.equal(enabled, false);
    session.start();
    net.dispatchEvent(new Event("recovered"));
    assert.equal(enabled, host === 4);
    assert.equal(engine.deploymentRequested, undefined);
    assert.deepEqual(commands, [{ type: "equip" }]);
    session.start();
  }
  assert.deepEqual(commands, [{ type: "equip" }, { type: "start" }]);
  await session.leave();
});

test("resume stays blocked between a replacement transport and its first complete handshake", async () => {
  const { session, net, log } = fixture();
  const changes = [];
  session.ui.recovery = value => changes.push(value);
  await session.join("create");
  assert.equal(session.canResume, false);
  session.event(room({ phase: "live" }));
  assert.equal(session.canResume, true);
  net.writer = null;
  net.dispatchEvent(new Event("interrupted"));
  net.dispatchEvent(new Event("interrupted"));
  assert.ok(log.includes("paused"));
  assert.equal(session.canResume, false);
  net.writer = {};
  session.event({ type: "welcome" });
  session.event(room({ phase: "live" }));
  assert.equal(session.canResume, false);
  net.dispatchEvent(new Event("recovered"));
  assert.equal(session.canResume, true);
  net.dispatchEvent(new Event("interrupted"));
  await session.leave();
  assert.equal(session.canResume, false);
  assert.deepEqual(changes, [true, false, true, false], "also restore shared pause controls on exit");
});

test("interruption pauses a started round even if its room event is late, but leaves a waiting lobby alone", async () => {
  const { session, engine, net, log } = fixture();
  await session.join("create");
  net.dispatchEvent(new Event("interrupted"));
  assert.ok(!log.includes("paused"));
  net.dispatchEvent(new Event("recovered"));
  session.snapshot({ tick: 1, phase: "countdown", players: [] });
  engine.game = { state: "playing" };
  assert.equal(session.room.phase, "lobby");
  net.dispatchEvent(new Event("interrupted"));
  assert.equal(log.at(-1), "paused");
  await session.leave();
  assert.equal(engine.holdDeployment, false);
});

function roundFixture(current, mount) {
  const calls = [], input = { keys: new Set(), enabled: false, unlock() {} };
  const engine = new Engine(null, { runtime: {
    input, game: { state: "menu" }, player: {}, weaponBuild() {},
    devices: { effective: "gamepad", activate() { input.enabled = true; calls.push("input"); } },
    ctx: {
      settings: { primary: "ar" }, match: {}, arsenal: { slots: [] }, audio: { init() {}, music: { menu() {} } },
      hud: { show(page) { calls.push(page); }, matchStart() { calls.push("start"); },
        matchEnd() { calls.push("end"); }, count() {}, hint() {} },
    },
  } });
  Object.assign(engine, {
    enter() { this.active = true; }, exit() { this.active = false; },
    mount: () => mount?.promise, mountMode() {}, syncActors() {},
    syncLocalPlayer(me) { calls.push(me.ammo); },
  });
  const state = fixture({ engine, connect: s => s.event(current()) });
  state.net.input = () => {};
  engine.setConnection(state.net);
  let tick = 0;
  const frame = (phase, ammo = 7, scores = [0, 0]) => state.session.snapshot({
    tick: ++tick, phase, scores, remaining: 3000, players: [{ id: state.net.id, team: 0, ammo }],
  });
  return { ...state, calls, input, frame };
}

test("native co-op requests private counters and guards them independently of team rewards", async () => {
  for (const switched of ["before", "after", "never"]) {
    const { session, engine, calls, log } = roundFixture(() => room());
    const account = new EventTarget(), owner = session.onlineKills;
    owner.account = account;
    owner.event = () => assert.fail("co-op cannot earn team rewards");
    session.ui.isCoop = () => true;
    const accuracy = {}, count = {};
    engine.ctx.hud.menus = { page: "end", pages: { end: { querySelector(selector) {
      if (selector === ".e-stats > div:nth-child(5) b") return accuracy;
      if (selector === ".e-stats > div:nth-child(8) b") return count;
    } } } };
    await session.join("quick");
    assert.equal(log[0].roundStats, true);
    session.event({ type: "welcome", room: "A", id: 4 });
    session.event(room({ phase: "live" }));
    const shotStats = { shots: 5, hits: 2, head: 1 };
    session.event({ type: "round-end", winner: 0, round: 1, shotStats });
    if (switched === "before") owner.changedAccount = true;
    const final = room({ phase: "over", winner: 0, scores: [10, 0] });
    session.event(final);
    session.event(final);
    assert.deepEqual(calls, ["end"]);
    assert.equal(engine.ending.progress, undefined);
    assert.deepEqual(engine.ending.shotStats, switched === "before" ? null : shotStats);
    if (switched === "after") {
      owner.changedAccount = true;
      account.dispatchEvent(new Event("change"));
      assert.equal(engine.ending.shotStats, null);
      assert.deepEqual([accuracy.textContent, count.textContent], ["—", "—"]);
    }
    await session.leave();
  }
});

test("native results keep objective points on the board and only use earned score for XP", async () => {
  for (const [winner, score, bonus, label] of [[0, 100, 600, "胜利奖励"], [1, 0, 250, "完赛奖励"]]) {
    const { session, engine, calls } = roundFixture(() => room({ phase: "live" }));
    const credit = {}, reward = {};
    engine.ctx.hud.menus = { page: "end", pages: { end: { querySelector(selector) {
      if (selector === ".e-xp + .e-xpl span:first-child") return credit;
      if (selector === ".e-xp + .e-xpl span:last-child") return reward;
    } } } };
    const award = { gained: score + bonus };
    session.onlineKills.event = e => e.phase === "over" ? { score, award } : undefined;
    await session.join("quick");
    const over = room({ phase: "over", winner, scores: [40, 30], players: [{ id: 4, team: 0, score: 725 }] });
    session.event(over);
    session.event(over);
    assert.equal(engine.player.score, 725);
    assert.equal(engine.ending.progress, session.onlineKills);
    assert.deepEqual(engine.ending.result, { outcome: winner, award, score });
    assert.equal(credit.textContent, "计入成长的得分 +" + score);
    assert.equal(reward.textContent, label + " +" + bonus);
    assert.deepEqual(calls, ["end"]);
    await session.leave();
  }
});

test("an interrupted first round frame initializes the HUD without activating gameplay", async () => {
  for (const delayed of [false, true]) {
    const mount = delayed ? pending() : null;
    const phase = delayed ? "live" : "countdown";
    const current = () => room({ phase, deploying: !delayed });
    const { session, net, frames, commands, engine, calls, input } = roundFixture(current, mount);
    const joining = session.join("quick");
    await tick();
    net.writer = null;
    net.dispatchEvent(new Event("interrupted"));
    net.writer = {};
    session.event({ type: "welcome" });
    if (delayed) session.event(current());
    session.snapshot({ tick: 1, phase, scores: [0, 0], remaining: 3000, players: [{ id: net.id, team: 0, ammo: 7 }] });
    assert.equal(session.canResume, false);
    if (!delayed) session.event(current());
    net.dispatchEvent(new Event("recovered"));
    if (mount) {
      assert.equal(session.canResume, false);
      mount.resolve();
    }
    await joining;
    assert.equal(session.canResume, true);
    assert.deepEqual([engine.game.state, engine.ctx.match.state, input.enabled], ["paused", phase, false]);
    assert.deepEqual(calls, ["pause", "start", 7]);
    for (const present of frames) present();
    assert.deepEqual(commands.map(c => c.type), delayed ? ["equip"] : ["equip", "scene-ready"]);
    session.event({ type: "round-start" });
    session.event(room({ phase: "countdown", round: 2 }));
    session.snapshot({ tick: 2, phase: "countdown", scores: [0, 0], remaining: 3000, players: [{ id: net.id, team: 0 }] });
    assert.deepEqual([engine.game.state, input.enabled], ["playing", true], "the next round deploys normally");
    await session.leave();
  }
});

test("a missed start during results opens the resumed round once in either packet order", async () => {
  for (const snapshotFirst of [false, true]) {
    const { session, net, engine, frame, frames, calls, commands } = roundFixture(() => room({ phase: "live" }));
    await session.join("quick");
    frame("live");
    engine.pause();
    session.event({ type: "round-end", round: 1 });
    const over = room({ phase: "over", winner: 0, scores: [40, 30] });
    session.event(over);
    session.event(over);
    assert.equal(engine.game.state, "over");
    net.writer = null;
    net.dispatchEvent(new Event("interrupted"));
    net.writer = {};
    session.event({ type: "welcome", room: "A" });
    const phase = snapshotFirst ? "live" : "countdown";
    const next = () => room({ phase, round: 2, deploying: phase === "countdown" });
    if (snapshotFirst) frame(phase, 6);
    session.event(next());
    assert.equal(frames.length, 0);
    if (!snapshotFirst) frame(phase, 6);
    net.dispatchEvent(new Event("recovered"));
    session.event(next());
    for (const present of frames) present();
    session.event(room({ phase: "live", round: 2 }));
    frame("live", 5);
    assert.deepEqual([engine.game.state, engine.phase, engine.ending], ["playing", "live", null]);
    assert.deepEqual(calls, ["start", null, "input", 7, "pause", "end", "start", null, "input", 6, 5]);
    assert.deepEqual(commands.map(c => c.type), snapshotFirst ? ["equip"] : ["equip", "scene-ready"]);
    await session.leave();
  }
});

test("a resumed countdown waits for its own frame and never replays a normal round start", async () => {
  for (const advanced of [false, true]) {
    const current = () => room({ phase: "countdown", deploying: true });
    const { session, net, engine, frame, frames, commands, calls } = roundFixture(current);
    await session.join("quick");
    frame("countdown");
    let resets = 0;
    engine.resetMap = () => resets++;
    net.writer = null;
    net.dispatchEvent(new Event("interrupted"));
    net.writer = {};
    session.event({ type: "welcome", room: "A" });
    const round = advanced ? 2 : 1;
    session.event({ ...current(), round });
    frames[0]();
    assert.equal(commands.length, 1, "the previous frame cannot acknowledge a new connection");
    assert.equal(frames.length, 1, "a room alone cannot schedule scene-ready");
    frame("countdown");
    net.dispatchEvent(new Event("recovered"));
    frames[1]();
    assert.deepEqual(commands[1], { type: "scene-ready", round });
    assert.equal(engine.game.state, "paused");
    assert.equal(resets, advanced ? 1 : 0);
    assert.equal(calls.filter(c => c === "input").length, 1);
    await session.leave();
  }
});

test("an old over datagram cannot close a new deployment or replace its scoreboard", async () => {
  for (const early of [false, true]) {
    const { session, engine, frame, frames, commands, calls } = roundFixture(() => room({ phase: "over", scores: [40, 31] }));
    await session.join("listed", "A");
    session.start();
    let resets = 0;
    engine.resetMap = () => resets++;
    session.event({ type: "round-start", round: 2 });
    const stale = () => frame("over", 0, [40, 31]);
    if (early) stale();
    const next = () => room({ phase: "countdown", deploying: true, round: 2, scores: [0, 0] });
    session.event(next());
    if (!early) stale();
    assert.deepEqual(session.room.scores, [0, 0]);
    assert.equal(engine.ending, null);
    frame("countdown");
    session.event(next());
    frame("countdown");
    assert.equal(resets, 1);
    assert.equal(engine.game.state, "playing");
    assert.deepEqual(calls, ["end", "start", null, "input", 7, 7]);
    assert.equal(frames.length, 1);
    frames[0]();
    assert.deepEqual(commands.at(-1), { type: "scene-ready", round: 2 });
    await session.leave();
  }
});

test("a scene finishing during recovery waits before sending the initial loadout", async () => {
  const mount = pending();
  const { session, net, commands } = fixture({ mount: () => mount.promise });
  const joining = session.join("create");
  await tick();
  net.writer = null;
  net.dispatchEvent(new Event("interrupted"));
  mount.resolve();
  await tick();
  assert.equal(session.scene.ready, true);
  assert.equal(session.phase, "joining");
  assert.deepEqual(commands, []);
  net.writer = {};
  session.event(room());
  net.dispatchEvent(new Event("recovered"));
  await joining;
  assert.equal(session.canStart, true);
  assert.deepEqual(commands, [{ type: "equip" }]);
  net.dispatchEvent(new Event("interrupted"));
  await session.leave();
  await session.join("create");
  assert.equal(session.canStart, true);
  await session.leave();
});

test("scene failure, timeout and auth denial each return to a usable lobby", async () => {
  for (const opts of [
    { getMap() { throw Error("invalid map"); } },
    { connect() {}, timeout: 5 },
    { authorize() { throw Error("not signed in"); } },
  ]) {
    const { session, errors, log } = fixture(opts);
    await session.join("quick");
    assert.equal(session.phase, "idle");
    assert.equal(session.room, null);
    assert.equal(errors.length, 1);
    assert.equal(log.filter(x => x === "exit").length, 1);
  }
});

test("quick join uses the primary accepted by local unlock checks for hello and equip", async () => {
  const { session, engine, log, commands } = fixture();
  engine.ctx.settings.primary = "vector";
  engine.enter = () => { engine.active = true; engine.primary = engine.ctx.settings.primary = "ar"; };
  engine.equipCommand = weapon => ({ type: "equip", weapon });
  engine.loadoutCommand = weapon => ({ type: "equip", weapon });
  await session.join("quick");
  assert.equal(log[0].primary, "ar");
  assert.equal(commands[0].weapon, "ar");
  await session.leave();
});

test("cancelled solo and classic decoders drain before another session mounts on the same engine", async t => {
  const solo = pending(), classic = pending(), order = [];
  const { session, engine } = fixture({ mount() {
    order.push("solo");
    return solo.promise;
  } });
  const first = session.join("quick");
  await tick();
  await session.leave();
  t.mock.method(nativeScene, "prepare", () => {
    order.push("classic");
    return classic.promise;
  });
  const controller = new AbortController();
  const training = prepareClassicTraining({
    engine, map: nativeScene.trainingMap, signal: controller.signal, loading: {},
  });
  await tick();
  assert.deepEqual(order, ["solo"]);
  solo.resolve(() => order.push("dispose-solo"));
  await tick();
  assert.deepEqual(order, ["solo", "dispose-solo", "classic"]);

  controller.abort();
  engine.mount = () => { order.push("online"); };
  const online = fixture({ engine }).session;
  const last = online.join("quick");
  await tick();
  assert.equal(order.at(-1), "classic");
  classic.resolve(() => order.push("dispose-classic"));
  await Promise.all([first, assert.rejects(training, { name: "AbortError" }), last]);
  assert.deepEqual(order, ["solo", "dispose-solo", "classic", "dispose-classic", "online"]);
  assert.equal(online.phase, "joined");
  await online.leave();
});

test("cancelling a queued room skips its adapter without blocking unrelated engines", async () => {
  const decoder = pending();
  const { session, engine } = fixture({ mount: () => decoder.promise });
  const first = session.join("quick");
  await tick();
  await session.leave();
  let mounts = 0;
  engine.mount = () => { mounts++; };
  const queued = fixture({ engine }).session;
  const second = queued.join("quick");
  await tick();
  await queued.leave();

  const independent = fixture().session;
  await independent.join("quick");
  assert.equal(independent.phase, "joined");
  await independent.leave();

  decoder.reject(Error("cancelled decoder"));
  await Promise.all([first, second]);
  await tick();
  assert.equal(mounts, 0);
  await queued.join("quick");
  assert.equal(mounts, 1);
  await queued.leave();
});

test("one presentation per scene, never acknowledges a stale mount, retires meshes before mode", async () => {
  const mounted = pending();
  const { session, log, commands } = fixture({ preparePresentation({ engine, signal }) {
    engine.log.push("actor-mount");
    signal.addEventListener("abort", () => engine.log.push("actor-abort"));
    return mounted.promise;
  } });
  const entering = session.join("quick");
  await tick();
  session.event(room({ phase: "countdown", deploying: true }));
  session.snapshot({ tick: 5, phase: "countdown", players: [] });
  assert.equal(log.filter(x => x === "actor-mount").length, 1);
  assert.equal(log.some(x => x === "snapshot:5"), false);
  mounted.resolve(() => log.push("actor-cleanup"));
  await entering;
  assert.equal(log.filter(x => x === "snapshot:5").length, 1);
  await session.leave();
  assert.ok(log.indexOf("actor-abort") < log.indexOf("actor-cleanup"));
  assert.ok(log.indexOf("actor-cleanup") < log.indexOf("dispose-mode"));
  assert.equal(log.filter(x => x === "actor-cleanup").length, 1);
  assert.deepEqual(commands.map(c => c.type), ["equip"]);
});

test("only a joined active seat may preview and send a menu loadout", async t => {
  const { session, net, engine, commands, errors } = fixture();
  t.after(() => session.leave());
  engine.loadoutCommand = id => ({ type: "equip", weapon: id, parts: { mag: id } });
  engine.supportedPrimary = id => id;
  const preview = engine.previewLoadout = t.mock.fn();
  session.updateLoadout("scar");
  assert.deepEqual(commands, []);
  const joining = session.join("create");
  session.updateLoadout("scar");
  await joining;
  assert.equal(commands.length, 1);
  const writer = net.writer;
  net.writer = null;
  session.updateLoadout("scar");
  assert.equal(commands.length, 1);
  assert.equal(preview.mock.callCount(), 0);
  assert.deepEqual(errors, []);
  net.writer = writer;
  await session.updateLoadout("scar");
  await session.updateLoadout("scar");
  assert.equal(commands.length, 2);
  assert.deepEqual(commands[1], { type: "equip", weapon: "scar", parts: { mag: "scar" } });
  assert.equal(preview.mock.callCount(), 1);
  assert.equal(engine.primary, "scar");
  session.onlineKills.changedAccount = true;
  await session.updateLoadout("rpk");
  assert.equal(commands.length, 2);
});

test("a loadout changed in recovery waits for the new seat and only stages the last build while live", async t => {
  const { session, net, engine, commands, errors } = fixture();
  t.after(() => session.leave());
  engine.loadoutCommand = id => ({ type: "equip", weapon: id, parts: { mag: id } });
  engine.supportedPrimary = id => id;
  engine.previewLoadout = () => assert.fail("an active life cannot be reset by the menu");
  await session.join("quick");
  session.event(room({phase:"live"}));
  net.dispatchEvent(new Event("interrupted"));
  session.updateLoadout("rpk");
  net.writer = {};
  net.handshake = {};
  session.updateLoadout("vector");
  assert.equal(commands.length, 1, "a writer alone does not establish a recovered seat");
  session.event({ type: "welcome", room: "A", id: 4 });
  session.event(room({phase:"live"}));
  assert.equal(commands.length, 1);
  net.handshake = null;
  net.dispatchEvent(new Event("recovered"));
  assert.equal(engine.primary, "vector");
  assert.deepEqual(commands.slice(1), [{ type: "loadout", parts: { mag: "vector" } }]);
  net.dispatchEvent(new Event("interrupted"));
  net.dispatchEvent(new Event("recovered"));
  assert.equal(commands.length, 2);
  assert.deepEqual(errors, []);
});
