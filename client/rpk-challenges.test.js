import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyProfile } from "./progress-ledger.js";
import * as ranks from "./rank-progress.js";
import {
  DEFAULT_PRIMARY_WEAPON, FREE_BASE_WEAPONS, SOCIAL_LOCKED_WEAPONS,
  SOCIAL_ONLY_WEAPONS, TWO_STEP_WEAPONS, WEAPON_CATALOG, WEAPON_IDS,
} from "./weapon-catalog.js";
import {
  installWeaponChallenges, isWeaponGrowthUnlocked, rankForXP, resolveWeaponGate,
  rpkCamoStatus, rpkChallengeCatalog, rpkAttachmentStatus,
  sanitizeWeaponBuild, weaponAttachmentStatus, weaponCamoStatus, weaponCamoUnlocked, weaponChallengeCatalog,
  weaponMasteryTrack, weaponUnlockStatus, WEAPON_UNLOCKS, xpForRank,
} from "./rpk-challenges.js";

test("legacy rank exports use the shared progression curve", () => {
  assert.equal(rankForXP, ranks.rankForXP);
  assert.equal(xpForRank, ranks.xpForRank);
});

test("every non-factory attachment on every weapon has its own challenge", () => {
  const catalog = weaponChallengeCatalog();
  const profile = emptyProfile();
  for (const [weapon, slots] of Object.entries(catalog.choices)) {
    for (const [slot, choices] of Object.entries(slots)) {
      for (const [index, id] of choices.entries()) {
        if (index === 0) {
          assert.equal(weaponAttachmentStatus(profile, weapon, id).done, true, `${weapon} ${slot} factory part stays free`);
          continue;
        }
        const challenge = catalog.attachments[weapon][id];
        assert.equal(challenge.weapon, weapon);
        assert.equal(challenge.slot, slot);
        assert.equal(weaponAttachmentStatus(profile, weapon, id).done, false, `${weapon} ${id} starts locked`);
      }
    }
  }
});

test("mastery ladder staggers milestones across slots so one match never bursts multiple unlocks", () => {
  const catalog = weaponChallengeCatalog();
  for (const weapon of Object.keys(catalog.choices)) {
    const track = weaponMasteryTrack(weapon);
    assert.ok(track.length >= 5, `${weapon} has multi-step mastery track`);
    // Every attachment on a weapon must occupy a distinct kill milestone
    const killsList = track.map(step => step.kills);
    for (let i = 1; i < killsList.length; i++) {
      assert.ok(
        killsList[i] > killsList[i - 1],
        `${weapon} milestones must strictly increase (${track[i - 1].id}:${killsList[i - 1]} vs ${track[i].id}:${killsList[i]})`,
      );
    }
    // Simulate a strong first match (16 kills + generous traits): at most 1 attachment unlocks on AR/SMG/SCAR/RPK, <=2 on sniper
    const match1 = emptyProfile();
    match1.weapons[weapon] = { kills: 16, headshots: 6, adsKills: 12, hipfireKills: 8, longshots: 6, multikills: 3 };
    const unlockedAfterMatch1 = track.filter(step => weaponAttachmentStatus(match1, weapon, step.id).done);
    const maxMatch1 = weapon === "m200" || weapon === "pistol" ? 1 : 1;
    assert.ok(
      unlockedAfterMatch1.length <= maxMatch1,
      `${weapon} unlocked too many attachments (${unlockedAfterMatch1.length}: ${unlockedAfterMatch1.map(s => s.id)}) in a single 16-kill match`,
    );
    // Final attachment requires sustained multi-match mastery (>= 100 kills on primary rifles/SMGs)
    if (["ar", "rpk", "acr", "vector", "scar", "mk14"].includes(weapon)) {
      assert.ok(killsList[killsList.length - 1] >= 140, `${weapon} capstone should require >=140 kills (got ${killsList[killsList.length - 1]})`);
    }
  }
});

