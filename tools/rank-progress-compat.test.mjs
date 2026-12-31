import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { emptyProfile } from '../client/progress-ledger.js';
import { awardCombatMatch, rankProgress } from '../client/rank-progress.js';

// Extract just the shipped rank table, zg and vI. The native save hook rR is
// inert here and each award gets its own in-memory profile.
const source = readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
function fragment(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && from === source.lastIndexOf(start) && to > from && to - from < 512,
    `expected one isolated native progression block starting with ${start}`);
  return source.slice(from, to);
}
const native = vm.runInNewContext(`
  let mi;
  function rR() {}
  ${fragment('var sR=', 'function s5(')}
  ${fragment('function vI(', 'function hZ(')}
  ({ cap: sR, threshold: nR, rank: zg, award(profile, score, won) {
    mi = profile;
    return vI(score, won);
  } })
`);

function checkRank(xp) {
  assert.deepEqual(rankProgress(xp), structuredClone(native.rank(xp)), `rank at ${xp} XP`);
}

function checkAward(xp, score, won) {
  const actual = Object.assign(emptyProfile(), { xp, matches: 9, wins: 4, kills: 21, unlockedWeapons: ['smg'] });
  Object.assign(actual.weapons.ar, { kills: 21, headshots: 5, adsKills: 7 });
  const expected = structuredClone(actual);
  const result = native.award(expected, score, won);
  const label = `xp=${xp} score=${score} won=${won}`;
  assert.deepEqual(awardCombatMatch(actual, score, won), structuredClone(result), `award ${label}`);
  assert.deepEqual(actual, expected, `profile after ${label}`);
}

test('rank details match the native game on both sides of every promotion and beyond rank 55', () => {
  assert.equal(native.cap, 55);
  checkRank(0);
  checkRank(1);
  for (let rank = 2; rank <= native.cap; rank++) {
    for (const offset of [-1, 0, 1]) checkRank(native.threshold(rank) + offset);
  }
  checkRank(native.threshold(native.cap + 1));
  checkRank(Number.MAX_SAFE_INTEGER);
});

test('native award, before/after ranks and counters agree when landing at each promotion', () => {
  for (const won of [false, true]) {
    const bonus = native.award(emptyProfile(), 0, won).gained;
    for (let rank = 2; rank <= native.cap; rank++) {
      for (const offset of [-1, 0, 1]) checkAward(native.threshold(rank) - bonus + offset, 0, won);
    }
  }
});

test('wins and losses preserve fractional rounding, multi-rank jumps and surplus XP at the cap', () => {
  const capXP = native.threshold(native.cap);
  for (const won of [false, true]) {
    for (const score of [0, .49, .5 - Number.EPSILON, .5, .51, 999.5, 1234.75]) {
      checkAward(0, score, won);
      checkAward(capXP + 1, score, won);
    }
    checkAward(0, native.threshold(17), won);
    checkAward(native.threshold(40), capXP, won);
  }
});

test('deterministic XP and score samples match native rank and award results', () => {
  let seed = 0x5eed;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 256; i++) {
    const xp = Math.floor(random() * native.threshold(native.cap + 2));
    checkRank(xp);
    checkAward(xp, random() * 50000, random() < .5);
  }
});
