// Offline WebGL regression. Both scene adapters receive the same r180 instance,
// GLB, context, render target size, camera and deterministic shadow schedule.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const { values: args } = parseArgs({ options: {
  baseline: { type: 'string' },
  scope: { type: 'string', default: 'all' },
  quality: { type: 'string', default: 'high' },
  exact: { type: 'boolean' },
  'stable-capture': { type: 'boolean' },
  out: { type: 'string', default: '.local/integration/renderer' },
  frames: { type: 'string' },
} });
assert.ok(['all', 'benchmark', 'viewer'].includes(args.scope), '--scope must be all, benchmark or viewer');
assert.ok(!args.exact || (args.baseline && args.scope !== 'viewer'), '--exact needs a baseline comparison');
const quality = args.quality;
const stableCapture = !!args['stable-capture'];
assert.ok(['high', 'ultra'].includes(quality), '--quality must be high or ultra');
const interval = quality === 'ultra' ? 2 : 3;
const frames = Number(args.frames ?? (quality === 'ultra' ? 10 : 9));
assert.ok(Number.isSafeInteger(frames) && frames > 0 && frames % interval === 0,
  '--frames must be a positive multiple of ' + interval);
const baseline = args.baseline && execFileSync('git', ['rev-parse', '--verify', '--end-of-options', args.baseline + '^{commit}'], { encoding: 'utf8' }).trim();
const out = resolve(args.out);
await mkdir(out, { recursive: true });

const cameras = {
  court: [-43.146, 5.886, 38.575, -0.5352285652578589, -0.088414353887435, 64.845],
  lane: [-8, 5.57, 8, Math.atan2(1, 12), Math.atan2(.43, Math.hypot(1, 12)), 67],
  hill: [21, 15, -21, Math.atan2(35, -32), Math.atan2(-9, Math.hypot(35, 32)), 64],
};
const viewport = { width: 640, height: 360 };
const origin = 'http://127.0.0.1';
const report = {
  baseline, viewport, quality, frames, cameras, stableCapture, errors: [],
  benchmark: 'Favela, 1 shadow refresh per ' + interval + ' frames, 2 warmups per camera, no actors or game compositor',
  timing: 'SwiftShader. submitMs ends after render(). ms includes synchronous one-pixel readback. Neither is device FPS.',
};
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

async function openPage() {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', error => report.errors.push(error.stack));
  page.on('console', message => {
    if (message.type() === 'error' || /Multiple instances of Three/.test(message.text())) report.errors.push(message.text());
  });
  // Intercept every request. No server or network needed. Only historical JS
  // comes from Git, so the two renderers always load identical scene bytes.
  await page.route('**/*', async route => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    const file = pathname.replace(/^\/(baseline\/)?/, '');
    if (pathname === '/baseline/client/three-runtime.js')
      return route.fulfill({ body: 'export * from "/client/three-runtime.js";', contentType: 'text/javascript' });
    if (baseline && pathname.startsWith('/baseline/client/') && file.endsWith('.js')) {
      const body = execFileSync('git', ['show', baseline + ':' + file]);
      return route.fulfill({ body, contentType: 'text/javascript' });
    }
    if (/^(client\/.*\.(js|css)|assets\/maps\/(catalog\.json|[^/]+\/[^/]+\/manifest\.json|favela\/[^/]+\/scene\.glb)|renderer\.html)$/.test(file)) {
      return route.fulfill({ path: file });
    }
    report.errors.push('Unexpected request ' + pathname);
    return route.abort();
  });
  return page;
}

