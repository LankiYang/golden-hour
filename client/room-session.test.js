import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareClassicTraining } from "./classic-training.js";
import { nativeScene, registerMapScene, registerModeAdapter } from "./content-adapters.js";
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

function fixture({ authorize, connect, mount, getMap, engine: sharedEngine, timeout = 500 } = {}) {
  const log = [], commands = [], frames = [], errors = [];
  const net = Object.assign(new EventTarget(), {
    id: 4, writer: {}, checkSupport() {},
    async connect(hello) {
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
    snapshot(s) { log.push("snapshot:" + s.tick); this.phase = s.phase; this.roundStarted = true; },
    actor() {}, finishRound() { log.push("results"); }, pause() { log.push("paused"); },
  };
  const loading = { update() {}, begin() {}, hide() {}, finish() {}, present(fn) { frames.push(fn); } };
  const session = new RoomSession({
    net, engine, loading, timeout, getMap: getMap || (() => map), config: () => ({}),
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
