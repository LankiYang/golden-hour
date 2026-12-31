import { setRoomActions, restoreNativeActions } from "./action-policy.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONTROL_DEFS, defaultLayout, normalizeLayout, controlRect, overlappingControls, readLayout, saveLayout, canStartLook, touchLookDelta, LAYOUT_KEY } from "./touch-layout.js";
import { TouchControls } from "./touch-controls.js";
import { TouchInput } from "./touch-input.js";

test("layouts survive storage and resizing, keeping complete hit boxes in the safe viewport", () => {
  const layout = defaultLayout();
  layout.controls.fire = { x: 0.98, y: 0.02, size: 118, opacity: 0.4 };
  layout.controls.stick.x = 0.2;
  layout.sensitivity = 1.75;
  const entries = new Map(), storage = { setItem: (k, v) => entries.set(k, v), getItem: k => entries.get(k) };
  assert.equal(saveLayout(storage, layout), true);
  assert.ok(entries.has(LAYOUT_KEY));
  for (const [width, height] of [[667, 375], [844, 390], [1024, 768], [1366, 1024]]) {
    const restored = readLayout(storage, width, height);
    assert.deepEqual(restored, layout);
    for (const item of Object.values(restored.controls)) {
      const rect = controlRect(item, width, height);
      assert.ok(rect.left >= 0 && rect.top >= 0);
      assert.ok(rect.left + rect.size <= width && rect.top + rect.size <= height);
      assert.ok(rect.size >= 44);
    }
  }
});

test("invalid or unavailable storage falls back without losing playable minimum hit sizes", () => {
  assert.deepEqual(readLayout({ getItem: () => "broken" }, 844, 390), defaultLayout());
  assert.deepEqual(readLayout({ getItem: () => { throw Error("denied"); } }, 844, 390), defaultLayout());
  assert.equal(saveLayout(null, defaultLayout()), false);
  assert.equal(saveLayout({ setItem: () => { throw Error("quota"); } }, defaultLayout()), false);
  const result = normalizeLayout({ version: 1, sensitivity: Infinity, controls: {
    fire: { size: 2, x: -2, y: Infinity, opacity: 0 }, stick: { size: 999 }, unknown: { size: 99 },
  } });
  assert.equal(result.sensitivity, 1);
  assert.equal(result.controls.fire.size, 44);
  assert.equal(result.controls.fire.x, 0);
  assert.equal(result.controls.fire.opacity, 0.25);
  assert.equal(result.controls.stick.size, 180);
  assert.equal(Object.keys(result.controls).length, CONTROL_DEFS.length);
  assert.deepEqual(normalizeLayout({ version: 999 }), defaultLayout());
});

test("look begins only on the right half and uses crisp CSS-pixel sensitivity with gentle ADS trim", () => {
  const bounds = { left: 24, width: 800 };
  assert.equal(canStartLook(423, bounds), false);
  assert.equal(canStartLook(424, bounds), true);
  assert.equal(canStartLook(700, bounds, true), false);
  assert.equal(canStartLook(825, bounds), false);
  const hip = touchLookDelta(10, -5, 1);
  assert.ok(Math.abs(hip.x - 34) < 1e-6 && Math.abs(hip.y + 17) < 1e-6);
  const ads = touchLookDelta(10, -5, 2, true);
  assert.ok(Math.abs(ads.x - 57.8) < 1e-6 && Math.abs(ads.y + 28.9) < 1e-6);
});

test("editor can warn about overlapping hit boxes before saving a relocated control", () => {
  const layout = defaultLayout();
  assert.deepEqual(overlappingControls(layout, "fire", 844, 390), []);
  layout.controls.fire.x = layout.controls.aim.x;
  layout.controls.fire.y = layout.controls.aim.y;
  assert.ok(overlappingControls(layout, "fire", 844, 390).includes("瞄准"));
});

