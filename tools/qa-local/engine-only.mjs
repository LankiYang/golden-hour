// Two isolated clients on a dedicated loopback -engine-only guest server.
// No player simulator, test controller or platform account is required.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { configureGraphics, startRoom } from './browser.mjs';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:19082/' },
  out: { type: 'string', default: '.local/integration/engine-only-' + Date.now() },
} });
const base = new URL(values.base);
const loopback = ['127.0.0.1', '[::1]', 'localhost'];
assert.ok(base.protocol === 'http:' && loopback.includes(base.hostname) &&
  !base.username && !base.password && base.href === base.origin + '/', 'Use a loopback development server');
const out = resolve(values.out);
await mkdir(out, { recursive: true });
const get = path => fetch(new URL(path, base), { redirect: 'error', signal: AbortSignal.timeout(5000) });
async function population() {
  const response = await get('/api/health');
  assert.equal(response.status, 200);
  const { players, rooms } = await response.json();
  return [players, rooms];
}
const report = { origin: base.origin, errors: [], blocked: [], menus: [], ok: false };
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
});
const pages = [];
const both = fn => Promise.all(pages.map(fn));
const click = (p, selector) => p.locator(selector).first().click({ timeout: 15000 });
const state = p => p.evaluate(() => {
  const s = document.getElementById('online-room').matchStats();
  return { id: s.me.id, map: s.map, round: s.round, tick: s.tick, ammo: s.me.ammo,
    ack: s.me.shotAck, phase: s.phase, players: s.players.length, actors: s.actors.length,
    canvas: document.querySelectorAll('canvas[data-engine]').length };
});
const legacy = ['dist/game.js', 'client/bootstrap.js', 'client/entry.js',
  'client/native-runtime.js', 'client/legacy-play.js', 'assets/operators.bin'];

try {
  const html = await (await get('/')).text();
  assert.match(html, /data-runtime="engine"/, 'Start with -engine-only');
  assert.match(html, /data-local-dev="1"/, 'Use an isolated local guest service');
  assert.deepEqual(await population(), [0, 0], 'Start with an empty test server');
  const entry = new URL(html.match(/src="([^"]*client\/boot-engine\.js)"/)[1], base);
  for (const name of legacy) {
    for (const url of new Set([base.origin + '/' + name, new URL('../' + name, entry).href])) {
      assert.equal(new URL(url).origin, base.origin);
      const response = await get(url);
      await response.body?.cancel();
      assert.equal(response.status, 404, 'Unexpected compatibility file ' + name);
    }
  }
  for (const query of ['', '?runtime=legacy']) {
    const context = await browser.newContext({ viewport: { width: 1120, height: 640 }, serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (!/^https?:$/.test(url.protocol) || (loopback.includes(url.hostname) &&
          !legacy.some(name => decodeURIComponent(url.pathname).endsWith('/' + name)))) return route.continue();
      report.blocked.push(url.pathname);
      return route.abort();
    });
    const p = await context.newPage();
    pages.push(p);
    p.on('pageerror', err => report.errors.push(err.message));
    p.on('response', r => { if (r.status() >= 400) report.errors.push([r.status(), new URL(r.url()).pathname]); });
    await p.addInitScript(configureGraphics);
    await p.goto(base.href + query);
    await p.waitForFunction(() => window.firstMenuReady);
    const menu = await p.evaluate(() => ({
      runtime: document.documentElement.dataset.runtime,
      globals: ['GH', 'GHBoot', 'GHInput', 'GHProgress', 'GHTouch', 'GHToyAccess'].filter(key => key in globalThis),
    }));
    report.menus.push({ query, ...menu });
    assert.deepEqual(menu, { runtime: 'engine', globals: [] });
  }
  const [host, guest] = pages;
  await both(p => click(p, '#pg-main [data-act=online]'));
  await click(host, '#online-map [data-map=killhouse]');
  await click(host, '#online-create:enabled');
  const inLobby = () => document.getElementById('online-room')?.matchStats?.()?.stage === 'lobby';
  await host.waitForFunction(inLobby);
  await click(guest, '#online-list [data-joinable=true]');
  await guest.waitForFunction(inLobby);
  assert.deepEqual(await population(), [2, 1]);
  assert.equal(await guest.locator('#online-next').isVisible(), false);
  await both(p => p.waitForFunction(inLobby));
  await startRoom(host);
  await both(p => p.waitForFunction(() => {
    const s = document.getElementById('online-room')?.matchStats?.();
    return s?.phase === 'live' && s.stage === 'playing' && s.me?.alive && s.actors?.length === 9 && s.frames > 1;
  }, null, { timeout: 80000 }));
  report.before = await both(state);
  assert.notEqual(report.before[0].id, report.before[1].id);
  await both(p => p.mouse.click(500, 310));
  await both(p => p.waitForFunction(() => document.getElementById('online-room').matchStats().me.shotAck > 0));
  report.after = await both(state);
  for (const [i, player] of report.after.entries()) {
    assert.ok(player.ack > report.before[i].ack && player.ammo < report.before[i].ammo);
    assert.equal(player.canvas, 1);
    assert.equal(player.players, 9);
    assert.equal(player.map, 'killhouse');
  }
  await host.screenshot({ path: resolve(out, 'match.jpg'), quality: 86 });
  for (const p of [guest, host]) {
    await p.keyboard.press('p');
    await click(p, '#pg-pause [data-act=quit]');
    await click(p, '#pg-pause [data-act=quit][data-armed]');
    await p.locator('#pg-main.on').waitFor({ state: 'visible' });
    assert.equal(await p.locator('#training-layer').count(), 0);
  }
  // A reliable leave can land just after the local menu paint.
  for (let i = 0; i < 50; i++) {
    report.finalPopulation = await population();
    if (report.finalPopulation.every(value => value === 0)) break;
    await guest.waitForTimeout(100);
  }
  assert.deepEqual(report.finalPopulation, [0, 0]);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  report.ok = true;
  console.log('PASS engine-only', out);
} catch (error) {
  report.error = String(error);
  await both((p, i) => p.screenshot({ path: resolve(out, 'failure-' + i + '.jpg'), timeout: 3000 }).catch(() => {}));
  throw error;
} finally {
  await browser.close();
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