test("challenge conditions match weapon class and never assign awkward off-role grinds", () => {
  const profile = emptyProfile();
  const prism = rpkAttachmentStatus(profile, "rpkprism");
  assert.match(prism.text, /击杀/);
  assert.match(prism.text, /ADS 击杀/);
  const m200Prism = weaponAttachmentStatus(profile, "m200", "m200prism");
  assert.match(m200Prism.text, /远距离击杀/);
  const silencer = weaponAttachmentStatus(profile, "ar", "suppressor");
  assert.match(silencer.text, /短时间连杀/);
  const mag = weaponAttachmentStatus(profile, "smg", "fast");
  assert.match(mag.text, /爆头/);
  assert.match(weaponAttachmentStatus(profile, "rpk", "rpkfast").text, /胜利对局/);

  // CQB weapons (Vector, SMG, Shotgun) never demand 35m longshots
  for (const cqb of ["vector", "smg", "shotgun"]) {
    for (const step of weaponMasteryTrack(cqb)) {
      assert.equal(step.need.longshots, undefined, `${cqb} ${step.id} should not demand longshots`);
    }
  }
  // Precision weapons (M200, Mk 14 EBR) never demand hipfire kills
  for (const prec of ["m200", "mk14"]) {
    for (const step of weaponMasteryTrack(prec)) {
      assert.equal(step.need.hipfireKills, undefined, `${prec} ${step.id} should not demand hipfireKills`);
    }
  }

  // Verify exact boundary on m200prism (scale 0.6 -> 9 kills, 4 longshots)
  const m200Need = weaponChallengeCatalog().attachments.m200.m200prism.need;
  profile.weapons.m200.kills = m200Need.kills;
  profile.weapons.m200.longshots = m200Need.longshots;
  assert.equal(weaponAttachmentStatus(profile, "m200", "m200prism").done, true);
  profile.weapons.m200.kills = m200Need.kills - 1;
  assert.equal(weaponAttachmentStatus(profile, "m200", "m200prism").done, false);
});

test("legacy entitlement preserves original 6 weapons while Arsenal v2 weapons progress fresh", () => {
  const fresh = emptyProfile();
  const m200Build = { optic: "m200long", muzzle: "m200quiet", underbarrel: "m200light", magazine: "m200fast", stock: "m200padded" };
  const acrBuild = { optic: "acrprism", muzzle: "acrquiet", underbarrel: "acrangled", magazine: "acr45", stock: "acrlight" };
  assert.deepEqual(sanitizeWeaponBuild(fresh, "m200", m200Build), {
    optic: "m200scope", muzzle: "none", underbarrel: "m200bipod", magazine: "std", stock: "std",
  });
  assert.deepEqual(sanitizeWeaponBuild(fresh, "acr", acrBuild), {
    optic: "irons", muzzle: "none", underbarrel: "none", magazine: "acr30", stock: "acrstd",
  });

  // Veteran flag unlocks legacy 6 weapons (ar/smg/shotgun/pistol/m200/rpk) only
  fresh.allAttachmentsUnlocked = true;
  assert.deepEqual(sanitizeWeaponBuild(fresh, "m200", m200Build), m200Build);
  for (const id of Object.keys(rpkChallengeCatalog().attachments)) assert.equal(rpkAttachmentStatus(fresh, id).done, true);
  // Brand-new Arsenal v2 weapons still require earning attachments!
  for (const w of ["acr", "vector", "scar", "mk14"]) {
    const track = weaponMasteryTrack(w);
    assert.equal(weaponAttachmentStatus(fresh, w, track[0].id).done, false, `veteran must still earn ${w} ${track[0].id}`);
  }
  assert.deepEqual(sanitizeWeaponBuild(fresh, "acr", acrBuild), {
    optic: "irons", muzzle: "none", underbarrel: "none", magazine: "acr30", stock: "acrstd",
  });
});

test("RPK camo challenges retain combined progress requirements", () => {
  const profile = emptyProfile();
  const stats = profile.weapons.rpk;
  stats.kills = 45; stats.headshots = 12; stats.longshots = 7;
  assert.equal(rpkCamoStatus(profile, "topo").done, false);
  stats.longshots = 8;
  assert.equal(rpkCamoStatus(profile, "topo").done, true);
  stats.kills = 160; stats.headshots = 30; stats.adsKills = 30; stats.multikills = 10; stats.longshots = 18;
  profile.wins = 5;
  assert.equal(rpkCamoStatus(profile, "obsidian").done, false, "the player must unlock all weapon attachments first");
  profile.allAttachmentsUnlocked = true;
  assert.equal(rpkCamoStatus(profile, "obsidian").done, true);
});

const camoWeapons = ["rpk", "acr", "vector", "scar", "mk14"];

