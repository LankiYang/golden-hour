import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import * as THREE from 'three';
import { createCanvas } from '@napi-rs/canvas';
import { createOperatorStage } from './maps/operator-stage.js';
import { installOperatorLobby } from './maps/operator-lobby.js';
import { preloadApron } from './maps/lobby-apron.js';
import { createWebGLContext, installWebGLRecovery } from './webgl-context.js';

function makeRenderer() {
  let width = 800, height = 600, ratio = .8;
  const frames = [], order = [];
  return {
    frames, order,
    getSize: out => out.set(width, height),
    getDrawingBufferSize: out => out.set(width * ratio, height * ratio).floor(),
    getPixelRatio: () => ratio,
    setPixelRatio(value) { ratio = value; },
    setDrawingBufferSize(w, h, value) { width = w; height = h; ratio = value; },
    shadowMap: { enabled: false, type: THREE.BasicShadowMap, autoUpdate: false, needsUpdate: false },
    info: { reset() { order.push('reset'); } },
    setRenderTarget(target) { assert.equal(target, null); order.push('canvas'); },
    clear() { order.push('clear'); },
    render(scene, camera) {
      order.push('render');
      frames.push({ scene, camera, aspect: camera.aspect, ratio, shadows: { ...this.shadowMap } });
    },
  };
}

function makeStage(mobile = false, getGameScale) {
  const renderer = makeRenderer();
  const root = new THREE.Mesh();
  const fits = [], poses = [], sync = [];
  const stage = createOperatorStage({
    THREE, renderer, mobile, getGameScale,
    installApron(T, scene, shadows) {
      assert.equal(shadows, !mobile);
      scene.add(new T.HemisphereLight());
      return aspect => fits.push(aspect);
    },
    createOperator: () => ({ root, pose: time => poses.push(time), syncLoadout: active => sync.push(active) }),
  });
  return { stage, renderer, root, fits, poses, sync };
}

test('a stage without a host draws reduced motion at zero, throttles, and resumes without a time jump', () => {
  const { stage, renderer, root, fits, poses, sync } = makeStage();
  const shadows = { ...renderer.shadowMap };
  stage.draw(0, 'desktop', false);
  assert.deepEqual(renderer.order, ['reset', 'canvas', 'clear', 'render']);
  const [first] = renderer.frames;
  assert.equal(first.scene, stage.scene);
  assert.equal(first.camera, stage.camera);
  assert.equal(root.parent, stage.scene);
  assert.ok(root.castShadow && root.receiveShadow && !root.frustumCulled);
  assert.equal(first.ratio, 1.35);
  assert.equal(first.shadows.type, THREE.PCFShadowMap);
  assert.ok(first.shadows.enabled && first.shadows.needsUpdate);
  assert.deepEqual(renderer.shadowMap, shadows);
  stage.draw(94, 'desktop', false);
  stage.draw(95, 'desktop', false);
  stage.draw(122, 'desktop', true);
  stage.draw(123, 'desktop', true);
  assert.deepEqual(poses, [0, 0, .028]);
  assert.deepEqual(fits, [4/3]);
  stage.pause();
  stage.pause();
  assert.equal(renderer.getPixelRatio(), .8);
  stage.draw(10000, 'desktop', true);
  assert.deepEqual(poses, [0, 0, .028, .028]);
  assert.deepEqual(sync, [true, true, true, false, true]);
});

test('a cleared drawing buffer needs an immediate frame even with the same aspect ratio', () => {
  const { stage, renderer, fits } = makeStage();
  stage.draw(0, 'desktop', false);
  renderer.setDrawingBufferSize(960, 720, .7);
  stage.draw(1, 'desktop', false);
  assert.deepEqual(fits, [4/3, 4/3]);
  renderer.setPixelRatio(.85);
  stage.draw(2, 'desktop', false);
  assert.equal(renderer.frames.length, 3);
  renderer.setDrawingBufferSize(0, 0, .7);
  stage.draw(3, 'desktop', false);
  assert.equal(renderer.frames.length, 3);
  renderer.setDrawingBufferSize(1920, 1080, .7);
  stage.draw(4, 'desktop', false);
  assert.equal(renderer.getPixelRatio(), Math.sqrt(2e6 / (1920 * 1080)));
  renderer.setPixelRatio(.95);
  stage.pause();
  assert.equal(renderer.getPixelRatio(), .95);
});

