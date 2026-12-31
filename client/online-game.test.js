import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OnlineGame } from './online-game.js';
import { RoomSession } from './room-session.js';
import { createNetworkMatch } from './network-match.js';
import { createNetworkReport } from './network-report.js';

const settle = () => new Promise(resolve => setImmediate(resolve));
function pending() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const map = { id: 'yard', version: '1', clientScene: 'gltf', modes: ['tdm'] };
const mode = { id: 'tdm', clientAdapter: 'teams' };
const welcome = { type: 'welcome', id: 7, room: 'abc', weapons: [
  { id: 'ar', mag: 30, interval: .1, reload: 2 }, { id: 'pistol', mag: 15, interval: .2, reload: 1 },
] };
function room(fields) {
  return { type: 'room', room: welcome.room, round: 3, phase: 'live', mapId: map.id, mapVersion: map.version,
    clientScene: map.clientScene, modeId: mode.id, modeAdapter: mode.clientAdapter, modeState: { equipment: [] },
    players: [{ id: welcome.id, team: 0, score: 0, kills: 0, deaths: 0 }], scores: [0, 0], ...fields };
}
function frame(phase = 'live') {
  return { tick: 14, time: 234, remaining: 5000, phase, scores: [0, 0], players: [
    { id: welcome.id, team: 0, alive: true, x: 0, y: 0, z: 0, yaw: 0, pitch: 0,
      weapon: 'ar', cooldown: 0, ammo: 30, reserve: 90, hp: 100, ack: 12, shotAck: 0 },
  ] };
}

