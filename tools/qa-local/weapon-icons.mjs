// From the repository root with a local server or a served engine package:
//   node tools/qa-local/weapon-icons.mjs --base=http://127.0.0.1:19081/ --engine
//   node tools/qa-local/weapon-icons.mjs --base=http://127.0.0.1:19085/
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { configureGraphics } from './browser.mjs';
import { WEAPON_CAMPAIGN } from '../../client/toy-weapons.js';
import { WEAPON_BY_ID, WEAPON_IDS } from '../../client/weapon-catalog.js';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:19081/' },
  engine: { type: 'boolean' }, out: { type: 'string' },
} });
const base = new URL(values.base);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol)
  && !base.username && !base.password && !base.search && !base.hash, 'Use a loopback HTTP URL without query or credentials');
if (values.engine) base.searchParams.set('runtime', 'engine');
const out = resolve(values.out ?? '.local/integration/weapon-icons-' + Date.now());
const report = { base: base.href, cases: [] };

// An isolated in-memory profile, as in network-loadout.mjs. Equip through
// normal buttons so a stale weapon card after a change is detectable.
function installProfile({ origin, ids, video }) {
  if (location.origin !== origin) return;
  const growth = { xp: 480000, matches: 410, wins: 195, kills: 400 * ids.length, allAttachmentsUnlocked: false,
    weapons: Object.fromEntries(ids.map(id => [id, [400, 100, 240, 160, 90, 75]])) };
  const cloud = { gh_growth_v1_seed: JSON.stringify({ v: 1, p: growth }) };
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibilitoy.com/offline-qa' });
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: '图标验收', toyOpenId: 'toid_v1_k01_' + 'G'.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async value => { Object.assign(cloud, value); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [], submitScore: async () => {},
    getAuthorRelation: async () => ({ status: 'ok', data: { isFollowing: true, isAuthor: false } }),
    getVideoUserActions: async () => ({ status: 'ok', items: [{ ...video, status: 'ok',
      liked: true, coinCount: 1, favorited: true }] }),
  };
  window.WebTransport = window.RTCPeerConnection = undefined;
}

// Check the image the browser actually decoded, independently of the data
// URL spelling. Normalize the output size so metadata alone cannot pass.
async function inspect(node, { image, label, expected }) {
  const img = node.querySelector(image), title = node.querySelector(label);
  const shown = element => {
    if (!element?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = element.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  };
  // During the outgoing page's fade it can still cover newly mounted labels.
  await new Promise(requestAnimationFrame);
  const finite = node.closest('.page').getAnimations({ subtree: true }).filter(animation =>
    animation.playState === 'running' && animation.effect.getComputedTiming().endTime < 1500);
  await Promise.allSettled(finite.map(animation => animation.finished));
  const sample = { label: title?.textContent.trim(), textVisible: shown(title), visible: false };
  if (!img?.getAttribute('src')) return sample;
  try { await img.decode(); } catch { return { ...sample, broken: true }; }
  sample.visible = shown(img);
  sample.sourceMatches = !!expected && (img.currentSrc || img.src) === expected;
  sample.size = [img.naturalWidth, img.naturalHeight];
  const canvas = new OffscreenCanvas(256, 96);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let ink = 0;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] >= 24) ink++;
  sample.ink = ink;
  const bytes = await crypto.subtle.digest('SHA-256', pixels);
  sample.hash = [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
  return sample;
}

