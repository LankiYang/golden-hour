import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createHostedTrainingGame } from './hosted-training-game.js';

const noop = () => {};
const welcome = { type: 'welcome', id: 1, room: 'local', modeId: 'tdm' };
const live = { type: 'room', room: welcome.room, modeId: 'tdm', round: 1, phase: 'live', scores: [0, 0],
  players: [{ id: 1, team: 0, kills: 0, deaths: 0, score: 0 }] };
const final = { ...live, phase: 'over', winner: 0, scores: [1, 0],
  players: [{ ...live.players[0], kills: 1, score: 100 }] };

// Keep the real session, progress and results page together. Only the worker,
// renderer and frame clock are replaced, so we control the last roster's timing.
async function fixture(t, initial = 'A') {
  let frame, finish, refresh, game;
  const controller = new AbortController();
  const globals = {
    document: new EventTarget(), window: new EventTarget(),
    requestAnimationFrame(fn) { frame = fn; return 1; }, cancelAnimationFrame: noop,
  };
  const previous = new Map(Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, globals);
  function close() { controller.abort(); game?.dispose(); }
  t.after(() => {
    close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const errors = [], results = [], notes = [];
  const account = Object.assign(new EventTarget(), { record: t.mock.fn(), flush: t.mock.fn() });
  function change(uid, notify = true) {
    account.identityKey = uid;
    account.state = { status: uid ? 'ready' : 'anonymous', authenticated: !!uid };
    if (notify) account.dispatchEvent(new Event('change'));
  }
  change(initial);
  const growth = {
    ownerDocument: { createElement: () => ({
      append(title, text) { this.text = text; },
      replaceWith(note) { notes.splice(notes.indexOf(this), 1, note); },
    }) },
    replaceChildren(note) { notes.splice(0, notes.length, note); }, querySelector: () => notes[0],
  };
  const end = { querySelector: key => key === '.e-cols > .e-col' ? growth : null };
  const menus = { pages: { pause: { querySelector: noop }, end }, show(page) { this.page = page; } };
  const hud = { menus, matchEnd(outcome, match, award) {
    menus.show('end');
    menus.endT = 0;
    notes.length = 0;
    results.push(award);
  } };
  const progression = { kill: t.mock.fn(), finish: t.mock.fn(() => ({ gained: 700 })) };
  const runtime = { ctx: { hud, settings: { primary: 'ar' }, audio: {} }, game: {},
    gfx: { renderer: { domElement: new EventTarget() } }, weaponBuild: noop };
  const dispose = t.mock.fn();
  game = createHostedTrainingGame({
    runtime, account, progression, signal: controller.signal, layer: { dataset: {} }, map: {}, adapter: {},
    mode: { id: 'tdm' }, loading: { present: noop }, loadingRound: noop, presented: noop,
    router: { onVisibilityChange(fn) { refresh = fn; return noop; } },
    fail(error) { errors.push(error); close(); },
  }, {
    renderResult: (hud, data) => hud.matchEnd(data.outcome, data.match, data.award),
    createView: () => ({
      screen: noop, enableAudio: noop, configure: noop, dispose,
      scene: { reset: noop, load: noop, models: noop, prepare: noop, event: noop, update: () => ({}) },
      hud: { reset: noop, update: noop, event: noop },
      controls: { enable: noop, disable: noop, read: noop },
    }),
    async openMatch({ onEvent }) {
      const state = { room: live, phase: 'live', me: live.players[0] };
      finish = ({ deferRoster = false } = {}) => {
        onEvent({ type: 'kill', round: 1, killer: 1, victim: 2, kills: 1, weapon: 'ar' });
        onEvent({ type: 'round-end', round: 1, winner: 0 });
        Object.assign(state, { phase: 'over', me: final.players[0], scores: final.scores, winner: final.winner });
        const deliver = () => { state.room = final; onEvent(final); };
        if (deferRoster) return deliver;
        deliver();
      };
      return { state, start() { onEvent(welcome); onEvent(live); }, setPaused: noop, dispose: noop, update: () => state };
    },
  });
  await game.prepare();
  await game.play();
  return { account, game, menus, errors, results, notes, progression, change, refresh, close, dispose,
    finish: options => finish(options), render: () => frame(performance.now()) };
}

test('a roster arriving during the wait settles once, even when the timer expires later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t);
  const deliver = f.finish({ deferRoster: true });
  f.render();
  t.mock.timers.tick(1999);
  assert.equal(f.account.flush.mock.callCount(), 0);
  assert.deepEqual(f.results, []);
  deliver();
  t.mock.timers.tick(1);
  assert.deepEqual(f.results, [{ gained: 700 }]);
  assert.equal(f.progression.finish.mock.callCount(), 1);
  assert.equal(f.account.flush.mock.callCount(), 1);
  assert.deepEqual(f.errors, []);
});

test('a timeout saves confirmed kills, ignores late awards and still redacts the report on account change', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t);
  const deliver = f.finish({ deferRoster: true });
  f.render();
  t.mock.timers.tick(2000);
  assert.deepEqual(f.results, [undefined]);
  assert.match(f.notes[0].text, /尚未收到完整结算/);
  assert.equal(f.progression.kill.mock.callCount(), 1);
  assert.equal(f.account.flush.mock.callCount(), 1);
  assert.equal(getEventListeners(f.account, 'change').length, 1);
  deliver();
  assert.equal(f.progression.finish.mock.callCount(), 0);
  assert.deepEqual(f.results, [undefined]);
  f.change('B');
  assert.match(f.notes[0].text, /切换了账号/);
  await f.game.play(true);
  deliver();
  f.finish();
  f.render();
  f.close();
  assert.deepEqual(f.results, [undefined, { gained: 700 }]);
  assert.equal(f.progression.finish.mock.callCount(), 1);
  assert.equal(f.account.flush.mock.callCount(), 2);
  assert.equal(getEventListeners(f.account, 'change').length, 0);
  assert.deepEqual(f.errors, []);
});

