// Local, fresh Chromium contexts. The old build can be measured separately:
// node tools/qa-local/lobby-gear.mjs [--desktop | --touch] [--baseline --base=http://127.0.0.1:19081]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { configureGraphics, waitForMenu } from './browser.mjs';
import { MODEL_WEAPONS, WEAPON_IDS } from '../../client/weapon-catalog.js';
import { rigs } from '../../client/weapon-sockets.js';

const { values: { base, baseline, desktop, touch } } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095' },
  baseline: { type: 'boolean', default: false }, desktop: { type: 'boolean' }, touch: { type: 'boolean' },
} });
assert.match(base, /^http:\/\/127\.0\.0\.1:(18095|19081)$/, 'Use a local QA server');
assert.ok(!(desktop && touch), 'Omit both device flags to run both profiles.');
const out = '.local/integration/lobby-gear-' + (baseline ? 'baseline-' : '') + Date.now();
const report = { base, baseline, runs: [], errors: [], blocked: [] };
const files = Object.fromEntries(MODEL_WEAPONS.map(({ id, model }) => [model.file, id]));
const roots = Object.fromEntries(Object.entries(rigs).map(([id, rig]) => [rig.rootName, id]));
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');

function setup({ base, primary, ids, files }) {
  if (location.origin !== base) return;
  const key = 'golden-hour-settings-v1';
  localStorage.setItem(key, JSON.stringify({ quality: 'low', renderVersion: 4, renderScale: .5, antialias: 'off', primary }));
  // RPK is available before login. SCAR becomes available through the normal
  // menu flow after synchronising a disposable, in-memory Toy profile.
  const growth = { xp: 480000, matches: 410, wins: 195, kills: 400 * ids.length, allAttachmentsUnlocked: false,
    weapons: Object.fromEntries(ids.map(id => [id, [400, 100, 240, 160, 90, 75]])) };
  const cloud = { gh_growth_v1_seed: JSON.stringify({ v: 1, p: growth }) };
  Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: '大厅验收', toyOpenId: 'toid_v1_k01_' + 'G'.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async value => { Object.assign(cloud, value); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [], submitScore: async () => {},
    getAuthorRelation: async () => ({ status: 'ok', data: { isFollowing: true, isAuthor: false } }),
    getVideoUserActions: async () => ({ status: 'ok', items: [{ bvid: 'BV1drWB6wEyr', aid: 117609609626997,
      status: 'ok', liked: true, coinCount: 1, favorited: true }] }), navigate: async () => {},
  };

  // Count outstanding model jobs through installation, not just response
  // headers. Pause only optional weapons, before they can occupy HTTP slots.
  const ready = () => [...(window.GH?.lobbyCarbine ? ['ar'] : []), ...(window.GH?.readyWorldModels ?? [])];
  const pending = new Map();
  const qa = window.qa = {
    events: [], peak: 0, holding: true,
    release(id) { pending.get(id)?.(); pending.delete(id); },
    drain() { qa.holding = false; for (const id of pending.keys()) qa.release(id); },
    state() {
      return { ms: Math.round(performance.now()), primary: GHProgress.readLoadout().primary,
        ready: ready(), pending: [...pending.keys()], frame: qa.frame, profile: GHBoot.stats.resourceProfile };
    },
  };
  const fetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input.url ?? input, location.href);
    const id = url.origin === base && files[url.pathname.split('/').at(-1)];
    if (id) {
      const background = id !== 'ar' && id !== primary;
      const event = { id, ms: Math.round(performance.now()), background, homePainted: !!window.firstMenuReady };
      qa.events.push(event);
      const installed = ready();
      event.inFlight = qa.events.filter(e => e.background && !installed.includes(e.id)).length;
      qa.peak = Math.max(qa.peak, event.inFlight);
      if (background && qa.holding) {
        await new Promise(resolve => pending.set(id, resolve));
        event.heldMs = Math.round(performance.now()) - event.ms;
      }
    }
    return fetch(input, init);
  };
  requestAnimationFrame(function firstHome() {
    if (!window.firstMenuReady) return requestAnimationFrame(firstHome);
    qa.first = qa.state();
  });
}

// Observe the scene actually submitted to the lobby camera. A successful
// load, a gunsmith preview or a cached worldGun alone cannot pass this check.
function observeWorld(roots) {
  const { gfx, ctx } = GH.debug;
  const renderer = gfx.renderer, render = renderer.render;
  renderer.render = function(scene, camera) {
    const result = render.apply(this, arguments);
    if (!this.getRenderTarget() && scene.isScene && camera.isPerspectiveCamera && camera.far === 24 &&
        ctx.hud.menus.page === 'main') {
      const weapons = [];
      scene.traverseVisible(node => {
        if (node.name === 'Frame' && node.parent?.getObjectByName('IndexPaddle')) weapons.push('ar');
        const id = roots[node.name];
        if (id && node.getObjectByName('Receiver')) weapons.push(id);
      });
      qa.frame = { primary: ctx.settings.primary, weapons, draws: this.info.render.calls };
    }
    return result;
  };
  GH.combatModels.then(value => { qa.complete = value; });
}

