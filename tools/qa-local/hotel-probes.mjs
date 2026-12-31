// node tools/qa-local/hotel-probes.mjs --out=.local/probes-before
// Repeat on the new server with --compare=.local/probes-before --require-clean.
// --stable-capture must be used on BOTH runs if diagnosing equal-depth pixels.
// No module overrides. Use the real viewer, cameras, loader and context recovery.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';

const { values } = parseArgs({ options: {
  out: { type: 'string', default: '.local/hotel-probes-' + Date.now() },
  compare: { type: 'string' }, 'require-clean': { type: 'boolean' },
  'stable-capture': { type: 'boolean' },
} });
const base = 'http://127.0.0.1:19081';
const out = resolve(values.out);
if (values.compare) assert.notEqual(out, resolve(values.compare));
const poses = {
  warehouse: [-13, 1.62, 35, -.372472, 0, 70],
  interior: [2.2, 1.65, -2.2, 2.6, -.18, 68],
  pool: [9, 1.65, 12.25, 2.18, -.21, 68],
};
const report = { base, poses, stableCapture: !!values['stable-capture'], runs: [], errors: [], blocked: [] };

// GL handles complement Three's geometry, texture and program counters.
// A restored WebGL context invalidates the preceding generation in one go.
function trackObjects() {
  window.WebTransport = window.RTCPeerConnection = window.webkitRTCPeerConnection = undefined;
  window.handles = {};
  let generation = 0;
  document.addEventListener('webglcontextrestored', () => {
    generation++;
    for (const key of Object.keys(handles)) handles[key] = 0;
  }, true);
  const proto = WebGL2RenderingContext.prototype;
  for (const name of ['Buffer', 'Texture', 'Program', 'Framebuffer', 'Renderbuffer', 'VertexArray']) {
    const create = proto['create' + name], remove = proto['delete' + name];
    const owned = new WeakMap();
    handles[name] = 0;
    proto['create' + name] = function(...args) {
      const object = create.apply(this, args);
      if (object) { owned.set(object, generation); handles[name]++; }
      return object;
    };
    proto['delete' + name] = function(object) {
      if (owned.get(object) === generation && owned.delete(object)) handles[name]--;
      return remove.call(this, object);
    };
  }
}