test("camo status and Gunsmith preserve native fallbacks and only read the profile for challenges", t => {
  const profile = emptyProfile();
  let reads = 0;
  for (const key of ["GHWeaponChallenges", "GHRPKChallenges"]) {
    const previous = globalThis[key];
    t.after(() => {
      if (previous === undefined) delete globalThis[key];
      else globalThis[key] = previous;
    });
  }
  const api = installWeaponChallenges({
    runtime: { ctx: { hud: { menus: {} } } },
    progression: {},
    bridge: {
      readProfile() { reads++; return profile; },
      readLoadout: () => ({ primary: "ar", builds: {} }),
    },
  });
  const ids = Object.keys(weaponChallengeCatalog().camos);
  reads = 0;
  for (const weapon of ["ar", "smg", "shotgun", "pistol", "m200", "unknown"]) {
    for (const id of ["factory", ...ids, "unknown"]) {
      assert.equal(weaponCamoStatus(profile, weapon, id), null);
      assert.equal(api.camo(weapon, id), null);
    }
  }
  for (const weapon of camoWeapons) {
    const factory = { done: true, t: 1, text: "原厂涂装" };
    assert.deepEqual(weaponCamoStatus(null, weapon, "factory"), factory);
    assert.deepEqual(api.camo(weapon, "factory"), factory);
    assert.equal(weaponCamoStatus(profile, weapon, "unknown"), null);
    assert.equal(api.camo(weapon, "unknown"), null);
  }
  assert.equal(reads, 0);
  for (const weapon of camoWeapons) {
    profile.weapons[weapon].kills = 3;
    for (const id of ids) {
      const status = weaponCamoStatus(profile, weapon, id);
      assert.deepEqual(api.camo(weapon, id), status);
      if (weapon === "rpk") assert.deepEqual(rpkCamoStatus(profile, id), status);
    }
    assert.deepEqual(api.camo(weapon, "dune"), { done: false, t: .6, text: "3/5 击杀" });
  }
});

test("each camo checks all thresholds on the selected weapon", () => {
  for (const weapon of camoWeapons) {
    for (const [id, need] of Object.entries(weaponChallengeCatalog().camos)) {
      if (id === "obsidian") continue;
      const profile = emptyProfile();
      const stats = Object.assign(profile.weapons[weapon], need);
      assert.equal(weaponCamoStatus(profile, weapon, id).done, true, `${weapon} ${id}`);
      for (const key of Object.keys(need)) {
        stats[key]--;
        assert.equal(weaponCamoStatus(profile, weapon, id).done, false, `${weapon} ${id} ${key}`);
        stats[key]++;
      }
    }
  }
});

test("obsidian requires gold, all attachments, 160 kills and five account wins", () => {
  for (const weapon of camoWeapons) {
    const profile = emptyProfile();
    const stats = Object.assign(profile.weapons[weapon], { kills: 160, headshots: 25, adsKills: 30, wins: 5 });
    const check = () => weaponCamoStatus(profile, weapon, "obsidian");
    profile.wins = 5;
    profile.allAttachmentsUnlocked = true;
    assert.equal(check().done, weapon === "rpk", "only RPK has the veteran attachment entitlement");
    profile.allAttachmentsUnlocked = false;
    assert.equal(check().done, false);
    profile.unlockedAttachments[weapon] = Object.keys(weaponChallengeCatalog().attachments[weapon]);
    assert.equal(check().done, true);
    stats.kills--;
    assert.equal(check().done, false);
    stats.kills++;
    stats.headshots--;
    assert.match(check().text, /先解锁黄金迷彩/);
    assert.equal(check().done, false);
    stats.headshots++;
    profile.wins--;
    assert.equal(check().done, false);
    assert.equal(check().t, .95);
    assert.match(check().text, /4\/5 胜利对局/);
  }
});

test("combat camo checks match visible progress and skip attachments below the kill threshold", () => {
  const profile = emptyProfile();
  const ids = ["factory", ...Object.keys(weaponChallengeCatalog().camos), "unknown"];
  for (const count of [0, 5, 24, 45, 120, 159, 160, 300]) {
    profile.wins = count >= 160 ? 5 : 0;
    for (const weapon of WEAPON_IDS) {
      const stats = profile.weapons[weapon];
      for (const key of Object.keys(stats)) stats[key] = count;
      for (const id of ids) {
        const expected = weaponCamoStatus(profile, weapon, id)?.done ?? null;
        assert.equal(weaponCamoUnlocked(profile, weapon, id), expected, `${weapon} ${id} at ${count}`);
      }
    }
  }
  const partial = {
    weapons: { rpk: { kills: 159 } },
    get unlockedAttachments() { assert.fail("unnecessary attachment read"); },
  };
  assert.equal(weaponCamoUnlocked(partial, "rpk", "obsidian"), false);
});

