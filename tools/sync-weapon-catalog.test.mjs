import { test } from "node:test";
import assert from "node:assert/strict";
import { checkWeaponCatalog } from "./sync-weapon-catalog.mjs";
import { WEAPON_CATALOG, indexWeaponCatalog } from "../client/weapon-catalog.js";
import { WEAPONS, decodeCosmeticEvent, decodeSnapshot } from "../client/net.js";

test("Go and browser use the same weapon slots, build channels and public models", checkWeaponCatalog);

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
