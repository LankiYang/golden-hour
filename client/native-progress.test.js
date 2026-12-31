import { test } from "node:test";
import assert from "node:assert/strict";
import { ToyAccount } from "./toy-account.js";
import { installNativeProgress } from "./native-progress.js";
import { createHostedTrainingProgress } from "./hosted-training-progress.js";
import { emptyProfile, GROWTH_PREFIX, UNLOCKS_PREFIX } from "./progress-ledger.js";
import { camoRows } from "./ui/report-camos.js";
import { LEGACY_UNLOCKABLE_ATTACHMENTS, WEAPON_UNLOCKABLE_ATTACHMENTS } from "./weapon-catalog.js";

function setup({ legacy = false, legacyBlank = false, disk = new Map() } = {}) {
  const clouds = new Map(), scores = [];
  let id = "a", deny = false, failRead = false;
  const storage = { getItem: key => disk.get(key) ?? null, setItem: (key, value) => disk.set(key, value) };
  const sdk = {
    async isSupport() { return true; },
    async getUserProfile() { if (deny) throw { type: "user_denied" }; return { nickname: "玩家", toyOpenId: id }; },
    async getCloudStorage() { if (failRead) throw Error("offline"); return { ...(clouds.get(id) ?? {}) }; },
    async setCloudStorage(items) { clouds.set(id, { ...clouds.get(id), ...items }); },
    async getMyRank() { return { ranked: false }; },
    async submitScore({ score }) { scores.push([id, score]); },
  };
  const account = new ToyAccount({ sdk, storage, locks: null });
  let native = emptyProfile(), loadout = { primary: "ar", builds: { ar: {}, smg: {}, shotgun: {}, pistol: {} } };
  native.xp = 100; native.kills = native.weapons.ar.kills = 1;
  if (legacyBlank) native = { xp: 0, kills: 0, matches: 0, wins: 0, weapons: {} };
  if (legacy) delete native.allAttachmentsUnlocked;
  if (disk.has("guest-profile")) native = JSON.parse(disk.get("guest-profile"));
  const bridge = {
    profileKey: "guest-profile", buildKey: "guest-builds",
    savedProfileAtStartup: legacy || disk.has("guest-profile"),
    readProfile: () => structuredClone(native), writeProfile: p => { native = structuredClone(p); },
    readLoadout: () => structuredClone(loadout), writeLoadout: p => { loadout = structuredClone(p); bridge.persist(bridge.buildKey, p); },
    recordKill() { assert.fail("renderer must not calculate kills"); },
    awardMatch() { assert.fail("renderer must not calculate XP"); },
    rank() { assert.fail("renderer must not calculate rank"); },
  };
  const menus = { page: "main", _refreshMain() { this.visible = structuredClone(native); }, _gsRender() {}, _gsEquip() {} };
  const camos = [];
  const hud = { menus, unlock(weapon, camo) { camos.push([weapon, camo]); } };
  const progression = installNativeProgress({ runtime: { ctx: { hud } }, account, bridge });
  return { account, bridge, progression, disk, clouds, scores, menus, camos,
    switchUser(value) { id = value; }, deny() { deny = true; }, failRead() { failRead = true; },
  };
}
const settle = () => new Promise(done => setImmediate(done));

function guestDisk(t) {
  const disk = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => disk.get(key) ?? null,
    setItem: (key, value) => disk.set(key, value),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  return disk;
}

function trainingRound({ account, progression }) {
  const { onEvent, dispose } = createHostedTrainingProgress({ account, progression });
  const room = { type: "room", room: "solo", modeId: "tdm", round: 1 };
  onEvent({ type: "welcome", id: 1, room: "solo", modeId: "tdm" });
  onEvent({ ...room, phase: "live", players: [{ id: 1, team: 0, kills: 0 }] });
  return {
    kill(weapon, kills, details) { onEvent({ type: "kill", round: 1, killer: 1, victim: 2, weapon, kills, ...details }); },
    finish(kills, winner = 0) {
      onEvent({ type: "round-end", round: 1, winner });
      return onEvent({ ...room, phase: "over", winner, players: [{ id: 1, team: 0, kills }] });
    },
    dispose,
  };
}

