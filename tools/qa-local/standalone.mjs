// Run against the Go release server, or a Toy package served over localhost.
// Observe actual user input, Worker messages and rendered DOM. No fake match.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  map: { type: 'string', default: 'favela' },
  quality: { type: 'string', default: 'high' },
  touch: { type: 'boolean' },
  lifecycle: { type: 'boolean' },
  out: { type: 'string', default: '.local/integration/training' },
} });
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'],
});
const context = await browser.newContext({ viewport: { width: 820, height: 462 }, hasTouch: values.touch, isMobile: values.touch });
const page = await context.newPage();
const out = resolve(values.out), requests = [], errors = [];
const report = { map: values.map, touch: !!values.touch, lifecycle: !!values.lifecycle, errors, requests };
const stats = () => page.evaluate(() => window.trainingGame?.stats());
const wait = (fn, arg, timeout = 120000) => page.waitForFunction(fn, arg, { timeout, polling: 120 });
const shot = name => page.screenshot({ path: resolve(out, name + '.png'), timeout: 120000 });
const log = message => console.log(new Date().toISOString(), message);
const activate = id => values.touch ? page.tap(id) : page.click(id);
const pause = () => values.touch ? page.tap('#pause') : page.keyboard.press('p');
const readyFor = map => wait(id => {
  if (document.querySelector('#start span').textContent === '重试') throw Error(document.querySelector('output').textContent);
  const s = window.trainingGame?.stats();
  if (s?.stage !== 'ready') return false;
  if (s.map !== id) throw Error('Unexpected map ' + s.map + ', expected ' + id);
  return true;
}, map);
const waitForLive = () => wait(() => {
  const s = trainingGame.stats();
  return s.stage === 'playing' && s.phase === 'live' && s.actors === 9 && s.me.alive && s.frames > 2;
});
page.setDefaultTimeout(90000);
page.on('pageerror', e => errors.push(e.stack));
page.on('console', m => {
  if (m.type() === 'error' || /Multiple instances of Three/.test(m.text())) { errors.push(m.text()); log(m.text()); }
});
page.on('response', r => { if (r.status() >= 400) errors.push([r.status(), r.url()]); });
context.on('request', r => {
  const url = new URL(r.url());
  if (url.protocol === 'http:' || url.protocol === 'https:') requests.push(url.pathname);
});
page.on('websocket', socket => errors.push(['Unexpected socket', socket.url()]));
await page.addInitScript(() => {
  window.observed = {};
  const NativeWorker = Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', ({ data }) => {
        if (data instanceof Uint8Array) return;
        const e = typeof data === 'string' ? JSON.parse(data) : data;
        if (e.type === 'grenade' && e.explode) observed.exploded = true;
        if (e.type === 'kill') observed.kills = (observed.kills || 0) + 1;
        if (e.type === 'reload') observed.reload = true;
      });
    }
  };
});

function simulation(map) {
  const workers = page.workers().filter(w => new URL(w.url()).pathname.endsWith('/solo-worker.js'));
  assert.equal(workers.length, 1, 'Expected one preloaded simulation');
  assert.equal(new URL(workers[0].url()).searchParams.get('map'), map);
  return workers[0];
}

// The menu preloads a new simulation. The previous one must terminate, even if
// both workers use the exact same map URL and start with identical state.
async function replaceMatch(action, next) {
  const previous = simulation((await stats()).map);
  await Promise.all([once(previous, 'close', { signal: AbortSignal.timeout(30000) }), action()]);
  await readyFor(next);
  assert.notEqual(simulation(next), previous);
  const clean = await stats();
  assert.equal(clean.actors, 0);
  assert.equal(clean.tick, 0);
  return clean;
}

async function freeze() {
  await wait(() => trainingGame.stats().stage === 'paused', null, 15000);
  await page.waitForTimeout(450);
  const paused = await stats();
  await page.waitForTimeout(480);
  const idle = await stats();
  assert.equal(idle.stage, 'paused');
  assert.equal(idle.tick, paused.tick);
  assert.equal(idle.frames, paused.frames);
  return paused;
}

