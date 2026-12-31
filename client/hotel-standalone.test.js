import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { loadStandaloneThree } from './three-runtime.js';
import { mountStandaloneHotel } from './maps/hotel-standalone.js';
import { createStandaloneGlass } from './standalone-glass.js';
import { shaderTextures } from './scene-disposer.js';

const base = new URL('../assets/maps/hotel/3/', import.meta.url);
const json = async file => JSON.parse(await readFile(new URL(file, base)));

async function fixture(t, { failFirstImage = false } = {}) {
  const THREE = await loadStandaloneThree();
  const manifest = await json('manifest.json');
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const gfx = { scene, camera, quality: 'high', renderer: { shadowMap: {} } };
  const options = { THREE, gfx, mapData: { ...manifest, mapId: manifest.id }, bitmaps: [] };
  const fetchBlob = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async request => {
    const url = new URL(request.url || request);
    if (url.protocol === 'blob:') return fetchBlob(request);
    assert.equal(url.href, new URL('scene.glb', base).href);
    return new Response(await readFile(url));
  });
  // Decode the actual GLB's embedded WebP images. Any native boot dependency
  // must fail even when a second, unrelated host exists in the same tab.
  const define = (key, properties) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, ...properties });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  };
  for (const key of ['GH', 'GHBoot', 'GH_MAT_LITE']) {
    define(key, { get() { throw Error('Unexpected native host access ' + key); } });
  }
  define('self', { value: globalThis });
  define('createImageBitmap', { value: async (blob, resize) => {
    if (failFirstImage) { failFirstImage = false; throw Error('WebP decode failed'); }
    const image = blob instanceof Blob ? await loadImage(Buffer.from(await blob.arrayBuffer())) : blob;
    const canvas = createCanvas(resize?.resizeWidth ?? image.width, resize?.resizeHeight ?? image.height);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const bitmap = { closes: 0 };
    options.bitmaps.push(bitmap);
    canvas.close = () => { bitmap.closes++; canvas.closed = true; };
    return canvas;
  } });
  return options;
}