function harness() {
  const element = (action, rect = { left: 0, top: 240, width: 112, height: 112 }) => ({
    dataset: action ? { action } : {}, disabled: false, capture: new Set(),
    closest() { return action ? this : null; }, contains(other) { return this === other; },
    hasAttribute() { return false; }, getBoundingClientRect: () => rect,
    setPointerCapture(id) { this.capture.add(id); }, hasPointerCapture(id) { return this.capture.has(id); },
    releasePointerCapture(id) { this.capture.delete(id); }, style: { setProperty() {} },
  });
  const controls = Object.create(TouchControls.prototype);
  Object.assign(controls, { enabled: true, portrait: false, interactive: true, online: false,
    pointers: new Map(), owners: new Map(), vector: {}, lookVector: {}, lookOwner: null,
    gyro: { reset() {} },
    layout: defaultLayout(), stick: element(), look: element(), buttons: new Map(),
    update() {}, viewport: () => ({ left: 0, width: 844, height: 390 }),
    runtime: { player: { adsK: 0 }, ctx: { settings: { sens: 1, adsSens: 1 } } },
  });
  const input = { keys: new Set(["KeyW"]), touchKeys: new Set(), touchDown: new Set(), touchUp: new Set(), touchMx: 0, touchMy: 0 };
  controls.state = new TouchInput(input);
  const event = (target, id, x, y = 200) => ({ target, pointerId: id, pointerType: "touch", clientX: x, clientY: y, preventDefault() {} });
  return { controls, input, element, event };
}

test("a movement pointer cannot turn, and a captured right-side gesture can cross the screen without jumping", () => {
  const { controls: c, input, event } = harness();
  c.pointerDown(event(c.look, 1, 300));
  assert.equal(c.pointers.size, 0);
  c.pointerDown(event(c.stick, 1, 56, 260));
  c.pointerMove(event(c.stick, 1, 85, 250));
  assert.equal(input.touchMx, 0);
  assert.ok(input.touchForward > 0);
  c.pointerDown(event(c.look, 2, 600));
  c.pointerMove(event(c.look, 2, 400));
  assert.ok(Math.abs(input.touchMx - (-680)) < 1e-6);
  c.pointerDown(event(c.look, 3, 700));
  assert.equal(c.pointers.has(3), false);
  c.pointerEnd(event(c.look, 2, 400));
  assert.equal(c.lookOwner, null);
  assert.ok(input.touchForward > 0, "lifting look must not stop movement");
});

test("simultaneous fire and free-look own separate inputs and never double camera movement", () => {
  const { controls: c, input, element, event } = harness();
  const fire = element("fire");
  c.pointerDown(event(c.look, 1, 600));
  c.pointerDown(event(fire, 2, 750));
  assert.ok(input.touchKeys.has("Mouse0"));
  c.pointerMove(event(fire, 2, 760));
  assert.equal(input.touchMx, 0);
  c.pointerMove(event(c.look, 1, 610));
  assert.ok(Math.abs(input.touchMx - 34) < 1e-6);
  c.pointerEnd(event(c.look, 1, 610));
  c.pointerMove(event(fire, 2, 765));
  assert.ok(Math.abs(input.touchMx - 51) < 1e-6, "fire takes over from its last coordinate, without a jump");
  c.reset();
  assert.equal(input.touchKeys.size, 0);
  assert.equal(input.touchMx, 0);
  assert.equal(c.pointers.size, 0);
  assert.equal(c.lookOwner, null);
  assert.ok(input.keys.has("KeyW"));
});

test("a relocated left fire button can opt out of turning while the right half still aims", () => {
  const { controls: c, input, element, event } = harness();
  c.layout.fireLook = false;
  const fire = element("fire");
  c.pointerDown(event(fire, 1, 100));
  c.pointerMove(event(fire, 1, 150));
  assert.equal(input.touchMx, 0);
  assert.ok(input.touchKeys.has("Mouse0"));
  c.pointerDown(event(c.look, 2, 600));
  c.pointerMove(event(c.look, 2, 610));
  assert.ok(Math.abs(input.touchMx - 34) < 1e-6);
  c.pointerEnd(event(fire, 1, 150));
  assert.equal(input.touchKeys.has("Mouse0"), false);
  assert.equal(c.lookOwner, 2);
});

