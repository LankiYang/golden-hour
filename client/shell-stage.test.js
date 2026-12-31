import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import { createActorView } from './actor-view.js';
import { createShellStage } from './shell-stage.js';
import { startupPolicy } from './performance-policy.js';
import { borrowRenderSurface } from './render-surface.js';
import { restoreTrainingSurface } from './match-view.js';
import { loadStandaloneThree } from './three-runtime.js';
import { PRIMARY_WEAPON_IDS } from './weapon-catalog.js';
import { loadWeaponModel } from './weapon-model.js';

const THREE = await loadStandaloneThree();

// Exercise the shipped operator, animation, attachments, lights, shadows,
// build loader and borrowed surface. Only browser IO and WebGL are replaced.
async function setup(t, { mobile = false, primary = 'ar', fetchAsset, antialias = 'auto' } = {}) {
  const frames = [], requests = [], images = [], pending = new Map();
  let now = 0, next = 0, ratio, width, height, disposed = 0, lost = false, initial;
  const win = Object.assign(new EventTarget(), {
    performance: { now: () => now }, navigator: { hardwareConcurrency: 8 }, devicePixelRatio: 3,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame(fn) { pending.set(++next, fn); return next; },
    cancelAnimationFrame(id) { pending.delete(id); },
  });
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: mobile ? 390 : 1280, clientHeight: mobile ? 844 : 720,
  });
  const doc = Object.assign(new EventTarget(), {
    body: { dataset: { menuLayout: mobile ? 'portrait' : 'desktop' } },
    createElement: () => createCanvas(1, 1), defaultView: win,
    getElementById(id) { assert.equal(id, 'c'); return canvas; },
  });
  const globals = { document: doc, self: globalThis, devicePixelRatio: win.devicePixelRatio,
    createImageBitmap: async () => {
      const image = { width: 1, height: 1, close() { this.closed = true; } };
      images.push(image);
      return image;
    },
    Image: class { width = 1600; height = 900; async decode() {} } };
  for (const [name, value] of Object.entries(globals)) {
    const previous = globalThis[name];
    globalThis[name] = value;
    t.after(() => { if (previous === undefined) delete globalThis[name]; else globalThis[name] = previous; });
  }
  const renderer = {
    domElement: canvas, info: { reset() {} }, shadowMap: { autoUpdate: true },
    getContext: () => ({ isContextLost: () => lost }),
    getSize: out => out.set(width, height),
    getDrawingBufferSize: out => out.set(canvas.width, canvas.height),
    getPixelRatio: () => ratio,
    setPixelRatio(value) { this.setDrawingBufferSize(width, height, value); },
    setDrawingBufferSize(w, h, r) {
      width = w; height = h; ratio = r;
      canvas.width = Math.floor(width * ratio);
      canvas.height = Math.floor(height * ratio);
    },
    setRenderTarget(target) { assert.equal(target, null); },
    clear() {},
    render(scene, camera) {
      camera.updateMatrixWorld();
      scene.updateMatrixWorld();
      frames.push({ scene, ratio, shadow: this.shadowMap.enabled, aspect: camera.aspect });
    },
  };
  const menus = { page: 'main', _refreshMain() { return 17; } };
  const policy = startupPolicy({ mobile, devicePixelRatio: win.devicePixelRatio });
  const settings = { primary, quality: 'auto', antialias, renderScale: policy.defaultRenderScale };
  const image = { data: new Uint8Array(4), width: 1, height: 1 };
  const runtime = { ctx: { settings, hud: { menus } }, policy, weaponBuild: () => ({}),
    weaponCamo: () => ({ image, orm: image, repeat: 1 }) };
  const stage = await createShellStage(runtime, {
    doc,
    createSurface(options) {
      assert.equal(options.canvas, canvas);
      assert.equal(options.THREE, THREE);
      initial = options.quality;
      return { gfx: { renderer }, configure() { renderer.info.autoReset = false; }, dispose() { disposed++; } };
    },
    async fetcher(url, options) {
      const file = url.pathname.split('/').pop();
      requests.push(file);
      const override = await fetchAsset?.(file, options);
      return override ?? new Response(await readFile(url));
    },
  });
  t.after(stage.dispose);
  return {
    stage, win, doc, runtime, renderer, canvas, frames, requests, images, settings, menus, pending, initial,
    disposed: () => disposed, gun: () => stage.scene.getObjectByName('Lobby primary'),
    tick(ms = 100) {
      now += ms;
      const batch = [...pending.values()];
      pending.clear();
      for (const fn of batch) fn(now);
      assert.ok(pending.size <= 1);
    },
    context(value) {
      lost = value;
      const event = new Event(value ? 'webglcontextlost' : 'webglcontextrestored', { cancelable: true });
      canvas.dispatchEvent(event);
      if (value) assert.ok(event.defaultPrevented);
    },
  };
}

