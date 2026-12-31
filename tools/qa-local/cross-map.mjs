// Run two training circuits in the original lobby with a fresh guest profile.
// node tools/qa-local/cross-map.mjs --base=http://127.0.0.1:18193/ --out=cross27-desktop.json
// Add --touch and choose a separate output filename for the emulated phone.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { configureGraphics, waitForMenu } from './browser.mjs';
import { trainingAdapter } from '../../client/training-modes.js';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  out: { type: 'string' }, touch: { type: 'boolean' }, 'native-worker': { type: 'boolean' },
  'sample-ms': { type: 'string', default: '150' }, 'live-ms': { type: 'string', default: '4500' },
  help: { type: 'boolean' },
} });
const directory = '.local/integration/memory';
if (values.help) {
  console.log(`node tools/qa-local/cross-map.mjs [--base=http://127.0.0.1:18095/] [--touch]
  [--out=filename.json] [--sample-ms=150] [--live-ms=4500] [--native-worker]
Run from the project root with a local build containing hotel, cordon-field and killhouse.
Reports go to ${directory}/. Use --native-worker to disable Worker step and WASM probes.
Use npm playwright or set GH_PLAYWRIGHT_MODULE. GH_CHROME_PATH overrides the browser binary.`);
  process.exit(0);
}
const url = new URL(values.base);
assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password &&
  !url.search && !url.hash && url.pathname.endsWith('/'), 'Use an HTTP directory on 127.0.0.1');
url.searchParams.set('training', 'standalone');
const touch = !!values.touch, nativeWorker = !!values['native-worker'];
const sampleMs = Number(values['sample-ms']), liveMs = Number(values['live-ms']);
assert.ok(Number.isInteger(sampleMs) && sampleMs >= 75 && sampleMs <= 1000, '--sample-ms must be 75–1000');
assert.ok(Number.isInteger(liveMs) && liveMs >= 1000 && liveMs <= 60000, '--live-ms must be 1000–60000');
const filename = values.out ?? (touch ? 'cross-map-touch.json' : 'cross-map-desktop.json');
assert.ok(/^[\w-]+\.json$/.test(filename), '--out must be a JSON filename in ' + directory);
const output = resolve(directory, filename);
const playlist = [['hotel', 'tdm'], ['cordon-field', 'cordon'], ['killhouse', 'tdm']];
const report = {
  url: url.pathname === '/' ? url.href : url.origin + '/…/' + url.search,
  started: new Date(), touch, nativeWorker, sampleMs, liveMs, playlist, cycles: 2,
  units: 'Memory in bytes, intervals and durations in milliseconds, frame percentiles by nearest rank.',
  limits: [
    'ok covers execution and lifecycle checks. Two passes do not establish a leak threshold or a frame-time budget.',
    'Headless Chromium low preset. Touch emulation is not a physical phone. Browser routing disables HTTP caching.',
    'Sample maxima are lower bounds. Heap, V8 backing storage, WASM capacity and bitmap estimates overlap. Do not sum them.',
    'Runtime.getHeapUsage is isolate-specific. Missing worker CDP fields are null. No GPU byte or process RSS measurement.',
    'rAF is the page callback interval, including loading and stalls. It is not GPU time. Three counts are snapshots.',
    'ImageBitmap estimates use width × height × 4. Only page createImageBitmap calls and explicit closes are intercepted.',
    'A second successful close on the same tracked bitmap fails the run. The first 32 repeats include phase details.',
    'Bitmap weak references are checked after forced GC at settled checkpoints. Collection without close and explicit release are distinct.',
    'Settled checkpoints force GC. This can hide natural retention between matches. Exit samples precede that GC.',
    nativeWorker ? 'Original Worker script. No WASM or simulation-step probe.' :
      'An in-memory copy of the local solo-worker module times each real step and reads WASM capacity. Probe overhead is included.',
    'First live shot and active infected are checked. Kills, wave size and visible enemies are not scripted or guaranteed.',
  ],
  phases: [], matches: [], workers: [], blocked: [], errors: [], warnings: [], duplicateCloses: [], samples: [], ok: false,
};
const warn = message => { if (!report.warnings.includes(message)) report.warnings.push(message); };
const save = () => writeFile(output, JSON.stringify(report, null, 2) + '\n');
const viewport = touch ? { width: 844, height: 390 } : { width: 1366, height: 768 };
const playwright = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const chromium = playwright.chromium ?? playwright.default?.chromium;
assert.ok(chromium?.launch, 'Expected a Playwright module with Chromium support');
await mkdir(directory, { recursive: true });
let browser, page, cdp, phase = 'boot', workerHeap, baseline;
const at = () => Math.round(performance.now() - origin);
const origin = performance.now();
const solo = worker => new URL(worker.url()).pathname.endsWith('/solo-worker.js');
const workers = () => page.workers().filter(solo);
const click = selector => page.locator(selector).first()[touch ? 'tap' : 'click']({ timeout: 15000 });
async function wait(predicate, arg, timeout = 60000) {
  const handle = await page.waitForFunction(predicate, arg, { polling: 60, timeout });
  await handle.dispose();
}
const stats = () => page.evaluate(() => document.querySelector('#training-layer')?.stats?.());

