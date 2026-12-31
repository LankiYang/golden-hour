import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { createHostedTraining, usesTrainingEngine, watchTrainingFocus } from './hosted-training.js';
import { hostedInput, restoreTrainingSurface, trainingFov } from './hosted-training-game.js';
import { borrowRenderSurface } from './render-surface.js';
import { standaloneMaps, standaloneSceneSupported } from './maps/standalone.js';
import { loadTrainingCatalog, teamTraining, trainingByMap } from './maps/training-catalog.js';
import { trainingAdapter } from './training-modes.js';

const manifest = async name => JSON.parse(await readFile(new URL('../assets/maps/' + name + '/manifest.json', import.meta.url)));

test('hosted training requires both a valid supported scene and a released playable playlist', async () => {
  const modes = ['tdm', 'hardpoint', 'classic', 'defusal'].map(id => ({ id }));
  for (const path of ['hotel/3', 'terminal/4', 'nuketown/3']) {
    const map = { ...await manifest(path), training: { modes } };
    const route = (mode, options = {}) => usesTrainingEngine({ preview: true, mode, map, ...options });
    for (const mode of modes.slice(0, 2)) {
      assert.equal(route(mode), true);
      assert.equal(route(mode, { preview: false }), false);
      assert.equal(route(mode, { preview: false, renderer: 'standalone' }), true);
      for (const renderer of ['native', 'other', '']) assert.equal(route(mode, { renderer }), false);
      for (const training of [undefined, { modes: [] }, { modes, cooperative: true }])
        assert.equal(route(mode, { map: { ...map, training } }), false);
    }
    for (const mode of [...modes.slice(2), undefined]) assert.equal(route(mode), false);
    for (const bad of [{ clientScene: 'unknown' }, { sceneAsset: undefined }, { sceneSHA256: 'bad' }])
      assert.equal(standaloneSceneSupported({ ...map, ...bad }), false);
  }
  const hotel = await manifest('hotel/3');
  assert.equal(standaloneSceneSupported({ ...hotel, id: 'other', sceneAsset: 'assets/maps/other/3/scene.glb' }), false);
  assert.equal(standaloneSceneSupported({ ...hotel, version: '4', sceneAsset: 'assets/maps/hotel/4/scene.glb' }), false);
});

test('team variant routing is local to the release, map and explicit playlist', async () => {
  const hotel = await manifest('hotel/3');
  const mode = { id: 'blitz', name: '速战' };
  const variant = { ...mode, scoreLimit: 12, timeLimit: 120 };
  const ref = { id: hotel.id, version: hotel.version, modes: [mode.id] };
  const training = { short: { ...teamTraining, maps: [hotel.id], modes: [mode] } };
  const release = { schema: 1, defaultMap: hotel.id, maps: [ref], manifests: { hotel }, training };
  const load = async registry => (await loadTrainingCatalog(() => ({ ok: true, json: () => registry }))).maps[0];
  const declared = await load({ ...release, teamVariants: [variant] });
  const other = await load(release);
  const route = map => usesTrainingEngine({ map, mode, preview: true });
  assert.equal(route(declared), true);
  assert.equal(route(other), false);
  assert.equal(route({ ...hotel, training: { modes: [{ ...mode, clientAdapter: 'teams', teamProgress: true }] } }), false);
  assert.equal(usesTrainingEngine({ map: declared, mode: { id: 'tdm' }, preview: true }), false);
  assert.equal(usesTrainingEngine({ map: declared, mode, preview: true, renderer: 'native' }), false);
  assert.equal(trainingAdapter(mode.id), undefined);
  assert.equal(trainingAdapter(mode.id, declared.training).clientAdapter, 'teams');
  assert.deepEqual(training.short.modes, [mode]);
  for (const teamVariants of [[variant, variant], [{ ...variant, id: 'hardpoint' }], [{ ...variant, scoreLimit: 0 }],
    [{ ...variant, scoreLimit: 65536 }], [{ ...variant, timeLimit: -1 }]])
    await assert.rejects(load({ ...release, teamVariants }), /团队模式配置无效/);
  await assert.rejects(load({ ...release, teamVariants: [{ ...variant, name: '另一个玩法' }] }), /训练模式配置无效/);
  await assert.rejects(load({ ...release, maps: [{ ...ref, modes: undefined }], teamVariants: [variant] }), /不兼容/);
});

