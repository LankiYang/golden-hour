import { test } from "node:test";
import assert from "node:assert/strict";
import { recordCombatKill } from "./combat-progress.js";
import {
  GROWTH_PREFIX, LEGACY_KEY, LOADOUT_KEY, ProgressLedger, UNLOCKS_PREFIX,
  emptyProfile, profile, profileDelta,
} from "./progress-ledger.js";
import { awardCombatMatch, rankProgress, xpForRank } from "./rank-progress.js";
import { computeEarnedUnlocks, weaponUnlockStatus } from "./rpk-challenges.js";
import { LEGACY_UNLOCKABLE_ATTACHMENTS, WEAPON_IDS } from "./weapon-catalog.js";

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

function open(component, data = {}, storage = memoryStorage()) {
  const ledger = new ProgressLedger(storage);
  ledger.open({ identity: "player", component, data: { ...data } });
  return ledger;
}

// The combat functions edit a normalized snapshot. Only its delta belongs to this device.
function edit(ledger, change) {
  const before = ledger.snapshot();
  const next = profile(before);
  change(next);
  assert.deepEqual(next, profile(next));
  assert.deepEqual(ledger.snapshot(), before);
  assert.equal(ledger.record(profileDelta(next, before)), true);
  assert.deepEqual(ledger.snapshot(), next);
  return next;
}

function assertSynced(ledger, cloud, expected) {
  for (let read = 0; read < 2; read++) {
    ledger.mergeCloud({ ...cloud });
    assert.deepEqual(ledger.snapshot(), expected);
    assert.deepEqual(ledger.writes(), {});
  }
  const fresh = open("reader", cloud);
  assert.deepEqual(fresh.snapshot(), expected);
  assert.equal(fresh.archiveRecoveredUnlocks(), false);
  assert.deepEqual(fresh.writes(), {});
}

test("a four-weapon legacy save gains its first M200 kill and promotion without copying veteran XP", () => {
  const old = {
    xp: 300, matches: 1, wins: 0, kills: 10,
    weapons: {
      ar: { kills: 4, headshots: 4 }, smg: { kills: 3, headshots: 1 },
      shotgun: { kills: 2, headshots: 0 }, pistol: { kills: 1, headshots: 0 },
    },
  };
  const cloud = { [LEGACY_KEY]: JSON.stringify({ v: 1, p: old }) };
  const ledger = open("pc", cloud);
  assert.equal(ledger.archiveRecoveredUnlocks(), true);
  const afterKill = edit(ledger, p => {
    assert.deepEqual(p.weapons.m200, emptyProfile().weapons.m200);
    const earned = recordCombatKill(p, "ar", true, 1, { ads: true });
    assert.deepEqual(earned.map(c => c.id), ["dune", "tigerstripe"]);
    recordCombatKill(p, "m200", false, 1, { ads: true, longshot: true });
  });
  assert.equal(afterKill.kills, 12);
  assert.deepEqual(afterKill.weapons.ar, {
    kills: 5, headshots: 5, adsKills: 1, hipfireKills: 0, longshots: 0, multikills: 0,
  });
  assert.deepEqual(afterKill.weapons.m200, {
    kills: 1, headshots: 0, adsKills: 1, hipfireKills: 0, longshots: 1, multikills: 0,
  });
  const result = edit(ledger, p => {
    const { before, after, gained } = awardCombatMatch(p, 100, true);
    assert.deepEqual([before.rank, after.rank, gained], [1, 2, 700]);
  });
  assert.deepEqual(result, { ...afterKill, xp: 1000, matches: 2, wins: 1 });
  assert.equal(result.allAttachmentsUnlocked, true);
  assert.deepEqual(result.unlockedAttachments, LEGACY_UNLOCKABLE_ATTACHMENTS);
  const writes = ledger.writes();
  assert.ok(writes[UNLOCKS_PREFIX + "pc"]);
  const { xp, matches, wins, kills } = JSON.parse(writes[GROWTH_PREFIX + "pc"]).p;
  assert.deepEqual([xp, matches, wins, kills], [700, 1, 1, 2]);
  assertSynced(ledger, { ...cloud, ...writes }, result);
});