test('an owner change between settlement and first display suppresses the stale result', async t => {
  const f = await fixture(t);
  f.finish();
  f.change('B', false);
  f.render();
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.results, [undefined]);
  assert.match(f.notes[0].text, /切换了账号/);
  assert.equal(f.progression.finish.mock.callCount(), 1);
});

for (const initial of ['A', null]) test('a visible result is redacted immediately on ' +
  (initial ? 'account replacement' : 'guest login'), async t => {
  const f = await fixture(t, initial);
  f.finish();
  f.render();
  assert.deepEqual(f.results, [{ gained: 700 }]);
  f.change(initial);
  assert.equal(f.notes.length, 0);
  assert.equal(f.menus.endT, 0);
  f.change('B');
  assert.match(f.notes[0].text, /切换了账号/);
  assert.equal(f.menus.endT, -1);
  f.change(initial);
  f.refresh();
  f.refresh();
  assert.equal(f.notes.length, 1);
  assert.equal(f.results.length, 1);
  await f.game.play(true);
  f.finish();
  f.render();
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.results, [{ gained: 700 }, { gained: 700 }]);
  assert.equal(f.notes.length, 0);
  assert.equal(f.menus.endT, 0);
  assert.equal(getEventListeners(f.account, 'change').length, 1);
  f.close();
  f.close();
  await f.game.prepare();
  await f.game.play(true);
  f.change('C');
  assert.equal(getEventListeners(f.account, 'change').length, 0);
  assert.equal(f.notes.length, 0);
  assert.equal(f.dispose.mock.callCount(), 1);
  assert.equal(f.account.flush.mock.callCount(), 2);
  assert.equal(f.progression.finish.mock.callCount(), 2);
});

test('a failed save leaves the result guarded without affecting another menu', async t => {
  const f = await fixture(t);
  f.account.flush.mock.mockImplementation(() => Promise.reject(Error('offline')));
  f.finish();
  f.render();
  await Promise.resolve();
  f.menus.show('main');
  f.change('B');
  assert.equal(f.notes.length, 0);
  f.menus.show('end');
  f.refresh();
  assert.match(f.notes[0].text, /切换了账号/);
  f.close();
  assert.equal(f.account.flush.mock.callCount(), 1);
  assert.deepEqual(f.errors, []);
});
