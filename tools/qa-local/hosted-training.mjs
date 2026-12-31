// End-to-end coverage for training inside the original lobby. Use only
// loopback, a disposable browser profile and the game's real Go worker.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { configureGraphics, waitForMenu } from './browser.mjs';
import { recordHeapObjects } from './heap-objects.mjs';
import { trainingByMap } from '../../client/maps/training-catalog.js';
import { trainingAdapter } from '../../client/training-modes.js';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  out: { type: 'string', default: '.local/integration/hosted' },
  map: { type: 'string' }, mode: { type: 'string' }, touch: { type: 'boolean' }, rotate: { type: 'boolean' },
  headed: { type: 'boolean' }, offline: { type: 'boolean' }, repeat: { type: 'string', default: '1' },
  'heap-objects': { type: 'boolean' },
} });
const target = new URL(values.base);
assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(target.hostname) &&
  ['http:', 'https:'].includes(target.protocol), 'Test only against a loopback game server');
const count = Number(values.repeat);
assert.ok(Number.isSafeInteger(count) && count > 0);
assert.ok(!values.touch || !values.headed, 'Use headed mode only for desktop pointer lock');
assert.ok(!values.rotate || values.touch, '--rotate requires --touch');
const catalog = await (await fetch(new URL('assets/maps/catalog.json', target), { redirect: 'error' })).json();
const profiles = trainingByMap(catalog.training, new Map(catalog.maps.map(m => [m.id, m])), catalog.teamVariants);
const selected = values.map?.split(',');
const matches = [];
for (const { id } of catalog.maps) {
  if (selected && !selected.includes(id)) continue;
  const profile = profiles.get(id);
  if (!profile) continue;
  for (const mode of profile.modes) {
    if (trainingAdapter(mode.id, profile) && (!values.mode || values.mode === mode.id)) matches.push({ id, mode, cooperative: !!profile.cooperative });
  }
}
assert.ok(matches.length && (!selected || selected.every(id => matches.some(m => m.id === id))), 'Invalid playlist');
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const out = resolve(values.out);
await mkdir(out, { recursive: true });
const browser = await chromium.launchPersistentContext('', {
  executablePath: process.env.GH_CHROME_PATH || undefined,
  headless: !values.headed, serviceWorkers: 'block',
  viewport: values.headed ? null : values.touch ? { width: 844, height: 390 } : { width: 1366, height: 768 },
  hasTouch: !!values.touch, isMobile: !!values.touch,
  args: ['--window-size=1480,900', '--disable-background-timer-throttling'],
});
const page = browser.pages()[0] || await browser.newPage();
const report = { touch: !!values.touch, headed: !!values.headed, matches: [], errors: [], blocked: [] };
const wait = fn => page.waitForFunction(fn, null, { timeout: 60000 });
const click = selector => page.locator(selector).first()[values.touch ? 'tap' : 'click']({ timeout: 15000 });
const layer = '#training-layer ';
const pause = () => values.touch ? click(layer + '#pause') : page.keyboard.press('p');
const snap = name => page.screenshot({ path: resolve(out, name + '.jpg'), quality: 87 });
const stats = () => page.evaluate(() => document.querySelector('#training-layer')?.stats?.());
const memory = () => page.evaluate(() => {
  const renderer = GH.debug.gfx.renderer;
  return { ...renderer.info.memory, programs: renderer.info.programs.length, ratio: renderer.getPixelRatio() };
});
const workerCount = () => page.workers().filter(w => new URL(w.url()).pathname.endsWith('/solo-worker.js')).length;
page.on('pageerror', err => report.errors.push(String(err)));
page.on('websocket', socket => report.errors.push('Unexpected WebSocket ' + new URL(socket.url()).pathname));
page.on('console', msg => {
  if (/^WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text())) report.errors.push(msg.text().slice(0, 400));
});
await browser.route('**/*', route => {
  const url = new URL(route.request().url());
  if (!['http:', 'https:'].includes(url.protocol) || url.origin === target.origin) return route.continue();
  report.blocked.push(url.hostname);
  return route.abort();
});
await page.addInitScript(configureGraphics);