async function measure({ poses, stableCapture }) {
  const viewer = window.mapViewer, { scene, renderer, camera } = viewer;
  const canvas = renderer.domElement, gl = renderer.getContext();
  const script = document.querySelector('script[src$="/client/renderer.js"]').src;
  const { standaloneMaps } = await import(new URL('./maps/standalone.js', script).href);
  const maps = await standaloneMaps(AbortSignal.timeout(30000));
  // Stop only the viewer's idle RAF. Feed the same elapsed time to both
  // versions, including the chandelier and the planar reflection clock.
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  document.dispatchEvent(new Event('visibilitychange'));
  let now = 1000;
  performance.now = () => now;
  const snapshots = [], images = {};
  function sample(name, photograph = false) {
    const info = renderer.info, frame = viewer.stats();
    const row = { name, geometries: info.memory.geometries, textures: info.memory.textures,
      programs: info.programs.length, handles: { ...handles }, roots: scene.children.length,
      environment: scene.environment?.mapping, timeMs: now };
    if (!row.roots) row.shaders = info.programs.map(p => ({ name: p.name, type: p.type, uses: p.usedTimes }));
    if (photograph) {
      const floor = scene.getObjectByName('marbleFloor-3')?.material;
      const outdoor = scene.getObjectsByProperty('isMesh', true).find(n => n.material?.name === 'poolTile')?.material;
      if (!name.startsWith('warehouse') && (!floor?.envMap || floor.envMap !== scene.environment ||
          !outdoor?.envMap || outdoor.envMap === floor.envMap))
        throw Error('Missing indoor or outdoor hotel probe');
      Object.assign(row, { width: frame.width, height: frame.height, calls: frame.calls, triangles: frame.triangles,
        indoor: floor?.envMap?.mapping, outdoor: outdoor?.envMap?.mapping,
        pose: [...camera.position.toArray(), camera.rotation.y, camera.rotation.x, camera.fov] });
      images[name] = canvas.toDataURL('image/png').split(',')[1];
    }
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('WebGL error at ' + name);
    snapshots.push(row);
  }
  function frame(name, pose, dt = .25) {
    // As in renderer.mjs, rank in scene order only for a diagnostic
    // capture. GLTF texture decoding can otherwise change material IDs.
    if (stableCapture) {
      const ranks = new WeakMap();
      let next = 0;
      scene.traverse(node => {
        if (node.material) for (const m of [node.material].flat()) {
          if (!ranks.has(m)) ranks.set(m, next++);
        }
      });
      renderer.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder ||
        (ranks.get(a.material) ?? next) - (ranks.get(b.material) ?? next) || a.z - b.z || a.id - b.id);
    }
    viewer.setCamera(pose);
    now += dt * 1000;
    viewer.render(dt);
    // The main pass builds the shadow map before the first mirror update.
    viewer.render(0);
    viewer.render(0);
    sample(name, true);
    if (stableCapture) renderer.setOpaqueSort(null);
  }
  async function load(name, id, pose) {
    const loading = viewer.load(maps.find(map => map.id === id), pose);
    // load() disposes the outgoing scene synchronously before fetching
    // the next GLB. The renderer stays alive across this boundary.
    sample(name);
    await loading;
  }
  async function recover() {
    const ext = gl.getExtension('WEBGL_lose_context');
    if (!ext) throw Error('Context loss unavailable');
    const once = name => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Timed out waiting for ' + name)), 12000);
      canvas.addEventListener(name, () => { clearTimeout(timeout); resolve(); }, { once: true });
    });
    const lost = once('webglcontextlost');
    ext.loseContext();
    await lost;
    if (!viewer.stats().lost) throw Error('Viewer missed context loss');
    await new Promise(resolve => setTimeout(resolve, 120));
    const restored = once('webglcontextrestored');
    ext.restoreContext();
    await restored;
    if (viewer.stats().lost || renderer.getContext() !== gl) throw Error('Viewer did not recover');
  }
  frame('warehouse', poses.warehouse, 0);
  for (let i = 1; i <= 2; i++) {
    now = 1000;
    await load('exit-warehouse-' + i, 'hotel', poses.interior);
    frame('interior-' + i, poses.interior);
    frame('pool-' + i, poses.pool);
    if (i === 2) {
      await recover();
      frame('restored-pool', poses.pool, 0);
      frame('restored-interior', poses.interior);
    }
    await load('exit-hotel-' + i, 'killhouse', poses.warehouse);
    frame('warehouse-' + i, poses.warehouse, 0);
  }
  viewer.dispose();
  sample('disposed');
  return { script, snapshots, images, touch: matchMedia('(pointer:coarse)').matches, legacy: 'GH' in window };
}

async function comparePixels(before, after) {
  const rgb = file => sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [a, b] = await Promise.all([rgb(before), rgb(after)]);
  assert.deepEqual(a.info, b.info);
  const pixels = a.info.width * a.info.height;
  let changed = 0, sum = 0, maximum = 0;
  for (let i = 0; i < a.data.length; i += 3) {
    let peak = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.data[i + c] - b.data[i + c]);
      sum += d;
      peak = Math.max(peak, d);
    }
    if (peak) changed++;
    maximum = Math.max(maximum, peak);
  }
  return { pixels, changed, maximum, mean: sum / (pixels * 3) };
}