async function run(browser, name, viewport, { touch = false, lowData = false } = {}) {
  const url = new URL(base);
  if (lowData) url.searchParams.set('lowdata', '1');
  const item = { name, viewport, url: url.href, atlasRequests: 0, images: [], issues: [],
    tabs: {}, mastery: {}, cards: {}, distinct: {}, duplicates: {} };
  report.cases.push(item);
  const context = await browser.newContext({
    viewport, isMobile: touch, hasTouch: touch, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  let atlas;
  try {
    await context.route('**/*', route => {
      const target = new URL(route.request().url());
      const path = decodeURIComponent(target.pathname);
      if (target.origin !== url.origin || /\/dist\/game\.js$/i.test(path)) {
        item.issues.push('Blocked ' + target.origin + path);
        return route.abort('blockedbyclient');
      }
      if (path.endsWith('/armoury.json')) item.atlasRequests++;
      return route.continue();
    });
    await context.routeWebSocket('**/*', socket => {
      item.issues.push('Blocked socket ' + new URL(socket.url()).origin);
      return socket.close();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => item.issues.push(error.message));
    page.on('response', response => {
      const path = new URL(response.url()).pathname;
      if (path.endsWith('/armoury.json')) atlas = response;
      if (response.status() >= 400) item.issues.push(response.status() + ' ' + path);
    });
    await page.addInitScript(configureGraphics);
    await page.addInitScript(installProfile, { origin: base.origin, ids: WEAPON_IDS, video: WEAPON_CAMPAIGN.videos[0] });
    const loc = selector => page.locator(selector);
    const press = selector => touch ? loc(selector).tap() : loc(selector).click();
    const weaponList = async selector => {
      const ids = await loc(selector).evaluateAll(nodes => nodes.map(n => n.dataset.w));
      assert.deepEqual(ids.sort(), [...WEAPON_IDS].sort(), 'Missing or repeated weapon in ' + selector);
    };
    const photo = async stage => {
      const file = name + '-' + stage + '.jpg';
      await page.screenshot({ path: resolve(out, file), quality: 86, animations: 'disabled' });
      item.images.push(file);
    };
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      if (document.querySelector('#startup-error')?.hidden === false) throw Error('Game startup failed');
      if (window.firstMenuReady === false) throw Error('Incomplete home screen');
      return window.firstMenuReady && document.querySelector('#pg-main.on [data-act=toy-profile-action]');
    }, null, { timeout: 75000 });
    assert.equal(page.url(), url.href);
    assert.equal(await loc('html').getAttribute('data-runtime'), 'engine');
    assert.equal(await page.evaluate(() => 'GH' in globalThis), false);
    await press('#pg-main [data-act=toy-profile-action]');
    await page.waitForFunction(() => document.querySelector('#pcard .pc-k')?.textContent.includes('图标验收') &&
      Number(document.querySelector('#pcard .pc-lvl b')?.textContent) >= 12);
    if (touch) {
      // Measure CSS layout height, not the subpixel transform of a focused
      // button. Also verify the transformed target can actually be tapped.
      await page.waitForFunction(() => {
        const button = document.querySelector('#pcard [data-act=toy-profile-action]');
        if (button?.disabled || !button || button.offsetHeight < 36) return false;
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }, null, { timeout: 3000 });
      const status = await loc('#pcard [data-toy-save-state]').boundingBox();
      const button = await loc('#pcard [data-act=toy-profile-action]').boundingBox();
      item.sync = { status, button };
      assert.ok(status && button, 'Missing usable cloud sync controls');
      assert.ok(status.x + status.width <= button.x + 1 && status.y < button.y + button.height &&
        status.y + status.height > button.y, 'Sync status and action must share a row');
      assert.ok(button.x + button.width <= viewport.width && button.y + button.height <= viewport.height);
    }

    // Use this page's actual atlas, not a local file from a different build.
    let flat, shaded;
    if (!lowData) {
      await loc('#lc-img[src]').waitFor({ state: 'attached' });
      const pack = await atlas.json();
      assert.equal(pack.source, await loc('html').getAttribute('data-bundle'), 'Stale atlas');
      flat = new Map(pack.flat);
      for (const id of WEAPON_IDS) assert.equal(flat.get(id)?.id, id, 'Wrong atlas ID for ' + id);
      shaded = pack.shaded;
    }
    async function check(group, id, selector, image, label, expected) {
      const root = loc(selector);
      await root.scrollIntoViewIfNeeded();
      const sample = await root.evaluate(inspect, { image, label, expected });
      item[group][id] = sample;
      const error = message => item.issues.push(group + '/' + id + ' ' + message);
      // The short landscape layout hides the secondary row and mastery images.
      const hiddenSidearm = touch && group === 'cards' && id === 'pistol';
      const compact = hiddenSidearm || (touch && group === 'mastery');
      if (!sample.label?.includes(WEAPON_BY_ID[id].name)) error('wrong name: ' + sample.label);
      if (!sample.textVisible && !hiddenSidearm) error('name not visible');
      if (lowData) {
        if (sample.hash || sample.broken) error('expected text-only fallback');
        return;
      }
      if (!compact && !sample.visible) error('image not visible');
      if (compact && !sample.visible && !sample.hash && !sample.broken) return;
      if (!sample.sourceMatches) error('image does not match atlas entry');
      if (!sample.hash || sample.ink < 20) error('broken or empty image');
    }

    async function card(id) {
      await loc('#pg-main.on #loadcard').waitFor();
      assert.equal(await loc('#mastery .ms.eq').getAttribute('data-w'), id);
      await check('cards', id, '#loadcard', '#lc-img', '.lc-t b', shaded?.[id]);
    }
    await card('ar');
    await check('cards', 'pistol', '#loadcard', '.lc-sub > div:first-child img', '.lc-sub > div:first-child', shaded?.pistol);
    await press('#pg-main [aria-controls=mastery]');
    await loc('#mastery .ms[data-w=ar]').waitFor();
    await weaponList('#mastery .ms[data-w]');
    await photo('mastery');
    for (const id of WEAPON_IDS)
      await check('mastery', id, '#mastery .ms[data-w=' + id + ']', 'img', '.mn > span', flat?.get(id)?.sil);
    await press('#pg-main [aria-controls=mastery]');
    for (const id of WEAPON_IDS) {
      await press('#loadcard');
      const tab = '#gs-tabs .tab[data-w=' + id + ']';
      await press(tab);
      await loc(tab + '.on').waitFor();
      assert.equal(await loc('#pg-gunsmith .gs-name b').textContent(), WEAPON_BY_ID[id].name);
      await check('tabs', id, tab, 'img', 'span', flat?.get(id)?.line);
      if (id === 'm200') {
        await weaponList('#gs-tabs .tab[data-w]');
        await photo('gunsmith');
      }
      const equip = id !== 'ar' && WEAPON_BY_ID[id].slot === 'primary';
      if (equip) await press('#gs-equip');
      await press('#pg-gunsmith .backb');
      if (equip) await card(id);
      if (id === 'scar') await photo('equipped');
    }
    assert.equal(item.atlasRequests, lowData ? 0 : 1);
    for (const group of ['tabs', 'mastery', 'cards']) {
      assert.deepEqual(Object.keys(item[group]).sort(), [...WEAPON_IDS].sort());
      const pixels = Object.entries(item[group]).filter(([, sample]) => sample.hash);
      const byImage = Map.groupBy(pixels, ([, sample]) => sample.hash);
      const shared = [...byImage.values()].filter(list => list.length > 1).map(list => list.map(([id]) => id));
      item.distinct[group] = byImage.size;
      item.duplicates[group] = shared;
      for (const ids of shared) item.issues.push(group + ' identical pixels for ' + ids.join(', '));
    }
  } catch (error) {
    item.issues.push(error.message.slice(0, 500));
    await context.pages()[0]?.screenshot({ path: resolve(out, name + '-failure.jpg'), quality: 84 }).catch(() => {});
  } finally {
    await context.close();
    console.log(name, item.distinct, item.issues.length ? item.issues : 'passed');
  }
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir(out, { recursive: true });
console.log(out);
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
});
try {
  const desktop = { width: 1366, height: 768 }, narrow = { width: 667, height: 320 };
  await run(browser, 'desktop', desktop);
  await run(browser, 'touch', narrow, { touch: true });
  await run(browser, 'lowdata', narrow, { touch: true, lowData: true });
  await run(browser, 'desktop-lowdata', desktop, { lowData: true });
  report.ok = report.cases.every(item => !item.issues.length);
  if (!report.ok) process.exitCode = 1;
} finally {
  try { await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2) + '\n'); }
  finally { await browser.close(); }
}
