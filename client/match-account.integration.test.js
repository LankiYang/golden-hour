import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { registerMapScene } from "./content-adapters.js";
import { Engine } from "./engine.js";
import { createHostedTrainingProgress } from "./hosted-training-progress.js";
import { createHostedTrainingReport } from "./hosted-training-report.js";
import { installNativeProgress } from "./native-progress.js";
import { OnlineKills } from "./online-kills.js";
import { emptyProfile } from "./progress-ledger.js";
import { RoomSession } from "./room-session.js";
import { createSoloSession } from "./solo-session.js";
import { ToyAccount } from "./toy-account.js";
import { installTrainingKills } from "./training-kills.js";

const noop = () => {};
const map = { id: "arena", version: "1", clientScene: "account-test", modes: ["tdm"], training: { cooperative: false } };
const mode = { id: "tdm", clientAdapter: "teams" };
const catalog = { maps: [map], modes: [mode] };
const mapData = { mapId: map.id, version: map.version, clientScene: map.clientScene, colliders: [] };
registerMapScene(map.clientScene, { prepare: noop });

const welcome = { type: "welcome", id: 1, room: "A1", modeId: mode.id };
const room = (phase = "live", kills = 0) => ({
  type: "room", room: welcome.room, mapId: map.id, mapVersion: map.version, clientScene: map.clientScene,
  modeId: mode.id, modeAdapter: mode.clientAdapter, phase, round: 1, progressRound: 1,
  scores: [kills, 0], winner: phase === "over" ? 0 : -1,
  players: [{ id: 1, kills, score: 100 * kills, team: 0, deaths: 0, connected: true }],
});
const kill = kills => ({ type: "kill", round: 1, progressRound: 1, kills, victim: 2, killer: 1,
  weapon: "ar", ads: true, range: 20 });
const end = { type: "round-end", round: 1, progressRound: 1, winner: 0 };

// The SDK always uses the host's current account, including during an in-flight save.
async function fixture(t, user = "A") {
  const disk = new Map(), clouds = new Map(), scores = new Map(), reports = [], notices = [];
  const storage = { getItem: key => disk.get(key) ?? null, setItem: (key, value) => disk.set(key, value) };
  const sdk = {
    async isSupport() { return true; },
    async getUserProfile() { return { nickname: "同名玩家", toyOpenId: user }; },
    async getCloudStorage() { return { ...clouds.get(user) }; },
    async setCloudStorage(items) { clouds.set(user, { ...clouds.get(user), ...items }); },
    async getMyRank() { return { ranked: scores.has(user), score: scores.get(user) }; },
    async submitScore({ score }) { scores.set(user, score); },
  };
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected network request"));
  const account = new ToyAccount({ sdk, storage, locks: null });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  const cleanup = [];
  t.after(async () => {
    try {
      for (const close of cleanup) await close();
      await tick();
      assert.equal(fetch.mock.callCount(), 0);
    } finally {
      if (previous) Object.defineProperty(globalThis, "localStorage", previous);
      else delete globalThis.localStorage;
    }
  });

  // Mirror the renderer's native kill, victory bonus and guest fallback.
  let native = emptyProfile();
  const bridge = {
    profileKey: "guest", buildKey: "builds",
    readProfile: () => structuredClone(native),
    writeProfile(value) { native = structuredClone(value); },
    readLoadout: () => ({ primary: "ar", builds: {} }), writeLoadout: noop,
    save() {
      if (!this.persist(this.profileKey, native)) storage.setItem(this.profileKey, JSON.stringify(native));
    },
    recordKill(weapon) {
      native.kills++;
      native.weapons[weapon].kills++;
      this.save();
      return [];
    },
    awardMatch(score, won) {
      const gained = score + (won ? 600 : 250);
      native.xp += gained;
      native.matches++;
      if (won) native.wins++;
      this.save();
      return { gained };
    },
  };
  const ownerDocument = { createElement: () => ({ append(title, text) { this.text = text; } }) };
  const growth = { ownerDocument, replaceChildren(note) { notices.splice(0, notices.length, note.text); } };
  const page = { querySelector: selector => selector === ".e-cols > .e-col" ? growth : null };
  const hud = {
    menus: { cb: { onQuit: noop }, pages: { end: page } }, hit: noop, show: noop,
    matchEnd(outcome, match, award) {
      this.menus.page = "end";
      this.menus.endT = 0;
      reports.push({ outcome, award, uid: account.identityKey });
    },
  };
  const ctx = { hud, match: {}, settings: { primary: "ar" }, arsenal: { slots: [], reset: noop },
    audio: { init: noop, music: { menu: noop } }, player: { kills: 0, adsK: 1, reset: noop } };
  const progression = installNativeProgress({ account, bridge, runtime: { ctx } });
  async function login(id) {
    user = id;
    await account.authorize();
    await tick();
    assert.equal(account.state.status, "ready");
    assert.equal(account.identityKey, id);
  }
  if (user) await login(user);
  return { account, ctx, bridge, progression, clouds, scores, reports, notices, login, cleanup,
    switchHost(id) { user = id; },
    guest: () => JSON.parse(storage.getItem(bridge.profileKey) ?? "null"),
    async flush() { await account.flush(); await tick(); },
  };
}

