import test from "node:test";
import assert from "node:assert/strict";
import { installTrainingKills } from "./training-kills.js";
import { installNativeProgress } from "./native-progress.js";
import { emptyProfile } from "./progress-ledger.js";
import { ToyAccount } from "./toy-account.js";
import { isKnownWeapon } from "./weapon-catalog.js";

function fixture({ ready = true, online = false, flushError = null } = {}) {
  const records = [];
  const challengeRecords = [];
  const uploads = [];
  const nativeWrites = [], reports = [], quits = [];
  const player = { kills: 0, deaths: 0, name: "YOU", adsK: 0, pos: {} };
  const enemy = { kills: 0, deaths: 0, pos: { distanceTo: () => 20 } };
  const bot = { kills: 0, deaths: 0 };
  let total = 0;
  const account = Object.assign(new EventTarget(), {
    identityKey: ready ? "A" : null,
    state: { status: ready ? "ready" : "anonymous", authenticated: ready },
    record(mode, delta) {
      if (!ready) return;
      records.push([mode, delta]);
      total += delta;
    },
    flush() {
      uploads.push(total);
      if (flushError === "throw") throw Error("write denied");
      if (flushError) return Promise.reject(Error("write denied"));
      return Promise.resolve();
    },
  });
  function change(uid, status = uid ? "ready" : "anonymous", silent = false) {
    ready = status === "ready";
    account.identityKey = uid;
    account.state = { status, authenticated: ready };
    if (!silent) account.dispatchEvent(new Event("change"));
  }
  const callbacks = {
    onQuit() {
      quits.push(account.identityKey);
      match.state = "idle";
      return "quit";
    },
  };
  const hud = {
    menus: { cb: callbacks },
    matchEnd() {
      assert.equal(this, hud);
      reports.push(account.identityKey);
      match.state = "over";
      return "end";
    },
  };
  const match = {
    state: "idle",
    multi: 0,
    lastKillT: -99,
    ctx: { time: () => now },
    start() {
      assert.equal(this, match);
      for (const actor of [player, enemy, bot]) actor.kills = actor.deaths = 0;
      this.state = "countdown";
      return "started";
    },
    _kill(victim, killer, shot) {
      assert.equal(this, match);
      if (victim.isK9) return;
      victim.deaths++;
      if (killer && killer !== victim) {
        killer.kills++;
        if (killer === player && isKnownWeapon(shot?.weapon)) nativeWrites.push([account.identityKey, shot.weapon]);
        this.multi = now - this.lastKillT < 4 ? this.multi + 1 : 0;
        this.lastKillT = now;
      }
      if (player.kills >= 2 && this.state === "live") this._end();
      return victim;
    },
    _end() {
      this.state = "ending";
    },
    update() {
      if (this.state === "ending") {
        nativeWrites.push([account.identityKey, "XP"]);
        return hud.matchEnd();
      }
    },
  };
  let now = 1;
  const runtime = { ctx: { match, player, hud, time: () => now } };
  const progression = { challengeKill(...args) { challengeRecords.push(args); } };
  const adapter = installTrainingKills({ runtime, account, progression, isOnline: () => online });
  return {
    player, enemy, bot, match, hud, callbacks, adapter, records, uploads, challengeRecords, progression,
    setTime(value) { now = value; },
    change, nativeWrites, reports, quits,
    setOnline(value) { online = value; },
    start() {
      assert.equal(match.start(), "started");
      match.state = "live";
    },
  };
}

test("only the local actor's kills count; duplicate hooks and samples share a high-water mark", () => {
  const f = fixture();
  f.start();
  f.match._kill(f.enemy, f.bot);
  f.match._kill(f.player, f.player);
  f.match._kill(f.enemy, null);
  assert.deepEqual(f.records, []);
  assert.equal(f.match._kill(f.enemy, f.player), f.enemy);
  assert.equal(f.adapter.sample(), 0);
  f.player.kills = 0;
  assert.equal(f.adapter.sample(), 0);
  f.player.kills = 1;
  assert.equal(f.adapter.sample(), 0);
  f.player.kills = 3;
  assert.equal(f.adapter.sample(), 2);
  assert.deepEqual(f.records, [["training", 1], ["training", 2]]);
  assert.deepEqual(f.uploads, []);
});