test('a fitted lobby operator follows the approved kit, preserves the skin and releases replaced parts', async t => {
  const { stage, frames, runtime, gun, menus, tick, requests, disposed, initial } =
    await setup(t, { antialias: 'off' });
  assert.equal(initial, 'low');
  assert.equal(runtime.gfx.quality, 'medium');
  assert.equal(runtime.gfx, runtime.ctx.gfx);
  assert.equal(stage.camera.far, 24);
  assert.equal(frames[0].scene, stage.scene);
  assert.ok(frames[0].shadow);
  assert.ok(stage.scene.getObjectByName('Flight cases').isInstancedMesh);
  await t.waitFor(() => assert.ok(gun()));
  tick();
  assert.ok(stage.scene.background.isTexture);
  const body = stage.scene.getObjectByName('body'), stock = gun().geometry;
  assert.ok(body.isSkinnedMesh && body.castShadow && gun().castShadow);
  const skins = [];
  stage.scene.traverse(obj => { if (obj.isSkinnedMesh) skins.push(obj.name); });
  assert.equal(skins.filter(name => name === 'body').length, 1);
  const uniforms = body.geometry.attributes;
  assert.equal(uniforms.cloth.count, uniforms.position.count);
  for (const attribute of Object.values(uniforms)) {
    assert.equal(attribute.count, uniforms.position.count);
    assert.ok(attribute.array.every(Number.isFinite));
  }
  assert.ok(body.geometry.index.array.every(index => index < uniforms.position.count));
  assert.ok(uniforms.skinIndex.array.every(index => index < body.skeleton.bones.length));
  const fabric = body.material.map;
  assert.equal(fabric.image.width, 128);
  assert.equal(fabric.image.height, 128);
  let fabricReleased = 0;
  fabric.addEventListener('dispose', () => fabricReleased++);
  assert.equal(gun().parent.getObjectByName('HandL'), body.skeleton.getBoneByName('HandL'));
  const head = body.skeleton.getBoneByName('head');
  const pose = head.matrixWorld.clone();
  tick();
  assert.ok(!head.matrixWorld.equals(pose));
  let reads = 0;
  runtime.weaponBuild = id => {
    reads++;
    assert.equal(id, 'ar');
    return { camo: 'gold', muzzle: 'suppressor', underbarrel: 'vgrip' };
  };
  assert.equal(menus._refreshMain(), 17);
  tick();
  await t.waitFor(() => assert.ok(gun().geometry !== stock));
  assert.match(gun().material.customProgramCacheKey(), /camo/);
  const old = gun().geometry;
  let released = 0;
  old.addEventListener('dispose', () => released++);
  const loaded = reads;
  for (let i = 0; i < 12; ++i) tick();
  assert.equal(reads, loaded);
  runtime.weaponBuild = () => ({});
  menus._refreshMain();
  tick();
  assert.equal(gun().geometry, stock);
  assert.equal(released, 1);
  assert.equal(stage.scene.getObjectByName('body'), body);
  assert.equal(body.material.map, fabric);
  assert.equal(fabricReleased, 0);
  assert.deepEqual(requests, ['hotel-carbine.glb', 'hotel-operator.glb']);
  stage.dispose();
  stage.dispose();
  assert.equal(disposed(), 1);
  assert.equal(fabricReleased, 1);
  assert.equal(stage.scene.children.length, 0);
  assert.equal(runtime.borrowCanvas, undefined);
});