// Never hold a bitmap or detached layer alive for the sake of measuring it.
function installPageProbe() {
  window.WebTransport = undefined;
  window.RTCPeerConnection = undefined;
  const open = new Map(), known = new WeakMap(), refs = new Map(), layers = new WeakSet();
  const repeated = [];
  let index = 0, created = 0, closed = 0, duplicates = 0, collected = 0, losses = 0;
  let bytes = 0, highBytes = 0, highOpen = 0, label = 'boot', first, last, frames = [];
  const decode = globalThis.createImageBitmap, release = ImageBitmap.prototype.close;
  window.createImageBitmap = async (...args) => {
    const owner = label;
    const bitmap = await decode.call(globalThis, ...args);
    const record = { owner, size: bitmap.width * bitmap.height * 4, ref: new WeakRef(bitmap), id: ++index };
    known.set(bitmap, record);
    open.set(record.id, record);
    created++;
    bytes += record.size;
    highBytes = Math.max(highBytes, bytes);
    highOpen = Math.max(highOpen, open.size);
    return bitmap;
  };
  ImageBitmap.prototype.close = function () {
    const result = release.call(this);
    const record = known.get(this);
    if (!record) return result;
    if (record.closedIn !== undefined) {
      duplicates++;
      if (duplicates <= 32) repeated.push({
        id: record.id, bytes: record.size, createdIn: record.owner, closedIn: record.closedIn, repeatedIn: label,
      });
    } else if (open.delete(record.id)) {
      record.closedIn = label;
      closed++;
      bytes -= record.size;
    }
    return result;
  };
  document.addEventListener('webglcontextlost', () => losses++, true);
  requestAnimationFrame(function record(now) {
    if (last != null && frames.length < 10000) frames.push(now - last);
    last = now;
    requestAnimationFrame(record);
  });
  window.__crossMap = (next, checkpoint) => {
    const { gfx, ctx } = GH.debug;
    const r = gfx.renderer, gl = r.getContext();
    first ??= { r, gl, canvas: r.domElement };
    const layer = document.querySelector('#training-layer');
    const state = layer?.stats?.();
    if (layer && state?.map && !layers.has(layer)) {
      layers.add(layer);
      refs.set(label.split('/')[0], new WeakRef(layer));
    }
    const owners = {};
    if (checkpoint) for (const [id, entry] of open) {
      if (!entry.ref.deref()) { collected++; bytes -= entry.size; open.delete(id); }
      else {
        const owner = owners[entry.owner] ??= { count: 0, bytes: 0 };
        owner.count++;
        owner.bytes += entry.size;
      }
    }
    const result = {
      pageTime: performance.now(), menu: ctx.hud.menus.page, game: GH.G.state, stage: layer?.dataset.stage,
      map: state?.map, phase: state?.phase, tick: state?.tick, sceneFrames: state?.frames,
      actors: state?.actors, infected: state?.infected, shotAck: state?.me?.shotAck, ammo: state?.me?.ammo,
      loading: !document.querySelector('#match-loading').hidden, layer: !!layer, canvases: document.querySelectorAll('canvas').length,
      webgl: { ...r.info.memory, programs: r.info.programs.length, calls: r.info.render.calls,
        triangles: r.info.render.triangles, ratio: r.getPixelRatio(), quality: gfx.quality,
        stable: r === first.r && gl === first.gl && r.domElement === first.canvas && !gl.isContextLost(), losses },
      bitmap: { created, closed, duplicates, collected, open: open.size, bytes, highBytes, highOpen },
      intervals: frames,
      ...(checkpoint && { owners, repeated: repeated.splice(0),
        aliveLayers: [...refs].filter(([, ref]) => ref.deref()).map(([key]) => key) }),
    };
    highBytes = bytes;
    highOpen = open.size;
    frames = [];
    if (next !== label) { last = null; label = next; }
    return result;
  };
}

