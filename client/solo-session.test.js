import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createSoloSession } from './solo-session.js';
import { ToyAccount } from './toy-account.js';

const noop = () => {};

test('the native solo launcher can mount a map without importing the lobby first', async () => {
  const { mapSceneAdapter, modeAdapter } = await import('./content-capabilities.js');
  for (const scene of ['hotel', 'gltf']) assert.equal(typeof mapSceneAdapter(scene)?.prepare, 'function');
  for (const mode of ['teams', 'hardpoint', 'zombies']) assert.equal(typeof modeAdapter(mode)?.prepare, 'function');
});

async function fixture({ guest = false, cooperative = false } = {}) {
  const clouds = new Map(), calls = [], results = [], exits = [];
  const sdk = {
    user: 'A', reads: 0,
    async isSupport(name) { return name === 'setCloudStorage'; },
    async getUserProfile() { this.reads++; return { nickname: 'player', toyOpenId: this.user }; },
    async getCloudStorage() { return { ...clouds.get(this.user) }; },
    async setCloudStorage(data) { clouds.set(this.user, { ...clouds.get(this.user), ...data }); },
  };
  const account = new ToyAccount({ sdk, storage: null, locks: null });
  if (!guest) await account.authorize();
  const progression = {
    kill(weapon, head, count) { calls.push([account.identityKey, weapon, count]); },
    finish(score, won) { calls.push([account.identityKey, 'finish', score, won]); return { gained: score + 600 }; },
  };
  const previous = new EventTarget();
  const engine = {
    net: previous, ctx: { settings: { primary: 'ar' }, match: {} },
    setConnection(net) { this.net = net; },
    prepareDeployment: noop, cancelDeployment: noop, joinBuilds: noop, event: noop, actor: noop,
    enter() { this.active = true; }, exit() { this.active = false; },
    loadoutCommand: () => ({ type: 'equip', weapon: 'ar' }),
    finishRound(outcome, award) { results.push(award); },
  };
  const mode = { id: cooperative ? 'cordon' : 'tdm' };
  const map = { id: 'arena', modes: [mode.id], training: { cooperative } };
  const session = createSoloSession({
    account, progression, map, mode, engine, loading: { begin: noop, hide: noop },
    onExit: message => exits.push(message),
  });
  const { net, scene } = session;
  const send = event => net.emit('event', event);
  const room = (phase, kills) => ({
    type: 'room', room: 'SOLO', modeId: mode.id, modeAdapter: cooperative ? 'zombies' : 'teams',
    phase, round: 1, winner: phase === 'over' ? 0 : -1, players: [{ id: 1, team: 0, kills }],
  });
  // Simulate a loaded worker and scene, retaining RoomSession's join, events and teardown.
  net.checkSupport = noop;
  net.load = async () => ({ catalog: { maps: [map] } });
  net.connect = hello => {
    assert.equal(hello.uid, undefined);
    net.id = 1;
    send({ type: 'welcome', room: 'SOLO', id: 1, modeId: mode.id });
    send(room('live', 0));
  };
  scene.update = data => { scene.room = data; scene.ready = true; scene.onReady(); };
  return {
    account, sdk, clouds, session, calls, results, exits, engine, previous,
    async join() { await session.join('quick'); assert.equal(session.phase, 'joined'); },
    async change(user) { sdk.user = user; await account.authorize(); },
    kill(kills) { send({ type: 'kill', round: 1, killer: 1, victim: 2, weapon: 'ar', kills }); },
    finish(kills) { send({ type: 'round-end', round: 1, winner: 0 }); send(room('over', kills)); },
  };
}

test('loading binds the owner even before the first await, and a rejected join detaches it', async () => {
  const f = await fixture();
  const joining = f.session.join('quick');
  await f.change('B');
  await joining;
  assert.equal(f.session.phase, 'idle');
  assert.match(f.exits[0], /账号已切换/);
  assert.equal(f.engine.net, f.previous);
  assert.equal(getEventListeners(f.account, 'change').length, 0);
});

