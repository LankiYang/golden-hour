import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createShellSettings, installShellSettings, saveShellSettings } from './shell-settings.js';
import { createMenuNavigation } from './ui/menu-router.js';
import * as THREE from 'three';

const gameKey = 'golden-hour-settings-v1', hudKey = 'golden-hour-hud-v1';

function disk(game, hud) {
  const records = new Map([[gameKey, JSON.stringify(game)], [hudKey, JSON.stringify(hud)]]);
  const writes = [];
  return {
    writes,
    getItem: key => records.get(key) ?? null,
    setItem(key, raw) { records.set(key, raw); writes.push(key); },
    read: key => JSON.parse(records.get(key)),
  };
}

test('clean startup uses current keyboard, volume, graphics, weapon and HUD defaults without touching storage', () => {
  const storage = disk(), settings = createShellSettings({ storage });
  assert.deepEqual(settings, {
    sens: 1, adsSens: .9, fov: 100, invertY: false, master: .8, sfx: 1, music: .6,
    difficulty: 'regular', primary: 'ar', quality: 'auto', antialias: 'auto', renderVersion: 4, renderScale: .85,
    motionBlur: 'off', filmGrain: 'off', adsEdgeBlur: 'off',
    xhair: 'white', hints: true, minimap: 'rotate', hudScale: 1,
  });
  assert.deepEqual(storage.writes, []);
});

test('only edited preferences reach their own v1 stores, even if the guest changes loadout in another tab', () => {
  const game = { primary: 'm200', quality: 'high', renderVersion: 8, next: { levels: ['new'] } };
  const hud = { xhair: 'cyan', minimap: 'fixed', hints: false, seen: 31, k9seen: 2, extra: 'unchanged' };
  const storage = disk(game, hud), settings = createShellSettings({ storage });
  assert.equal(settings.xhair, 'cyan');
  assert.equal(settings.minimap, 'fixed');
  assert.equal(settings.hints, false);
  assert.equal(settings.primary, 'm200');
  settings.primary = 'scar';
  settings.next.levels.push('memory');
  storage.setItem(gameKey, JSON.stringify({ ...game, primary: 'rpk', music: .85 }));
  assert.ok(saveShellSettings(settings, { sens: 1.5, primary: 'acr', next: {}, master: 0 }));
  assert.equal(settings.primary, 'scar');
  assert.deepEqual(storage.read(gameKey), { ...game, primary: 'rpk', music: .85, sens: 1.5, master: 0 });
  assert.ok(saveShellSettings(settings, { xhair: 'amber', hudScale: 1.05, hints: true, seen: 0 }));
  assert.deepEqual(storage.read(hudKey), { ...hud, xhair: 'amber', hudScale: 1.05, hints: true });
  assert.deepEqual(storage.writes, [gameKey, gameKey, hudKey]);
  assert.equal(saveShellSettings(settings, { primary: 'ar', account: 'cloud', fullscreen: true }), false);
});

test('mobile starts with the safe automatic preset while preserving the desktop choice across unrelated edits', () => {
  const storage = disk({ quality: 'ultra', renderScale: 1.25, renderVersion: 4, primary: 'pistol' });
  const settings = createShellSettings({ storage, policy: { mobile: true, defaultRenderScale: .4 } });
  assert.equal(settings.quality, 'auto');
  assert.equal(settings.renderScale, 1);
  assert.equal(settings.primary, 'ar');
  assert.ok(saveShellSettings(settings, { difficulty: 'veteran' }));
  assert.equal(storage.read(gameKey).quality, 'ultra');
  assert.equal(createShellSettings({ storage }).renderScale, 1.25);
  assert.ok(saveShellSettings(settings, { quality: 'medium', renderScale: .3 }));
  assert.equal(storage.read(gameKey).quality, 'medium');
  assert.equal(settings.quality, 'medium');
  assert.equal(settings.renderScale, .4);
});