test("guest headshot and loss each save once, with the original camo cards and rank snapshots", t => {
  const disk = guestDisk(t);
  const before = emptyProfile();
  before.xp = 650;
  before.kills = before.weapons.ar.kills = before.weapons.ar.headshots = 4;
  disk.set("guest-profile", JSON.stringify(before));
  const s = setup({ disk });
  const save = t.mock.method(globalThis.localStorage, "setItem");
  const round = trainingRound(s);
  const shot = { head: true, ads: true, range: 35, multikill: true };
  round.kill("ar", 1, shot);
  round.kill("ar", 1, shot);
  const afterKill = structuredClone(before);
  afterKill.kills = 5;
  Object.assign(afterKill.weapons.ar, { kills: 5, headshots: 5, adsKills: 1, longshots: 1, multikills: 1 });
  assert.equal(save.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(disk.get(s.bridge.profileKey)), afterKill);
  assert.deepEqual(s.camos, [
    ["ar", { id: "dune", name: "DUNE", tier: 1, need: { kills: 5 }, desc: "Flat dark earth with worn edges." }],
    ["ar", { id: "tigerstripe", name: "TIGERSTRIPE", tier: 2, need: { headshots: 5 }, desc: "Black brushstrokes over olive and tan." }],
  ]);
  assert.deepEqual(round.finish(1, 1), {
    room: "solo", round: 1, won: false, score: 100,
    award: {
      gained: 350,
      before: { rank: 1, into: 650, span: 1000, t: 0.65, title: "RECRUIT" },
      after: { rank: 2, into: 0, span: 1700, t: 0, title: "RECRUIT" },
    },
  });
  assert.equal(round.finish(1, 1), undefined);
  round.dispose();
  const settled = { ...afterKill, xp: 1000, matches: 1 };
  assert.equal(save.mock.callCount(), 2);
  assert.deepEqual(s.progression.legacy, settled);
  assert.deepEqual(setup({ disk }).bridge.readProfile(), settled);
});

test("a counter gap credits only the observed weapon, and a later hipfire kill completes its camo once", t => {
  const disk = guestDisk(t);
  const before = emptyProfile();
  before.kills = before.weapons.rpk.kills = 13;
  before.weapons.rpk.hipfireKills = 4;
  disk.set("guest-profile", JSON.stringify(before));
  const s = setup({ disk });
  const save = t.mock.method(globalThis.localStorage, "setItem");
  const round = trainingRound(s);
  const shot = { ads: false, range: 50, multikill: true };
  round.kill("rpk", 3, { ...shot, head: true });
  const gap = JSON.parse(disk.get(s.bridge.profileKey));
  assert.equal(gap.kills, 16);
  assert.deepEqual(gap.weapons.rpk, {
    kills: 14, headshots: 1, adsKills: 0, hipfireKills: 4, longshots: 0, multikills: 0,
  });
  assert.deepEqual(s.camos, []);
  round.kill("rpk", 4, shot);
  round.kill("rpk", 4, shot);
  round.kill("rpk", 5, shot);
  round.dispose();
  assert.equal(save.mock.callCount(), 3);
  assert.deepEqual(s.camos.map(([weapon, camo]) => [weapon, camo.id]), [["rpk", "timberline"]]);
  const restored = setup({ disk }).bridge.readProfile();
  assert.equal(restored.kills, 18);
  assert.deepEqual(restored.weapons.rpk, {
    kills: 16, headshots: 1, adsKills: 0, hipfireKills: 6, longshots: 2, multikills: 2,
  });
});

for (const weapon of ["rpk", "vector"]) {
  test(`the ${weapon} report honors saved attachment rights when awarding Obsidian`, t => {
    const disk = guestDisk(t), before = emptyProfile();
    before.matches = before.wins = 5;
    before.kills = 159;
    Object.assign(before.weapons[weapon], {
      kills: 159, headshots: 25, adsKills: 30, hipfireKills: 20, longshots: 18, multikills: 10,
    });
    if (weapon === "rpk") before.allAttachmentsUnlocked = true;
    else before.unlockedAttachments[weapon] = WEAPON_UNLOCKABLE_ATTACHMENTS[weapon];
    disk.set("guest-profile", JSON.stringify(before));

    const { progression, bridge } = setup({ disk });
    const stat = { unlocked: [] };
    const stop = progression.bindMatchEvents({ credit() {}, unlock(item) { stat.unlocked.push(item); } });
    progression.kill(weapon, false);
    stop();
    assert.deepEqual(stat.unlocked.map(item => item.camo.id), ["obsidian"]);

    const profile = progression.reportProfile();
    const doc = { createElement: () => ({ dataset: {}, getContext() { return null; }, append() {} }) };
    const rows = camoRows(doc, { profile, stat, primary: weapon });
    assert.deepEqual(rows.map(row => row.className), ["e-camo new", "e-camo"]); // Obsidian, then pistol progress
    const saved = bridge.readProfile();
    profile.weapons[weapon].kills = 0;
    profile.unlockedAttachments[weapon]?.pop();
    assert.deepEqual(bridge.readProfile(), saved);
  });
}

