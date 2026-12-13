import { test } from "node:test";
import assert from "node:assert/strict";
import { isLocalDevSession, requireToyIdentity } from "./toy-play-auth.js";

test("online entry reuses an identity already authorized on this page", async () => {
  let calls = 0;
  const uid = await requireToyIdentity({
    account: { isToy: true, onlineIdentityKey: "toy-user-1", state: { status: "ready" } },
    authorize: async () => { calls++; },
  });
  assert.equal(uid, "toy-user-1");
  assert.equal(calls, 0);
});

test("online entry waits for the in-flight automatic authorization and cloud restore", async () => {
  let calls = 0, finish;
  const account = { isToy: true, onlineIdentityKey: "toy-user-1", state: { status: "authorizing" } };
  const pending = new Promise(resolve => { finish = resolve; });
  const request = requireToyIdentity({
    account,
    authorize: async () => {
      calls++;
      await pending;
      account.state = { status: "ready" };
      return { authenticated: true };
    },
  });
  await Promise.resolve();
  assert.equal(calls, 1);
  finish();
  assert.equal(await request, "toy-user-1");
});

test("online entry requests explicit Toy authorization on demand", async () => {
  const calls = [];
  const account = { isToy: true, onlineIdentityKey: null };
  const uid = await requireToyIdentity({
    account,
    authorize: async options => {
      calls.push(options);
      account.onlineIdentityKey = "toy-user-1";
      return { authenticated: true };
    },
  });
  assert.equal(uid, "toy-user-1");
  assert.deepEqual(calls, [{ explicit: true }]);
});

test("online entry refuses standalone and denied Toy sessions", async () => {
  let calls = 0;
  await assert.rejects(requireToyIdentity({
    account: { isToy: false, onlineIdentityKey: null },
    authorize: async () => { calls++; },
  }), /登录 B站/);
  assert.equal(calls, 0);

  await assert.rejects(requireToyIdentity({
    account: { isToy: true, onlineIdentityKey: null },
    authorize: async () => ({ authenticated: false, message: "请先登录 B站并确认平台授权。" }),
  }), /请先登录 B站/);
});

test("a logged-out Toy session opens the Bilibili login prompt", async () => {
  let prompts = 0;
  await assert.rejects(requireToyIdentity({
    account: { isToy: true, onlineIdentityKey: null },
    authorize: async () => ({ authenticated: false, loginRequired: true, message: "请先登录 B站。" }),
    promptLogin: () => { prompts++; },
  }), /请先登录 B站/);
  assert.equal(prompts, 1);
});

test("a failed authorization cannot create a reusable online identity", async () => {
  const account = { isToy: true, onlineIdentityKey: null };
  await assert.rejects(requireToyIdentity({
    account,
    authorize: async () => {
      return { authenticated: false, message: "B站登录状态已失效。" };
    },
  }), /登录状态已失效/);
});

test("local dev mode only activates on loopback with server-injected flag and never in Toy or remote origins", async () => {
  const doc = (dataset) => ({ documentElement: { dataset } });
  assert.equal(isLocalDevSession({ account: { isToy: false }, document: doc({ localDev: "1" }), location: { hostname: "127.0.0.1" } }), true);
  assert.equal(isLocalDevSession({ account: { isToy: false }, document: doc({ localDev: "1" }), location: { hostname: "localhost" } }), true);
  assert.equal(isLocalDevSession({ account: { isToy: false }, document: doc({}), location: { hostname: "127.0.0.1" } }), false);
  assert.equal(isLocalDevSession({ account: { isToy: true }, document: doc({ localDev: "1" }), location: { hostname: "127.0.0.1" } }), false);
  assert.equal(isLocalDevSession({ account: { isToy: false }, document: doc({ localDev: "1" }), location: { hostname: "www.bilibilitoy.com" } }), false);
  assert.equal(isLocalDevSession({ account: { isToy: false }, document: doc({ localDev: "1", apiOrigin: "https://156.225.18.250" }), location: { hostname: "127.0.0.1" } }), false);

  let calls = 0;
  const uid = await requireToyIdentity({
    account: { isToy: false, onlineIdentityKey: null },
    authorize: async () => { calls++; },
    localDev: true,
  });
  assert.equal(uid, "");
  assert.equal(calls, 0);
});
