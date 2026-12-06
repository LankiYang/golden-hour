import { test } from "node:test";
import assert from "node:assert/strict";
import { ToyWeaponAccess, WEAPON_CAMPAIGN } from "./toy-weapons.js";

function setup(flags = {}) {
  const account = new EventTarget(); account.state = { authenticated: true, status: "ready" };
  const calls = { checks: 0, navigation: [] };
  const item = { ...WEAPON_CAMPAIGN, status: "ok", liked: true, coinCount: 1, favorited: true, ...flags };
  const relation = { status: "ok", data: { isFollowing: true, isAuthor: false } };
  account.sdk = {
    async isSupport() { return true; },
    async getAuthorRelation() { calls.checks++; return relation; },
    async getVideoUserActions(request) { assert.deepEqual(request, { videos: [{ bvid: WEAPON_CAMPAIGN.bvid }] }); return { status: "ok", items: [item] }; },
    async navigate(request) { calls.navigation.push(request); },
  };
  const access = new ToyWeaponAccess(account);
  return { account, access, calls, item, relation };
}

test("initial guns always work; every social condition is required for other weapons", async () => {
  for (const missing of ["following", "liked", "coinCount", "favorited"]) {
    const { access, item, relation } = setup();
    if (missing === "following") relation.data.isFollowing = false;
    else item[missing] = missing === "coinCount" ? 0 : false;
    await access.check();
    assert.equal(access.canUse("ar"), true); assert.equal(access.canUse("pistol"), true);
    assert.equal(access.canUse("m200"), true); assert.equal(access.canUse("rpk"), true);
    for (const id of ["acr", "vector", "scar", "mk14"]) assert.equal(access.canUse(id), true);
    assert.equal(access.canUse("smg"), false); assert.equal(access.canUse("shotgun"), false);
  }
  const { access } = setup(); await access.check();
  assert.equal(access.canUse("smg"), true); assert.equal(access.canUse("shotgun"), true);
  assert.equal(access.canUse("unknown"), false);
});

test("opening links never grants access, and repeated cached checks do not poll the SDK", async () => {
  const { access, calls } = setup({ liked: false });
  await access.navigate("author"); await access.navigate("video");
  assert.equal(access.canUse("smg"), false);
  assert.deepEqual(calls.navigation, [{ type: "space", id: WEAPON_CAMPAIGN.author }, { type: "video", id: WEAPON_CAMPAIGN.bvid }]);
  await access.check(); await access.check();
  assert.equal(calls.checks, 1);
  await access.check({ refresh: true }); assert.equal(calls.checks, 2);
});

test("missing, unsupported, wrong-video and failed SDK responses cannot unlock", async () => {
  for (const fault of ["unsupported", "failed", "wrong-video", "missing-coins", "relation-denied"]) {
    const { access, account, item, relation } = setup();
    if (fault === "unsupported") account.sdk.isSupport = async () => false;
    if (fault === "failed") account.sdk.getAuthorRelation = async () => { throw Error("network"); };
    if (fault === "wrong-video") item.bvid = "BV1UiHP6SE86";
    if (fault === "missing-coins") delete item.coinCount;
    if (fault === "relation-denied") relation.status = "denied";
    await access.check(); assert.equal(access.canUse("smg"), false);
  }
});

test("account replacement revokes access immediately and discards the old in-flight grant", async () => {
  const { access, account } = setup();
  let resolve;
  account.sdk.getAuthorRelation = () => new Promise(done => { resolve = done; });
  const operation = access.check();
  await new Promise(done => setImmediate(done));
  account.state = { authenticated: false, status: "authorizing" }; account.dispatchEvent(new Event("change"));
  resolve({ status: "ok", data: { isFollowing: true, isAuthor: false } });
  await operation; assert.equal(access.canUse("smg"), false);
});

test("only the official creator flag enables the self-interaction exception", async () => {
  const { access, relation } = setup({ liked: false, coinCount: 0 });
  relation.data.isAuthor = true; relation.data.isFollowing = false;
  await access.check(); assert.equal(access.state.author, true); assert.equal(access.canUse("smg"), true);
});