test("old mastery and equipped unlocks survive a challenge camo, a rank gate and a cloud rewrite", () => {
  const old = {
    xp: 4400, matches: 4, wins: 2, kills: 49, allAttachmentsUnlocked: false,
    weapons: { ar: [16, 3, 8], m200: [19, 5], rpk: [14, 3, 9, 4, 1, 1] },
  };
  const cloud = {
    [GROWTH_PREFIX + "desk"]: JSON.stringify({ v: 1, p: old }),
    [LOADOUT_KEY]: JSON.stringify({ v: 1, at: 1, device: "desk",
      value: { primary: "m200", builds: { m200: { optic: "m200long" } } } }),
  };
  const ledger = open("desk", cloud);
  assert.equal(ledger.archiveRecoveredUnlocks(), true);
  const saved = ledger.snapshot();
  assert.ok(saved.unlockedAttachments.ar.includes("holo"));
  assert.ok(saved.unlockedAttachments.m200.includes("m200long"));
  const result = edit(ledger, p => {
    const earned = recordCombatKill(p, "rpk", false, 1, { hipfire: true, multikill: true });
    assert.deepEqual(earned.map(c => c.id), ["timberline"]);
    assert.equal(weaponUnlockStatus(p, "acr").done, false);
    assert.equal(awardCombatMatch(p, 100, true).after.rank, 4);
    assert.equal(weaponUnlockStatus(p, "acr").done, true);
  });
  assert.deepEqual(result.weapons.rpk, {
    kills: 15, headshots: 3, adsKills: 9, hipfireKills: 5, longshots: 1, multikills: 2,
  });
  assert.deepEqual(result.unlockedAttachments, saved.unlockedAttachments);
  assert.equal(ledger.recordUnlocks(computeEarnedUnlocks(result)), true);
  const expected = { ...result, unlockedWeapons: ["acr"] };
  assert.equal(expected.allAttachmentsUnlocked, false);
  assertSynced(ledger, { ...cloud, ...ledger.writes() }, expected);
});

test("a capped profile keeps surplus XP and only the final known weapon across a kill gap", () => {
  const full = {
    xp: xpForRank(55), matches: 800, wins: 512, kills: 500 * WEAPON_IDS.length,
    allAttachmentsUnlocked: false,
    weapons: Object.fromEntries(WEAPON_IDS.map(id => [id, [500, 180, 240, 120, 95, 48]])),
  };
  const key = GROWTH_PREFIX + "max";
  const ledger = open("max", { [key]: JSON.stringify({ v: 1, p: full }) });
  ledger.archiveRecoveredUnlocks();
  const before = ledger.snapshot();
  const result = edit(ledger, p => {
    assert.deepEqual(recordCombatKill(p, "mk14", true, 3, { ads: true, longshot: true }), []);
    assert.deepEqual(recordCombatKill(p, "grenade", true, 1, { multikill: true }), []);
    const { after } = awardCombatMatch(p, 150, false);
    assert.deepEqual([after.rank, after.into, after.t], [55, 400, 1]);
  });
  assert.deepEqual(result, {
    ...before, xp: full.xp + 400, matches: 801, kills: full.kills + 4,
    weapons: { ...before.weapons, mk14: { ...before.weapons.mk14, kills: 501, headshots: 181 } },
  });
  const writes = ledger.writes();
  assert.ok(Array.isArray(JSON.parse(writes[key]).p.weapons.mk14));
  for (const value of Object.values(writes)) assert.ok(Buffer.byteLength(value) <= 1024);
  assertSynced(ledger, writes, result);
});

test("two devices reconnect in reverse order and credit their shared legacy save only once", () => {
  const old = profile({
    xp: 4000, matches: 4, wins: 2, kills: 48, weapons: { ar: [48, 8] },
    unlockedWeapons: ["vector"], unlockedAttachments: { ar: ["prism"] },
  });
  const disk = memoryStorage();
  const pc = open("pc", {}, disk), phone = open("phone");
  pc.importLegacy(old);
  phone.importLegacy(old);
  edit(pc, p => {
    recordCombatKill(p, "ar", true, 1, { ads: true, longshot: true });
    awardCombatMatch(p, 100, true);
  });
  const first = pc.writes();
  const second = edit(phone, p => {
    recordCombatKill(p, "ar", false, 1, { hipfire: true, multikill: true });
    awardCombatMatch(p, 150, false);
  });
  const cloud = phone.writes();
  pc.open({ identity: "player", component: "other", data: cloud });
  assert.deepEqual(pc.snapshot(), second, "unsent PC progress stays with its own component");
  assert.deepEqual(pc.writes(), {});

  const resumed = open("pc", cloud, disk);
  assert.deepEqual(resumed.writes(), first, "pending writes exclude the other device's award");
  const expected = {
    ...old, xp: 5100, matches: 6, wins: 3, kills: 50,
    weapons: { ...old.weapons, ar: {
      kills: 50, headshots: 9, adsKills: 1, hipfireKills: 1, longshots: 1, multikills: 1,
    } },
  };
  assert.deepEqual(resumed.snapshot(), expected);
  assert.equal(rankProgress(resumed.snapshot().xp).rank, 4);
  const merged = { ...cloud, ...resumed.writes() };
  assertSynced(resumed, merged, expected);
  assertSynced(phone, merged, expected);
  const reopened = open("pc", merged, disk);
  reopened.importLegacy(old);
  assert.deepEqual(reopened.snapshot(), expected);
  assert.deepEqual(reopened.writes(), {});
});