// Keep RoomSession.join, the real scene/owner lifecycle and Engine's deferred
// results page. Only the transport, graphics and wall clock are test doubles.
async function join({ ctx, account, progression, cleanup }, channel) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  const document = { body: { dataset: {}, classList: { add: noop, remove: noop } }, querySelector: () => ({ style: {} }) };
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  const runtime = { ctx, game: {}, player: ctx.player, input: { keys: new Set(), unlock: noop },
    devices: { effective: "gamepad" }, resetScene: noop, createGlass: noop, mountRoom: noop, weaponBuild: noop };
  let complete, session, error;
  const engine = new Engine(null, { runtime, setTimer(fn) { complete = fn; }, clearTimer: noop });
  const loading = { begin: noop, update: noop, hide: noop, finish: noop };
  const onExit = message => { error = message; };
  cleanup.push(async () => {
    try { await session?.leave(); }
    finally {
      if (previous) Object.defineProperty(globalThis, "document", previous);
      else delete globalThis.document;
    }
  });
  if (channel === "training") {
    session = createSoloSession({ engine, account, progression, loading, map, mode, onExit });
  } else {
    const onlineKills = new OnlineKills(account);
    onlineKills.progression = progression;
    session = new RoomSession({
      net: new EventTarget(), engine, account, loading, onlineKills,
      authorize: () => account.verifyOnlineIdentity(), config: noop, getMap: () => mapData,
      createUI: () => ({
        selection: () => ({ mapId: map.id, modeId: mode.id }), catalog: () => catalog,
        isCoop: () => false, busy: noop, status: noop, render: noop, clearError: noop, joined: noop, left: onExit,
      }),
    });
    engine.setConnection(session.net);
  }
  const send = e => session.event(e);
  Object.assign(session.net, {
    checkSupport: noop, load: async () => ({ map: mapData, catalog }), send: noop, leave: noop,
    connect() { this.id = welcome.id; this.writer = true; send(welcome); send(room()); },
  });
  await session.join("quick");
  assert.equal(session.phase, "joined", error);
  engine.roundStarted = true;
  runtime.game.state = "playing";
  return { session, send, show() { assert.equal(ctx.match.state, "ending"); complete(); } };
}

function assertNoCredit(f, user) {
  const { state, identityKey } = f.account;
  assert.equal(identityKey, user);
  assert.deepEqual([state.online, state.training, state.total], [0, 0, 0]);
  assert.deepEqual(state.progress, user ? emptyProfile() : null);
  assert.deepEqual(f.bridge.readProfile(), emptyProfile());
  assert.equal(f.scores.has(user), false);
  assert.equal(f.clouds.has(user), false);
}