// Rotate while the worker is live. The landscape prompt covers the ordinary
// pause controls, so the second rotation must provide its own way out.
async function checkRotation(tag, landscape) {
  const portrait = { width: landscape.height, height: landscape.width };
  const quit = '#touch-rotate [data-rotate-action=quit]';
  const rotate = async () => {
    await page.setViewportSize(portrait);
    await page.locator(quit).waitFor({ state: 'visible', timeout: 5000 });
    assert.equal((await stats()).stage, 'paused');
  };
  const clock = async () => {
    const { stage, tick, remaining } = await stats();
    return { stage, tick, remaining };
  };
  await rotate();
  // Allow an already-posted snapshot to arrive before checking the clock.
  await page.waitForTimeout(250);
  const frozen = await clock();
  assert.equal(frozen.stage, 'paused');
  assert.ok(Number.isFinite(frozen.tick) && Number.isFinite(frozen.remaining));
  await page.waitForTimeout(1200);
  assert.deepEqual(await clock(), frozen, 'simulation advanced behind the orientation prompt');
  await snap(tag + '-portrait');
  await page.setViewportSize(landscape);
  await page.locator('#touch-rotate').waitFor({ state: 'hidden', timeout: 5000 });
  await page.waitForTimeout(1000);
  assert.deepEqual(await clock(), frozen, 'returning to landscape resumed without a gesture');
  await click('#pg-pause [data-act=resume]');
  await page.waitForFunction(tick => {
    const state = document.querySelector('#training-layer')?.stats?.();
    return state?.stage === 'playing' && state.tick > tick;
  }, frozen.tick, { timeout: 10000 });
  const resumed = await clock();
  assert.equal(workerCount(), 1);
  await rotate();
  report.rotation = { tag, frozen, resumed };
  await click(quit);
}

