// Exercise the real offline worker and menu in one browser across map changes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { trainingByMap } from '../../client/maps/training-catalog.js';
import { waitForMenu, configureGraphics, readRoomDiagnostics } from './browser.mjs';

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const base = 'http://127.0.0.1:18095';
const selection = process.argv.find(arg => arg.startsWith('--map='))?.slice(6);
const requested = selection || process.env.SINGLE_MAP || process.env.TDM_MAPS;
const registry = await (await fetch(base + '/assets/maps/catalog.json')).json();
const profiles = trainingByMap(registry.training, new Map(registry.maps.map(m => [m.id,m])));
const maps = requested ? requested.split(',').map(id => id.trim()) :
  registry.maps.filter(m => profiles.get(m.id)?.modes.some(mode => mode.id === 'tdm')).map(m => m.id);
assert.ok(maps.length, 'missing solo team deathmatch maps');
const report = { maps: [], errors: [], rendererScripts: [] };
const browser = await chromium.launch({
  headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'],
});
const page = await browser.newPage({ viewport: { width: 880, height: 520 }, deviceScaleFactor: .75 });
page.on('request', request => {
  const { pathname } = new URL(request.url());
  if (/\/(?:dist\/game|client\/vendor\/three-(?:module|core)-180)\.js$/.test(pathname))
    report.rendererScripts.push(pathname);
});
page.on('pageerror', error => report.errors.push(error.stack || String(error)));

// Observe decoded worker messages without changing inputs, tick timing or AI.
function observeTraining() {
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function (event) {
    const q = window.qa, data = event.detail;
    if (q && this.worker instanceof Worker) {
      if (event.type === 'disconnected') q.error = data;
      if (event.type === 'event' && data?.type === 'room') {
        q.net = this;
        q.room = data;
        q.events.push(data);
      }
      if (event.type === 'event' && data?.type === 'kill') q.kill ??= data;
      if (event.type === 'event' && data?.type === 'grenade-stock') {
        queueMicrotask(() => { q.receipt = { ...data, displayed: GH.debug.ctx.arsenal.grenades }; });
      }
      if (event.type === 'snapshot' && data.phase === 'live') {
        q.start ??= data.players;
        q.scores = data.scores;
        q.tick = data.tick;
        for (const p of data.players) {
          if (!p.bot || !p.alive || p.deaths) continue;
          const from = q.start.find(s => s.id === p.id);
          if (from && Math.hypot(p.x - from.x, p.z - from.z) > 2) q.moved[p.team].add(p.id);
        }
      }
    }
    return dispatch.call(this, event);
  };
}