// The wrapper lives only in the local browser response. No game events or clocks are replaced.
function meter(memory, step) {
  let durations = [], gaps = [], last;
  self.__crossMapWorker = () => {
    const result = { wasmBytes: memory?.buffer?.byteLength ?? null, durations, gaps };
    durations = [];
    gaps = [];
    return result;
  };
  return () => {
    const t = performance.now();
    if (last != null && gaps.length < 10000) gaps.push(t - last);
    last = t;
    try { return step(); }
    finally { if (durations.length < 10000) durations.push(performance.now() - t); }
  };
}

async function routeLocal(route) {
  const request = route.request(), target = new URL(request.url());
  if (['blob:', 'data:'].includes(target.protocol)) return route.continue();
  if (target.origin !== url.origin || target.username || target.password || !['GET', 'HEAD'].includes(request.method())) {
    report.blocked.push([phase, request.resourceType(), target.origin !== url.origin ? 'outside origin' : 'unexpected request']);
    return route.abort();
  }
  if (nativeWorker || !target.pathname.endsWith('/solo-worker.js')) return route.continue();
  const response = await route.fetch({ maxRedirects: 0 });
  try {
    assert.equal(response.status(), 200, 'Expected the local Worker module');
    const text = await response.text();
    const clock = 'createSoloClock(() => self.soloStep())';
    if (!text.includes(clock)) {
      warn('Worker instrumentation unavailable for this bundle. Inspect Worker CDP heap only.');
      return await route.fulfill({ response });
    }
    const body = text.replace(clock, () => 'createSoloClock((' + meter.toString() + ')(instance.exports.mem, () => self.soloStep()))');
    await route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body });
  } finally { await response.dispose(); }
}

