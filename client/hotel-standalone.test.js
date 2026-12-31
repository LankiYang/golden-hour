import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { loadStandaloneThree } from './three-runtime.js';
import { mountStandaloneHotel } from './maps/hotel-standalone.js';
import { createStandaloneGlass } from './standalone-glass.js';
import { releaseLostContext, shaderTextures } from './scene-disposer.js';

const base = new URL('../assets/maps/hotel/3/', import.meta.url);
const json = async file => JSON.parse(await readFile(new URL(file, base)));

async function fixture(t, { failFirstImage = false } = {}) {
  const THREE = await loadStandaloneThree();
  const manifest = await json('manifest.json');
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const gfx = { scene, camera, quality: 'high', renderer: { shadowMap: {} } };
  const options = { THREE, gfx, mapData: { ...manifest, mapId: manifest.id }, bitmaps: [] };
  options.probes = [];
  options.scratch = 0;
  options.makeFilter = () => {
    options.scratch++;
    return {
      fromEquirectangular(source) {
        assert.equal(source.mapping, THREE.EquirectangularReflectionMapping);
        assert.ok(source.image.width && !source.image.closes);
        const target = new THREE.WebGLRenderTarget(384, 512);
        target.texture.mapping = THREE.CubeUVReflectionMapping;
        target.releases = 0;
        target.addEventListener('dispose', () => target.releases++);
        options.probes.push(target);
        return target;
      },
      dispose() { options.scratch--; },
    };
  };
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
  assert.equal(scene.environment.mapping, THREE.CubeUVReflectionMapping);
  assert.equal(scene.environment, options.probes[0].texture);
  assert.equal(options.scratch, 0);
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
  const beams = world.root.getObjectByName('hotel-sun-shafts');
  assert.ok(beams.isInstancedMesh && beams.visible && beams.material.depthTest && !beams.material.depthWrite);
  assert.equal(beams.count, 38);
  const direction = sun.target.position.clone().sub(sun.position).normalize();
  const matrix = new THREE.Matrix4(), axis = new THREE.Vector3();
  const { shafts } = world.root.children.find(node => node.userData.ghHotel).userData.ghHotel;
  for (const [i, spec] of shafts.entries()) {
    beams.getMatrixAt(i, matrix);
    assert.ok(matrix.determinant() > 0, 'both window orientations have outward-facing polygons');
    assert.ok(axis.setFromMatrixColumn(matrix, 2).distanceTo(direction.clone().multiplyScalar(spec.maxLen)) < .00001);
    const center = new THREE.Vector3(0, 0, -.5).applyMatrix4(matrix);
    assert.ok(Math.abs(center[spec.axis] - spec.pos) < .00001);
    assert.ok(Math.abs(center.y - (spec.y0 + spec.y1) / 2) < .00001);
  }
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
  assert.equal(beams.visible, false);
  gfx.renderer.shadowMap.needsUpdate = false;
  world.recover();
  assert.equal(options.scratch, 0);
  assert.equal(scene.environment, options.probes[2].texture);
  assert.equal(floor.envMap, scene.environment);
  assert.equal(materials.get('poolTile').envMap, options.probes[3].texture);
  assert.deepEqual(options.probes.map(target => target.releases), [1, 1, 0, 0]);
  assert.equal(gfx.renderer.shadowMap.needsUpdate, true);

  // Collision and breakage are owned by the training session, so a scene
  // reload must not duplicate or destroy the host's 124 panes.
  const defs = (await json('world.json')).glass;
  const glass = createStandaloneGlass({ THREE, scene, defs });
  t.after(() => glass.dispose());
  const pane = scene.getObjectByName('glass');
  assert.equal(pane.geometry.index.count, 124 * 6);
  const freed = new Set();
  const resources = [volume, shader.uniforms.grain.value, floor.map, floor.envMap, materials.get('plaster').roughnessMap,
    beams, beams.material, beams.geometry];
  for (const resource of resources) resource.addEventListener('dispose', () => freed.add(resource));
  world.dispose();
  world.dispose();
  world.recover();
  assert.deepEqual(options.probes.map(target => target.releases), [1, 1, 1, 1]);
  assert.ok(options.bitmaps.every(image => image.closes === 1), 'each decoded source is closed exactly once');
  world.frame(1);
  assert.equal(pool.material.uniforms.uTime.value, .125);
  assert.equal(freed.size, resources.length);
  assert.deepEqual(scene.children, [pane]);
  assert.equal(scene.fog, fog);
  assert.equal(scene.environment, original);
  assert.equal(scene.environmentIntensity, 1);
});

