import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AdaptiveQuality, startupPolicy, textureSize, limitTextureData, renderPixelRatio } from "./performance-policy.js";
import { World, motion } from "./simulation.js";
import { encodeInput } from "./net.js";

test("phone WebViews use a bounded startup even when they report a fine pointer", () => {
  for (const environment of [
    { userAgent: "Mozilla/5.0 (Linux; Android 13) BiliApp/8.0", coarse: false },
    { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" },
    { platform: "MacIntel", maxTouchPoints: 5 },
    { mobile: true },
    { coarse: true },
  ]) {
    const policy = startupPolicy(environment);
    assert.equal(policy.mobile, true);
    assert.equal(policy.cacheMaterials, true);
    assert.equal(policy.materialCacheBytes, 72 * 1024 * 1024, "bound the separate mobile pixel cache");
    assert.ok(policy.textureLimit <= 512);
  }
  const desktop = startupPolicy({ platform: "Win32", maxTouchPoints: 10, coarse: false });
  assert.equal(desktop.mobile, false, "a touch-capable desktop with a mouse is not a phone");
  assert.equal(desktop.cacheMaterials, true);
  assert.equal(limitTextureData(new Uint8Array(4), 1, 1, desktop.textureLimit), null);
});

test("mobile material reduction preserves RGBA data channels and source views", () => {
  const source = new Uint8Array(40).subarray(4, 36);
  for (let i = 0; i < source.length; i++) source[i] = i;
  const before = source.slice();
  const result = limitTextureData(source, 4, 2, 2);
  assert.deepEqual([result.width, result.height], [2, 1]);
  assert.deepEqual([...result.data], [20, 21, 22, 23, 28, 29, 30, 31]);
  assert.deepEqual(source, before, "normal/roughness inputs remain unmodified");
  assert.equal(limitTextureData(source, 4, 2, 4), null, "the limit itself is allowed");
});

test("texture budgets retain aspect ratio and cannot collapse thin textures", () => {
  assert.deepEqual(textureSize(1280, 720, 512), [512, 288]);
  assert.deepEqual(textureSize(1, 2048, 512), [1, 512]);
  assert.deepEqual(textureSize(256, 128, 512), [256, 128]);
});

test("mobile render scale reaches native pixels while bounding large tablets", () => {
  const phone = startupPolicy({ mobile: true, devicePixelRatio: 3 });
  assert.equal(phone.defaultRenderScale, .4, "automatic phone startup targets 1.2 CSS pixels per axis");
  assert.equal(startupPolicy({ mobile: false }).defaultRenderScale, .85, "desktop default starts at crisp 85% scale");
  assert.equal(renderPixelRatio({ mobile: true, scale: 1, devicePixelRatio: 3,
    width: 844, height: 390, pixelBudget: phone.renderPixelBudget }), 3, "100% reaches native phone DPR");
  assert.ok(Math.abs(renderPixelRatio({ mobile: true, scale: .4, devicePixelRatio: 3,
    width: 844, height: 390, pixelBudget: phone.renderPixelBudget }) - 1.2) < 1e-9);
  const tabletRatio = renderPixelRatio({ mobile: true, scale: 1, devicePixelRatio: 2,
    width: 1366, height: 1024, pixelBudget: phone.renderPixelBudget });
  assert.ok(tabletRatio > 1.48 && tabletRatio < 1.54);
  assert.ok(1366 * 1024 * tabletRatio ** 2 <= phone.renderPixelBudget + 1);
  assert.equal(renderPixelRatio({ mobile: false, scale: 1.25, devicePixelRatio: 3,
    width: 1920, height: 1080 }), 1.25, "desktop supersampling keeps its existing meaning");
});

test("shipped graphics settings use native mobile pixels without a hotel-only switch", () => {
  const source = readFileSync(new URL("../dist/game.js", import.meta.url), "utf8");
  assert.match(source, /^\/\* golden-hour-mobile-resolution-v2 \*\//);
  assert.match(source, /GHBoot\?\.renderPixelRatio\?\.\(this\._renderScale,innerWidth,innerHeight\)/);
  assert.doesNotMatch(source, /hotelWood|酒店木门框|setHotelWood/);
  assert.match(source, /if\(!ghSaved\.renderVersion\)\{_s\.quality="auto";_s\.motionBlur="off"\}if\(!ghSaved\.renderVersion\|\|ghSaved\.renderVersion<2\)\{globalThis\.GHBoot\?\.policy\.mobile&&\(_s\.renderScale=globalThis\.GHBoot\.defaultRenderScale\(\)\);_s\.renderVersion=2;/);
});

test("binary input matches Go wire fixture and safely reuses a buffer", () => {
  const input = {
    seq: 42,
    forward: 1,
    right: -0.5,
    yaw: 0.5,
    pitch: -0.25,
    buttons: 10,
  };
  const packet = encodeInput(input);
  assert.equal(
    Buffer.from(packet).toString("hex"),
    "484701012a0000000000803f000000bf0000003f000080be0a",
  );
  assert.equal(packet.byteLength, 25);
  const backing = new Uint8Array(35);
  assert.equal(encodeInput(input, backing.subarray(5, 30)).byteOffset, 5);
  assert.deepEqual(backing.subarray(5, 30), packet);
});

function automaticSession({ quality = "medium", scale = 1 } = {}) {
  const policy = new AdaptiveQuality(0);
  const graphics = { quality, scale };
  return {
    policy,
    graphics,
    observe(now, overrides = {}) {
      const action = policy.observe({
        now,
        automatic: true,
        playing: true,
        hidden: false,
        count: 100,
        mean: 30,
        p95: 40,
        ...graphics,
        ...overrides,
      });
      if (action) Object.assign(graphics, action);
      return action;
    },
  };
}

test("automatic effects lower high/ultra through medium and low without changing resolution", () => {
  for (const quality of ["high", "ultra"]) {
    for (const scale of [1, 0.85, 0.55]) {
      const session = automaticSession({ quality, scale });
      assert.equal(session.observe(9000), null);
      assert.deepEqual(session.observe(11000), { quality: "medium" });
      assert.deepEqual(session.graphics, { quality: "medium", scale });
      assert.equal(session.observe(19000), null);
      assert.deepEqual(session.observe(21000), { quality: "low" });
      assert.deepEqual(session.graphics, { quality: "low", scale });
    }
  }
});

test("startup grace and each cooldown require two new sustained observations", () => {
  const session = automaticSession();
  assert.equal(session.observe(1000), null);
  assert.equal(session.observe(4999), null);
  assert.equal(session.observe(5000), null);
  assert.deepEqual(session.observe(7000), { quality: "low" });
  assert.equal(session.observe(9000), null);
  assert.equal(session.observe(11999), null);
  assert.deepEqual(session.graphics, { quality: "low", scale: 1 });
  assert.equal(session.observe(12000), null);
  assert.deepEqual(session.observe(14000), { scale: 0.9 });
  assert.deepEqual(session.graphics, { quality: "low", scale: 0.9 });
});

test("manual/hidden/menu/sparse observations break a pending downgrade", () => {
  for (const override of [
    { automatic: false },
    { playing: false },
    { hidden: true },
    { count: 3 },
  ]) {
    const session = automaticSession();
    assert.equal(session.observe(9000), null);
    assert.equal(session.observe(11000, override), null);
    assert.equal(session.observe(13000), null);
    assert.deepEqual(session.observe(15000), { quality: "low" });
  }
  const manual = automaticSession({ quality: "ultra", scale: 0.5 });
  for (const now of [9000, 11000, 20000, 22000])
    assert.equal(manual.observe(now, { automatic: false }), null);
  assert.deepEqual(manual.graphics, { quality: "ultra", scale: 0.5 });
});

test("transient spikes and threshold-edge frames do not form a sustained slowdown", () => {
  const session = automaticSession();
  assert.equal(session.observe(9000), null);
  assert.equal(session.observe(11000, { mean: 23, p95: 34 }), null);
  assert.equal(session.observe(13000), null);
  assert.equal(session.observe(15000, { mean: 16, p95: 20 }), null);
  assert.equal(session.observe(17000, { mean: 23.01, p95: 30 }), null);
  assert.deepEqual(session.observe(19000, { mean: 20, p95: 34.01 }), { quality: "low" });
});

test("only low effects permit resolution steps and automatic resolution stops at desktop/mobile floors", () => {
  const session = automaticSession({ quality: "low", scale: 0.85 });
  assert.equal(session.observe(6000), null);
  assert.deepEqual(session.observe(8000), { scale: 0.75 });
  assert.equal(session.observe(14000), null);
  assert.deepEqual(session.observe(16000), { scale: 0.65 });
  assert.equal(session.observe(22000), null);
  assert.deepEqual(session.observe(24000), { scale: 0.55 });
  assert.equal(session.observe(30000), null);
  assert.equal(session.observe(32000), null);
  assert.deepEqual(session.graphics, { quality: "low", scale: 0.55 });

  const mobileSession = automaticSession({ quality: "low", scale: 0.55 });
  assert.equal(mobileSession.observe(6000, { mobile: true }), null);
  assert.deepEqual(mobileSession.observe(8000, { mobile: true }), { scale: 0.45 });
  assert.equal(mobileSession.observe(14000, { mobile: true }), null);
  assert.deepEqual(mobileSession.observe(16000, { mobile: true }), { scale: 0.4 });
  assert.equal(mobileSession.observe(22000, { mobile: true }), null);
  assert.equal(mobileSession.observe(24000, { mobile: true }), null);
  assert.deepEqual(mobileSession.graphics, { quality: "low", scale: 0.4 });
});

test("resolution fallback retains slider steps and clamps the last partial step", () => {
  for (const [scale, expected] of [[0.85, 0.75], [0.75, 0.65], [0.6, 0.55], [0.56, 0.55]]) {
    const session = automaticSession({ quality: "low", scale });
    assert.equal(session.observe(6000), null);
    assert.deepEqual(session.observe(8000), { scale: expected });
    assert.deepEqual(session.graphics, { quality: "low", scale: expected });
  }
});

test("automatic fallback never raises a resolution explicitly selected at or below its floor", () => {
  for (const scale of [0.55, 0.5]) {
    const session = automaticSession({ quality: "low", scale });
    for (const now of [6000, 8000, 14000, 16000])
      assert.equal(session.observe(now), null);
    assert.deepEqual(session.graphics, { quality: "low", scale });
  }
});

test("an explicit graphics change resets grace and the pending slow streak", () => {
  const session = automaticSession();
  assert.equal(session.observe(6000), null);
  session.graphics.scale = 0.6;
  session.policy.reset(10000);
  assert.equal(session.observe(11000), null);
  assert.equal(session.observe(14999), null);
  assert.equal(session.observe(15000), null);
  assert.deepEqual(session.observe(17000), { quality: "low" });
  assert.deepEqual(session.graphics, { quality: "low", scale: 0.6 });
});

test("very slow devices with enough samples still lower effects before resolution", () => {
  const session = automaticSession({ scale: 0.85 });
  const slow = { count: 9, mean: 200, p95: 250 };
  assert.equal(session.observe(9000, slow), null);
  assert.deepEqual(session.observe(11000, slow), { quality: "low" });
  assert.deepEqual(session.graphics, { quality: "low", scale: 0.85 });
});

test("hotel prediction grid matches a full scan, including stamp wrap", () => {
  const { colliders } = JSON.parse(
    readFileSync(new URL("../assets/maps/hotel/2/world.json", import.meta.url)),
  );
  const grid = new World(colliders),
    brute = new World(colliders);
  brute.nearby = () => brute.colliders;
  grid.queryId = 0xffffffff;
  grid.seen.fill(1);
  const a = motion({ x: -24.5, y: 0, z: 4.25 }),
    b = motion(a);
  for (let i = 0; i < 1800; i++) {
    const input = {
      forward: Math.sin(i * 0.013),
      right: Math.cos(i * 0.023),
      yaw: i * 0.011,
      buttons: i % 80 < 10 ? 1 : i % 120 < 40 ? 4 : 2,
    };
    grid.move(a, input);
    brute.move(b, input);
    for (const k of ["x", "y", "z", "vx", "vy", "vz"])
      assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k} at ${i}`);
    assert.equal(a.ground, b.ground);
    assert.equal(a.crouch, b.crouch);
  }
});