async function benchmark({ baseline, frames, cameras, quality, interval, stableCapture }) {
  const THREE = await (await import('/client/three-runtime.js')).loadStandaloneThree();
  if (THREE.REVISION !== '180') throw Error('Wrong Three version');
  const { loadMapRegistry, readMapManifest } = await import('/client/maps/map-registry.js');
  const registry = await loadMapRegistry();
  const manifest = await readMapManifest(registry, registry.maps.find(map => map.id === 'favela'));
  const mapData = { ...manifest, mapId: manifest.id };
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  renderer.shadowMap.autoUpdate = false;
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
  const pixel = new Uint8Array(4);
  const paths = [];
  // Optional diagnostic only. Asynchronous GLTF image decoding changes
  // material IDs, which can flip equal-depth pixels even in an A/A run.
  // Retain r180's opaque sort keys but assign material ranks in GLB order.
  const ranks = new Map();
  function stableOpaque(a, b) {
    return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder ||
      ranks.get(a.material) - ranks.get(b.material) || a.z - b.z || a.id - b.id;
  }
  for (const id of [baseline && 'baseline', 'current'].filter(Boolean)) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, .06, 2500);
    const gfx = { scene, camera, renderer, vmScene: new THREE.Scene(), quality };
    const engine = { three: THREE, game: {}, ctx: { gfx, botCtx: { scene }, settings: { quality } }, gh: { three: THREE } };
    if (id === 'baseline') globalThis.GH = engine.gh;
    const { prepareGltfScene } = await import((id === 'baseline' ? '/baseline' : '') + '/client/maps/gltf-scene.js');
    const dispose = await prepareGltfScene({ engine, mapData, signal: new AbortController().signal });
    delete globalThis.GH;
    scene.traverse(node => {
      if (!(node instanceof THREE.Object3D)) throw Error('Mixed Three instances in ' + id);
      if (stableCapture && node.material) {
        for (const mat of [node.material].flat()) if (!ranks.has(mat)) ranks.set(mat, ranks.size);
      }
    });
    const clear = renderer.getClearColor(new THREE.Color());
    const shadow = renderer.shadowMap.type;
    function draw(update) {
      renderer.setClearColor(clear);
      renderer.shadowMap.type = shadow;
      renderer.shadowMap.needsUpdate = update;
      const start = performance.now();
      renderer.info.reset();
      gfx.mapFrame?.();
      renderer.render(scene, camera);
      const submitMs = performance.now() - start;
      const { calls, triangles } = renderer.info.render;
      // Block until this frame was actually rasterised, not just submitted.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return { ms: +(performance.now() - start).toFixed(2), submitMs: +submitMs.toFixed(2), calls, triangles, update };
    }
    paths.push({ id, camera, draw, dispose });
  }
  const views = {};
  for (const [name, [x, y, z, yaw, pitch, fov]] of Object.entries(cameras)) {
    const view = views[name] = {};
    const reference = {};
    if (stableCapture) renderer.setOpaqueSort(stableOpaque);
    for (const { id, camera, draw } of paths) {
      camera.position.set(x, y, z);
      camera.rotation.set(pitch, yaw, 0, 'YXZ');
      camera.fov = fov;
      camera.updateProjectionMatrix();
      for (const pass of ['refresh', 'reuse']) {
        draw(pass === 'refresh');
        const data = new Uint8Array(innerWidth * innerHeight * 4);
        gl.readPixels(0, 0, innerWidth, innerHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
        if (gl.getError() || gl.isContextLost() || data.every((v, i) => v === data[i % 4])) throw Error('Invalid frame ' + id);
        const ref = reference[pass];
        if (!ref) {
          reference[pass] = data;
          continue;
        }
        let total = 0, changed = 0, max = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = Math.abs(data[i] - ref[i]), g = Math.abs(data[i + 1] - ref[i + 1]), b = Math.abs(data[i + 2] - ref[i + 2]);
          total += r + g + b;
          max = Math.max(max, r, g, b);
          if (r || g || b) changed++;
        }
        view.diff ??= {};
        view.diff[pass] = { changed, max, mean: total / (innerWidth * innerHeight * 3) };
      }
      view[id] = { samples: [], png: renderer.domElement.toDataURL().split(',')[1] };
    }
    // Always benchmark the real game sort, including in diagnostic mode.
    if (stableCapture) renderer.setOpaqueSort(null);
    // Native high/ultra refresh shadows at 20/30 Hz. Sample a fixed 60 Hz timeline
    // and alternate A/B order so a slower run never refreshes more shadows.
    for (let i = 0; i < frames; i++) {
      for (const { id, draw } of paths) view[id].samples.push(draw(i % interval === 0));
      paths.reverse();
    }
  }
  for (const path of paths) path.dispose();
  if (gl.isContextLost() || gl.getError()) throw Error('WebGL error in benchmark');
  const memory = { ...renderer.info.memory };
  renderer.dispose();
  return { gpu, asset: manifest.sceneAsset, sha256: manifest.sceneSHA256, views, memory };
}

function summarize(samples) {
  function stats(rows) {
    const n = rows.length;
    const mean = key => +(rows.reduce((sum, s) => sum + s[key], 0) / n).toFixed(2);
    const median = key => {
      const a = rows.map(s => s[key]).sort((a, b) => a - b);
      return +((a[(n - 1) >> 1] + a[n >> 1]) / 2).toFixed(2);
    };
    return {
      n, calls: mean('calls'), triangles: mean('triangles'),
      meanMs: mean('ms'), medianMs: median('ms'), medianSubmitMs: median('submitMs'),
    };
  }
  return { all: stats(samples), refresh: stats(samples.filter(s => s.update)), reuse: stats(samples.filter(s => !s.update)) };
}