test('standalone hotel renders the verified v3 materials, props, pool, probes and GI without native globals', async t => {
  const options = await fixture(t);
  const { THREE, gfx } = options, { scene, camera } = gfx;
  const original = scene.environment = new THREE.Texture();
  const fog = scene.fog = new THREE.FogExp2(0xffffff, .01);
  const stages = new Set();
  const world = await mountStandaloneHotel({ ...options, staticShadows: false, onProgress: e => stages.add(e.stage) });
  t.after(() => world.dispose());
  assert.ok(options.bitmaps.every(image => image.closes <= 1), 'material variants must share a single bitmap release');
  assert.equal(options.bitmaps.filter(image => image.closes).length, 18, 'v3 uses nine RGB and alpha pairs');
  for (const stage of ['download', 'verify', 'parse', 'textures', 'lighting', 'mount']) assert.ok(stages.has(stage));
  assert.equal(world.continuous, true);
  assert.deepEqual(scene.children, [world.root]);
  assert.notEqual(scene.environment, original);
  assert.equal(scene.environment.mapping, THREE.EquirectangularReflectionMapping);
  assert.equal(scene.fog.density, options.mapData.environment.fogDensity);
  assert.equal(camera.layers.mask, 1);
  let sun, pool, props = 0, lights = 0;
  const materials = new Map();
  world.root.traverse(node => {
    if (node.isDirectionalLight) sun = node;
    if (node.isPointLight) lights++;
    if (node.userData.ghProp) props++;
    if (node.material?.uniforms?.uRipple) pool = node;
    if (node.material?.userData.ghSurface2) materials.set(node.material.name, node.material);
  });
  assert.equal(props, 101);
  assert.equal(lights, 10);
  assert.equal(materials.size, 39);
  const sky = world.root.getObjectByName('hotel-sky'), glows = world.root.getObjectByName('hotel-glows');
  assert.equal(sky.material.depthWrite, false);
  assert.equal(sky.material.uniforms.distant.value, true);
  assert.equal(glows.count, 305);
  const floor = materials.get('marbleFloor');
  assert.ok(floor.map && floor.normalMap && floor.roughnessMap);
  assert.equal(floor.envMap, scene.environment);
  assert.notEqual(materials.get('poolTile').envMap, floor.envMap);
  assert.equal(floor.defines.HOTEL_DETAIL, 1);
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} };
  floor.onBeforeCompile(shader);
  const volume = shader.uniforms.hotelLight.value;
  assert.ok(volume.isData3DTexture && volume.image.data.some(n => n > 0));
  assert.deepEqual([volume.image.width, volume.image.height, volume.image.depth], [60, 9, 92]);
  assert.equal(floor[shaderTextures][0], volume);
  assert.ok(shader.uniforms.grain.value.image.width > 1 && shader.uniforms.macroMap.value.image.width > 1);
  assert.ok(pool.layers.test(camera.layers));
  world.frame(.125);
  assert.equal(pool.material.uniforms.uTime.value, .125);
  assert.equal(sun.shadow.autoUpdate, true);
  gfx.quality = 'low';
  world.quality();
  assert.equal(sun.shadow.mapSize.width, 512);
  assert.equal(floor.defines.HOTEL_DETAIL, undefined);
  assert.equal(sky.material.uniforms.distant.value, false);
  assert.equal(glows.visible, false);
  gfx.renderer.shadowMap.needsUpdate = false;
  world.recover();
  assert.equal(gfx.renderer.shadowMap.needsUpdate, true);

  // Collision and breakage are owned by the training session, so a scene
  // reload must not duplicate or destroy the host's 124 panes.
  const defs = (await json('world.json')).glass;
  const glass = createStandaloneGlass({ THREE, scene, defs });
  t.after(() => glass.dispose());
  const pane = scene.getObjectByName('glass');
  assert.equal(pane.geometry.index.count, 124 * 6);
  const freed = new Set();
  const resources = [volume, shader.uniforms.grain.value, floor.map, floor.envMap, materials.get('plaster').roughnessMap];
  for (const resource of resources) resource.addEventListener('dispose', () => freed.add(resource));
  world.dispose();
  world.dispose();
  assert.ok(options.bitmaps.every(image => image.closes === 1), 'each decoded source is closed exactly once');
  world.frame(1);
  assert.equal(pool.material.uniforms.uTime.value, .125);
  assert.equal(freed.size, resources.length);
  assert.deepEqual(scene.children, [pane]);
  assert.equal(scene.fog, fog);
  assert.equal(scene.environment, original);
  assert.equal(scene.environmentIntensity, 1);
});

test('aborting a mobile hotel mount after hydration keeps the host intact', async t => {
  const options = await fixture(t);
  const { scene, renderer } = options.gfx;
  // Another material may still sample the RGB source after the original
  // roughness maps have been replaced by combined DataTextures.
  const { GLTFLoader } = await import('./vendor/gltf-loader.js');
  const parse = GLTFLoader.prototype.parseAsync;
  let borrowed;
  t.mock.method(GLTFLoader.prototype, 'parseAsync', async function(...args) {
    const gltf = await parse.apply(this, args);
    const ceiling = gltf.scene.getObjectsByProperty('isMesh', true).find(node => node.material.name === 'ceiling');
    borrowed = ceiling.material.roughnessMap.clone();
    const extra = new options.THREE.Mesh(new options.THREE.PlaneGeometry(), new options.THREE.MeshBasicMaterial({ map: borrowed }));
    gltf.scene.add(extra);
    return gltf;
  });
  const cancel = new AbortController();
  await assert.rejects(mountStandaloneHotel({
    ...options, policy: { mobile: true, textureLimit: 256 }, signal: cancel.signal,
    onProgress({ stage }) {
      if (stage !== 'mount') return;
      assert.ok(borrowed.image?.width && !borrowed.image.closed, 'the extra mesh still samples the RGB source');
      cancel.abort();
    },
  }), { name: 'AbortError' });
  assert.ok(options.bitmaps.every(image => image.closes === 1), 'mobile cancellation must release every size exactly once');
  assert.equal(scene.children.length, 0);
  assert.equal(scene.environment, null);
  assert.equal(scene.fog, null);
  assert.equal(renderer.shadowMap.needsUpdate, undefined);
});

test('a skipped WebP decode cannot silently mount an untextured hotel', async t => {
  const options = await fixture(t, { failFirstImage: true });
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(mountStandaloneHotel(options), /贴图解码失败/);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(options.gfx.scene.children.length, 0);
});
