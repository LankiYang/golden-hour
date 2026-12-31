import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { getEventListeners } from 'node:events';
import * as THREE from 'three';
import { loadInfectedAssets, createInfectedView } from './modes/infected-view.js';
import { bindThree } from './three-runtime.js';
import { SceneLayers } from './scene-layers.js';
import { createSceneDisposer, releaseLostContext } from './scene-disposer.js';
import { ONLINE_TIMING, SOLO_TIMING } from './session-timing.js';

const field = { mapId: 'cordon-field', version: '1', sceneAsset: 'assets/maps/cordon-field/1/scene.glb' };
const harbor = { mapId: 'grayharbor', version: '1', sceneAsset: 'assets/maps/grayharbor/1/scene.glb' };
const kinds = ['walker', 'runner', 'brute'];
const fixture = JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{}] });
const hash = createHash('sha256').update(fixture).digest('hex');
const entry = file => ({ file, bytes: fixture.length, sha256: hash });
function manifest() {
  const config = { props: {} };
  for (const kind of kinds) {
    config[kind] = {};
    for (const lod of [1, 2, 3]) config[kind][lod] = entry(kind + '-lod' + lod + '.glb');
  }
  for (const prop of ['drone', 'ammo', 'med']) config.props[prop] = entry(prop + '.glb');
  return config;
}

test('infected templates use the host Three namespace and fetch the selected LODs and props', async () => {
  for (const [mapData, low, levels] of [[field, true, [2, 3]], [harbor, true, [3]], [harbor, false, [2, 3]]]) {
    const stages = [], files = [];
    const fetcher = async url => {
      if (url.pathname.endsWith('/actors.json')) return Response.json(manifest());
      files.push(url.pathname.split('/').pop());
      assert.equal(url.searchParams.get('v'), mapData === field && url.pathname.includes('-lod') ? hash : null);
      return new Response(fixture);
    };
    const assets = await loadInfectedAssets({ THREE, mapData, fetcher, onProgress: e => stages.push(e.stage) }, low);
    assert.deepEqual(stages, ['actors']);
    assert.equal(assets.THREE, THREE);
    const props = mapData === field ? ['ammo', 'drone', 'med'] : [];
    assert.deepEqual(Object.keys(assets.props).sort(), props);
    assert.equal(assets.rigs.length, 3);
    for (const rig of assets.rigs) {
      assert.deepEqual(Object.keys(rig).map(Number), levels);
      for (const lod of levels) assert.ok(rig[lod].root instanceof THREE.Group);
    }
    assert.equal(files.length, 3 * levels.length + props.length);
    assets.dispose();
    assets.dispose();
  }
});

test('reject a corrupt prop and stop the remaining infected downloads', async () => {
  const meta = manifest();
  meta.props.drone.sha256 = '0'.repeat(64);
  const stopped = [];
  const fetcher = async (url, { signal }) => {
    if (url.pathname.endsWith('/actors.json')) return Response.json(meta);
    if (url.pathname.endsWith('/drone.glb')) return new Response(fixture);
    return new Promise((_, reject) => signal.addEventListener('abort', () => {
      stopped.push(url);
      reject(signal.reason);
    }, { once: true }));
  };
  await assert.rejects(loadInfectedAssets({ THREE, mapData: field, fetcher }, true), /道具版本不匹配/);
  assert.equal(stopped.length, 8);
});

test('aborting during GLB parse frees completed and late templates exactly once', async t => {
  bindThree(THREE);
  const { GLTFLoader } = await import('./vendor/gltf-loader.js');
  const controller = new AbortController();
  const disposed = [];
  t.mock.method(GLTFLoader.prototype, 'parseAsync', async () => {
    const scene = new THREE.Group(), index = disposed.length;
    const mesh = new THREE.Mesh();
    disposed.push(0);
    mesh.geometry.addEventListener('dispose', () => disposed[index]++);
    scene.add(mesh);
    if (index === 1) controller.abort();
    return { scene };
  });
  const fetcher = async url => url.pathname.endsWith('/actors.json') ? Response.json(manifest()) : new Response(fixture);
  await assert.rejects(loadInfectedAssets({ mapData: harbor, signal: controller.signal, fetcher }, true), { name: 'AbortError' });
  assert.deepEqual(disposed, [1, 1]);
});

