import { test } from "node:test";
import assert from "node:assert/strict";
import { checkWeaponCatalog, validateBalance } from "./sync-weapon-catalog.mjs";
import { balance } from "./weapon-source/balance.mjs";
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID, WEAPON_CATALOG, indexWeaponCatalog } from "../client/weapon-catalog.js";
import { validateWeaponRigs, weaponRig } from "../client/weapon-rigs.js";
import { WEAPONS, decodeCosmeticEvent, decodeSnapshot } from "../client/net.js";

test("Go and browser use the same weapon slots, build channels and public models", checkWeaponCatalog);

test("factory rigs use the first choice and require calibrated actions, grips and sockets", () => {
  for (const weapon of WEAPON_CATALOG.filter(w => w.model?.shell)) {
    const rig = weaponRig(weapon);
    for (const slot of ATTACHMENT_SLOTS)
      assert.equal(rig.defaults[slot], WEAPON_ATTACHMENT_CHOICES[weapon.id][slot][0]);
    assert.equal(rig.slots[rig.underbarrelPart], "underbarrel");
  }
  for (const patch of [{ shell: "acr" }, { shell: "ghost" }, { action: "missing" }]) {
    const catalog = structuredClone(WEAPON_BY_ID);
    Object.assign(catalog.acr.model, patch);
    assert.throws(() => validateWeaponRigs(catalog), /animation shell or action/);
  }
  for (const [slot, message] of [["optic", /optic socket/], ["muzzle", /muzzle socket/], ["magazine", /floorplate/]]) {
    const choices = structuredClone(WEAPON_ATTACHMENT_CHOICES);
    choices.acr[slot].push("newpart");
    assert.throws(() => validateWeaponRigs(WEAPON_BY_ID, choices), message);
  }
});

test("extended weapons reject missing, unknown and invalid server modifiers", () => {
  for (const change of [
    parts => delete parts.acrquiet,
    parts => parts.unknown = {},
    parts => parts.acr45.mag = 70_000,
    parts => delete parts.acr45.reserve,
    parts => parts.acrreflex.adsTime = 0,
    parts => parts.acrquiet.reload = .8,
    parts => parts.acrlight.mobility = NaN,
  ]) {
    const entries = structuredClone(balance);
    change(entries.acr.attachments);
    assert.throws(() => validateBalance(entries), /attachment/);
  }
});

test("v1 wire slots survive changes to presentation order and decode in both packet types", () => {
  const original = ["ar", "smg", "shotgun", "pistol", "m200", "rpk", "acr", "vector", "scar", "mk14"];
  assert.deepEqual(WEAPONS.slice(0, original.length), original);
  assert.deepEqual(indexWeaponCatalog([...WEAPON_CATALOG].reverse()), WEAPONS);
  const snapshot = new Uint8Array(88), event = new Uint8Array(36);
  snapshot.set([0x48, 0x47, 1, 2]);
  snapshot[13] = 1;
  event.set([0x48, 0x47, 1, 3, 1]);
  for (const [slot, id] of WEAPONS.entries()) {
    snapshot[82] = event[8] = slot;
    assert.equal(decodeSnapshot(snapshot).players[0].weapon, id);
    assert.equal(decodeCosmeticEvent(event).weapon, id);
  }
  snapshot[82] = event[8] = 255;
  assert.equal(decodeSnapshot(snapshot), null);
  assert.equal(decodeCosmeticEvent(event), null);
});

test("catalog refuses ambiguous slots, IDs, status keys and non-public model paths", () => {
  const base = { id: "a", wireId: 0, model: { file: "a.glb" } };
  const next = { id: "b", wireId: 1 };
  for (const patch of [
    { wireId: 0 }, { wireId: 2 }, { wireId: 0.5 }, { wireId: -1 }, { id: "a" },
    { model: { file: "../private.glb" } }, { model: { file: "a.glb" } },
    { model: { file: "b.glb", key: "a" } }, { model: { file: "b.glb", key: "operator" } },
  ]) assert.throws(() => indexWeaponCatalog([base, { ...next, ...patch }]), /Invalid/);
});
