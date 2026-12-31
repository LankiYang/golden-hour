import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Engine } from './engine.js';
import { modeAdapter, mapSceneAdapter } from './content-adapters.js';
import { prepareOnlineActors, prepareOnlinePresentation, previewOnlineActors } from './online-presentation.js';

function fixture(overrides = {}) {
  const canvas = new EventTarget(), trace = [];
  const runtime = {
    ctx: {}, player: { team: 0, pos: new THREE.Vector3() }, three: THREE,
    gfx: { renderer: { domElement: canvas } }, policy: { mobile: true },
    createRemote(p) { trace.push('native'); return { team: p.team }; },
  };
  const engine = new Engine({ id: 1 }, { runtime });
  const controller = new AbortController();
  const room = { modeAdapter: 'teams', modeId: 'tdm', clientScene: 'gltf', ...overrides };
  const view = {
    reset() { trace.push('reset'); },
    contextLost() { trace.push('lost'); },
    update(...args) { trace.push(args); },
    dispose() { trace.push('disposed'); },
  };
  const mode = modeAdapter(room.modeAdapter), scene = mapSceneAdapter(room.clientScene);
  return { context: { engine, room, mode, scene, signal: controller.signal }, controller, view, trace, canvas };
}

test('the online renderer is a local opt-in without adding any alternate online flow', async () => {
  for (const host of ['127.0.0.1', '[::1]', 'localhost']) {
    assert.ok(previewOnlineActors(host, 'standalone'));
    for (const choice of [null, undefined, '', 'native']) assert.equal(previewOnlineActors(host, choice), false);
  }
  for (const host of ['example.com', 'localhost.example.com', '192.168.1.2', ''])
    assert.equal(previewOnlineActors(host, 'standalone'), false);
  for (const override of [{ modeAdapter: 'defusal' },
    { modeAdapter: 'future' }, { clientScene: 'future' }]) {
    const { context } = fixture(override);
    let calls = 0;
    assert.equal(await prepareOnlineActors(context, { create() { calls++; } }), undefined);
    assert.equal(calls, 0);
  }
});

test('one sampled frame drives both physical seats and remote presentation until room cleanup', async () => {
  const { context, canvas, controller, trace, view } = fixture();
  const { engine } = context;
  const p = { id: 2, team: 1, alive: true, connected: true, weapon: 'ar', x: 3, y: 1, z: 4,
    vx: 1, vz: 0, yaw: 0, pitch: 0 };
  engine.createRemote(p);
  const cleanup = await prepareOnlineActors(context, { create(options) {
    assert.equal(options.gfx, engine.runtime.gfx);
    assert.equal(options.THREE, THREE);
    assert.equal(options.policy.mobile, true);
    return view;
  } });
  assert.equal(engine.remotes.size, 0);
  engine.createRemote(p);
  const a = { byId: new Map([[2, { ...p, x: 1 }]]) }, b = { players: [p], byId: new Map([[2, p]]) };
  const frame = { a, b, t: .25 };
  let samples = 0;
  engine.stream.sample = () => { samples++; return frame; };
  engine.renderRemotes(.025);
  assert.equal(samples, 1);
  assert.equal(engine.actor(2).pos.x, 1.5);
  assert.deepEqual(trace, ['native', [.025, frame, 1, 0]]);
  assert.equal(trace[1][1], frame);
  engine.applySpecs = () => {};
  engine.applyEvent({ type: 'welcome' });
  engine.applyEvent({ type: 'round-start' });
  canvas.dispatchEvent(new Event('webglcontextlost'));
  controller.abort();
  cleanup();
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(engine.onlineActorView, null);
  assert.equal(engine.remotes.size, 0);
  engine.createRemote(p);
  assert.deepEqual(trace.slice(2), ['reset', 'reset', 'lost', 'disposed', 'native']);
});

test('failure or timeout preserves native seats, including a late decoder after the next room', async () => {
  for (const create of [() => { throw Error('decode'); }, async () => { throw Error('fetch'); }]) {
    const { context, trace } = fixture();
    assert.equal(await prepareOnlineActors(context, { create }), undefined);
    context.engine.createRemote({ id: 2, team: 0 });
    assert.deepEqual(trace, ['native']);
  }
  const { context, trace, view } = fixture();
  let finish;
  const waiting = new Promise(resolve => { finish = resolve; });
  assert.equal(await prepareOnlineActors(context, { create: () => waiting, timeout: 5 }), undefined);
  const next = {};
  context.engine.setOnlineActorView(next);
  finish(view);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(trace, ['disposed']);
  assert.equal(context.engine.onlineActorView, next);
});

test('leaving during preparation cancels synchronously, even if the loader cannot stop', async () => {
  const { context, controller, view, trace } = fixture();
  let finish, decoderSignal;
  const opening = prepareOnlineActors(context, { create: ({ signal }) => {
    decoderSignal = signal;
    return new Promise(resolve => { finish = resolve; });
  } });
  await Promise.resolve();
  controller.abort();
  assert.equal(decoderSignal.aborted, true);
  await assert.rejects(opening, { name: 'AbortError' });
  finish(view);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(trace, ['disposed']);
  assert.equal(context.engine.onlineActorView, undefined);
});

test('an unavailable first-person kit does not disable remote actors, or vice versa', async () => {
  for (const failed of ['actors', 'weapon']) {
    const { context, trace, controller, view, canvas } = fixture();
    const signals = [], loaders = new Set();
    const part = key => options => {
      signals.push(options.signal);
      loaders.add(options.loadModel);
      if (key === failed) throw Error('missing optional part');
      return view;
    };
    const cleanup = await prepareOnlinePresentation(context, { actors: part('actors'), weapon: part('weapon') });
    const { engine } = context;
    assert.equal(Boolean(engine.onlineViewmodel), failed === 'actors');
    assert.equal(Boolean(engine.onlineActorView), failed === 'weapon');
    assert.equal(loaders.size, 1);
    assert.equal(signals.filter(s => s.aborted).length, 1);
    canvas.dispatchEvent(new Event('webglcontextlost'));
    controller.abort();
    cleanup();
    assert.ok(signals.every(s => s.aborted));
    assert.deepEqual(trace, ['lost', 'disposed']);
    assert.ok(!engine.onlineViewmodel && !engine.onlineActorView);
  }
});

test('hotel, glTF team and hardpoint rooms opt in through registered adapters', async () => {
  for (const clientScene of ['hotel', 'gltf']) for (const modeAdapter of ['teams', 'hardpoint']) {
    const { context, view } = fixture({ clientScene, modeAdapter, modeId: modeAdapter === 'teams' ? 'tdm' : 'hardpoint' });
    const release = await prepareOnlineActors(context, { create: () => view });
    assert.equal(context.engine.onlineActorView, view);
    release();
    assert.equal(context.engine.onlineActorView, null);
  }
});

test('the cooperative adapter explicitly selects the squad model budget for both stadium variants', async () => {
  for (const modeId of ['cordon', 'cordon-relay']) {
    const { context, view } = fixture({ modeId, modeAdapter: 'zombies' });
    const release = await prepareOnlineActors(context, { create({ cooperative }) {
      assert.equal(cooperative, true);
      return view;
    } });
    assert.equal(context.engine.onlineActorView, view);
    release();
  }
});
