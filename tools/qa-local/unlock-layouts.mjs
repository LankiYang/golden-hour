// node tools/qa-local/unlock-layouts.mjs [--size=540x320] [--out=.local/integration/unlocks]
// Drive the shipped training overlay and controls with a deterministic HUD
// clock. No renderer, account, simulation, progress bridge or game server API.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readRoomDiagnostics } from './browser.mjs';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  out: { type: 'string', default: '.local/integration/unlock-layouts-' + Date.now() },
  size: { type: 'string' }, 'no-screenshots': { type: 'boolean' },
} });
const url = new URL('training.html', values.base);
assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password,
  'Use a loopback server on 127.0.0.1');
const client = new URL('client/', url);
// The Go server serves versioned asset URLs, while an unpacked Toy build
// uses relative paths. Restrict both to this loopback document's client tree.
function clientFile(href) {
  const asset = new URL(href);
  if (asset.origin !== client.origin || asset.search || asset.hash) return '';
  const path = asset.pathname.replace(/^\/assets\/[0-9a-f]{24}\//, '/');
  return path.startsWith(client.pathname) ? path.slice(client.pathname.length) : '';
}
const sizes = ['390x300', '540x320', '667x320', '844x390', '1024x768', '1366x768'];
if (values.size) assert.ok(sizes.includes(values.size), 'Select --size from ' + sizes.join(', '));
const out = resolve(values.out);
const report = { url: url.href, layouts: [] };

async function mount(touch) {
  // Any write is an error, including one subsequently rolled back.
  const writes = [];
  for (const method of ['setItem', 'removeItem', 'clear']) {
    Storage.prototype[method] = function (key) {
      writes.push([method, key]);
      throw Error('Unexpected storage write');
    };
  }
  const entry = document.querySelector('script[src$="/training.js"]').src;
  for (const link of document.querySelectorAll('link[rel=stylesheet]'))
    if (!link.sheet) throw Error('Stylesheet did not load: ' + link.href);
  const load = id => import(new URL('./training-' + id + '.js', entry).href);
  const [{ mountTrainingOverlay }, { createTrainingHud }, { withTacticalDisplay }, { createControls }] =
    await Promise.all(['overlay', 'hud', 'tactics', 'controls'].map(load));
  const controller = new AbortController();
  mountTrainingOverlay(document.body);
  document.querySelector('main').hidden = true;
  document.querySelector('#hud').hidden = false;
  const controls = createControls(document.querySelector('body > canvas'), () => {}, controller.signal);
  const hud = withTacticalDisplay(createTrainingHud(), controller.signal);
  const player = (id, team) => ({ id, team, life: 1, alive: true, connected: true, x: id * 2, z: 0, yaw: 0,
    name: '干员 ' + id, score: 100, kills: 1, deaths: 0, hp: 100, ammo: 30, reserve: 90, grenades: 1, weapon: 'ar' });
  const me = player(1, 0), players = [player(2, 1), player(3, 0)];
  const room = { type: 'room', phase: 'live', players: [me, ...players], mapName: '训练场' };
  const state = { me, players, room, phase: 'live', scores: [2, 1], scoreLimit: 40, timeLeft: 240 };
  hud.prepare({ mapId: 'fixture', version: 1, colliders: [], bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 } });
  hud.screen('playing', state);
  hud.event(room, me, state);
  controls.enable(touch, true); // Drag mode keeps the real keyboard binding without a pointer lock.
  const dt = 1 / 60;
  function advance(frames) {
    for (let i = 0; i < frames; i++) {
      const input = controls.read(false, 1, dt, true, hud.boardOpen);
      hud.update(dt, state, 0, 0, 'irons', null, input);
    }
  }
  const camo = { w: 'ar', camo: { id: 'dune' } };
  const attachment = { w: 'vector', attachment: { id: 'vecquiet', name: 'Osprey .45 消音器' } };
  const weapon = { w: 'acr', weaponUnlock: true };
  function kill() { hud.event({ type: 'kill', killer: 2, victim: 3, weapon: 'ar' }, me, state); }
  window.unlockQA = {
    advance,
    start() { advance(1); hud.unlock(camo); advance(60); },
    hold() { advance(1); hud.unlock(attachment); hud.unlock(weapon); hud.unlock(camo); advance(300); },
    resume() { advance(1); kill(); advance(1); },
    switchOwner() {
      hud.clearUnlocks();
      hud.unlock(camo);
      hud.unlock(attachment);
      kill();
      const feed = document.querySelector('#feed');
      const existing = feed.querySelector('div:not([data-unlock])');
      if (!existing || !feed.querySelector('[data-unlock]')) throw Error('Missing interleaved reward or kill');
      hud.clearUnlocks();
      advance(1);
      if (feed.childElementCount !== 1 || feed.firstElementChild !== existing) throw Error('Account changed the kill feed');
      hud.unlock(camo);
      advance(1);
    },
    finish() {
      controller.abort();
      return { writes, local: localStorage.length, session: sessionStorage.length,
        game: !!(window.trainingGame || window.GH || window.GHProgress || window.GHToyAccess) };
    },
  };
  await document.fonts.ready;
  return { device: controls.device, width: innerWidth, height: innerHeight };
}

