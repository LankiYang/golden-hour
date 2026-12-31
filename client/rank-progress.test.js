import { test } from "node:test";
import assert from "node:assert/strict";
import { awardCombatMatch, rankForXP, rankProgress, xpForRank } from "./rank-progress.js";

test("challenge rank lookups retain rounding, clamping and numeric conversion", () => {
  assert.equal(xpForRank(-1), 0);
  assert.equal(xpForRank("3.9"), 2700);
  assert.equal(xpForRank(56), 1055700);
  assert.ok(Number.isNaN(xpForRank(NaN)));
  assert.equal(rankForXP(), 1);
  assert.equal(rankForXP(-1), 1);
  assert.equal(rankForXP("invalid"), 1);
  assert.equal(rankForXP("2700"), 3);
  assert.equal(rankForXP(Infinity), 55);
});

test("all 55 thresholds, title bands and XP spans match the combat rank curve", () => {
  const titles = [
    "RECRUIT", "OPERATOR", "SPECIALIST", "SERGEANT", "LIEUTENANT", "CAPTAIN",
    "MAJOR", "COLONEL", "COMMANDER", "VANGUARD", "LEGEND",
  ];
  assert.deepEqual(rankProgress(), { rank: 1, into: 0, span: 1000, t: 0, title: "RECRUIT" });
  let xp = 0;
  for (let rank = 1; rank < 55; rank++) {
    const title = titles[Math.ceil(rank / 5) - 1];
    assert.equal(xpForRank(rank), xp);
    assert.equal(rankForXP(xp), rank);
    const span = 1000 + (rank - 1) * 700;
    for (const into of [0, span / 2, span - 1, span - 0.5]) {
      assert.deepEqual(rankProgress(xp + into), { rank, into, span, t: into / span, title });
    }
    xp += span;
  }
  assert.equal(xpForRank(55), xp);
  for (const into of [0, 1, 43210]) {
    assert.deepEqual(rankProgress(xp + into), { rank: 55, into, span: 1, t: 1, title: "LEGEND" });
  }
});

test("awards round once, count wins and return independent snapshots across a title change", () => {
  const weapons = { ar: { kills: 4 } };
  const profile = { xp: 11000, matches: 4, wins: 2, weapons };
  const win = awardCombatMatch(profile, 399.5, true);
  assert.deepEqual(win, {
    gained: 1000,
    before: { rank: 5, into: 2800, span: 3800, t: 2800 / 3800, title: "RECRUIT" },
    after: { rank: 6, into: 0, span: 4500, t: 0, title: "OPERATOR" },
  });
  assert.deepEqual(profile, { xp: 12000, matches: 5, wins: 3, weapons });
  const loss = awardCombatMatch(profile, 0.49, false);
  assert.equal(loss.gained, 250);
  assert.deepEqual(loss.before, win.after);
  assert.equal(loss.after.into, 250);
  assert.deepEqual(profile, { xp: 12250, matches: 6, wins: 3, weapons });
  assert.equal(profile.weapons, weapons);
});

test("a single award may cross multiple ranks and continue earning XP at the cap", () => {
  const profile = { xp: 0, matches: 0, wins: 0 };
  const { after } = awardCombatMatch(profile, 1055100, true);
  assert.deepEqual(after, { rank: 55, into: 0, span: 1, t: 1, title: "LEGEND" });
  assert.deepEqual(awardCombatMatch(profile, 0, false).after, { ...after, into: 250 });
  assert.deepEqual(profile, { xp: 1055950, matches: 2, wins: 1 });
});

test("invalid input and overflow leave every profile counter untouched", () => {
  const max = Number.MAX_SAFE_INTEGER;
  function rejects(overrides, score, won) {
    const profile = { xp: 20, matches: 3, wins: 2, ...overrides };
    const before = { ...profile };
    assert.throws(() => awardCombatMatch(profile, score, won));
    assert.deepEqual(profile, before);
  }
  for (const value of [-1, Infinity, -Infinity, NaN, "1", null, undefined, max + 1]) {
    if (value !== undefined) assert.throws(() => rankProgress(value), RangeError);
    rejects({}, value, false);
    for (const field of ["xp", "matches", "wins"]) rejects({ [field]: value }, 0, true);
  }
  for (const field of ["xp", "matches", "wins"]) rejects({ [field]: 1.5 }, 0, false);
  rejects({}, 50, "false");
  rejects({ wins: 4 }, 0, false);
  rejects({ xp: max - 599 }, 0, true);
  rejects({ matches: max }, 0, false);
  rejects({ matches: max, wins: max }, 0, true);
  rejects({}, max, false);
});