test("gunsmith UI renders Chinese lock status, progress bar, and pushes in-match unlock toasts", () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      const node = {
        tag, className: "", textContent: "", style: {}, children: [], removed: false,
        append(...kids) { this.children.push(...kids); this.firstChild = this.children[0] ?? null; },
        querySelector(sel) { return sel === ".gh-prog-fill" ? this.children.find(c => c.className === "gh-prog-fill") ?? null : null; },
        remove() { this.removed = true; },
      };
      return node;
    },
  };
  try {
    const profile = emptyProfile();
    const classes = new Set();
    let detailEl = null;
    let barEl = null;
    const eqd = { textContent: "" };
    const button = {
      dataset: { id: "acrreflex" },
      attrs: {},
      classList: {
        contains: name => classes.has(name),
        remove: name => classes.delete(name),
        toggle(name, force) { force ? classes.add(name) : classes.delete(name); },
      },
      setAttribute(name, value) { this.attrs[name] = value; },
      querySelector(sel) {
        if (sel === ".gh-challenge") return detailEl && !detailEl.removed ? detailEl : null;
        if (sel === ".gh-prog") return barEl && !barEl.removed ? barEl : null;
        if (sel === ".on-n") return { textContent: "微光红点" };
        if (sel === ".eqd") return eqd;
        return null;
      },
      append(node) {
        if (node.className === "gh-challenge") detailEl = node;
        if (node.className === "gh-prog") barEl = node;
      },
    };
    const picked = [], sounds = [], confirms = [];
    const menus = {
      page: "gunsmith",
      gs: { w: "acr", mode: "att" },
      cb: { sound(name) { sounds.push(name); } },
      pages: { gunsmith: { querySelector: () => ({ querySelectorAll: () => [button] }) } },
      _gsRender() {},
      _gsPick(id) { picked.push(id); },
      _gsConfirm(msg) { confirms.push(msg); },
    };
    const hud = { menus, toasts: [], _toast() {}, cb: { sound() {} } };
    const runtime = { game: { state: "playing" }, ctx: { hud } };
    const progression = {};
    let saved = { primary: "ar", builds: { ar: {}, smg: {}, shotgun: {}, pistol: {}, m200: {}, rpk: {}, acr: {}, vector: {}, scar: {}, mk14: {} } };
    const bridge = {
      readProfile: () => profile,
      readLoadout: () => saved,
      writeLoadout(next) { saved = next; },
    };
    installWeaponChallenges({ runtime, progression, bridge });

    // Fresh player: locked in UI with progress bar and blocked on click.
    assert.equal(classes.has("gh-locked"), true);
    assert.equal(eqd.textContent, "未解锁");
    assert.ok(detailEl && detailEl.textContent.includes("解锁挑战（ACR 6.8）"));
    assert.ok(barEl && barEl.firstChild.style.width === "0%");
    menus._gsPick("acrreflex");
    assert.deepEqual(picked, []);
    assert.deepEqual(sounds, ["error"]);
    assert.equal(confirms.length, 1);

    // Partial progress updates bar width cleanly
    profile.weapons.acr.kills = 10;
    profile.weapons.acr.adsKills = 4;
    menus._gsRender(false);
    assert.equal(classes.has("gh-locked"), true);
    assert.notEqual(barEl.firstChild.style.width, "0%");

    // Completing tier 1 in-match triggers exactly 1 HUD unlock toast and unlocks pick in Gunsmith
    profile.weapons.acr.kills = 15;
    profile.weapons.acr.adsKills = 8;
    progression.onChallengesChanged();
    assert.equal(hud.toasts.length, 1);
    assert.equal(hud.toasts[0].w, "acr");
    assert.equal(hud.toasts[0].attachment.id, "acrreflex");
    assert.equal(hud.toasts[0].attachment.name, "微光红点");
    assert.equal(classes.has("gh-locked"), false);
    assert.equal(eqd.textContent, "已解锁");
    assert.equal(detailEl.removed, true);
    assert.equal(barEl.removed, true);
    menus._gsPick("acrreflex");
    assert.deepEqual(picked, ["acrreflex"]);
  } finally {
    globalThis.document = prevDoc;
  }
});

