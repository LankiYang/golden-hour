import { test } from "node:test";
import assert from "node:assert/strict";
import { createMenuNavigation, createMenuRouter, observeMainRefresh } from "./menu-router.js";
import { navigateGamepadMenu } from "../gamepad-controls.js";

function createFakeMenus() {
  const log = [];
  const makePage = id => {
    const listeners = new Map();
    return {
      id,
      scrollCalls: 0,
      scrollTo() { this.scrollCalls++; },
      addEventListener(type, fn) {
        assert.equal(listeners.has(type), false, "only one click delegate per element");
        listeners.set(type, fn);
      },
      clickButton(button) {
        listeners.get("click")?.({ target: { closest: sel => sel === "button[data-act]" ? button : null } });
      },
    };
  };
  const pages = {
    main: makePage("main"),
    online: makePage("online"),
    gunsmith: makePage("gunsmith"),
    "toy-unlock": makePage("toy-unlock"),
    "toy-ranks": makePage("toy-ranks"),
  };
  const menus = {
    page: "main",
    gs: { mode: "att" },
    pages,
    cb: { sound(name) { log.push("sound:" + name); } },
    go(name) { this.page = name; log.push("go:" + name); },
    back() {
      if (this.page === "gunsmith" && this.gs.mode === "camo") {
        this.gs.mode = "att";
        log.push("native-back:camo");
        return;
      }
      this.page = "main";
      log.push("native-back:main");
    },
    _act(action) { log.push("native-act:" + action); },
    _hide() { log.push("native-hide"); },
  };
  return { menus, log, pages };
}

test("createMenuRouter is idempotent and delegates page clicks, exact actions, and prefixes", () => {
  const { menus, log, pages } = createFakeMenus();
  const r1 = createMenuRouter(menus);
  const r2 = createMenuRouter(menus);
  assert.equal(r1, r2, "reuses existing router instance without stacking wrappers");

  r1.registerPage("online", { element: pages.online });
  r2.registerPage("online", { onBack: () => menus.go("main") });
  r1.registerActions({ "online-refresh": () => log.push("act:refresh") }, { sound: "click" });
  r1.registerPrefix("online-room:", id => log.push("room:" + id), { sound: "click" });

  pages.online.clickButton({ dataset: { act: "online-refresh" }, disabled: false });
  pages.online.clickButton({ dataset: { act: "online-refresh" }, disabled: true });
  pages.online.clickButton({ dataset: { act: "online-refresh" }, hidden: true });
  pages.online.clickButton({ dataset: { act: "online-room:abc" }, disabled: false });
  menus._act("deploy");

  assert.deepEqual(log, [
    "sound:click", "act:refresh",
    "room:abc", "sound:click",
    "native-act:deploy",
  ]);
});

test("navigation can run without binding or changing the host controller", () => {
  const { menus, pages, log } = createFakeMenus();
  const original = menus._act;
  const router = createMenuNavigation(menus, {
    present(page, force) { menus.page = page; log.push(["present", page, force]); },
  });
  pages.main.getAnimations = () => [{ cancel() { log.push("cancel"); } }];
  router.registerPage("online", { onEnter: () => log.push("enter"), onLeave: () => log.push("leave") });
  router.registerAction("return", () => router.back());
  router.go("online", { force: true, returnTo: "main" });
  pages.online.clickButton({ dataset: { act: "return" } });
  assert.equal(menus._act, original);
  assert.deepEqual(log, ["cancel", ["present", "online", true], "enter", "leave", "cancel",
    ["present", "main", undefined]]);
});

test("returning home retires the outgoing page before observers run and preserves the new entrance", () => {
  const { menus, pages } = createFakeMenus();
  menus.page = "online";
  const fades = new Set();
  for (const [id, page] of Object.entries(pages)) {
    page.getAnimations = () => fades.has(id) ? [{ cancel() { fades.delete(id); } }] : [];
  }
  const router = createMenuNavigation(menus, {
    present(page) { fades.add(menus.page).add(page); menus.page = page; },
  });
  const observations = [];
  router.onVisibilityChange(() => observations.push([...fades]));
  router.go("main");
  router.go("gunsmith");
  assert.deepEqual(observations, [["main"], ["main", "gunsmith"]]);
});

