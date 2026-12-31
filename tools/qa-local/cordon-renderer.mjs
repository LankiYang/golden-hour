// Offline Cordon Field regression. No server, match, actors or live network.
// node tools/qa-local/cordon-renderer.mjs [--touch] [--out=directory]
// --cameras=path accepts a prior report or an array of { name, pose, elapsedMs }.
// --report=path checks a saved result without launching a browser.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { validCamera } from '../../client/scene-viewer.js';

const { values } = parseArgs({ options: {
  touch: { type: 'boolean' }, out: { type: 'string' },
  cameras: { type: 'string' }, report: { type: 'string' },
} });
const root = fileURLToPath(new URL('../../', import.meta.url));
const viewport = { width: 844, height: 390 };
const fov = 360 / Math.PI * Math.atan(Math.tan(100 * Math.PI / 360) * viewport.height / viewport.width);
const shot = (name, x, y, z, yaw, pitch, elapsedMs = 61) => ({ name, pose: [x, y, z, yaw, pitch, fov], elapsedMs });
const defaults = [
  shot('spawn', 5, 1.62, 3, 2.6, 0),
  shot('strafe', 5.3, 1.62, 3, 2.6, -.32),
  shot('reuse', 5.6, 1.62, 3, 2.6, -.32, 12),
  shot('turn', 5.6, 1.62, 3, 2.6 - Math.PI, -.32),
  shot('return', 5, 1.62, 3, 2.6, -.12),
  shot('stands', -23, 1.62, 8, -1.86, -.35),
  shot('north', 3, 1.77, -36, Math.PI, -.19),
  shot('west', -28, 1.62, 30, -.65, -.32),
  shot('east', 14, 1.62, 20, .38, -.2),
  shot('spawn-again', 5, 1.62, 3, 2.6, 0),
];
const json = async file => JSON.parse(await readFile(file, 'utf8'));

function validate(report) {
  assert.deepEqual(report.errors, []);
  assert.ok(report.hooks > 0, 'No static draw ranges were installed');
  assert.equal(report.frames.length, 2 * report.cameras.length);
  for (const frame of report.frames) {
    const label = frame.quality + ' ' + frame.name;
    assert.equal(frame.diff, 0, 'Main image changed at ' + label);
    assert.equal(frame.mirrorDiff, 0, 'Reflection changed at ' + label);
    assert.ok(frame.triangles > 0 && frame.triangles <= frame.base, 'Triangle count regressed at ' + label);
  }
  assert.ok(report.frames.some(frame => frame.triangles < frame.base), 'No triangles were culled');
  console.table(report.frames);
}