test("training weapon contracts track kills, ADS, hip fire, longshots and short-time multikills per gun", () => {
  const f = fixture();
  f.start();
  f.player.adsK = .8;
  f.enemy.pos.distanceTo = () => 40;
  f.match._kill(f.enemy, f.player, { weapon: "m200", head: true });
  f.setTime(2.5);
  f.player.adsK = 0;
  f.match._kill(f.enemy, f.player, { weapon: "m200", head: false });
  f.match._kill(f.enemy, f.player, { weapon: "ar", head: false });
  assert.deepEqual(f.challengeRecords, [
    ["m200", { ads: true, hipfire: false, longshot: true, multikill: false }],
    ["m200", { ads: false, hipfire: true, longshot: true, multikill: true }],
    ["ar", { ads: false, hipfire: true, longshot: true, multikill: false }],
  ]);
});

test("classic training credits only new local non-gun kills, even without a profile reader", () => {
  const f = fixture(), credits = [];
  f.progression.kill = (...args) => credits.push(args);
  f.start();
  f.match._kill({ isK9: true }, f.player, { weapon: "frag" });
  f.match._kill(f.enemy, f.bot, { weapon: "frag" });
  f.match._kill(f.player, f.player, { weapon: "frag" });
  f.match._kill(f.enemy, f.player, { weapon: "ar", head: true });
  for (const weapon of ["frag", "melee", "k9"]) {
    f.match._kill(f.enemy, f.player, { weapon });
    assert.equal(f.adapter.sample(), 0);
  }
  f.player.kills = 3; // A replay up to the previous high-water mark is not a new kill.
  f.match._kill(f.enemy, f.player, { weapon: "frag" });
  f.match.update();
  f.callbacks.onQuit();
  assert.deepEqual(credits, [["frag", false], ["melee", false], ["k9", false]]);
  assert.deepEqual(f.nativeWrites, [["A", "ar"], ["A", "XP"]]);
  assert.equal(f.challengeRecords.length, 1);
  assert.deepEqual(f.uploads, [4]);
});

test("non-gun kills stay with the guest or the current player until an account switch", () => {
  const f = fixture({ ready: false }), credits = [];
  f.progression.kill = weapon => credits.push(weapon);
  f.start();
  f.match._kill(f.enemy, f.player, { weapon: "frag" });
  assert.deepEqual(f.records, []);
  f.change("A");
  f.match._kill(f.enemy, f.player, { weapon: "melee" });
  f.change("B");
  f.match._kill(f.enemy, f.player, { weapon: "k9" });
  assert.deepEqual(credits, ["frag", "melee"]);
  assert.deepEqual(f.records, [["training", 1]]);
});

test("non-gun kills tolerate a missing growth hook and skip credit already made by the renderer", () => {
  const f = fixture();
  f.start();
  f.match._kill(f.enemy, f.player, { weapon: "frag" });
  f.progression.kill = () => assert.fail("native growth was credited twice");
  f.progression.reportProfile = () => ({ kills: f.player.kills });
  f.match._kill(f.enemy, f.player, { weapon: "melee" });
  f.callbacks.onQuit();
  assert.deepEqual(f.uploads, [2]);
});

test("quitting a classic match after non-gun kills saves the same totals without XP or gun mastery", async () => {
  const cloud = {};
  const sdk = {
    async isSupport(method) { return method === "setCloudStorage"; },
    async getUserProfile() { return { toyOpenId: "player", nickname: "玩家" }; },
    async getCloudStorage() { return { ...cloud }; },
    async setCloudStorage(data) { Object.assign(cloud, data); },
  };
  const device = () => new ToyAccount({ sdk, storage: null, locks: null });
  const account = device(), player = { kills: 0 };
  let profile = emptyProfile();
  const bridge = {
    profileKey: "guest",
    readProfile: () => structuredClone(profile),
    writeProfile(next) { profile = structuredClone(next); },
    readLoadout: () => ({ primary: "ar", builds: {} }),
  };
  const hud = { menus: { cb: { onQuit() {} } }, matchEnd() {} };
  const match = {
    start() { this.state = "live"; },
    _kill(victim, killer) { killer.kills++; },
  };
  const runtime = { ctx: { player, hud, match } };
  const progression = installNativeProgress({ runtime, bridge, account });
  installTrainingKills({ runtime, account, progression, isOnline: () => false });
  await account.authorize();
  match.start();
  for (const weapon of ["frag", "melee", "k9"]) match._kill({}, player, { weapon });
  hud.menus.cb.onQuit();
  await account.flush();
  const restored = await device().authorize();
  assert.equal(restored.training, 3);
  assert.deepEqual(restored.progress, { ...emptyProfile(), kills: 3 });
});

