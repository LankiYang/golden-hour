import { test } from "node:test";
import assert from "node:assert/strict";
import { MAIN_CARD_META, enhanceMainCard, installMWLobby } from "./lobby-theme.js";
import { createMenuRouter } from "./menu-router.js";

function createFakeMainDom() {
  class Node {
    constructor(tag, { className = "", id = "", act } = {}) {
      this.tagName = tag.toUpperCase();
      this._cls = new Set(className.split(/\s+/).filter(Boolean));
      this.id = id;
      this.dataset = act ? { act } : {};
      this.attrs = {};
      this.style = {};
      this.children = [];
      this.parentNode = null;
      this.textContent = "";
      this.hidden = false;
      this.disabled = false;
      this.focused = false;
      this.tabIndex = -1;
      this.listeners = new Map();
      this.classList = {
        add: (...names) => { names.forEach(n => this._cls.add(n)); },
        remove: (...names) => { names.forEach(n => this._cls.delete(n)); },
        contains: name => this._cls.has(name),
        toggle: (name, force) => {
          const next = force === undefined ? !this._cls.has(name) : Boolean(force);
          if (next) this._cls.add(name); else this._cls.delete(name);
          return next;
        },
      };
    }
    get className() { return [...this._cls].join(" "); }
    set className(val) { this._cls = new Set(String(val || "").split(/\s+/).filter(Boolean)); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k]; }
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === "object") {
          if (n.parentNode) n.parentNode.children = n.parentNode.children.filter(c => c !== n);
          n.parentNode = this;
        }
        this.children.push(n);
      }
    }
    prepend(...nodes) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (n && typeof n === "object") n.parentNode = this;
        this.children.unshift(n);
      }
    }
    insertBefore(node, ref) {
      if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(c => c !== node);
      node.parentNode = this;
      const idx = this.children.indexOf(ref);
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
    }
    contains(target) {
      if (target === this) return true;
      return this.children.some(c => c?.contains?.(target));
    }
    focus() { this.focused = true; doc.activeElement = this; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatch(type, event = {}) {
      for (const fn of this.listeners.get(type) ?? []) fn({ target: this, preventDefault() {}, stopPropagation() {}, ...event });
    }
    click() { this.dispatch("click"); }
    querySelectorAll(sel) {
      const parts = sel.trim().split(/\s+/);
      const findIn = (root, token) => {
        const out = [];
        const walk = node => {
          for (const c of node.children) {
            if (!c || typeof c !== "object" || !c.tagName) continue;
            if (matches(c, token)) out.push(c);
            walk(c);
          }
        };
        walk(root);
        return out;
      };
      let current = [this];
      for (const part of parts) {
        const next = [];
        for (const node of current) next.push(...findIn(node, part));
        current = next;
      }
      return current;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  }
  function matches(node, sel) {
    if (sel.includes(":not(")) sel = sel.split(":not(")[0];
    if (sel.startsWith("[data-act=")) {
      const wanted = sel.slice(10, -1).replace(/^["']|["']$/g, "");
      return node.dataset?.act === wanted;
    }
    if (sel.startsWith(".")) return node.classList.contains(sel.slice(1));
    if (sel.startsWith("#")) return node.id === sel.slice(1);
    return node.tagName.toLowerCase() === sel.toLowerCase();
  }
  const body = new Node("body");
  const doc = {
    body,
    activeElement: null,
    createElement: tag => new Node(tag),
    createTextNode: text => ({ nodeType: 3, textContent: String(text) }),
  };

  const makeCard = (act, title, hint = "", primary = false) => {
    const btn = new Node("button", { className: primary ? "nv primary" : "nv", act });
    btn.ownerDocument = doc;
    const b = new Node("b"); b.textContent = title;
    const em = new Node("em"); em.textContent = hint;
    btn.append(b, em);
    return btn;
  };
  const main = new Node("section", { className: "page", id: "pg-main" });
  main.ownerDocument = doc;
  const rail = new Node("div", { className: "main-rail" });
  const lockup = new Node("div", { className: "lockup" });
  const kicker = new Node("div", { className: "kicker" }); kicker.textContent = "OLD";
  const mode = new Node("div", { className: "mode" }); mode.textContent = "OLD";
  lockup.append(kicker, mode);
  const vnav = new Node("nav", { className: "vnav" });
  const cards = [
    makeCard("online", "联机对战", "", true),
    makeCard("training", "单人训练", "离线 · 人机作战"),
    makeCard("gunsmith", "枪匠", "配件 · 迷彩"),
    makeCard("difficulty", "难度", "普通"),
    makeCard("settings", "设置", "操作 · 音频 · 画面"),
  ];
  vnav.append(...cards);
  const loadcard = new Node("aside", { id: "loadcard" });
  rail.append(lockup, vnav, loadcard);

  const career = new Node("div", { className: "toy-career" });
  const pcard = new Node("aside", { id: "pcard" });
  const mastery = new Node("aside", { id: "mastery" });
  career.append(pcard, mastery);

  const legend = new Node("footer", { className: "legend" });
  const navSpan = new Node("span");
  const k1 = new Node("kbd"); k1.textContent = "↑";
  const k2 = new Node("kbd"); k2.textContent = "↓";
  navSpan.append(k1, k2);
  const selSpan = new Node("span");
  const adjSpan = new Node("span");
  legend.append(navSpan, selSpan, adjSpan);

  main.append(rail, career, legend);
  return { doc, main, cards, loadcard, mastery, legend, kicker, mode };
}

test("installMWLobby builds V2 top utility nav, 3-card dock with Armory loadcard, and conflict-free navigation", () => {
  const { doc, main, cards, loadcard, mastery, legend, kicker, mode } = createFakeMainDom();
  const sounds = [];
  const acts = [];
  const menus = {
    page: "main",
    pages: { main },
    cb: { sound(s) { sounds.push(s); } },
    _act(action) { acts.push(action); },
    _key() {},
  };

  const api = installMWLobby({ menus, account: { isToy: true }, doc });
  assert.ok(api);
  assert.equal(main.classList.contains("mw-lobby"), true);
  assert.ok(main.querySelector(".mw-dock"), "wraps vnav and loadcard into bottom mw-dock");
  assert.ok(main.querySelector(".mw-top-header"), "builds top command header");

  // Updated multi-map header copy
  assert.match(kicker.textContent, /TACTICAL OPS/);
  assert.match(mode.textContent, /团队死斗.*热点争夺/);
  assert.doesNotMatch(mode.textContent + JSON.stringify(MAIN_CARD_META), /[0-9]+ (张|MAPS)|僵尸合作/);

  // Top nav has Mastery toggle, Ranks (since isToy), and Settings
  const topButtons = api.topNav.querySelectorAll(".mw-top-btn");
  assert.equal(topButtons.length, 3);
  topButtons[1].click();
  topButtons[2].click();
  assert.deepEqual(acts, ["toy-ranks", "settings"]);

  // Play cards get key art, live eyebrow, and CTA footer (no 01/02 template numbers)
  assert.equal(cards[0].classList.contains("has-art"), true);
  assert.equal(cards[0].querySelector(".mw-card-eyebrow").textContent, MAIN_CARD_META.online.tag);
  assert.equal(cards[0].querySelector(".mw-card-cta").textContent, MAIN_CARD_META.online.cta);
  assert.equal(enhanceMainCard(cards[0], doc), cards[0], "idempotent card enhancement");

  // Mastery drawer starts collapsed and toggles cleanly from top nav button
  assert.equal(api.masteryShell.classList.contains("is-open"), false);
  assert.equal(api.masteryShell.contains(mastery), true);
  api.masteryToggle.click();
  assert.equal(api.masteryShell.classList.contains("is-open"), true);
  assert.equal(api.masteryToggle.classList.contains("is-active"), true);
  api.setMasteryOpen(false);
  assert.equal(api.masteryShell.classList.contains("is-open"), false);

  // Horizontal ←/→ cycles ONLY the 3 active desktop bottom cards: online -> training -> #loadcard -> online
  cards[0].focus();
  menus._key({ code: "ArrowRight", preventDefault() {} });
  assert.equal(doc.activeElement, cards[1]);
  menus._key({ code: "ArrowRight", preventDefault() {} });
  assert.equal(doc.activeElement, loadcard);
  menus._key({ code: "ArrowRight", preventDefault() {} });
  assert.equal(doc.activeElement, cards[0]);
  assert.deepEqual(sounds, ["hover", "hover", "hover"]);

  // Pressing Enter on Armory #loadcard opens Gunsmith
  loadcard.dispatch("keydown", { code: "Enter" });
  assert.equal(acts[acts.length - 1], "gunsmith");

  // Legend switches to ←/→ and hides duplicate adjust hint
  assert.deepEqual(legend.children[0].querySelectorAll("kbd").map(k => k.textContent), ["←", "→"]);
  assert.equal(legend.children[2].classList.contains("mw-legend-adjust"), true);
});

test("desktop card navigation keeps the existing key adapter and skips disabled and hidden cards", () => {
  const { doc, main, cards, loadcard } = createFakeMainDom();
  const calls = [];
  const menus = { page: "main", pages: { main }, _key(event) { calls.push(event.code); } };
  const router = createMenuRouter(menus), key = menus._key;
  router.registerAction("gunsmith", () => calls.push("armory"));
  installMWLobby({ menus, router, doc });
  assert.equal(installMWLobby({ menus, router, doc }), null);
  assert.equal(menus._key, key);
  cards[0].focus();
  cards[1].disabled = true;
  menus._key({ code: "KeyD" });
  assert.equal(doc.activeElement, loadcard);
  loadcard.dispatch("keydown", { code: "Space" });
  cards[1].disabled = false;
  cards[1].hidden = true;
  menus._key({ code: "KeyA" });
  assert.equal(doc.activeElement, cards[0]);
  doc.body.classList.add("compact-menu");
  menus._key({ code: "ArrowRight" });
  assert.equal(doc.activeElement, cards[0]);
  assert.deepEqual(calls, ["armory", "ArrowRight"]);
});