function graphics(quality = 'high') {
  const camera = new THREE.PerspectiveCamera(70, 1, .05, 200);
  camera.position.y = 1.6;
  camera.updateMatrixWorld();
  return { scene: new THREE.Scene(), camera, quality };
}
const enemy = (id, kind = 0, z = -3) => ({ id, kind, x: 0, y: 0, z, yaw: 0, moving: false, attacking: false });
const live = (tick, ...zombies) => ({ phase: 'live', tick, zombies });
const empty = { active: 0, visible: 0, dying: 0, pooled: 0, shadows: 0, lods: [0, 0, 0] };

function simpleRig() {
  const root = new THREE.Group(), mesh = new THREE.SkinnedMesh(), spine = new THREE.Bone();
  spine.name = 'spine';
  mesh.add(spine);
  mesh.bind(new THREE.Skeleton([spine]));
  root.add(mesh);
  return { root, mesh, spine, dispose: createSceneDisposer(root) };
}

test('harbor clones own their skeletons, reuse by kind, limit shadows and release without disposing the source', () => {
  const gfx = graphics('low'), layers = new SceneLayers(gfx.scene);
  const { root, mesh, spine, dispose } = simpleRig();
  const assets = { THREE, rigs: kinds.map(() => ({ 3: { root } })), props: {} };
  let time = 10;
  const view = createInfectedView({ gfx, layers, now: () => time }, assets);
  const group = gfx.scene.getObjectByName('grayharbor-infected');
  assert.equal(layers.owners.get(group), 'shared');
  const zombies = Array.from({ length: 26 }, (_, id) => enemy(id, id < 18 ? 0 : id < 23 ? 1 : 2));
  view.update(.02, live(1, ...zombies, enemy(30, 0, 20), enemy(31, 1, -60)));
  assert.deepEqual(view.stats(), { ...empty, active: 28, visible: 27, shadows: 22, lods: [0, 0, 27] });
  const [shadows, first, second] = group.children;
  const transform = new THREE.Matrix4();
  shadows.getMatrixAt(0, transform);
  assert.ok(Math.abs(transform.elements[13] - .022) < 1e-6);
  const clone = first.getObjectByProperty('isSkinnedMesh', true);
  assert.equal(clone.geometry, mesh.geometry);
  assert.notEqual(clone.skeleton, mesh.skeleton);
  assert.equal(clone.skeleton.bones[0], first.getObjectByName('spine'));
  assert.notEqual(clone.skeleton.bones[0], second.getObjectByName('spine'));
  assert.equal(spine.rotation.x, 0);
  let releases = 0, shadowReleases = 0, sourceReleases = 0;
  clone.skeleton.dispose = () => releases++;
  shadows.addEventListener('dispose', () => shadowReleases++);
  mesh.geometry.addEventListener('dispose', () => sourceReleases++);
  view.hit({ id: 0 });
  time += .04;
  view.update(.04, live(1));
  assert.ok(clone.skeleton.bones[0].rotation.x > .2);
  view.hit({ id: 0, kill: true });
  time += .4;
  view.update(.04, live(1));
  assert.equal(view.stats().dying, 1);
  assert.ok(first.rotation.x < -1.4);
  time += .8;
  view.update(.04, live(1));
  assert.equal(view.stats().pooled, 1);
  assert.equal(view.stats().dying, 0);
  view.reset();
  assert.deepEqual(view.stats(), { ...empty, pooled: 22 });
  assert.equal(group.children.length, 1);
  assert.equal(group.children[0], shadows);
  assert.equal(first.parent, null);
  view.update(.02, live(1, enemy(0)));
  assert.equal(view.stats().pooled, 21);
  assert.equal(view.stats().visible, 1);
  assert.equal(group.children.length, 2);
  assert.ok(group.getObjectByName('spine'));
  view.update(.02, live(2));
  assert.equal(view.stats().active, 1);
  time += .17;
  view.update(.02, live(2));
  assert.equal(view.stats().active, 0);
  view.dispose();
  view.dispose();
  view.update(.02, live(3, enemy(0)));
  assert.deepEqual(view.stats(), empty);
  assert.equal(layers.owners.size, 0);
  assert.equal(group.parent, null);
  assert.equal(releases, 1);
  assert.equal(shadowReleases, 1);
  assert.equal(sourceReleases, 0);
  dispose();
});