async function play({ id, mode, cooperative }, round) {
  const tag = [id, mode.id, round].join('-');
  const hardpoint = mode.id === 'hardpoint', grenades = mode.id === 'tdm';
  await click('#pg-main [data-act=training]');
  await click('#training-map [data-map="' + id + '"]');
  await click('#training-mode-tabs [role=radio]:has-text("' + mode.name + '")');
  if (values.headed) await page.bringToFront();
  const started = Date.now();
  await click('#training-start');
  await page.waitForFunction(coop => {
    const error = document.getElementById('training-status')?.textContent;
    if (error && !document.querySelector('#training-layer')) throw Error(error);
    const state = document.querySelector('#training-layer')?.stats?.();
    return document.querySelector('#match-loading').hidden && state?.stage === 'playing' &&
      state.actors === (coop ? 0 : 9) && state.frames > 1;
  }, cooperative, { timeout: 60000 });
  const visible = Date.now();
  const first = await stats();
  assert.equal(first.map, id);
  assert.equal(first.mode, mode.id);
  assert.equal(first.phase, 'countdown');
  assert.equal(first.weaponModel, first.me.weapon);
  assert.equal(first.device, values.touch ? 'touch' : 'keyboard');
  assert.ok(first.remaining >= 2.5, 'countdown started while the loading screen was still visible');
  assert.equal(first.me.grenades, grenades ? 2 : 0);
  assert.equal(await page.locator(layer + '.ammo small').isVisible(), grenades);
  assert.equal(await page.locator(layer + '[data-key=grenade]').isVisible(), !!values.touch && grenades);
  assert.equal(await page.locator(layer + '#gh-hardpoint').isVisible(), hardpoint);
  assert.equal(await page.locator('#training-layer').count(), 1);
  assert.equal(workerCount(), 1);
  assert.ok(await page.evaluate(() => !GH.debug.ctx.hud.menus.page &&
    GH.debug.gfx.renderer === window.initialRenderer && GH.debug.gfx.renderer.domElement === window.initialCanvas));
  assert.equal(await page.locator('iframe').count(), 0);
  if (values.headed) await wait(() => document.pointerLockElement?.id === 'training-input');
  if (values.offline) await browser.setOffline(true);
  await wait(() => document.querySelector('#training-layer')?.stats?.().phase === 'live');
  const live = Date.now();
  if (values.touch) await click(layer + '[data-key=fire]');
  else {
    await page.mouse.down();
    await page.waitForTimeout(180);
    await page.mouse.up();
  }
  await wait(() => document.querySelector('#training-layer')?.stats?.().me.shotAck > 0);
  const fired = await stats();
  assert.ok(fired.me.ammo < first.me.ammo);
  if (cooperative) {
    await wait(() => document.querySelector('#training-layer')?.stats?.().coop?.self?.interaction === '无人机扫描');
    if (values.touch) await click(layer + '#gh-cordon-interact');
    else {
      await page.keyboard.press('l');
      await wait(() => document.querySelector('#training-layer')?.stats?.().torch);
      await page.keyboard.press('h');
    }
    await wait(() => {
      const s = document.querySelector('#training-layer')?.stats?.();
      return s?.infected?.active > 0 && (s.coop?.self?.scan > 0 || s.coop?.flight?.job === 'scan');
    });
    assert.ok(await page.locator(layer + '#gh-cordon').isVisible());
  }
  await snap(tag + '-live');
  if (values.touch) await click(layer + '#score-toggle');
  else await page.keyboard.down('Tab');
  await page.locator(layer + '#standings').waitFor({ state: 'visible', timeout: 4000 });
  assert.equal(await page.locator(layer + '#standings tbody tr').count(), cooperative ? 1 : 10);
  assert.equal(await page.locator(layer + '#standings table').count(), cooperative ? 1 : 2);
  if (values.touch) await click(layer + '#score-toggle');
  else await page.keyboard.up('Tab');
  await pause();
  await wait(() => GH.debug.ctx.hud.menus.page === 'pause' &&
    document.querySelector('#training-layer')?.dataset.stage === 'paused');
  assert.ok((await page.locator('#pg-pause .kicker').first().textContent()).includes(mode.name));
  await page.waitForTimeout(230);
  const paused = await stats();
  await page.waitForTimeout(220);
  assert.equal((await stats()).tick, paused.tick);
  await click('#pg-pause [data-act=resume]');
  await wait(() => document.querySelector('#training-layer')?.dataset.stage === 'playing');
  if (values.headed) await wait(() => document.pointerLockElement?.id === 'training-input');
  await page.waitForFunction(tick => document.querySelector('#training-layer')?.stats().tick > tick, paused.tick);
  const landscape = values.rotate && !report.matches.length && page.viewportSize();
  if (landscape) {
    await checkRotation(tag, landscape);
    if (values.offline) await browser.setOffline(false);
  } else {
    await pause();
    if (values.offline) await browser.setOffline(false);
    await click('#pg-pause [data-act=quit]');
    await click('#pg-pause [data-act=quit]');
  }
  await wait(() => GH.debug.ctx.hud.menus.page === 'main' && !document.querySelector('#training-layer') &&
    !document.pointerLockElement && document.querySelector('#match-loading').hidden);
  await page.waitForTimeout(450);
  assert.equal(workerCount(), 0);
  if (landscape) {
    await page.setViewportSize(landscape);
    await page.locator('#touch-rotate').waitFor({ state: 'hidden', timeout: 5000 });
    assert.ok(await page.locator('#pg-main [data-act=training]').isVisible());
  }
  assert.ok(await page.evaluate(() => !document.body.classList.contains('coop-session')));
  const after = await memory();
  assert.equal(after.ratio, report.before.ratio);
  const item = { tag, visibleMs: visible - started, countdownMs: live - visible, actors: first.actors,
    remaining: first.remaining, weapon: first.weaponModel, ammo: [first.me.ammo, fired.me.ammo],
    shotAck: fired.me.shotAck, infected: paused.infected?.active, offline: !!values.offline, firstCalls: first.calls, firstTriangles: first.triangles, after };
  report.matches.push(item);
  console.log(JSON.stringify(item));
}

try {
  await page.goto(target.href);
  await waitForMenu(page, '#training-start');
  await page.evaluate(() => {
    window.initialRenderer = GH.debug.gfx.renderer;
    window.initialCanvas = window.initialRenderer.domElement;
  });
  report.before = await memory();
  const cdp = values['heap-objects'] && await browser.newCDPSession(page);
  for (let i = 1; i <= count; ++i) {
    for (const match of matches) await play(match, i);
    if (cdp) await recordHeapObjects(cdp, report, i, count);
  }
  assert.deepEqual(report.errors, []);
} catch (error) {
  report.errors.push(String(error));
  await snap('error').catch(() => {});
  throw error;
} finally {
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
