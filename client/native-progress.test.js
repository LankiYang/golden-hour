import { test } from "node:test";
import assert from "node:assert/strict";
import { ToyAccount } from "./toy-account.js";
import { installNativeProgress } from "./native-progress.js";
import { emptyProfile, GROWTH_PREFIX, UNLOCKS_PREFIX } from "./progress-ledger.js";

function setup({ legacy = false, legacyBlank = false } = {}) {
  const disk = new Map(), clouds = new Map();
  let id = "a", deny = false, failRead = false;
  const storage = { getItem: key => disk.get(key) ?? null, setItem: (key, value) => disk.set(key, value) };
  const sdk = {
    async isSupport() { return true; },
    async getUserProfile() { if (deny) throw { type: "user_denied" }; return { nickname: "玩家", toyOpenId: id }; },
    async getCloudStorage() { if (failRead) throw Error("offline"); return { ...(clouds.get(id) ?? {}) }; },
    async setCloudStorage(items) { clouds.set(id, { ...clouds.get(id), ...items }); },
    async getMyRank() { return { ranked: false }; }, async submitScore() {},
  };
  const account = new ToyAccount({ sdk, storage });
  let native = emptyProfile(), loadout = { primary: "ar", builds: { ar: {}, smg: {}, shotgun: {}, pistol: {} } };
  native.xp = 100; native.kills = native.weapons.ar.kills = 1;
  if (legacyBlank) { native.xp = native.kills = native.weapons.ar.kills = 0; }
  if (legacy) delete native.allAttachmentsUnlocked;
  const bridge = {
    profileKey: "guest-profile", buildKey: "guest-builds",
    savedProfileAtStartup: legacy,
    readProfile: () => structuredClone(native), writeProfile: p => { native = structuredClone(p); },
    readLoadout: () => structuredClone(loadout), writeLoadout: p => { loadout = structuredClone(p); bridge.persist(bridge.buildKey, p); },
    recordKill(w, head) { native.kills++; native.weapons[w].kills++; native.weapons[w].headshots += +head; bridge.persist(bridge.profileKey, native); return []; },
    awardMatch(score, won) { native.xp += score + (won ? 600 : 250); native.matches++; native.wins += +won; bridge.persist(bridge.profileKey, native); },
  };
  const menus = { page: "main", _refreshMain() { this.visible = structuredClone(native); }, _gsRender() {}, _gsEquip() {} };
  const progression = installNativeProgress({ gh: { debug: { ctx: { hud: { menus } } } }, account, bridge });
  return { account, bridge, progression, disk, clouds, menus,
    switchUser(value) { id = value; }, deny() { deny = true; }, failRead() { failRead = true; },
  };
}
const settle = () => new Promise(done => setImmediate(done));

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

test("RPK challenge traits persist on the account without counting a second weapon kill", async () => {
  const s = setup();
  await s.account.authorize(); await settle();
  s.progression.kill("rpk", true, 1, { ads: true, hipfire: false, longshot: true, multikill: false });
  await settle();
  s.progression.challengeKill("rpk", { ads: false, hipfire: true, longshot: false, multikill: true });
  await settle();
  const rpk = s.account.state.progress.weapons.rpk;
  assert.equal(rpk.kills, 1);
  assert.equal(rpk.headshots, 1);
  assert.equal(rpk.adsKills, 1);
  assert.equal(rpk.hipfireKills, 1);
  assert.equal(rpk.longshots, 1);
  assert.equal(rpk.multikills, 1);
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

test("replacement authorization never leaves the old account's native profile behind", async () => {
  const s = setup(); await s.account.authorize();
  s.progression.kill("ar", false); await settle();
  s.switchUser("b"); await s.account.authorize(); await settle();
  assert.equal(s.bridge.readProfile().kills, 0);
  s.deny(); await s.account.authorize(); await settle();
  assert.equal(s.bridge.readProfile().kills, 1, "failed authorization restores the separate original guest profile");
  assert.equal(s.menus.visible.kills, 1, "the visible native card must stop displaying the previous account too");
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
