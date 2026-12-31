import { test } from "node:test";
import assert from "node:assert/strict";
import { navigateGamepadMenu } from "../gamepad-controls.js";
import { focusReportPage, installReportTabs } from "./report-tabs.js";

function report() {
  const doc = { createElement: tag => new Element(tag), activeElement: null, wide: false };
  class Element extends EventTarget {
    constructor(tag) {
      super();
      this.ownerDocument = doc;
      this.tagName = tag;
      this.children = [];
      this.dataset = {};
      this.attrs = {};
    }
    setAttribute(name, value) { this.attrs[name] = String(value); }
    removeAttribute(name) {
      delete this.attrs[name];
      if (name === "id") delete this.id;
      if (name === "tabindex") delete this.tabIndex;
    }
    toggleAttribute(name, on) { if (on) this.setAttribute(name, ""); else this.removeAttribute(name); }
    append(node) { this.children.push(node); }
    remove() { page.children.splice(page.children.indexOf(this), 1); }
    click() { this.dispatchEvent(new Event("click")); }
    focus() { if (!doc.wide || this.attrs.role !== "tab") doc.activeElement = this; }
  }
  const columns = new Element("div"), action = new Element("button");
  const page = new Element("section");
  page.children = [columns, action];
  columns.children = Array.from({ length: 3 }, () => new Element("div"));
  page.insertBefore = (node, before) => page.children.splice(page.children.indexOf(before), 0, node);
  page.querySelectorAll = selector => selector === ".e-cols > .e-col" ? columns.children : [];
  page.querySelector = selector => {
    const tabs = page.children.find(n => n.className === "report-tabs");
    if (selector === ".report-tabs") return tabs;
    if (selector === '.report-tabs [aria-selected="true"]') return tabs?.children.find(b => b.attrs["aria-selected"] === "true");
    if (selector === ".e-cols") return page.children.includes(columns) ? columns : null;
    if (selector === ".e-btns [data-nav]") return action;
  };
  return { doc, page, columns, action, panels: columns.children };
}

function keydown(node, target, key, options = {}) {
  const event = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key, ...options });
  Object.defineProperty(event, "target", { value: target });
  node.dispatchEvent(event);
  return event;
}

function checkSelection(tabs, panels, index) {
  assert.deepEqual(panels.map(panel => "data-report-active" in panel.attrs), panels.map((_, i) => i === index));
  for (const button of tabs.children) {
    const selected = button.dataset.report === String(index);
    assert.equal(button.attrs["aria-selected"], String(selected));
    assert.equal(button.tabIndex, selected ? 0 : -1);
  }
}

test("report tabs keep the native columns, labels, nav targets and accessible panel links", () => {
  const { page, panels, columns, action } = report();
  const tabs = installReportTabs(page);
  assert.deepEqual(page.children, [tabs, columns, action]);
  assert.equal(tabs.attrs.role, "tablist");
  assert.equal(tabs.attrs["aria-label"], "对局结算详情");
  assert.deepEqual(tabs.children.map(b => b.textContent), ["成长进度", "本局表现", "全场战绩"]);
  checkSelection(tabs, panels, 1);
  tabs.children.forEach((button, i) => {
    assert.equal(button.type, "button");
    assert.equal(button.dataset.nav, "");
    assert.equal(button.attrs.role, "tab");
    assert.equal(button.id, "report-tab-" + i);
    assert.equal(button.attrs["aria-controls"], panels[i].id);
    assert.equal(panels[i].id, "report-panel-" + i);
    assert.equal(panels[i].attrs["aria-labelledby"], button.id);
    assert.equal(panels[i].attrs.role, "tabpanel");
    assert.equal(panels[i].tabIndex, 0);
    assert.ok(!panels[i].hidden && !panels[i].attrs["aria-hidden"]);
    button.click();
    checkSelection(tabs, panels, i);
  });
});

