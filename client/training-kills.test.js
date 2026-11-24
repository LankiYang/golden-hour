import test from "node:test";
import assert from "node:assert/strict";
import { installTrainingKills } from "./training-kills.js";

function fixture({ ready = true, online = false, flushError = null } = {}) {
  const records = [];
  const challengeRecords = [];
  const uploads = [];
  const player = { kills: 0, deaths: 0, name: "YOU", adsK: 0, pos: {} };
  const enemy = { kills: 0, deaths: 0, pos: { distanceTo: () => 20 } };
  const bot = { kills: 0, deaths: 0 };
  let total = 0;
  const account = {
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
  };
  const callbacks = {
    onQuit() {
      match.state = "idle";
      return "quit";
    },
  };
  const hud = {
    menus: { cb: callbacks },
    matchEnd() {
      assert.equal(this, hud);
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
    _kill(victim, killer) {
      assert.equal(this, match);
      victim.deaths++;
      if (killer && killer !== victim) {
        killer.kills++;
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
      if (this.state === "ending") return hud.matchEnd();
    },
  };
  let now = 1;
  const gh = { debug: { ctx: { match, player, hud, time: () => now } } };
  const progression = { challengeKill(...args) { challengeRecords.push(args); } };
  const adapter = installTrainingKills({ gh, account, progression, isOnline: () => online });
  return {
    player, enemy, bot, match, hud, callbacks, adapter, records, uploads, challengeRecords,
    setTime(value) { now = value; },
    authorize() { ready = true; },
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
  f.match._kill(f.enemy, f.player);
  f.authorize();
  f.adapter.sample();
  f.match._kill(f.enemy, f.player);
  f.match.update();
  assert.deepEqual(f.records, [["training", 1]]);
  assert.deepEqual(f.uploads, [1]);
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