test("the last scoring kill and kills during native slow-motion ending are flushed at settlement", () => {
  const f = fixture();
  f.start();
  f.match._kill(f.enemy, f.player);
  f.match._kill(f.enemy, f.player);
  assert.equal(f.match.state, "ending");
  assert.deepEqual(f.uploads, []);
  f.match._kill(f.enemy, f.player);
  assert.equal(f.match.update(), "end");
  assert.deepEqual(f.uploads, [3]);
  f.hud.matchEnd();
  f.adapter.sample();
  f.callbacks.onQuit();
  assert.deepEqual(f.uploads, [3]);
  assert.deepEqual(f.records, [["training", 1], ["training", 1], ["training", 1]]);
});

test("hidden-page sampling and early quit capture outstanding kills once, then reset for a new match", () => {
  const f = fixture();
  f.start();
  f.player.kills = 4;
  assert.equal(f.adapter.sample(), 4);
  f.player.kills = 5;
  assert.equal(f.callbacks.onQuit(), "quit");
  assert.deepEqual(f.uploads, [5]);
  assert.equal(f.adapter.sample(), 0);
  f.start();
  f.match._kill(f.enemy, f.player);
  f.callbacks.onQuit();
  assert.deepEqual(f.records, [["training", 4], ["training", 1], ["training", 1]]);
  assert.deepEqual(f.uploads, [5, 6]);
});

test("starting again before settlement samples the old round before native counters reset", () => {
  const f = fixture();
  f.start();
  f.player.kills = 7;
  f.start();
  f.match._kill(f.enemy, f.player);
  f.callbacks.onQuit();
  assert.deepEqual(f.records, [["training", 7], ["training", 1]]);
  assert.deepEqual(f.uploads, [7, 8]);
});

test("online preparation, authoritative counters and end hooks never enter the training ledger", () => {
  const f = fixture({ online: true });
  f.start();
  f.match._kill(f.enemy, f.player);
  f.player.kills = 40;
  f.adapter.sample();
  f.hud.matchEnd();
  f.callbacks.onQuit();
  assert.deepEqual(f.records, []);
  assert.deepEqual(f.uploads, []);
  f.setOnline(false);
  assert.equal(f.adapter.sample(), 0);
  f.start();
  f.match._kill(f.enemy, f.player);
  f.callbacks.onQuit();
  assert.deepEqual(f.records, [["training", 1]]);
  assert.deepEqual(f.uploads, [1]);
});

test("entering online play abandons the native sample baseline until a real training start", () => {
  const f = fixture();
  f.start();
  f.match._kill(f.enemy, f.player);
  f.setOnline(true);
  f.player.kills = 20;
  f.adapter.sample();
  f.setOnline(false);
  f.adapter.sample();
  assert.deepEqual(f.records, [["training", 1]]);
  f.start();
  f.match._kill(f.enemy, f.player);
  assert.deepEqual(f.records, [["training", 1], ["training", 1]]);
});

test("authorization does not backfill anonymous kills from the current round", () => {
  const f = fixture({ ready: false });
  f.start();
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.player.kills++; // An outstanding anonymous kill hasn't been sampled yet.
  f.change("A");
  f.adapter.sample();
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.match.update();
  assert.deepEqual(f.records, [["training", 1]]);
  assert.deepEqual(f.uploads, [1]);
  assert.equal(f.challengeRecords[1][1].multikill, false);
  assert.deepEqual(f.quits, []);
});

