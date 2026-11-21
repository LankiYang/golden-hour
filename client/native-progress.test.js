import { test } from "node:test";
import assert from "node:assert/strict";
import { ToyAccount } from "./toy-account.js";
import { installNativeProgress } from "./native-progress.js";
import { emptyProfile, GROWTH_PREFIX } from "./progress-ledger.js";

function setup() {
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
  const bridge = {
    profileKey: "guest-profile", buildKey: "guest-builds",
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