test('cancelling training before welcome releases the account and restores the lobby connection', async () => {
  const f = await fixture();
  const joining = f.session.join('quick');
  await f.session.leave();
  await joining;
  assert.equal(getEventListeners(f.account, 'change').length, 0);
  assert.equal(f.engine.net, f.previous);
  assert.deepEqual(f.exits, [undefined]);
});

test('switching players during training permanently stops this worker, even after switching back', async () => {
  for (const users of [['B'], ['B', 'A']]) {
    const f = await fixture();
    await f.join();
    f.kill(1);
    await f.account.flush();
    for (const user of users) await f.change(user);
    f.kill(2);
    f.finish(2);
    await f.account.flush();
    assert.equal(f.session.onlineKills.changedAccount, true);
    assert.equal(f.account.state.training, users.at(-1) === 'A' ? 1 : 0);
    assert.deepEqual(f.calls, [['A', 'ar', 1]]);
    assert.deepEqual(f.results, [undefined]);
    assert.equal(f.clouds.has('B'), false);
    await f.session.leave();
  }
});

test('a failed owner check at flush prevents later kills and match XP reaching the guest', async () => {
  const f = await fixture();
  await f.join();
  f.kill(1);
  f.sdk.user = 'B';
  await f.account.flush();
  assert.equal(f.account.state.authenticated, false);
  f.kill(2);
  f.finish(2);
  assert.deepEqual(f.calls, [['A', 'ar', 1]]);
  assert.deepEqual(f.results, [undefined]);
  assert.equal(f.clouds.size, 0);
  await f.session.leave();
});

test('an account notification inside record also invalidates the current weapon award', async () => {
  const f = await fixture();
  await f.join();
  let changing;
  f.account.record = () => { changing = f.change('B'); };
  f.kill(1);
  await changing;
  f.finish(1);
  assert.deepEqual(f.calls, []);
  await f.session.leave();
});

test('same-account sync preserves credit once and the result remains guarded until exit', async () => {
  const f = await fixture();
  await f.join();
  f.kill(1);
  await f.account.flush();
  f.kill(1);
  f.kill(2);
  f.finish(2);
  f.finish(2);
  await f.account.flush();
  assert.equal(f.session.onlineKills.changedAccount, false);
  assert.deepEqual([f.account.state.training, f.account.state.online], [2, 0]);
  assert.deepEqual(f.calls, [['A', 'ar', 1], ['A', 'ar', 1], ['A', 'finish', 200, true]]);
  assert.deepEqual(f.results, [{ gained: 800 }]);
  await f.change('B');
  assert.equal(f.session.onlineKills.changedAccount, true);
  await f.session.leave();
  assert.equal(getEventListeners(f.account, 'change').length, 0);
  assert.equal(f.engine.net, f.previous);
  f.kill(3);
  assert.equal(f.calls.length, 3);
});

test('Toy guests train locally without a login and cannot transfer the match by signing in', async () => {
  for (const login of [false, true]) {
    const f = await fixture({ guest: true });
    await f.join();
    f.kill(1);
    assert.equal(f.sdk.reads, 0);
    if (login) await f.change('A');
    f.finish(1);
    await f.session.leave();
    assert.deepEqual(f.calls, login ? [[null, 'ar', 1]] : [[null, 'ar', 1], [null, 'finish', 100, true]]);
    if (!login) assert.equal(f.sdk.reads, 0);
    assert.equal(f.clouds.size, 0);
  }
});

test('cooperative training awards no team kills, mastery or XP', async () => {
  const f = await fixture({ cooperative: true });
  await f.join();
  f.kill(1);
  f.finish(1);
  await f.session.leave();
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.results, [undefined]);
  assert.equal(f.account.state.training, 0);
  assert.equal(getEventListeners(f.account, 'change').length, 0);
});