test('hotel planar capture clips below the floor, caches a static view, and releases GPU targets across quality and context changes', async t => {
  const options = await fixture(t);
  const { THREE, gfx } = options, { scene, camera, renderer } = gfx;
  const world = await mountStandaloneHotel(options);
  t.after(() => world.dispose());
  const floors = [], actor = new THREE.Mesh();
  scene.add(actor);
  world.root.traverse(node => {
    if (node.material?.defines?.HOTEL_PLANAR) floors.push(node);
  });
  assert.deepEqual(new Set(floors.map(node => node.material.name)),
    new Set(['marbleFloor', 'oakFloor', 'kitchenFloor', 'terraceStone']));
  const floor = floors.find(node => node.material.name === 'marbleFloor').material;
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} };
  floor.onBeforeCompile(shader);
  const { hotelPlanar, hotelPlanarPower, hotelFloor, hotelPlanarVP } = shader.uniforms;
  assert.deepEqual(hotelFloor.value.toArray(), [1, 0, 6.5]);
  assert.match(shader.fragmentShader, /textureLod\(hotelPlanar/);
  let now = 0, draws = 0, fail = false;
  t.mock.method(performance, 'now', () => now);
  const previous = {}, targets = new Set();
  let active = previous, releases = 0;
  Object.assign(renderer, {
    shadowMap: { autoUpdate: true, needsUpdate: true, enabled: true },
    getRenderTarget: () => active, getActiveCubeFace: () => 2, getActiveMipmapLevel: () => 3,
    setRenderTarget(value, face, level) {
      if (value === previous) assert.deepEqual([face, level], [2, 3]);
      active = value;
    },
    clear() {},
    render(rendered, mirror) {
      draws++;
      assert.equal(rendered, scene);
      assert.deepEqual([active.width, active.height], [512, 288]);
      assert.equal(active.texture.generateMipmaps, true);
      assert.equal(active.texture, hotelPlanar.value);
      assert.ok(floor[shaderTextures].includes(active.texture));
      if (!targets.has(active)) {
        targets.add(active);
        active.addEventListener('dispose', () => releases++);
      }
      assert.equal(renderer.shadowMap.autoUpdate, false);
      assert.equal(renderer.shadowMap.needsUpdate, false);
      assert.equal(mirror.position.y, -camera.position.y);
      const direction = camera.getWorldDirection(new THREE.Vector3());
      direction.y *= -1;
      assert.ok(mirror.getWorldDirection(new THREE.Vector3()).distanceTo(direction) < .00001);
      assert.ok(new THREE.Vector3(0, 1, -6).project(mirror).z > -1);
      assert.ok(new THREE.Vector3(0, -1, -6).project(mirror).z < -1);
      assert.ok(floors.every(node => !mirror.layers.test(node.layers) && camera.layers.test(node.layers)));
      assert.ok(mirror.layers.test(scene.getObjectByName('hotel-sky').layers));
      assert.ok(!mirror.layers.test(scene.getObjectByName('hotel-sun-shafts').layers));
      assert.ok(!mirror.layers.test(actor.layers));
      if (fail) throw Error('draw failed');
    },
  });
  camera.position.set(0, 1.65, 0);
  camera.rotation.set(-.24, .07, .11, 'YXZ');
  world.frame();
  assert.equal(draws, 0, 'main view initializes the shadow atlas');
  renderer.shadowMap.enabled = false;
  world.frame();
  assert.equal(draws, 1);
  assert.ok(hotelPlanarVP.value.elements.every(Number.isFinite));
  assert.equal(hotelPlanarPower.value, 1);
  camera.position.x = .2;
  now = 80;
  world.frame();
  assert.equal(draws, 1);
  now = 84;
  world.frame();
  assert.equal(draws, 2);
  now += 500;
  world.frame();
  assert.equal(draws, 2, 'stationary camera reuses its reflection');
  camera.rotation.x = Math.PI / 2;
  world.frame();
  assert.equal(draws, 2);
  assert.equal(hotelPlanarPower.value, 0);
  camera.rotation.x = -.24;
  fail = true;
  assert.throws(() => world.frame(), /draw failed/);
  fail = false;
  assert.equal(active, previous);
  assert.deepEqual(renderer.shadowMap, { autoUpdate: true, needsUpdate: true, enabled: false });
  gfx.quality = 'medium';
  world.quality();
  world.frame();
  assert.equal(targets.size, 1);
  assert.equal(releases, 1);
  assert.equal(floor.defines.HOTEL_PLANAR, undefined);
  assert.ok(!floor[shaderTextures].some(tex => tex.isRenderTargetTexture));
  assert.equal(hotelPlanar.value, null);
  gfx.quality = 'ultra';
  world.quality();
  world.frame();
  assert.equal(targets.size, 2);
  releaseLostContext(scene);
  assert.equal(releases, 2);
  assert.deepEqual(options.probes.map(target => target.releases), [1, 1]);
  assert.equal(hotelPlanar.value, null);
  world.recover();
  world.frame();
  assert.equal(targets.size, 3);
  world.dispose();
  world.dispose();
  assert.equal(releases, 3);
  assert.equal(hotelPlanar.value, null);
});