async function run(browser, mobile) {
  const primary = mobile ? 'rpk' : 'ar', limit = mobile ? 1 : 2;
  const device = mobile ? 'touch' : 'desktop';
  const item = { device, primary, limit };
  report.runs.push(item);
  const page = await browser.newPage({ serviceWorkers: 'block', isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 844, height: 390 } : { width: 1280, height: 720 } });
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 30000 });
  const click = selector => page.locator(selector).click({ timeout: 15000 });
  const photo = name => page.screenshot({ path: out + '/' + device + '-' + name + '.jpg', quality: 85 });
  const world = id => wait(id => qa.frame?.primary === id && qa.frame.draws > 0 &&
    qa.frame.weapons.length === 1 && qa.frame.weapons[0] === id, id);
  try {
    await page.context().route('**/*', route => {
      const origin = new URL(route.request().url()).origin;
      if (origin === base) return route.continue();
      report.blocked.push(origin);
      return route.abort();
    });
    await page.context().routeWebSocket('**/*', socket => { report.blocked.push('socket'); return socket.close(); });
    page.on('pageerror', error => report.errors.push(error.stack));
    await page.addInitScript(configureGraphics);
    await page.addInitScript(setup, { base, primary, ids: WEAPON_IDS, files });
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await waitForMenu(page, '#loadcard');
    await page.evaluate(observeWorld, roots);
    await page.locator('#loadcard').click({ trial: true, timeout: 10000 });
    await wait(limit => qa.first && qa.state().pending.length >= limit, limit);
    await world(primary);
    item.first = await page.evaluate(() => qa.first);
    item.home = await page.evaluate(() => qa.state());
    assert.equal(item.home.profile, mobile ? 'mobile' : 'desktop');
    assert.equal(item.first.primary, primary);
    assert.equal(item.home.primary, primary);
    assert.deepEqual(item.home.ready.sort(), [...new Set(['ar', primary])].sort());
    if (!baseline) {
      assert.deepEqual(item.first.pending, []);
      assert.deepEqual(item.home.pending, mobile ? ['m200'] : ['m200', 'rpk']);
    }
    await photo('home');

    await click('#pg-main [data-act=toy-profile-action]');
    await wait(() => GHWeaponChallenges.canEquipWeapon('scar'));
    await click('#loadcard');
    await click('#gs-tabs [data-w=scar]');
    await wait(() => GH.debug.ctx.hud.menus.page === 'gunsmith' && GH.debug.ctx.hud.menus.gs.w === 'scar');
    if (!baseline) {
      // Only one slot is freed. SCAR must jump ahead of unselected rifles.
      await page.evaluate(id => qa.release(id), item.home.pending[0]);
      await wait(count => qa.events.filter(e => e.background).length > count, limit);
      assert.equal(await page.evaluate(() => qa.events.filter(e => e.background).at(-1).id), 'scar');
    }
    await click('#gs-equip');
    await wait(() => GHProgress.readLoadout().primary === 'scar');
    await click('#pg-gunsmith .backb');
    await wait(() => GH.debug.ctx.hud.menus.page === 'main');
    item.selected = await page.evaluate(() => qa.state());
    assert.equal(item.selected.primary, 'scar');
    assert.ok(item.selected.pending.includes('scar'));
    await page.evaluate(() => qa.release('scar'));
    await world('scar');
    item.equipped = await page.evaluate(() => qa.state());
    assert.equal(item.equipped.primary, 'scar');
    assert.ok(item.equipped.ready.includes('scar'));
    await photo('scar');
    await page.evaluate(() => qa.drain());
    await wait(() => qa.complete);
    item.models = await page.evaluate(async () => await GH.combatModels);
    assert.deepEqual(item.models, { operator: true, ...Object.fromEntries(MODEL_WEAPONS.map(({ id, model }) => [model.key ?? id, true])) });
    await world('scar');
    item.final = await page.evaluate(() => qa.state());
    assert.deepEqual(item.final.ready.sort(), Object.values(files).sort());
    Object.assign(item, await page.evaluate(() => ({ events: qa.events, peak: qa.peak })));
    assert.deepEqual(item.events.map(e => e.id).sort(), Object.values(files).sort());
    if (!baseline) {
      assert.deepEqual(item.events.slice(0, mobile ? 2 : 1).map(e => e.id), mobile ? ['ar', 'rpk'] : ['ar']);
      assert.ok(item.events.filter(e => e.background).every(e => e.homePainted));
      assert.equal(item.peak, limit);
    }
    item.ok = true;
  } catch (error) {
    item.ok = false;
    item.error = error.stack;
    Object.assign(item, await page.evaluate(() => ({ events: qa.events, peak: qa.peak, last: qa.state() })).catch(() => ({})));
    await photo('failure').catch(() => {});
  } finally {
    await page.context().close();
    await save();
  }
  console.log(device, item.error || { peak: item.peak, order: item.events.map(e => e.id) });
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir(out, { recursive: true });
console.log(out);
const browser = await chromium.launch({ headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
try {
  if (!touch) await run(browser, false);
  if (!desktop) await run(browser, true);
  report.ok = report.runs.every(item => item.ok) && !report.errors.length && !report.blocked.length;
  assert.ok(report.ok, 'See ' + out + '/report.json');
} finally {
  await browser.close();
  await save();
}