test('invalid data cannot leak non-finite multipliers into a match or destroy an unreadable save', () => {
  const storage = disk({ sens: -1, adsSens: 'bad', master: 3, fov: null, quality: 'unknown', invertY: 'false',
    primary: '__proto__', difficulty: 'bad' }, { hints: 0, xhair: 'other', hudScale: 9 });
  const settings = createShellSettings({ storage });
  assert.deepEqual([settings.sens, settings.adsSens, settings.master, settings.fov, settings.quality, settings.invertY,
    settings.primary, settings.difficulty, settings.xhair, settings.hints, settings.hudScale],
  [.2, .9, 1, 100, 'auto', false, 'ar', 'regular', 'white', true, 1.2]);
  assert.equal(saveShellSettings(settings, { adsSens: NaN, sfx: Infinity, quality: 'bad' }), false);
  storage.setItem(gameKey, '{unfinished');
  assert.equal(saveShellSettings(settings, { master: .51 }), false);
  assert.equal(settings.master, .51);
  assert.equal(storage.getItem(gameKey), '{unfinished');
  assert.ok(saveShellSettings(settings, { minimap: 'off' }));
  assert.equal(createShellSettings({ storage }).minimap, 'off');
  const privateSession = createShellSettings({ storage: { getItem() { throw Error('storage disabled'); } } });
  assert.equal(saveShellSettings(privateSession, { master: 0 }), false);
  assert.equal(privateSession.master, 0);
});

test('render migration is durable, but an explicit resolution change wins over it', () => {
  const storage = disk({ quality: 'auto', renderVersion: 2, renderScale: 1, antialias: 'enhanced', primary: 'rpk' });
  const settings = createShellSettings({ storage, defaultRenderScale: () => .8 });
  assert.equal(settings.renderScale, .8);
  assert.equal(settings.antialias, 'auto');
  assert.ok(saveShellSettings(settings, { renderScale: .75 }));
  assert.deepEqual(storage.read(gameKey), { quality: 'auto', renderVersion: 4, renderScale: .75, antialias: 'auto', primary: 'rpk' });
});

