import { test } from "node:test";
import assert from "node:assert/strict";
import { requireToyIdentity } from "./toy-play-auth.js";

test("game entry always requests explicit Toy authorization", async () => {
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

test("a stale local identity cannot bypass a failed fresh authorization", async () => {
  const account = { isToy: true, onlineIdentityKey: "old-user" };
  await assert.rejects(requireToyIdentity({
    account,
    authorize: async () => {
      account.onlineIdentityKey = null;
      return { authenticated: false, message: "B站登录状态已失效。" };
    },
  }), /登录状态已失效/);
});
