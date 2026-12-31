import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { CAMO_CATALOG } from "../client/camo-catalog.js";
import { recordCombatKill } from "../client/combat-progress.js";
import { emptyProfile, profile, WEAPON_IDS } from "../client/progress-ledger.js";
import { installWeaponChallenges, weaponChallengeCatalog } from "../client/rpk-challenges.js";
import { CAMO_CHALLENGE_WEAPONS } from "../client/weapon-catalog.js";

// The renderer's old bridge is the reference. Only evaluate its camo data,
// status functions and kill method. Never boot the renderer or use a real save.
function legacyOracle() {
  const source = readFileSync(new URL("../dist/game.js", import.meta.url), "utf8");
  function anchor(text) {
    const index = source.indexOf(text);
    assert.ok(index >= 0 && index === source.lastIndexOf(text), `missing or ambiguous renderer anchor ${text}`);
    return index;
  }
  const catalog = source.slice(anchor('yr=[{id:"factory"'), anchor(",Gw=["));
  const functions = source.slice(anchor("function s5(o,t){"), anchor("function vI(o,t){"));
  const method = source.slice(anchor("recordKill:(w,h,c)=>{"), anchor(",awardMatch:"));
  assert.match(functions, /function o2\(o,t\).*function yI\(o,t\)/);
  const scope = { mi: emptyProfile(), rR() {} };
  const bridge = {
    readProfile: () => scope.mi,
    readLoadout: () => ({ primary: "ar", builds: {} }),
  };
  // Installation also publishes two globals. Keep the hooks exclusive to the
  // reference context so the implementation under test cannot rely on them.
  const hooks = ["GHWeaponChallenges", "GHRPKChallenges"];
  const saved = hooks.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  try {
    scope.GHWeaponChallenges = installWeaponChallenges({
      runtime: { ctx: { hud: { menus: {} } } }, bridge, progression: {},
    });
  } finally {
    hooks.forEach((key, i) => {
      if (saved[i]) Object.defineProperty(globalThis, key, saved[i]);
      else delete globalThis[key];
    });
  }
  const legacy = runInNewContext(`const ${catalog};${functions};({yr,Ol,${method}})`, scope);
  assert.deepEqual([...legacy.Ol], WEAPON_IDS);
  assert.equal(legacy.Ol.length, 10);
  assert.equal(legacy.yr.length, 10);
  assert.deepEqual(CAMO_CATALOG, structuredClone(legacy.yr));
  return {
    camos: [...legacy.yr].filter(camo => camo.id !== "factory"),
    kill(p, weapon, head, delta, challenge) {
      // The original native-progress caller handled score gaps and non-gun
      // kills before calling the bridge, which only ever records one gun kill.
      if (!legacy.Ol.includes(weapon)) {
        p.kills += delta;
        return [];
      }
      scope.mi = p;
      if (delta > 1) p.kills += delta - 1;
      return legacy.recordKill(weapon, !!head, delta === 1 ? challenge : null);
    },
  };
}

const reference = legacyOracle();
const { camos, attachments } = weaponChallengeCatalog();
const baseWeapons = ["ar", "smg", "shotgun", "pistol", "m200"];
const flags = { adsKills: "ads", hipfireKills: "hipfire", longshots: "longshot", multikills: "multikill" };

function seed(weapon, stats, { wins = 5, archived = [], veteran = false, gold = [] } = {}) {
  const p = emptyProfile();
  p.matches = 10;
  p.wins = wins;
  p.allAttachmentsUnlocked = veteran;
  if (archived.length) p.unlockedAttachments[weapon] = archived;
  for (const id of gold) Object.assign(p.weapons[id], { kills: 150, headshots: 30 });
  Object.assign(p.weapons[weapon], stats);
  p.kills = Object.values(p.weapons).reduce((sum, entry) => sum + entry.kills, 0);
  return profile(p);
}

function check(p, weapon, head, delta = 1, challenge = null) {
  const before = p.weapons[weapon];
  const message = JSON.stringify({ weapon, before, delta, head, challenge, wins: p.wins, archived: p.unlockedAttachments });
  const expected = structuredClone(p);
  const items = reference.kill(expected, weapon, head, delta, challenge);
  const actual = recordCombatKill(p, weapon, head, delta, challenge);
  assert.deepEqual(p, expected, message);
  // structuredClone normalizes the VM realm while preserving ordered, full item records.
  assert.deepEqual(actual, structuredClone(items), message);
  return actual.map(camo => camo.id);
}

