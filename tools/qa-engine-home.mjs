// Local QA only. Use --runtime=legacy to record the original interface, then
// repeat without that option to test the independent client under a bundle ban.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CAMO_CATALOG } from '../client/camo-catalog.js';
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES, WEAPON_IDS } from '../client/weapon-catalog.js';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  runtime: { type: 'string', default: 'engine' },
  default: { type: 'boolean' },
  device: { type: 'string', default: 'both' },
  out: { type: 'string', default: '.local/integration/engine-home' },
} });
const { runtime, device } = values;
assert.ok(['engine', 'legacy'].includes(runtime), 'Use --runtime=engine or --runtime=legacy');
assert.ok(['desktop', 'touch', 'both'].includes(device), 'Use --device=desktop, touch or both');
const url = new URL(values.base);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && /^https?:$/.test(url.protocol)
  && !url.username && !url.password, 'Use a loopback HTTP server');
if (!values.default) url.search = new URLSearchParams({ runtime });
const out = resolve(values.out, runtime);
await mkdir(out, { recursive: true });

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
});
const report = { url: url.href, cases: [] };

async function testHome(touch) {
  const name = touch ? 'touch' : 'desktop';
  const viewport = touch ? { width: 844, height: 390 } : { width: 1366, height: 768 };
  const result = { name, viewport, checks: [], errors: [], blocked: [], bundles: 0, music: [], screenshots: [] };
  report.cases.push(result);
  const context = await browser.newContext({
    serviceWorkers: 'block', viewport, hasTouch: touch, isMobile: touch, reducedMotion: 'reduce',
  });

  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    const bundle = /\/dist\/game\.js$/i.test(decodeURIComponent(target.pathname));
    if (bundle) result.bundles++;
    if (target.origin === url.origin && (!bundle || runtime === 'legacy')) return route.continue();
    result.blocked.push(target.origin + target.pathname);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', socket => {
    result.blocked.push(socket.url());
    return socket.close();
  });
  context.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (path.endsWith('/assets/first-light.mp3')) result.music.push(response.status());
    if (response.status() >= 400) result.errors.push(response.status() + ' ' + path);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => result.errors.push(error.stack || error.message));
  page.on('console', event => {
    if (event.type() === 'error' || /WebGL: INVALID_|AudioContext was not allowed/i.test(event.text())) {
      result.errors.push(event.text().slice(0, 500));
    }
  });

  const locator = selector => page.locator(selector);
  const wait = selector => locator(selector).waitFor({ state: 'visible' });
  const click = selector => touch ? locator(selector).tap() : locator(selector).click();
  const text = selector => locator(selector).textContent();
  const ids = (selector, key) => locator(selector).evaluateAll((els, key) => els.map(el => el.dataset[key]), key);
  const mark = label => {
    result.checks.push(label);
    console.log(runtime, name, label);
  };
  async function snap(step) {
    const file = name + '-' + step + '.jpg';
    await page.screenshot({ path: resolve(out, file), quality: 85, animations: 'disabled' });
    result.screenshots.push(file);
  }
  const main = '#pg-main.on.mw-lobby';
  const settings = '#pg-main .mw-top-nav [data-act=settings]';
  const settingsTab = key => click('#pg-settings .tab[data-tab="' + key + '"]');
  const fireKey = '#pg-settings [data-key-action=fire] [data-key-slot="0"]';
  const medium = '#pg-settings [data-row="graphics:0"] button[data-o="2"]';
  const cyan = '#pg-settings [data-row="interface:1"] button[data-o="1"]';
  const fixedRadar = '#pg-settings [data-row="interface:0"] button[data-o="1"]';
  const top = '#pg-main [aria-controls=mastery]';
  const selected = '#mastery .ms.eq';
  const equipped = '#loadcard .lc-t b';

  async function ready() {
    await page.waitForFunction(() => {
      if (document.querySelector('#startup-error')?.hidden === false) throw Error('Game startup failed');
      return document.querySelector('#startup')?.hidden && document.querySelector('#pg-main.on.mw-lobby');
    }, null, { timeout: 75000 });
    await wait(main + ' [data-act=training]');
    assert.equal(await page.locator('html').getAttribute('data-runtime'), runtime);
    assert.equal(await locator('#pg-main [data-act=deploy]').count(), 0);
    assert.equal(await locator('body').getAttribute('data-menu-layout'), touch ? 'wide' : 'desktop');
    if (runtime === 'engine') {
      assert.equal(await page.evaluate(() => 'GH' in globalThis), false, 'Legacy client global leaked');
      assert.equal(result.bundles, 0, 'Independent client requested dist/game.js');
    } else assert.ok(result.bundles > 0, 'Legacy comparison did not load its bundle');
  }
  async function home() {
    await wait('#pg-main [data-act=online]');
    await wait('#pcard .pc-lvl b');
    assert.equal((await text('#pcard .pc-lvl b')).trim(), '1');
    assert.match(await text('#pcard .pc-xp'), /0\s*\/\s*1,?000/);
    assert.deepEqual(await locator('#pcard .pc-stats b').allTextContents(), ['0', '0', '0%', '0']);
    if (!touch) await wait('#pcard .pc-stats');
    assert.match(await text(equipped), /KR-7/);
    assert.deepEqual(await ids(selected, 'w'), ['ar']);
    // Weapon models may finish streaming a few frames after the menu is interactive.
    await page.waitForTimeout(700);
    await snap('home');
    await click(top);
    await wait('#mastery .ms[data-w=ar]');
    assert.equal(await locator(top).getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await ids('#mastery .ms[data-w]', 'w'), WEAPON_IDS);
    assert.match(await text('#mastery [data-w=ar] .mn i'), /击杀\s*0/);
    assert.match(await text('#mastery [data-w=ar] .mc'), /1\s*\/\s*10/);
    await snap('mastery');
    // Exercise every row. A closed drawer can otherwise leave the trailing
    // entries present in the DOM while a player cannot actually reach them.
    for (const id of WEAPON_IDS) {
      if (id === 'rpk') continue; // Inspect this one in depth below.
      const row = '#mastery .ms[data-w=' + id + ']';
      if (id === WEAPON_IDS.at(-1)) {
        await locator(row).scrollIntoViewIfNeeded();
        await snap('mastery-bottom');
      }
      await click(row);
      await wait('#pg-gunsmith.on #gs-tabs .tab.on[data-w=' + id + ']');
      await click('#pg-gunsmith .backb');
      await wait(main);
      await click(top);
      await wait('#mastery');
    }
    mark('fresh profile, stats and mastery');
  }
  async function gunsmith() {
    await click('#mastery [data-w=rpk]');
    await wait('#pg-gunsmith.on #gs-tabs .tab.on[data-w=rpk]');
    assert.deepEqual(await ids('#gs-tabs [data-w]', 'w'), WEAPON_IDS);
    await page.waitForTimeout(300);
    await snap('gunsmith');
    for (const slot of ATTACHMENT_SLOTS) {
      await click('#pg-gunsmith .slot[data-slot=' + slot + ']');
      await wait('#pg-gunsmith .slot.on[data-slot=' + slot + ']');
      const choices = WEAPON_ATTACHMENT_CHOICES.rpk[slot];
      assert.deepEqual(await ids('#pg-gunsmith .opt[data-id]', 'id'), choices);
      assert.deepEqual(await ids('#pg-gunsmith .opt.on', 'id'), choices.slice(0, 1));
      if (slot === 'magazine') {
        const drum = '#pg-gunsmith .opt.gh-locked[data-id=rpk75]';
        await wait(drum);
        if (await locator(drum).isEnabled()) await click(drum);
        assert.deepEqual(await ids('#pg-gunsmith .opt.on', 'id'), ['rpk40']);
        await snap('magazine');
      }
    }
    await click('#pg-gunsmith [data-m=camo]');
    const camo = '#pg-gunsmith .cm';
    await wait(camo + '.on');
    assert.deepEqual(await ids(camo, 'id'), CAMO_CATALOG.map(entry => entry.id));
    const locked = camo + '.lock[data-id=dune]';
    if (await locator(locked).isEnabled()) await click(locked);
    assert.deepEqual(await ids(camo + '.on', 'id'), ['factory']);
    await snap('camo');
    const back = '#pg-gunsmith .backb';
    await click(back);
    await wait('#pg-gunsmith.on [data-m=att].on');
    await click('#gs-equip');
    await click(back);
    await wait(main);
    assert.match(await text(equipped), /RPK/);
    assert.deepEqual(await ids(selected, 'w'), ['rpk']);
    await page.waitForTimeout(700);
    await snap('equipped');
    mark('RPK slots, locked drum, camos and equipment');
    await click('#loadcard');
    await wait('#pg-gunsmith.on #gs-tabs .tab.on[data-w=rpk]');
    await click('#gs-tabs [data-w=pistol]');
    await wait('#gs-tabs .tab.on[data-w=pistol]');
    assert.equal(await locator('#pg-gunsmith [data-slot=stock]').isVisible(), false);
    await click('#gs-tabs [data-w=acr]');
    await wait('#gs-tabs .tab.on.gh-wlocked[data-w=acr]');
    await page.waitForTimeout(300);
    await snap('locked');
    await click('#gs-equip');
    const localDev = await locator('html').getAttribute('data-local-dev') === '1';
    if (!localDev) {
      await wait('#pg-toy-unlock.on');
      await snap('unlock');
      await click('#pg-toy-unlock .backb');
      await wait('#pg-gunsmith.on');
    }
    await click('#gs-tabs [data-w=ar]');
    await wait('#gs-tabs .tab.on[data-w=ar]');
    await wait('#pg-gunsmith [data-slot=stock]');
    if (touch) await click(back);
    else await page.keyboard.press('Escape');
    await wait(main);
    assert.deepEqual(await ids(selected, 'w'), ['rpk']);
    mark('weapon browsing does not change equipped primary');
  }

  async function preferences() {
    await click(settings);
    for (const key of ['mouse', 'audio', 'interface']) {
      await settingsTab(key);
      await locator('#pg-settings .st-panel.on[data-tab=' + key + '] input').first().waitFor();
    }
    await click(fixedRadar);
    await wait(fixedRadar + '.on');
    await click(cyan);
    await wait(cyan + '.on');
    const hud = await page.evaluate(() => JSON.parse(localStorage.getItem('golden-hour-hud-v1')));
    assert.equal(hud.minimap, 'fixed');
    assert.equal(hud.xhair, 'cyan');
    const crosshair = await locator('#cross-prev').evaluate(el => getComputedStyle(el).getPropertyValue('--xc').trim());
    assert.ok(crosshair && crosshair !== '#fff', 'Crosshair preview did not change');
    await snap('interface');
    await settingsTab('graphics');
    await click(medium);
    await wait(medium + '.on');
    await snap('graphics');
    await settingsTab('controls');
    const mode = locator('#pg-settings [data-input-mode]');
    await mode.selectOption('gamepad');
    await wait('#pg-settings [data-gamepad-settings]');
    await mode.selectOption(touch ? 'touch' : 'keyboard');
    if (touch) {
      await click('[data-touch-edit]');
      await wait('#pg-touch-layout.on [data-touch-save]');
      await locator('[data-touch-select]').selectOption('fire');
      assert.equal(await locator('[data-touch-select]').inputValue(), 'fire');
      await snap('layout');
      await click('[data-touch-cancel]');
      await wait('#pg-settings.on [data-touch-edit]');
    } else {
      await click(fireKey);
      await page.keyboard.press('j');
      assert.equal(await text(fireKey), 'J');
      await snap('key');
    }
    await click('#pg-settings .backb');
    await wait(main);
    mark('settings, minimap, quality, device and ' + (touch ? 'touch layout' : 'fire binding'));
  }
  async function picker(kind) {
    await click('#pg-main [data-act=' + kind + ']');
    const target = '#' + kind + '-map [data-map=killhouse]';
    await click(target);
    await wait(target + '[aria-checked=true]');
    if (kind === 'training') {
      const tiers = '#training-difficulty-tabs';
      const next = locator(tiers + ' [aria-checked=false]').first();
      const choice = await next.textContent();
      if (touch) await next.tap();
      else await next.click();
      assert.equal(await text(tiers + ' [aria-checked=true]'), choice);
      await wait('#training-start:enabled');
    } else {
      await wait('#online-quick');
      await wait('#online-create');
      assert.match(await text('#online-loadout'), /RPK/);
    }
    await snap(kind);
    await click('#pg-' + kind + ' .backb');
    await wait(main);
    mark(kind + ' map choice and return');
  }
  async function reload() {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
    assert.match(await text(equipped), /RPK/);
    assert.deepEqual(await ids(selected, 'w'), ['rpk']);
    await click(settings);
    await settingsTab('graphics');
    // The mobile profile always boots with automatic quality.
    await wait((touch ? '#pg-settings [data-row="graphics:0"] button[data-o="0"]' : medium) + '.on');
    await settingsTab('interface');
    await wait(cyan + '.on');
    await wait(fixedRadar + '.on');
    await settingsTab('controls');
    assert.equal(await locator('#pg-settings [data-input-mode]').inputValue(), touch ? 'touch' : 'keyboard');
    if (!touch) assert.equal(await text(fireKey), 'J');
    await click('#pg-settings .backb');
    await wait(main);
    mark('reload preserves loadout, HUD and controls with ' + (touch ? 'auto' : 'medium') + ' quality');
  }
  try {
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await ready();
    await home();
    await gunsmith();
    await preferences();
    await picker('training');
    await picker('online');
    assert.deepEqual(result.music, [200], 'Expected one menu track response before reloading');
    await reload();
    if (touch) {
      await page.setViewportSize({ width: viewport.height, height: viewport.width });
      await wait('body[data-menu-layout=portrait]');
      await wait('#touch-rotate [data-rotate-action=landscape]');
      assert.match(await text('#touch-rotate'), /请横屏游玩/);
      await snap('portrait');
      await page.setViewportSize(viewport);
      await wait('body[data-menu-layout=wide]');
      await locator('#touch-rotate').waitFor({ state: 'hidden' });
      await click(settings);
      await wait('#pg-settings.on');
      await click('#pg-settings .backb');
      await wait(main);
      mark('portrait to landscape and reopening settings');
    }
    assert.deepEqual(result.blocked, []);
    if (runtime === 'engine') assert.equal(result.bundles, 0);
    assert.deepEqual(result.errors, []);
    result.ok = true;
  } catch (error) {
    result.failure = error.stack;
    result.last = await page.locator('#ui .page.on').allInnerTexts().catch(() => []);
    await snap('failure').catch(() => {});
    console.error(name, error.message, result.errors, result.blocked);
    process.exitCode = 1;
  } finally {
    await context.close();
    await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
  }
}

try {
  if (device !== 'touch') await testHome(false);
  if (device !== 'desktop') await testHome(true);
} finally {
  await browser.close();
}