test('selecting the current lobby ratio repaints the cleared canvas and preserves the setting on handoff', () => {
  let selected = .85;
  const { stage, renderer } = makeStage(false, () => selected);
  renderer.setDrawingBufferSize(1600, 800, selected);
  stage.draw(0, 'desktop', false);
  assert.equal(renderer.getPixelRatio(), 1.25);
  selected = 1.25;
  renderer.setDrawingBufferSize(1600, 800, selected);
  stage.draw(1, 'desktop', false);
  stage.draw(2, 'desktop', false);
  assert.equal(renderer.frames.length, 2);
  stage.pause();
  assert.equal(renderer.getPixelRatio(), selected);

  selected = .85;
  renderer.setPixelRatio(selected);
  stage.draw(3, 'desktop', false);
  renderer.setPixelRatio(.95);
  stage.pause();
  assert.equal(renderer.getPixelRatio(), .95, 'a different external ratio takes precedence');
});

test('mobile lending suspends all drawing and an old release cannot interrupt a newer loan', () => {
  const { stage, renderer, poses } = makeStage(true, () => assert.fail('mobile owns its DPR-adjusted ratio'));
  stage.draw(0, 'wide', true);
  assert.equal(renderer.getPixelRatio(), .8);
  assert.equal(renderer.frames[0].shadows.enabled, false);
  const release = stage.borrow();
  assert.throws(stage.borrow, /正在使用/);
  renderer.setDrawingBufferSize(1280, 720, .5);
  stage.draw(1000, 'wide', true);
  stage.pause();
  assert.equal(renderer.getPixelRatio(), .5);
  release();
  const next = stage.borrow();
  renderer.setDrawingBufferSize(1280, 720, .6);
  release();
  assert.ok(stage.borrowed);
  assert.equal(renderer.getPixelRatio(), .6);
  renderer.setDrawingBufferSize(390, 844, 1);
  next();
  stage.draw(1001, 'portrait', false);
  assert.equal(renderer.frames[1].aspect, 390 / 844);
  assert.equal(stage.camera.position.x, 0);
  assert.deepEqual(poses, [0, 0]);
});