test("guest grenade and melee kills survive quitting before settlement and reopening the menu", async t => {
  const disk = guestDisk(t);
  for (const [weapon, expected] of [["frag", 2], ["melee", 3]]) {
    const s = setup({ disk });
    const round = trainingRound(s);
    round.kill(weapon, 1);
    round.kill(weapon, 1);
    round.dispose();
    await settle();
    const restored = setup({ disk }).bridge.readProfile();
    assert.equal(restored.kills, expected);
    assert.equal(restored.xp, 100);
    assert.equal(restored.matches, 0);
    assert.equal(restored.weapons.ar.kills, 1);
    assert.equal(s.account.state.total, 0);
    assert.equal(s.clouds.size, 0);
    assert.deepEqual(s.scores, []);
  }
});

test("guest counter gaps persist once, and unavailable storage preserves the in-page save", t => {
  const disk = guestDisk(t);
  const s = setup({ disk, legacyBlank: true });
  const round = trainingRound(s);
  round.kill("frag", 3);
  round.kill("frag", 3);
  assert.equal(JSON.parse(disk.get(s.bridge.profileKey)).kills, 3);
  globalThis.localStorage.setItem = () => { throw Error("unavailable"); };
  round.kill("melee", 4);
  round.dispose();
  assert.equal(s.bridge.readProfile().kills, 4);
  assert.equal(s.progression.legacy.kills, 4);
  assert.equal(JSON.parse(disk.get(s.bridge.profileKey)).kills, 3);
});

test("signing in or changing players keeps guest kills separate from each account and the online ledger", async t => {
  const disk = guestDisk(t);
  const s = setup({ disk });
  const guest = trainingRound(s);
  guest.kill("frag", 1);
  const local = disk.get(s.bridge.profileKey);
  assert.equal(JSON.parse(local).kills, 2);
  await s.account.authorize();
  guest.kill("melee", 2);
  guest.finish(2);
  const signed = trainingRound(s);
  signed.kill("melee", 1);
  signed.kill("melee", 1);
  signed.finish(1);
  signed.finish(1);
  await s.account.flush();
  assert.equal(s.account.state.training, 1);
  assert.equal(s.account.state.online, 0);
  assert.equal(s.account.state.progress.kills, 1);
  assert.equal(s.account.state.progress.matches, 1);
  assert.equal(s.account.state.progress.xp, 700);
  const oldRound = trainingRound(s);
  s.switchUser("b");
  await s.account.authorize();
  oldRound.kill("frag", 1);
  oldRound.finish(1);
  await s.account.flush();
  assert.equal(s.account.state.total, 0);
  assert.deepEqual(s.account.state.progress, emptyProfile());
  assert.deepEqual(s.scores, [["a", 1]]);
  assert.equal(disk.get(s.bridge.profileKey), local);
  s.deny();
  await s.account.authorize();
  assert.equal(s.bridge.readProfile().kills, 2);
  assert.equal(s.bridge.readProfile().xp, 100);
});

test("cloud restore updates the native profile without awarding it twice; later native kills save to that account", async () => {
  const s = setup(), saved = emptyProfile(); saved.xp = 2000; saved.kills = saved.weapons.pistol.kills = 8;
  s.clouds.set("a", { [GROWTH_PREFIX + "other"]: JSON.stringify({ v: 1, p: saved }) });
  await s.account.authorize(); await settle();
  assert.deepEqual(s.bridge.readProfile(), saved);
  assert.equal(s.account.progress.pending(), false);
  s.progression.kill("ar", true); s.progression.finish(100, true); await settle();
  assert.equal(s.account.state.progress.xp, 2700);
  assert.equal(s.account.state.progress.kills, 9);
  assert.equal(s.account.state.progress.weapons.ar.headshots, 1);
  assert.equal(s.disk.has(s.bridge.profileKey), false, "authenticated growth must not contaminate the guest save");
  await s.account.flush(); assert.equal(s.account.state.progressSync, "synced");
});

