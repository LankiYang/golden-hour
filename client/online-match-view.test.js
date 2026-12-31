import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createOnlineMatchView } from './online-match-view.js';

function fixture() {
  const win = new EventTarget(), canvas = new EventTarget(), doc = { defaultView: win };
  const target = { ownerDocument: doc }, controller = new AbortController();
  const trace = [];
  const record = (name, result) => (...args) => { trace.push([name, ...args]); return result; };
  const state = { phase: 'live', ads: true, room: { type: 'room', round: 3 }, me: { alive: true, id: 7 } };
  const match = { state, mapData: {}, world: {}, interact: record('interact', true) };
  const gl = { lost: false, isContextLost() { return this.lost; } };
  const runtime = { gfx: { renderer: { domElement: canvas, getContext: () => gl } },
    touch: {}, devices: { effective: 'keyboard' } };
  const input = { fire: true }, mode = () => {};
  const scene = { load: record('load'), models: record('models'), setActorGear: record('gear'), prepare: record('world'), reset: record('reset'),
    event: record('sceneEvent'), redraw: record('redraw'), contextLost: record('lost'), recover: record('recover'),
    update: record('draw', { aim: .7, speed: .5, optic: 'dot', reticle: 'red' }), zoom: 2,
    stats: () => ({ remoteActors: [{ id: 4 }], frames: 12 }) };
  const hud = { prepare: record('radar'), reset: record('resetHud'), boardOpen: true,
    event: record('hudEvent'), update: record('hud') };
  const controls = { device: 'keyboard', enable: record('enable'), disable: record('disable'), rearm: record('rearm'),
    read: record('read', input) };
  const shared = { scene, hud, controls, screen: record('screen'), dispose: record('dispose'),
    configure: record('configure'), enableAudio: record('audio'), syncGraphics: record('graphics') };
  let options, view;
  const context = { runtime, target, layer: { hidden: true }, map: { id: 'hotel' }, signal: controller.signal,
    adapter: { view: async () => mode }, onPause: () => view.pause(), onError: record('error') };
  async function open() {
    view = await createOnlineMatchView(context, args => { options = args; return shared; });
    return view;
  }
  return { open, context, win, canvas, doc, gl, controller, scene, input, mode, match, state, trace,
    get options() { return options; }, calls: name => trace.filter(([type]) => name === type).map(row => row.slice(1)) };
}

test('online frames share live controls, mode, scene and HUD and suppress only the local shot echo', async () => {
  const host = fixture(), view = await host.open();
  const { context, options, match, state, calls, input } = host;
  assert.equal(options.networked, true);
  assert.equal(options.createModeView, host.mode);
  assert.deepEqual(calls('load'), [[context.map]]);
  assert.equal(view.play(), false);
  const selection = { weapon: 'ar', build: { optic: 'dot' }, partner: { weapon: 'pistol' } };
  await view.models(selection);
  assert.deepEqual(calls('models'), [['ar', selection.build, selection.partner]]);
  view.prepare(match);
  view.prepare(match);
  assert.deepEqual(calls('world'), [[context.map, { mapData: match.mapData, world: match.world }]]);
  assert.deepEqual(calls('radar'), [[match.mapData]]);
  assert.ok(view.play(true));
  assert.equal(context.layer.hidden, true);
  assert.deepEqual(calls('enable'), [[false, true]]);
  assert.ok(options.interact());
  assert.equal(view.read(.02, state), input);
  assert.deepEqual(calls('read'), [[true, 2, .02, true, true]]);
  const events = [{ type: 'shot', id: 7, local: true }, { type: 'shot', id: 4 }, { type: 'damage', attacker: 7, id: 4 }];
  view.event(events[0], state);
  view.event({ type: 'shot', id: 7 }, state);
  view.event(events[1], state);
  view.event(events[2], state);
  for (const name of ['sceneEvent', 'hudEvent'])
    assert.deepEqual(calls(name), [state.room, ...events].map(e => [e, state.me, state]));
  view.draw(.02, state, input);
  assert.deepEqual(calls('draw'), [[.02, state, input]]);
  assert.deepEqual(calls('hud'), [[.02, state, .7, .5, 'dot', 'red', input]]);
  assert.deepEqual(view.stats(), { device: 'keyboard', remoteActors: [{ id: 4 }], frames: 12 });
  view.dispose();
});