test('the native adapter keeps the apron, actor, build refresh and renderer hooks across menu transitions', async t => {
  let now = 0, magazine = 'vec25';
  const globals = {
    document: { body: { dataset: { menuLayout: 'desktop' } }, createElement: () => createCanvas(1, 1) },
    Image: class { width = 1600; height = 900; async decode() {} },
    matchMedia: () => ({ matches: true }),
    GHProgress: { readLoadout: () => assert.fail('the actor must only read its own approved build') },
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = globalThis[name];
    globalThis[name] = value;
    t.after(() => { if (previous === undefined) delete globalThis[name]; else globalThis[name] = previous; });
  }
  t.mock.method(performance, 'now', () => now);
  await preloadApron();
  const renderer = makeRenderer();
  const gfx = {
    renderer,
    render(dt) { assert.equal(this, gfx); return dt; },
  };
  const menus = { page: 'main', _refreshMain(arg) { assert.equal(this, menus); return arg; } };
  const vec = () => new THREE.Vector3(), quat = () => new THREE.Quaternion();
  const builds = [], hands = [];
  const rig = {
    root: new THREE.Group(), joints: new Float32Array(48), gunQuat: quat(), gunPos: vec(),
    _gripR: vec(), _gripL: vec(), _gripRq: quat(), _gripLq: quat(),
    hints: { footF: [vec(), vec()], headFwd: vec(), headUp: vec(), handP: [vec(), vec()],
      handQ: [quat(), quat()], handW: [0, 0] },
    setWeapon(id) {
      this.gun?.root.removeFromParent();
      this.gun = this.gunFactory(id);
      this.root.add(this.gun.root);
    },
    renderHinted() { hands.push(this.hints.handP[0].toArray()); },
  };
  const botCtx = {
    createCharacter({ team, ground }) { assert.equal(team, 0); assert.equal(ground(), 0); return rig; },
    worldGun(id, build) { builds.push(build.magazine); return { id, build, root: new THREE.Group() }; },
  };
  const ctx = { botCtx, settings: { primary: 'vector' }, hud: { menus } };
  const game = { state: 'menu' }, models = { three: THREE, game, gfx, ctx };
  const runtime = { models, policy: {}, weaponBuild(id) {
    assert.equal(id, 'vector');
    return { magazine };
  } };
  installOperatorLobby(runtime);
  const { render } = gfx, { _refreshMain } = menus;
  installOperatorLobby(runtime);
  assert.equal(gfx.render, render);
  assert.equal(menus._refreshMain, _refreshMain);
  assert.equal(renderer.frames.length, 1);
  assert.equal(renderer.frames[0].scene, models.lobbyScene);
  assert.equal(rig.root.parent, models.lobbyScene);
  assert.ok(models.lobbyScene.background.isTexture);
  assert.ok(models.lobbyScene.getObjectByName('Flight cases').isInstancedMesh);
  assert.equal(models.lobbyScene.children.filter(obj => obj.isDirectionalLight).length, 3);
  // A fast restore clears the drawing buffer without changing its size.
  // The frame must include any loadout update received during the loss.
  const canvas = renderer.domElement = new EventTarget();
  let lost = false;
  canvas.getContext = () => ({ isContextLost: () => lost });
  createWebGLContext(canvas, 'webgl2');
  Object.assign(gfx, { _build() {}, resize() {}, snapExposure() {}, restoreEnvironment() {} });
  menus.cb = { onResume() {} };
  const recovery = installWebGLRecovery({ models, gfx, ctx, game }, () => {});
  lost = true;
  canvas.dispatchEvent(new Event('webglcontextlost'));
  magazine = 'vec40';
  assert.equal(menus._refreshMain(17), 17);
  now = 5;
  lost = false;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  await setImmediate();
  assert.equal(renderer.frames.length, 2);
  assert.deepEqual(builds, ['vec25', 'vec40']);
  assert.deepEqual(hands[1], hands[0]);
  now = 95;
  gfx.render(1);
  assert.equal(renderer.frames.length, 2, 'normal throttling resumes after the restored frame');
  recovery.dispose();
  assert.equal(gfx.render, render);
  assert.equal(menus._refreshMain, _refreshMain);
  document.hidden = true;
  gfx.render(2);
  assert.equal(renderer.frames.length, 2);
  document.hidden = false;
  gfx.render(3);
  assert.equal(renderer.frames.length, 3);
  game.freeCam = true;
  assert.equal(gfx.render(4), 4);
  assert.equal(renderer.getPixelRatio(), .8);
  game.freeCam = false;
  gfx.render(5);
  const release = models.borrowLobby();
  game.state = 'playing';
  assert.equal(gfx.render(6), undefined);
  renderer.setDrawingBufferSize(360, 240, .5);
  gfx.render(6);
  assert.equal(renderer.getPixelRatio(), .5);
  renderer.setDrawingBufferSize(390, 844, 1);
  game.state = 'menu';
  document.body.dataset.menuLayout = 'portrait';
  magazine = 'vecfast';
  release();
  gfx.render(7);
  assert.equal(renderer.frames.length, 5);
  assert.equal(renderer.frames.at(-1).scene, models.lobbyScene);
  assert.equal(renderer.frames.at(-1).aspect, Math.floor(390 * 1.35) / Math.floor(844 * 1.35));
  assert.deepEqual(builds, ['vec25', 'vec40', 'vecfast']);
  game.state = 'playing';
  assert.equal(gfx.render(8), 8);
  assert.equal(renderer.getPixelRatio(), 1);

  // A deployment can take the canvas before the next menu frame.
  game.state = 'menu';
  gfx._renderScale = .85;
  renderer.setDrawingBufferSize(1600, 800, gfx._renderScale);
  gfx.render(9);
  assert.equal(renderer.getPixelRatio(), 1.25);
  gfx._renderScale = 1.25;
  renderer.setDrawingBufferSize(1600, 800, gfx._renderScale);
  const returnLobby = models.borrowLobby();
  assert.equal(renderer.getPixelRatio(), gfx._renderScale);
  returnLobby();
});