test('viewer and standalone TDM respect a narrower training playlist and legacy team maps', async () => {
  const hotel = await manifest('hotel/3'), rust = await manifest('rust/1');
  const registry = {
    schema: 1, defaultMap: 'hotel', manifests: { hotel, rust },
    maps: [{ id: 'hotel', version: '3', modes: ['tdm', 'hardpoint'] }, { id: 'rust', version: '1' }],
    training: { hills: { ...teamTraining, maps: ['hotel'], modes: [{ id: 'hardpoint', name: '热点争夺' }] } },
  };
  const fetcher = () => Response.json(registry);
  const menu = await loadTrainingCatalog(fetcher);
  assert.deepEqual(menu.maps.map(map => map.training.modes.map(m => m.id)), [['hardpoint'], ['tdm']]);
  const viewer = await standaloneMaps(undefined, { fetcher });
  assert.deepEqual(viewer.map(map => [map.id, map.canTrain]), [['hotel', false], ['rust', true]]);
  const training = await standaloneMaps(undefined, { fetcher, trainingOnly: true });
  assert.deepEqual(training.map(map => map.id), ['rust']);
});

test('optional simulation maps never inherit TDM when their co-op playlist is missing', async () => {
  const { field, profiles } = JSON.parse(await readFile(new URL('../assets/training/catalog.json', import.meta.url)));
  assert.deepEqual(field.modes, ['cordon', 'cordon-relay']);
  for (const ref of [field, { ...field, modes: undefined }]) {
    const refs = new Map([[ref.id, ref]]);
    assert.equal(trainingByMap({}, refs).has(ref.id), false);
    const profile = trainingByMap({ survival: profiles.survival }, refs).get(ref.id);
    assert.deepEqual(profile.modes.map(m => m.id), field.modes);
    assert.throws(() => trainingByMap({ team: { ...teamTraining, maps: [ref.id] } }, refs), /不兼容/);
  }
});

test('hosted input and horizontal FOV follow lobby changes without writing native bindings', () => {
  const fire = Object.freeze({ id: 'fire' });
  const byCode = new Map([['KeyR', fire], ['KeyQ', { id: 'grenade' }]]);
  const layout = { version: 1 };
  const runtime = { devices: { effective: 'keyboard', keyBindings: { byCode } }, touch: { layout } };
  const input = hostedInput(runtime);
  assert.equal(input.initialDevice, 'keyboard');
  assert.equal(input.layout, undefined);
  assert.equal(input.bindings.get('KeyQ'), 'grenade');
  input.bindings.clear();
  assert.equal(byCode.get('KeyR'), fire);
  runtime.touch.customLayout = true;
  runtime.devices.effective = 'touch';
  const next = hostedInput(runtime);
  assert.equal(next.initialDevice, 'touch');
  assert.equal(next.layout, layout);
  assert.ok(Math.abs(trainingFov(90, 1) - 90) < 1e-6);
  assert.ok(Math.abs(trainingFov(90, 16 / 9) - 58.7155) < .001);
  assert.equal(trainingFov(undefined, 2), trainingFov(100, 2));
});

test('a match returns the borrowed canvas, pixel ratio and shadow settings exactly once', () => {
  const targets = [];
  const renderer = {
    domElement: {}, ratio: 1.4, info: { autoReset: true },
    shadowMap: { type: 3, enabled: false, autoUpdate: true },
    getPixelRatio() { return this.ratio; },
    setPixelRatio(value) { this.ratio = value; },
    setRenderTarget(target) { targets.push(target); },
    dispose() { assert.fail('borrower destroyed the menu renderer'); },
  };
  const view = borrowRenderSurface({ THREE, renderer, quality: 'high' });
  assert.equal(view.gfx.renderer, renderer);
  assert.equal(renderer.info.autoReset, false);
  renderer.setPixelRatio(.8);
  renderer.shadowMap.autoUpdate = false;
  view.dispose();
  view.dispose();
  assert.equal(renderer.ratio, 1.4);
  assert.deepEqual(targets, [null]);
  assert.deepEqual(renderer.shadowMap, { type: 3, enabled: false, autoUpdate: true, needsUpdate: true });
  assert.equal(renderer.info.autoReset, true);
});