test("opening a report focuses the selected tab or the visible desktop action only once", () => {
  const { page, action, doc } = report();
  const { children: [growth, performance] } = installReportTabs(page);
  growth.focus(); // The native controller initially picks the first [data-nav].
  focusReportPage(page);
  assert.equal(doc.activeElement, performance);
  growth.focus();
  assert.equal(doc.activeElement, growth);
  doc.wide = true;
  doc.activeElement = null;
  focusReportPage(page);
  assert.equal(doc.activeElement, action);
});

test("gamepad focus can reach an unselected tab and confirm it", () => {
  const { page, panels, doc, action } = report();
  const tabs = installReportTabs(page);
  const menus = { page: "end", pages: { end: page }, root: { classList: { contains: () => false } } };
  const runtime = { ctx: { hud: { menus } } };
  page.querySelectorAll = () => [...tabs.children, action];
  for (const button of page.querySelectorAll()) {
    button.closest = () => null;
    button.getClientRects = () => [{}];
    button.matches = selector => selector.includes("button");
    button.scrollIntoView = () => {};
  }
  focusReportPage(page);
  navigateGamepadMenu(runtime, "up", doc);
  assert.equal(doc.activeElement, tabs.children[0]);
  navigateGamepadMenu(runtime, "confirm", doc);
  checkSelection(tabs, panels, 0);
  navigateGamepadMenu(runtime, "down", doc);
  navigateGamepadMenu(runtime, "down", doc);
  navigateGamepadMenu(runtime, "confirm", doc);
  checkSelection(tabs, panels, 2);
  navigateGamepadMenu(runtime, "down", doc);
  assert.equal(doc.activeElement, action);
});

test("arrows wrap from the focused tab, Home/End jump and shortcuts remain available", () => {
  const { page, panels, doc } = report();
  const tabs = installReportTabs(page);
  tabs.children[0].focus();
  for (const [key, index] of [["ArrowLeft", 2], ["ArrowRight", 0], ["End", 2], ["Home", 0]]) {
    const event = keydown(tabs, doc.activeElement, key);
    assert.ok(event.defaultPrevented && event.cancelBubble);
    assert.equal(doc.activeElement, tabs.children[index]);
    checkSelection(tabs, panels, index);
  }
  for (const key of ["Tab", "Escape", "ArrowDown", "Enter", " "]) {
    const event = keydown(tabs, doc.activeElement, key);
    assert.ok(!event.defaultPrevented && !event.cancelBubble);
  }
  for (const flag of ["altKey", "ctrlKey", "metaKey", "shiftKey", "isComposing"]) {
    const event = keydown(tabs, doc.activeElement, "ArrowRight", { [flag]: true });
    assert.ok(!event.defaultPrevented && !event.cancelBubble);
  }
  checkSelection(tabs, panels, 0);
  for (const key of ["ArrowDown", "ArrowUp"]) {
    const event = keydown(panels[0], panels[0], key);
    assert.ok(event.cancelBubble && !event.defaultPrevented, "allow native scrolling inside the focused column");
  }
});

test("reinstalling keeps selection, remounts replaced panels and omits growth in co-op", () => {
  const { page, panels, columns } = report();
  const first = installReportTabs(page);
  first.children[0].click();
  assert.equal(installReportTabs(page), first);
  checkSelection(first, panels, 0);
  const coop = installReportTabs(page, { cooperative: true });
  assert.deepEqual(coop.children.map(button => button.dataset.report), ["1", "2"]);
  assert.equal(panels[0].attrs["aria-labelledby"], undefined);
  assert.equal(panels[0].tabIndex, undefined);
  checkSelection(coop, panels, 1);
  keydown(coop, coop.children[0], "ArrowLeft");
  checkSelection(coop, panels, 2);
  const full = installReportTabs(page);
  assert.equal(full.children.length, 3);
  columns.children = panels.map(() => page.ownerDocument.createElement("div"));
  const updated = installReportTabs(page);
  assert.notEqual(updated, full);
  updated.children[2].click();
  checkSelection(updated, columns.children, 2);
  assert.equal(page.children.filter(node => node.className === "report-tabs").length, 1);
  page.children = [];
  assert.equal(installReportTabs(page), null);
});
