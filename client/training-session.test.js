import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrainingSession } from './training-session.js';

const selection = { map: { id: 'yard' }, weapon: 'selected', difficulty: 'regular' };

function setup({ start, load, opening, onEvent, visible, suspended } = {}) {
  const rounds = [], frames = new Map(), errors = [], screens = [], events = [], poses = [];
  let serial = 0;
  const controls = {
    enable(touch) { this.mode = touch ? 'touch' : 'mouse'; },
    disable() { this.mode = null; },
    read(ads) { return { ads }; },
  };
  const clock = {
    request(fn) { frames.set(serial, fn); return serial++; },
    cancel(id) { frames.delete(id); }, now: () => 100,
  };
  const scene = {
    reset() {}, load: load ?? (() => {}), models(id, build) { this.weapon = id; this.build = build; },
    prepare(map, data) {
      assert.deepEqual(Object.keys(data).sort(), ['mapData', 'world']);
      assert.equal(data.mapData.id, map.id);
    },
    update(dt, state, input) { assert.equal(input.ads, state.ads); return { aim: 1, speed: .25 }; },
    event(e) { events.push('scene-' + e.type); },
  };
  const hud = {
    reset() { events.length = 0; },
    update(dt, state, aim, speed) { poses.push([dt, state.phase, aim, speed]); },
    event(e) { events.push('hud-' + e.type); },
  };
  const session = createTrainingSession({
    async openMatch(options) {
      const match = {
        options, world: {}, mapData: options.map, joins: 0, releases: 0,
        state: { me: { id: 1 }, phase: 'live', ads: true },
        start(loadout) { this.joins++; this.loadout = loadout; return start?.(); },
        setPaused(paused) { this.state.paused = paused; },
        update() { return this.state; },
        dispose() { this.releases++; },
      };
      rounds.push(match);
      await opening;
      return match;
    },
    controls, clock, scene, hud, onEvent, visible, suspended,
    onScreen(stage) { screens.push(stage); }, onError(error) { errors.push(error); },
  });
  function frame() {
    assert.equal(frames.size, 1);
    const [[id, fn]] = frames;
    frames.delete(id);
    fn(1000);
  }
  return { session, controls, rounds, frames, errors, screens, frame, events, poses, scene };
}

test('scene readiness gates a single start; loss of focus during startup keeps the clock stopped', async () => {
  const map = Promise.withResolvers(), join = Promise.withResolvers();
  const { session, frames, rounds, controls, screens, frame, poses, scene } =
    setup({ load: () => map.promise, start: () => join.promise });
  const loading = session.prepare(selection);
  await session.play();
  assert.equal(rounds[0].joins, 0);
  map.resolve();
  await loading;
  assert.equal(scene.weapon, rounds[0].options.weapon);
  const starting = session.play(true);
  assert.equal(controls.mode, 'touch');
  await session.play();
  session.pause();
  join.resolve();
  await starting;
  assert.equal(rounds[0].state.paused, true);
  assert.equal(frames.size, 0);
  assert.equal(controls.mode, null);
  await session.play(false);
  assert.equal(controls.mode, 'mouse');
  assert.equal(rounds[0].joins, 1);
  assert.deepEqual(screens, ['loading', 'ready', 'starting', 'paused', 'starting', 'playing']);
  frame();
  assert.deepEqual(poses, [[.1, 'live', 1, .25]]);
  session.pause();
  assert.equal(frames.size, 0);
  session.dispose();
});

test('an orientation gate blocks deployment and freezes queued frames until explicit resume', async () => {
  let portrait = true, deployments = 0;
  const { session, controls, rounds, frames, frame, poses } = setup({ suspended: () => portrait });
  await session.prepare(selection);
  await session.play(true);
  assert.equal(session.stage, 'ready');
  assert.equal(rounds[0].joins, 0);
  portrait = false;
  await session.play(true);
  rounds[0].options.onDeployment(() => deployments++);
  portrait = true;
  frame();
  assert.equal(session.stage, 'paused');
  assert.equal(controls.mode, null);
  assert.ok(rounds[0].state.paused);
  assert.equal(frames.size, 0);
  assert.equal(poses.length, 0);
  assert.equal(deployments, 0);
  await session.play(true);
  assert.equal(session.stage, 'paused');
  portrait = false;
  await session.play(true);
  frame();
  assert.equal(rounds[0].joins, 1);
  assert.equal(deployments, 1);
  assert.equal(poses.length, 1);
  session.dispose();
});

test('match end, replay and map switch retire old events, simulation and frame callbacks', async () => {
  const { session, frames, rounds, events, errors, frame } = setup();
  await session.prepare(selection);
  await session.play();
  const first = rounds[0];
  first.options.onEvent({ type: 'shot', local: true, id: 1 });
  first.options.onEvent({ type: 'shot', id: 1 });
  first.options.onEvent({ type: 'damage', id: 2 });
  assert.deepEqual(events, ['scene-shot', 'hud-shot', 'scene-damage', 'hud-damage']);
  first.state.phase = 'over';
  frame();
  assert.equal(session.stage, 'over');
  assert.equal(session.state, first.state);
  assert.equal(frames.size, 0);
  await session.play();
  assert.equal(rounds[1].joins, 1);
  assert.equal(session.stage, 'playing');
  first.options.onEvent({ type: 'kill' });
  first.options.onError(Error('late failure'));
  assert.deepEqual(events, []);
  assert.deepEqual(errors, []);
  session.pause();
  await session.prepare({ ...selection, map: { id: 'next' } });
  await session.play();
  assert.equal(rounds[2].mapData.id, 'next');
  session.dispose();
  session.dispose();
  assert.equal(frames.size, 0);
  assert.equal(session.state, undefined);
  assert.deepEqual(rounds.map(r => r.releases), [1, 1, 1]);
});

