import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSafeArea, normalizeContainerState, applyContainerState, installToyContainer } from "./toy-container.js";

function createFakeDom() {
  const properties = new Map();
  const dataset = {};
  const win = new EventTarget();
  let events = 0;
  win.addEventListener("gh-container-change", () => { events += 1; });
  const doc = {
    documentElement: {
      dataset,
      style: {
        setProperty: (key, value) => properties.set(key, value),
        getPropertyValue: key => properties.get(key) || "",
      },
    },
  };
  return { win, doc, properties, dataset, getEvents: () => events };
}

test("normalizeSafeArea and normalizeContainerState sanitize invalid inputs", () => {
  assert.deepEqual(normalizeSafeArea({ top: 44.6, right: -10, bottom: Number.NaN, left: "24" }), {
    top: 45, right: 0, bottom: 0, left: 0,
  });
  assert.deepEqual(normalizeSafeArea(null), { top: 0, right: 0, bottom: 0, left: 0 });
  const normalized = normalizeContainerState({
    deviceType: "spaceship",
    viewport: { width: 843.6, height: -5 },
    orientation: "diagonal",
    immersive: 1,
    safeArea: { top: 52.2, right: 48, bottom: 21, left: -3 },
    changedFields: ["safeArea", "safeArea", "bogus", "orientation"],
  });
  assert.deepEqual(normalized, {
    deviceType: "unknown",
    viewport: { width: 844, height: 0 },
    orientation: "portrait",
    immersive: false,
    safeArea: { top: 52, right: 48, bottom: 21, left: 0 },
    changedFields: ["safeArea", "orientation"],
  });
});

test("applyContainerState writes CSS variables, dataset flags, and dispatches event", () => {
  const { win, doc, properties, dataset, getEvents } = createFakeDom();
  const applied = applyContainerState({
    deviceType: "phone",
    viewport: { width: 844, height: 390 },
    orientation: "landscape",
    immersive: true,
    safeArea: { top: 44, right: 56, bottom: 21, left: 56 },
    changedFields: ["safeArea"],
  }, { doc, win });
  assert.equal(applied.safeArea.right, 56);
  assert.equal(properties.get("--toy-safe-top"), "44px");
  assert.equal(properties.get("--toy-safe-right"), "56px");
  assert.equal(properties.get("--toy-safe-bottom"), "21px");
  assert.equal(properties.get("--toy-safe-left"), "56px");
  assert.equal(dataset.toyContainer, "1");
  assert.equal(dataset.toyDevice, "phone");
  assert.equal(dataset.toyOrientation, "landscape");
  assert.equal(dataset.toyImmersive, "1");
  assert.equal(getEvents(), 1);
});

test("non-Toy environment is a complete no-op without loading SDK", async () => {
  const { win, doc, properties } = createFakeDom();
  let loaded = false;
  const controller = installToyContainer({
    win, doc,
    inToy: () => false,
    loadSDK: async () => { loaded = true; return {}; },
  });
  assert.equal(await controller.ready, null);
  assert.equal(loaded, false);
  assert.equal(controller.canSetMode, false);
  assert.equal(await controller.setMode({ orientation: "landscape", immersive: true }), false);
  assert.equal(properties.size, 0);
  controller.stop();
});

test("Toy Web environment without native container support safely no-ops", async () => {
  const { win, doc, properties } = createFakeDom();
  const sdk = {
    async isSupport() { return false; },
    onContainerChange() { throw Error("should not be called on Web"); },
    async getContainerState() { throw Error("should not be called on Web"); },
    async setContainerMode() { throw Error("should not be called on Web"); },
  };
  const controller = installToyContainer({ sdk, win, doc, inToy: () => true });
  assert.equal(await controller.ready, null);
  assert.equal(controller.canSetMode, false);
  assert.equal(await controller.setMode({ orientation: "landscape", immersive: true }), false);
  assert.equal(properties.size, 0);
  controller.stop();
});