test("a replacement account stops classic training before native weapon and XP writes, even after switching back", () => {
  const f = fixture();
  f.start();
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.player.kills++;
  f.change("B");
  assert.equal(f.match.state, "idle");
  f.change("A");
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.match.state = "ending"; // A stale native frame must not even reach the award function.
  f.match.update();
  f.hud.matchEnd();
  assert.equal(f.adapter.sample(), 0);
  assert.deepEqual(f.quits, ["B"]);
  assert.deepEqual(f.nativeWrites, [["A", "ar"]]);
  assert.deepEqual(f.records, [["training", 1]]);
  assert.equal(f.challengeRecords.length, 1);
  assert.deepEqual(f.reports, []);
  assert.deepEqual(f.uploads, []);

  f.change("B");
  f.start();
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  assert.equal(f.match.update(), "end");
  assert.deepEqual(f.nativeWrites.slice(1), [["B", "ar"], ["B", "ar"], ["B", "XP"]]);
  assert.deepEqual(f.reports, ["B"]);
  assert.equal(f.challengeRecords[1][1].multikill, false);
});

test("native kill and ending hooks check ownership even without an account notification", () => {
  for (const event of ["kill", "update"]) {
    const f = fixture();
    f.start();
    f.match.state = "ending";
    f.change("B", "ready", true);
    if (event === "kill") f.match._kill(f.enemy, f.player, { weapon: "ar" });
    else f.match.update();
    assert.deepEqual(f.quits, ["B"]);
    assert.deepEqual(f.nativeWrites, []);
    assert.deepEqual(f.records, []);
    assert.deepEqual(f.reports, []);
  }
});

test("a same-user refresh suspends native writes while the guest profile is installed, then resumes the ending", () => {
  const f = fixture();
  f.start();
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.change(null, "authorizing");
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.match.update();
  assert.equal(f.match.state, "ending");
  f.change("A");
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  assert.equal(f.match.update(), "end");
  assert.deepEqual(f.nativeWrites, [["A", "ar"], ["A", "ar"], ["A", "ar"], ["A", "XP"]]);
  assert.deepEqual(f.quits, []);
  assert.deepEqual(f.uploads, [3]);
  f.change(null, "error"); // The final upload discovers an SDK mismatch.
  assert.deepEqual(f.quits, [null]);
  assert.equal(f.match.state, "idle");
  assert.deepEqual(f.uploads, [3]);
});

test("normal quits and other modes release the owner, including a quit during authorization", () => {
  const f = fixture();
  f.start();
  f.change(null, "authorizing");
  assert.equal(f.callbacks.onQuit(), "quit");
  f.change("B");
  f.match._kill(f.enemy, f.player, { weapon: "ar" });
  f.match.state = "ending";
  f.match.update();
  assert.deepEqual(f.nativeWrites, []);
  f.start();
  f.setOnline(true);
  f.change("A");
  assert.equal(f.hud.matchEnd(), "end");
  assert.deepEqual(f.quits, [null]);
  assert.deepEqual(f.reports, ["A"]);
});

test("settlement retains native behavior when account flush throws or rejects", async () => {
  for (const flushError of ["throw", "reject"]) {
    const f = fixture({ flushError });
    f.start();
    f.match._kill(f.enemy, f.player);
    assert.equal(f.callbacks.onQuit(), "quit");
    assert.equal(f.match.state, "idle");
    assert.deepEqual(f.records, [["training", 1]]);
    assert.deepEqual(f.uploads, [1]);
  }
  await Promise.resolve();
});

test('classic report shows confirmed per-weapon gains for this player and round only', () => {
  const f = fixture();
  f.start();
  f.match._kill(f.player, f.bot, { weapon: 'ar' });
  f.match._kill(f.enemy, f.player, { weapon: 'pistol' });
  f.match._kill(f.bot, f.player, { weapon: 'frag' });
  f.adapter.sample();
  const previous = f.adapter.confirmedKills;
  assert.deepEqual({ ...previous }, { pistol: 1 });
  f.start();
  assert.deepEqual({ ...f.adapter.confirmedKills }, {});
  assert.deepEqual({ ...previous }, { pistol: 1 });
});
