// Serve the complete field package locally. One page, one real selection per map.
// node tools/qa-local/renderer-catalog.mjs --base=http://127.0.0.1:18193/ --out=.local/integration/renderer-catalog
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mapCamera } from '../../client/maps/map-registry.js';
import { validCamera } from '../../client/scene-viewer.js';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18193/' },
  out: { type: 'string', default: '.local/integration/renderer-catalog' },
} });
const base = new URL(values.base);
assert.ok(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) &&
  !base.username && !base.password && !base.search && !base.hash && base.pathname.endsWith('/'),
  '--base must be an HTTP directory on loopback');
const first = 'cordon-field', out = resolve(values.out);
const start = new URL('renderer.html?map=' + first + '&quality=low', base);
const viewport = { width: 800, height: 450 };
const report = { ok: false, url: start.href, viewport, maps: [], errors: [], requests: 0 };
const received = new Set(), spawns = new Map();
let catalog, browser, current = first;
const error = message => report.errors.push([current, String(message).slice(0, 500)]);

// Observe the actual catalog and spawns consumed by the page. Don't follow
// redirects outside the origin or substitute any local checkout resources.
async function routePackage(route) {
  const request = route.request(), url = new URL(request.url());
  if (url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === base.origin)) return route.continue();
  if (url.origin !== base.origin || url.username || url.password || request.method() !== 'GET' ||
      !url.pathname.startsWith(base.pathname) || /\/dist\/game\.js$/i.test(decodeURIComponent(url.pathname)))
    throw Error('Blocked request ' + url.origin + url.pathname);
  const file = url.pathname.slice(base.pathname.length);
  const response = await route.fetch({ maxRedirects: 0 });
  try {
    assert.equal(response.status(), 200, 'HTTP ' + response.status() + ' for ' + file);
    if (file === 'assets/maps/catalog.json') catalog = await response.json();
    if (file.endsWith('/gameplay.json')) spawns.set(file, (await response.json()).spawns);
    received.add(file);
    report.requests++;
    await route.fulfill({ response });
  } finally {
    await response.dispose();
  }
}

// Read back the default framebuffer synchronously, before the compositor
// discards it. DOM screenshots alone can pass with a blank WebGL canvas.
function sampleFrame() {
  const view = window.mapViewer;
  const { renderer, camera } = view;
  const gl = renderer.getContext();
  if (globalThis.GH || renderer.domElement !== document.querySelector('canvas') ||
      !(gl instanceof WebGL2RenderingContext)) throw Error('Expected an independent WebGL 2 viewer');
  const before = view.stats().frames;
  view.render();
  const { frames, calls, triangles, lost, disposed, quality } = view.stats();
  if (lost || disposed || frames !== before + 1 || !calls || !triangles || quality !== 'low')
    throw Error('Viewer did not render a low-quality scene');
  const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
  const pixels = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('WebGL readback failed');
  let min = 255, max = 0;
  const colors = new Set();
  for (let y = 0; y < height; y += 5) for (let x = 0; x < width; x += 5) {
    const i = (y * width + x) * 4;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const light = (r + 2 * g + b) / 4;
    min = Math.min(min, light);
    max = Math.max(max, light);
    colors.add((r << 16) | (g << 8) | b);
  }
  const pose = [...camera.position.toArray(), camera.rotation.y, camera.rotation.x, camera.fov];
  return { pose, frames, calls, triangles, colors: colors.size, contrast: max - min };
}

async function ready(page, id, previous) {
  const handle = await page.waitForFunction(({ id, previous }) => {
    if (!document.querySelector('#retry').hidden) throw Error(document.querySelector('output').textContent);
    const stats = window.mapViewer?.stats();
    if (stats?.lost || stats?.disposed) throw Error('Viewer context lost or disposed');
    const maps = document.querySelector('#maps');
    return maps.value === id && !maps.disabled && document.querySelector('section').hidden && stats?.frames > previous;
  }, { id, previous }, { polling: 100, timeout: 120000 });
  await handle.dispose();
}

async function visit(page) {
  await page.goto(start.href, { waitUntil: 'domcontentloaded' });
  await ready(page, first, 0);
  const picker = page.locator('#maps');
  assert.ok(catalog?.manifests, 'Expected a packaged catalog with embedded manifests');
  const options = catalog.maps.map(({ id }) => [id, catalog.manifests[id].name]);
  assert.ok(options.some(([id]) => id === first), 'Missing stadium in the field package');
  assert.deepEqual(await picker.evaluate(el => Array.from(el.options, o => [o.value, o.label])), options);
  const ids = [first, ...catalog.maps.map(m => m.id).filter(id => id !== first)];
  let previous = 0;
  for (const id of ids) {
    current = id;
    if (id !== first) {
      await picker.selectOption({ value: id });
      await ready(page, id, previous);
    }
    const map = catalog.manifests[id];
    const expected = new URL(start);
    expected.searchParams.set('map', id);
    assert.equal(page.url(), expected.href);
    assert.equal(await page.title(), map.name + ' · Golden Hour');
    assert.equal(await page.locator('#quality').inputValue(), 'low');
    const frame = await page.evaluate(sampleFrame);
    previous = frame.frames;
    const row = { id, version: map.version, ...frame };
    report.maps.push(row);
    const asset = map.sceneAsset.replace(/\.glb$/, '.' + map.sceneSHA256.slice(0, 16) + '.bin');
    assert.ok(received.has(asset), 'Missing packed scene ' + asset);
    const pose = mapCamera(map, spawns.get('assets/maps/' + id + '/' + map.version + '/gameplay.json'));
    assert.ok(validCamera(pose) && validCamera(frame.pose) &&
      pose.every((n, i) => Math.abs(n - frame.pose[i]) < .001), 'Wrong camera for ' + id);
    assert.ok(frame.colors > 16 && frame.contrast > 8, 'Empty or flat framebuffer for ' + id);
    if (id === first || id === 'hotel' || id === 'favela') {
      row.image = id + '.jpg';
      await page.screenshot({ path: resolve(out, row.image), type: 'jpeg', quality: 68 });
    }
    assert.deepEqual(report.errors, []);
    console.log(id, frame.triangles, 'triangles,', frame.colors, 'sampled colors');
  }
}

await mkdir(out, { recursive: true });
try {
  const playwright = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
  const chromium = playwright.chromium ?? playwright.default?.chromium;
  browser = await chromium.launch({ headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-quic', '--enable-unsafe-swiftshader'] });
  report.browser = browser.version();
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  await context.route('**/*', route => routePackage(route).catch(async e => {
    error(e);
    await route.abort().catch(() => {});
  }));
  await context.routeWebSocket('**/*', socket => {
    error('Unexpected WebSocket');
    return socket.close();
  });
  await context.addInitScript(() => {
    window.WebTransport = window.RTCPeerConnection = window.webkitRTCPeerConnection = undefined;
  });
  const page = await context.newPage();
  page.on('pageerror', error);
  page.on('crash', () => error('Renderer crashed'));
  page.on('requestfailed', r => error(r.failure()?.errorText + ' ' + new URL(r.url()).pathname));
  page.on('console', m => {
    if (m.type() === 'error' || /WebGL.*(INVALID|out.of.memory|context.lost)|Shader Error|Multiple instances of Three/i.test(m.text()))
      error(m.text());
  });
  await visit(page);
  assert.deepEqual(report.errors, []);
  report.ok = true;
} catch (e) {
  if (!report.errors.length) error(e);
  throw e;
} finally {
  await browser?.close();
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
