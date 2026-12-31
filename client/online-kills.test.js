import { test } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { OnlineKills } from "./online-kills.js";

function session(round = 1, baseline = 0) {
  const result = { kills: 0, saves: 0 };
  const tracker = new OnlineKills({
    record(mode, delta) { assert.equal(mode, "online"); result.kills += delta; },
    flush() { result.saves++; },
  });
  const send = event => tracker.event(event, 7);
  send({ type: "welcome", room: "ABCDEF12" });
  send({ type: "room", room: "ABCDEF12", round, players: [{ id: 7, kills: baseline }] });
  return { result, tracker, send };
}

test("ordered absolute kill progress counts gaps once, ignoring duplicates, older counters and other players", () => {
  const { result, send } = session();
  for (const kills of [1, 1, 3, 2, 3]) send({ type: "kill", round: 1, killer: 7, kills });
  send({ type: "kill", round: 1, killer: 8, kills: 12 });
  send({ type: "snapshot", round: 1, players: [{ id: 7, kills: 20 }] });
  assert.equal(result.kills, 3);
});

test("final kill is recorded before settlement and rematches reject late previous-round events", () => {
  const { result, send } = session();
  send({ type: "kill", round: 1, killer: 7, kills: 4 });
  send({ type: "round-end", round: 1 });
  assert.deepEqual(result, { kills: 4, saves: 1 });
  send({ type: "round-start", round: 2 });
  send({ type: "round-start", round: 2 });
  send({ type: "kill", round: 1, killer: 7, kills: 8 });
  send({ type: "kill", round: 2, killer: 7, kills: 1 });
  send({ type: "room", room: "ABCDEF12", round: 1, players: [{ id: 7, kills: 8 }] });
  send({ type: "kill", round: 2, killer: 7, kills: 1 });
  assert.equal(result.kills, 5);
});

test("resume baselines exclude AI-controlled kills and keep subsequent human kills", () => {
  const { result, send } = session();
  send({ type: "kill", round: 1, killer: 7, kills: 2 });
  send({ type: "welcome", room: "ABCDEF12" });
  send({ type: "room", room: "ABCDEF12", round: 1, players: [{ id: 7, kills: 5 }] });
  send({ type: "kill", round: 1, killer: 7, kills: 6 });
  assert.equal(result.kills, 3);
});

test("a fresh client does not backfill an existing seat and room changes start a separate baseline", () => {
  const { result, send, tracker } = session(4, 9);
  send({ type: "kill", round: 4, killer: 7, kills: 10 });
  tracker.reset();
  send({ type: "welcome", room: "AABBCCDD" });
  send({ type: "room", room: "AABBCCDD", round: 1, players: [{ id: 7, kills: 0 }] });
  send({ type: "kill", round: 1, killer: 7, kills: 1 });
  assert.equal(result.kills, 2);
});

test("native growth settles once from reliable round results, excluding resume AI score", () => {
  const { send, tracker, result } = session();
  const weapons = [], awards = [], award = { gained: 200 };
  tracker.progression = { kill(...args) { weapons.push(args); }, finish(...args) { awards.push(args); return award; } };
  send({ type: "kill", round: 1, killer: 7, kills: 1, weapon: "ar", head: true });
  send({ type: "welcome", room: "ABCDEF12" });
  send({ type: "room", room: "ABCDEF12", round: 1, players: [{ id: 7, kills: 5 }] });
  send({ type: "kill", round: 1, killer: 7, kills: 6, weapon: "pistol", head: false });
  send({ type: "round-end", round: 1, winner: 0 });
  assert.deepEqual(awards, []);
  const settlement = send({ type: "room", room: "ABCDEF12", round: 1, phase: "over", players: [{ id: 7, kills: 6, score: 600, team: 0 }] });
  assert.deepEqual(settlement, { room: "ABCDEF12", round: 1, score: 200, won: true, award });
  assert.equal(send({ type: "room", room: "ABCDEF12", round: 1, phase: "over", players: [{ id: 7, kills: 6, score: 600, team: 0 }] }), undefined);
  assert.deepEqual(awards, [[200, true]]);
  assert.deepEqual(weapons, [["ar", true, 1, null], ["pistol", false, 1, null]]);
  assert.equal(result.saves, 1);
});

test("weapon challenge inputs are forwarded only from credited server kill events", () => {
  const { send, tracker } = session();
  const challenges = [];
  tracker.progression = { kill(...args) { challenges.push(args); } };
  send({ type: "kill", round: 1, killer: 8, kills: 4, weapon: "rpk", ads: true, range: 70, multikill: true });
  send({ type: "kill", round: 1, killer: 7, kills: 1, weapon: "rpk", ads: false, range: 36, multikill: true });
  send({ type: "kill", round: 1, killer: 7, kills: 2, weapon: "m200", head: true, ads: true, range: 90, multikill: false });
  assert.deepEqual(challenges, [
    ["rpk", undefined, 1, { ads: false, hipfire: true, longshot: true, multikill: true }],
    ["m200", true, 1, { ads: true, hipfire: false, longshot: true, multikill: false }],
  ]);
});