test('lending during decode suspends all lobby work until the latest borrower returns', async t => {
  const ready = Promise.withResolvers();
  const env = await setup(t, { fetchAsset: () => ready.promise });
  const { runtime, stage, canvas, renderer, frames, pending, win, tick, gun, disposed } = env;
  const release = runtime.borrowCanvas();
  assert.equal(renderer.getPixelRatio(), .85);
  assert.ok(stage.borrowed);
  assert.throws(runtime.borrowCanvas, /正在使用/);
  assert.equal(pending.size, 0);
  const surface = borrowRenderSurface({ THREE, renderer, policy: runtime.policy,
    quality: runtime.gfx.quality, scale: () => runtime.gfx._renderScale,
    restore: () => restoreTrainingSurface(runtime, { innerWidth: 800, innerHeight: 500, devicePixelRatio: 3 }) });
  canvas.clientWidth = 800;
  canvas.clientHeight = 500;
  surface.resize();
  runtime.gfx.setRenderScale(.65);
  win.dispatchEvent(new Event('resize'));
  ready.resolve();
  await t.waitFor(() => assert.ok(gun()));
  tick();
  assert.equal(frames.length, 1);
  assert.equal(renderer.getPixelRatio(), .85);
  surface.dispose();
  release();
  assert.equal(frames.length, 2);
  assert.equal(frames.at(-1).aspect, 1.6);
  const second = runtime.borrowCanvas();
  release();
  tick();
  assert.ok(stage.borrowed);
  assert.equal(frames.length, 2);
  assert.equal(renderer.getPixelRatio(), .65);
  stage.dispose();
  assert.equal(disposed(), 0, 'the borrower still needs its renderer');
  second();
  second();
  assert.equal(disposed(), 1);
  assert.equal(pending.size, 0);
});

test('portrait framing, preview handoff, visibility and WebGL restoration share one clock', async t => {
  const { frames, stage, runtime, context, doc, gun, pending, tick, initial } =
    await setup(t, { mobile: true, primary: 'm200', antialias: 'enhanced' });
  assert.equal(initial, 'medium');
  assert.equal(runtime.gfx.quality, 'low');
  assert.equal(frames[0].shadow, false);
  assert.ok(Math.abs(frames[0].ratio - 1.2) < 1e-6);
  await t.waitFor(() => assert.ok(gun()));
  tick();
  const tip = gun().children[0].getWorldPosition(new THREE.Vector3()).project(stage.camera);
  assert.ok(Math.abs(tip.x) < 1 && Math.abs(tip.y) < 1);
  const calls = [];
  runtime.gunsmithPreview = { draw(now, force) { calls.push(force); return true; } };
  const before = frames.length;
  tick();
  context(true);
  assert.equal(pending.size, 0);
  tick();
  context(false);
  assert.deepEqual(calls, [false, true]);
  assert.equal(frames.length, before);
  delete runtime.gunsmithPreview;
  tick(1);
  assert.equal(frames.length, before + 1);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(pending.size, 0);
  context(true);
  context(false);
  assert.equal(frames.length, before + 1);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(frames.length, before + 2);
  const release = runtime.borrowCanvas();
  context(true);
  context(false);
  assert.equal(frames.length, before + 2);
  release();
  assert.equal(frames.length, before + 3);
});

test('a failed optional GLB waits for refresh and a late primary cannot undo a newer choice', async t => {
  const gate = Promise.withResolvers();
  let first = true;
  const warn = t.mock.method(console, 'warn', () => {});
  const { gun, requests, images, settings, menus, tick } = await setup(t, { fetchAsset(file) {
    if (first) { first = false; return new Response('', { status: 503 }); }
    if (file === 'rpk.glb') return gate.promise;
  } });
  await t.waitFor(() => assert.equal(warn.mock.callCount(), 1));
  for (let i = 0; i < 25; i++) tick();
  assert.deepEqual(requests, ['hotel-carbine.glb']);
  menus._refreshMain();
  tick();
  await t.waitFor(() => assert.ok(gun()));
  const original = gun().geometry;
  settings.primary = 'rpk';
  tick();
  settings.primary = 'shotgun';
  tick();
  await t.waitFor(() => assert.ok(gun().geometry !== original));
  const shotgun = gun().geometry, count = images.length;
  gate.resolve();
  await t.waitFor(() => assert.ok(images.length > count && images.slice(count).every(image => image.closed)));
  tick();
  assert.equal(gun().geometry, shotgun);
  assert.equal(warn.mock.callCount(), 1);
});