test("Arsenal v2 new weapons require progressive rank/kill/headshot growth unlocks (never gifted via legacy flag)", () => {
  assert.equal(rankForXP(0), 1);
  assert.equal(rankForXP(xpForRank(4) - 1), 3);
  assert.equal(rankForXP(xpForRank(4)), 4);
  assert.equal(rankForXP(xpForRank(12)), 12);

  const fresh = emptyProfile();
  fresh.allAttachmentsUnlocked = true; // Veteran attachment flag must NOT gift new weapons
  for (const base of ["ar", "smg", "shotgun", "pistol", "m200", "rpk"]) {
    assert.equal(isWeaponGrowthUnlocked(fresh, base), true, `${base} is not growth-gated`);
  }
  for (const w of ["acr", "vector", "scar", "mk14"]) {
    const st = weaponUnlockStatus(fresh, w);
    assert.equal(st.done, false, `${w} must start locked`);
    assert.ok(st.rankNeeded >= 4, `${w} needs rank >= 4`);
  }

  // Strictly staggered rank & kill milestones: ACR (Lv4/50) < Vector (Lv6/120) < SCAR (Lv9/220/35HS) < Mk14 (Lv12/360/65HS)
  assert.ok(WEAPON_UNLOCKS.acr.rank < WEAPON_UNLOCKS.vector.rank);
  assert.ok(WEAPON_UNLOCKS.vector.rank < WEAPON_UNLOCKS.scar.rank);
  assert.ok(WEAPON_UNLOCKS.scar.rank < WEAPON_UNLOCKS.mk14.rank);

  // Short by 1 kill -> still locked
  const nearAcr = emptyProfile();
  nearAcr.xp = xpForRank(4);
  nearAcr.kills = 49;
  assert.equal(isWeaponGrowthUnlocked(nearAcr, "acr"), false);
  nearAcr.kills = 50;
  assert.equal(isWeaponGrowthUnlocked(nearAcr, "acr"), true);
  assert.equal(isWeaponGrowthUnlocked(nearAcr, "vector"), false);

  // SCAR requires rank + kills + total headshots across weapons
  const scarTest = emptyProfile();
  scarTest.xp = xpForRank(9);
  scarTest.kills = 220;
  scarTest.weapons.ar.kills = 120;
  scarTest.weapons.ar.headshots = 20;
  scarTest.weapons.acr.kills = 100;
  scarTest.weapons.acr.headshots = 14; // 34 total headshots -> still locked
  assert.equal(isWeaponGrowthUnlocked(scarTest, "scar"), false);
  scarTest.weapons.acr.headshots = 15; // 35 total headshots -> unlocked!
  assert.equal(isWeaponGrowthUnlocked(scarTest, "scar"), true);
  assert.equal(isWeaponGrowthUnlocked(scarTest, "mk14"), false);

  // Mk 14 unlocks at Lv.12 + 360 kills + 65 headshots
  const mkTest = emptyProfile();
  mkTest.xp = xpForRank(12);
  mkTest.kills = 360;
  mkTest.weapons.scar.kills = 360;
  mkTest.weapons.scar.headshots = 65;
  assert.equal(isWeaponGrowthUnlocked(mkTest, "mk14"), true);
});

test("Gunsmith blocks equipping locked new weapons, sanitizes loadouts/arsenal, and toasts on unlock", () => {
  const profile = emptyProfile();
  let savedLoadout = { primary: "scar", builds: { acr: { optic: "irons" } } };
  const equipped = [];
  const resetCalls = [];
  const sounds = [];
  const confirms = [];
  const equipClasses = new Set();
  const equipBtn = {
    disabled: false,
    textContent: "装备为主武器",
    classList: { toggle(c, v) { if (v) equipClasses.add(c); else equipClasses.delete(c); } },
  };
  const noteEl = { textContent: "", querySelector() { return null; } };
  const tabClasses = new Set();
  const acrTab = {
    dataset: { w: "acr" },
    classList: { toggle(c, v) { if (v) tabClasses.add(c); else tabClasses.delete(c); } },
  };
  const hud = {
    toasts: [],
    _toast() {},
    menus: {
      page: "gunsmith",
      gs: { w: "acr", mode: "camo" },
      cb: { sound(s) { sounds.push(s); } },
      pages: {
        gunsmith: {
          querySelector(sel) {
            if (sel === "#gs-equip") return equipBtn;
            if (sel === "#gs-note") return noteEl;
            return null;
          },
          querySelectorAll(sel) { return sel === "#gs-tabs .tab[data-w]" ? [acrTab] : []; },
        },
      },
      _gsRender() {},
      _gsPick() {},
      _gsEquip() { equipped.push(this.gs.w); },
      _gsConfirm(msg) { confirms.push(msg); },
    },
  };
  const ctx = {
    hud,
    settings: { primary: "scar" },
    arsenal: { reset(w) { resetCalls.push(w); } },
  };
  const runtime = { game: { state: "over" }, ctx };
  const progression = { onChallengesChanged: null, refresh() {} };
  const bridge = {
    readProfile: () => profile,
    readLoadout: () => savedLoadout,
    writeLoadout: next => { savedLoadout = next; },
  };

  installWeaponChallenges({ runtime, progression, bridge });

  // 1. Startup sanitized locked primary "scar" -> "ar"
  assert.equal(savedLoadout.primary, "ar");

  // 2. arsenal.reset blocks locked weapon and falls back to "ar"
  ctx.arsenal.reset("mk14");
  assert.deepEqual(resetCalls, ["ar"]);
  assert.equal(ctx.settings.primary, "ar");

  // 3. Gunsmith renders locked state even in camo mode & blocks _gsEquip
  assert.equal(tabClasses.has("gh-wlocked"), true);
  assert.equal(acrTab.dataset.badge, "Lv.4");
  assert.equal(acrTab.dataset.badgeTone, "lock");
  assert.equal(equipClasses.has("gh-equip-locked"), true);
  assert.ok(equipBtn.textContent.includes("Lv.4"));
  hud.menus._gsEquip();
  assert.deepEqual(equipped, []);
  assert.deepEqual(sounds, ["error"]);
  assert.equal(confirms.length, 1);

  // 4. Crossing ACR milestone at match end triggers weaponUnlock toast & allows equip
  profile.xp = xpForRank(4);
  profile.kills = 50;
  progression.onChallengesChanged();
  assert.equal(hud.toasts.length, 1);
  assert.equal(hud.toasts[0].w, "acr");
  assert.equal(hud.toasts[0].weaponUnlock, true);
  assert.equal(tabClasses.has("gh-wlocked"), false);
  assert.equal(acrTab.dataset.badge, "新");
  assert.equal(acrTab.dataset.badgeTone, "new");
  assert.equal(equipClasses.has("gh-equip-locked"), false);
  hud.menus._gsEquip();
  assert.deepEqual(equipped, ["acr"]);
  ctx.arsenal.reset("acr");
  assert.deepEqual(resetCalls, ["ar", "acr"]);
});

