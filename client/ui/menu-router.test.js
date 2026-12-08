import { test } from "node:test";
import assert from "node:assert/strict";
import { createMenuRouter } from "./menu-router.js";

function createFakeMenus() {
  const log = [];
  const makePage = id => {
    const listeners = new Map();
    return {
      id,
      scrollCalls: 0,
      scrollTo() { this.scrollCalls++; },
      addEventListener(type, fn) { listeners.set(type, fn); },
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
  r1.registerActions({ "online-refresh": () => log.push("act:refresh") }, { sound: "click" });
  r1.registerPrefix("online-room:", id => log.push("room:" + id), { sound: "click" });

  pages.online.clickButton({ dataset: { act: "online-refresh" }, disabled: false });
  pages.online.clickButton({ dataset: { act: "online-refresh" }, disabled: true });
  pages.online.clickButton({ dataset: { act: "online-room:abc" }, disabled: false });
  menus._act("deploy");

  assert.deepEqual(log, [
    "sound:click", "act:refresh",
    "room:abc", "sound:click",
    "native-act:deploy",
  ]);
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
