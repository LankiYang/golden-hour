import { test } from "node:test";
import assert from "node:assert/strict";
import { ToyAccount } from "./toy-account.js";
import { ToyWeaponAccess, WEAPON_CAMPAIGN } from "./toy-weapons.js";

function setup(flags = {}, { items = null, autoReady = false } = {}) {
  const account = new EventTarget(); account.state = { authenticated: true, status: autoReady ? "ready" : "anonymous" };
  const calls = { checks: 0, navigation: [] };
  const item = { bvid: WEAPON_CAMPAIGN.bvid, aid: WEAPON_CAMPAIGN.aid, status: "ok", liked: true, coinCount: 1, favorited: true, ...flags };
  const relation = { status: "ok", data: { isFollowing: true, isAuthor: false } };
  const expectedVideos = WEAPON_CAMPAIGN.videos.map(v => ({ bvid: v.bvid }));
  account.sdk = {
    async isSupport() { return true; },
    async getAuthorRelation() { calls.checks++; return relation; },
    async getVideoUserActions(request) {
      assert.deepEqual(request, { videos: expectedVideos });
      return { status: "ok", items: items ?? [item] };
    },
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
    for (const id of ["smg", "shotgun", "acr", "vector", "scar", "mk14"]) assert.equal(access.canUse(id), false, `${id} requires follow + triple-action first`);
  }
  const { access } = setup(); await access.check();
  for (const id of ["smg", "shotgun", "acr", "vector", "scar", "mk14"]) assert.equal(access.canUse(id), true, `${id} passes step 1 after follow + triple-action`);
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

test("account verification during sync revokes grants on replacement or logout but preserves a transient sync failure", async () => {
  for (const replacement of ["bob", null]) {
    const { account: { sdk } } = setup();
    let profile = "alice";
    Object.assign(sdk, {
      async isSupport(method) { return method !== "submitScore"; },
      async getCloudStorage() { return {}; },
      async getUserProfile() {
        if (!profile) throw { type: "not_logged_in" };
        if (profile instanceof Error) throw profile;
        return { toyOpenId: profile, nickname: "QA" };
      },
    });
    const account = new ToyAccount({ sdk, storage: null });
    const access = new ToyWeaponAccess(account);
    await account.authorize();
    await access.check();
    assert.equal(access.canUse("smg"), true);
    await account.record("online", 1);
    profile = Error("temporary failure");
    await account.flush();
    assert.equal(account.state.sync, "error");
    assert.equal(account.onlineIdentityKey, "alice");
    assert.equal(access.canUse("smg"), true);
    profile = replacement;
    await account.flush();
    assert.equal(account.state.authenticated, false);
    assert.equal(access.canUse("smg"), false);
    assert.equal(access.canUse("ar"), true);
    for (const key of ["unlocked", "author", "following", "liked", "coined", "favorited"])
      assert.equal(access.state[key], false);
  }
});

test("a direct owner replacement starts a fresh verification and late responses cannot restore old grants", async () => {
  const { account, access, item, calls } = setup();
  const change = uid => {
    account.state = { status: uid ? "ready" : "error", authenticated: !!uid, uid };
    account.dispatchEvent(new Event("change"));
  };
  change("alice");
  await access.check();
  assert.equal(access.canUse("smg"), true);
  account.state = { ...account.state, status: "error", sync: "error" };
  account.dispatchEvent(new Event("change"));
  assert.equal(access.canUse("smg"), true);
  change("alice");
  assert.equal(calls.checks, 1);
  let finish;
  const read = account.sdk.getAuthorRelation;
  account.sdk.getAuthorRelation = () => new Promise(resolve => { finish = resolve; });
  const previous = access.check({ refresh: true });
  await new Promise(resolve => setImmediate(resolve));
  account.sdk.getAuthorRelation = read;
  item.liked = false;
  change("bob");
  assert.equal(access.canUse("smg"), false);
  await access.check();
  assert.equal(calls.checks, 2);
  assert.equal(access.state.status, "locked");
  change(null);
  change("alice"); // Even the same ID cannot revive a request from a prior login.
  await access.check();
  assert.equal(calls.checks, 3);
  finish({ status: "ok", data: { isFollowing: false, isAuthor: true } });
  await previous;
  assert.equal(access.state.status, "locked");
  assert.equal(access.canUse("smg"), false);
});

test("only the official creator flag enables the self-interaction exception", async () => {
  const { access, relation } = setup({ liked: false, coinCount: 0 });
  relation.data.isAuthor = true; relation.data.isFollowing = false;
  await access.check(); assert.equal(access.state.author, true); assert.equal(access.canUse("smg"), true);
});

test("either bound promotional video satisfies triple-action (never mixing actions across videos)", async () => {
  const [v1, v2] = WEAPON_CAMPAIGN.videos;
  // Mixed actions across v1 and v2 -> still locked
  const mixed = setup({}, {
    items: [
      { bvid: v1.bvid, aid: v1.aid, status: "ok", liked: true, coinCount: 1, favorited: false },
      { bvid: v2.bvid, aid: v2.aid, status: "ok", liked: false, coinCount: 0, favorited: true },
    ],
  });
  await mixed.access.check();
  assert.equal(mixed.access.canUse("acr"), false);
  assert.equal(mixed.access.state.liked, true);
  assert.equal(mixed.access.state.coined, true);
  assert.equal(mixed.access.state.favorited, false);

  // Full triple-action on second bound video (BV1P5sb6XEJn) -> unlocked!
  const second = setup({}, {
    items: [
      { bvid: v1.bvid, aid: v1.aid, status: "ok", liked: false, coinCount: 0, favorited: false },
      { bvid: v2.bvid, aid: v2.aid, status: "ok", liked: true, coinCount: 2, favorited: true },
    ],
  });
  await second.access.check();
  assert.equal(second.access.canUse("acr"), true);
  assert.equal(second.access.canUse("smg"), true);
});

test("already-ready accounts auto-check on construction and unavailable retries on next check", async () => {
  const { access, calls } = setup({}, { autoReady: true });
  await new Promise(done => setImmediate(done));
  assert.equal(calls.checks, 1);
  assert.equal(access.canUse("acr"), true);

  // Transient unavailable failure retries automatically on next check() without refresh flag
  let failOnce = true;
  const retry = setup();
  const baseRel = retry.account.sdk.getAuthorRelation;
  retry.account.sdk.getAuthorRelation = async () => {
    if (failOnce) { failOnce = false; throw Error("network"); }
    return baseRel();
  };
  await retry.access.check();
  assert.equal(retry.access.state.status, "unavailable");
  assert.equal(retry.access.canUse("acr"), false);
  await retry.access.check();
  assert.equal(retry.access.state.status, "unlocked");
  assert.equal(retry.access.canUse("acr"), true);
});
