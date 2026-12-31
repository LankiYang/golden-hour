import { test } from "node:test";
import assert from "node:assert/strict";
import { menuLayout, installMenuLayout, installMenuPages, presentInitialMenu } from "./menu-layout.js";

function initialMenu() {
  const body = {};
  const primary = { focus() { doc.activeElement = primary; } };
  const nodes = {
    ui: { hidden: true, querySelector: () => primary },
    startup: { hidden: false },
    "startup-error": { hidden: true },
  };
  const doc = { body, activeElement: body, getElementById: id => nodes[id] };
  return { doc, nodes, primary };
}

test("the renderer cannot reveal unbound menu actions or the previous scene", async () => {
  const { doc, nodes, primary } = initialMenu();
  let wireMenu, render;
  const actions = new Promise(resolve => { wireMenu = resolve; });
  const frame = new Promise(resolve => { render = resolve; });
  const ready = presentInitialMenu(async () => {
    await actions;
    await frame;
  }, doc);
  assert.equal(nodes.ui.hidden, true);
  wireMenu();
  await actions;
  assert.equal(nodes.ui.hidden, true);
  assert.equal(nodes.startup.hidden, false);
  assert.equal(doc.activeElement, doc.body);
  render();
  await ready;
  assert.equal(nodes.ui.hidden, false);
  assert.equal(nodes.startup.hidden, true);
  assert.equal(doc.activeElement, primary);
});

test("startup failures offer a retry without exposing native deploy", async () => {
  const { doc, nodes } = initialMenu();
  await assert.rejects(presentInitialMenu(async () => { throw Error("module failed"); }, doc), /module failed/);
  assert.equal(nodes.ui.hidden, true);
  assert.equal(nodes.startup.hidden, false);
  assert.equal(nodes["startup-error"].hidden, false);
});

test("home reflows from available width and height, including small desktop embeds", () => {
  for (const [width, height, layout, density] of [
    [320, 568, "portrait", "tight"], [390, 700, "portrait", "standard"],
    [667, 375, "wide", "short"], [844, 390, "wide", "short"],
    [768, 1024, "wide", "standard"], [1024, 768, "wide", "standard"],
    [1200, 620, "wide", "tight"], [1920, 1080, "desktop", "standard"],
  ]) {
    assert.equal(menuLayout({ width, height }).layout, layout);
    assert.equal(menuLayout({ width, height }).density, density);
  }
});

test("phone WebViews and iPad desktop identification still get compact menus", () => {
  assert.equal(menuLayout({ userAgent: "iPhone AppleWebKit", width: 1200, height: 800 }).device, "phone");
  assert.equal(menuLayout({ mobile: true, width: 1200, height: 800 }).compact, true);
  assert.equal(menuLayout({ userAgent: "Android 15; Tablet", width: 1280, height: 800 }).device, "tablet");
  assert.equal(menuLayout({ platform: "MacIntel", maxTouchPoints: 5, width: 1366, height: 1024 }).layout, "wide");
  // Touch capability alone must not turn a large Windows laptop into a phone.
  assert.equal(menuLayout({ platform: "Win32", maxTouchPoints: 10, width: 1920, height: 1080 }).layout, "desktop");
});

test("viewport observer handles browser bars, coalesces updates and leaves zoom/input alone", () => {
  const win = new EventTarget(), viewport = new EventTarget(), pointer = new EventTarget();
  Object.assign(viewport, { width: 390, height: 660, scale: 1 });
  pointer.matches = false;
  const frames = new Map(), classes = new Set(), properties = new Map();
  let serial = 0;
  Object.assign(win, { innerWidth: 390, innerHeight: 844, visualViewport: viewport,
    navigator: { userAgent: "iPhone", platform: "iPhone", maxTouchPoints: 5 },
    matchMedia: () => pointer,
    getComputedStyle: () => ({ getPropertyValue: () => "0px" }),
    requestAnimationFrame: fn => { frames.set(++serial, fn); return serial; },
    cancelAnimationFrame: id => frames.delete(id) });
  const doc = { body: { dataset: { inputMode: "keyboard" },
    classList: { toggle: (key, on) => on ? classes.add(key) : classes.delete(key) },
    style: { setProperty: (key, value) => properties.set(key, value) } } };
  const flush = () => { const jobs = [...frames.values()]; frames.clear(); jobs.forEach(fn => fn()); };
  const stop = installMenuLayout(win, doc);
  assert.equal(properties.get("--menu-height"), "660px");
  assert.equal(doc.body.dataset.menuLayout, "portrait");
  assert.equal(doc.body.dataset.inputMode, "keyboard");
  assert.ok(classes.has("compact-menu"));
  Object.assign(win, { innerWidth: 844, innerHeight: 390 });
  Object.assign(viewport, { width: 844, height: 320 });
  win.dispatchEvent(new Event("orientationchange"));
  viewport.dispatchEvent(new Event("resize"));
  assert.equal(frames.size, 1);
  flush();
  assert.equal(doc.body.dataset.menuLayout, "wide");
  assert.equal(properties.get("--menu-height"), "320px");
  Object.assign(viewport, { scale: 2, width: 422, height: 160 });
  viewport.dispatchEvent(new Event("resize")); flush();
  assert.equal(properties.get("--menu-width"), "844px");
  viewport.scale = 1; viewport.width = 390; viewport.height = 700;
  win.innerWidth = 390; win.innerHeight = 700;
  win.getComputedStyle = () => ({ getPropertyValue: key => key.endsWith("top") ? "47px" : key.endsWith("bottom") ? "34px" : "0px" });
  win.dispatchEvent(new Event("resize")); flush();
  assert.equal(doc.body.dataset.menuDensity, "tight");
  assert.equal(properties.get("--menu-height"), "700px");
  stop();
  win.dispatchEvent(new Event("resize"));
  assert.equal(frames.size, 0);
});

