import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installMenuPages } from './menu-layout.js';
import { attachReportClock, revokeReportClock } from './report-clock.js';
import { createShellMenus } from './shell-menus.js';
import { createShellSettings } from './shell-settings.js';
import { createTrainingPicker } from './training-picker.js';
import { teamTraining } from './training-modes.js';
import { installMWLobby } from './ui/lobby-theme.js';
import { createMenuRouter, observeMainRefresh } from './ui/menu-router.js';
import { configureMenuSlots } from './ui/menu-slots.js';
import { actionButton, el, pageShell } from './ui/primitives.js';

// A small event tree with focus and bubbling. The actual slot, theme, page,
// navigation and animation adapters all run against the same menu controller.
function fixture(t) {
  const listeners = new Map(), frames = new Set(), events = [], values = new Map();
  class Node {
    constructor(tag) { this.tag = tag; this.ownerDocument = doc; }
    dataset = {};
    style = {};
    children = [];
    attributes = {};
    className = '';
    handlers = [];
    classList = {
      contains: key => this.className.split(' ').includes(key),
      add: key => { this.className += ' ' + key; },
      remove: key => { this.className = this.className.split(' ').filter(k => k !== key).join(' '); },
      toggle: (key, on) => { this.classList.remove(key); if (on) this.classList.add(key); },
    };
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(n => n !== this); }
    insertBefore(node, next) {
      if (typeof node === 'string') return;
      node.remove();
      this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, node);
      node.parentNode = this;
    }
    append(...nodes) { for (const n of nodes) this.insertBefore(n); }
    prepend(node) { this.insertBefore(node, this.children[0]); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    getAttribute(key) { return this.attributes[key]; }
    removeAttribute(key) { delete this.attributes[key]; }
    matches(selector) {
      if (selector.includes(', ')) return selector.split(', ').some(s => this.matches(s));
      if (selector.includes(' ')) {
        const [parent, child] = selector.split(' ');
        return this.matches(child) && this.parentNode?.closest(parent);
      }
      if (selector === 'button[data-act]') return this.tag === 'button' && this.dataset.act;
      if (selector === '[data-act]') return this.dataset.act;
      if (selector.startsWith('[data-nav]')) return 'nav' in this.dataset && !this.hidden && !this.disabled;
      if (selector.startsWith('.')) return this.classList.contains(selector.slice(1).split(':')[0]);
      if (selector.startsWith('#')) return this.id === selector.slice(1);
      return this.tag === selector;
    }
    closest(s) { return this.matches(s) ? this : this.parentNode?.closest(s); }
    contains(node) { return node === this || !!node?.parentNode && this.contains(node.parentNode); }
    querySelector(s) { return this.querySelectorAll(s)[0]; }
    querySelectorAll(s) { return this.children.flatMap(n => [...(n.matches(s) ? [n] : []), ...n.querySelectorAll(s)]); }
    focus() { if (!this.disabled) doc.activeElement = this; }
    getClientRects() { return this.hidden ? [] : [1]; }
    scrollIntoView() {}
    addEventListener(type, fn) { if (type === 'click') this.handlers.push(fn); }
    click() {
      const event = { target: this };
      for (let n = this; n; n = n.parentNode) for (const fn of n.handlers) fn(event);
    }
  }
  const doc = {
    defaultView: { performance: { now: () => 100 }, requestAnimationFrame(fn) { frames.add(fn); return fn; },
      cancelAnimationFrame: fn => frames.delete(fn) },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type),
    createElement: tag => new Node(tag), createElementNS: (_, tag) => new Node(tag),
    getElementById: id => doc.body.querySelector('#' + id),
  };
  doc.activeElement = doc.body = new Node('body');
  const root = el('div', { doc, id: 'ui', hidden: true, className: 'hidden' });
  doc.body.append(root, el('span', { doc, id: 'embA' }), el('span', { doc, id: 'embB' }));
  const storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  const settings = createShellSettings({ storage });
  const runtime = { ctx: { hud: {}, settings }, game: { state: 'menu' } };
  const menus = runtime.menus = runtime.ctx.hud.menus = createShellMenus(runtime, { doc });
  const router = menus._router;
  const key = (code, props) => listeners.get('keydown')?.({ code, target: doc.activeElement,
    preventDefault() { events.push('prevent'); }, ...props });
  const button = (page, name) => menus.pages[page].querySelectorAll('[data-act]').find(b => b.dataset.act === name);
  t.after(() => menus.dispose());
  return { runtime, menus, router, doc, root, frames, key, button, events, settings, storage };
}