test("pointerMove accumulates high-polling getCoalescedEvents samples accurately", () => {
  const { controls: c, input, event } = harness();
  c.pointerDown(event(c.look, 1, 600, 200));
  const move = {
    ...event(c.look, 1, 615, 195),
    getCoalescedEvents: () => [
      { clientX: 605, clientY: 198 },
      { clientX: 610, clientY: 196 },
      { clientX: 615, clientY: 195 },
    ],
  };
  c.pointerMove(move);
  assert.ok(Math.abs(input.touchMx - 51) < 1e-6);
  assert.ok(Math.abs(input.touchMy - (-17)) < 1e-6);
});

test("solo rooms expose only the grenade control and release it when returning to multiplayer", () => {
  const { controls: c, input, event, element } = harness();
  const previous = globalThis.document;
  globalThis.document = { hidden: false, body: { dataset: {}, classList: { toggle() {} } } };
  try {
    Object.assign(c, { rotate: {}, root: {}, utility: {}, applyLayout() {}, update: TouchControls.prototype.update });
    c.gyro.sync = () => {};
    c.runtime.game = { state: "playing" };
    c.runtime.ctx.match = { state: "live" };
    c.runtime.player.alive = true;
    for (const action of ["score", "pause", "inspect", "grenade", "upgrade", "dive"])
      c.buttons.set(action, element(action));
    c.buttons.get("pause").textContent = "暂停";
    const grenade = c.buttons.get("grenade");
    setRoomActions(input, []);
    assert.match(document.body.dataset.disabledActions, /grenade/);
    c.update();
    assert.equal(grenade.hidden, true);
    setRoomActions(input, ["grenade"]);
    assert.doesNotMatch(document.body.dataset.disabledActions, /grenade/);
    c.update();
    assert.equal(grenade.hidden, false);
    assert.equal(c.buttons.get("upgrade").hidden, true);
    assert.equal(c.buttons.get("dive").hidden, true);
    c.pointerDown(event(grenade, 1, 620));
    assert.ok(input.touchDown.has("KeyG"));
    setRoomActions(input, []);
    c.update();
    assert.equal(grenade.hidden, true);
    assert.equal(c.pointers.size, 0);
    c.pointerDown(event(grenade, 2, 620));
    c.tap("grenade");
    assert.ok(!input.touchDown.has("KeyG") && !input.touchKeys.has("KeyG"));
    restoreNativeActions(input);
    assert.equal(document.body.dataset.disabledActions, undefined);
    c.update();
    assert.equal(grenade.hidden, false);
    assert.equal(c.buttons.get("upgrade").hidden, false);
    assert.equal(c.buttons.get("dive").hidden, false);
  } finally {
    globalThis.document = previous;
  }
});

