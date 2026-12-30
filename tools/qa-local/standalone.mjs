// Run against the Go release server, or a Toy package served over localhost.
// Observe actual user input, Worker messages and rendered DOM. No fake match.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  map: { type: 'string', default: 'favela' },
  quality: { type: 'string', default: 'high' },
  touch: { type: 'boolean' },
  out: { type: 'string', default: '.local/integration/training' },
} });
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'],
});
const page = await browser.newPage({ viewport: { width: 820, height: 462 }, hasTouch: values.touch, isMobile: values.touch });
const out = resolve(values.out), requests = [], errors = [];
const report = { map: values.map, errors, requests };
const stats = () => page.evaluate(() => window.trainingGame?.stats());
const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 120000, polling: 120 });
const shot = name => page.screenshot({ path: resolve(out, name + '.png'), timeout: 120000 });
const log = message => console.log(new Date().toISOString(), message);
page.setDefaultTimeout(90000);
page.on('pageerror', e => errors.push(e.stack));
page.on('console', m => {
  if (m.type() === 'error' || /Multiple instances of Three/.test(m.text())) { errors.push(m.text()); log(m.text()); }
});
page.on('response', r => { if (r.status() >= 400) errors.push([r.status(), r.url()]); });
page.on('request', r => requests.push(new URL(r.url()).pathname));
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
try {
  await mkdir(out, { recursive: true });
  const url = new URL('training.html', values.base);
  url.search = new URLSearchParams({ map: values.map, quality: values.quality, difficulty: 'recruit', dpr: '.5' });
  await page.goto(url.href);
  await wait(() => {
    if (document.querySelector('#start span').textContent === '重试') throw Error(document.querySelector('output').textContent);
    return window.trainingGame?.stats().stage === 'ready';
  });
  const ready = report.ready = await stats();
  assert.equal(ready.map, values.map);
  assert.equal(ready.tick, 0);
  assert.equal(ready.quality, values.quality);
  assert.equal(await page.evaluate(() => !!window.GH), false);
  await page.waitForTimeout(400);
  assert.equal((await stats()).frames, ready.frames);
  log('menu idle');
  const activate = async id => values.touch ? page.tap(id) : page.click(id);
  await activate('#start');
  await wait(() => {
    const s = trainingGame.stats();
    return s.phase === 'live' && s.actors === 9 && s.me.alive && s.frames > 2;
  });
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
    await page.mouse.click(405, 236);
  } else {
    await page.tap('[data-key=fire]');
  }
  await wait(() => Number(document.getElementById('ammo').textContent) < 30);
  log('fire');
  const key = (action, code) => values.touch ? page.tap('[data-key=' + action + ']') : page.keyboard.press(code);
  await key('reload', 'r');
  await wait(() => trainingGame.stats().me.reloading || observed.reload);
  await wait(() => !trainingGame.stats().me.reloading && trainingGame.stats().me.ammo === 30);
  await key('grenade', 'g');
  await wait(() => document.getElementById('frags').textContent === '1');
  await wait(() => observed.exploded);
  report.combat = await stats();
  log('reload and grenade explosion');
  await shot('play');
  if (values.touch) await page.tap('#pause');
  else await page.keyboard.press('p');
  await wait(() => trainingGame.stats().stage === 'paused');
  await page.waitForTimeout(850);
  const paused = report.paused = await stats();
  await page.waitForTimeout(480);
  const idle = await stats();
  assert.equal(idle.tick, paused.tick);
  assert.equal(idle.frames, paused.frames);
  await activate('#start');
  await wait(tick => trainingGame.stats().tick > tick, paused.tick);
  log('pause and resume');
  if (values.touch) await page.tap('#pause');
  else await page.keyboard.press('p');
  await wait(() => trainingGame.stats().stage === 'paused');
  await activate('#exit');
  await wait(() => trainingGame.stats().stage === 'ready');
  const returned = report.returned = await stats();
  assert.equal(returned.actors, 0);
  assert.equal(returned.tick, 0);
  assert.ok(!requests.some(path => /\/(?:dist\/game|client\/(?:bootstrap|native-runtime|engine))\.js$/.test(path)));
  for (const name of ['three-core-180.js', 'three-module-180.js', 'startup-pack.bin']) {
    assert.equal(requests.filter(path => path.endsWith('/' + name)).length, 1, name);
  }
  assert.deepEqual(errors, []);
  log('clean exit');
} finally {
  report.last = await stats().catch(() => null);
  report.events = await page.evaluate(() => observed).catch(() => null);
  await writeFile(resolve(out, 'result.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