function menuFixture({ diagnostics } = {}) {
  const doc = new EventTarget();
  doc.defaultView = { ResizeObserver: class { observe() {} disconnect() {} } };
  const nodes = [];
  class Element extends EventTarget {
    constructor(tag) {
      super();
      this.tag = tag;
      nodes.push(this);
    }
    children = [];
    attrs = {};
    dataset = {};
    style = { setProperty(k, v) { this[k] = v; } };
    classList = {
      toggle: (name, on) => { this[name] = on; },
      add: name => { this[name] = true; },
      remove: name => { this[name] = false; },
    };
    get firstElementChild() { return this.children[0]; }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    toggleAttribute(k, v) { this.attrs[k] = v; }
    scrollIntoView() {}
    click() { this.dispatchEvent(new Event('click')); }
  }
  doc.createElement = tag => new Element(tag);
  doc.createElementNS = (ns, tag) => new Element(tag);
  doc.documentElement = { async requestFullscreen() { doc.fullscreenElement = this; } };
  doc.exitFullscreen = async () => { doc.fullscreenElement = null; };
  const changes = [], storage = disk(), settings = createShellSettings({ storage });
  const menus = { cb: { sound() {} }, pages: { settings: new Element('section'), pause: new Element('section') } };
  menus._router = createMenuNavigation(menus);
  const runtime = {
    diagnostics, menus, ctx: { settings, audio: { setVolumes: volumes => changes.push(volumes) } },
    gfx: { setQuality: value => changes.push(value), setRenderScale: value => changes.push(value) },
  };
  installShellSettings(runtime, { doc });
  const row = id => nodes.find(node => node.dataset.row === id);
  const choose = (id, o) => row(id).children[1].children.find(button => button.dataset.o === String(o)).click();
  const slide = (id, value) => {
    const input = row(id).children[1];
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const panel = id => nodes.find(node => node.id === 'st-panel-' + id);
  return { doc, menus, runtime, settings, storage, changes, slide, choose, panel, Element, nodes };
}

test('the original settings page keeps installed controls, updates audio and graphics live, then returns to pause', () => {
  const { doc, menus, settings, storage, changes, slide, choose, panel } = menuFixture();
  const router = menus._router;
  router.go('settings', { returnTo: 'pause' });
  const controls = panel('controls');
  controls.append('key bindings');
  assert.equal(controls.on, true);
  menus._tab('graphics');
  assert.equal(controls.hidden, true);
  assert.equal(panel('graphics').on, true);
  choose('graphics:0', 2);
  slide('graphics:1', .95);
  choose('graphics:2', 2);
  menus._tab('audio');
  slide('audio:0', 0);
  slide('audio:2', .33);
  assert.deepEqual(changes, ['medium', .95, { master: 0, music: .6, sfx: 1 }, { master: 0, music: .33, sfx: 1 }]);
  menus._tab('mouse');
  slide('mouse:0', 1.75);
  choose('mouse:2', 1);
  assert.equal(settings.sens, 1.75);
  assert.equal(settings.invertY, true);
  assert.equal(storage.read(gameKey).antialias, 'off');
  assert.equal(getEventListeners(doc, 'fullscreenchange').length, 1);
  router.back();
  assert.equal(menus.page, 'pause');
  assert.equal(getEventListeners(doc, 'fullscreenchange').length, 0);
  router.go('settings');
  menus._tab('controls');
  assert.equal(panel('controls').children.at(-1), 'key bindings');
});

test('HUD preferences follow each resume and fullscreen follows the browser without changing either v1 store', async () => {
  const { doc, menus, runtime, storage, slide, choose, Element } = menuFixture();
  menus._router.go('settings');
  menus._tab('graphics');
  choose('graphics:6', 1);
  await Promise.resolve();
  assert.equal(doc.fullscreenElement, doc.documentElement);
  choose('graphics:6', 0);
  assert.equal(doc.fullscreenElement, null);
  assert.deepEqual(storage.writes, []);
  menus._tab('interface');
  const hud = new Element('div'), radar = new Element('canvas');
  hud.querySelector = selector => selector === '#radar' && radar;
  runtime.applyHudSettings(hud);
  assert.equal(hud.style['--hip-color'], '#fff');
  assert.equal(radar.dataset.minimap, 'rotate');
  choose('interface:0', 1);
  choose('interface:1', 1);
  slide('interface:2', 1.1);
  choose('interface:3', 0);
  runtime.applyHudSettings(hud);
  assert.equal(radar.dataset.minimap, 'fixed');
  assert.equal(hud.style['--hip-color'], '#5cf4ff');
  assert.equal(hud.style['--readout-scale'], '1.1');
  assert.equal(hud.attrs['data-hide-hints'], true);
  assert.deepEqual(storage.read(hudKey), { minimap: 'fixed', xhair: 'cyan', hudScale: 1.1, hints: false });
  assert.equal(storage.getItem(gameKey), null);
});

test('disabled effects and low quality leave the renderer untouched, including a cancelled late module load', async () => {
  const { runtime, menus, choose, settings, Element } = menuFixture();
  menus._router.go('settings');
  menus._tab('graphics');
  const canvas = new EventTarget(), hud = new Element('div'), radar = new Element('canvas');
  const surface = { gfx: { renderer: { domElement: canvas }, quality: 'medium' } };
  hud.querySelector = selector => selector === '#radar' && radar;
  runtime.three = THREE;
  runtime.gfx.quality = 'medium';
  runtime.applyHudSettings(hud, surface);
  assert.ok(!surface.filters);
  choose('graphics:4', 1);
  runtime.applyHudSettings(hud, surface);
  assert.ok(!surface.filters, 'ADS edge filtering needs high or ultra');
  choose('graphics:3', 1);
  choose('graphics:5', 2);
  assert.deepEqual([settings.filmGrain, settings.adsEdgeBlur, settings.motionBlur], ['on', 'on', 'high']);
  runtime.gfx.quality = 'low';
  runtime.applyHudSettings(hud, surface);
  assert.ok(!surface.filters);
  runtime.gfx.quality = 'medium';
  runtime.applyHudSettings(hud, surface);
  surface.filters.dispose();
  surface.filters = null;
  await import('./shell-filters.js');
  assert.equal(getEventListeners(canvas, 'webglcontextlost').length, 0);
  runtime.applyHudSettings(hud, surface);
  await import('./shell-filters.js');
  assert.equal(getEventListeners(canvas, 'webglcontextlost').length, 1);
  choose('graphics:3', 0);
  choose('graphics:5', 0);
  runtime.applyHudSettings(hud, surface);
  assert.ok(!surface.filters);
  assert.equal(getEventListeners(canvas, 'webglcontextlost').length, 0);
});

test('diagnostics are copied only on request, with no settings or account data mixed into the report', async () => {
  const report = { current: { lifecycle: 'active', samples: [] }, previous: null }, copied = [];
  const { doc, nodes, menus } = menuFixture({ diagnostics: { report: () => report } });
  doc.defaultView.navigator = { clipboard: { writeText: async value => copied.push(value) } };
  menus._router.go('settings');
  menus._tab('graphics');
  assert.deepEqual(copied, []);
  const button = nodes.find(node => node.className === 'btn gh-copy-diagnostics');
  button.click();
  await Promise.resolve();
  assert.deepEqual(JSON.parse(copied[0]), report);
  assert.match(button.textContent, /已复制/);
});