test('returning practice keeps pause-menu graphics and uses the current mobile pixel budget', () => {
  const viewport = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 2 };
  const renderer = {
    domElement: { width: 1088, height: 612 }, ratio: .85, info: { autoReset: true },
    shadowMap: { type: THREE.BasicShadowMap, enabled: true, autoUpdate: false },
    getPixelRatio() { return this.ratio; },
    setPixelRatio(value) { this.ratio = value; },
    setRenderTarget() {},
  };
  let resizes = 0;
  const gfx = {
    renderer, _renderScale: .85, q: { soft: false }, size: { x: 1088, y: 612 },
    resize() { resizes++; },
  };
  const policy = { mobile: false };
  const borrow = () => borrowRenderSurface({ THREE, renderer, quality: 'low',
    restore: () => restoreTrainingSurface({ three: THREE, gfx, policy }, viewport) });
  const round = borrow();
  // setQuality and setRenderScale have already updated the host composer.
  gfx.q = { soft: true };
  gfx._renderScale = renderer.ratio = 1.25;
  gfx.size.x = renderer.domElement.width = 1600;
  gfx.size.y = renderer.domElement.height = 900;
  round.configure();
  round.dispose();
  round.dispose();
  assert.equal(renderer.ratio, 1.25);
  assert.equal(renderer.shadowMap.type, THREE.PCFSoftShadowMap);
  assert.equal(resizes, 0, 'no redundant composer rebuild for a matching buffer');
  policy.mobile = true;
  policy.renderPixelBudget = 960 * 540;
  gfx._renderScale = .8;
  const second = borrow();
  gfx.q = { soft: false };
  viewport.innerWidth = 540;
  viewport.innerHeight = 960;
  second.dispose();
  second.dispose();
  assert.equal(resizes, 1, 'a rotation while borrowed needs exactly one native resize');
  assert.equal(renderer.shadowMap.type, THREE.BasicShadowMap);
});

test('co-op needs a declared actor set, campaign mode and cooperative profile at the same time', async () => {
  const template = await manifest('terminal/4');
  const modes = ['cordon', 'cordon-relay', 'tdm'].map(id => ({ id }));
  const training = { modes, cooperative: true };
  const field = { ...template, id: 'cordon-field', version: '1',
    sceneAsset: 'assets/maps/cordon-field/1/scene.glb', training };
  for (const mode of modes.slice(0, 2)) {
    const allows = map => usesTrainingEngine({ preview: true, mode, map });
    assert.ok(allows(field));
    assert.ok(!allows({ ...template, training }));
    assert.ok(!allows({ ...field, training: { modes } }));
  }
  assert.equal(usesTrainingEngine({ preview: true, mode: modes[2], map: field }), false);
});

test('a window blur while loading defers autoplay until focus, without requiring an iframe focus grant', () => {
  const win = new EventTarget(), controller = new AbortController();
  const blurred = watchTrainingFocus(win, controller.signal);
  assert.equal(blurred(), false);
  win.dispatchEvent(new Event('blur'));
  assert.equal(blurred(), true);
  win.dispatchEvent(new Event('focus'));
  assert.equal(blurred(), false);
  controller.abort();
  win.dispatchEvent(new Event('blur'));
  assert.equal(blurred(), false);
});

