import { test } from "node:test";
import assert from "node:assert/strict";
import { classicTraining } from "./classic-training.js";
import { teamTraining } from "./maps/training-catalog.js";
import { createTrainingPicker } from "./training-picker.js";
import { createMenuRouter } from "./ui/menu-router.js";

const team = { id: "team", name: "团队", training: { ...teamTraining, classic: true } };
const coop = {
  id: "coop", name: "合作", training: {
    cooperative: true, modes: [{ id: "survival", name: "生存" }],
    difficulties: ["recruit", "normal", "veteran"], defaultDifficulty: "normal", difficultyLabel: "生存难度",
  },
};
const catalog = { maps: [team, coop], defaultMap: team.id };

function fixture(t, loadCatalog = async () => catalog, fallbackMap = { id: "native", name: "本地" }) {
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const nodes = {};
  class Element extends EventTarget {
    children = [];
    dataset = {};
    classList = { toggle() {}, contains: () => false };
    set id(value) { nodes["#" + value] = this; }
    querySelector(selector) { return nodes[selector]; }
    setAttribute(name, value) { this[name] = value; }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    contains(node) { return this.children.includes(node); }
    focus() { if (!this.disabled) document.activeElement = this; }
    click() { if (!this.disabled) this.dispatchEvent(new Event("click")); }
  }
  globalThis.document = { createElement: () => new Element(), activeElement: null };
  const starts = [], changes = [];
  let difficulty = "regular";
  const menus = {
    pages: {}, page: "main", cb: { sound() {} },
    _page(id) { return this.pages[id] = new Element(); },
    go(id) { this.page = id; },
    back() { assert.fail("training must handle its own back action"); },
    _act(action, delta) {
      assert.equal(action, "difficulty");
      changes.push(delta);
      const order = teamTraining.difficulties;
      difficulty = order[order.indexOf(difficulty) + delta];
    },
  };
  const picker = createTrainingPicker({
    router: createMenuRouter(menus), fallbackMap, loadCatalog,
    getDifficulty: () => difficulty, difficultyLabel: id => id,
    onBack: () => menus.go("main"), onStart: selection => starts.push(selection),
  });
  const node = id => nodes["#training-" + id];
  return { picker, menus, starts, changes, node };
}

test("training start dispatches the selected playlist synchronously and blocks input during deployment", async t => {
  const { picker, menus, starts, node } = fixture(t);
  await picker.open();
  const modes = node("mode-tabs");
  assert.deepEqual(modes.children.map(button => button.textContent), ["团队死斗", "经典训练"]);
  modes.children[1].click();
  assert.equal(modes.children[1]["aria-checked"], "true");
  menus._act(node("start").dataset.act);
  assert.equal(starts.length, 1, "the original click must reach pointer capture before yielding");
  assert.equal(starts[0].mode, classicTraining);
  assert.equal(starts[0].map, team);
  picker.setDisabled(true);
  assert.ok(node("start").disabled);
  for (const id of ["map", "mode-tabs", "difficulty-tabs"])
    assert.ok(node(id).children.every(button => button.disabled));
  assert.equal(picker.move(document.activeElement, 1), false);
  menus._act("training-map:coop");
  menus._act("training-start");
  assert.equal(starts.length, 1);
  picker.setDisabled(false);
  picker.start();
  assert.equal(starts[1].mode, classicTraining);
});

test("training map clicks and keyboard navigation keep cooperative and native difficulties separate", async t => {
  const { picker, menus, starts, changes, node } = fixture(t);
  await picker.open();
  node("difficulty-tabs").children[3].click();
  node("difficulty-tabs").children[3].click();
  assert.deepEqual(changes, [2]);
  assert.equal(picker.move(document.activeElement, 1), true);
  assert.equal(document.activeElement.dataset.map, "coop");
  assert.equal(node("difficulty").textContent, "生存难度 · normal");
  node("difficulty-tabs").children[0].click();
  picker.start();
  menus._act("training-map:team");
  picker.start();
  menus._act("training-map:coop");
  picker.start();
  assert.deepEqual(changes, [2]);
  assert.deepEqual(starts.map(({ mode, difficulty }) => [mode.id, difficulty]),
    [["survival", "recruit"], ["tdm", "veteran"], ["survival", "recruit"]]);
});

test("catalog failure offers classic only, retries on reopen and never steals focus after backing out", async t => {
  let attempts = 0, resolve;
  const { picker, menus, starts, node } = fixture(t, async () => {
    if (++attempts === 1) throw Error("offline");
    return new Promise(done => { resolve = done; });
  });
  await picker.open();
  assert.match(node("status").textContent, /仅可在本地进行经典训练/);
  assert.equal(node("mode-tabs").children.length, 1);
  picker.start();
  assert.equal(starts[0].mode, classicTraining);
  menus._act("training-back");
  const pending = picker.open();
  assert.equal(picker.open(), pending);
  assert.equal(node("start").disabled, true);
  menus._act("training-start");
  assert.equal(starts.length, 1);
  menus.back();
  document.activeElement = null;
  resolve(catalog);
  await pending;
  assert.equal(menus.page, "main");
  assert.equal(document.activeElement, null);
  await picker.open();
  assert.equal(attempts, 2);
  assert.equal(node("status").textContent, "");
  assert.equal(document.activeElement.dataset.map, team.id);
  picker.start();
  assert.equal(starts[1].mode, teamTraining.modes[0]);
});

test("a shell with no embedded world retries a failed catalog without offering a phantom map", async t => {
  let attempts = 0;
  const { picker, menus, node, starts } = fixture(t, async () => {
    if (!attempts++) throw Error("offline");
    return catalog;
  }, null);
  await picker.open();
  assert.equal(node("start").disabled, true);
  assert.match(node("status").textContent, /重试/);
  assert.equal(node("map").children.length, 0);
  picker.start();
  assert.equal(starts.length, 0);
  menus.back();
  await picker.open();
  assert.equal(node("start").disabled, false);
  picker.start();
  assert.equal(starts[0].map.id, team.id);
});