test('context loss covers both a LOD evicted by pool overflow and a pooled skeleton outside the scene', () => {
  const gfx = graphics(), near = simpleRig(), far = simpleRig();
  const rigs = [{ 2: near, 3: far }, {}, {}];
  const view = createInfectedView({ gfx }, { THREE, rigs, props: {} });
  const losses = [];
  for (const [name, rig] of [['near', near], ['far', far]]) {
    rig.mesh.geometry.addEventListener('dispose', event => { if (event.gpuOnly) losses.push(name); });
  }
  // All 16 pool slots go to distant walkers. Only the 17th walker uses LOD2.
  const crowd = Array.from({ length: 16 }, (_, id) => enemy(id, 0, -40));
  view.update(.02, live(1, ...crowd, enemy(16)));
  assert.deepEqual(view.stats().lods, [0, 1, 16]);
  const pooled = gfx.scene.getObjectByProperty('isSkinnedMesh', true).skeleton;
  pooled.computeBoneTexture();
  const texture = pooled.boneTexture;
  let textureReleases = 0;
  texture.addEventListener('dispose', () => textureReleases++);
  view.reset();
  releaseLostContext(gfx.scene);
  assert.deepEqual(losses, []);
  assert.equal(textureReleases, 0);
  view.contextLost();
  assert.deepEqual(losses.sort(), ['far', 'near']);
  assert.equal(textureReleases, 1);
  assert.equal(pooled.boneTexture, texture);
  view.update(.02, live(2, enemy(18)));
  assert.deepEqual(view.stats().lods, [0, 1, 0]);
  view.dispose();
  view.contextLost();
  assert.deepEqual(losses, ['far', 'near']);
  near.dispose();
  far.dispose();
});

test('only the displayed LOD is mounted and the native room can recover detached skins', () => {
  const gfx = graphics(), near = simpleRig(), far = simpleRig();
  const canvas = new EventTarget();
  gfx.renderer = { domElement: canvas };
  const layers = new SceneLayers(gfx.scene);
  let time = 0;
  const view = createInfectedView({ gfx, layers, now: () => time }, { THREE, rigs: [{ 2: near, 3: far }], props: {} });
  assert.equal(getEventListeners(canvas, 'webglcontextlost').length, 1);
  const group = gfx.scene.getObjectByName('grayharbor-infected');
  function frame(tick, ...states) {
    // LOD selection runs before movement. Sample the next selection at the new position.
    const snapshot = live(tick, ...states);
    for (let i = 0; i < 2; i++) {
      time += .25;
      view.update(.05, snapshot);
    }
    gfx.scene.updateMatrixWorld();
  }
  frame(1, enemy(1));
  const actor = group.children[1], close = actor.children[0];
  const nearSkin = close.getObjectByProperty('isSkinnedMesh', true).skeleton;
  nearSkin.computeBoneTexture();
  const texture = nearSkin.boneTexture;
  let released = 0, nearLosses = 0;
  texture.addEventListener('dispose', () => released++);
  near.mesh.geometry.addEventListener('dispose', e => { if (e.gpuOnly) nearLosses++; });
  frame(2, enemy(1, 0, -40), enemy(2));
  assert.equal(actor.children.length, 1);
  assert.equal(close.parent, null);
  const distant = actor.children[0];
  assert.notEqual(distant, close);
  // The second actor shares the near geometry, but owns a different skeleton.
  releaseLostContext(gfx.scene);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(nearLosses, 1);
  assert.equal(released, 1);
  assert.equal(nearSkin.boneTexture, texture);
  frame(3, enemy(1, 0, 40));
  assert.equal(actor.children.length, 0);
  assert.equal(view.stats().shadows, 0);
  frame(4, enemy(1));
  assert.equal(actor.children[0], close);
  assert.equal(nearSkin.bones[0].matrixWorld.elements[14], -3);
  assert.equal(view.stats().shadows, 1);
  frame(5, enemy(1, 0, -40));
  assert.equal(actor.children[0], distant);
  view.reset();
  assert.equal(actor.parent, null);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(released, 2);
  assert.equal(nearLosses, 2);
  frame(6, enemy(3));
  assert.equal(actor.parent, group);
  assert.equal(actor.children[0], close);
  assert.equal(view.stats().visible, 1);
  view.dispose();
  assert.equal(getEventListeners(canvas, 'webglcontextlost').length, 0);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(released, 3);
  assert.equal(nearLosses, 2);
  near.dispose();
  far.dispose();
});

