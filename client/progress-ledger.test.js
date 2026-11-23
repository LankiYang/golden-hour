import { test } from "node:test";
import assert from "node:assert/strict";
import { ProgressLedger, emptyProfile, GROWTH_PREFIX, LEGACY_PREFIX, LOADOUT_PREFIX } from "./progress-ledger.js";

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
  const storage = store();
  const ledger = open(storage, "legacy", {
    [GROWTH_PREFIX + "old-device"]: JSON.stringify({ v: 1, p: legacy }),
  });
  assert.equal(ledger.total().weapons.m200.kills, 0);
  assert.equal(ledger.total().weapons.ar.kills, 3);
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