test("RPK challenge traits persist on the account without counting a second weapon kill", async t => {
  const s = setup();
  await s.account.authorize(); await settle();
  const record = t.mock.method(s.account, "recordProgress");
  s.progression.kill("rpk", true, 1, { ads: true, hipfire: false, longshot: true, multikill: false });
  s.progression.challengeKill("rpk", { ads: 1, hipfire: "true" });
  assert.equal(record.mock.callCount(), 1);
  s.progression.challengeKill("rpk", { ads: false, hipfire: true, longshot: false, multikill: true });
  assert.equal(record.mock.callCount(), 2);
  assert.equal(record.mock.calls[1].arguments[0].kills, 0);
  await s.account.flush();
  const rpk = s.account.state.progress.weapons.rpk;
  assert.equal(rpk.kills, 1);
  assert.equal(rpk.headshots, 1);
  assert.equal(rpk.adsKills, 1);
  assert.equal(rpk.hipfireKills, 1);
  assert.equal(rpk.longshots, 1);
  assert.equal(rpk.multikills, 1);
  assert.equal(s.account.state.progressSync, "synced");
  assert.deepEqual(s.menus.visible.weapons.rpk, rpk);
});

test("M200 and existing weapon challenge traits use the same native progress path", async () => {
  const s = setup();
  await s.account.authorize(); await settle();
  s.progression.kill("m200", true, 1, { ads: true, hipfire: false, longshot: true, multikill: true });
  await settle();
  const m200 = s.account.state.progress.weapons.m200;
  assert.equal(m200.kills, 1);
  assert.equal(m200.headshots, 1);
  assert.equal(m200.adsKills, 1);
  assert.equal(m200.longshots, 1);
  assert.equal(m200.multikills, 1);
});

test("old local profiles, including saved profiles with no recorded kills, receive the legacy entitlement", () => {
  for (const options of [{ legacy: true }, { legacy: true, legacyBlank: true }]) {
    const s = setup(options);
    assert.equal(s.bridge.readProfile().allAttachmentsUnlocked, true);
  }
});

test("an unsaved guest or a new empty save never offers an import", async () => {
  for (const saved of [false, true]) {
    const disk = new Map();
    if (saved) disk.set("guest-profile", JSON.stringify(emptyProfile()));
    const s = setup({ disk, legacyBlank: true });
    assert.equal(s.progression.hasLegacy, false);
    await s.account.authorize();
    await s.account.flush();
    assert.equal(s.progression.hasLegacy, false);
    assert.equal(s.clouds.size, 0);
  }
});

test("a pre-unlock guest save with no matches offers its veteran entitlement once per account", async t => {
  const disk = guestDisk(t);
  disk.set("guest-profile", JSON.stringify({ xp: 0, kills: 0, matches: 0, wins: 0, weapons: {} }));
  const s = setup({ disk });
  assert.equal(s.progression.hasLegacy, true);
  await s.account.authorize();
  assert.equal(s.progression.hasLegacy, true);
  assert.deepEqual(s.account.state.progress, emptyProfile());
  assert.equal(s.clouds.size, 0);
  await s.progression.importLegacy();
  assert.equal(s.progression.hasLegacy, false);
  assert.deepEqual(s.account.state.progress, {
    ...emptyProfile(), allAttachmentsUnlocked: true, unlockedAttachments: LEGACY_UNLOCKABLE_ATTACHMENTS,
  });
  assert.deepEqual(s.scores, []);
  s.switchUser("b");
  await s.account.authorize();
  assert.equal(s.progression.hasLegacy, true);
  assert.deepEqual(s.account.state.progress, emptyProfile());
  s.switchUser("a");
  await s.account.authorize();
  assert.equal(s.progression.hasLegacy, false);
  assert.equal(s.clouds.has("b"), false);
});