// Leave the styles pending so the real launcher can be cancelled before the scene starts.
function trainingHost(t) {
  const calls = [], exits = [], styles = [];
  let mounted;
  const doc = Object.assign(new EventTarget(), {
    body: { append(node) { mounted = node; calls.push('mount'); } },
    getElementById: id => mounted?.id === id ? mounted : null,
    hasFocus: () => true,
    exitPointerLock() {
      this.pointerLockElement = null;
      this.dispatchEvent(new Event('pointerlockchange'));
    },
    createElement: () => ({
      ownerDocument: doc,
      setAttribute() {}, append() {},
      requestPointerLock() {
        calls.push('lock');
        doc.pointerLockElement = this;
        doc.dispatchEvent(new Event('pointerlockchange'));
      },
      remove() { if (mounted === this) mounted = null; calls.push('remove'); },
      attachShadow: () => ({ append(link) { styles.push(link); } }),
    }),
  });
  for (const [key, value] of Object.entries({ document: doc, window: new EventTarget() })) {
    const previous = globalThis[key];
    globalThis[key] = value;
    t.after(() => { if (previous === undefined) delete globalThis[key]; else globalThis[key] = previous; });
  }
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  let borrowed = false;
  const runtime = {
    game: { state: 'menu' }, input: { keys: new Set(['KeyW']) },
    borrowCanvas() {
      calls.push('borrow');
      if (borrowed) throw Error('当前画面正在使用中。');
      borrowed = true;
      return () => { borrowed = false; calls.push('release'); };
    },
    touch: { deactivate() { calls.push('deactivate'); } },
    ctx: { hud: { menus: { show() {} } }, audio: { music: { menu(active) { calls.push(active); } } } },
  };
  const loading = {
    cancelButton: {},
    begin() { this.active = true; calls.push('begin'); },
    hide() { this.active = false; calls.push('hide'); },
  };
  const create = () => createHostedTraining({ runtime, loading, map: { name: '酒店' },
    mode: { id: 'tdm', name: '团队死斗' }, onExit(message) { exits.push(message); } });
  return { create, runtime, calls, exits, styles, doc, loading };
}

test('training takes the canvas before synchronous mouse capture and Esc cancels only this load', async t => {
  const { create, runtime, calls, exits, doc, loading } = trainingHost(t);
  runtime.devices = { effective: 'keyboard' };
  const session = create();
  const pending = session.start();
  assert.deepEqual(calls, ['borrow', 'deactivate', 'mount', 'begin', false, 'lock']);
  assert.equal(loading.cancelButton.textContent, '按 Esc 取消加载');
  doc.exitPointerLock();
  await pending;
  assert.deepEqual(exits, ['已取消加载']);
  const next = create();
  const retry = next.start();
  session.cancel();
  assert.equal(doc.pointerLockElement.id, 'training-input');
  assert.equal(runtime.game.state, 'loading');
  next.quit();
  await retry;
  assert.deepEqual(exits, ['已取消加载', '']);
  assert.equal(doc.pointerLockElement, null);
  assert.equal(calls.filter(call => call === 'release').length, 2);
});

test('cancelling before start prevents late attempts from taking the canvas', async t => {
  const { create, runtime, calls, exits, styles } = trainingHost(t);
  const session = create();
  session.cancel();
  const late = session.start();
  styles.forEach(link => link.onload());
  await late;
  session.quit();
  assert.deepEqual(calls, []);
  assert.deepEqual(exits, ['已取消加载']);
  assert.equal(runtime.game.state, 'menu');
  assert.ok(runtime.input.keys.has('KeyW'));
});

test('a double start keeps the first request alive and cancellation releases exactly once', async t => {
  const { create, calls, exits, runtime } = trainingHost(t);
  const session = create();
  const first = session.start(), second = session.start();
  assert.equal(runtime.game.state, 'loading');
  assert.deepEqual(exits, []);
  session.cancel();
  await Promise.all([first, second]);
  session.quit();
  t.mock.timers.tick(90000);
  assert.deepEqual(calls, ['borrow', 'deactivate', 'mount', 'begin', false, 'remove', 'release', 'hide', true]);
  assert.deepEqual(exits, ['已取消加载']);
  assert.equal(runtime.game.state, 'menu');
});

test('a refused second borrower leaves the active loader, input and music alone', async t => {
  const { create, runtime, calls, exits, styles } = trainingHost(t);
  const first = create().start();
  calls.length = 0;
  runtime.input.keys.add('KeyW');
  await create().start();
  assert.deepEqual(calls, ['borrow']);
  assert.deepEqual(exits, ['当前画面正在使用中。']);
  assert.equal(runtime.game.state, 'loading');
  assert.ok(runtime.input.keys.has('KeyW'));
  styles[0].onerror();
  await first;
  assert.deepEqual(exits, ['当前画面正在使用中。', '训练界面加载失败，请重试。']);
  assert.equal(calls.filter(call => call === 'release').length, 1);
  assert.equal(runtime.game.state, 'menu');
});