// Attach a second, read-only CDP session to dedicated workers when Chromium supports it.
// Playwright still owns its own sessions. Detach races and unsupported fields yield null.
async function monitorWorkers(session) {
  let sequence = 0, unavailable = false;
  const targets = new Map(), waits = new Map();
  session.on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
    if (targetInfo.type === 'worker') targets.set(sessionId, targetInfo);
  });
  session.on('Target.targetInfoChanged', ({ targetInfo }) => {
    for (const [id, previous] of targets) if (targetInfo.targetId === previous.targetId) targets.set(id, targetInfo);
  });
  session.on('Target.detachedFromTarget', ({ sessionId }) => {
    targets.delete(sessionId);
    for (const entry of waits.values()) if (entry.sessionId === sessionId) entry.finish(null);
  });
  session.on('Target.receivedMessageFromTarget', ({ message, sessionId }) => {
    const packet = JSON.parse(message), entry = waits.get(packet.id);
    if (entry?.sessionId === sessionId) entry.finish(packet.result ?? null);
  });
  try {
    await session.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false,
      filter: [{ type: 'worker' }, { exclude: true }] });
  } catch { unavailable = true; warn('Dedicated worker CDP attachment unavailable.'); }
  return function sampleHeap() {
    if (unavailable) return null;
    const sessionId = [...targets].find(([, info]) => info.url?.includes('solo-worker.js'))?.[0];
    if (!sessionId) return null;
    return new Promise(resolve => {
      const id = ++sequence;
      const finish = value => { clearTimeout(timer); waits.delete(id); resolve(value); };
      const timer = setTimeout(() => {
        unavailable = true;
        warn('Dedicated worker CDP timed out. Subsequent worker JS heap fields are null.');
        finish(null);
      }, 750);
      waits.set(id, { sessionId, finish });
      session.send('Target.sendMessageToTarget', {
        sessionId, message: JSON.stringify({ id, method: 'Runtime.getHeapUsage' }),
      }).catch(() => finish(null));
    });
  };
}

function distribution(input) {
  const sorted = input.filter(Number.isFinite).sort((a, b) => a - b), n = sorted.length;
  if (!n) return { count: 0 };
  const percentile = p => +sorted[Math.ceil(n * p) - 1].toFixed(3);
  return { count: n, p50: percentile(.5), p95: percentile(.95), p99: percentile(.99), max: percentile(1),
    over33ms: sorted.filter(n => n > 1000 / 30).length, over50ms: sorted.filter(n => n > 50).length };
}
function peak(rows, select) {
  const values = rows.map(select).filter(Number.isFinite);
  return values.length ? Math.max(...values) : null;
}

async function measure(name, action, checkpoint = false) {
  phase = name;
  const start = at(), rows = [], intervals = [], durations = [], gaps = [];
  let pending = null, failure;
  await page.evaluate(next => window.__crossMap(next, false), name);
  async function sample(final = false) {
    const ms = at(), list = workers(), gc = checkpoint && final;
    const [pageHeap, data, worker, heap, dom] = await Promise.all([
      cdp.send('Runtime.getHeapUsage'),
      page.evaluate(({ name, gc }) => window.__crossMap(name, gc), { name, gc }),
      list[0]?.evaluate(() => self.__crossMapWorker?.() ?? null).catch(() => null),
      list.length === 1 ? workerHeap() : null,
      gc ? cdp.send('Memory.getDOMCounters') : null,
    ]);
    intervals.push(...data.intervals);
    delete data.intervals;
    if (data.repeated) {
      report.duplicateCloses.push(...data.repeated);
      delete data.repeated;
    }
    if (worker) { durations.push(...worker.durations); gaps.push(...worker.gaps); }
    const row = { name, ms, sampleDuration: at() - ms, ...data, pageHeap,
      workerCount: list.length, workerHeap: heap, wasmBytes: worker?.wasmBytes ?? null, ...(dom && { dom }) };
    report.samples.push(row);
    rows.push(row);
    return row;
  }
  // At most one measurement is in flight. Long stalls are visible in sampleDuration.
  const timer = setInterval(() => {
    if (!pending && !failure) pending = sample().catch(e => { failure = e; }).finally(() => { pending = null; });
  }, sampleMs);
  let end;
  try {
    await action();
  } finally {
    clearInterval(timer);
    await pending;
    end = await sample(true);
    const high = {
      mainJS: peak(rows, r => r.pageHeap.usedSize), mainBacking: peak(rows, r => r.pageHeap.backingStorageSize),
      workerJS: peak(rows, r => r.workerHeap?.usedSize), workerBacking: peak(rows, r => r.workerHeap?.backingStorageSize),
      workerWasm: peak(rows, r => r.wasmBytes), bitmaps: peak(rows, r => r.bitmap.highOpen),
      bitmapBytes: peak(rows, r => r.bitmap.highBytes), geometries: peak(rows, r => r.webgl.geometries),
      textures: peak(rows, r => r.webgl.textures), programs: peak(rows, r => r.webgl.programs),
      calls: peak(rows, r => r.webgl.calls), triangles: peak(rows, r => r.webgl.triangles),
      actors: peak(rows, r => r.actors), infected: peak(rows, r => r.infected?.active),
      visibleInfected: peak(rows, r => r.infected?.visible), pooled: peak(rows, r => r.infected?.pooled),
      samplerMs: peak(rows, r => r.sampleDuration),
    };
    const summary = { name, start, duration: at() - start, samples: rows.length, high,
      frameMs: distribution(intervals), workerStepMs: distribution(durations), workerGapMs: distribution(gaps) };
    report.phases.push(summary);
    console.log(name, 'samples', rows.length, 'main backing MiB', high.mainBacking == null ? '-' :
      (high.mainBacking / 1048576).toFixed(2), 'worker WASM MiB', high.workerWasm == null ? '-' :
      (high.workerWasm / 1048576).toFixed(2), 'frame p95 ms', summary.frameMs.p95 ?? '-');
  }
  if (failure) throw failure;
  assert.ok(rows.every(r => r.webgl.stable && !r.webgl.losses), 'Renderer or WebGL context changed');
  assert.ok(rows.every(r => r.workerCount <= 1), 'Overlapping solo workers');
  return end;
}