test("touch layout editor renders 1:1 fullscreen canvas with dockable collapsible toolbar", () => {
  const settingsJs = readFileSync(new URL("./touch-settings.js", import.meta.url), "utf8");
  const touchCss = readFileSync(new URL("./touch-controls.css", import.meta.url), "utf8");
  const menuCss = readFileSync(new URL("./menu-layout.css", import.meta.url), "utf8");
  assert.match(settingsJs, /data-touch-toggle-panel/, "includes collapsible property drawer toggle");
  assert.match(settingsJs, /data-touch-dock/, "includes top/bottom toolbar dock toggle");
  assert.doesNotMatch(settingsJs, /touch-layout-content/, "removes legacy shrunk left-column wrapper");
  assert.match(touchCss, /\.touch-layout-screen\s*\{\s*position:\s*fixed;\s*inset:\s*var\(--touch-safe-top/, "editor canvas spans exact full combat safe viewport");
  assert.match(touchCss, /\.touch-layout-panel\[data-dock="bottom"\]/, "floating toolbar supports bottom docking");
  assert.doesNotMatch(menuCss, /touch-layout-content/, "compact menu CSS never squeezes layout editor into a side column");
});

test("mandatory portrait rotate overlay enforces landscape across loading, menus, and gameplay", () => {
  const prevDoc = globalThis.document;
  const bodyClasses = new Set();
  globalThis.document = {
    hidden: false,
    body: {
      classList: {
        contains: name => bodyClasses.has(name),
        toggle(name, force) { force ? bodyClasses.add(name) : bodyClasses.delete(name); },
      },
    },
  };
  try {
    const makeBtn = () => ({ hidden: false, disabled: false, textContent: "", attrs: {},
      hasAttribute: () => false, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; } });
    const controls = Object.create(TouchControls.prototype);
    Object.assign(controls, {
      enabled: true, handheld: true, portrait: true, interactive: false, online: false,
      rotate: { hidden: true },
      rotateQuitButton: { hidden: true },
      root: { hidden: true },
      utility: { hidden: true },
      buttons: new Map([["score", makeBtn()], ["pause", makeBtn()], ["inspect", makeBtn()], ["fullscreen", makeBtn()]]),
      gyro: { sync() {}, reset() {} },
      pointers: new Map(), owners: new Map(),
      state: { revision: 0, input: { keys: new Set(), touchKeys: new Set(), touchActive: false } },
      reset() {}, applyLayout() {},
    });

    // 1. Before engine binds (loading screen) in portrait -> gate visible, quit hidden.
    controls.update();
    assert.equal(controls.rotate.hidden, false);
    assert.equal(controls.rotateQuitButton.hidden, true);
    assert.equal(controls.utility.hidden, true);

    // 2. Bound on main menu / touch-layout in portrait -> gate visible, quit hidden.
    controls.runtime = {
      game: { state: "menu" },
      player: { alive: true, stance: "stand", mode: "idle" }, ctx: { match: { state: "idle" }, hud: { menus: { page: "main" } } },
    };
    controls.update();
    assert.equal(controls.rotate.hidden, false);
    assert.equal(controls.rotateQuitButton.hidden, true);

    // Hosted training borrows the canvas while native state is loading.
    // Hide the exit button again after the owner leaves.
    const owner = new AbortController();
    controls.runtime.game.state = "loading";
    controls.watchMatchOrientation(() => {}, owner.signal);
    controls.update();
    assert.equal(controls.rotateQuitButton.hidden, false);
    owner.abort();
    controls.update();
    assert.equal(controls.rotateQuitButton.hidden, true);

    // 3. In combat (playing) in portrait -> gate visible AND quit-to-menu button shown.
    controls.runtime.game.state = "playing";
    controls.update();
    assert.equal(controls.rotate.hidden, false);
    assert.equal(controls.rotateQuitButton.hidden, false);

    // 4. Rotated to landscape -> gate hidden immediately.
    controls.portrait = false;
    controls.update();
    assert.equal(controls.rotate.hidden, true);
  } finally {
    globalThis.document = prevDoc;
  }
});

test("touch activation during renderer startup is replayed once and cancelled on suspension", () => {
  const oldDocument = globalThis.document;
  globalThis.document = { hidden: false };
  try {
    for (const cancel of [false, true]) {
      const { controls, input } = harness();
      const locks = [];
      input.onLockChange = active => locks.push(active);
      controls.state = controls.runtime = undefined;
      controls.gyro.stop = () => {};
      const runtime = { input, game: { state: "playing" }, ctx: { hud: { hint() {} } } };
      assert.equal(controls.activate(), false);
      if (cancel) controls.suspend();
      controls.bind(runtime);
      controls.bind(runtime);
      assert.deepEqual(locks, cancel ? [] : [true]);
    }
  } finally { globalThis.document = oldDocument; }
});
