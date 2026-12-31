// Desktop Chromium actor-only benchmark. The mobile policy changes asset/LOD
// selection, not the device. No map geometry, networked match or post-processing.
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';

const [, , port = '19081', tag = 'sample', policy = 'desktop', mapId = 'cordon-field'] = process.argv;
const usage = `node tools/bench-cordon.mjs [port=19081] [tag=sample] [desktop|mobile] [cordon-field|cordon-halsey]
Use an existing local server with the selected map enabled. Screenshots go to .local/cordon/.
800x500, stationary actors, fixed 60 Hz animation steps, 10 warmup frames and 35 timed frames.
Median elapsed times exclude waiting for requestAnimationFrame. Readback includes a synchronous
one-pixel WebGL read. These are isolated actor costs on desktop Chromium, not device FPS or GPU timings.`;
if (port === '--help') {
  console.log(usage);
  process.exit(0);
}
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535 || !/^[\w.-]+$/.test(tag) ||
    !['desktop', 'mobile'].includes(policy) || !['cordon-field', 'cordon-halsey'].includes(mapId) || process.argv.length > 6)
  throw Error(usage);

async function createBenchmark({ mobile, mapId, viewport }) {
  const { loadStandaloneThree } = await import('/client/three-runtime.js');
  const THREE = await loadStandaloneThree();
  const { loadInfectedAssets, createInfectedView } = await import('/client/modes/infected-view.js');
  const base = 'assets/maps/' + mapId + '/1/';
  const response = await fetch('/' + base + 'manifest.json');
  if (!response.ok) throw Error('Enable ' + mapId + ' on the local server (manifest HTTP ' + response.status + ')');
  const mapData = await response.json();
  if (mapData.id !== mapId || mapData.sceneAsset !== base + 'scene.glb') throw Error('Unexpected map manifest');

  const { width, height } = viewport;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(48, width / height, .02, 150);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height);
  document.body.appendChild(renderer.domElement);
  scene.background = new THREE.Color(0x34404c);
  const light = new THREE.DirectionalLight(0xffedd7, 2.5);
  light.position.set(-4, 6, 5);
  scene.add(light, new THREE.HemisphereLight(0xddeaff, 0x756961, 1.6));

  const gl = renderer.getContext(), pixel = new Uint8Array(4);
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const gfx = { scene, camera, renderer, quality: mobile ? 'low' : 'high' };
  let assets, actors, tick = 0;
  function dispose() {
    actors?.dispose();
    assets?.dispose();
    renderer.dispose();
  }
  try {
    assets = await loadInfectedAssets({ THREE, mapData }, mobile);
    actors = createInfectedView({ gfx, policy: { mobile }, now: () => tick / 60 }, assets);
  } catch (error) {
    dispose();
    throw error;
  }

  async function run(count) {
    actors.reset();
    camera.position.set(0, count === 1 ? 1.48 : 1.2, 0);
    camera.updateMatrixWorld();
    const zombies = Array.from({ length: count }, (_, i) => ({
      kind: i % 3,
      id: i + 1,
      x: count === 1 ? 0 : ((i % 5) - 2) * 1.1,
      y: 0,
      z: count === 1 ? -.84 : -4 - 4 * Math.floor(i / 5),
      yaw: Math.PI,
      moving: false,
      attacking: false,
    }));
    const update = [], total = [];
    for (tick = 1; tick <= 45; tick++) {
      await new Promise(requestAnimationFrame);
      const snapshot = { phase: 'live', tick, zombies };
      const start = performance.now();
      actors.update(1 / 60, snapshot);
      const mid = performance.now();
      renderer.render(scene, camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const end = performance.now();
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('Invalid WebGL frame');
      if (tick > 10) {
        update.push(mid - start);
        total.push(end - start);
      }
    }
    const stats = actors.stats();
    const { calls, triangles } = renderer.info.render;
    if (stats.active !== count || stats.visible !== count || calls <= 1 || triangles <= stats.shadows * 2)
      throw Error('Incomplete actor frame ' + JSON.stringify({ count, stats, calls, triangles }));
    const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    return {
      requestedActors: count,
      samples: total.length,
      medianUpdateMs: median(update),
      medianUpdateRenderReadbackMs: median(total),
      finalFrame: { ...stats, calls, triangles },
    };
  }
  return { run, dispose, renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) };
}

const sibling = new URL('../../cordon-local/node_modules/playwright/index.mjs', import.meta.url);
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || (existsSync(sibling) ? sibling.href : 'playwright'));
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  await mkdir('.local/cordon', { recursive: true });
  const viewport = { width: 800, height: 500 };
  const page = await browser.newPage({ viewport, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text().slice(-1300));
  });
  // Only the empty host page is synthetic. Load all modules and assets unmodified.
  const url = 'http://127.0.0.1:' + port + '/bench';
  await page.route(url, route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,"><body style="margin:0">',
  }));
  await page.goto(url);
  const bench = await page.evaluateHandle(createBenchmark, { mobile: policy === 'mobile', mapId, viewport });
  try {
    const renderer = await bench.evaluate(b => b.renderer);
    console.log({ scope: 'stationary actors only', mapId, policy, viewport, renderer });
    for (const count of [1, 15, 22]) {
      const result = await bench.evaluate((b, n) => b.run(n), count);
      if (errors.length) throw Error(errors.join('\n'));
      await page.screenshot({ path: '.local/cordon/' + tag + count + '.png' });
      console.log(JSON.stringify(result));
    }
  } finally {
    await bench.evaluate(b => b.dispose());
    await bench.dispose();
  }
} finally {
  await browser.close();
}