test("gh-container-change reads --toy-safe-* even when --menu-safe-* is a CSS max() expression", () => {
  const win = new EventTarget(), viewport = new EventTarget(), pointer = new EventTarget();
  Object.assign(viewport, { width: 390, height: 700, scale: 1 });
  pointer.matches = true;
  const frames = new Map(), classes = new Set(), properties = new Map();
  let serial = 0;
  const toySafe = { "--menu-safe-top": "max(0px, 88px)", "--toy-safe-top": "88px", "--toy-safe-bottom": "34px" };
  Object.assign(win, { innerWidth: 390, innerHeight: 700, visualViewport: viewport,
    navigator: { userAgent: "iPhone", platform: "iPhone", maxTouchPoints: 5 },
    matchMedia: () => pointer,
    getComputedStyle: () => ({ getPropertyValue: key => toySafe[key] || "0px" }),
    requestAnimationFrame: fn => { frames.set(++serial, fn); return serial; },
    cancelAnimationFrame: id => frames.delete(id) });
  const doc = { documentElement: {}, body: { dataset: {},
    classList: { toggle: (key, on) => on ? classes.add(key) : classes.delete(key) },
    style: { setProperty: (key, value) => properties.set(key, value) } } };
  const flush = () => { const jobs = [...frames.values()]; frames.clear(); jobs.forEach(fn => fn()); };
  const stop = installMenuLayout(win, doc);
  // 700 - 88 - 34 = 578 -> tight density
  assert.equal(doc.body.dataset.menuDensity, "tight");
  toySafe["--toy-safe-top"] = "180px";
  win.dispatchEvent(new Event("gh-container-change"));
  flush();
  // 700 - 180 - 34 = 486 -> short density
  assert.equal(doc.body.dataset.menuDensity, "short");
  stop();
});

test("menu overlays and mobile panels do not blur the live game behind them", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const path of ["../index.html", "ui/mw-lobby.css", "pvp.css", "touch-controls.css", "menu-layout.css"]) {
    const css = await readFile(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(css, /(?:backdrop-)?filter\s*:[^;{}]*\bblur\s*\(/i, path);
  }
});

test("a frame sampled before opening the results cannot freeze XP or restart a completed award", () => {
  const menus = {
    pages: {}, endT: 0, completed: 0,
    _endFrame(dt) {
      if (this.endT < 0) return;
      this.endT += dt;
      if (this.endT >= 3.1) { this.endT = -1; this.completed++; }
    },
  };
  installMenuPages(menus, {});
  menus._endFrame(-0.0227);
  assert.equal(menus.endT, 0);
  menus._endFrame(0.016);
  assert.equal(menus.endT, 0.016);
  for (let n = 0; n < 200; n++) menus._endFrame(0.05);
  menus._endFrame(-0.0044);
  assert.equal(menus.endT, -1);
  assert.equal(menus.completed, 1);
});

test("the legacy page adapter still passes through report data and scrolls only on a page change", () => {
  const calls = [], heading = {};
  const page = {
    querySelector: name => name === ".e-k" ? heading : null,
    scrollTo(...position) { calls.push(position); },
  };
  const menus = {
    page: "main", pages: { end: page },
    go(id, force) { this.page = id; return force; },
    buildEnd(value) { assert.equal(this, menus); return value; },
  };
  const reports = { show(owner, args, fallback) {
    assert.equal(owner, menus);
    return fallback(args);
  } };
  installMenuPages(menus, { body: { classList: { contains: () => false } } }, () => "训练仓库", reports);
  assert.equal(menus.buildEnd("result"), "result");
  assert.equal(heading.textContent, "单人训练 · 训练仓库");
  assert.equal(menus.go("end", true), true);
  menus.go("end");
  assert.deepEqual(calls, [[0, 0]]);
});
