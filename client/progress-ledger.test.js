import { test } from "node:test";
import assert from "node:assert/strict";
import { ProgressLedger, emptyProfile, profileDelta, GROWTH_PREFIX, LEGACY_PREFIX, LOADOUT_PREFIX, UNLOCKS_PREFIX } from "./progress-ledger.js";
import { LEGACY_ENTITLED_WEAPONS, WEAPON_UNLOCKABLE_ATTACHMENTS } from "./weapon-catalog.js";

const progress = (xp, kills = 0) => {
  const p = emptyProfile(); p.xp = xp; p.kills = p.weapons.ar.kills = kills;
  p.matches = xp ? 1 : 0; p.wins = xp ? 1 : 0; return p;
};
const build = primary => ({ primary, builds: { ar: { optic: "irons", magazine: "extended", camo: "gold" } } });
function store() { const data = new Map(); return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }; }
function open(storage, component, data = {}, identity = "player") {
  const ledger = new ProgressLedger(storage); ledger.open({ identity, component, data }); return ledger;
}

test("concurrent devices merge growth, legacy baselines and latest loadouts without overwriting another component", () => {
  const a = open(store(), "device-A"), b = open(store(), "device-B");
  a.importLegacy(progress(300, 2)); b.importLegacy(progress(200, 4));
  a.record(progress(100, 1)); b.record(progress(200, 2));
  a.saveLoadout(build("smg"), 1000); b.saveLoadout(build("shotgun"), 2000);
  // Both built their writes against the same empty cloud. Reverse arrival order.
  const cloud = { ...b.writes(), ...a.writes() };
  assert.equal(Object.keys(cloud).length, 6);
  const c = open(store(), "device-C", cloud);
  assert.equal(c.total().xp, 600);
  assert.equal(c.total().kills, 7);
  assert.equal(c.preferences.value.primary, "shotgun");
  assert.deepEqual(c.writes(), {}, "reading another device must not allocate copies of all its keys");
  c.importLegacy(progress(300, 2));
  const restored = open(store(), "device-D", { ...cloud, ...c.writes() });
  assert.equal(restored.total().xp, 600, "the same old save must not be imported twice");
  assert.equal(restored.total().kills, 7);
  for (const [key, value] of Object.entries(cloud)) {
    assert.ok([GROWTH_PREFIX, LEGACY_PREFIX, LOADOUT_PREFIX].some(prefix => key.startsWith(prefix)));
    assert.ok(Buffer.byteLength(value) <= 1024);
  }
});

test("reload restores unsynced growth, while another account with the same device receives none of it", () => {
  const storage = store(), a = open(storage, "device-A");
  a.record(progress(350, 2)); a.saveLoadout(build("smg"), 1000);
  const reloaded = open(storage, "device-A");
  assert.equal(reloaded.total().xp, 350);
  assert.equal(reloaded.preferences.value.primary, "smg");
  const another = open(storage, "device-A", {}, "another-player");
  assert.deepEqual(another.total(), emptyProfile()); assert.equal(another.preferences, null);
  a.mergeCloud(a.writes());
  assert.equal(a.pending(), false);
  reloaded.mergeCloud(a.data);
  assert.equal(reloaded.total().xp, 350);
});

test("malformed, future-schema and overflowing cloud records are never silently replaced", () => {
  for (const raw of ['{', '{"v":2}', JSON.stringify({ v: 1, p: { ...progress(0), xp: -1 } })]) {
    const ledger = new ProgressLedger(store());
    assert.throws(() => ledger.open({ identity: "a", component: "device", data: { [GROWTH_PREFIX + "old"]: raw } }));
    assert.deepEqual(ledger.writes(), {});
  }
  const max = progress(Number.MAX_SAFE_INTEGER);
  assert.throws(() => open(store(), "device", { [GROWTH_PREFIX + "a"]: JSON.stringify({ v: 1, p: max }), [GROWTH_PREFIX + "b"]: JSON.stringify({ v: 1, p: progress(1) }) }));
});

test("legacy progress without the newly added M200 counter still loads", () => {
  const legacy = progress(120, 3);
  delete legacy.weapons.m200;
  delete legacy.allAttachmentsUnlocked;
  const storage = store();
  const ledger = open(storage, "legacy", {
    [GROWTH_PREFIX + "old-device"]: JSON.stringify({ v: 1, p: legacy }),
  });
  assert.equal(ledger.total().weapons.m200.kills, 0);
  assert.equal(ledger.total().weapons.ar.kills, 3);
  assert.equal(ledger.total().allAttachmentsUnlocked, true, "an existing cloud profile is migrated as a veteran profile");
});

