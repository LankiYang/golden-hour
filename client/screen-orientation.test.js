import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isIOSDevice,
  isLandscapeViewport,
  lockLandscapeOrientation,
  requestFullscreenElement,
  requestLandscape,
} from "./screen-orientation.js";

test("detects iOS phones and iPadOS desktop user agents accurately", () => {
  assert.equal(isIOSDevice({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4)" }), true);
  assert.equal(isIOSDevice({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", platform: "MacIntel", maxTouchPoints: 5 }), true);
  assert.equal(isIOSDevice({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)", platform: "Linux armv8l", maxTouchPoints: 5 }), false);
  assert.equal(isIOSDevice({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", platform: "MacIntel", maxTouchPoints: 0 }), false);
});

test("interactive requestLandscape enters fullscreen then locks landscape with landscape-primary fallback", async () => {
  const calls = [];
  const doc = {
    fullscreenElement: null,
    documentElement: {
      async requestFullscreen(opts) {
        calls.push(["fullscreen", opts]);
        doc.fullscreenElement = doc.documentElement;
      },
    },
  };
  const scr = {
    orientation: {
      async lock(mode) {
        calls.push(["lock", mode]);
        if (mode === "landscape") throw new DOMException("fallback", "NotSupportedError");
      },
    },
  };
  const win = { innerWidth: 390, innerHeight: 844 };
  const nav = { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)" };

  const result = await requestLandscape({ win, doc, screen: scr, navigator: nav, interactive: true });
  assert.equal(result.ok, true);
  assert.equal(result.locked, true);
  assert.equal(result.fullscreen, true);
  assert.deepEqual(calls, [
    ["fullscreen", { navigationUI: "hide" }],
    ["lock", "landscape"],
    ["lock", "landscape-primary"],
  ]);
});

test("passive requestLandscape never invokes requestFullscreen and safely handles rejection", async () => {
  let fsCalled = false;
  let lockCalled = false;
  const doc = {
    documentElement: {
      requestFullscreen() { fsCalled = true; },
    },
  };
  const scr = {
    orientation: {
      async lock() {
        lockCalled = true;
        throw new Error("requires user gesture");
      },
    },
  };
  const result = await requestLandscape({
    win: { innerWidth: 390, innerHeight: 844 },
    doc,
    screen: scr,
    navigator: { userAgent: "Android" },
    interactive: false,
  });
  assert.equal(fsCalled, false);
  assert.equal(lockCalled, true);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "passive-blocked");
});

test("returns OS-tailored guidance when iOS or browser blocks auto-rotation", async () => {
  const win = { innerWidth: 390, innerHeight: 844 };
  const ios = await requestLandscape({
    win,
    doc: { documentElement: {} },
    screen: {},
    navigator: { userAgent: "iPhone" },
    interactive: true,
  });
  assert.equal(ios.ok, false);
  assert.equal(ios.reason, "ios-unsupported");
  assert.match(ios.message, /竖排方向锁定/);

  const androidDenied = await requestLandscape({
    win,
    doc: {
      documentElement: {
        async requestFullscreen() { throw new Error("denied"); },
      },
    },
    screen: {
      orientation: {
        async lock() { throw new Error("denied"); },
      },
    },
    navigator: { userAgent: "Android" },
    interactive: true,
  });
  assert.equal(androidDenied.ok, false);
  assert.equal(androidDenied.reason, "denied");
  assert.match(androidDenied.message, /方向锁定/);

  assert.equal(isLandscapeViewport({ innerWidth: 844, innerHeight: 390 }), true);
  assert.equal(isLandscapeViewport({ innerWidth: 390, innerHeight: 844 }), false);
  assert.equal((await lockLandscapeOrientation(null)).locked, false);
  assert.equal((await requestFullscreenElement(null)).entered, false);
});

test("requestLandscape delegates to Toy container setMode with immersive landscape when supported", async () => {
  const calls = [];
  const toyContainer = {
    canSetMode: true,
    state: { orientation: "portrait" },
    async setMode(req) {
      calls.push(req);
      this.state = { orientation: "landscape", immersive: true };
      return true;
    },
  };
  const result = await requestLandscape({
    win: { innerWidth: 390, innerHeight: 844 },
    doc: { documentElement: {} },
    screen: {},
    navigator: { userAgent: "iPhone" },
    toyContainer,
    interactive: true,
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, "toy-container");
  assert.deepEqual(calls, [{ orientation: "landscape", immersive: true }]);
});
