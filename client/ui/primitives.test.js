import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STANDARD_LEGEND, actionButton, el, fieldRow, keyLegend,
  modalDialog, navButton, pageShell, sectionHeader, selectControl, splitLayout, stackLayout,
} from "./primitives.js";

function createFakeDoc() {
  class FakeNode {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.id = "";
      this.textContent = "";
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.attrs = {};
      this.style = {};
      this.children = [];
      this.listeners = new Map();
      this.parentNode = null;
      this.removed = false;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k]; }
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === "object") n.parentNode = this;
        this.children.push(n);
      }
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatch(type, event = {}) {
      for (const fn of this.listeners.get(type) ?? []) fn({ target: this, ...event });
    }
    remove() { this.removed = true; }
  }
  return {
    createElement: tag => new FakeNode(tag),
    createTextNode: text => ({ nodeType: 3, textContent: String(text) }),
  };
}

test("navButton, actionButton, sectionHeader, fieldRow, selectControl build accessible DOM safely", () => {
  const doc = createFakeDoc();
  const nav = navButton({ doc, id: "btn-go", act: "online-quick", label: "快速加入", hint: "立即进入 ›", primary: true });
  assert.equal(nav.tagName, "BUTTON");
  assert.equal(nav.type, "button");
  assert.equal(nav.className, "nv primary");
  assert.equal(nav.dataset.nav, "");
  assert.equal(nav.dataset.act, "online-quick");
  assert.equal(nav.children[0].tagName, "B");
  assert.equal(nav.children[0].textContent, "快速加入");
  assert.equal(nav.children[1].tagName, "EM");
  assert.equal(nav.children[1].textContent, "立即进入 ›");

  const act = actionButton({ doc, act: "refresh", label: "<script>xss</script>", variant: "ghost", disabled: true });
  assert.equal(act.className, "btn ghost");
  assert.equal(act.disabled, true);
  assert.equal(act.textContent, "<script>xss</script>");

  const head = sectionHeader({ doc, title: "扩展军械", meta: "4 把新枪", action: act });
  assert.equal(head.className, "sech");
  assert.equal(head.children.length, 3);

  const sel = selectControl({
    doc, id: "mode", ariaLabel: "模式", value: "hp",
    options: [{ value: "tdm", label: "团竞" }, { value: "hp", label: "热点" }],
  });
  assert.equal(sel.value, "hp");
  assert.equal(sel.children.length, 2);
  assert.equal(sel.children[1].selected, true);

  const row = fieldRow({ doc, asLabel: true, label: "模式", control: sel });
  assert.equal(row.tagName, "LABEL");
  assert.match(row.className, /\bgh-field\b/);
});

test("pageShell, splitLayout, stackLayout, and keyLegend compose standard page frames", () => {
  const doc = createFakeDoc();
  const created = {};
  const menus = {
    _page(id, html) {
      assert.equal(html, "");
      const node = doc.createElement("section");
      node.id = "pg-" + id;
      node.ownerDocument = doc;
      created[id] = node;
      return node;
    },
  };

  const page = pageShell({
    menus, doc, id: "ranks", title: "排行榜", meta: "TOY", backAct: "ranks-back",
    legend: STANDARD_LEGEND,
    body: splitLayout({
      doc, className: "toy-rank-layout",
      left: [el("p", { doc, text: "left" })],
      right: [el("p", { doc, text: "right" })],
    }),
  });
  assert.equal(page, created.ranks);
  assert.equal(page.children[0].className, "topbar");
  assert.equal(page.children[0].children[0].dataset.act, "ranks-back");
  assert.equal(page.children[0].children[2].className, "page-meta");
  assert.equal(page.children[1].className, "page-split toy-rank-layout");
  assert.equal(page.children[1].children[0].className, "page-col page-col-main");
  assert.equal(page.children[1].children[1].className, "page-col page-col-side");
  assert.equal(page.children[2].className, "legend");
  assert.equal(page.children[2].children.length, 3);

  const stack = stackLayout({ doc, className: "training-layout", children: [el("div", { doc })] });
  assert.equal(stack.className, "page-stack training-layout");
  assert.equal(keyLegend(STANDARD_LEGEND, { doc }).children[0].children[0].tagName, "KBD");
});

test("modalDialog handles aria metadata, link/button actions, backdrop click, and Escape close", () => {
  const doc = createFakeDoc();
  let closed = 0;
  const { overlay, dialog, actions } = modalDialog({
    doc,
    id: "login-modal",
    title: "请登录",
    message: "需要账号",
    actions: [
      { label: "去登录", primary: true, href: "https://example.com", target: "_blank", rel: "noopener" },
      { label: "取消" },
    ],
    onClose: () => { closed++; },
  });
  assert.equal(dialog.getAttribute("role"), "dialog");
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.equal(dialog.getAttribute("aria-labelledby"), "login-modal-title");
  assert.equal(actions[0].tagName, "A");
  assert.equal(actions[0].className, "nv primary");
  assert.equal(actions[1].tagName, "BUTTON");

  // Backdrop click closes once
  overlay.dispatch("click", { target: dialog });
  assert.equal(overlay.removed, false);
  overlay.dispatch("click", { target: overlay });
  assert.equal(overlay.removed, true);
  assert.equal(closed, 1);

  // Escape closes idempotently
  const m2 = modalDialog({ doc, id: "m2", title: "T", message: "M", actions: [{ label: "关闭" }] });
  m2.overlay.dispatch("keydown", { key: "Enter" });
  assert.equal(m2.overlay.removed, false);
  m2.overlay.dispatch("keydown", { key: "Escape" });
  assert.equal(m2.overlay.removed, true);
});