// Compare one mounted GLB against itself to keep geometry, draw order,
// camera, antialiasing and animated water uniforms identical in both passes.
async function compare({ mapData, mobile, cameras, viewport }) {
  const THREE = await (await import('/client/three-runtime.js')).loadStandaloneThree();
  const { mountMapScene } = await import('/client/maps/map-scene.js');
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  const { width, height } = viewport;
  renderer.setSize(width, height);
  renderer.info.autoReset = false;
  const gl = renderer.getContext();
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(65, width / height, .06, 2500);
  const gfx = { scene, camera, renderer, quality: 'low' };
  const world = await mountMapScene({ THREE, gfx, mapData, policy: { mobile } });
  const hooks = [];
  world.root.traverse(node => {
    if (!node.isMesh || node.onBeforeRender === THREE.Object3D.prototype.onBeforeRender) return;
    if (node.geometry.index?.usage !== THREE.StaticDrawUsage) throw Error('Unexpected dynamic indices');
    hooks.push([node, node.onBeforeRender, node.onAfterRender]);
    delete node.onBeforeRender;
    delete node.onAfterRender;
  });
  let mirror, clock;
  scene.onBeforeRender = () => {
    const target = renderer.getRenderTarget();
    if (target?.texture.name === 'cordon-planar') mirror = target;
  };
  // Use a deterministic clock only after asynchronous loading and decoding.
  performance.now = () => clock;
  function pixels(target) {
    const w = target?.width ?? width, h = target?.height ?? height;
    const buf = new Uint8Array(w * h * 4);
    if (target) renderer.readRenderTargetPixels(target, 0, 0, w, h, buf);
    else gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    if (gl.getError() || gl.isContextLost() || buf.every((v, i) => v === buf[i % 4])) throw Error('Invalid frame');
    return buf;
  }
  function changed(a, b) {
    if (!a && !b) return 0;
    if (!a || !b || a.length !== b.length) throw Error('Mismatched render targets');
    let count = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) count++;
    }
    return count;
  }
  function* capture() {
    clock = 1000;
    for (const quality of ['low', mobile ? 'ultra' : 'high']) {
      gfx.quality = quality;
      world.quality();
      let nextMirror = 0;
      for (const { name, pose, elapsedMs } of cameras) {
        const [x, y, z, yaw, pitch, angle] = pose;
        camera.position.set(x, y, z);
        camera.rotation.set(pitch, yaw, 0, 'YXZ');
        camera.fov = angle;
        camera.updateProjectionMatrix();
        clock += elapsedMs;
        mirror = null;
        renderer.info.reset();
        world.frame(elapsedMs / 1000);
        const refresh = quality !== 'low' && y > .02 && clock / 1000 >= nextMirror;
        if (refresh) nextMirror = clock / 1000 + 1 / 20;
        if (!!mirror !== refresh) throw Error('Wrong mirror cadence at ' + quality + ' ' + name);
        const mirrorTris = renderer.info.render.triangles;
        const reflection = mirror && pixels(mirror);
        renderer.render(scene, camera);
        const { triangles, calls } = renderer.info.render;
        yield { name, quality, triangles, calls, mirrorTris, reflection, main: pixels() };
      }
    }
  }
  try {
    const baseline = [...capture()];
    for (const [node, before, after] of hooks) {
      node.onBeforeRender = before;
      node.onAfterRender = after;
    }
    const frames = [];
    for (const { main, reflection, ...stats } of capture()) {
      const ref = baseline[frames.length];
      frames.push({ ...stats, base: ref.triangles, baseCalls: ref.calls, baseMirrorTris: ref.mirrorTris,
        diff: changed(main, ref.main), mirrorDiff: changed(reflection, ref.reflection) });
    }
    return { hooks: hooks.length, frames };
  } finally {
    delete performance.now;
    world.dispose();
    renderer.dispose();
  }
}

async function run() {
  const mobile = !!values.touch;
  const input = values.cameras ? await json(values.cameras) : defaults;
  const cameras = input.cameras ?? input;
  assert.ok(Array.isArray(cameras) && cameras.length && cameras.every(({ name, pose, elapsedMs }) =>
    typeof name === 'string' && validCamera(pose) && Number.isFinite(elapsedMs) && elapsedMs >= 0), 'Invalid camera list');
  const out = resolve(values.out ?? resolve(root, '.local/integration/cordon-renderer-' + (mobile ? 'touch' : 'desktop')));
  await mkdir(out, { recursive: true });
  const dir = resolve(root, 'content/cordon-field/1');
  const mapData = { ...await json(resolve(dir, 'manifest.json')), mapId: 'cordon-field' };
  const bytes = gunzipSync(await readFile(resolve(dir, 'scene.glb.gz')));
  const report = { map: mapData.mapId, sceneSHA256: mapData.sceneSHA256, mobile, viewport, cameras, errors: [] };
  const origin = 'http://127.0.0.1';
  const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.GH_CHROME_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport, serviceWorkers: 'block' });
    page.on('pageerror', err => report.errors.push(String(err)));
    page.on('console', msg => {
      if (msg.type() === 'error' || msg.text().includes('WebGL: INVALID')) report.errors.push(msg.text().slice(0, 500));
    });
    // Every response is supplied by this process. Never fall through to the network.
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const file = url.pathname.slice(1);
      if (url.origin === origin) {
        if (!file) return route.fulfill({ body: '<!doctype html>', contentType: 'text/html' });
        if (/^client\/(?:[\w-]+\/)*[\w.-]+\.js$/.test(file))
          return route.fulfill({ path: resolve(root, file), contentType: 'text/javascript' });
        if (file === mapData.sceneAsset) return route.fulfill({ body: bytes, contentType: 'model/gltf-binary' });
      }
      report.errors.push('Blocked request ' + url.pathname);
      return route.abort();
    });
    await page.goto(origin + '/');
    Object.assign(report, await page.evaluate(compare, { mapData, mobile, cameras, viewport }));
    validate(report);
  } catch (error) {
    report.errors.push(String(error));
    throw error;
  } finally {
    await browser.close();
    await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  }
}

if (values.report) validate(await json(values.report));
else await run();
