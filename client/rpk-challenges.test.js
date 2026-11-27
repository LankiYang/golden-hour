import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyProfile } from "./progress-ledger.js";
import {
  installWeaponChallenges,
  rpkCamoStatus, rpkChallengeCatalog, rpkAttachmentStatus,
  sanitizeWeaponBuild, weaponAttachmentStatus, weaponChallengeCatalog,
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

test("challenge conditions include weapon mastery and varied combat objectives", () => {
  const profile = emptyProfile();
  const prism = rpkAttachmentStatus(profile, "rpkprism");
  assert.match(prism.text, /击杀/);
  assert.match(prism.text, /ADS 击杀/);
  const longScope = weaponAttachmentStatus(profile, "m200", "m200prism");
  assert.match(longScope.text, /远距离击杀/);
  const silencer = weaponAttachmentStatus(profile, "ar", "suppressor");
  assert.match(silencer.text, /短时间连杀/);
  const mag = weaponAttachmentStatus(profile, "smg", "fast");
  assert.match(mag.text, /爆头/);
  assert.match(weaponAttachmentStatus(profile, "rpk", "rpkfast").text, /胜利对局/);

  const weapon = profile.weapons.m200;
  weapon.kills = 5;
  weapon.longshots = 3;
  assert.equal(weaponAttachmentStatus(profile, "m200", "m200prism").done, true);
  weapon.kills = 4;
  assert.equal(weaponAttachmentStatus(profile, "m200", "m200prism").done, false);
});

test("locked imported builds fall back to factory parts; legacy entitlement preserves every attachment", () => {
  const fresh = emptyProfile();
  const build = { optic: "m200long", muzzle: "m200quiet", underbarrel: "m200light", magazine: "m200fast", stock: "m200padded" };
  assert.deepEqual(sanitizeWeaponBuild(fresh, "m200", build), {
    optic: "m200scope", muzzle: "none", underbarrel: "m200bipod", magazine: "std", stock: "std",
  });
  fresh.allAttachmentsUnlocked = true;
  assert.deepEqual(sanitizeWeaponBuild(fresh, "m200", build), build);
  for (const id of Object.keys(rpkChallengeCatalog().attachments)) assert.equal(rpkAttachmentStatus(fresh, id).done, true);
});

test("RPK camo challenges retain combined progress requirements", () => {
  const profile = emptyProfile();
  const stats = profile.weapons.rpk;
  stats.kills = 45; stats.headshots = 12; stats.longshots = 7;
  assert.equal(rpkCamoStatus(profile, "topo").done, false);
  stats.longshots = 8;
  assert.equal(rpkCamoStatus(profile, "topo").done, true);
  for (const id of Object.keys(rpkChallengeCatalog().attachments)) stats.kills += 100;
  stats.kills = 160; stats.headshots = 30; stats.adsKills = 30; stats.multikills = 10; stats.longshots = 18;
  profile.wins = 5;
  assert.equal(rpkCamoStatus(profile, "obsidian").done, false, "the player must unlock all weapon attachments first");
  profile.allAttachmentsUnlocked = true;
  assert.equal(rpkCamoStatus(profile, "obsidian").done, true);
});

test("gunsmith UI honors veteran allAttachmentsUnlocked during render and attachment pick", () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      return { tag, className: "", textContent: "", removed: false, remove() { this.removed = true; } };
    },
  };
  try {
    const profile = emptyProfile();
    const classes = new Set();
    let detailEl = null;
    const eqd = { textContent: "" };
    const button = {
      dataset: { id: "suppressor" },
      attrs: {},
      classList: {
        contains: name => classes.has(name),
        remove: name => classes.delete(name),
        toggle(name, force) { force ? classes.add(name) : classes.delete(name); },
      },
      setAttribute(name, value) { this.attrs[name] = value; },
      querySelector(sel) {
        if (sel === ".gh-challenge") return detailEl;
        if (sel === ".on-n") return { textContent: "消音器" };
        if (sel === ".eqd") return eqd;
        return null;
      },
      append(node) { detailEl = node; },
    };
    const picked = [], sounds = [], confirms = [];
    const menus = {
      page: "gunsmith",
      gs: { w: "ar", mode: "att" },
      cb: { sound(name) { sounds.push(name); } },
      pages: { gunsmith: { querySelector: () => ({ querySelectorAll: () => [button] }) } },
      _gsRender() {},
      _gsPick(id) { picked.push(id); },
      _gsConfirm(msg) { confirms.push(msg); },
    };
    let saved = { primary: "ar", builds: { ar: {}, smg: {}, shotgun: {}, pistol: {}, m200: {}, rpk: {} } };
    const bridge = {
      readProfile: () => profile,
      readLoadout: () => saved,
      writeLoadout(next) { saved = next; },
    };
    installWeaponChallenges({ gh: { debug: { ctx: { hud: { menus } } } }, progression: {}, bridge });

    // Fresh player: locked in UI and blocked on click.
    assert.equal(classes.has("gh-locked"), true);
    assert.equal(eqd.textContent, "LOCKED");
    assert.ok(detailEl && detailEl.textContent.includes("解锁挑战"));
    menus._gsPick("suppressor");
    assert.deepEqual(picked, []);
    assert.deepEqual(sounds, ["error"]);
    assert.equal(confirms.length, 1);

    // Veteran player: unlocked in UI and allowed on click.
    profile.allAttachmentsUnlocked = true;
    menus._gsRender(false);
    assert.equal(classes.has("gh-locked"), false);
    assert.equal(eqd.textContent, "UNLOCKED");
    assert.equal(detailEl.removed, true);
    menus._gsPick("suppressor");
    assert.deepEqual(picked, ["suppressor"]);
  } finally {
    globalThis.document = prevDoc;
  }
});
