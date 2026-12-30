import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { loadStandaloneThree } from './three-runtime.js';
import { mountMapScene } from './maps/map-scene.js';
import { createMapMaterials } from './maps/map-materials.js';
import { prepareStaticMap, trimStaticBatch } from './maps/static-batch.js';
import { prepareGltfScene } from './maps/gltf-scene.js';

// A tiny GLB with the same authored light flags and optional animated node as
// real maps. Exercise the actual download, verification and loader without DOM.
function fixture(t, animated = false) {
  const data = new Float32Array([0, 1, 0, 0, 0, 2, 0, 0]);
  const json = {
    asset: { version: '2.0' }, scene: 0,
    scenes: [{ nodes: [0], extras: { ghEnvironment: 'outdoor' } }],
    extensionsUsed: ['KHR_lights_punctual'],
    extensions: { KHR_lights_punctual: { lights: [{ type: 'directional' }] } },
    nodes: [{ name: 'sun', extensions: { KHR_lights_punctual: { light: 0 } },
      extras: { ghRender: { castShadow: true }, ghLight: { shadowCamera: { far: 500 } } } }],
    buffers: [{ byteLength: data.byteLength }],
  };
  if (animated) {
    json.bufferViews = [{ buffer: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 24 }];
    json.accessors = [{ bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 1, componentType: 5126, count: 2, type: 'VEC3' }];
    json.animations = [{ channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
      samplers: [{ input: 0, output: 1 }] }];
  }
  const text = JSON.stringify(json);
  const length = Math.ceil(text.length / 4) * 4;
  const bytes = Buffer.alloc(28 + length + data.byteLength);
  bytes.write('glTF');
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(length, 12);
  bytes.write('JSON', 16);
  bytes.write(text.padEnd(length), 20);
  bytes.writeUInt32LE(data.byteLength, 20 + length);
  bytes.write('BIN\0', 24 + length);
  Buffer.from(data.buffer).copy(bytes, 28 + length);
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  return { mapId: 'test', version: 1, sceneAsset: 'assets/maps/test/1/scene.glb',
    sceneBytes: bytes.length, sceneSHA256: createHash('sha256').update(bytes).digest('hex'),
    environment: { background: '596b77', fogColor: '657789', fogDensity: .02 } };
}

test('standalone and game mounts share verified map assets and keep independent shadow policies', async t => {
  const THREE = await loadStandaloneThree();
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const gfx = { scene, camera, renderer: { shadowMap: { type: THREE.PCFShadowMap } } };
  const mapData = fixture(t), original = new THREE.Texture(), outside = new THREE.Texture();
  scene.environment = original;
  const world = await mountMapScene({ THREE, gfx, mapData, fallbackEnvironment: () => outside });
  assert.equal(world.continuous, false);
  assert.equal(scene.children[0], world.root);
  assert.equal(scene.environment, outside);
  assert.equal(scene.fog.density, .02);
  assert.equal(scene.background.getHex(), 0x596b77);
  const { shadow } = world.root.getObjectByName('sun');
  assert.equal(shadow.autoUpdate, false);
  assert.equal(shadow.mapSize.width, 1024);
  assert.equal(shadow.camera.far, 500);
  gfx.quality = 'low';
  world.quality();
  assert.equal(shadow.mapSize.width, 512);
  shadow.needsUpdate = false;
  gfx.renderer.shadowMap.needsUpdate = false;
  world.recover();
  assert.equal(shadow.needsUpdate, true);
  assert.equal(gfx.renderer.shadowMap.needsUpdate, true);
  world.dispose();
  world.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(scene.fog, null);
  assert.equal(scene.environment, original);

  const engine = { runtime: { policy: { mobile: true } }, three: THREE, game: { envOut: outside }, ctx: { gfx, botCtx: { scene } } };
  gfx.quality = 'high';
  const cleanup = await prepareGltfScene({ engine, mapData });
  assert.equal(scene.environment, outside);
  assert.equal(scene.getObjectByName('sun').shadow.autoUpdate, true);
  assert.equal(scene.getObjectByName('sun').shadow.mapSize.width, 512);
  cleanup();
  assert.equal(scene.environment, original);
  assert.equal(scene.children.length, 0);
});

