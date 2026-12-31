import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validCamera } from './scene-viewer.js';
import { getThree, loadStandaloneThree, bindThree } from './three-runtime.js';
import { loadMapRegistry, readMapManifest, mapCamera } from './maps/map-registry.js';

test('the standalone loader and renderer share r180 constructors without a legacy host', async () => {
  assert.throws(getThree);
  assert.throws(() => bindThree({ REVISION: '179' }));
  const [first, second] = await Promise.all([loadStandaloneThree(), loadStandaloneThree()]);
  assert.equal(first, second);
  assert.equal(first, getThree());
  assert.equal(first.REVISION, '180');
  const core = await import('./vendor/three-core.js');
  assert.equal(first.BufferGeometry, core.BufferGeometry);
  assert.equal(first.Material, core.Material);
  assert.equal(first.PMREMGenerator, core.PMREMGenerator);
  assert.throws(() => bindThree({ ...first }));
  const { GLTFLoader } = await import('./vendor/gltf-loader.js');
  const { scene } = await new GLTFLoader().parseAsync(JSON.stringify({
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], scene: 0, nodes: [{}],
  }), '');
  assert.ok(scene instanceof first.Object3D);
  assert.equal(globalThis.GH, undefined);
});

test('only the composition root locates the legacy host, only the adapter reads its debug table', async () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  for (const file of await readdir(dir, { recursive: true })) {
    if (!file.endsWith('.js') || file.endsWith('.test.js') || file === 'native-runtime.js') continue;
    const source = await readFile(join(dir, file), 'utf8');
    if (file !== 'bootstrap.js') assert.doesNotMatch(source, /\b(?:window|globalThis)\.GH\b/, file);
    if (!file.startsWith('vendor/')) assert.doesNotMatch(source, /\.debug\b|\bdebug\s*[:,}]/, file);
  }
});

test('viewer accepts only finite, plausible camera coordinates and field of view', () => {
  assert.ok(validCamera([1, 2, 3, -1, .1, 65]));
  for (const pose of [null, [], [1, 2, NaN, 0, 0, 65], [1, 2, 3, 0, 3, 65], [0, 0, 0, 0, 0, 0]])
    assert.ok(!validCamera(pose));
});

test('all ten viewer maps have a valid initial camera using only published resources', async () => {
  const json = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url)));
  const { maps } = await json('assets/maps/catalog.json');
  const { field } = await json('assets/training/catalog.json');
  assert.equal(maps.length + 1, 10);
  for (const map of maps) {
    const camera = mapCamera(map) ?? mapCamera(map,
      (await json('assets/maps/' + map.id + '/' + map.version + '/gameplay.json')).spawns);
    assert.ok(validCamera(camera), map.id);
  }
  // The field package keeps gameplay.json inside field.bin. The viewer must
  // resolve its camera without reading the simulation or an unpublished file.
  const camera = mapCamera(field);
  assert.ok(validCamera(camera), field.id);
  const { spawns } = await json('content/' + field.id + '/' + field.version + '/gameplay.json');
  const { pos: [x, y, z], yaw } = spawns[0];
  assert.deepEqual(camera, [x, y + 1.65, z, yaw, 0, 70]);
});

test('scene registry rejects duplicate routes, traversal and mismatched versions before GLB download', async () => {
  const ref = { id: 'favela', version: '1' };
  for (const maps of [[ref, ref], [{ ...ref, version: '..' }], [{ ...ref, id: '../x' }]]) {
    await assert.rejects(loadMapRegistry(undefined, () => Response.json({ schema: 1, maps })));
  }
  const map = JSON.parse(await readFile(new URL('../assets/maps/favela/1/manifest.json', import.meta.url)));
  const registry = { schema: 1, maps: [ref], manifests: { favela: map } };
  assert.equal(await readMapManifest(registry, ref), map);
  await assert.rejects(readMapManifest(registry, { ...ref, version: '2' }));
  map.sceneAsset = '../other.glb';
  await assert.rejects(readMapManifest(registry, ref));
});

test('standalone viewer and training respect released modes and fall back when the featured scene is absent', async () => {
  const { standaloneMaps, defaultScene } = await import('./maps/standalone.js');
  const refs = [
    { id: 'hotel', version: '3', modes: ['tdm'] },
    { id: 'rust', version: '1', modes: ['tdm'] },
    { id: 'favela', version: '1', modes: ['spectate'] },
  ];
  const manifests = {};
  for (const ref of refs) {
    const data = await readFile(new URL('../assets/maps/' + ref.id + '/' + ref.version + '/manifest.json', import.meta.url));
    manifests[ref.id] = Object.freeze(JSON.parse(data));
  }
  const registry = { schema: 1, maps: refs, manifests };
  const fetcher = () => ({ ok: true, json: () => registry });
  const viewer = await standaloneMaps(undefined, { fetcher });
  assert.deepEqual(viewer.map(m => m.id), ['hotel', 'rust', 'favela']);
  const featured = defaultScene(viewer);
  assert.equal(featured.id, 'favela');
  assert.equal(featured.canTrain, false);
  assert.ok(validCamera(mapCamera(featured)));
  const training = await standaloneMaps(undefined, { trainingOnly: true, fetcher });
  assert.deepEqual(training.map(m => m.id), ['hotel', 'rust']);
  assert.equal(defaultScene(training).id, 'hotel');
  assert.equal(defaultScene([]), undefined);
});