test("WEAPON_CATALOG invariants and resolveWeaponGate view-model cover all unlock states", () => {
  const catalog = weaponChallengeCatalog();
  assert.equal(WEAPON_CATALOG.length, WEAPON_IDS.length);
  assert.equal(new Set(WEAPON_IDS).size, WEAPON_IDS.length, "weapon ids must be unique");
  assert.equal(DEFAULT_PRIMARY_WEAPON, "ar");
  for (const w of WEAPON_CATALOG) {
    assert.ok(w.short && w.name && w.label, `${w.id} has complete UI names`);
    assert.ok(catalog.choices[w.id], `${w.id} exists in Gunsmith attachment choices`);
  }
  assert.equal(
    FREE_BASE_WEAPONS.length + SOCIAL_ONLY_WEAPONS.length + TWO_STEP_WEAPONS.length,
    WEAPON_CATALOG.length,
    "every weapon falls cleanly into a catalog unlock bucket",
  );
  assert.equal(SOCIAL_LOCKED_WEAPONS.length, SOCIAL_ONLY_WEAPONS.length + TWO_STEP_WEAPONS.length);

  const fresh = emptyProfile();
  // Base free weapon: always allowed, no badge
  const arGate = resolveWeaponGate("ar", { profile: fresh, socialUnlocked: false });
  assert.equal(arGate.allowed, true);
  assert.equal(arGate.tabBadge, null);
  assert.deepEqual(arGate.steps, []);

  // Social-only weapon: blocked when !socialUnlocked, open once socialUnlocked
  const smgLocked = resolveWeaponGate("smg", { profile: fresh, socialUnlocked: false });
  assert.equal(smgLocked.allowed, false);
  assert.equal(smgLocked.reason, "social");
  assert.equal(smgLocked.tabBadge, "三连");
  assert.equal(smgLocked.tabBadgeTone, "lock");
  assert.equal(smgLocked.buttonLocked, false);
  assert.equal(smgLocked.buttonText, "关注 ＋ 三连解锁");
  assert.deepEqual(smgLocked.steps, []);

  const smgOpen = resolveWeaponGate("smg", { profile: fresh, socialUnlocked: true });
  assert.equal(smgOpen.allowed, true);
  assert.equal(smgOpen.tabBadge, null);

  // Two-step weapon: Step 1 (social) -> Step 2 (growth) -> Unlocked ("新")
  const acrStep1 = resolveWeaponGate("acr", { profile: fresh, socialUnlocked: false });
  assert.equal(acrStep1.allowed, false);
  assert.equal(acrStep1.reason, "social");
  assert.equal(acrStep1.tabBadge, "三连");
  assert.equal(acrStep1.tabBadgeTone, "lock");
  assert.equal(acrStep1.buttonText, "① 关注 ＋ 三连解锁");
  assert.equal(acrStep1.steps.length, 2);
  assert.equal(acrStep1.steps[0].done, false);
  assert.equal(acrStep1.steps[1].done, false);

  const acrStep2 = resolveWeaponGate("acr", { profile: fresh, socialUnlocked: true });
  assert.equal(acrStep2.allowed, false);
  assert.equal(acrStep2.reason, "growth");
  assert.equal(acrStep2.tabBadge, "Lv.4");
  assert.equal(acrStep2.tabBadgeTone, "lock");
  assert.equal(acrStep2.buttonLocked, true);
  assert.equal(acrStep2.steps.length, 2);
  assert.equal(acrStep2.steps[0].done, true);
  assert.equal(acrStep2.steps[1].done, false);

  const ready = emptyProfile();
  ready.xp = xpForRank(4);
  ready.kills = 50;
  // Growth done before social -> still requires Step 1, step 2 marked done
  const acrWaitSocial = resolveWeaponGate("acr", { profile: ready, socialUnlocked: false });
  assert.equal(acrWaitSocial.allowed, false);
  assert.equal(acrWaitSocial.reason, "social");
  assert.equal(acrWaitSocial.steps[0].done, false);
  assert.equal(acrWaitSocial.steps[1].done, true);

  const acrUnlocked = resolveWeaponGate("acr", { profile: ready, socialUnlocked: true });
  assert.equal(acrUnlocked.allowed, true);
  assert.equal(acrUnlocked.reason, "ok");
  assert.equal(acrUnlocked.tabBadge, "新");
  assert.equal(acrUnlocked.tabBadgeTone, "new");
  assert.deepEqual(acrUnlocked.steps, []);
});