for (const weapon of WEAPON_IDS) {
  const extended = CAMO_CHALLENGE_WEAPONS.has(weapon);
  const otherBase = baseWeapons.filter(id => id !== weapon);
  const archived = Object.keys(attachments[weapon]);

  test(`${weapon} matches the renderer at every kill from 1 through 250 and unlocks every camo once`, () => {
    const p = seed(weapon, {}, { gold: extended ? [] : otherBase });
    const earned = [];
    for (let n = 1; n <= 250; n++) {
      earned.push(...check(p, weapon, n % 4 === 0, 1, {
        ads: n % 2 === 1, hipfire: n % 2 === 0, longshot: n % 2 === 1, multikill: n % 3 === 0,
      }));
    }
    assert.deepEqual(earned.sort(), reference.camos.map(camo => camo.id).sort());
  });

  test(`${weapon} checks each kill, headshot and challenge threshold independently`, () => {
    for (const { id, need } of reference.camos) {
      if (id === "obsidian") continue;
      const requirements = extended ? camos[id] : need;
      for (const [field, target] of Object.entries(requirements)) {
        // Put every other requirement exactly at its threshold. Test both the
        // event just short of this target and the event that actually meets it.
        for (const remaining of [2, 1]) {
          const stats = { kills: 40, ...requirements, [field]: target - remaining };
          const challenge = flags[field] ? { [flags[field]]: true } : null;
          const unlocked = check(seed(weapon, stats), weapon, field === "headshots", 1, challenge);
          assert.equal(unlocked.includes(id), remaining === 1, `${id}: ${field} ${target - remaining + 1}/${target}`);
        }
      }
    }
  });

  test(`${weapon} preserves simultaneous unlock order and counts only one gun kill after a score gap`, () => {
    if (extended) {
      // The renderer awards the headshot camo before applying the ADS challenge.
      const p = seed(weapon, { kills: 24, headshots: 7, adsKills: 7 });
      assert.deepEqual(check(p, weapon, true, 1, { ads: true }), ["tigerstripe", "fracture"]);
    } else {
      assert.deepEqual(check(seed(weapon, { kills: 4, headshots: 4 }), weapon, true), ["dune", "tigerstripe"]);
    }
    const p = seed(weapon, { kills: 4, headshots: 4 });
    const challenge = { ads: true, longshot: true, multikill: true };
    check(p, weapon, true, 4, challenge);
    assert.equal(p.kills, 8);
    assert.equal(p.weapons[weapon].kills, 5);
    assert.equal(p.weapons[weapon].headshots, 5);
    assert.equal(p.weapons[weapon].adsKills, 0);
    assert.deepEqual(check(p, weapon, false, 1, challenge), []);
    assert.equal(p.weapons[weapon].adsKills, 1);
  });

  if (!extended) {
    test(`${weapon} uses its original roster for the final gold and obsidian`, () => {
      const roster = otherBase.filter(id => weapon === "m200" || id !== "m200");
      const stats = { kills: 149, headshots: 29 };
      const missing = seed(weapon, stats, { gold: roster.slice(1) });
      assert.deepEqual(check(missing, weapon, true), ["gold"]);
      const last = seed(weapon, stats, { gold: roster });
      assert.deepEqual(check(last, weapon, true), ["gold", "obsidian"]);
      assert.deepEqual(check(last, weapon, true), []);
    });
  } else {
    test(`${weapon} obsidian respects wins, archived attachments, legacy grants and gold`, () => {
      const stats = { kills: 159, headshots: 25, adsKills: 30 };
      const short = seed(weapon, { ...stats, kills: 158 }, { archived });
      assert.deepEqual(check(short, weapon, false), []);
      for (const [options, eligible] of [
        [{ archived, wins: 4 }, false],
        [{ archived, wins: 5 }, true],
        [{ archived: archived.slice(0, -1) }, false],
        [{ veteran: true }, weapon === "rpk"],
      ]) {
        const p = seed(weapon, stats, options);
        assert.equal(check(p, weapon, false).includes("obsidian"), eligible);
      }
      const p = seed(weapon, { ...stats, adsKills: 29 }, { archived });
      assert.deepEqual(check(p, weapon, false), []);
      assert.deepEqual(check(p, weapon, false, 1, { ads: true }), ["gold", "obsidian"]);
      assert.deepEqual(check(p, weapon, false, 1, { ads: true }), []);
    });

    test(`${weapon} awards obsidian on the challenge that completes its final attachment`, () => {
      const [last, { need }] = Object.entries(attachments[weapon]).find(
        ([, { need }]) => need.longshots || need.multikills,
      );
      const field = need.longshots ? "longshots" : "multikills";
      const p = seed(weapon, { kills: 210, headshots: 50, adsKills: 60, [field]: need[field] - 1 }, {
        archived: archived.filter(id => id !== last),
      });
      assert.deepEqual(check(p, weapon, false), []);
      assert.ok(check(p, weapon, false, 1, { [flags[field]]: true }).includes("obsidian"));
      assert.deepEqual(check(p, weapon, false, 1, { [flags[field]]: true }), []);
    });
  }
}

test("melee and grenade kills add only to the overall total, including gaps", () => {
  const p = emptyProfile();
  for (const weapon of ["melee", "frag"]) {
    for (const delta of [1, 4]) {
      assert.deepEqual(check(p, weapon, true, delta, { hipfire: true, multikill: true }), []);
    }
  }
  assert.deepEqual(p, { ...emptyProfile(), kills: 10 });
});