async function resume(previous) {
  await activate('#start');
  await wait(({ tick, frames }) => {
    const s = trainingGame.stats();
    return s.stage === 'playing' && s.tick > tick && s.frames > frames && s.calls > 0 && s.triangles > 0;
  }, previous, 30000);
}

async function moveAndLook(cdp) {
  const box = await page.locator('#move').boundingBox();
  const stick = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
  const { width, height } = page.viewportSize();
  const look = { x: width * .6, y: height * .36, id: 2 };
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const before = (await stats()).me;
  await touch('touchStart', stick);
  try {
    await touch('touchStart', stick, look);
    await touch('touchMove', { ...stick, y: stick.y - 42 }, { ...look, x: look.x + 72 });
    await wait(({ x, z, yaw, life }) => {
      const { me } = trainingGame.stats();
      return me.life === life && Math.hypot(me.x - x, me.z - z) > .18 && Math.sin(me.yaw - yaw) < -.12;
    }, before, 10000);
    report.twoFingers = (await stats()).me;
  } finally {
    await touch('touchEnd');
  }
  await wait(() => !document.querySelector('#move i').style.transform, null, 5000);
  log('simultaneous touch move and look');
}

async function interruptions(cdp) {
  const worker = simulation(values.map);
  // Chromium normally keeps Playwright pages focused even in background tabs.
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  assert.ok(await page.evaluate(() => document.hasFocus()));
  const other = await context.newPage();
  try {
    await other.bringToFront();
    await wait(() => !document.hasFocus(), null, 10000);
    report.blur = await freeze();
  } finally {
    await page.bringToFront();
    await other.close();
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  }
  await resume(report.blur);
  log('background tab pause and resume');

  const extension = await page.evaluateHandle(() => document.querySelector('canvas')
    .getContext('webgl2').getExtension('WEBGL_lose_context'));
  await extension.evaluate(ext => ext.loseContext());
  await wait(() => trainingGame.stats().lost && document.querySelector('#start').disabled &&
    document.querySelector('canvas').getContext('webgl2').isContextLost(), null, 15000);
  report.lost = await freeze();
  await extension.evaluate(ext => ext.restoreContext());
  await extension.dispose();
  await wait(n => {
    const s = trainingGame.stats();
    return !s.lost && !document.querySelector('#start').disabled && s.stage === 'paused' &&
      s.frames > n && s.triangles > 0 && !document.querySelector('canvas').getContext('webgl2').isContextLost();
  }, report.lost.frames, 30000);
  const restored = await stats();
  assert.equal(restored.tick, report.lost.tick);
  await resume(restored);
  assert.equal(simulation(values.map), worker);
  report.recovered = await stats();
  log('WebGL recovery and resume with original worker');
}

async function fireAndConfirm() {
  const { me } = await stats();
  if (values.touch) await page.tap('[data-key=fire]');
  else await page.mouse.click(405, 236);
  await wait(({ ammo, shotAck }) => {
    const s = trainingGame.stats();
    return s.me.ammo < ammo && s.me.shotAck > shotAck && Number(document.querySelector('#ammo').textContent) === s.me.ammo;
  }, me, 15000);
}

async function switchMap() {
  const maps = await page.locator('#map option:enabled').evaluateAll(options => options.map(o => o.value));
  assert.ok(maps.length > 1 && maps.includes(values.map), 'Need two training maps for --lifecycle');
  const next = maps[(maps.indexOf(values.map) + 1) % maps.length];
  report.switched = await replaceMatch(() => page.selectOption('#map', next), next);
  await activate('#start');
  await waitForLive();
  assert.equal((await stats()).me.grenades, report.live.me.grenades);
  await fireAndConfirm();
  report.secondRound = await stats();
  await shot('switched');
  await pause();
  await wait(() => trainingGame.stats().stage === 'paused');
  report.exited = await replaceMatch(() => activate('#exit'), next);
  log('new map, acknowledged shot, clean second exit');
}