test("RPK challenge counters migrate from older saves and merge with the growth ledger", () => {
  const old = progress(80, 4);
  delete old.allAttachmentsUnlocked;
  old.kills = 8;
  old.weapons.rpk.kills = 4;
  const ledger = open(store(), "rpk-challenges", { [GROWTH_PREFIX + "old"]: JSON.stringify({ v: 1, p: old }) });
  assert.deepEqual(ledger.total().weapons.rpk, { kills: 4, headshots: 0, adsKills: 0, hipfireKills: 0, longshots: 0, multikills: 0 });
  assert.equal(ledger.total().allAttachmentsUnlocked, true);
  const delta = emptyProfile();
  delta.kills = delta.weapons.rpk.kills = 3;
  delta.weapons.rpk.adsKills = 2;
  delta.weapons.rpk.longshots = 1;
  ledger.record(delta);
  const merged = open(store(), "rpk-challenges-next", { [GROWTH_PREFIX + "old"]: JSON.stringify({ v: 1, p: old }), ...ledger.writes() });
  assert.equal(merged.total().weapons.rpk.kills, 7);
  assert.equal(merged.total().weapons.rpk.adsKills, 2);
  assert.equal(merged.total().weapons.rpk.longshots, 1);
  assert.equal(merged.total().allAttachmentsUnlocked, true, "a new device cannot remove the one-time entitlement");
});

test("new profiles start locked and the legacy entitlement merges monotonically", () => {
  const fresh = emptyProfile();
  assert.equal(fresh.allAttachmentsUnlocked, false);
  const updated = { ...fresh, allAttachmentsUnlocked: true };
  const legacyDelta = profileDelta(updated, fresh);
  assert.equal(legacyDelta.allAttachmentsUnlocked, true);
  assert.equal(profileDelta(updated, updated).allAttachmentsUnlocked, false);
  const ledger = open(store(), "entitlement");
  ledger.record(legacyDelta);
  ledger.record(fresh);
  assert.equal(ledger.total().allAttachmentsUnlocked, true);
});

test("two same-browser ledgers reread durable counters before adding new work", () => {
  const storage = store(), a = open(storage, "device"), b = open(storage, "device");
  a.record(progress(100, 1)); b.record(progress(200, 2));
  a.mergeLocal();
  assert.equal(a.total().xp, 300); assert.equal(a.total().kills, 3);
});

test("divergent legacy weapon mastery remains consistent and repeated imports are idempotent", () => {
  const a = progress(100, 10), b = progress(200, 0);
  b.kills = b.weapons.smg.kills = 15;
  const ledger = open(store(), "device");
  ledger.importLegacy(a); ledger.importLegacy(b); ledger.importLegacy(a);
  assert.equal(ledger.total().kills, 25);
  assert.equal(ledger.total().weapons.ar.kills, 10);
  assert.equal(ledger.total().weapons.smg.kills, 15);
  assert.equal(ledger.total().xp, 200);
});

test("invalid later restores and oversized loadouts leave the last usable pending save intact", () => {
  const ledger = open(store(), "device"); ledger.record(progress(10, 2)); ledger.saveLoadout(build("ar"), 100);
  const before = ledger.writes();
  assert.throws(() => ledger.mergeCloud({ [GROWTH_PREFIX + "huge"]: JSON.stringify({ v: 1, p: progress(Number.MAX_SAFE_INTEGER) }) }));
  assert.equal(ledger.total().xp, 10); assert.deepEqual(ledger.writes(), before);
  const oversized = { primary: "ar", builds: Object.fromEntries(["ar", "smg", "shotgun", "pistol"].map(id => [id,
    Object.fromEntries(["optic", "muzzle", "underbarrel", "magazine", "stock", "camo"].map(part => [part, "x".repeat(48)]))])) };
  assert.throws(() => ledger.saveLoadout(oversized, 200));
  assert.deepEqual(ledger.writes(), before);
});

