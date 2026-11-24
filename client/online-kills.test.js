import { test } from "node:test";
import assert from "node:assert/strict";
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
  send({ type: "kill", round: 13, progressRound: 1, killer: 7, kills: 7 });
  send({ type: "round-end", round: 24, progressRound: 1, winner: 1 });
  const over = { type: "room", room: "ABCDEF12", round: 24, progressRound: 1, phase: "over", players: [{id: 7, kills: 7, team: 1}] };
  send(over); send(over);
  assert.equal(result.kills, 4);
  assert.deepEqual(awards, [[400, true]]);
  send({ type: "round-start", round: 25, progressRound: 25 });
  send({ type: "kill", round: 24, progressRound: 1, killer: 7, kills: 8 });
  send({ type: "kill", round: 25, progressRound: 25, killer: 7, kills: 1 });
  assert.equal(result.kills, 5);
});
