import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from './engine.js';
import { bindNativeRuntime, createNativeRuntime, waitForNativeHost } from './native-runtime.js';

function host() {
  const camera = {}, prop = {}, scene = { children: [camera, prop] };
  const calls = [];
  const debug = {
    input: {}, ctx: { botCtx: { createCharacter() {} }, audio: {} },
    player: { _camera(...args) { calls.push(['alive', ...args]); }, _deadCam(dt) { calls.push(['dead', dt]); } },
    match: { bots: [] }, world: {}, gfx: { camera, scene, uniforms: { uDamage: { value: 0 } } },
  };
  return { ready: true, three: {}, G: { state: 'menu' }, debug, calls };
}

test('renderer startup counts only foreground time at the same loading stage', async () => {
  let frame = 0;
  const ready = host();
  const doc = {
    get hidden() { return frame >= 75 && frame < 250; },
    querySelector(key) { return key === '#ltxt' ? { textContent: frame < 270 ? '地图' : '材质' } : null; },
  };
  const options = { getHost: () => frame === 380 ? ready : null, doc,
    now: () => frame * 1000, delay: async () => { frame++; } };
  assert.equal(await waitForNativeHost(options), ready);
  await assert.rejects(waitForNativeHost({ ...options, getHost: () => null }), /材质.*长时间未完成/);
  doc.querySelector = key => key === '#err' ? { textContent: 'WebGL failure' } : null;
  await assert.rejects(waitForNativeHost(options), /WebGL failure/);
  await assert.rejects(createNativeRuntime({ getHost: () => ({ ready: true }) }), /不兼容/);
});

test('renderer owns native handles, publishes late model readiness and tracks shared scene roots', async () => {
  const source = host(), { debug } = source;
  const runtime = await createNativeRuntime({ getHost: () => source });
  const engine = new Engine({}, { runtime });
  assert.equal(engine.game, source.G);
  assert.equal(engine.input, debug.input);
  assert.equal(engine.training.world, debug.world);
  assert.equal(runtime.sceneLayers.owners.get(debug.gfx.camera), 'shared');
  assert.equal(runtime.sceneLayers.owners.get(debug.gfx.scene.children[1]), 'map');
  assert.equal('gh' in engine || 'debug' in engine || 'debug' in runtime, false);
  const metrics = { rtt: 18 };
  runtime.configureSession(metrics);
  assert.equal(runtime.diagnostics.network, metrics);
  assert.equal(debug.network, metrics);
  runtime.updateCamera(1 / 60, 'slot');
  runtime.updateDeathCamera(1 / 30);
  runtime.damageFlash();
  assert.equal(debug.gfx.uniforms.uDamage.value, .6);
  assert.deepEqual(source.calls, [['alive', 1 / 60, 'slot'], ['dead', 1 / 30]]);
  assert.equal(runtime.weaponBuild('m200'), undefined);
  debug.m200Art = { build: () => ({ optic: 'm200long' }) };
  assert.equal(runtime.models.weaponArt('ctx'), undefined);
  assert.equal(runtime.models.weaponArt('m200'), debug.m200Art);
  assert.deepEqual(runtime.weaponBuild('m200'), { optic: 'm200long' });
  const ready = Promise.resolve();
  runtime.models.readyWorldModels = ready;
  assert.equal(source.readyWorldModels, ready);
});

test('independent runtimes never consult a global renderer or share player state', async () => {
  const first = host(), second = host();
  const runtime = bindNativeRuntime(first);
  const other = bindNativeRuntime(second);
  const engine = new Engine({}, { runtime });
  engine.setTimeScale(.5);
  runtime.game.state = 'playing';
  assert.equal(first.G.timeScale, .5);
  assert.equal(other.game.state, 'menu');
  assert.equal(other.game.timeScale, undefined);
  const offline = new Engine({});
  await assert.rejects(offline.enter(), /运行时/);
  assert.equal(offline.active, false);
});