async function play(map) {
  console.log('opening solo TDM', map);
  await page.locator('#training-map [data-map="' + map + '"]').click();
  assert.equal(await page.locator('#training-mode-tabs [aria-checked=true]').textContent(), '团队死斗');
  await page.evaluate(() => { window.qa = { events: [], moved: [new Set(), new Set()] }; });
  await page.locator('#training-start').click();
  await page.waitForFunction(() => {
    const loading = document.querySelector('#match-loading');
    const error = qa.error || (loading.hidden && document.querySelector('#training-status').textContent);
    if (error) throw Error(error);
    return loading.hidden && GH.G.state === 'playing' && GH.debug.match.state === 'live' &&
      qa.room?.phase === 'live' && qa.kill && qa.moved.every(team => team.size) &&
      qa.scores.some(score => score > 0);
  }, null, { polling: 250, timeout: 120000 });
  const result = await page.evaluate(() => {
    const { mapId, modeId, players, mapVersion } = qa.room;
    return { mapId, modeId, mapVersion, players, tick: qa.tick, scores: qa.scores, firstKill: qa.kill,
      grenades: GH.debug.ctx.arsenal.grenades, grenadeHud: getComputedStyle(document.querySelector('#wfrag')).display,
      moved: qa.moved.map(team => team.size), triangles: GH.debug.gfx.renderer.info.render.triangles };
  });
  const { mapId, modeId, mapVersion, players, firstKill, triangles } = result;
  assert.equal(mapId, map);
  assert.equal(modeId, 'tdm');
  assert.equal(result.grenades, 2);
  assert.notEqual(result.grenadeHud, 'none');
  const workers = page.workers().map(worker => new URL(worker.url())).filter(url => url.pathname.endsWith('/solo-worker.js'));
  assert.equal(workers.length, 1);
  assert.equal(workers[0].searchParams.get('map'), map);
  assert.equal(workers[0].searchParams.get('version'), mapVersion);
  assert.equal(players.length, 10);
  assert.equal(players.filter(p => p.bot).length, 9);
  for (const team of [0, 1]) assert.equal(players.filter(p => p.team === team).length, 5);
  const killer = players.find(p => p.id === firstKill.killer);
  const victim = players.find(p => p.id === firstKill.victim);
  assert.ok(killer?.bot && victim && killer.team !== victim.team && result.scores[killer.team] > 0);
  assert.ok(triangles > 100);
  console.log('live solo TDM', map, result.tick, 'triangles', triangles);
  // Exercise the actual key binding and release animation. Death during
  // wind-up cancels a throw, so retry on a fresh life in that case.
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.waitForFunction(() => qa.receipt || (GH.debug.player.alive && GH.debug.input.enabled &&
      GH.debug.ctx.arsenal.state === 'ready'), null, {polling:200, timeout:120000});
    if (!await page.evaluate(() => !!qa.receipt)) {
      console.log('throwing', map, attempt + 1);
      await page.keyboard.press('g', {delay:120});
    }
    await page.waitForFunction(() => qa.receipt || !GH.debug.player.alive, null, {polling:200, timeout:60000});
    result.receipt = await page.evaluate(() => qa.receipt);
    if (result.receipt) break;
  }
  assert.equal(result.receipt?.equipment, 'frag');
  assert.equal(result.receipt.remaining, 1);
  assert.equal(result.receipt.displayed, 1);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => GH.G.state === 'paused' && GH.debug.ctx.hud.menus.page === 'pause', null, {timeout:60000});
  // Confirm twice within the menu's three-second window, even on software GL.
  await page.evaluate(() => {
    const menus = GH.debug.ctx.hud.menus;
    menus._act('quit');
    menus._act('quit');
  });
  await page.waitForFunction(() => GH.debug.ctx.hud.menus.page === 'training' &&
    !document.body.classList.contains('online-session') && qa.net.worker === null);
  assert.equal(await page.evaluate(() => document.body.hasAttribute('data-disabled-actions')), false);
  report.maps.push(result);
  console.log('verified solo TDM', map, result.moved, firstKill.weapon);
}

try {
  // No Toy referrer, SDK, credentials, or remote endpoints.
  await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== base, route => route.abort());
  await page.addInitScript(configureGraphics);
  await page.addInitScript(observeTraining);
  // This suite inspects the original Engine's arsenal and timing. The
  // independent training route has its own end-to-end suite.
  await page.goto(base + '/?training=native');
  await waitForMenu(page, '#training-map', 150000);
  await page.locator('#pg-main [data-act=training]').click();
  for (const map of maps) await play(map);
  assert.ok(report.rendererScripts.some(path => path.endsWith('/dist/game.js')));
  assert.ok(report.rendererScripts.every(path => path.endsWith('/dist/game.js')), 'duplicate Three in a playable session');
  assert.deepEqual(report.errors, []);
  report.ok = true;
} catch (error) {
  report.failure = String(error);
  report.diagnostics = await readRoomDiagnostics(page);
  report.training = await page.evaluate(() => ({
    status: document.querySelector('#training-status')?.textContent, tick: window.qa?.tick,
    moved: window.qa?.moved.map(team => team.size), kill: window.qa?.kill, receipt: window.qa?.receipt,
    clipTime: window.GH?.debug?.ctx.arsenal.clipT, duration: window.GH?.debug?.ctx.arsenal.clipDur,
    deaths: window.GH?.debug?.player.deaths, alive: window.GH?.debug?.player.alive,
    weaponState: window.GH?.debug?.ctx.arsenal.state, inputEnabled: window.GH?.debug?.input.enabled,
  })).catch(() => null);
  throw error;
} finally {
  await browser.close();
  await fs.mkdir('.local/integration', { recursive: true });
  await fs.writeFile('.local/integration/training.json', JSON.stringify(report, null, 2));
}
