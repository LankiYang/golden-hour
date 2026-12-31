import { test } from "node:test";
import assert from "node:assert/strict";
import { recordCombatKill } from "./combat-progress.js";
import { GROWTH_PREFIX, LOADOUT_KEY, UNLOCKS_PREFIX, ProgressLedger, emptyProfile } from "./progress-ledger.js";
import { weaponAttachmentStatus } from "./rpk-challenges.js";
import { ToyAccount } from "./toy-account.js";

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

function arKills(kills, ads) {
  const delta = emptyProfile();
  for (let i = 0; i < kills; i++) recordCombatKill(delta, "ar", false, 1, { ads: i < ads });
  return delta;
}

function hasOptic(profile, optic = "irons") {
  return weaponAttachmentStatus(profile, "ar", optic).done;
}

function toyCloud(data = {}) {
  const writes = [];
  const sdk = {
    async isSupport(method) { return method === "setCloudStorage"; },
    async getUserProfile() { return { toyOpenId: "player", nickname: "玩家" }; },
    async getCloudStorage() { return { ...data }; },
    async setCloudStorage(items) {
      writes.push({ ...items });
      Object.assign(data, items);
    },
  };
  const device = () => new ToyAccount({ sdk, storage: memoryStorage(), locks: null });
  return { device, writes };
}

async function sync(account) {
  const state = await account.flush();
  assert.equal(state.progressSync, "synced", state.message);
  return state.progress;
}

async function login(account) {
  const state = await account.authorize();
  assert.equal(state.status, "ready", state.message);
  await account.archiveRecoveredUnlocks();
  return sync(account);
}

test("refreshing an empty cloud cannot turn pending AR kills into legacy unlocks", () => {
  const ledger = new ProgressLedger(memoryStorage());
  ledger.open({ identity: "player", component: "pc", data: {} });
  const delta = arKills(8, 4);
  assert.equal(ledger.record(delta), true);
  assert.equal(hasOptic(ledger.snapshot()), false);
  ledger.mergeCloud({});
  assert.equal(hasOptic(ledger.snapshot()), false);
  ledger.archiveRecoveredUnlocks();
  assert.equal(hasOptic(ledger.snapshot()), false);
  assert.deepEqual(ledger.snapshot().weapons.ar, delta.weapons.ar);
});

test("signing in without playing never writes a new Toy save", async () => {
  const toy = toyCloud();
  const account = toy.device();
  assert.deepEqual(await login(account), emptyProfile());
  assert.deepEqual(await login(account), emptyProfile());
  assert.deepEqual(toy.writes, []);
});

test("a new Toy save at 8 AR kills and 4 ADS kills stays locked across sync, login and devices", async () => {
  const toy = toyCloud();
  const account = toy.device();
  await login(account);
  const delta = arKills(8, 4);
  assert.equal(await account.recordProgress(delta), true);
  assert.equal(await account.record("online", 8), true);
  const stages = {
    local: account.state.progress,
    synced: await sync(account),
    relogged: await login(account),
    otherDevice: await login(toy.device()),
  };
  const unlocked = {};
  for (const [stage, progress] of Object.entries(stages)) {
    assert.deepEqual(progress.weapons.ar, delta.weapons.ar, stage);
    unlocked[stage] = hasOptic(progress);
  }
  assert.deepEqual(unlocked, { local: false, synced: false, relogged: false, otherDevice: false });
});

test("a fresh AR needs both 15 kills and 8 ADS kills for iron sights", () => {
  assert.equal(hasOptic(arKills(14, 8)), false);
  assert.equal(hasOptic(arKills(15, 7)), false);
  assert.equal(hasOptic(arKills(15, 8)), true);
});

test("a pre-existing Toy save at the same 8/4 milestone retains its legacy optic", async () => {
  const toy = toyCloud({
    [GROWTH_PREFIX + "old"]: JSON.stringify({ v: 1, p: {
      xp: 0, matches: 0, wins: 0, kills: 8, allAttachmentsUnlocked: false,
      weapons: { ar: { kills: 8, headshots: 0, adsKills: 4 } },
    } }),
  });
  for (const account of [toy.device(), toy.device()]) {
    const restored = await login(account);
    assert.equal(hasOptic(restored), true);
    assert.equal(hasOptic(restored, "holo"), false);
  }
});