test('mobile hotel keeps its baked probes without allocating shafts or a mirror even at ultra', async t => {
  const options = await fixture(t);
  const { gfx } = options;
  gfx.quality = 'ultra';
  gfx.camera.position.y = 1.65;
  gfx.renderer.setRenderTarget = () => assert.fail('unexpected mobile capture');
  const world = await mountStandaloneHotel({ ...options, policy: { mobile: true, textureLimit: 256 } });
  t.after(() => world.dispose());
  world.frame();
  const floor = world.root.getObjectByName('marbleFloor-3').material;
  assert.equal(floor.envMap, gfx.scene.environment);
  assert.equal(floor.defines.HOTEL_PLANAR, undefined);
  assert.equal(world.root.getObjectByName('hotel-sun-shafts'), undefined);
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

test('failure filtering the second hotel probe restores the host render target and frees the first result', async t => {
  const options = await fixture(t);
  const { renderer, scene } = options.gfx;
  const previous = {};
  let target = previous;
  renderer.getRenderTarget = () => target;
  renderer.setRenderTarget = value => { target = value; };
  renderer.xr = { enabled: true };
  const create = options.makeFilter;
  options.makeFilter = () => {
    const filter = create();
    let next = 0;
    return {
      dispose: filter.dispose,
      fromEquirectangular(texture) {
        if (!next++) return filter.fromEquirectangular(texture);
        target = {};
        renderer.xr.enabled = false;
        throw Error('second probe failed');
      },
    };
  };
  await assert.rejects(mountStandaloneHotel(options), /second probe failed/);
  assert.equal(renderer.xr.enabled, true);
  assert.equal(target, previous);
  assert.equal(options.scratch, 0);
  assert.deepEqual(options.probes.map(item => item.releases), [1]);
  assert.ok(options.bitmaps.every(image => image.closes === 1));
  assert.equal(scene.children.length, 0);
  assert.equal(scene.environment, null);
});

test('a skipped WebP decode cannot silently mount an untextured hotel', async t => {
  const options = await fixture(t, { failFirstImage: true });
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(mountStandaloneHotel(options), /贴图解码失败/);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(options.gfx.scene.children.length, 0);
});