function assertHidden(f, alreadyShown = false) {
  assert.equal(f.reports.length, 1);
  if (!alreadyShown) assert.equal(f.reports[0].award, undefined);
  assert.equal(f.ctx.hud.menus.endT, -1, "stop the previous player's XP animation");
  assert.equal(f.notices.length, 1);
  assert.match(f.notices[0], /切换.*账号|账号.*切换/);
}

function firstAward(gained) {
  return {
    gained,
    before: { rank: 1, into: 0, span: 1000, t: 0, title: "RECRUIT" },
    after: { rank: 1, into: gained, span: 1000, t: gained / 1000, title: "RECRUIT" },
  };
}

test("a complete guest solo match saves locally without submitting scores or uploading a profile", async t => {
  const f = await fixture(t, null);
  const { send, show } = await join(f, "training");
  send(kill(1)); send(end); send(room("over", 1));
  show();
  await tick();
  const guest = f.guest();
  assert.deepEqual([guest.kills, guest.weapons.ar.adsKills, guest.matches, guest.xp], [1, 1, 1, 700]);
  assert.deepEqual(f.progression.legacy, guest);
  assert.equal(f.account.state.total, 0);
  assert.equal(f.clouds.size, 0);
  assert.equal(f.scores.size, 0);
  assert.deepEqual(f.reports, [{ outcome: 0, award: firstAward(700), uid: null }]);
  assert.deepEqual(f.notices, []);
});

test("anonymous solo progress stays local and a sign-in cannot inherit the active round", async t => {
  const f = await fixture(t, null);
  const { send } = await join(f, "training");
  send(kill(1));
  const guest = f.guest();
  assert.equal(guest.kills, 1);
  assert.equal(guest.weapons.ar.adsKills, 1);
  assert.equal(f.clouds.size, 0);
  await f.login("B");
  send(kill(2)); send(end); send(room("over", 2));
  await f.flush();
  assertNoCredit(f, "B");
  assert.deepEqual(f.guest(), guest);
});

for (const channel of ["training", "online"]) {
  test(channel + " cannot transfer a running match to a replacement account", async t => {
    const f = await fixture(t);
    const { send } = await join(f, channel);
    send(kill(1));
    await f.login("B");
    send(kill(2)); send(end); send(room("over", 2));
    await f.flush();
    assertNoCredit(f, "B");
    assert.equal(f.guest(), null);
    await f.login("A");
    assert.equal(f.account.state[channel], 1);
    assert.equal(f.account.state.progress.weapons.ar.adsKills, 1);
    assert.equal(f.account.state.progress.matches, 0);
  });

  test(channel + " cannot redirect a signed-in match to the guest profile after SDK verification fails", async t => {
    const f = await fixture(t);
    const { send } = await join(f, channel);
    send(kill(1));
    await tick();
    f.switchHost("B");
    await f.flush();
    assert.equal(f.account.state.authenticated, false);
    send(kill(2)); send(end); send(room("over", 2));
    await f.flush();
    assertNoCredit(f, null);
    assert.deepEqual(f.progression.legacy, emptyProfile());
    assert.equal(f.guest(), null);
    assert.equal(f.clouds.has("B"), false);
    assert.equal(f.scores.has("B"), false);
  });

  for (const timing of ["during slow motion", "after the results appear"]) {
    test(channel + " hides the previous award when switching accounts " + timing, async t => {
      const f = await fixture(t);
      const { send, show } = await join(f, channel);
      send(kill(1)); send(end); send(room("over", 1));
      await tick();
      assert.equal(f.account.state.progress.xp, 700);
      assert.equal(f.scores.get("A"), 1);
      const alreadyShown = timing === "after the results appear";
      if (alreadyShown) {
        show();
        assert.equal(f.reports[0].award.gained, 700);
        assert.equal(f.notices.length, 0);
      }
      await f.login("B");
      if (!alreadyShown) show();
      assertHidden(f, alreadyShown);
      assertNoCredit(f, "B");
    });
  }

  test(channel + " keeps same-owner syncs, excludes resumed bot kills and settles duplicates once", async t => {
    const f = await fixture(t);
    const { session, send, show } = await join(f, channel);
    send(kill(1)); send(kill(1));
    await f.flush();
    assert.equal(await f.account.verifyOnlineIdentity(), "A");
    assert.equal(session.onlineKills.changedAccount, false);
    send(welcome); send(room("live", 5)); send(kill(6)); send(kill(6));
    send(end); send(end); send(welcome); send(room("over", 6)); send(room("over", 6));
    show();
    await tick();
    const { online, training, progress } = f.account.state;
    assert.deepEqual([online, training], channel === "online" ? [2, 0] : [0, 2]);
    assert.deepEqual([progress.kills, progress.weapons.ar.adsKills, progress.matches, progress.xp], [2, 2, 1, 800]);
    assert.deepEqual(f.reports, [{ outcome: 0, award: firstAward(800), uid: "A" }]);
    assert.deepEqual(f.notices, []);
    assert.equal(f.scores.get("A"), 2);
    assert.equal(f.guest(), null);
  });
}