test('animated worlds request continuous rendering and update shadows with the mixer', async t => {
  const THREE = await loadStandaloneThree();
  const gfx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), renderer: { shadowMap: {} } };
  const world = await mountMapScene({ THREE, gfx, mapData: fixture(t, true) });
  assert.equal(world.continuous, true);
  const sun = world.root.getObjectByName('sun');
  assert.equal(sun.shadow.autoUpdate, true);
  world.frame(.25);
  assert.equal(sun.position.x, .5);
  world.dispose();
});

test('standalone verification retries corrupt cache and never replaces the live scene', async t => {
  const THREE = await loadStandaloneThree();
  const gfx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() };
  const mapData = fixture(t);
  mapData.sceneSHA256 = '0'.repeat(64);
  await assert.rejects(mountMapScene({ THREE, gfx, mapData }), /不一致/);
  assert.deepEqual(fetch.mock.calls.map(c => c.arguments[1].cache), ['force-cache', 'reload']);
  assert.equal(gfx.scene.children.length, 0);
});

test('compact batches skip interior runs without changing shadow or raycast geometry', async t => {
  const T = await loadStandaloneThree();
  const g = new T.BufferGeometry();
  const positions = [], indices = [];
  for (const x of [0, -20, 0, 20, 0]) {
    const i = positions.length / 3;
    positions.push(x, 0, -5, x + 1, 0, -5, x, 1, -5);
    for (let j = 0; j < 256; j++) indices.push(i, i + 1, i + 2);
  }
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  const original = g.index.array;
  const mesh = new T.Mesh(g, new T.MeshBasicMaterial());
  const camera = new T.PerspectiveCamera(70, 1, .05, 100);
  trimStaticBatch(mesh, T, true);
  const checks = t.mock.method(T.Frustum.prototype, 'intersectsBox');
  mesh.onBeforeRender(null, null, camera);
  const firstChecks = checks.mock.callCount();
  assert.ok(firstChecks > 0);
  const selected = g.index.array;
  assert.equal(g.drawRange.count, 3 * 256 * 3);
  assert.deepEqual(Array.from(g.index.array.slice(0, g.drawRange.count)),
    indices.filter(i => i < 3 || i >= 6 && i < 9 || i >= 12));
  mesh.onAfterRender();
  assert.equal(g.index.array, original);
  assert.equal(g.drawRange.count, Infinity);
  const version = g.index.version;
  mesh.onBeforeRender(null, null, camera);
  assert.equal(g.index.version, version, 'unchanged camera reuses the GPU index buffer');
  assert.equal(checks.mock.callCount(), firstChecks, 'identical transforms need no extra box tests');
  assert.equal(g.index.array, selected, 'a fresh WebGL context receives the selected indices');
  mesh.onAfterRender();

  mesh.position.x = .001;
  mesh.updateMatrixWorld();
  mesh.onBeforeRender(null, null, camera);
  assert.ok(checks.mock.callCount() > firstChecks, 'a changed object transform invalidates visibility');
  assert.equal(g.index.version, version, 'unchanged visible blocks require no new upload');
  mesh.onAfterRender();
  mesh.position.x = 0;
  mesh.updateMatrixWorld();

  camera.position.x = 20;
  camera.updateMatrixWorld();
  mesh.onBeforeRender(null, null, camera);
  assert.equal(g.index.array, original);
  assert.equal(g.index.version, version + 1, 'camera changed from compact to a contiguous range');
  assert.deepEqual(g.drawRange, { start: 3 * 256 * 3, count: 256 * 3 });
  mesh.onAfterRender();

  camera.position.x = 0;
  camera.updateMatrixWorld();
  mesh.onBeforeRender(null, null, camera);
  assert.equal(g.index.version, version + 2);
  mesh.onAfterRender();
  mesh.onBeforeShadow();
  assert.equal(g.index.array, original);
  assert.equal(g.index.version, version + 3, 'refresh the full index buffer for shadows');
  assert.equal(g.drawRange.count, Infinity);
  assert.deepEqual(g.index.updateRanges, []);
  mesh.onBeforeShadow();
  assert.equal(g.index.version, version + 3);
  mesh.onBeforeRender(null, null, camera);
  assert.equal(g.index.version, version + 4, 'rebind packed indices after a shadow refresh');
  assert.equal(g.index.array, selected);
  mesh.onAfterRender();
  camera.position.x = -20;
  camera.updateMatrixWorld();
  mesh.onBeforeRender(null, null, camera);
  assert.equal(g.index.array, original);
  assert.deepEqual(g.drawRange, { start: 256 * 3, count: 256 * 3 });
  mesh.onAfterRender();

  camera.position.x = 0;
  camera.updateMatrixWorld();
  mesh.onBeforeRender(null, null, camera);
  assert.notEqual(g.index.array, original);
  g.dispose();
  assert.equal(g.index.array, original);
  assert.equal(g.drawRange.count, Infinity);
  assert.equal(mesh.onBeforeShadow, T.Object3D.prototype.onBeforeShadow);
  assert.equal(mesh.onBeforeRender, T.Object3D.prototype.onBeforeRender);
  assert.equal(mesh.onAfterRender, T.Object3D.prototype.onAfterRender);
});