try {
  await mkdir(out, { recursive: true });
  const url = new URL('training.html', values.base);
  await context.route(u => /^https?:$/.test(u.protocol) && (u.origin !== url.origin || u.pathname.startsWith('/api/')), route => {
    errors.push(['Unexpected network request', route.request().url()]);
    return route.abort();
  });
  url.search = new URLSearchParams({ map: values.map, quality: values.quality, difficulty: 'recruit', dpr: '.5' });
  await page.goto(url.href);
  await readyFor(values.map);
  const ready = report.ready = await stats();
  assert.equal(ready.map, values.map);
  assert.equal(ready.tick, 0);
  assert.equal(ready.quality, values.quality);
  assert.equal(await page.evaluate(() => !!window.GH), false);
  await page.waitForTimeout(400);
  assert.equal((await stats()).frames, ready.frames);
  log('menu idle');
  const cdp = values.lifecycle && await context.newCDPSession(page);
  const initialRequests = requests.length;
  if (values.lifecycle) {
    await context.setOffline(true);
    await wait(() => !navigator.onLine, null, 5000);
  }
  await activate('#start');
  await waitForLive();
  const live = report.live = await stats();
  assert.equal(live.difficulty, 'recruit');
  assert.equal(live.me.grenades, 2);
  log('live with nine other actors');
  if (!values.touch) {
    await page.keyboard.down('w');
    await wait(({ x, z }) => {
      const { me } = trainingGame.stats();
      return Math.hypot(me.x - x, me.z - z) > .1;
    }, live.me);
    await page.keyboard.up('w');
    await page.mouse.down({ button: 'right' });
    await wait(() => trainingGame.stats().ads && document.querySelector('#reticle').classList.contains('ads'));
    await shot('ads');
    await page.mouse.up({ button: 'right' });
  } else if (values.lifecycle) await moveAndLook(cdp);
  await fireAndConfirm();
  log('fire');
  const key = (action, code) => values.touch ? page.tap('[data-key=' + action + ']') : page.keyboard.press(code);
  await key('reload', 'r');
  await wait(() => trainingGame.stats().me.reloading || observed.reload);
  await wait(ammo => !trainingGame.stats().me.reloading && trainingGame.stats().me.ammo === ammo &&
    Number(document.querySelector('#ammo').textContent) === ammo, live.me.ammo);
  await key('grenade', 'g');
  await wait(() => document.getElementById('frags').textContent === '1');
  await wait(() => observed.exploded);
  report.combat = await stats();
  log('reload and grenade explosion');
  await shot('play');
  await pause();
  report.paused = await freeze();
  await resume(report.paused);
  log('pause and resume');
  if (values.lifecycle) {
    await interruptions(cdp);
    report.offlineRequests = requests.slice(initialRequests);
    assert.deepEqual(report.offlineRequests, []);
    await context.setOffline(false);
    await wait(() => navigator.onLine, null, 5000);
  }
  await pause();
  await wait(() => trainingGame.stats().stage === 'paused');
  report.returned = await replaceMatch(() => activate('#exit'), values.map);
  if (values.lifecycle) await switchMap();
  const forbidden = /\/(?:dist\/game|client\/(?:bootstrap|native-runtime|engine|pvp|net|webrtc|socket-transport|lobby|api-config))\.js$/;
  assert.deepEqual(requests.filter(path => forbidden.test(path)), [], 'Standalone loaded legacy or online modules');
  for (const name of ['three-core-180.js', 'three-module-180.js', 'startup-pack.bin']) {
    assert.equal(requests.filter(path => path.endsWith('/' + name)).length, 1, name);
  }
  assert.deepEqual(errors, []);
  report.ok = true;
  log('clean exit');
} catch (error) {
  report.failure = String(error);
  throw error;
} finally {
  report.last = await stats().catch(() => null);
  report.events = await page.evaluate(() => observed).catch(() => null);
  await writeFile(resolve(out, 'result.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
