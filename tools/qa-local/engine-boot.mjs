// Compare interactive menus on a local dual-entry server with fresh profiles.
// These are browser timings, not a benchmark for mobile GPU or CDN performance.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:19081/' },
  repeat: { type: 'string', default: '5' },
  out: { type: 'string', default: '.local/integration/engine-boot' },
  touch: { type: 'boolean' },
  latency: { type: 'string', default: '0' },
} });
const url = new URL(values.base);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && /^https?:$/.test(url.protocol)
  && !url.username && !url.password, 'Use a loopback dual-entry server');
const repeat = Number(values.repeat), latency = Number(values.latency);
assert.ok(Number.isInteger(repeat) && repeat > 0 && repeat <= 50);
assert.ok(Number.isInteger(latency) && latency >= 0 && latency <= 500);
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
});
const touch = !!values.touch;
const viewport = touch ? { width: 844, height: 390 } : { width: 1366, height: 768 };
const report = { url: url.origin, version: browser.version(), viewport, latency, runs: [], median: {} };
const out = resolve(values.out);
await mkdir(out, { recursive: true });
async function run(runtime) {
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
  const errors = [];
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    if (latency) await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency, downloadThroughput: -1, uploadThroughput: -1,
    });
    page.on('pageerror', err => errors.push(String(err)));
    page.on('response', res => {
      if (res.status() >= 400) errors.push(res.status() + ' ' + new URL(res.url()).pathname);
    });
    page.on('request', req => {
      const target = new URL(req.url());
      if (/^https?:$/.test(target.protocol) && target.origin !== url.origin) errors.push('external request ' + target.origin);
    });
    await page.addInitScript(() => {
      performance.setResourceTimingBufferSize(2000);
      requestAnimationFrame(function record() {
        if (document.getElementById('startup')?.hidden && !document.getElementById('ui')?.hidden &&
            document.querySelector('#pg-main.on [data-act=training]')?.getClientRects().length) {
          performance.mark('qa-interactive-menu');
        } else requestAnimationFrame(record);
      });
    });
    url.search = new URLSearchParams({ runtime });
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForFunction(() => {
      if (document.querySelector('#startup-error')?.hidden === false) throw Error('Game startup failed');
      return performance.getEntriesByName('qa-interactive-menu').length;
    }, null, { timeout: 90000 });
    await page.waitForTimeout(1500);
    const data = await page.evaluate(() => {
      const ready = performance.getEntriesByName('qa-interactive-menu')[0].startTime;
      const resources = performance.getEntriesByType('resource')
        .filter(e => e.name.startsWith(location.origin + '/'))
        .map(e => ({ path: new URL(e.name).pathname.replace(/^\/assets\/[0-9a-f]{24}\//, '/'),
          start: Math.round(e.startTime), end: Math.round(e.responseEnd), bytes: e.encodedBodySize,
          early: e.responseEnd <= ready }));
      const early = resources.filter(r => r.early);
      return { runtime: document.documentElement.dataset.runtime,
        readyMs: Math.round(ready), resources,
        requests: early.length, bytes: early.reduce((sum, r) => sum + r.bytes, 0),
        scriptBytes: early.filter(r => r.path.endsWith('.js')).reduce((sum, r) => sum + r.bytes, 0),
        settledRequests: resources.length, settledBytes: resources.reduce((sum, r) => sum + r.bytes, 0),
      };
    });
    assert.deepEqual(errors, []);
    assert.equal(data.runtime, runtime);
    assert.equal(data.resources.some(e => e.path.endsWith('/dist/game.js')), runtime === 'legacy');
    report.runs.push(data);
    console.log(runtime, data.readyMs, 'ms', data.requests, 'requests', data.bytes, 'bytes');
  } finally {
    await context.close();
  }
}
try {
  const runtimes = ['engine', 'legacy'];
  for (let i = 0; i < repeat; i++) for (const runtime of (i % 2 ? [...runtimes].reverse() : runtimes))
    await run(runtime);
  for (const runtime of runtimes) {
    const runs = report.runs.filter(row => row.runtime === runtime);
    const record = report.median[runtime] = {};
    for (const key of ['readyMs', 'requests', 'bytes', 'scriptBytes', 'settledRequests', 'settledBytes']) {
      const list = runs.map(r => r[key]).sort((a, b) => a - b);
      record[key] = (list[Math.floor(list.length / 2)] + list[Math.floor((list.length - 1) / 2)]) / 2;
    }
  }
  console.log(JSON.stringify(report.median));
} finally {
  await browser.close();
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
}