test("hosted training detects an SDK switch during the settlement upload and invalidates that award", async t => {
  const f = await fixture(t);
  let switches = 0;
  const progress = createHostedTrainingProgress({ account: f.account, progression: f.progression, onOwnerChange() { switches++; } });
  f.cleanup.push(progress.dispose);
  const report = createHostedTrainingReport({ ctx: f.ctx, bridge: f.progression,
    renderResult: (hud, data) => hud.matchEnd(data.outcome, data.match, data.award) });
  const last = room("over", 1);
  function receive(event) {
    report.onEvent(event);
    return progress.onEvent(event);
  }
  for (const e of [welcome, room(), kill(1), end]) receive(e);
  await tick();
  f.switchHost("B");
  const settlement = receive(last);
  assert.equal(settlement.award.gained, 700);
  await tick();
  assert.equal(f.account.state.authenticated, false);
  assert.equal(f.clouds.has("B"), false);
  assert.equal(f.scores.has("B"), false);
  assert.equal(progress.changedAccount, true);
  assert.equal(switches, 1);
  assert.equal(report.show({ room: last, me: last.players[0], phase: "over" }, settlement, progress.changedAccount), true);
  assertHidden(f);
});

test("hosted training treats sync changes from the same account as one uninterrupted match", async t => {
  const f = await fixture(t);
  let switches = 0;
  const progress = createHostedTrainingProgress({ account: f.account, progression: f.progression, onOwnerChange() { switches++; } });
  f.cleanup.push(progress.dispose);
  const send = progress.onEvent;
  send(welcome); send(room()); send(kill(1)); send(kill(1));
  await f.flush();
  send(kill(2)); send(end); send(end); send(room("over", 2)); send(room("over", 2));
  await tick();
  const { online, training, progress: profile } = f.account.state;
  assert.deepEqual([online, training, profile.kills, profile.matches, profile.xp], [0, 2, 2, 1, 800]);
  assert.equal(progress.changedAccount, false);
  assert.equal(switches, 0);
  assert.equal(f.scores.get("A"), 2);
});

test("classic training isolates both native saves and sampled challenges across a switch", async t => {
  const f = await fixture(t);
  const { ctx, account, bridge, progression } = f;
  // The renderer saves inside _kill and immediately before hud.matchEnd.
  Object.assign(ctx.match, {
    start() { this.state = "live"; },
    _kill(victim, killer, shot) { killer.kills++; bridge.recordKill(shot.weapon); },
    update() {
      this.state = "over";
      this.award = bridge.awardMatch(ctx.player.kills * 100, true);
      ctx.hud.matchEnd(0, this, this.award);
    },
  });
  installTrainingKills({ runtime: { ctx }, account, progression, isOnline: () => false });
  ctx.match.start();
  ctx.match._kill({}, ctx.player, { weapon: "ar" });
  await tick();
  assert.equal(account.state.training, 1);
  assert.equal(account.state.progress.weapons.ar.adsKills, 1);
  await f.login("B");
  ctx.match._kill({}, ctx.player, { weapon: "ar" });
  ctx.match.update();
  await f.flush();
  assertNoCredit(f, "B");
  assert.equal(f.guest(), null);
});