const fieldAssets = new URL('../.local/cordon/assets/maps/cordon-field/1/', import.meta.url);
test('only a followed stadium camera clips a head or torso that encloses the eye',
  { skip: !existsSync(new URL('actors.json', fieldAssets)) }, async t => {
    const fetcher = async url => new Response(await readFile(new URL(url.pathname.split('/').pop(), fieldAssets)));
    const assets = await loadInfectedAssets({ THREE, mapData: field, fetcher }, false);
    const gfx = graphics();
    let time = 10;
    const view = createInfectedView({ gfx, now: () => time }, assets);
    t.after(() => { view.dispose(); assets.dispose(); });
    const eye = gfx.camera.position;
    for (const [kind, height] of [[0, 1.62], [1, 1.03], [2, 1.62]]) {
      const snapshot = live(kind + 1, { ...enemy(1, kind, -.12), yaw: Math.PI }, enemy(2, kind, -.85));
      const render = (watching, z = 0) => {
        eye.set(0, height, z);
        gfx.camera.updateMatrixWorld();
        time += .02;
        view.update(.02, snapshot, watching);
        const { active, visible, shadows } = view.stats();
        return [active, visible, shadows];
      };
      assert.deepEqual(render(false), [2, 2, 2]);
      assert.deepEqual(render(true), [2, 1, 1]);
      assert.deepEqual(render(false), [2, 2, 2]);
      assert.deepEqual(render(true), [2, 1, 1]);
      assert.deepEqual(render(true, .8), [2, 2, 2]);
      view.reset();
    }
  });

test('the stadium renders all three rigs with independent local and online timing, detail and death',
  { skip: !existsSync(new URL('actors.json', fieldAssets)) }, async t => {
    const fetcher = async url => new Response(await readFile(new URL(url.pathname.split('/').pop(), fieldAssets)));
    const assets = await loadInfectedAssets({ THREE, mapData: field, fetcher }, false);
    let time = 10;
    const now = () => time;
    const local = graphics(), online = graphics();
    const a = createInfectedView({ gfx: local, now, timing: SOLO_TIMING }, assets);
    const b = createInfectedView({ gfx: online, now, timing: ONLINE_TIMING, policy: { mobile: true } }, assets);
    t.after(() => { a.dispose(); b.dispose(); assets.dispose(); });
    const zombies = Array.from({ length: 6 }, (_, i) => enemy(i + 1, i % 3, -2 - i));
    const initial = live(1, ...zombies);
    a.update(.02, initial);
    b.update(.02, initial);
    assert.deepEqual(a.stats().lods, [1, 3, 2]);
    assert.deepEqual(b.stats().lods, [1, 1, 4]);
    const rootA = local.scene.getObjectByName('cordon-infected');
    const rootB = online.scene.getObjectByName('cordon-infected');
    const moved = live(2, ...zombies.map(actor => ({ ...actor, x: 1, moving: true, attacking: true })));
    time += .04;
    a.update(.04, moved);
    b.update(.04, moved);
    assert.equal(rootA.children[1].position.x, 0);
    assert.ok(Math.abs(rootB.children[1].position.x - .08) < 1e-6);
    time += .05;
    a.update(.05, moved);
    assert.ok(Math.abs(rootA.children[1].position.x - .5) < 1e-6);
    a.hit({ id: 1, dir: [0, 0, 1], kill: true, head: true });
    a.hit({ id: 2, dir: [1, 0, 0], kill: false });
    const remaining = live(3, ...moved.zombies.slice(1));
    for (let frame = 0; frame < 58; frame++) {
      time += .04;
      a.update(.04, remaining);
    }
    rootA.updateMatrixWorld();
    rootA.traverse(node => assert.ok(node.matrixWorld.elements.every(Number.isFinite)));
    assert.equal(a.stats().dying, 1);
    assert.equal(b.stats().dying, 0);
    time += .1;
    a.update(.04, remaining);
    assert.equal(a.stats().active, 5);
    assert.equal(a.stats().pooled, 1);
    assert.equal(rootA.children.length, 6); // Five active actors and one shadow batch.
    for (const actor of rootA.children.slice(1)) assert.equal(actor.children.length, 1);
    a.update(.04, { tick: 4, phase: 'end' });
    assert.deepEqual(a.stats(), { ...empty, pooled: 6 });
    assert.equal(rootA.children.length, 1);
    assert.equal(rootA.getObjectByProperty('isBone', true), undefined);
    time += .25;
    a.update(.04, live(5, ...zombies));
    assert.deepEqual(a.stats(), { ...empty, active: 6, visible: 6, shadows: 6, lods: [1, 3, 2] });
    a.dispose();
    b.update(.02, moved);
    assert.equal(b.stats().visible, 6);
  });