test('pause silences transient events but retains map changes, and a fresh round replaces only its world', async () => {
  const host = fixture(), view = await host.open();
  const { match, state, calls, options, context, win, doc, input } = host;
  view.prepare(match);
  view.play();
  win.dispatchEvent(new Event('pagehide'));
  view.pause();
  assert.deepEqual(calls('disable'), [[]]);
  assert.equal(options.interact(), false);
  assert.equal(view.read(.02, state), undefined);
  view.draw(.02, state, input);
  assert.equal(calls('draw').length, 0);
  view.event({ type: 'kill' });
  view.event({ type: 'glass' });
  assert.deepEqual(calls('sceneEvent').map(([e]) => e.type), ['room', 'glass']);
  doc.hidden = true;
  assert.equal(view.play(), false);
  doc.hidden = false;
  context.runtime.touch.portrait = true;
  assert.equal(view.suspended, true);
  context.runtime.touch.portrait = false;
  context.runtime.devices.effective = 'touch';
  assert.equal(view.play(), true);
  assert.deepEqual(calls('enable').at(-1), [true, false]);
  win.dispatchEvent(new Event('resize'));
  assert.deepEqual(calls('redraw'), [[true]]);
  view.reset();
  assert.equal(view.play(), false);
  assert.deepEqual(calls('rearm'), [[]]);
  assert.deepEqual(calls('resetHud'), [[]]);
  assert.deepEqual(calls('reset'), [[]]);
  view.prepare({ ...match, world: {} });
  assert.equal(calls('load').length, 1);
  assert.equal(calls('world').length, 2);
  view.dispose();
});

test('a lost context blocks resume until the device returns, and cancellation releases the view once', async () => {
  const host = fixture(), view = await host.open();
  const { canvas, gl, controller, calls } = host;
  view.prepare(host.match);
  view.play();
  gl.lost = true;
  const lost = new Event('webglcontextlost', { cancelable: true });
  canvas.dispatchEvent(lost);
  assert.ok(lost.defaultPrevented && view.suspended);
  assert.equal(view.play(), false);
  assert.equal(calls('disable').length, 1);
  gl.lost = false;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(view.suspended, false);
  assert.equal(view.play(), true);
  assert.equal(calls('recover').length, 1);
  controller.abort();
  view.dispose();
  assert.equal(host.options.signal.aborted, true);
  assert.equal(calls('dispose').length, 1);
  assert.equal(getEventListeners(canvas, 'webglcontextlost').length, 0);
  assert.equal(view.play(), false);
});

test('aborted or failed map preparation never hands a disposed view back to the room', async () => {
  const host = fixture();
  let done;
  host.scene.load = () => new Promise(resolve => { done = resolve; });
  const opening = host.open();
  await Promise.resolve();
  host.controller.abort();
  assert.equal(host.calls('dispose').length, 1);
  done();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(host.calls('dispose').length, 1);
  const failed = fixture();
  failed.scene.load = async () => { throw Error('decode'); };
  await assert.rejects(failed.open(), /decode/);
  assert.equal(failed.calls('dispose').length, 1);
  assert.equal(failed.options.signal.aborted, true);
});

test('appearance changes received during pause are applied to the scene without combat feedback', async () => {
  const host = fixture(), view = await host.open();
  const gear = new Map([[4, { weapon: 'ar' }]]);
  view.setActorGear(gear);
  assert.deepEqual(host.calls('gear'), []);
  view.prepare(host.match);
  view.play();
  view.pause();
  view.setActorGear(gear);
  view.setActorGear(null);
  view.reset();
  view.setActorGear(gear);
  view.dispose();
  view.setActorGear(gear);
  assert.deepEqual(host.calls('gear'), [[gear], [null]]);
  assert.deepEqual(host.calls('hudEvent').map(([e]) => e.type), ['room']);
});
