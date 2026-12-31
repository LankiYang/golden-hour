import { test } from "node:test";
import assert from "node:assert/strict";
import { installNativeProgress } from "./native-progress.js";
import { OnlineKills } from "./online-kills.js";
import { emptyProfile, GROWTH_PREFIX, UNLOCKS_PREFIX } from "./progress-ledger.js";
import { installWeaponChallenges, xpForRank } from "./rpk-challenges.js";
import { ToyAccount } from "./toy-account.js";

// Each login starts with a blank renderer and no pending local progress.
async function login(cloud) {
  const sdk = {
    async isSupport(name) { return name === "setCloudStorage"; },
    async getUserProfile() { return { nickname: "Player", toyOpenId: "same-player" }; },
    async getCloudStorage() { return { ...cloud }; },
    async setCloudStorage(items) { Object.assign(cloud, items); },
  };
  const account = new ToyAccount({ sdk, storage: null, locks: null });
  let profile = emptyProfile();
  const bridge = {
    profileKey: "guest", buildKey: "builds",
    readProfile: () => structuredClone(profile),
    writeProfile(value) { profile = structuredClone(value); },
    readLoadout: () => ({ primary: "ar", builds: {} }),
  };
  const hud = { menus: {}, toasts: [], unlock() { assert.fail("unexpected camo reward"); } };
  const runtime = { game: { state: "playing" }, ctx: { hud } };
  const progression = installNativeProgress({ runtime, account, bridge });
  const challenges = installWeaponChallenges({ runtime, account, bridge, progression });
  await account.authorize();
  assert.equal(account.state.status, "ready");
  const tracker = new OnlineKills(account);
  tracker.progression = progression;
  tracker.event({ type: "welcome", room: "A", id: 1 }, 1);
  tracker.event({ type: "room", room: "A", round: 1, phase: "live", players: [{ id: 1, kills: 0 }] }, 1);
  function kill(weapon) {
    tracker.event({ type: "kill", round: 1, killer: 1, victim: 2, kills: 1, weapon,
      head: true, ads: true, range: 45, multikill: true }, 1);
  }
  return { account, challenges, kill, read: bridge.readProfile, toasts: hud.toasts };
}

for (const weapon of ["ar", "frag", "melee"]) {
  test(`the 50th kill with ${weapon} permanently unlocks ACR once before settlement`, async t => {
    for (const key of ["GHWeaponChallenges", "GHRPKChallenges"]) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, key);
      t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else delete globalThis[key]; });
    }
    const saved = emptyProfile();
    saved.xp = xpForRank(4);
    saved.kills = 49;
    const cloud = {
      [GROWTH_PREFIX + "previous"]: JSON.stringify({ v: 1, p: saved }),
      [UNLOCKS_PREFIX + "previous"]: JSON.stringify({ v: 1 }),
    };
    const first = await login(cloud);
    assert.equal(first.challenges.canUseWeapon("acr"), false);
    first.kill(weapon);
    first.kill(weapon);
    const expected = structuredClone(saved);
    expected.kills = 50;
    expected.unlockedWeapons = ["acr"];
    if (weapon === "ar") Object.assign(expected.weapons.ar, {
      kills: 1, headshots: 1, adsKills: 1, longshots: 1, multikills: 1,
    });
    assert.deepEqual(first.read(), expected);
    assert.equal(first.challenges.canUseWeapon("acr"), true);
    assert.deepEqual(first.toasts, [{ w: "acr", weaponUnlock: true }]);
    await first.account.flush();
    assert.equal(first.account.state.progressSync, "synced");
    assert.equal(first.account.state.online, 1);
    assert.deepEqual(first.account.state.progress, expected);
    assert.equal(first.toasts.length, 1);

    const next = await login(cloud);
    assert.deepEqual(next.read(), expected);
    assert.equal(next.challenges.canUseWeapon("acr"), true);
    assert.deepEqual(next.toasts, []);
    next.kill("ar");
    await next.account.flush();
    assert.equal(next.read().kills, 51);
    assert.deepEqual(next.toasts, []);
  });
}