test('a scene error cancels the pending connection and disposes a late result', async () => {
  const opening = Promise.withResolvers();
  const { session, rounds, errors, frames } = setup({
    load: async () => { throw Error('load failed'); }, opening: opening.promise,
  });
  await session.prepare(selection);
  assert.equal(rounds[0].options.signal.aborted, true);
  opening.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(rounds[0].releases, 1);
  assert.equal(frames.size, 0);
  assert.equal(session.stage, 'disposed');
  assert.deepEqual(errors.map(e => e.message), ['load failed']);
});

test('disposing while waiting for a handshake cannot restart the renderer', async () => {
  const join = Promise.withResolvers();
  const { session, frames, errors, rounds } = setup({ start: () => join.promise });
  await session.prepare(selection);
  const starting = session.play();
  session.dispose();
  join.resolve();
  await starting;
  assert.equal(rounds[0].releases, 1);
  assert.equal(frames.size, 0);
  assert.equal(session.stage, 'disposed');
  assert.deepEqual(errors, []);
});

test('changing a ready loadout reuses the warmed match and carries the exact build through replay', async () => {
  const { session, scene, rounds, frame, errors } = setup();
  const selected = { weapon: 'rpk', build: { magazine: 'rpk75' } };
  await session.prepare(selection);
  const changing = session.selectLoadout(selected);
  await session.play();
  await changing;
  assert.equal(rounds.length, 1);
  assert.equal(rounds[0].joins, 0);
  assert.equal(scene.weapon, selected.weapon);
  assert.equal(scene.build, selected.build);
  await session.play();
  assert.deepEqual(rounds[0].loadout, selected);
  await session.selectLoadout(selection);
  session.pause();
  await session.selectLoadout(selection);
  await session.play();
  assert.equal(rounds[0].joins, 1);
  assert.equal(scene.build, selected.build);
  rounds[0].state.phase = 'over';
  frame();
  await session.play();
  assert.equal(rounds[0].releases, 1);
  assert.equal(rounds[1].loadout.build, selected.build);
  assert.deepEqual(errors, []);
  session.dispose();
});

test('an unavailable optional rifle does not discard the last playable loadout or worker', async () => {
  const { session, rounds, errors, scene } = setup();
  const build = { magazine: 'acr45' };
  await session.prepare({ ...selection, weapon: 'acr', build });
  scene.models = async () => { throw Error('optional download failed'); };
  await assert.rejects(session.selectLoadout({ weapon: 'vector' }), /optional download failed/);
  assert.equal(session.stage, 'ready');
  assert.deepEqual(errors, []);
  await session.play();
  assert.equal(rounds.length, 1);
  assert.equal(rounds[0].loadout.build, build);
  assert.equal(rounds[0].loadout.weapon, 'acr');
  session.dispose();
});

test('only replay adopts a changed kit, and events from the retired worker cannot reach the host', async () => {
  const observed = [];
  const { session, rounds, frame, scene } = setup({ onEvent: e => observed.push(e.type) });
  const options = { ...selection, modeId: 'hardpoint' };
  const next = { weapon: 'scar', build: { optic: 'holo' }, partner: { weapon: 'pistol' } };
  await session.prepare(options);
  await session.play(false);
  session.pause();
  await session.play(false, next);
  assert.equal(rounds[0].loadout.weapon, selection.weapon);
  rounds[0].state.phase = 'over';
  frame();
  await session.play(false, next);
  assert.equal(rounds[0].releases, 1);
  assert.equal(rounds[1].options.modeId, 'hardpoint');
  assert.deepEqual(rounds[1].loadout, next);
  assert.equal(scene.weapon, 'scar');
  assert.deepEqual(scene.build, next.build);
  rounds[0].options.onEvent({ type: 'kill' });
  rounds[1].options.onEvent({ type: 'welcome' });
  session.dispose();
  rounds[1].options.onEvent({ type: 'kill' });
  assert.deepEqual(observed, ['welcome']);
});

test('a covered spawn and hidden tab cannot spend the playable countdown', async () => {
  let visible = false, confirmed = 0;
  const { session, rounds, frame, poses } = setup({ visible: () => visible });
  await session.prepare(selection);
  rounds[0].options.onDeployment(() => { confirmed++; assert.ok(poses.length); });
  await session.play();
  frame();
  frame();
  assert.equal(confirmed, 0);
  session.pause();
  visible = true;
  assert.equal(confirmed, 0);
  await session.play();
  frame();
  frame();
  assert.equal(confirmed, 1);
  session.dispose();
});

test('a touch interaction only reaches the current playing round, including a downed player', async () => {
  const { session, rounds, frame } = setup();
  const actions = [];
  assert.equal(session.interact(), false);
  await session.prepare(selection);
  rounds[0].interact = () => { actions.push(0); return true; };
  assert.equal(session.interact(), false);
  await session.play(true);
  rounds[0].state.me.alive = false;
  assert.equal(session.interact(), true);
  session.pause();
  assert.equal(session.interact(), false);
  await session.play(true);
  rounds[0].state.phase = 'over';
  frame();
  assert.equal(session.interact(), false);
  await session.play(true);
  rounds[1].interact = () => { actions.push(1); return false; };
  assert.equal(session.interact(), false);
  session.dispose();
  assert.equal(session.interact(), false);
  assert.deepEqual(actions, [0, 1]);
});