// checkVisibility alone misses overflow clipping. Test the painted text
// fragments and each reward box against the actual feed and combat controls.
function inspect({ touch, board }) {
  const all = selector => [...document.querySelectorAll(selector)];
  const visible = node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0;
  const inside = (r, b) => r.left >= b.left - 1 && r.top >= b.top - 1 && r.right <= b.right + 1 && r.bottom <= b.bottom + 1;
  const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const feed = document.querySelector('#feed').getBoundingClientRect();
  const errors = [], rows = [];
  if (visible(document.querySelector('#standings')) !== board ||
      document.querySelector('#score-toggle').getAttribute('aria-expanded') !== String(board))
    errors.push('Scoreboard state mismatch');
  const targets = all('#radar,#reticle,#reticle i,.score,#pause,#score-toggle,#touch [data-control]');
  if (!board) {
    if (touch && !document.querySelector('#touch [data-control="fire"]')) errors.push('Missing default touch controls');
    for (const el of targets) {
      if (!touch && el.closest('#touch')) continue;
      if (!visible(el) || !inside(el.getBoundingClientRect(), viewport))
        errors.push('Hidden or clipped target ' + (el.id || el.dataset.control || el.tagName));
    }
  }
  const range = document.createRange();
  for (const line of all('#feed [data-unlock]')) {
    const id = line.dataset.unlock, box = line.getBoundingClientRect();
    if (!visible(line)) {
      if (!board) errors.push('Hidden reward ' + id);
      continue;
    }
    if (!inside(box, viewport) || !inside(box, feed)) errors.push('Clipped reward ' + id);
    for (const el of targets) {
      if (visible(el) && overlaps(box, el.getBoundingClientRect()))
        errors.push(id + ' overlaps ' + (el.id || el.dataset.control || el.className || el.tagName));
    }
    for (const el of line.children) {
      range.selectNodeContents(el);
      const glyphs = [...range.getClientRects()].filter(r => r.width && r.height);
      if (!visible(el) || !glyphs.length || el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 ||
          glyphs.some(r => !inside(r, box) || !inside(r, feed))) errors.push('Text clipped in ' + id + ' ' + el.textContent);
    }
    rows.push({ id, text: line.textContent, box: box.toJSON() });
  }
  return { rows, errors };
}