test("all 10 maxed weapons serialize safely under the 1024-byte Toy cloud value limit and round-trip losslessly", () => {
  const full = emptyProfile();
  full.xp = 987654; full.matches = 800; full.wins = 512; full.allAttachmentsUnlocked = true;
  let totalKills = 0;
  for (const id of Object.keys(full.weapons)) {
    full.weapons[id] = { kills: 500, headshots: 180, adsKills: 240, hipfireKills: 120, longshots: 95, multikills: 48 };
    totalKills += 500;
  }
  full.kills = totalKills;
  const fullLoadout = {
    primary: "mk14",
    builds: {
      ar: { optic: "prism", muzzle: "suppressor", underbarrel: "vgrip", magazine: "ext", stock: "light", camo: "obsidian" },
      smg: { optic: "holo", muzzle: "comp", underbarrel: "laser", magazine: "fast", stock: "light", camo: "gold" },
      shotgun: { optic: "reflex", muzzle: "choke", underbarrel: "laser", magazine: "ext", stock: "heavy", camo: "damascus" },
      pistol: { optic: "reflex", muzzle: "suppressor", underbarrel: "laser", magazine: "ext", camo: "carbon" },
      m200: { optic: "m200long", muzzle: "m200quiet", underbarrel: "m200light", magazine: "m200ext", stock: "m200padded", camo: "obsidian" },
      rpk: { optic: "rpkscope", muzzle: "rpkquiet", underbarrel: "rpkfold", magazine: "rpk75", stock: "rpkfoldstock", camo: "gold" },
      acr: { optic: "acrholo", muzzle: "acrquiet", underbarrel: "acrangled", magazine: "acr45", stock: "acrlight", camo: "damascus" },
      vector: { optic: "vecreflex", muzzle: "vecquiet", underbarrel: "veclaser", magazine: "vec40", stock: "vecstock", camo: "topo" },
      scar: { optic: "scarprism", muzzle: "scarquiet", underbarrel: "scarbipod", magazine: "scar30", stock: "scarlight", camo: "obsidian" },
      mk14: { optic: "mk14scope", muzzle: "mk14quiet", underbarrel: "mk14light", magazine: "mk1430", stock: "mk14compact", camo: "gold" },
    },
  };
  const a = open(store(), "max-device");
  a.record(full);
  a.recordUnlocks({
    unlockedWeapons: ["acr", "vector", "scar", "mk14"],
    unlockedAttachments: Object.fromEntries(Object.entries(WEAPON_UNLOCKABLE_ATTACHMENTS).map(([w, ids]) => [w, [...ids]])),
  });
  a.saveLoadout(fullLoadout, 5000);
  const writes = a.writes();
  assert.equal(Object.keys(writes).length, 3, "writes growth, loadout, and compact bitmask unlocks");
  for (const value of Object.values(writes)) {
    assert.ok(Buffer.byteLength(value) <= 1024, `serialized cloud entry exceeded 1024 bytes: ${Buffer.byteLength(value)}`);
  }
  const b = open(store(), "other-device", writes);
  const expected = {
    ...full,
    unlockedWeapons: ["acr", "vector", "scar", "mk14"],
    unlockedAttachments: Object.fromEntries(Object.entries(WEAPON_UNLOCKABLE_ATTACHMENTS).map(([w, ids]) => [w, [...ids]])),
  };
  assert.deepEqual(b.total(), expected);
  assert.deepEqual(b.preferences.value, fullLoadout);
  assert.deepEqual(b.writes(), {}, "reading an already-migrated cloud with gh_unlocks_v1_* allocates zero duplicate keys");
});

test("Era 1 players (Nov 24 – Dec 6, allAttachmentsUnlocked=false) recover every attachment earned under old 8/16/24 rules and equipped cloud builds", () => {
  const era1 = emptyProfile();
  era1.allAttachmentsUnlocked = false;
  era1.xp = 4200; era1.matches = 4; era1.wins = 2; era1.kills = 26;
  // Under old Era 1 rules: 26 AR kills + 12 ADS + 8 hipfire + 6 headshots + 6 longshots + 2 multikills
  // unlocked irons/holo/prism, suppressor/comp, vgrip/angled, ext/fast, light/heavy —
  // whereas Arsenal v2 raised tier 2/3 to 62–208 kills!
  era1.weapons.ar = { kills: 26, headshots: 6, adsKills: 12, hipfireKills: 8, longshots: 6, multikills: 2 };
  const cloud = {
    [GROWTH_PREFIX + "era1-pc"]: JSON.stringify({ v: 1, p: era1 }),
    [LOADOUT_PREFIX + "era1-pc"]: JSON.stringify({
      v: 1, at: 1000, device: "era1-pc",
      value: { primary: "ar", builds: { ar: { optic: "prism", muzzle: "brake" }, m200: { optic: "m200long" } } },
    }),
  };
  const ledger = open(store(), "current-pc", cloud);
  const restored = ledger.total();
  assert.equal(restored.allAttachmentsUnlocked, false, "Era 1 player does NOT get unearned veteran blanket unlock");
  assert.ok(restored.unlockedAttachments.ar.includes("holo"), "Era 1 tier-2 optic recovered");
  assert.ok(restored.unlockedAttachments.ar.includes("prism"), "Era 1 tier-3 optic recovered");
  assert.ok(restored.unlockedAttachments.ar.includes("suppressor"), "Era 1 muzzle recovered");
  assert.ok(restored.unlockedAttachments.ar.includes("vgrip"), "Era 1 underbarrel recovered");
  assert.ok(restored.unlockedAttachments.ar.includes("ext"), "Era 1 magazine recovered");
  assert.ok(restored.unlockedAttachments.ar.includes("light"), "Era 1 stock recovered");
  assert.ok(restored.unlockedAttachments.ar.includes("brake"), "cloud-loadout equipped attachment recovered");
  assert.ok(restored.unlockedAttachments.m200.includes("m200long"), "other weapon cloud-loadout attachment recovered");
  assert.equal(restored.unlockedAttachments.acr, undefined, "new Arsenal v2 weapons stay locked for fresh progression");
  // Pure read does not allocate writes until explicit archival
  assert.deepEqual(ledger.writes(), {});
  assert.equal(ledger.archiveRecoveredUnlocks(), true);
  const archived = ledger.writes();
  assert.ok(archived[UNLOCKS_PREFIX + "current-pc"], "recovered unlocks serialize into gh_unlocks_v1_*");
  assert.ok(Buffer.byteLength(archived[UNLOCKS_PREFIX + "current-pc"]) <= 1024);

  // Another device opening the archived cloud retains EVERY recovered unlock with zero extra writes
  const secondDevice = open(store(), "phone", { ...cloud, ...archived });
  assert.deepEqual(secondDevice.total().unlockedAttachments, restored.unlockedAttachments);
  assert.deepEqual(secondDevice.writes(), {});
});