await mkdir(out, { recursive: true });
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.GH_CHROME_PATH || undefined, headless: true,
  args: ['--disable-background-networking', '--disable-quic', '--enable-unsafe-swiftshader',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
try {
  report.browser = browser.version();
  const reference = values.compare && JSON.parse(await readFile(resolve(values.compare, 'report.json')));
  if (reference) {
    assert.equal(reference.ok, true);
    assert.deepEqual(reference.poses, poses);
    assert.equal(!!reference.stableCapture, report.stableCapture, 'Use the same sorting mode for both captures');
  }
  for (const mobile of [false, true]) {
    const quality = mobile ? 'low' : 'high', viewport = mobile ? { width: 844, height: 390 } : { width: 960, height: 540 };
    const ctx = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });
    await ctx.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (request.method() === 'GET' && url.origin === base && !/\/dist\/game\.js$/i.test(decodeURIComponent(url.pathname)))
        return route.continue();
      report.blocked.push(url.href);
      return route.abort();
    });
    await ctx.routeWebSocket('**/*', socket => { report.blocked.push(socket.url()); return socket.close(); });
    await ctx.addInitScript(trackObjects);
    const page = await ctx.newPage();
    page.on('pageerror', error => report.errors.push(String(error)));
    page.on('console', m => {
      if (m.type() === 'error' || /WebGL.*(INVALID|out.of.memory)|Shader Error/.test(m.text()))
        report.errors.push(m.text().slice(0, 1000));
    });
    await page.goto(base + '/renderer.html?map=killhouse&ui=0&dpr=1&quality=' + quality +
      '&camera=' + poses.warehouse.join(','), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      if (!document.querySelector('#retry').hidden) throw Error(document.querySelector('output').textContent);
      return !!window.mapViewer;
    }, null, { polling: 50, timeout: 60000 });
    const { images, snapshots, ...other } = await page.evaluate(measure, { poses, stableCapture: report.stableCapture });
    const run = { quality, viewport, ...other, snapshots, diff: {} };
    report.runs.push(run);
    await ctx.close();
    assert.equal(run.touch, mobile);
    assert.equal(run.legacy, false);
    console.log(quality, run.script);
    for (const row of snapshots) {
      console.log(row.name, row.geometries, row.textures, row.programs, row.shaders ?? '');
      if (!images[row.name]) continue;
      assert.ok(row.calls && row.triangles);
      assert.deepEqual([row.width, row.height], [viewport.width, viewport.height]);
      const filename = quality + '-' + row.name + '.png', target = resolve(out, filename);
      await writeFile(target, Buffer.from(images[row.name], 'base64'));
      if (reference) {
        const prior = reference.runs.find(v => v.quality === quality).snapshots.find(v => v.name === row.name);
        assert.deepEqual([row.pose, row.timeMs], [prior.pose, prior.timeMs]);
        run.diff[row.name] = await comparePixels(resolve(values.compare, filename), target);
      }
    }
    if (reference) console.log(run.diff);
  }
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  if (values['require-clean']) for (const { snapshots } of report.runs) {
    const initial = snapshots.find(row => row.name === 'exit-warehouse-1');
    for (const row of snapshots.filter(row => row.name.startsWith('exit-') || row.name === 'disposed')) {
      for (const key of ['roots', 'geometries', 'textures', 'programs'])
        assert.equal(row[key], 0, row.name + ' retained ' + key);
      // The renderer creates three scratch framebuffers at construction
      // only. A restored context can have fewer handles, never more.
      for (const [key, count] of Object.entries(row.handles))
        assert.ok(count >= 0 && count <= initial.handles[key], row.name + ' retained ' + key);
    }
  }
  if (values['require-clean']) report.clean = true;
  if (reference) for (const { quality, diff } of report.runs) {
    for (const [name, result] of Object.entries(diff))
      assert.equal(result.changed, 0, quality + ' ' + name + ' changed RGB pixels');
  }
  report.ok = true;
} catch (error) {
  report.error = error.stack;
  throw error;
} finally {
  await browser.close();
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(out);
}