test("explicit guest unlocks are importable without counters and disappear from the prompt once covered", async () => {
  for (const rewards of [
    { allAttachmentsUnlocked: true },
    { unlockedWeapons: ["acr"] },
    { unlockedAttachments: { ar: ["holo"] } },
  ]) {
    const guest = { ...emptyProfile(), ...rewards };
    const disk = new Map([["guest-profile", JSON.stringify(guest)]]);
    const s = setup({ disk });
    await s.account.authorize();
    assert.equal(s.progression.hasLegacy, true);
    await s.progression.importLegacy();
    assert.equal(s.progression.hasLegacy, false);
    const second = setup({ disk: new Map([["guest-profile", JSON.stringify(guest)]]) });
    second.clouds.set("a", s.clouds.get("a"));
    await second.account.authorize();
    assert.equal(second.progression.hasLegacy, false);
    const expected = guest.allAttachmentsUnlocked ? { ...guest, unlockedAttachments: LEGACY_UNLOCKABLE_ATTACHMENTS } : guest;
    assert.deepEqual(second.account.state.progress, expected);
    assert.deepEqual(s.scores, []);
  }
});

test("existing veteran rights cover legacy attachments but leave a missing newer unlock importable", async () => {
  for (const extra of [false, true]) {
    const guest = { ...emptyProfile(), allAttachmentsUnlocked: true,
      unlockedAttachments: { ar: ["holo"], ...(extra && { acr: ["acrreflex"] }) } };
    const s = setup({ disk: new Map([["guest-profile", JSON.stringify(guest)]]) });
    s.clouds.set("a", {
      [GROWTH_PREFIX + "other"]: JSON.stringify({ v: 1, p: { ...emptyProfile(), allAttachmentsUnlocked: true } }),
      [UNLOCKS_PREFIX + "other"]: '{"v":1}',
    });
    await s.account.authorize();
    assert.equal(s.progression.hasLegacy, extra);
  }
});

test("earned cloud counters do not hide a guest save with the same totals until it is imported", async () => {
  const s = setup();
  s.clouds.set("a", {
    [GROWTH_PREFIX + "other"]: JSON.stringify({ v: 1, p: s.progression.legacy }),
    [UNLOCKS_PREFIX + "other"]: '{"v":1}',
  });
  await s.account.authorize();
  assert.equal(s.progression.hasLegacy, true);
  await s.progression.importLegacy();
  assert.equal(s.progression.hasLegacy, false);
  await s.account.authorize();
  assert.equal(s.progression.hasLegacy, false);
  assert.equal(s.account.state.progress.kills, 2);
  assert.equal(s.account.state.progress.xp, 200);
  assert.deepEqual(s.scores, []);
});

test("replacement authorization keeps pending mastery with its owner and restores the right menu card", async t => {
  const s = setup(); await s.account.authorize(); await settle();
  const upload = t.mock.method(s.account.sdk, "setCloudStorage");
  const round = trainingRound(s);
  round.kill("ar", 1, { head: true, ads: true, range: 36 });
  const earned = s.bridge.readProfile();
  assert.equal(earned.weapons.ar.headshots, 1);
  assert.equal(earned.weapons.ar.adsKills, 1);
  // Switch before the pending Toy records drain. The initial owner's state
  // must survive locally without allowing a stale settlement on either login.
  s.switchUser("b"); await s.account.authorize(); await settle();
  assert.deepEqual(s.bridge.readProfile(), emptyProfile());
  assert.deepEqual(s.menus.visible, emptyProfile());
  assert.equal(round.finish(1), undefined);
  s.switchUser("a"); await s.account.authorize(); await settle();
  assert.deepEqual(s.menus.visible, earned);
  round.kill("ar", 2);
  assert.equal(round.finish(2), undefined);
  round.dispose();
  assert.equal(upload.mock.callCount(), 0);
  await s.account.flush();
  assert.equal(upload.mock.callCount(), 1);
  assert.equal(s.clouds.has("b"), false);
  assert.deepEqual(s.scores, [["a", 1]]);
  assert.deepEqual(s.account.state.progress, earned);
  assert.deepEqual(s.bridge.readProfile(), earned);
  s.deny(); await s.account.authorize(); await settle();
  assert.equal(s.bridge.readProfile().kills, 1, "failed authorization restores the separate original guest profile");
  assert.deepEqual(s.menus.visible, s.progression.legacy, "the visible native card must restore the original guest too");
  assert.equal(s.menus.visible.weapons.ar.headshots, 0);
  assert.equal(s.menus.visible.xp, 100);
  assert.equal(s.account.state.authenticated, false);
});

