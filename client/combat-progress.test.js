import { test } from "node:test";
import assert from "node:assert/strict";
import { CAMO_CATALOG } from "./camo-catalog.js";
import { recordCombatChallenge, recordCombatKill } from "./combat-progress.js";
import { emptyProfile } from "./progress-ledger.js";
import { CAMO_CHALLENGE_WEAPONS, WEAPON_UNLOCKABLE_ATTACHMENTS } from "./weapon-catalog.js";

function withStats(weapon, kills, stats = {}) {
  const profile = emptyProfile();
  profile.kills = kills;
  Object.assign(profile.weapons[weapon], { kills }, stats);
  return profile;
}

const camos = (...ids) => ids.map(id => CAMO_CATALOG.find(camo => camo.id === id));

test("legacy guns count challenge flags but earn camos from kills and headshots alone", () => {
  const profile = withStats("ar", 14, { headshots: 4 });
  const stats = profile.weapons.ar;
  const earned = recordCombatKill(profile, "ar", true, 1, { ads: 1, longshot: true, multikill: true });
  assert.deepEqual(earned, camos("timberline", "tigerstripe"));
  assert.equal(profile.weapons.ar, stats);
  assert.deepEqual(profile, withStats("ar", 15, { headshots: 5, adsKills: 1, longshots: 1, multikills: 1 }));
  assert.deepEqual(recordCombatKill(profile, "ar", false), []);
});

test("finishing the original Gold roster grants Obsidian before the M200 earns its own", () => {
  const profile = withStats("pistol", 149, { headshots: 29 });
  for (const weapon of ["ar", "smg", "shotgun"]) {
    Object.assign(profile.weapons[weapon], { kills: 150, headshots: 30 });
    profile.kills += 150;
  }
  assert.deepEqual(recordCombatKill(profile, "pistol", true), camos("gold", "obsidian"));
  Object.assign(profile.weapons.m200, { kills: 149, headshots: 29 });
  profile.kills += 149;
  assert.deepEqual(recordCombatKill(profile, "m200", true), camos("gold", "obsidian"));
});

test("a headshot camo precedes an earlier catalog entry earned by ADS on the same kill", () => {
  for (const weapon of CAMO_CHALLENGE_WEAPONS) {
    const profile = withStats(weapon, 24, { headshots: 7, adsKills: 7 });
    const kill = () => recordCombatKill(profile, weapon, true, 1, { ads: true });
    assert.deepEqual(kill(), camos("tigerstripe", "fracture"), weapon);
    assert.deepEqual(profile, withStats(weapon, 25, { headshots: 8, adsKills: 8 }));
    assert.deepEqual(kill(), [], weapon);
  }
});

test("multiple challenge camos on a single kill follow catalog order and never repeat", () => {
  const profile = withStats("vector", 89, { hipfireKills: 9, longshots: 18, multikills: 9 });
  const kill = () => recordCombatKill(profile, "vector", false, 1, { hipfire: true, multikill: true });
  assert.deepEqual(kill(), camos("carbon", "damascus"));
  assert.deepEqual(kill(), []);
});

test("the final attachment challenge can unlock Obsidian without editing archived unlocks", () => {
  const profile = withStats("acr", 159, { headshots: 28, adsKills: 30, multikills: 5 });
  profile.matches = profile.wins = 5;
  const archived = WEAPON_UNLOCKABLE_ATTACHMENTS.acr.filter(id => id !== "acrquiet");
  profile.unlockedAttachments.acr = [...archived];
  assert.deepEqual(recordCombatKill(profile, "acr", false), []);
  assert.deepEqual(recordCombatKill(profile, "acr", false, 1, { multikill: true }), camos("obsidian"));
  assert.deepEqual(profile.unlockedAttachments, { acr: archived });
  assert.deepEqual(profile.unlockedWeapons, []);
});

test("a gap credits the final weapon and headshot once without guessing challenge flags", () => {
  const profile = withStats("rpk", 24, { headshots: 7, adsKills: 7 });
  const challenge = { ads: true, longshot: true, multikill: true };
  assert.deepEqual(recordCombatKill(profile, "rpk", true, 4, challenge), camos("tigerstripe"));
  const expected = withStats("rpk", 25, { headshots: 8, adsKills: 7 });
  expected.kills = 28;
  assert.deepEqual(profile, expected);
  assert.deepEqual(recordCombatKill(profile, "rpk", false, 1, challenge), camos("fracture"));
});

test("grenades, melee and unknown IDs only advance total kills", () => {
  for (const weapon of ["frag", "melee", "unknown", "constructor", "__proto__", null]) {
    const profile = emptyProfile();
    assert.deepEqual(recordCombatKill(profile, weapon, true, 3, { ads: true }), []);
    assert.equal(recordCombatChallenge(profile, weapon, { hipfire: true }), false);
    assert.deepEqual(profile, { ...emptyProfile(), kills: 3 });
  }
});

test("classic training records only true challenge flags after an already credited kill", () => {
  const profile = withStats("m200", 2, { headshots: 1 });
  for (const challenge of [null, 1, {}, { ads: 1, hipfire: "true", longshot: false, other: true }]) {
    assert.equal(recordCombatChallenge(profile, "m200", challenge), false);
  }
  assert.equal(recordCombatChallenge(profile, "m200", { ads: true, longshot: true }), true);
  assert.equal(recordCombatChallenge(profile, "m200", { hipfire: true, multikill: true }), true);
  assert.deepEqual(profile, withStats("m200", 2, {
    headshots: 1, adsKills: 1, hipfireKills: 1, longshots: 1, multikills: 1,
  }));
});

test("invalid increments and challenge overflow leave the whole profile untouched", () => {
  const p = emptyProfile();
  p.weapons.ar.adsKills = Number.MAX_SAFE_INTEGER;
  const before = structuredClone(p);
  for (const delta of [0, -1, NaN, 0.5, Number.POSITIVE_INFINITY])
    assert.throws(() => recordCombatKill(p, "frag", false, delta), RangeError);
  assert.throws(() => recordCombatKill(p, "ar", true, 1, { ads: true }), RangeError);
  assert.throws(() => recordCombatChallenge(p, "ar", { ads: true }), RangeError);
  assert.deepEqual(p, before);
});