test("pre-growth Era 0 veterans with gh_kills_v1_* (even after a later device wrote allAttachmentsUnlocked=false) recover all 6 legacy weapons", () => {
  const laterGrowth = emptyProfile();
  laterGrowth.allAttachmentsUnlocked = false;
  laterGrowth.xp = 600; laterGrowth.matches = 1; laterGrowth.kills = 4; laterGrowth.weapons.ar.kills = 4;
  const cloud = {
    "gh_kills_v1_old-era0": JSON.stringify({ online: 120, training: 45 }),
    [GROWTH_PREFIX + "later-device"]: JSON.stringify({ v: 1, p: laterGrowth }),
  };
  const ledger = open(store(), "current", cloud);
  const restored = ledger.total();
  assert.equal(restored.allAttachmentsUnlocked, true, "orphan pre-growth gh_kills_v1_* proves Era 0 veteran status");
  for (const w of LEGACY_ENTITLED_WEAPONS) {
    assert.deepEqual(restored.unlockedAttachments[w], [...WEAPON_UNLOCKABLE_ATTACHMENTS[w]], `legacy weapon ${w} keeps all attachments`);
  }
  assert.equal(restored.unlockedAttachments.acr, undefined, "new guns still require unlocking");
  assert.equal(ledger.archiveRecoveredUnlocks(), true);
  const writes = ledger.writes();
  assert.ok(writes[UNLOCKS_PREFIX + "current"]);
  assert.ok(writes[LEGACY_PREFIX + "current"]);
});

test("explicit unlocks merge monotonically across concurrent devices and never shrink", () => {
  const a = open(store(), "pc"), b = open(store(), "phone");
  assert.equal(a.recordUnlocks({ unlockedWeapons: ["acr"], unlockedAttachments: { ar: ["holo"], acr: ["acrreflex"] } }), true);
  assert.equal(b.recordUnlocks({ unlockedWeapons: ["vector"], unlockedAttachments: { ar: ["suppressor"], vector: ["veclaser"] } }), true);
  const cloud = { ...a.writes(), ...b.writes() };
  const merged = open(store(), "tablet", cloud);
  assert.deepEqual(merged.total().unlockedWeapons, ["acr", "vector"]);
  assert.deepEqual(merged.total().unlockedAttachments.ar, ["holo", "suppressor"]);
  assert.deepEqual(merged.total().unlockedAttachments.acr, ["acrreflex"]);
  assert.deepEqual(merged.total().unlockedAttachments.vector, ["veclaser"]);
  assert.deepEqual(merged.writes(), {});
});

test("brand-new accounts start with zero recovered unlocks and empty writes", () => {
  const fresh = open(store(), "new-user", {});
  assert.equal(fresh.total().allAttachmentsUnlocked, false);
  assert.deepEqual(fresh.total().unlockedWeapons, []);
  assert.deepEqual(fresh.total().unlockedAttachments, {});
  assert.equal(fresh.archiveRecoveredUnlocks(), false);
  assert.deepEqual(fresh.writes(), {});
});