test("explicit unlocks survive Toy sync without granting other optics", async () => {
  const toy = toyCloud();
  const account = toy.device();
  await login(account);
  assert.equal(await account.recordProgress(arKills(8, 4)), true);
  assert.equal(await account.recordUnlocks({ unlockedAttachments: { ar: ["holo"] } }), true);
  await sync(account);
  const restored = await login(toy.device());
  assert.equal(hasOptic(restored, "holo"), true);
  assert.equal(hasOptic(restored), false);
});

test("a historical Toy loadout preserves its equipped optic even without kill counters", async () => {
  const toy = toyCloud({
    [LOADOUT_KEY]: JSON.stringify({ v: 1, at: 1, device: "old",
      value: { primary: "ar", builds: { ar: { optic: "prism" } } } }),
  });
  for (const account of [toy.device(), toy.device()]) {
    const restored = await login(account);
    assert.equal(account.state.loadout.builds.ar.optic, "prism");
    assert.equal(hasOptic(restored, "prism"), true);
    assert.equal(hasOptic(restored), false);
  }
});

function device(storage, component, data = {}) {
  const ledger = new ProgressLedger(storage);
  ledger.open({ identity: "player", component, data });
  return ledger;
}

test("missing confirmation retries the v1 manifest, without rerunning historical unlocks", () => {
  const storage = memoryStorage(), first = device(storage, "pc");
  first.record(arKills(8, 4));
  const cloud = first.writes();
  const key = UNLOCKS_PREFIX + "pc";
  assert.deepEqual(JSON.parse(cloud[key]), { v: 1 });
  delete cloud[key];
  first.mergeCloud(cloud);
  for (const view of [first, device(storage, "pc", cloud)]) {
    assert.equal(hasOptic(view.snapshot()), false);
    assert.deepEqual(Object.keys(view.writes()), [key]);
    view.mergeCloud({ ...cloud, ...view.writes() });
    assert.equal(view.pending(), false);
    view.mergeCloud(cloud);
    assert.equal(hasOptic(view.snapshot()), false);
    assert.deepEqual(Object.keys(view.writes()), [key]);
  }
});

test("modern guest imports and two-device kills cannot jointly trigger the old 8-kill reward", () => {
  const guest = device(memoryStorage(), "guest");
  guest.importLegacy(arKills(8, 4));
  const left = device(memoryStorage(), "left"), right = device(memoryStorage(), "right");
  for (const pc of [left, right]) pc.record(arKills(4, 2));
  for (const data of [guest.writes(), { ...left.writes(), ...right.writes() }]) {
    const reader = device(memoryStorage(), "reader", data);
    assert.equal(reader.snapshot().kills, 8);
    assert.equal(hasOptic(reader.snapshot()), false);
    assert.equal(reader.pending(), false);
  }
});

test("only a genuine pre-manifest pending save can restore old milestones and equipped items", () => {
  const storage = memoryStorage();
  const old = (profile) => {
    const { unlockedWeapons, unlockedAttachments, ...rest } = profile;
    return rest;
  };
  const snapshot = JSON.stringify({
    v: 1, own: old(arKills(8, 4)), legacy: old(emptyProfile()),
    preferences: { v: 1, at: 1, device: "pc", value: { primary: "ar", builds: { ar: { optic: "prism" } } } },
  });
  for (const migrated of [true, false]) {
    storage.setItem("gh_growth_pending_v1_player_pc", snapshot);
    const cloud = migrated ? { [UNLOCKS_PREFIX + "phone"]: '{"v":1}' } : {};
    const local = device(storage, "pc", cloud);
    const remote = device(memoryStorage(), "next", { ...cloud, ...local.writes() });
    for (const view of [local, remote]) {
      assert.equal(hasOptic(view.snapshot()), !migrated);
      assert.equal(hasOptic(view.snapshot(), "prism"), !migrated);
      assert.equal(view.snapshot().weapons.ar.kills, 8);
    }
  }
});