test('shared and mobile geometry use range trimming without streaming indices', async () => {
  const T = await loadStandaloneThree();
  for (const shared of [false, true]) {
    const root = new T.Group(), g = new T.PlaneGeometry(20, 20, 40, 40);
    const mesh = new T.Mesh(g, new T.MeshBasicMaterial());
    root.add(mesh);
    if (shared) root.add(mesh.clone());
    prepareStaticMap(root, T, true, shared);
    assert.notEqual(mesh.onBeforeRender, T.Object3D.prototype.onBeforeRender);
    assert.equal(g.index.usage, T.StaticDrawUsage);
    assert.equal(mesh.onBeforeShadow, T.Object3D.prototype.onBeforeShadow);
    g.dispose();
    assert.equal(mesh.onBeforeRender, T.Object3D.prototype.onBeforeRender);
  }
});

test('desktop ultra sharpens the existing opaque sample and restores the original program on downgrade', async () => {
  const T = await loadStandaloneThree();
  for (const mobile of [true, false]) {
    const gfx = { quality: 'ultra' };
    const materials = createMapMaterials(T, gfx, { mobile });
    const map = new T.Texture();
    const surface = new T.MeshStandardMaterial({ map });
    const mask = new T.MeshStandardMaterial({ map, alphaTest: .5 });
    const sky = new T.MeshBasicMaterial({ map });
    const authored = new T.MeshStandardMaterial({ map });
    const custom = authored.onBeforeCompile = () => {};
    const original = surface.onBeforeCompile, key = surface.customProgramCacheKey();
    const version = map.version;
    materials.apply({ userData: {}, material: [surface, mask, sky, authored] });
    materials.quality();
    const shader = { fragmentShader: '#include <map_fragment>' };
    surface.onBeforeCompile(shader);
    if (mobile) assert.equal(surface.onBeforeCompile, original);
    else {
      assert.notEqual(surface.customProgramCacheKey(), key);
      assert.equal((shader.fragmentShader.match(/texture2D\(/g) || []).length, 1);
      assert.match(shader.fragmentShader, /vMapUv, -0.35/);
    }
    assert.equal(mask.onBeforeCompile, original);
    assert.equal(sky.onBeforeCompile, original);
    assert.equal(authored.onBeforeCompile, custom);
    const revision = surface.version;
    materials.quality();
    assert.equal(surface.version, revision);
    gfx.quality = 'high';
    materials.quality();
    assert.equal(surface.onBeforeCompile, original);
    assert.equal(surface.customProgramCacheKey(), key);
    assert.equal(map.version, version);
  }
});