test("BiliApp onContainerChange updates insets, supports setMode, and unsubscribes on stop/pagehide", async () => {
  const { win, doc, properties, getEvents } = createFakeDom();
  let listener = null;
  let unsubscribed = 0;
  let modeReq = null;
  const sdk = {
    async isSupport(name) {
      return ["onContainerChange", "getContainerState", "setContainerMode"].includes(name);
    },
    onContainerChange(fn) {
      listener = fn;
      fn({
        deviceType: "phone",
        viewport: { width: 390, height: 844 },
        orientation: "portrait",
        immersive: false,
        safeArea: { top: 88, right: 0, bottom: 34, left: 0 },
        changedFields: ["deviceType", "viewport", "orientation", "immersive", "safeArea"],
      });
      return () => { unsubscribed += 1; };
    },
    async getContainerState() {
      throw Error("push already arrived; fallback should not run");
    },
    async setContainerMode(req) {
      modeReq = req;
    },
  };
  const controller = installToyContainer({ sdk, win, doc, inToy: () => true });
  const initial = await controller.ready;
  assert.equal(initial.safeArea.top, 88);
  assert.equal(properties.get("--toy-safe-top"), "88px");
  assert.equal(controller.canSetMode, true);
  assert.equal(await controller.setMode({ orientation: "landscape", immersive: true }), true);
  assert.deepEqual(modeReq, { orientation: "landscape", immersive: true });

  listener({
    deviceType: "phone",
    viewport: { width: 844, height: 390 },
    orientation: "landscape",
    immersive: true,
    safeArea: { top: 44, right: 56, bottom: 21, left: 56 },
    changedFields: ["orientation", "immersive", "safeArea"],
  });
  assert.equal(properties.get("--toy-safe-top"), "44px");
  assert.equal(properties.get("--toy-safe-left"), "56px");
  assert.equal(getEvents(), 2);

  win.dispatchEvent(new Event("pagehide"));
  assert.equal(unsubscribed, 1);
  // Post-stop pushes are ignored.
  listener({
    deviceType: "phone",
    viewport: { width: 390, height: 844 },
    orientation: "portrait",
    immersive: false,
    safeArea: { top: 120, right: 0, bottom: 0, left: 0 },
  });
  assert.equal(properties.get("--toy-safe-top"), "44px");
});

test("falls back to getContainerState and prevents stale responses from clobbering newer pushes", async () => {
  const { win, doc, properties } = createFakeDom();
  let resolveState;
  let listener;
  const sdk = {
    async isSupport(name) { return name === "onContainerChange" || name === "getContainerState"; },
    onContainerChange(fn) { listener = fn; return () => {}; },
    getContainerState() {
      return new Promise(resolve => { resolveState = resolve; });
    },
  };
  const controller = installToyContainer({ sdk, win, doc, inToy: () => true });
  await new Promise(resolve => setTimeout(resolve, 0));
  listener({
    deviceType: "tablet",
    viewport: { width: 1024, height: 768 },
    orientation: "landscape",
    immersive: true,
    safeArea: { top: 52, right: 0, bottom: 20, left: 0 },
  });
  resolveState({
    deviceType: "tablet",
    viewport: { width: 1024, height: 768 },
    orientation: "landscape",
    immersive: true,
    safeArea: { top: 99, right: 0, bottom: 0, left: 0 },
  });
  await controller.ready;
  assert.equal(properties.get("--toy-safe-top"), "52px");
  controller.stop();

  const dom2 = createFakeDom();
  const sdk2 = {
    async isSupport(name) { return name === "getContainerState"; },
    async getContainerState() {
      return {
        deviceType: "phone",
        viewport: { width: 390, height: 844 },
        orientation: "portrait",
        immersive: true,
        safeArea: { top: 64, right: 0, bottom: 34, left: 0 },
      };
    },
  };
  const controller2 = installToyContainer({ sdk: sdk2, win: dom2.win, doc: dom2.doc, inToy: () => true });
  const fallback = await controller2.ready;
  assert.equal(fallback.safeArea.top, 64);
  assert.equal(dom2.properties.get("--toy-safe-top"), "64px");
  controller2.stop();
});