test('shell installation and late observers leave the public menu, session and report methods intact', t => {
  const { menus, router, doc, events, runtime } = fixture(t);
  const result = Promise.resolve('again');
  runtime.game.resume = () => events.push('fallback:resume');
  runtime.game.again = () => assert.fail('a handled action must not fall through');
  runtime.ctx.hud.show = name => events.push(name);
  // These are the methods the legacy adapters have to replace. Make a
  // compatibility installer fail immediately if it tries that on the shell.
  for (const key of ['go', 'back', '_act', '_hide', '_key', '_refreshMain', 'buildEnd'])
    Object.defineProperty(menus, key, { writable: false });
  Object.freeze(menus.cb);
  Object.preventExtensions(menus);
  assert.equal(createMenuRouter(menus), router);
  const stop = observeMainRefresh(menus, { after: () => events.push('refresh') });
  menus.show('menu');
  stop();
  menus._refreshMain();
  menus.bindSession({
    onResume: () => false,
    onQuit() { events.push('quit'); },
    onAgain: () => result,
  });
  menus.cb.onResume();
  menus.cb.onQuit();
  assert.equal(menus.cb.onAgain(), result);
  menus.bindSession({ onQuit: () => false });
  menus.cb.onQuit();
  installMenuPages(menus, doc, () => null, {
    show(owner, args) {
      assert.equal(owner, menus);
      assert.deepEqual(args, ['result']);
      return 'displayed';
    },
  });
  assert.equal(menus.buildEnd('result'), 'displayed');
  attachReportClock(menus, { finished: true, dispose() {} });
  menus.show('end');
  menus._hide();
  assert.deepEqual(events, ['refresh', 'fallback:resume', 'quit', 'menu']);
});

test('one home page survives slot and lobby installation, refresh, utility and armory navigation', t => {
  const { doc, menus, root, events, router, key } = fixture(t);
  menus._refreshProfile = () => events.push('cards');
  observeMainRefresh(menus, { before: () => events.push('art'), after: () => events.push('account') });
  menus.show('menu');
  assert.equal(root.hidden, true, 'boot owns the initial reveal');
  assert.equal(menus._router, router);
  assert.deepEqual(events, ['art', 'cards', 'account']);
  const slots = configureMenuSlots(menus, { doc, main: [
    { native: 'deploy', act: 'online', key: 'online' }, { act: 'training', key: 'training' },
  ] });
  const theme = installMWLobby({ menus, doc, router });
  const armor = doc.getElementById('loadcard');
  root.hidden = false;
  router.registerAction('training', () => events.push('train'));
  slots.main.training.querySelector('b').click();
  slots.main.training.focus();
  key('ArrowRight');
  assert.equal(doc.activeElement, armor);
  armor.click();
  assert.equal(menus.page, 'gunsmith');
  menus.back();
  theme.topNav.querySelectorAll('button').at(-1).click();
  assert.equal(menus.page, 'settings');
  menus.back();
  assert.equal(menus.page, 'main', 'utility button is not handled twice');
  assert.equal(doc.activeElement, slots.main.online);
  assert.deepEqual(events, ['art', 'cards', 'account', 'train', 'prevent', 'art', 'cards', 'account', 'art', 'cards', 'account']);
  assert.equal(root.querySelectorAll('.on').length, 1);
});

test('training can jump multiple tiers, and native arrows wrap and persist the same difficulty', async t => {
  const { doc, menus, root, button, key, settings, storage, router } = fixture(t);
  const previous = globalThis.document;
  globalThis.document = doc;
  t.after(() => { if (!previous) delete globalThis.document; else globalThis.document = previous; });
  root.hidden = false;
  menus.show('menu');
  const difficulty = button('main', 'difficulty');
  difficulty.focus();
  key('ArrowLeft');
  assert.equal(settings.difficulty, 'recruit');
  difficulty.querySelector('.arr').click();
  assert.equal(settings.difficulty, 'veteran');
  const map = { id: 'killhouse', name: '训练仓库', training: teamTraining };
  const picker = createTrainingPicker({ router, getDifficulty: () => settings.difficulty, difficultyLabel: id => id,
    onBack: () => menus.show('menu'), loadCatalog: async () => ({ maps: [map], defaultMap: map.id }) });
  await picker.open();
  assert.equal(root.dataset.bg, 'dim');
  doc.getElementById('training-difficulty-tabs').children[0].click();
  assert.equal(settings.difficulty, 'recruit');
  menus.back();
  assert.equal(root.dataset.bg, 'menu');
  assert.equal(doc.getElementById('diffv').textContent, '新兵');
  assert.equal(createShellSettings({ storage }).difficulty, 'recruit');
});

test('sliders keep native adjustment while vertical arrows and tab keys still reach the menu', t => {
  const { doc, menus, root, key, events } = fixture(t);
  root.hidden = false;
  const tab = name => el('button', { doc, className: 'tab', on: { click: () => events.push(name) } });
  const first = tab('audio'), second = tab('graphics');
  first.classList.add('on');
  const range = el('input', { doc, type: 'range', dataset: { nav: '' } });
  const text = el('input', { doc, type: 'text' });
  const next = actionButton({ doc, act: 'back' });
  menus.pages.settings.append(first, second, range, text, next);
  menus.go('settings');
  text.focus();
  key('KeyE');
  range.focus();
  key('ArrowRight');
  assert.deepEqual(events, []);
  key('ArrowDown');
  assert.equal(doc.activeElement, next);
  range.focus();
  key('KeyE');
  assert.equal(doc.activeElement, second);
  assert.deepEqual(events, ['prevent', 'prevent', 'graphics']);
});