test("unified Gunsmith presenter coordinates setSocialGate without stacked wrappers", () => {
  const profile = emptyProfile();
  let savedLoadout = { primary: "ar", builds: {} };
  let socialUnlocked = false;
  let openCalls = 0;
  const equipped = [];
  const confirms = [];
  const equipClasses = new Set();
  const equipBtn = {
    disabled: false, textContent: "装备为主武器",
    classList: { toggle(c, v) { v ? equipClasses.add(c) : equipClasses.delete(c); } },
  };
  const noteEl = { textContent: "", querySelector() { return null; } };
  const makeTab = w => {
    const cls = new Set();
    return { dataset: { w }, classList: { toggle(c, v) { v ? cls.add(c) : cls.delete(c); }, has: c => cls.has(c) } };
  };
  const tabs = [makeTab("ar"), makeTab("smg"), makeTab("acr")];
  const tabsEl = { style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
  const hud = {
    toasts: [], _toast() {},
    menus: {
      page: "gunsmith", gs: { w: "acr", mode: "att" }, cb: { sound() {} },
      pages: {
        gunsmith: {
          querySelector(sel) {
            if (sel === "#gs-equip") return equipBtn;
            if (sel === "#gs-note") return noteEl;
            if (sel === "#gs-tabs") return tabsEl;
            if (sel === "#gs-opts") return { querySelectorAll: () => [] };
            return null;
          },
          querySelectorAll(sel) { return sel === "#gs-tabs .tab[data-w]" ? tabs : []; },
        },
      },
      _gsRender() { equipBtn.textContent = "装备为主武器"; equipBtn.disabled = false; },
      _gsPick() {},
      _gsEquip() { equipped.push(this.gs.w); },
      _gsConfirm(msg) { confirms.push(msg); },
    },
  };
  const runtime = { game: { state: "menu" }, ctx: { hud, settings: { primary: "ar" }, arsenal: { reset() {} } } };
  const progression = { onChallengesChanged: null, refresh() {} };
  const bridge = { readProfile: () => profile, readLoadout: () => savedLoadout, writeLoadout: n => { savedLoadout = n; } };

  const api = installWeaponChallenges({ runtime, progression, bridge });
  api.setSocialGate({ isUnlocked: w => w === "ar" || socialUnlocked, onOpen: () => { openCalls++; } });

  // State 1: social locked -> tab shows "三连", clicking equip invokes onOpen
  assert.equal(tabs[0].dataset.badge, undefined);
  assert.equal(tabs[1].dataset.badge, "三连");
  assert.equal(tabs[2].dataset.badge, "三连");
  assert.equal(equipBtn.textContent, "① 关注 ＋ 三连解锁");
  assert.equal(equipClasses.has("gh-equip-locked"), false);
  hud.menus._gsEquip();
  assert.equal(openCalls, 1);
  assert.deepEqual(equipped, []);

  // State 2: social unlocked, growth locked -> smg clears badge, acr shows "Lv.4", clicking equip shows growth error
  socialUnlocked = true;
  hud.menus._gsRender(false);
  assert.equal(tabs[1].dataset.badge, undefined);
  assert.equal(tabs[2].dataset.badge, "Lv.4");
  assert.equal(tabs[2].dataset.badgeTone, "lock");
  assert.equal(equipClasses.has("gh-equip-locked"), true);
  hud.menus._gsEquip();
  assert.equal(openCalls, 1);
  assert.equal(confirms.length, 1);

  // State 3: both unlocked -> acr shows "新", clicking equip succeeds
  profile.xp = xpForRank(4);
  profile.kills = 50;
  hud.menus._gsRender(false);
  assert.equal(tabs[2].dataset.badge, "新");
  assert.equal(tabs[2].dataset.badgeTone, "new");
  assert.equal(api.canEquipWeapon("acr"), true);
  hud.menus._gsEquip();
  assert.deepEqual(equipped, ["acr"]);
});

test("explicit cloud-persisted unlockedWeapons and unlockedAttachments never revoke even if stats are below thresholds", () => {
  const p = emptyProfile();
  // Even with 0 kills/0 XP, explicitly persisted unlocks stay permanently unlocked!
  p.unlockedWeapons = ["acr"];
  p.unlockedAttachments = { ar: ["prism", "brake"], acr: ["acrreflex"] };
  assert.equal(weaponUnlockStatus(p, "acr").done, true);
  assert.equal(weaponUnlockStatus(p, "vector").done, false, "un-unlocked new weapon stays locked");
  assert.equal(weaponAttachmentStatus(p, "ar", "prism").done, true);
  assert.equal(weaponAttachmentStatus(p, "ar", "brake").done, true);
  assert.equal(weaponAttachmentStatus(p, "ar", "holo").done, false);
  assert.equal(weaponAttachmentStatus(p, "acr", "acrreflex").done, true);
  assert.equal(weaponAttachmentStatus(p, "acr", "acrholo").done, false);
  assert.deepEqual(
    sanitizeWeaponBuild(p, "ar", { optic: "prism", muzzle: "brake", underbarrel: "vgrip" }),
    { optic: "prism", muzzle: "brake", underbarrel: "none" },
  );
});

test("Toy startup defers loadout sanitization until cloud authorization completes, preventing premature stripping", () => {
  const profile = emptyProfile();
  let savedLoadout = { primary: "ar", builds: { ar: { optic: "prism", muzzle: "suppressor" } } };
  let writes = 0;
  const account = { isToy: true, state: { status: "authorizing" } };
  const hud = { toasts: [], menus: { page: "main", pages: {}, gs: { w: "ar", mode: "att" }, _gsRender() {}, _gsPick() {}, _gsEquip() {} } };
  const runtime = { game: { state: "menu" }, ctx: { hud, settings: { primary: "ar" }, arsenal: { reset() {} } } };
  const progression = { onChallengesChanged: null, onProfileApplied: null, refresh() {} };
  const bridge = { readProfile: () => profile, readLoadout: () => savedLoadout, writeLoadout: n => { writes++; savedLoadout = n; } };

  installWeaponChallenges({ runtime, progression, bridge, account });
  assert.equal(writes, 0, "must NOT strip cached attachments while Toy cloud auth is still in flight");
  assert.equal(savedLoadout.builds.ar.optic, "prism");

  // Cloud restores unlocks and marks ready -> builds remain intact!
  profile.unlockedAttachments = { ar: ["prism", "suppressor"] };
  account.state.status = "ready";
  progression.onProfileApplied();
  assert.equal(writes, 0);
  assert.equal(savedLoadout.builds.ar.optic, "prism");
  assert.equal(savedLoadout.builds.ar.muzzle, "suppressor");
});

test('fast combat unlock checks match the visible challenge status for every attachment', async () => {
  const { unlockedAttachmentSet, weaponAttachmentStatus, weaponChallengeCatalog } = await import('./rpk-challenges.js');
  const catalog = weaponChallengeCatalog().attachments;
  for (const count of [0, 1, 3, 8, 20, 35, 75, 150, 500]) {
    const p = emptyProfile();
    p.wins = count % 5;
    p.allAttachmentsUnlocked = count === 1;
    p.unlockedAttachments = { ar: [Object.keys(catalog.ar)[0]] };
    for (const stats of Object.values(p.weapons)) for (const key of Object.keys(stats)) stats[key] = count;
    const fast = unlockedAttachmentSet(p);
    for (const [weapon, table] of Object.entries(catalog)) for (const id of Object.keys(table))
      assert.equal(fast.has(weapon + ':' + id), weaponAttachmentStatus(p, weapon, id).done, weapon + ':' + id);
  }
});
