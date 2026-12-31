import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { installNativeProgress } from "../client/native-progress.js";
import { emptyProfile, LOADOUT_KEY } from "../client/progress-ledger.js";
import { installWeaponChallenges } from "../client/rpk-challenges.js";
import { ToyAccount } from "../client/toy-account.js";

// Run only the original settings and equipment accessors. Pw() persists a
// primary in global settings and Zi() filters paint at read time. Replacing
// these two functions with a JSON stub would hide both regressions.
const source = readFileSync(new URL("../dist/game.js", import.meta.url), "utf8");
function fragment(begin, end) {
  const start = source.indexOf(begin), finish = source.indexOf(end, start);
  assert.ok(start >= 0 && finish > start, begin);
  return source.slice(start, finish);
}
const accessors = "var " + fragment('QD="golden-hour-settings-v1"', 'function kg(o,t)') +
  fragment('var R1=["optic"', 'function e5(o,t=Zi(o))') +
  "var Vw=new Map;" + fragment("var mi=xI(gI,null)", "function hZ(o,t,e=t,") +
  ";globalThis.GHProgress";

function device() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
  };
}

function openMenu(storage, sdk) {
  delete globalThis.GHWeaponChallenges;
  delete globalThis.GHRPKChallenges;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  const context = { localStorage: storage, get GHWeaponChallenges() { return globalThis.GHWeaponChallenges; } };
  const bridge = runInNewContext(accessors, context);
  const account = new ToyAccount({ sdk, storage, locks: null });
  const runtime = { progressBridge: bridge, ctx: { hud: { menus: { page: "main", _refreshMain() {} }, toasts: [] } } };
  const progression = installNativeProgress({ runtime, account });
  const challenges = installWeaponChallenges({ runtime, progression, account });
  progression.setWeaponPolicy(weapon => challenges.canUseWeapon(weapon));
  return { account, progression, read: bridge.readLoadout };
}

test("a cloud primary and an early paint check cannot overwrite a guest's equipped build on cold start or import", async t => {
  for (const key of ["localStorage", "GHWeaponChallenges", "GHRPKChallenges"]) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else delete globalThis[key]; });
  }
  const disk = device(), guest = emptyProfile();
  guest.kills = 132;
  Object.assign(guest.weapons.rpk, { kills: 132, headshots: 26, adsKills: 60 });
  disk.setItem("golden-hour-profile-v1", JSON.stringify(guest));
  disk.setItem("golden-hour-settings-v1", JSON.stringify({ primary: "rpk", renderVersion: 4 }));
  const builds = JSON.stringify({ rpk: { camo: "gold" } });
  disk.setItem("golden-hour-builds-v1", builds);
  let user = "one";
  const first = { primary: "m200", builds: {} };
  const cloud = {
    one: { [LOADOUT_KEY]: JSON.stringify({ v: 1, at: 1, device: "old", value: first }) },
    two: {},
  };
  const sdk = {
    async isSupport(method) { return method === "setCloudStorage"; },
    async getUserProfile() { return { toyOpenId: user, nickname: "玩家" }; },
    async getCloudStorage() { return { ...cloud[user] }; },
    async setCloudStorage(values) { Object.assign(cloud[user], values); },
  };
  const a = openMenu(disk, sdk);
  assert.equal(a.read().builds.rpk.camo, "gold");
  await a.account.authorize();
  assert.equal(a.read().primary, "m200");
  assert.equal(disk.getItem("golden-hour-builds-v1"), builds);
  const b = openMenu(disk, sdk);
  assert.equal(b.read().primary, "rpk");
  assert.equal(b.read().builds.rpk.camo, "gold");
  user = "two";
  await b.account.authorize();
  assert.equal(b.account.state.progress.kills, 0);
  await b.progression.importLegacy();
  await b.account.flush();
  const remote = openMenu(device(), sdk);
  await remote.account.authorize();
  for (const client of [b, remote]) {
    assert.equal(client.account.state.progress.kills, 132);
    assert.equal(client.account.state.loadout.primary, "rpk");
    assert.equal(client.read().primary, "rpk");
    assert.equal(client.read().builds.rpk.camo, "gold");
  }
  assert.equal(disk.getItem("golden-hour-builds-v1"), builds);
});