test("keyboard and gamepad share horizontal movement and pass unmatched keys to the host once", () => {
  const { menus, pages, log } = createFakeMenus();
  const card = { matches: () => false };
  const doc = { activeElement: card };
  menus.root = { ownerDocument: doc, classList: { contains: () => false } };
  pages.online.querySelectorAll = () => [];
  menus._key = function (event) {
    assert.equal(this, menus);
    log.push("fallback:" + event.code);
    return "native";
  };
  const router = createMenuRouter(menus);
  router.registerHorizontal("online", (focus, delta) => {
    if (focus !== card || card.disabled) return false;
    log.push(delta);
    return true;
  });
  menus.go("online");
  menus._key({ code: "ArrowRight", preventDefault() { log.push("prevent"); } });
  navigateGamepadMenu({ ctx: { hud: { menus } } }, "left", doc);
  for (const modifier of ["ctrlKey", "altKey", "metaKey"])
    assert.equal(menus._key({ code: "ArrowLeft", [modifier]: true }), "native");
  menus._key({ code: "KeyD" });
  card.disabled = true;
  menus._key({ code: "ArrowRight" });
  doc.activeElement = null;
  menus._key({ code: "ArrowLeft" });
  menus.go("gunsmith");
  menus._key({ code: "ArrowRight" });
  assert.deepEqual(log, ["go:online", 1, "sound:hover", "prevent", -1, "sound:hover",
    "fallback:ArrowLeft", "fallback:ArrowLeft", "fallback:ArrowLeft", "fallback:KeyD",
    "fallback:ArrowRight", "fallback:ArrowLeft", "go:gunsmith", "fallback:ArrowRight"]);
});

test("createMenuRouter manages allowOpen, onEnter/onLeave, visibility callbacks, and return stack", () => {
  const { menus, log, pages } = createFakeMenus();
  const router = createMenuRouter(menus);
  let allowOnline = false;
  let visEvents = 0;
  router.onVisibilityChange(() => { visEvents++; });

  router.registerPage("online", {
    element: pages.online,
    allowOpen: () => allowOnline,
    onEnter: prev => log.push(`enter:online<-${prev}`),
    onLeave: next => log.push(`leave:online->${next}`),
  });
  router.registerPage("toy-unlock", { element: pages["toy-unlock"] });

  // Blocked while allowOpen() is false
  menus.go("online");
  assert.equal(menus.page, "main");
  assert.equal(visEvents, 0);

  allowOnline = true;
  menus.go("online");
  assert.equal(menus.page, "online");
  assert.equal(pages.online.scrollCalls, 1);
  assert.equal(visEvents, 1);

  // Navigate online -> gunsmith -> toy-unlock with nested return targets
  let returnedFromGunsmith = 0;
  router.go("gunsmith", { returnTo: "online", onReturn: () => { returnedFromGunsmith++; } });
  assert.equal(menus.page, "gunsmith");
  router.go("toy-unlock", { returnTo: "gunsmith" });
  assert.equal(menus.page, "toy-unlock");

  // Back from toy-unlock returns to gunsmith
  menus.back();
  assert.equal(menus.page, "gunsmith");

  // Inside gunsmith camo mode, back exits camo FIRST without leaving gunsmith!
  menus.gs.mode = "camo";
  menus.back();
  assert.equal(menus.page, "gunsmith");
  assert.equal(menus.gs.mode, "att");
  assert.equal(returnedFromGunsmith, 0);

  // Second back pops return target back to online and fires onReturn callback
  menus.back();
  assert.equal(menus.page, "online");
  assert.equal(returnedFromGunsmith, 1);

  // _hide also notifies visibility listeners
  const beforeHide = visEvents;
  menus._hide();
  assert.equal(visEvents, beforeHide + 1);
  assert.ok(log.includes("enter:online<-main"));
  assert.ok(log.includes("leave:online->gunsmith"));
});

test("shared home refresh preserves native arguments, return value and one call per observer", () => {
  const calls = [];
  const menus = { _refreshMain(value) {
    assert.equal(this, menus);
    calls.push("native");
    return value;
  } };
  const unsubscribe = observeMainRefresh(menus, { after() { calls.push("profile"); } });
  const render = menus._refreshMain;
  const card = { before() { calls.push("art"); } };
  observeMainRefresh(menus, card);
  observeMainRefresh(menus, card);
  observeMainRefresh(menus, { before() { calls.push("operator"); } });
  assert.equal(menus._refreshMain, render);
  assert.equal(menus._refreshMain(123), 123);
  assert.deepEqual(calls, ["art", "operator", "native", "profile"]);
  unsubscribe();
  calls.length = 0;
  menus._refreshMain();
  assert.deepEqual(calls, ["art", "operator", "native"]);
});
