import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyProfile } from "./progress-ledger.js";
import {
  installWeaponChallenges,
  rpkCamoStatus, rpkChallengeCatalog, rpkAttachmentStatus,
  sanitizeWeaponBuild, weaponAttachmentStatus, weaponChallengeCatalog, weaponMasteryTrack,
} from "./rpk-challenges.js";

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
    const gh = { G: { state: "playing" }, debug: { ctx: { hud } } };
    const progression = {};
    let saved = { primary: "ar", builds: { ar: {}, smg: {}, shotgun: {}, pistol: {}, m200: {}, rpk: {}, acr: {}, vector: {}, scar: {}, mk14: {} } };
    const bridge = {
      readProfile: () => profile,
      readLoadout: () => saved,
      writeLoadout(next) { saved = next; },
    };
    installWeaponChallenges({ gh, progression, bridge });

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