test('pause keeps the match board, confirms quit twice, and blocks resume during recovery', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { root, menus, doc, button, key, events } = fixture(t);
  root.hidden = false;
  menus.bindSession({ onQuit: () => events.push('quit'), onResume: () => events.push('resume') });
  menus.show('pause');
  const resume = button('pause', 'resume'), quit = button('pause', 'quit');
  const board = doc.getElementById('p-board-in');
  board.textContent = '玩家';
  assert.notEqual(doc.getElementById('embA').querySelector('path').getAttribute('d'),
    doc.getElementById('embB').querySelector('path').getAttribute('d'));
  quit.click();
  assert.ok('armed' in quit.dataset);
  button('pause', 'settings').click();
  key('Escape');
  assert.equal(menus.page, 'pause');
  assert.equal(board.textContent, '玩家');
  assert.equal('armed' in quit.dataset, false);
  quit.click();
  t.mock.timers.tick(3000);
  assert.equal('armed' in quit.dataset, false);
  quit.click();
  quit.click();
  resume.disabled = true;
  menus.back();
  resume.disabled = false;
  key('Escape');
  assert.deepEqual(events, ['prevent', 'quit', 'prevent', 'resume']);
});

test('nested pages return through camo and the room exactly once and release editors when hidden', t => {
  const { menus, doc, router, events, root, key } = fixture(t);
  root.hidden = false;
  const page = pageShell({ menus, doc, id: 'online', title: '对战' });
  router.registerPage('online', { element: page });
  menus.gs = { mode: 'camo' };
  menus._gsBack = () => { menus.gs.mode = 'att'; };
  router.registerPage('gunsmith', { onLeave: () => events.push('clear') });
  router.go('gunsmith', { returnTo: 'online', onReturn: () => events.push('loadout') });
  menus.back();
  assert.equal(menus.page, 'gunsmith');
  menus.back();
  assert.equal(menus.page, 'online');
  menus._act('gunsmith');
  menus.show(null);
  key('Escape', { target: doc.body });
  assert.equal(menus.page, null);
  assert.equal(root.classList.contains('hidden'), true);
  assert.deepEqual(events, ['clear', 'loadout', 'clear']);
});

test('only the mounted report advances, and hide releases its animation, contents and pending frame', t => {
  const { doc, menus, events, frames } = fixture(t);
  installMenuPages(menus, doc);
  attachReportClock(menus, { update: dt => events.push(dt), dispose: () => events.push('dispose') });
  const again = actionButton({ doc, act: 'again' }), home = actionButton({ doc, act: 'tomenu' });
  menus.pages.end.replaceChildren(again, home);
  menus.bindSession({ onAgain: () => events.push('again'), onQuit: () => menus.show(null) });
  menus.show('end');
  for (const now of [98, 120]) {
    const frame = [...frames][0];
    frames.delete(frame);
    frame(now);
  }
  again.click();
  home.click();
  assert.equal(menus.pages.end.children.length, 0);
  assert.equal(frames.size, 0);
  assert.deepEqual(events, [0, .02, 'again', 'dispose']);
});

test('the built-in report uses the current training map and the same focus and navigation targets', t => {
  const { menus, doc, root, button } = fixture(t);
  root.hidden = false;
  let trainingMap;
  installMenuPages(menus, doc, () => trainingMap);
  const page = menus.pages.end;
  const player = { team: 0, kills: 0, deaths: 0, score: 0, isPlayer: true };
  const match = { player, actors: [player], scores: [40, 36], scoreLimit: 40 };
  trainingMap = '训练仓库';
  menus.buildEnd(0, match, null, { medals: {}, streak: 0 });
  menus.show('end');
  assert.equal(page.querySelector('.e-k').textContent, '单人训练 · 训练仓库');
  assert.equal(doc.activeElement, button('end', 'again'));
  menus.go('main');
  assert.equal(page.children.length, 0);
  trainingMap = '暮色酒店';
  menus.buildEnd(1, match, null, { medals: {}, streak: 0 });
  menus.show('end');
  assert.equal(page.querySelector('.e-k').textContent, '单人训练 · 暮色酒店');
  assert.equal(menus.pages.end, page);
});

test('an in-place replacement starts a new clock after the previous result finished', t => {
  const { menus, frames, events } = fixture(t);
  attachReportClock(menus, { update() { this.finished = true; }, dispose: () => events.push('release') });
  menus.show('end');
  menus.show('end');
  assert.equal(frames.size, 1);
  const frame = [...frames][0];
  frames.delete(frame);
  frame(140);
  assert.equal(menus.page, 'end');
  assert.equal(menus.pages.end.getAttribute('aria-busy'), 'false');
  assert.equal(frames.size, 0);
  attachReportClock(menus, {
    update: () => assert.fail('revoked report advanced'),
    revoke() { this.finished = true; },
    dispose: () => events.push('dispose'),
  });
  assert.equal(frames.size, 1);
  revokeReportClock(menus.pages.end);
  const last = [...frames][0];
  frames.delete(last);
  last(180);
  assert.equal(frames.size, 0);
  menus.go('main');
  assert.deepEqual(events, ['release', 'dispose']);
});
