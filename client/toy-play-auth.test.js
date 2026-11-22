import { test } from "node:test";
import assert from "node:assert/strict";
import { autoAuthorizeToyIdentity, requireToyIdentity } from "./toy-play-auth.js";

test("startup requests Toy authorization once without waiting for game entry", async () => {
  const calls = [];
  const account = { isToy: true, onlineIdentityKey: null, state: { authenticated: false } };
  await autoAuthorizeToyIdentity({
    account,
    authorize: async options => {
      calls.push(options);
      account.onlineIdentityKey = "toy-user-1";
      account.state = { authenticated: true };
      return account.state;
    },
  });
  assert.deepEqual(calls, [{ explicit: false }]);
});

test("game entry reuses an identity already authorized on this page", async () => {
  let calls = 0;
  const uid = await requireToyIdentity({
    account: { isToy: true, onlineIdentityKey: "toy-user-1", state: { status: "ready" } },
    authorize: async () => { calls++; },
  });
  assert.equal(uid, "toy-user-1");
  assert.equal(calls, 0);
});

test("game entry waits for the in-flight automatic authorization and cloud restore", async () => {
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

test("game entry retries explicit Toy authorization when startup did not finish it", async () => {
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

test("automatic authorization opens one login prompt only when B站 login is required", async () => {
  let prompts = 0;
  const account = { isToy: true, onlineIdentityKey: null, state: { authenticated: false } };
  await autoAuthorizeToyIdentity({
    account,
    authorize: async () => ({ authenticated: false, loginRequired: true }),
    promptLogin: () => { prompts++; },
  });
  assert.equal(prompts, 1);
  account.onlineIdentityKey = "toy-user-1";
  await autoAuthorizeToyIdentity({ account, authorize: async () => { throw Error("must not repeat"); },
    promptLogin: () => { prompts++; } });
  assert.equal(prompts, 1);
});

test("game entry refuses standalone and denied Toy sessions", async () => {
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