const camo = 'ar:camo:dune', part = 'vector:attachment:vecquiet', weapon = 'acr';
const expected = { [camo]: '迷彩已解锁KR-7 · 沙丘', [part]: '配件已解锁Vector .45 · Osprey .45 消音器', [weapon]: '武器成长达标ACR 6.8' };
async function run(browser, size) {
  const [width, height] = size.split('x').map(Number);
  const touch = size !== '1366x768', compact = width <= 680 || height <= 705;
  const result = { size, touch, checks: [], errors: [] };
  report.layouts.push(result);
  const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch,
    deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => result.errors.push(error.message));
  const capture = async name => {
    if (!values['no-screenshots']) await page.screenshot({ path: resolve(out, size + '-' + name + '.png') });
  };
  try {
    await context.route('**/*', route => {
      const req = route.request(), path = req.url();
      if (req.method() === 'GET') {
        if (path === url.href && req.isNavigationRequest()) return route.continue();
        // Keep the deployed document, CSS order and viewport. Replace only the game bootstrap.
        const file = clientFile(path);
        if (file === 'training.js') return route.fulfill({ contentType: 'application/javascript', body: 'export {};' });
        if (file && ['script', 'stylesheet'].includes(req.resourceType())) return route.continue();
      }
      result.errors.push('Unexpected request ' + path);
      return route.abort();
    });
    await context.routeWebSocket('**/*', socket => {
      result.errors.push('Unexpected WebSocket');
      return socket.close();
    });
    const response = await page.goto(url.href);
    assert.equal(response.status(), 200);
    const actual = await page.evaluate(mount, touch);
    assert.deepEqual(actual, { device: touch ? 'touch' : 'keyboard', width, height });
    async function check(name, keys, board = false, screenshot = false) {
      const snapshot = await page.evaluate(inspect, { touch, board });
      result.checks.push({ name, ...snapshot });
      if (screenshot) await capture(name);
      assert.deepEqual(snapshot.errors, [], name + ' ' + snapshot.errors.join(', '));
      assert.deepEqual(snapshot.rows.map(row => row.id).sort(), [...keys].sort(), name + ' visible rewards');
      for (const row of snapshot.rows) assert.equal(row.text, expected[row.id]);
    }
    await page.evaluate(() => unlockQA.start());
    await check('before', [camo]);
    if (touch) await page.tap('#score-toggle');
    else await page.keyboard.down('Tab');
    await page.evaluate(() => unlockQA.hold());
    await check('board', [], true, true);
    if (touch) await page.tap('#score-toggle');
    else await page.keyboard.up('Tab');
    await page.evaluate(() => unlockQA.resume());
    const resumed = compact ? [camo] : [camo, part, weapon];
    await check('resumed', resumed, false, true);
    await page.evaluate(() => unlockQA.advance(160));
    await check('still-visible', resumed);
    await page.evaluate(() => unlockQA.advance(32));
    await check('attachment', compact ? [part] : [part, weapon], false, compact);
    await page.evaluate(() => unlockQA.advance(250));
    await check('weapon', compact ? [weapon] : [], false, compact);
    await page.evaluate(() => unlockQA.advance(250));
    await check('expired', []);
    await page.evaluate(() => unlockQA.switchOwner());
    await check('new-owner', [camo]);
    await page.evaluate(() => unlockQA.advance(250));
    await check('no-stale-queue', []);
    assert.deepEqual(await page.evaluate(() => unlockQA.finish()), { writes: [], local: 0, session: 0, game: false });
    assert.deepEqual(result.errors, []);
    console.log('PASS', size, actual.device);
  } catch (error) {
    result.errors.push(error.message);
    result.diagnostics = await readRoomDiagnostics(page);
    await capture('failure').catch(() => {});
    console.error('FAIL', size, error.message);
  } finally {
    await context.close();
  }
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.GH_CHROME_PATH || undefined });
try {
  for (const size of values.size ? [values.size] : sizes) await run(browser, size);
} finally {
  await browser.close();
  const file = resolve(out, 'report.json');
  await writeFile(file, JSON.stringify(report, null, 2));
  console.log(file);
}
if (report.layouts.some(layout => layout.errors.length)) process.exitCode = 1;
