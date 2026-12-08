import { test } from "node:test";
import assert from "node:assert/strict";
import { configureMenuSlots } from "./menu-slots.js";

function createFakeDom() {
  class Node {
    constructor(tag, { className = "", id = "", act } = {}) {
      this.tagName = tag.toUpperCase();
      this.className = className;
      this.id = id;
      this.dataset = act ? { act } : {};
      this.children = [];
      this.hidden = false;
      this.removed = false;
      this.textContent = "";
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          if (force) set.add(cls); else set.delete(cls);
          this.className = [...set].join(" ");
        },
      };
    }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = [...nodes]; }
    insertBefore(node, ref) {
      const idx = this.children.indexOf(ref);
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
    }
    remove() { this.removed = true; }
    querySelector(sel) {
      for (const child of this.children) {
        if (matches(child, sel)) return child;
        const found = child.querySelector?.(sel);
        if (found) return found;
      }
      return null;
    }
  }
  function matches(node, sel) {
    if (sel.startsWith(".")) return node.className.split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith("#")) return node.id === sel.slice(1);
    return node.tagName.toLowerCase() === sel.toLowerCase();
  }
  const doc = {
    createElement: tag => new Node(tag),
    createTextNode: text => ({ nodeType: 3, textContent: String(text) }),
  };
  const makeNativeBtn = (act, text, primary = false) => {
    const btn = new Node("button", { className: primary ? "nv primary" : "nv", act });
    const b = new Node("b"); b.textContent = text;
    const em = new Node("em");
    btn.append(b, em);
    return btn;
  };
  const buildPage = (id, acts, withLoadcard = false) => {
    const page = new Node("section", { className: "page", id });
    page.ownerDocument = doc;
    const lockup = new Node("div", { className: "lockup" });
    const vnav = new Node("nav", { className: "vnav" });
    for (const [act, label, primary] of acts) vnav.append(makeNativeBtn(act, label, primary));
    page.append(lockup, vnav);
    if (withLoadcard) page.append(new Node("aside", { id: "loadcard" }));
    return page;
  };
  return { doc, buildPage };
}

test("configureMenuSlots orders main & pause slots declaratively and wraps desktop rails", () => {
  const { doc, buildPage } = createFakeDom();
  const menus = {
    pages: {
      main: buildPage("pg-main", [["deploy", "DEPLOY", true], ["gunsmith", "GUNSMITH"], ["difficulty", "DIFF"], ["settings", "SETTINGS"]], true),
      pause: buildPage("pg-pause", [["resume", "RESUME", true], ["gunsmith", "GUNSMITH"], ["settings", "SETTINGS"], ["quit", "QUIT"]]),
    },
  };

  const slots = configureMenuSlots(menus, {
    doc,
    main: [
      { key: "online", native: "deploy", act: "online", label: "联机对战", primary: true, visible: true },
      { key: "training", act: "training", label: "单人训练", hint: "离线", primary: false },
      { native: "gunsmith" },
      { native: "difficulty" },
      { native: "settings" },
      { key: "ranks", act: "toy-ranks", label: "排行榜", visible: true },
    ],
    pause: [
      { native: "resume" },
      { native: "gunsmith" },
      { native: "settings" },
      { key: "online", act: "online", label: "查看房间", hidden: true },
      { key: "drag", act: "online-drag", label: "拖动瞄准", hidden: true },
      { native: "quit" },
    ],
  });

  const mainVnav = menus.pages.main.querySelector(".vnav");
  assert.deepEqual(mainVnav.children.map(b => b.dataset.act), [
    "online", "training", "gunsmith", "difficulty", "settings", "toy-ranks",
  ]);
  assert.equal(slots.main.online.querySelector("b").textContent, "联机对战");
  assert.equal(slots.pause.online.hidden, true);
  assert.equal(slots.pause.drag.hidden, true);

  // Desktop rails wrap lockup + vnav (+ loadcard on main)
  const mainRail = menus.pages.main.querySelector(".main-rail");
  assert.ok(mainRail, "main-rail wrapper created");
  assert.equal(mainRail.children.length, 3);
  const pauseRail = menus.pages.pause.querySelector(".pause-rail");
  assert.ok(pauseRail, "pause-rail wrapper created");
  assert.equal(pauseRail.children.length, 2);
});

test("configureMenuSlots removes hidden native buttons and promotes training when multiplayer is off", () => {
  const { doc, buildPage } = createFakeDom();
  const menus = {
    pages: {
      main: buildPage("pg-main", [["deploy", "DEPLOY", true], ["gunsmith", "GUNSMITH"]], true),
      pause: buildPage("pg-pause", [["resume", "RESUME", true], ["quit", "QUIT"]]),
    },
  };
  const slots = configureMenuSlots(menus, {
    doc,
    main: [
      { key: "online", native: "deploy", act: "online", visible: false },
      { key: "training", act: "training", label: "单人训练", primary: true },
      { native: "gunsmith" },
      { key: "ranks", act: "toy-ranks", label: "排行榜", visible: false },
    ],
    pause: [{ native: "resume" }, { native: "quit" }],
  });
  const mainVnav = menus.pages.main.querySelector(".vnav");
  assert.deepEqual(mainVnav.children.map(b => b.dataset.act), ["training", "gunsmith"]);
  assert.match(slots.main.training.className, /\bprimary\b/);
  assert.equal(slots.main.online, undefined);
  assert.equal(slots.main.ranks, undefined);
});