async function settle(name) {
  const row = await measure(name, async () => {
    await page.waitForTimeout(650);
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(240);
  }, true);
  assert.equal(row.menu, 'main');
  assert.equal(row.workerCount, 0);
  assert.equal(row.layer, false);
  assert.equal(row.loading, false);
  if (row.bitmap.duplicates > (baseline?.bitmap.duplicates ?? 0)) {
    warn('Duplicate ImageBitmap.close() calls detected. See duplicateCloses for creation and release phases.');
  }
  if (baseline) {
    assert.equal(row.canvases, baseline.canvases);
    assert.equal(row.webgl.ratio, baseline.webgl.ratio);
    if (row.aliveLayers.length) warn(name + ' has live training layers after GC. Check later checkpoints.');
  }
  return row;
}

async function play(cycle, map, mode) {
  const tag = [cycle, map, mode].join('-'), coop = mode === 'cordon';
  phase = tag + '/select';
  await click('#pg-main [data-act=training]');
  await click('#training-map [data-map="' + map + '"]');
  await click('#training-mode-tabs [role=radio]:has-text("' + trainingAdapter(mode).name + '")');
  const first = await measure(tag + '/load', async () => {
    await click('#training-start');
    await wait(cooperative => {
      const layer = document.querySelector('#training-layer'), state = layer?.stats?.();
      const error = document.querySelector('#training-status')?.textContent;
      if (error && !layer) throw Error(error);
      return document.querySelector('#match-loading').hidden && state?.stage === 'playing' &&
        state.frames > 1 && state.actors === (cooperative ? 0 : 9);
    }, coop, 95000);
  });
  assert.equal(first.map, map);
  assert.equal(first.workerCount, 1);
  const initial = await stats();
  assert.equal(initial.mode, mode);
  const match = { cycle, map, mode, tag, ammoBefore: initial.me.ammo };
  await measure(tag + '/countdown', () => wait(() => document.querySelector('#training-layer')?.stats?.().phase === 'live'));
  const live = await measure(tag + '/live', async () => {
    if (touch) await click('#training-layer [data-key=fire]');
    else {
      await page.mouse.down();
      try { await page.waitForTimeout(180); } finally { await page.mouse.up(); }
    }
    await wait(() => document.querySelector('#training-layer')?.stats?.()?.me?.shotAck > 0, null, 12000);
    const fired = await stats();
    match.ammoAfter = fired.me.ammo;
    match.shotAck = fired.me.shotAck;
    assert.ok(match.ammoAfter < match.ammoBefore);
    if (coop) await wait(() => document.querySelector('#training-layer')?.stats?.()?.infected?.active > 0);
    await page.waitForTimeout(liveMs);
  });
  assert.equal(live.workerCount, 1);
  assert.equal(live.phase, 'live');
  if (!live.workerHeap) warn('A live checkpoint lacked dedicated Worker JS heap data. Missing fields are null.');
  if (!nativeWorker && live.wasmBytes == null) warn('A live checkpoint lacked WASM capacity data.');
  const paused = await measure(tag + '/pause', async () => {
    if (touch) await click('#training-layer #pause');
    else await page.keyboard.press('p');
    await wait(() => GH.debug.ctx.hud.menus.page === 'pause' && document.querySelector('#training-layer')?.dataset.stage === 'paused');
    await page.waitForTimeout(250);
    const tick = (await stats()).tick;
    await page.waitForTimeout(350);
    assert.equal((await stats()).tick, tick, 'Paused Worker tick advanced');
  });
  assert.equal(paused.workerCount, 1);
  const exit = await measure(tag + '/exit', async () => {
    await click('#pg-pause [data-act=quit]');
    await click('#pg-pause [data-act=quit][data-armed]');
    await wait(() => GH.debug.ctx.hud.menus.page === 'main' && !document.querySelector('#training-layer') &&
      !document.pointerLockElement && document.querySelector('#match-loading').hidden);
  });
  const home = await settle(tag + '/settled');
  match.exitSample = exit.ms;
  match.settledSample = home.ms;
  match.settled = { js: home.pageHeap.usedSize, backing: home.pageHeap.backingStorageSize, webgl: home.webgl,
    bitmap: home.bitmap, owners: home.owners, aliveLayers: home.aliveLayers, dom: home.dom };
  report.matches.push(match);
  await save();
}

