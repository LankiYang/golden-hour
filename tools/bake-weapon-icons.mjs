// Run from the project root. Only local ES modules and models are used.
// node tools/bake-weapon-icons.mjs [--input assets/armoury.json] [--out .local/weapon-icons]
// By default repair missing and duplicated factory sets. To refresh artwork
// after a model change, pass --weapon <id> (repeatable) or --all.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { WEAPON_BY_ID, WEAPON_IDS } from '../client/weapon-catalog.js';
import { syncFactoryIcons, verifyWeaponIcons } from './armoury-icons.mjs';

const root = resolve(import.meta.dirname, '..');
const { values } = parseArgs({ options: {
  input: { type: 'string', default: 'assets/armoury.json' },
  out: { type: 'string', default: '.local/weapon-icons' },
  all: { type: 'boolean' }, weapon: { type: 'string', multiple: true },
} });
const input = resolve(values.input), out = resolve(values.out);
assert.notEqual(resolve(out, 'armoury.json'), input, 'Choose a separate output directory');
assert.ok(!values.all || !values.weapon, 'Use either --all or --weapon');
for (const id of values.weapon ?? []) assert.ok(WEAPON_IDS.includes(id), 'Unknown weapon ' + id);
const pack = JSON.parse(await readFile(input, 'utf8'));
assert.equal(pack.schema, 1);
const flat = new Map(pack.flat), shaded = { ...pack.shaded };
// Consider only the plain weapon IDs, never their loadout aliases. Keep the
// first owner of each image in wire order, reserving the grenade artwork.
const layers = id => [flat.get(id)?.sil, flat.get(id)?.line, shaded[id]];
const seen = layers('frag').map(url => new Set([url]));
const selected = WEAPON_IDS.filter(id => {
  const images = layers(id);
  const repair = images.some((url, i) => !url || seen[i].has(url));
  images.forEach((url, i) => seen[i].add(url));
  return values.all || (values.weapon ? values.weapon.includes(id) : repair);
});

const cardWidth = 720, cardHeight = 302;
const bytes = uri => Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
const dataUrl = (type, image) => 'data:image/' + type + ';base64,' + image.toString('base64');

// This function executes in the isolated WebGL page. Bake a depth plate for
// the flat icons, then a lit view of the same factory mesh for the card.
async function renderIcons({ weapons, cardWidth, cardHeight }) {
  const { loadStandaloneThree } = await import('/client/three-runtime.js');
  const T = await loadStandaloneThree();
  const { loadWeaponModel } = await import('/client/weapon-model.js');
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: false });
  renderer.setClearColor(0, 0);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 10);
  camera.position.z = 4;
  const scene = new T.Scene(), stage = new T.Group(), pivot = new T.Group();
  scene.add(stage, new T.HemisphereLight(0xfff2de, 0xb4c2d9, 3.65));
  stage.add(pivot);
  function light(color, intensity, x, y, z) {
    const lamp = new T.DirectionalLight(color, intensity);
    lamp.position.set(x, y, z);
    scene.add(lamp);
  }
  light(0xffe2c3, 4.8, -3, 5, 3);
  light(0xc1ddff, 7, 1, 3, -3);
  light(0xffead4, 2.7, 1, -.4, 4);
  light(0xfff0df, 1.1, -.5, -.4, 1);
  const depth = new T.ShaderMaterial({
    vertexShader: `
      varying float surface;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.);
        surface = 0.5 + (p.z + 4.0) * 4.0;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      varying float surface;
      void main() { gl_FragColor = vec4(surface, 0., 0., 1.); }`,
  });
  function capture(width, height, span) {
    renderer.setSize(width, height, false);
    const half = span / 2;
    Object.assign(camera, { left: -half, right: half, top: half * height / width, bottom: -half * height / width });
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/png');
  }
  const results = [];
  try {
    for (const { id, width } of weapons) {
      const model = await loadWeaponModel({ THREE: T, id });
      try {
        const gun = model.mesh;
        const bounds = new T.Box3().setFromObject(gun, true);
        const size = bounds.getSize(new T.Vector3());
        gun.position.copy(bounds.getCenter(new T.Vector3())).negate();
        pivot.add(gun);
        // Orthographic side elevation, muzzle right, 3% padding per side.
        stage.position.set(0, 0, 0);
        stage.rotation.z = 0;
        pivot.rotation.set(0, -Math.PI / 2, 0, 'YXZ');
        const span = size.z * 1.06;
        const aspect = span / (size.y + size.z * .06);
        const height = Math.round(width / aspect);
        scene.overrideMaterial = depth;
        const plate = capture(width * 8, height * 8, span);
        scene.overrideMaterial = null;
        // The full-colour cards show the barrel and top rail. Fit the
        // rotated vertices, not a padded box, to avoid cutting off barrels.
        stage.rotation.z = .068;
        pivot.rotation.set(0, -Math.PI / 2 - .22, -.18, 'YXZ');
        const rotated = new T.Box3().setFromObject(stage, true);
        const extent = rotated.getSize(new T.Vector3());
        stage.position.copy(rotated.getCenter(new T.Vector3())).negate();
        const fit = Math.max(extent.x / .95, extent.y * cardWidth / cardHeight / .9);
        const card = capture(cardWidth * 3, cardHeight * 3, fit);
        results.push({ id, width, height, aspect, len: size.z, plate, card });
      } finally {
        pivot.clear();
        model.dispose();
      }
    }
  } finally {
    depth.dispose();
    renderer.dispose();
  }
  return results;
}