test('a restored or resized gunsmith keeps lobby detail until the next deployment', async t => {
  const { runtime, menus, renderer, canvas, tick, context, win, frames, gun } = await setup(t);
  await t.waitFor(() => assert.ok(gun()));
  const ratios = [];
  menus.page = 'gunsmith';
  runtime.gunsmithPreview = { draw() { ratios.push(renderer.getPixelRatio()); return true; } };
  tick();
  context(true);
  context(false);
  canvas.clientWidth = 2000;
  canvas.clientHeight = 1000;
  win.dispatchEvent(new Event('resize'));
  tick();
  assert.deepEqual(ratios, [1.35, 1.35, 1]);
  assert.equal(frames.length, 1);
  const release = runtime.borrowCanvas();
  assert.equal(renderer.getPixelRatio(), .85);
  release();
  assert.equal(renderer.getPixelRatio(), 1);
});

test('every primary keeps both match grips while the lobby moves the rifle across the chest', async t => {
  const { runtime, settings, stage, gun, tick } = await setup(t, { mobile: true });
  const fetcher = async url => new Response(await readFile(url));
  const scene = new THREE.Scene(), models = [];
  const player = { id: 1, team: 0, deaths: 0, alive: true, connected: true,
    x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, reload: 0 };
  const frame = { players: [player], byId: new Map([[1, player]]) };
  function grip(mesh, body, side) {
    const wrist = body.skeleton.getBoneByName('Hand' + side);
    return mesh.matrixWorld.clone().invert().multiply(wrist.matrixWorld);
  }
  let reference, previous;
  t.after(() => { reference?.dispose(); for (const model of models) model.dispose(); });
  runtime.weaponBuild = id => ({
    smg: { underbarrel: 'vgrip' }, shotgun: { muzzle: 'brake' },
    m200: { muzzle: 'm200quiet', optic: 'm200long' },
    rpk: { muzzle: 'rpkquiet', magazine: 'rpk75' },
    acr: { underbarrel: 'acrvgrip' }, scar: { muzzle: 'scarquiet', underbarrel: 'scarvgrip' },
    mk14: { muzzle: 'mk14quiet', underbarrel: 'mk14vgrip' },
  })[id] ?? {};
  for (const id of PRIMARY_WEAPON_IDS) {
    settings.primary = player.weapon = id;
    tick();
    const weaponModel = await loadWeaponModel({ THREE, id, build: runtime.weaponBuild(id), fetcher });
    models.push(weaponModel);
    if (reference) reference.addWeaponModel(weaponModel);
    else reference = await createActorView({ THREE, scene, weaponModel, fetcher });
    reference.update(0, { a: frame, b: frame, t: 1 }, 0, 0);
    scene.updateMatrixWorld();
    const expected = reference.actors.get(1);
    await t.waitFor(() => assert.ok(gun() && gun().geometry !== previous));
    tick();
    previous = gun().geometry;
    assert.equal(previous.index.count, expected.gun.geometry.index.count, id);
    const tip = gun().children[0].getWorldPosition(new THREE.Vector3()).project(stage.camera);
    assert.ok(Math.abs(tip.x) < .96 && Math.abs(tip.y) < .96, id + ' portrait muzzle');
    for (const side of ['L', 'R']) {
      const a = grip(gun(), stage.scene.getObjectByName('body'), side).elements;
      const b = grip(expected.gun, expected.body, side).elements;
      assert.ok(a.every((n, i) => Math.abs(n - b[i]) < 1e-5), id + ' hand ' + side);
    }
  }
});