test("a failed cloud baseline keeps native play as local guest progress, with an explicit import required", async () => {
  const s = setup(); s.failRead(); await s.account.authorize();
  const saved = s.bridge.readProfile(); saved.xp += 50;
  s.bridge.writeProfile(saved);
  assert.equal(s.bridge.persist(s.bridge.profileKey, saved), false, "native persistence continues to the guest key");
  assert.equal(s.progression.legacy.xp, 150);
  assert.equal(s.account.progress.ready, false);
  assert.equal(s.progression.hasLegacy, true);
});

test("veteran cloud account auto-archives recovered unlocks into gh_unlocks_v1_* on login and live recordUnlocks persists to cloud", async () => {
  const s = setup();
  const era1 = emptyProfile();
  era1.allAttachmentsUnlocked = false;
  era1.xp = 2400; era1.matches = 2; era1.wins = 1; era1.kills = 16;
  era1.weapons.ar = { kills: 16, headshots: 4, adsKills: 8, hipfireKills: 5, longshots: 4, multikills: 2 };
  s.clouds.set("a", { [GROWTH_PREFIX + "old-pc"]: JSON.stringify({ v: 1, p: era1 }) });

  await s.account.authorize();
  await settle();
  await new Promise(r => setTimeout(r, 20));

  const cloudAfterLogin = s.clouds.get("a");
  const unlockKeys = Object.keys(cloudAfterLogin).filter(k => k.startsWith(UNLOCKS_PREFIX));
  assert.equal(unlockKeys.length, 1, "recovered Era 1 unlocks are automatically archived to Toy cloud");
  assert.ok(s.bridge.readProfile().unlockedAttachments.ar.includes("holo"));
  assert.ok(s.bridge.readProfile().unlockedAttachments.ar.includes("suppressor"));

  // Unlocking a brand-new weapon & its attachment persists into Toy cloud unlocks too
  assert.equal(s.progression.recordUnlocks({ unlockedWeapons: ["acr"], unlockedAttachments: { acr: ["acrreflex"] } }), true);
  await settle();
  await s.account.flush();
  const persisted = JSON.parse(s.clouds.get("a")[unlockKeys[0]]);
  assert.deepEqual(persisted.w, ["acr"]);
  assert.ok(persisted.a.acr > 0);
});

test("an out-of-range award cannot corrupt the last valid save or abort the round report", () => {
  const { progression, bridge, disk } = setup();
  const last = { ...bridge.readProfile(), xp: Number.MAX_SAFE_INTEGER, kills: Number.MAX_SAFE_INTEGER };
  bridge.writeProfile(last);
  progression.kill("ar", true);
  progression.kill("frag", false);
  assert.equal(progression.finish(100, true), undefined);
  assert.deepEqual(bridge.readProfile(), last);
  assert.equal(disk.has(bridge.profileKey), false);
});

test('a match captures confirmed weapon credits and camo unlocks without queuing anything on the old HUD', () => {
  const { progression, bridge, camos } = setup();
  const events = [], stale = progression.bindMatchEvents({
    credit: () => assert.fail('stale round received a credit'), unlock: () => assert.fail('stale unlock'),
  });
  const stop = progression.bindMatchEvents({
    credit: weapon => events.push(weapon), unlock: ({ w, camo }) => events.push([w, camo.id]),
  });
  stale();
  progression.kill('ar', false, 4);
  progression.kill('ar', false);
  progression.kill('ar', false);
  progression.kill('ar', false);
  progression.kill('frag', false);
  assert.deepEqual(events, ['ar', 'ar', 'ar', 'ar', ['ar', 'dune']]);
  assert.equal(bridge.readProfile().weapons.ar.kills, 5);
  assert.deepEqual(camos, []);
  stop();
  stop();
  assert.equal(progression.hasMatchEvents, false);
  for (let i = 0; i < 5; i++) progression.kill('pistol', false);
  assert.equal(camos[0][1].id, 'dune');
  assert.equal(events.length, 5);
});