async function bake(ids) {
  if (!ids.length) return [];
  const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({
    executablePath: process.env.GH_CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-gpu-shader-disk-cache',
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  const errors = [];
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const origin = 'http://127.0.0.1:19081';
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text().slice(0, 500)); });
    // Fulfil even the root document from memory. No game server or SDK
    // needs to be running and no browser request is forwarded to a host.
    await page.route('**/*', async route => {
      const url = new URL(route.request().url()), path = url.pathname;
      if (url.origin === origin) {
        if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Armoury</title>' });
        const js = /^\/client\/(?:vendor\/)?[\w-]+\.js$/.test(path);
        if (js || /^\/assets\/models\/[\w-]+\.glb$/.test(path)) {
          return route.fulfill({ path: root + path, contentType: js ? 'text/javascript' : 'model/gltf-binary' });
        }
      }
      errors.push('Unexpected resource ' + path);
      return route.abort();
    });
    await page.goto(origin);
    const weapons = ids.map(id => ({ id, width: WEAPON_BY_ID[id].slot === 'secondary' ? 192 : 320 }));
    const result = await page.evaluate(renderIcons, { weapons, cardWidth, cardHeight });
    assert.deepEqual(errors, []);
    return result;
  } finally { await browser.close(); }
}

async function whiteIcon(mask, width, height, scale) {
  const alpha = await sharp(mask, { raw: { width, height, channels: 1 } })
    .resize(width / scale, height / scale).greyscale().raw().toBuffer();
  const rgba = Buffer.alloc(alpha.length * 4, 255);
  let coverage = 0;
  for (let i = 0; i < alpha.length; i++) {
    rgba[i * 4 + 3] = alpha[i];
    coverage += alpha[i];
  }
  assert.ok(coverage > 255 * alpha.length * .03 && coverage < 255 * alpha.length * .9, 'Invalid icon coverage');
  return dataUrl('png', await sharp(rgba, { raw: { width: width / scale, height: height / scale, channels: 4 } })
    .png({ palette: true, colours: 256, dither: 0, compressionLevel: 9 }).toBuffer());
}

async function encode({ id, width, height, aspect, len, plate, card }) {
  const pixels = await sharp(bytes(plate)).ensureAlpha().raw().toBuffer();
  const w = width * 8, h = height * 8;
  assert.equal(pixels.length, w * h * 4);
  const mask = Buffer.alloc(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = pixels[i * 4 + 3];
  const sil = await whiteIcon(mask, w, h, 8);
  // Only cut large discontinuities between *visible* surfaces. A wireframe
  // or all triangle edges would turn small sights, screws and rails to noise.
  const step = Math.max(1, len * .0018 * 1020);
  for (let i = w; i < mask.length - w; i++) {
    const p = i * 4;
    if (pixels[p + 3] && ((pixels[p - 1] && Math.abs(pixels[p] - pixels[p - 4]) > step) ||
        (pixels[p - w * 4 + 3] && Math.abs(pixels[p] - pixels[p - w * 4]) > step))) {
      mask[i - w] = mask[i - 1] = mask[i] = mask[i + 1] = mask[i + w] = 0;
    }
  }
  const line = await whiteIcon(mask, w, h, 4);
  // Keep the alpha edge lossless. The full-size plate is also used by
  // high-density displays, while ordinary lobby slots are about 210px.
  const color = dataUrl('webp', await sharp(bytes(card)).resize(cardWidth, cardHeight)
    .webp({ quality: 84, alphaQuality: 100, smartSubsample: true, effort: 6 }).toBuffer());
  return { flat: { id, sil, line, aspect, len }, color };
}

async function comparison(ids) {
  const width = 1640, row = 186, height = 54 + ids.length * row;
  const layers = [], labels = ['Factory weapon', 'Original card', 'Silhouette', 'Line detail', 'Rendered card'];
  const text = (x, y, value) => '<text x="' + x + '" y="' + y + '">' + value.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</text>';
  let svg = '<svg width="' + width + '" height="' + height + '" xmlns="http://www.w3.org/2000/svg">';
  svg += '<g font-family="sans-serif" font-size="17" fill="#ffbb73">' +
    labels.map((s, i) => text(i ? 172 + 370 * (i - 1) : 24, 35, s)).join('') + '</g>';
  for (const [i, id] of ids.entries()) {
    const top = 54 + i * row;
    svg += '<rect width="100%" y="' + top + '" height="' + (row - 1) + '" fill="#211e1c"/>';
    svg += '<g font-family="sans-serif" font-size="18" fill="white">' + text(24, top + 98, WEAPON_BY_ID[id].short) + '</g>';
    const icon = flat.get(id);
    const images = [pack.shaded[id], icon.sil, icon.line, shaded[id]];
    for (const [col, uri] of images.entries()) {
      if (!uri) continue;
      const image = await sharp(bytes(uri)).resize(348, row - 28, { fit: 'contain', background: '#0000' }).png().toBuffer();
      layers.push({ input: image, left: 172 + 370 * col, top: top + 14 });
    }
  }
  layers.unshift({ input: Buffer.from(svg + '</svg>') });
  await sharp({ create: { width, height, channels: 3, background: '#110f0d' } })
    .composite(layers).png().toFile(resolve(out, 'comparison.png'));
}

for (const result of await bake(selected)) {
  const { flat: icon, color } = await encode(result);
  flat.set(result.id, { ...flat.get(result.id), ...icon });
  shaded[result.id] = color;
  console.log(result.id, result.width + '×' + result.height, icon.len.toFixed(3) + ' m');
}
const updated = syncFactoryIcons({ ...pack, flat: [...flat], shaded });
if (!values.weapon) verifyWeaponIcons(updated);
await mkdir(out, { recursive: true });
await comparison(selected.length ? selected : WEAPON_IDS);
await writeFile(resolve(out, 'armoury.json'), JSON.stringify(updated));
console.log('Baked', selected.length, 'factory weapons in', out);