// Keep console text, application errors, request URLs and local stack paths out
// of the report. The action, phase and script line identify a failing check.
function diagnostic(error) {
  const line = error.stack?.match(/\/cross-map\.mjs:(\d+):\d+/)?.[1];
  const action = error.message?.match(/^(page|locator|browser|browserContext|cdpSession)\.([a-zA-Z]+):/)?.[0];
  const kind = error instanceof assert.AssertionError ? 'assertion failed' :
    error.name === 'TimeoutError' ? 'timeout' : 'error';
  return [action, kind, line && 'at cross-map.mjs line ' + line].filter(Boolean).join(' ');
}

try {
  // Route interception handles the first request in a redirect chain. Keep
  // non-loopback redirects (including numeric IPs) behind a disabled proxy.
  browser = await chromium.launch({ headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-background-timer-throttling', '--disable-gpu-shader-disk-cache',
      '--disable-renderer-backgrounding', '--disable-quic', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--proxy-server=http://blocked.invalid:1', '--proxy-bypass-list=127.0.0.1'] });
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
  await ctx.route('**/*', route => routeLocal(route).catch(async e => {
    report.errors.push([phase, 'request interception', diagnostic(e)]);
    await route.abort().catch(() => {});
  }));
  await ctx.routeWebSocket('**/*', ws => {
    report.blocked.push([phase, 'WebSocket']);
    return ws.close();
  });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  workerHeap = await monitorWorkers(cdp);
  page.on('worker', worker => {
    const { pathname, searchParams } = new URL(worker.url());
    const name = ['solo-worker.js', 'audio-bake-worker.js'].find(file => pathname.endsWith('/' + file)) ?? 'other';
    const map = playlist.find(([id]) => id === searchParams.get('map'))?.[0] ?? null;
    const info = { name, map, started: at(), phase };
    report.workers.push(info);
    worker.on('close', () => { info.closed = at(); info.closedPhase = phase; });
  });
  page.on('pageerror', () => report.errors.push([phase, 'uncaught page exception']));
  page.on('crash', () => report.errors.push([phase, 'crash']));
  page.on('console', m => {
    const graphics = /WebGL.*(INVALID|out.of.memory|context.lost)|Shader Error/i.test(m.text());
    if (m.type() === 'error' || graphics) report.errors.push([phase, graphics ? 'WebGL error' : 'console error']);
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(installPageProbe);
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await (await waitForMenu(page, '#training-start')).dispose();
  const bundle = await page.evaluate(() => document.documentElement.dataset.bundle);
  if (/^[a-f0-9]{8,64}$/i.test(bundle)) report.bundle = bundle;
  report.browser = browser.version();
  report.viewport = viewport;
  baseline = await settle('baseline');
  for (let cycle = 1; cycle <= report.cycles; cycle++) {
    for (const [map, mode] of playlist) await play(cycle, map, mode);
  }
  const checks = report.workers.filter(w => w.name === 'solo-worker.js');
  assert.equal(checks.length, report.cycles * playlist.length);
  assert.ok(checks.every(w => w.closed && w.closed > w.started), 'Unclosed training worker');
  const final = await settle('final');
  if (final.aliveLayers.length) warn('Training layer weak references survived final GC.');
  report.repeatDelta = playlist.map(([map]) => {
    const [first, second] = report.matches.filter(m => m.map === map);
    const a = first.settled, b = second.settled;
    const delta = (x, y) => Number.isFinite(x) && Number.isFinite(y) ? y - x : null;
    const stages = tag => report.phases.filter(s => s.name.startsWith(tag + '/'));
    const live = tag => stages(tag).find(s => s.name.endsWith('/live'));
    const high = (tag, key) => peak(stages(tag), s => s.high[key]);
    return { map, settled: { js: delta(a.js, b.js), backing: delta(a.backing, b.backing),
      bitmap: b.bitmap.bytes - a.bitmap.bytes, open: b.bitmap.open - a.bitmap.open,
      geometries: b.webgl.geometries - a.webgl.geometries, textures: b.webgl.textures - a.webgl.textures,
      programs: b.webgl.programs - a.webgl.programs },
      liveFrameP95: delta(live(first.tag).frameMs.p95, live(second.tag).frameMs.p95),
      high: Object.fromEntries(['mainJS', 'mainBacking', 'workerJS', 'workerBacking', 'workerWasm', 'bitmapBytes']
        .map(key => [key, delta(high(first.tag, key), high(second.tag, key))])) };
  });
  // Finish both circuits even if ownership regressed so the second load can
  // be compared with the first and repeatDelta is present on failure.
  if (final.bitmap.duplicates) {
    report.errors.push(['final', final.bitmap.duplicates + ' duplicate ImageBitmap.close() calls']);
  }
  report.ok = !report.errors.length && !report.blocked.length;
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  report.failure = { phase, error: diagnostic(error) };
  console.error(phase, report.failure.error);
  process.exitCode = 1;
} finally {
  // Flush the last measurement before closing the instrumented target. A
  // crashed browser must not turn the previous periodic save into a pass.
  const measured = report.ok;
  report.ok = false;
  await save();
  let timer;
  try {
    const close = async () => {
      await cdp?.detach().catch(() => {});
      await page?.context().close().catch(() => {});
      await browser?.close();
    };
    await Promise.race([close(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Browser cleanup exceeded 45 s')), 45000);
    })]);
    report.ok = measured;
  } catch (error) {
    report.errors.push(['cleanup', diagnostic(error)]);
    console.error('Browser cleanup failed:', error.message);
  } finally {
    clearTimeout(timer);
  }
  if (report.errors.length || report.blocked.length) {
    report.ok = false;
    process.exitCode = 1;
  }
  report.finished = new Date();
  await save();
  console.log('Report', directory + '/' + filename, 'ok', report.ok, 'warnings', report.warnings,
    'errors', report.errors, 'blocked', report.blocked);
}