test("defusal cumulative kills and XP settle once across sub-rounds, halftime and rematch", () => {
  const { send, tracker, result } = session();
  const awards = [];
  tracker.progression = { kill() {}, finish(score, won) { awards.push([score, won]); } };
  send({ type: "kill", round: 1, progressRound: 1, killer: 7, kills: 2 });
  send({ type: "round-start", round: 2, progressRound: 1 });
  send({ type: "room", room: "ABCDEF12", round: 2, progressRound: 1, phase: "countdown", players: [{id: 7, kills: 2, team: 0}] });
  send({ type: "kill", round: 2, progressRound: 1, killer: 7, kills: 3 });
  send({ type: "round-start", round: 13, progressRound: 1 });
  send({ type: "welcome", room: "ABCDEF12" });
  send({ type: "room", room: "ABCDEF12", round: 13, progressRound: 1, phase: "live", players: [{id: 7, kills: 6, team: 1}] });
  send({ type: "kill", round: 12, progressRound: 1, killer: 7, kills: 9 });
  send({ type: "kill", round: 13, progressRound: 1, killer: 7, kills: 7 });
  send({ type: "round-end", round: 24, progressRound: 1, winner: 1 });
  const over = { type: "room", room: "ABCDEF12", round: 24, progressRound: 1, phase: "over", players: [{id: 7, kills: 7, team: 1}] };
  send({ ...over, round: 23 });
  send({ ...over, modeState: { matchFinished: false } });
  assert.deepEqual(awards, []);
  send(over); send(over);
  assert.equal(result.kills, 4);
  assert.deepEqual(awards, [[400, true]]);
  send({ type: "round-start", round: 25, progressRound: 25 });
  send({ type: "kill", round: 24, progressRound: 1, killer: 7, kills: 8 });
  send({ type: "kill", round: 25, progressRound: 25, killer: 7, kills: 1 });
  assert.equal(result.kills, 5);
});

const welcome = { type: "welcome", id: 7, room: "A" };
const roster = (round, kills, phase = "live") => ({
  type: "room", room: "A", round, phase, winner: phase === "over" ? 1 : -1,
  players: [{ id: 7, kills, connected: true, team: 1 }],
});
const kill = (round, kills) => ({ type: "kill", killer: 7, victim: 8, weapon: "ar", round, kills });
const end = round => ({ type: "round-end", round, winner: 1 });

function onlineSession() {
  const calls = [];
  const account = Object.assign(new EventTarget(), {
    isToy: true,
    state: { authenticated: true, status: "ready" },
    onlineIdentityKey: "alice",
    record(mode, count) { calls.push([this.onlineIdentityKey, mode, count]); },
    flush() { calls.push([this.onlineIdentityKey, "flush"]); },
  });
  const tracker = new OnlineKills(account);
  tracker.progression = {
    kill(weapon, head, delta) { calls.push([account.onlineIdentityKey, weapon, delta]); },
    finish(score, won) { calls.push([account.onlineIdentityKey, "finish", score, won]); return { gained: score }; },
  };
  function change(uid, silent = false) {
    account.onlineIdentityKey = uid;
    account.state = { authenticated: !!uid, status: uid ? "ready" : "anonymous" };
    if (!silent) account.dispatchEvent(new Event("change"));
  }
  tracker.bindOwner("alice");
  return { tracker, account, calls, change, send: (event, seat = 7) => tracker.event(event, seat) };
}

test("the hello owner is fixed before welcome, even across a switch back with no intervening packets", () => {
  for (const replacement of ["bob", null, "silent"]) {
    const { change, send, calls } = onlineSession();
    change(replacement, replacement === "silent");
    if (replacement !== "silent") change("alice");
    for (const event of [welcome, roster(1, 0), kill(1, 1), end(1), roster(1, 1, "over")]) send(event);
    assert.deepEqual(calls, []);
  }
});

test("a guest session can use local progression but logging in cannot transfer an active match", () => {
  const { tracker, account, change, send, calls } = onlineSession();
  tracker.reset();
  account.isToy = false;
  change(null);
  tracker.bindOwner("");
  send(welcome);
  send(roster(0, 0, "lobby"));
  send(kill(0, 1));
  send({ type: "round-start", round: 1 });
  send(kill(1, 1));
  change("bob");
  send(kill(1, 2));
  send(end(1));
  send(roster(1, 2, "over"));
  assert.deepEqual(calls, [[null, "online", 1], [null, "ar", 1]]);
});