async function runBenchmark() {
  const page = await openPage();
  await page.goto(origin);
  Object.assign(report, await page.evaluate(benchmark, { baseline, frames, cameras, quality, interval, stableCapture }));
  const combined = {};
  for (const [name, view] of Object.entries(report.views)) {
    for (const [id, entry] of Object.entries(view)) {
      if (id === 'diff') continue;
      await writeFile(resolve(out, name + '-' + id + '.png'), Buffer.from(entry.png, 'base64'));
      delete entry.png;
      entry.summary = summarize(entry.samples);
      (combined[id] ??= []).push(...entry.samples);
      console.log(name, id, entry.summary.all);
    }
    if (view.diff) console.log(name, 'diff', view.diff);
  }
  report.summary = Object.fromEntries(Object.entries(combined).map(([id, rows]) => [id, summarize(rows)]));
  console.log('Combined', report.summary);
  await page.close();
  assert.deepEqual(report.memory, { geometries: 0, textures: 0 });
  if (args.exact) for (const [name, view] of Object.entries(report.views)) {
    assert.equal(view.diff.refresh.changed, 0, name + ' differs from baseline on shadow refresh');
    assert.equal(view.diff.reuse.changed, 0, name + ' differs from baseline on shadow reuse');
  }
}

async function runViewer() {
  const page = await openPage();
  const requests = [];
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.goto(origin + '/renderer.html?map=favela&quality=' + quality + '&dpr=1&ui=0&camera=' + cameras.court);
  await page.waitForFunction(() => {
    if (document.querySelector('#retry:not([hidden])')) throw Error(document.querySelector('output').textContent);
    return window.mapViewer?.stats().frames > 0;
  }, null, { timeout: 90000 });
  const viewer = report.viewer = await page.evaluate(async ({ court, lane }) => {
    const view = window.mapViewer;
    const THREE = (await import('/client/three-runtime.js')).getThree();
    if (globalThis.GH || !(view.renderer instanceof THREE.WebGLRenderer))
      throw Error('Standalone renderer depends on the host or a second Three instance');
    view.scene.traverse(node => {
      if (!(node instanceof THREE.Object3D)) throw Error('Mixed Three instances');
    });
    function checkCamera([x, y, z, yaw, pitch, fov]) {
      const { position, rotation, fov: actual } = view.camera;
      if (!position.equals(new THREE.Vector3(x, y, z)) || Math.abs(actual - fov) > .001 ||
        Math.abs(rotation.y - yaw) > .001 || Math.abs(rotation.x - pitch) > .001)
        throw Error('Wrong viewer camera');
    }
    checkCamera(court);
    const initial = view.stats();
    view.render();
    const reused = view.stats();
    view.setCamera(lane);
    const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
    await tick();
    checkCamera(lane);
    const moved = view.stats();
    const before = view.renderer.domElement.toDataURL();
    await tick();
    await tick();
    if (view.stats().frames !== moved.frames || moved.continuous) throw Error('Static viewer still drawing while idle');
    const gl = view.renderer.getContext();
    if (gl.getError() || gl.isContextLost()) throw Error('WebGL error in viewer');
    return { initial, reused, moved, before };
  }, cameras);
  const { before } = viewer;
  delete viewer.before;
  for (const stats of [viewer.initial, viewer.reused, viewer.moved]) {
    assert.equal(stats.quality, quality);
    assert.equal(stats.width, viewport.width);
    assert.equal(stats.height, viewport.height);
    assert.ok(stats.calls > 0 && stats.triangles > 0);
  }
  assert.ok(viewer.initial.triangles > viewer.reused.triangles, 'Static shadow map redrawn every frame');
  assert.ok(viewer.moved.frames > viewer.reused.frames);
  // The renderer must be able to rebuild GL resources without a second download.
  await page.evaluate(() => window.mapViewer.renderer.forceContextLoss());
  await page.waitForFunction(() => window.mapViewer.stats().lost);
  await page.evaluate(() => window.mapViewer.renderer.forceContextRestore());
  await page.waitForFunction(n => {
    const s = window.mapViewer.stats();
    return !s.lost && s.frames > n && s.triangles > 0;
  }, viewer.moved.frames, { timeout: 60000 });
  const { stats, after } = await page.evaluate(() => {
    const view = window.mapViewer;
    const stats = view.stats();
    view.render();
    const after = view.renderer.domElement.toDataURL();
    view.dispose();
    if (!view.stats().disposed) throw Error('Viewer not disposed');
    return { stats, after };
  });
  viewer.restored = stats;
  assert.ok(before === after, 'Restored context produces a different image');
  assert.equal(requests.filter(path => path.endsWith('/scene.glb')).length, 1);
  assert.equal(requests.filter(path => path.endsWith('/three-module-180.js')).length, 1);
  assert.ok(!requests.some(path => path.endsWith('/game.js') || path.endsWith('/native-runtime.js')));
  console.log('Standalone renderer', viewer);
  await page.close();
}

try {
  if (args.scope !== 'viewer') await runBenchmark();
  if (args.scope !== 'benchmark') await runViewer();
  assert.deepEqual(report.errors, []);
} finally {
  await browser.close();
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
}