// Exercise the real room, scene coordinator and round. Keep I/O, presentation
// and the animation clock under test control so either channel can arrive first.
function fixture(t, { mount, equip, draw = () => {}, initial = room() } = {}) {
  const frames = new Map(), commands = [], errors = [], pages = [];
  let sequence = 0, session;
  const globals = {
    document: { body: { classList: { add() {}, remove() {} } } },
    requestAnimationFrame(callback) { frames.set(++sequence, callback); return sequence; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  const previous = Object.entries(globals).map(([key]) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  t.after(async () => {
    try { await session?.leave(); }
    finally {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
  function render() {
    assert.equal(frames.size, 1, 'a single game loop owns this frame');
    const [id, callback] = frames.entries().next().value;
    frames.delete(id);
    callback(performance.now());
  }
  const runtime = {
    game: { state: 'menu' }, weaponBuild() {},
    ctx: { settings: { primary: 'ar' }, audio: { init() {}, music: { menu() {} } },
      hud: { menus: { show() {}, go() {} }, show(page) { pages.push(page); } } },
  };
  const net = Object.assign(new EventTarget(), {
    writer: {}, id: welcome.id, metrics: {}, checkSupport() {}, input() {},
    async connect(hello) { this.hello = hello; this.writer = {}; session.event(welcome); session.event(initial); },
    async leave() { this.writer = null; },
    async send(command) {
      commands.push(command.type);
      if (command.type === 'equip') await equip?.promise;
    },
  });
  const show = t.mock.fn(() => true), prepare = t.mock.fn(), reportEvent = t.mock.fn(), setActorGear = t.mock.fn();
  const services = {
    match: createNetworkMatch, mode: () => ({}),
    report: () => ({ event: reportEvent, pause() {}, show, dispose() {} }),
    layer: () => ({ layer: { hidden: true }, capture() {}, release() {}, mount: () => mount?.promise, dispose() {} }),
    view: async () => ({ models() {}, prepare, setActorGear, event() {}, pause() {}, play: () => true, read: () => ({}),
      draw, reset() {}, dispose() {} }),
  };
  const engine = new OnlineGame({ net, runtime, gate: { canEquipWeapon: () => true }, getProgression() {},
    onError: error => session.fail(error) }, services);
  session = new RoomSession({
    net, engine, account: { playerName: 'local', flush() {} }, onlineKills: { event() {}, reset() {} },
    loading: { update() {}, begin() {}, hide() {}, finish() {}, present: ready => ready() },
    getMap: () => ({ mapId: map.id, version: map.version, colliders: [], clientScene: map.clientScene }),
    config: () => ({}), authorize: () => 'local',
    createUI: () => ({
      busy() {}, selection: () => ({ mapId: map.id, modeId: mode.id }), catalog: () => ({ maps: [map], modes: [mode] }),
      status() {}, clearError() {}, isCoop: () => false, render() {}, joined() {}, refreshRoster() {},
      left(message) { if (message) errors.push(message); },
    }),
  });
  return { session, engine, net, errors, pages, commands, frames, render, show, prepare, reportEvent, setActorGear };
}

test('a live round ending during the first mount retains its private result exactly once', async t => {
  const mount = pending();
  const { session, errors, show, reportEvent } = fixture(t, { mount });
  const joining = session.join('quick');
  await settle();
  assert.equal(session.inMatch, true);
  assert.equal(session.scene.ready, false);
  const scores = [40, 39];
  const end = { type: 'round-end', round: 3, winner: 0, scores, shotStats: { shots: 0, hits: 0, head: 0 } };
  const final = room({ phase: 'over', winner: 0, scores });
  const settlement = { room: final.room, round: final.round, score: 0, won: true, award: { gained: 60 } };
  // Only the first final roster carries a settlement from the room's ledger.
  session.onlineKills.event = event => event === final ? settlement : undefined;
  session.event(end);
  session.event(final);
  mount.resolve();
  await joining;
  await settle();
  assert.equal(session.phase, 'joined');
  assert.deepEqual(errors, []);
  assert.equal(show.mock.callCount(), 1, 'the server does not have to repeat its final roster');
  const [state, result] = show.mock.calls[0].arguments;
  assert.equal(state.phase, 'over');
  assert.equal(state.room.round, final.round);
  assert.deepEqual(state.scores, scores);
  assert.deepEqual(result, settlement);
  session.event({ ...final });
  assert.equal(show.mock.callCount(), 1);
  const ends = reportEvent.mock.calls.map(call => call.arguments[0]).filter(event => event.type === 'round-end');
  assert.deepEqual(ends.map(event => event.shotStats), [end.shotStats]);
});

for (const when of ['before mount', 'after mount', 'after a resumed live roster']) {
  test(`missing round-end during map loading and receiving the result ${when}`, async t => {
    const mount = pending();
    const { session, engine, net, errors, reportEvent } = fixture(t, { mount });
    const renderResult = t.mock.fn(), ledger = t.mock.method(session.onlineKills, 'event');
    engine.ctx.hud.menus.pages = { pause: { ownerDocument: { body: { dataset: {} } }, querySelector() {} } };
    engine.services.report = options => {
      const report = createNetworkReport({ ...options, renderResult });
      return { ...report, pause() {}, event(e) { reportEvent(e); report.event(e); } };
    };
    const joining = session.join('quick');
    await settle();
    net.writer = null;
    net.dispatchEvent(new Event('interrupted'));
    net.writer = {};
    const counts = { shots: 0, hits: 0, head: 0 };
    session.event({ ...welcome, completedShots: { round: 3, ...counts } });
    if (when === 'after mount') {
      mount.resolve();
      await settle();
      assert.equal(session.scene.ready, true);
    }
    // A real live roster after welcome invalidates the restored counters.
    if (when === 'after a resumed live roster') session.event(room());
    const final = room({ phase: 'over', winner: 0, scores: [40, 39] });
    session.event(final);
    net.dispatchEvent(new Event('recovered'));
    mount.resolve();
    await joining;
    session.event({ ...final });
    assert.deepEqual(errors, []);
    assert.equal(renderResult.mock.callCount(), 1);
    const { match, award } = renderResult.mock.calls[0].arguments[1];
    assert.deepEqual(match.player.stats, when === 'after a resumed live roster' ? undefined : counts);
    assert.equal(award, undefined);
    for (const listener of [ledger, reportEvent])
      assert.ok(listener.mock.calls.every(call => call.arguments[0].type !== 'round-end'));
  });
}

test('a second round that fails to prepare on a reused map exits cleanly', async t => {
  const { session, engine, net, errors, frames, prepare } = fixture(t);
  await session.join('quick');
  session.event({ type: 'round-end', round: 3, winner: 0, scores: [40, 39] });
  session.event(room({ phase: 'over', winner: 0, scores: [40, 39] }));
  assert.equal(engine.stage, 'over');
  prepare.mock.mockImplementationOnce(() => { throw Error('次局场景准备失败'); });
  session.event({ type: 'round-start', round: 4 });
  session.event(room({ phase: 'countdown', round: 4, deploying: true }));
  await settle();
  assert.equal(prepare.mock.callCount(), 2);
  assert.equal(session.phase, 'idle');
  assert.equal(engine.stage, 'idle');
  assert.equal(net.writer, null);
  assert.equal(session.room, null);
  assert.equal(frames.size, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /次局场景准备失败/);
});

test('a reliable result before the first frame cancels the startup deadline and the next round can deploy', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, engine, errors, show, prepare, commands, render } = fixture(t);
  await session.join('quick');
  session.event({ type: 'round-end', round: 3, winner: 0, scores: [40, 39] });
  session.event(room({ phase: 'over', winner: 0, scores: [40, 39] }));
  assert.equal(engine.stage, 'over');
  assert.equal(show.mock.callCount(), 1);
  t.mock.timers.tick(45001);
  await settle();
  assert.deepEqual(errors, []);
  assert.equal(session.phase, 'joined');

  session.event({ type: 'round-start', round: 4 });
  session.event(room({ phase: 'countdown', round: 4, deploying: true }));
  session.snapshot(frame('countdown'));
  await settle();
  assert.deepEqual(commands, ['equip']);
  render();
  assert.deepEqual(commands, ['equip', 'scene-ready']);
  assert.equal(prepare.mock.callCount(), 2);
});

test('recovery before the scene finishes loading enters a real pause and waits for manual resume', async t => {
  const mount = pending();
  const { session, engine, net, pages, frames, render } = fixture(t, { mount });
  const joining = session.join('quick');
  await settle();
  net.writer = null;
  net.dispatchEvent(new Event('interrupted'));
  net.writer = {};
  session.event(welcome);
  session.event(room());
  session.snapshot(frame());
  net.dispatchEvent(new Event('recovered'));
  assert.equal(session.canResume, false);
  mount.resolve();
  await joining;
  await settle();
  assert.equal(engine.stage, 'paused');
  assert.equal(engine.game.state, 'paused');
  assert.equal(engine.round.match.state.paused, true);
  assert.equal(pages.at(-1), 'pause');
  assert.equal(frames.size, 0);
  assert.equal(session.canResume, true);
  engine.resume();
  render();
  assert.equal(engine.round.match.state.paused, false);
  assert.equal(engine.stage, 'playing');
});

test('a frame failure during the initial equip closes the room and permits a clean rejoin', async t => {
  const equip = pending();
  const draw = t.mock.fn();
  draw.mock.mockImplementationOnce(() => { throw Error('画面绘制失败'); });
  const { session, engine, errors, frames, render, commands } = fixture(t, { equip, draw });
  const joining = session.join('quick');
  await settle();
  assert.deepEqual(commands, ['equip']);
  assert.equal(session.phase, 'joining');
  session.snapshot(frame());
  await settle();
  render();
  equip.resolve();
  await joining;
  await settle();
  assert.deepEqual(errors, ['画面绘制失败']);
  assert.equal(session.phase, 'idle');
  assert.equal(frames.size, 0);

  await session.join('quick');
  session.snapshot(frame());
  await settle();
  render();
  assert.equal(session.phase, 'joined');
  assert.equal(engine.stage, 'playing');
  assert.equal(frames.size, 1);
  assert.equal(draw.mock.callCount(), 2);
  assert.deepEqual(commands, ['equip', 'equip']);
});

test('recovery during the initial equip preserves the seat and never replays an uncertain command', async t => {
  const equip = pending();
  const { session, net, commands, errors } = fixture(t, { equip });
  const joining = session.join('quick');
  await settle();
  assert.deepEqual(commands, ['equip']);
  net.writer = null;
  net.dispatchEvent(new Event('interrupted'));
  equip.reject(Error('write cancelled'));
  await settle();
  assert.equal(session.recovering, true);
  assert.equal(session.connected, false);
  net.writer = {};
  session.event(welcome);
  session.event(room());
  session.snapshot(frame());
  net.dispatchEvent(new Event('recovered'));
  await joining;
  assert.equal(session.connected, true);
  assert.deepEqual(commands, ['equip']);
  assert.deepEqual(errors, []);
});

test('a genuine equipment failure still returns to the room menu', async t => {
  const equip = pending();
  const { session, errors } = fixture(t, { equip });
  const joining = session.join('quick');
  await settle();
  equip.reject(Error('无法应用配装'));
  await joining;
  assert.equal(session.phase, 'idle');
  assert.deepEqual(errors, ['无法应用配装']);
});

test('switching accounts before the map is ready prevents a mixed-identity hello', async t => {
  const loading = pending();
  const { session, net, commands, errors } = fixture(t);
  session.config = () => loading.promise;
  const connect = t.mock.method(net, 'connect');
  const joining = session.join('quick');
  await settle();
  session.onlineKills.changedAccount = true;
  loading.resolve({});
  await joining;
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(session.phase, 'idle');
  assert.deepEqual(commands, []);
  assert.match(errors[0], /账号已切换/);
});

test('first joining an already finished room never replays its previous players’ result', async t => {
  const initial = room({ phase: 'over', winner: 0, scores: [40, 39] });
  const { session, engine, show, prepare } = fixture(t, { initial });
  await session.join('listed', initial.room);
  assert.equal(session.phase, 'joined');
  assert.equal(engine.stage, 'lobby');
  assert.equal(prepare.mock.callCount(), 0);
  assert.equal(show.mock.callCount(), 0);
  session.event(room({ phase: 'countdown', round: 4 }));
  assert.equal(engine.round.number, 4);
  assert.equal(prepare.mock.callCount(), 1);
});

test('an end between map mount and final roster is passed once and invalid private data is ignored', async t => {
  const mount = pending();
  const { session, engine, show, reportEvent } = fixture(t, { mount });
  const joining = session.join('quick');
  await settle();
  const end = { type: 'round-end', round: 3, scores: [40, 0], winner: 0 };
  const ledger = session.onlineKills.event = t.mock.fn();
  session.event({ ...end, id: 123 });
  session.event({ ...end, winner: 9 });
  assert.equal(ledger.mock.callCount(), 0);
  session.event(end);
  mount.resolve();
  await joining;
  assert.equal(engine.round.match.state.phase, 'over');
  assert.equal(show.mock.callCount(), 0);
  session.event(room({ phase: 'over', winner: 0, scores: [40, 0] }));
  assert.equal(show.mock.callCount(), 1);
  assert.deepEqual(reportEvent.mock.calls.map(c => c.arguments[0]).filter(e => e.type === 'round-end'), [end]);
});

test('quitting a completed round restores the home screen without opening the public lobby', async t => {
  const { session, engine, pages } = fixture(t);
  await session.join('quick');
  session.event(room({ phase: 'over', winner: 0, scores: [40, 38] }));
  await settle();
  const go = engine.ctx.hud.menus.go = t.mock.fn();
  await session.leave();
  assert.equal(engine.game.state, 'menu');
  assert.equal(pages.at(-1), 'menu');
  assert.equal(go.mock.callCount(), 0);
});

test('a missing final seat restores the real room menu instead of leaving the player behind a hidden layer', async t => {
  const { session, engine, show, pages, frames } = fixture(t);
  const go = engine.ctx.hud.menus.go = t.mock.fn();
  await session.join('quick');
  show.mock.mockImplementation(() => false);
  session.event(room({ phase: 'over', winner: 1, players: [], scores: [38, 40] }));
  assert.equal(show.mock.callCount(), 1);
  assert.equal(engine.game.state, 'menu');
  assert.equal(engine.stage, 'lobby');
  assert.equal(pages.at(-1), 'menu');
  assert.deepEqual(go.mock.calls.at(-1).arguments, ['online']);
  assert.equal(frames.size, 0);
  assert.equal(engine.layer.layer.hidden, true);
});

for (const phase of ['live', 'over']) test(`resuming from phase ${phase} restores shot counts without a second settlement`, async t => {
  const { session, engine, reportEvent, show } = fixture(t);
  await session.join('quick');
  session.snapshot(frame(phase));
  assert.equal(engine.round.match.state.phase, phase);
  engine.pause();
  const completedShots = { round: 3, shots: 5, hits: 3, head: 1 };
  session.event({ ...welcome, completedShots, resume: 'private-transport-field' });
  session.event(room({ phase: 'over', scores: [40, 39], winner: 0 }));
  const events = reportEvent.mock.calls.map(c => c.arguments[0]);
  const last = events.findLast(e => e.type === 'welcome');
  assert.deepEqual(last.completedShots, completedShots);
  assert.equal(last.resume, undefined);
  assert.ok(!events.some(e => e.type === 'round-end'));
  assert.equal(show.mock.callCount(), 1);
  assert.equal(show.mock.calls[0].arguments[1], undefined);
});

test('live appearances belong to the room view and survive the initial load but never a new baseline', async t => {
  const mount = pending();
  const { session, net, reportEvent, setActorGear, errors } = fixture(t, { mount });
  const joining = session.join('quick');
  await settle();
  assert.equal(net.hello.actorGear, true);
  const appearance = (magazine, fields) => ({
    type: 'actor-gear', room: welcome.room, round: 3,
    actors: [{ id: 8, deaths: 0, weapon: 'ar', build: { magazine } }], ...fields,
  });
  const peer = { id: 9, deaths: 1, weapon: 'pistol', build: { magazine: 'ext' } };
  session.event(appearance('ext', { actors: [peer] }));
  session.event(appearance('fast', { seat: 8 }));
  session.event(appearance('ext', { round: 2 }));
  session.event(appearance('ext', { room: 'other' }));
  assert.equal(setActorGear.mock.callCount(), 0);
  mount.resolve();
  await joining;
  await settle();
  const calls = () => setActorGear.mock.calls.map(call => call.arguments[0]?.get(8)?.build.magazine ?? null);
  assert.deepEqual(calls(), ['fast']);
  assert.equal(setActorGear.mock.calls[0].arguments[0].get(9).build.magazine, 'ext');
  session.event(appearance('ext', { seat: 8 }));
  assert.equal(setActorGear.mock.calls[1].arguments[0].get(9).build.magazine, 'ext');
  session.event(appearance('ext', { actors: [] }));
  session.event(appearance('ext'));
  // A restored seat can be all factory and receive no further visual message.
  session.event(welcome);
  session.event(room());
  session.event(appearance('fast', { seat: 8 }));
  assert.deepEqual(calls(), ['fast', 'ext', null, 'ext', null]);
  session.event({ type: 'round-start', round: 4 });
  session.event(room({ round: 4 }));
  session.event(appearance('ext'));
  assert.equal(setActorGear.mock.callCount(), 5, 'ignore stale appearance from round three');
  session.event(appearance('fast', { round: 4 }));
  assert.equal(calls().at(-1), 'fast');
  assert.ok(reportEvent.mock.calls.every(call => call.arguments[0].type !== 'actor-gear'));
  await session.leave();
  session.event(appearance('ext', { round: 4 }));
  assert.equal(setActorGear.mock.callCount(), 6);
  assert.deepEqual(errors, []);
});