test("changing accounts between end and results blocks pending XP and all later rounds until a fresh join", () => {
  const { tracker, account, change, send, calls } = onlineSession();
  send(welcome);
  send(roster(1, 0));
  account.dispatchEvent(new Event("change")); // A regular sync remains the same owner.
  send(kill(1, 1));
  send(end(1));
  change("bob");
  send(roster(1, 1, "over"));
  change("alice");
  send(welcome);
  send(roster(2, 4));
  send(kill(2, 5));
  send(end(2));
  send(roster(2, 5, "over"));
  assert.deepEqual(calls, [["alice", "online", 1], ["alice", "ar", 1]]);
  tracker.reset();
  assert.equal(getEventListeners(account, "change").length, 0);
  change("bob");
  send(kill(2, 6));
  tracker.bindOwner("bob");
  send(welcome);
  send(roster(1, 3));
  send(kill(1, 4));
  send(end(1));
  assert.equal(send(roster(1, 4, "over")).score, 100);
  assert.deepEqual(calls.slice(2), [
    ["bob", "online", 1], ["bob", "ar", 1], ["bob", "finish", 100, true], ["bob", "flush"],
  ]);
  tracker.reset();
  tracker.bindOwner("alice"); // The account already differs from the authorized hello.
  send(welcome);
  send(roster(1, 0));
  send(kill(1, 1));
  assert.equal(calls.length, 6);
});

test("only a matching welcome and human roster start progress, and a matching final roster settles it once", () => {
  const { send, calls } = onlineSession();
  send({ type: "round-start", round: 1 });
  send(kill(1, 1));
  send({ ...welcome, id: 8 });
  send(roster(1, 0));
  send(kill(1, 1));
  send(welcome);
  send({ ...roster(1, 0), room: "B" });
  for (const seat of [{ id: 8 }, { bot: true }, { connected: false }, { kills: -1 }]) {
    send({ ...roster(1, 0), players: [{ id: 7, kills: 0, ...seat }] });
    send(kill(1, 1));
  }
  send(roster(1, 5));
  send({ ...kill(1, 6), local: true });
  send({ ...kill(1, 6), victim: 7 });
  send({ ...kill(1, 6), killer: 8 }, 8);
  send({ ...kill(1, 6), room: "B" });
  send({ type: "round-start", room: "B", round: 2 });
  send({ ...end(1), room: "B" });
  assert.deepEqual(calls, []);
  send(kill(1, 6));
  send(end(1));
  send({ ...end(1), winner: 0 });
  send(kill(1, 7));
  send(welcome); // The transport dropped after round-end, before the roster.
  const final = roster(1, 6, "over");
  for (const bad of [{ room: "B" }, { players: [] }, { winner: 0 }]) send({ ...final, ...bad });
  assert.equal(calls.length, 2);
  assert.deepEqual(send(final), { room: "A", round: 1, score: 100, won: true, award: { gained: 100 } });
  send(welcome);
  send(final);
  send(kill(1, 8));
  assert.equal(calls.length, 4);
});

test("resuming a newer round forgets an unfinished result and excludes takeover kills without a round-start", () => {
  const { send, calls } = onlineSession();
  send(welcome);
  send(roster(1, 0));
  send(kill(1, 2));
  send(end(1));
  send(welcome);
  send(roster(2, 6));
  send(roster(1, 2, "over"));
  send(end(1));
  send(kill(1, 9));
  send(kill(2, 7));
  send(welcome);
  send(roster(2, 6)); // A lower replay cannot reopen an already counted kill.
  send(kill(2, 7));
  send(end(2));
  assert.equal(send(roster(2, 7, "over")).score, 100);
  assert.deepEqual(calls, [
    ["alice", "online", 2], ["alice", "ar", 2],
    ["alice", "online", 1], ["alice", "ar", 1], ["alice", "finish", 100, true], ["alice", "flush"],
  ]);
});

test("record callbacks that switch the account cannot credit mastery or finish a previous owner's round", () => {
  for (const boundary of ["record", "finish", "flush"]) {
    const { tracker, calls, account, change, send } = onlineSession();
    const receiver = boundary === "finish" ? tracker.progression : account;
    const original = receiver[boundary];
    receiver[boundary] = function(...args) {
      const value = original.apply(this, args);
      change("bob");
      return value;
    };
    send(welcome);
    send(roster(1, 0));
    send(kill(1, 1));
    send(end(1));
    assert.equal(send(roster(1, 1, "over")), undefined);
    assert.ok(calls.length > 0);
    assert.equal(calls.filter(([uid]) => uid !== "alice").length, 0);
    if (boundary === "record") assert.deepEqual(calls, [["alice", "online", 1]]);
  }
});

test("report credits only the confirmed weapon in a cumulative gap and excludes the recovery baseline", () => {
  const { tracker, send } = session(1, 4);
  send({ type: "kill", killer: 7, round: 1, kills: 8, weapon: "ar" });
  send({ type: "kill", killer: 7, round: 1, kills: 8, weapon: "ar" });
  send({ type: "kill", killer: 7, round: 1, kills: 9, weapon: "frag" });
  assert.deepEqual({ ...tracker.confirmedKills }, { ar: 1 });
  const previous = tracker.confirmedKills;
  send({ type: "round-start", round: 2 });
  assert.deepEqual({ ...tracker.confirmedKills }, {});
  assert.deepEqual({ ...previous }, { ar: 1 });
});
