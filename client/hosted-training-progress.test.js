import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createHostedTrainingProgress } from './hosted-training-progress.js';
import { ToyAccount } from './toy-account.js';
import { teamTraining, trainingByMap } from './training-modes.js';
import { installNativeProgress } from './native-progress.js';
import { emptyProfile, GROWTH_PREFIX, UNLOCKS_PREFIX } from './progress-ledger.js';
import { installWeaponChallenges, rankForXP } from './rpk-challenges.js';

const welcome = { type: 'welcome', id: 7, room: 'SOLO', modeId: 'tdm' };
const room = (phase, kills = 0, winner = -1) => ({
  type: 'room', room: 'SOLO', modeId: 'tdm', round: 1, progressRound: 1, phase, winner,
  players: [{ id: 1, bot: true, team: 0, kills: 12 }, { id: 7, team: 1, kills, score: 100 * kills }],
});
const kill = (kills, props) => ({
  type: 'kill', round: 1, progressRound: 1, killer: 7, victim: 1, weapon: 'ar', kills,
  head: false, ads: true, range: 35, multikill: false, ...props,
});
const end = { type: 'round-end', round: 1, progressRound: 1, winner: 1 };

function fixture(modeId, target = {}, training) {
  const calls = [];
  const account = Object.assign(target, {
    record(...args) { calls.push(['record', ...args]); },
    flush() { calls.push(['flush']); },
  });
  const progression = {
    kill(...args) { calls.push(['kill', ...args]); },
    finish(...args) { calls.push(['finish', ...args]); return { gained: 800 }; },
  };
  const open = () => createHostedTrainingProgress({ account, progression, modeId, training });
  return Object.assign(open(), { calls, account, open });
}

test('only the assigned human seat in hosted TDM earns ordered kills, never predictions or snapshots', () => {
  const { onEvent, calls } = fixture();
  onEvent(kill(1));
  onEvent({ ...welcome, modeId: 'coop' });
  onEvent(room('live'));
  onEvent(kill(1));
  onEvent(welcome);
  onEvent({ ...room('lobby'), round: 0, progressRound: 0 });
  onEvent({ type: 'round-start', round: 1 });
  onEvent({ ...room('live'), players: [{ id: 7, bot: true, team: 1, kills: 0 }] });
  onEvent(kill(1));
  onEvent(room('countdown'));
  onEvent(room('live'));
  onEvent({ ...room('live', 14), type: 'snapshot' });
  onEvent({ type: 'shot', local: true, id: 7 });
  for (const bad of [{ local: true }, { killer: 1 }, { victim: 7 }, { kills: 1.2 },
    { room: 'other' }, { round: 2, progressRound: 2 }, { progressRound: 0 }]) onEvent(kill(1, bad));
  assert.deepEqual(calls, []);

  const first = kill(1, { head: true });
  onEvent(first);
  onEvent(welcome);
  onEvent(room('live', 0));
  onEvent(first);
  onEvent(kill(2, { weapon: 'rpk', ads: false, range: 34.9, multikill: true }));
  onEvent(first);
  assert.deepEqual(calls, [
    ['record', 'training', 1],
    ['kill', 'ar', true, 1, { ads: true, hipfire: false, longshot: true, multikill: false }],
    ['record', 'training', 1],
    ['kill', 'rpk', false, 1, { ads: false, hipfire: true, longshot: false, multikill: true }],
  ]);
});

test('end and matching final roster settle once from confirmed deltas, excluding baseline and late events', () => {
  const { onEvent, calls, dispose } = fixture();
  onEvent(welcome);
  onEvent(room('live', 5));
  onEvent(kill(5));
  onEvent(kill(7, { weapon: 'frag' }));
  const over = room('over', 7, 1);
  assert.equal(onEvent(over), undefined);
  onEvent(end);
  onEvent({ ...end, winner: 0 });
  onEvent(kill(8));
  onEvent({ ...over, room: 'other' });
  onEvent({ ...over, winner: 0 });
  onEvent({ ...over, players: [] });
  assert.deepEqual(calls, [['record', 'training', 2], ['kill', 'frag', false, 2, null]]);
  assert.deepEqual(onEvent(over), { room: 'SOLO', round: 1, score: 200, won: true, award: { gained: 800 } });
  onEvent(end);
  assert.equal(onEvent(over), undefined);
  onEvent(kill(9));
  dispose();
  assert.deepEqual(calls.slice(2), [['finish', 200, true], ['flush']]);
});

test('stopping events flushes once without losing the account guard or accepting a late kill', () => {
  const account = Object.assign(new EventTarget(), { state: { status: 'ready' }, identityKey: 'A' });
  const progress = fixture('tdm', account);
  for (const event of [welcome, room('live'), kill(1)]) progress.onEvent(event);
  progress.stopEvents();
  progress.stopEvents();
  for (const event of [kill(2), end, room('over', 2, 1)]) progress.onEvent(event);
  assert.deepEqual(progress.calls.map(([action]) => action), ['record', 'kill', 'flush']);
  assert.equal(getEventListeners(account, 'change').length, 1);
  account.identityKey = 'B';
  account.dispatchEvent(new Event('change'));
  assert.equal(progress.changedAccount, true);
  progress.dispose();
  assert.equal(getEventListeners(account, 'change').length, 0);
  assert.equal(progress.calls.length, 3);
});

test('a paused quit keeps the kill without match XP and a fresh worker can reuse every ID', () => {
  const { onEvent, calls, dispose, open } = fixture();
  open().dispose(); // Preload cancelled before joining.
  onEvent(welcome);
  onEvent(room('live'));
  onEvent(kill(1));
  dispose();
  dispose();
  const next = open();
  next.onEvent(welcome);
  next.onEvent(room('live'));
  onEvent(kill(2));
  onEvent(end);
  onEvent(room('over', 2, 1));
  next.onEvent(kill(1));
  next.onEvent({ ...end, winner: -1 });
  next.onEvent(room('over', 1));
  next.dispose();
  assert.deepEqual(calls.filter(([action]) => action !== 'kill'), [
    ['record', 'training', 1], ['flush'],
    ['record', 'training', 1], ['finish', 100, false], ['flush'],
  ]);
});

test('account changes invalidate in-flight credit and sync failures cannot abort a match', async () => {
  const { onEvent, calls, account } = fixture();
  onEvent(welcome);
  onEvent(room('live'));
  onEvent(kill(1));
  account.state = { status: 'ready' };
  account.identityKey = 'new';
  onEvent(kill(2));
  onEvent(end);
  onEvent(room('over', 2, 1));
  assert.deepEqual(calls.map(([action]) => action), ['record', 'kill']);

  for (const fail of [() => { throw Error('offline'); }, () => Promise.reject(Error('offline'))]) {
    const session = fixture();
    session.account.record = session.account.flush = fail;
    session.onEvent(welcome);
    session.onEvent(room('live'));
    session.onEvent(kill(1));
    session.onEvent({ ...end, winner: 0 });
    assert.equal(session.onEvent(room('over', 1, 0)).won, false);
    assert.deepEqual(session.calls.map(([action]) => action), ['kill', 'finish']);
  }
  await Promise.resolve();
});

test('a switch first discovered by the settlement upload invalidates the original result once', async t => {
  let uid = 'A';
  const sdk = {
    async isSupport(feature) { return feature === 'setCloudStorage'; },
    async getUserProfile() { return { nickname: 'fixture', toyOpenId: uid }; },
    async getCloudStorage() { return {}; },
    setCloudStorage: t.mock.fn(),
  };
  const account = new ToyAccount({ sdk, storage: null, locks: null });
  await account.authorize();
  const flush = t.mock.method(account, 'flush');
  const onOwnerChange = t.mock.fn();
  const progression = { kill() {}, finish: t.mock.fn(() => ({ gained: 700 })) };
  const progress = createHostedTrainingProgress({ account, progression, onOwnerChange });
  for (const event of [welcome, room('live'), kill(1), end]) progress.onEvent(event);
  uid = 'B';
  const final = room('over', 1, 1);
  assert.equal(progress.onEvent(final).award.gained, 700);
  assert.equal(progress.onEvent(final), undefined);
  assert.equal(getEventListeners(account, 'change').length, 1);
  await flush.mock.calls[0].result;
  assert.equal(account.state.authenticated, false);
  assert.equal(sdk.setCloudStorage.mock.callCount(), 0);
  assert.equal(progress.changedAccount, true);
  account.dispatchEvent(new Event('change'));
  progress.dispose();
  progress.dispose();
  assert.equal(onOwnerChange.mock.callCount(), 1);
  assert.equal(getEventListeners(account, 'change').length, 0);
  assert.equal(progression.finish.mock.callCount(), 1);
  assert.equal(flush.mock.callCount(), 1);
});

test('reentrant account changes cannot send mastery, a flush or the result to a replacement', () => {
  for (const step of ['record', 'finish', 'flush']) {
    const calls = [];
    const account = Object.assign(new EventTarget(), { state: { status: 'ready' }, identityKey: 'A' });
    function save(action) {
      calls.push([account.identityKey, action]);
      if (step === action) {
        account.identityKey = 'B';
        account.dispatchEvent(new Event('change'));
      }
    }
    account.record = () => save('record');
    account.flush = () => save('flush');
    const progression = { kill() { save('kill'); }, finish() { save('finish'); return { gained: 700 }; } };
    const progress = createHostedTrainingProgress({ account, progression });
    for (const event of [welcome, room('live'), kill(1), end, room('over', 1, 1)])
      assert.equal(progress.onEvent(event), undefined);
    progress.dispose();
    assert.equal(progress.changedAccount, true);
    const steps = ['record', 'kill', 'finish', 'flush'];
    assert.deepEqual(calls, steps.slice(0, steps.indexOf(step) + 1).map(action => ['A', action]));
  }
});

test('hosted mastery, attachments, rank and growth unlocks survive one Toy save without renderer calculations', async t => {
  for (const key of ['GHProgress', 'GHWeaponChallenges', 'GHRPKChallenges']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else delete globalThis[key]; });
  }
  const legacy = t.mock.fn(() => assert.fail('renderer progression cannot be used'));
  Object.defineProperty(globalThis, 'GHProgress', { configurable: true, get: legacy });

  // An explicit unlock manifest distinguishes this modern save from an
  // Era 1 profile that would already own the optic at 8 kills / 4 ADS.
  const saved = emptyProfile();
  saved.xp = 4400;
  saved.kills = 49;
  Object.assign(saved.weapons.ar, { kills: 14, adsKills: 7 });
  const cloud = {
    [GROWTH_PREFIX + 'other']: JSON.stringify({ v: 1, p: saved }),
    [UNLOCKS_PREFIX + 'other']: JSON.stringify({ v: 1 }),
  };
  let best = 0;
  const sdk = {
    async isSupport() { return true; },
    async getUserProfile() { return { nickname: 'fixture', toyOpenId: 'A' }; },
    async getCloudStorage() { return { ...cloud }; },
    setCloudStorage: t.mock.fn(async items => { Object.assign(cloud, items); }),
    async getMyRank() { return { ranked: best > 0, score: best }; },
    submitScore: t.mock.fn(async ({ score }) => { best = score; }),
  };
  const account = new ToyAccount({ sdk, storage: null, locks: null });
  let profile = emptyProfile();
  let loadout = { primary: 'ar', builds: {} };
  const bridge = {
    profileKey: 'test', buildKey: 'builds',
    readLoadout: () => structuredClone(loadout), writeLoadout: value => { loadout = structuredClone(value); },
    readProfile: () => structuredClone(profile), writeProfile: value => { profile = structuredClone(value); },
    recordKill: legacy, awardMatch: legacy, rank: legacy,
  };
  const menus = { gs: { w: 'acr' }, _gsEquip() { loadout.primary = this.gs.w; } };
  const hud = { menus, toasts: [], unlock: t.mock.fn() };
  const runtime = { ctx: { hud }, game: { state: 'playing' } };
  const progression = installNativeProgress({ runtime, account, bridge });
  const challenges = installWeaponChallenges({ runtime, account, progression, bridge });
  const onOpen = t.mock.fn();
  challenges.setSocialGate({ isUnlocked: () => false, onOpen });
  await account.authorize();
  assert.deepEqual(profile, saved);
  assert.equal(challenges.canUseAttachment('ar', 'irons'), false);
  assert.equal(challenges.canUseWeapon('acr'), false);
  const flush = t.mock.method(account, 'flush');
  const persist = t.mock.method(bridge, 'persist');
  const { onEvent, dispose } = createHostedTrainingProgress({ account, progression });
  onEvent(welcome);
  onEvent(room('live'));
  onEvent(kill(1, { head: true }));
  onEvent(kill(1, { head: true }));
  assert.deepEqual(profile.weapons.ar, {
    kills: 15, headshots: 1, adsKills: 8, hipfireKills: 0, longshots: 1, multikills: 0,
  });
  assert.deepEqual(profile.unlockedAttachments.ar, ['irons']);
  assert.deepEqual(profile.unlockedWeapons, []);
  assert.equal(profile.kills, 50);
  assert.equal(challenges.canUseAttachment('ar', 'irons'), true);
  assert.equal(hud.unlock.mock.callCount(), 1);
  const [weapon, camo] = hud.unlock.mock.calls[0].arguments;
  assert.deepEqual([weapon, camo.id], ['ar', 'timberline']);
  assert.equal(hud.toasts.length, 1);
  assert.equal(hud.toasts[0].attachment.id, 'irons');
  runtime.game.state = 'over';
  onEvent(end);
  const settlement = onEvent(room('over', 1, 1));
  assert.deepEqual(settlement.award, {
    gained: 700,
    before: { rank: 3, into: 1700, span: 2400, t: 1700 / 2400, title: 'RECRUIT' },
    after: { rank: 4, into: 0, span: 3100, t: 0, title: 'RECRUIT' },
  });
  assert.equal(rankForXP(profile.xp), 4);
  assert.equal(profile.xp, 5100);
  assert.equal(profile.matches, 1);
  assert.equal(profile.wins, 1);
  assert.deepEqual(profile.unlockedWeapons, ['acr']);
  assert.deepEqual(hud.toasts.slice(1), [{ w: 'acr', weaponUnlock: true }]);
  const expected = structuredClone(profile);
  assert.equal(onEvent(room('over', 1, 1)), undefined);
  dispose();
  assert.equal(persist.mock.callCount(), 2, 'one kill and one award');
  assert.equal(flush.mock.callCount(), 1);
  await flush.mock.calls[0].result;
  assert.equal(account.state.progressSync, 'synced');
  assert.deepEqual(account.state.progress, expected);
  assert.deepEqual(profile, expected);

  // Read back on a fresh device with neither pending writes nor renderer state.
  const reopened = new ToyAccount({ sdk, storage: null, locks: null });
  await reopened.authorize();
  await reopened.flush();
  assert.equal(reopened.state.training, 1);
  assert.equal(reopened.state.online, 0);
  assert.deepEqual(reopened.state.progress, expected);
  assert.equal(sdk.setCloudStorage.mock.callCount(), 1);
  assert.equal(sdk.submitScore.mock.callCount(), 1);
  assert.deepEqual(sdk.submitScore.mock.calls[0].arguments, [{ board: 1, score: 1 }]);

  const saveLoadout = t.mock.method(account, 'saveLoadout');
  assert.equal(challenges.canUseWeapon('acr'), true);
  assert.equal(challenges.weaponGate('acr').reason, 'social');
  menus._gsEquip();
  assert.equal(onOpen.mock.callCount(), 1);
  assert.equal(loadout.primary, 'ar');
  assert.equal(saveLoadout.mock.callCount(), 0);
  challenges.setSocialGate({ isUnlocked: () => true });
  assert.equal(challenges.canEquipWeapon('acr'), true);
  menus._gsEquip();
  assert.equal(saveLoadout.mock.callCount(), 1);
  await saveLoadout.mock.calls[0].result;
  assert.equal(account.state.loadout.primary, 'acr');
  assert.deepEqual(account.state.progress, expected);
  assert.equal(legacy.mock.callCount(), 0);
});

test('hardpoint keeps the established kill-based XP separate from personal objective score', () => {
  const modeId = 'hardpoint';
  const { onEvent, calls } = fixture(modeId);
  onEvent(welcome);
  onEvent(room('live'));
  onEvent(kill(1));
  assert.deepEqual(calls, []);
  onEvent({ ...welcome, modeId });
  onEvent({ ...room('live'), modeId });
  onEvent(kill(1));
  onEvent(end);
  const final = { ...room('over', 1, 1), modeId };
  final.players[1].score = 400; // 1 kill and 20 uncontested seconds on the objective
  onEvent(final);
  onEvent(final);
  assert.deepEqual(calls.filter(([name]) => name !== 'kill'), [
    ['record', 'training', 1], ['finish', 100, true], ['flush'],
  ]);
});

test('only a registered team variant with a matching worker roster earns credit', () => {
  const modeId = 'blitz', mode = { id: modeId, name: '速战' };
  const raw = { ...teamTraining, modes: [mode], maps: ['arena'] };
  const approved = trainingByMap({ short: raw }, new Map([['arena', { modes: [modeId] }]]),
    [{ ...mode, timeLimit: 120, scoreLimit: 12 }]).get('arena');
  function play(training, modeAdapter) {
    const { onEvent, calls } = fixture(modeId, {}, training);
    for (const event of [welcome, room('live'), kill(1), end, room('over', 1, 1)])
      onEvent({ ...event, modeId, modeAdapter });
    return calls.map(([action]) => action);
  }
  assert.deepEqual(play(approved, 'teams'), ['record', 'kill', 'finish', 'flush']);
  assert.deepEqual(play(approved, 'zombies'), []);
  assert.deepEqual(play(approved, undefined), []);
  assert.deepEqual(play(raw, 'teams'), []);
  assert.deepEqual(play(undefined, 'teams'), []);
});

test('changing account even briefly during pause permanently invalidates this worker’s pending awards', () => {
  const account = Object.assign(new EventTarget(), { state: { status: 'ready' }, identityKey: 'A' });
  const progress = fixture('tdm', account);
  progress.onEvent(welcome);
  progress.onEvent(room('live'));
  for (const key of ['B', 'A']) {
    account.identityKey = key;
    account.dispatchEvent(new Event('change'));
  }
  progress.onEvent(kill(1));
  progress.onEvent(end);
  progress.onEvent(room('over', 1, 1));
  assert.equal(progress.changedAccount, true);
  assert.deepEqual(progress.calls, []);
});

test('cooperative simulation cannot award team kills, mastery, XP or a completion bonus', () => {
  for (const modeId of ['cordon', 'cordon-relay']) {
    const session = fixture(modeId);
    for (const event of [welcome, room('live'), { type: 'zombie-hit', kill: true, head: true, attacker: 7 },
      kill(1), end, room('over', 1, 1)]) session.onEvent({ ...event, modeId });
    session.dispose();
    assert.deepEqual(session.calls, []);
  }
});

test('an account switch while loading never credits the owner at welcome, including A to B to A', () => {
  for (const changes of [['B'], ['B', 'A'], ['silent']]) {
    const target = Object.assign(new EventTarget(), { state: { status: 'ready' }, identityKey: 'A' });
    const progress = fixture('tdm', target);
    for (const key of changes) {
      target.identityKey = key;
      if (key !== 'silent') target.dispatchEvent(new Event('change'));
    }
    for (const event of [welcome, room('live'), kill(1), end, room('over', 1, 1)]) progress.onEvent(event);
    assert.equal(progress.changedAccount, true);
    assert.deepEqual(progress.calls, []);
    const next = progress.open();
    for (const event of [welcome, room('live'), kill(1), end, room('over', 1, 1)]) next.onEvent(event);
    assert.deepEqual(progress.calls.map(([name]) => name), ['record', 'kill', 'finish', 'flush']);
  }
});

test('preload cancellation detaches the account listener and guest login cannot inherit a round', () => {
  const account = Object.assign(new EventTarget(), { state: { status: 'anonymous' }, identityKey: null });
  let cancelled = 0;
  const watch = () => createHostedTrainingProgress({ account, onOwnerChange() { cancelled++; } });
  const guest = watch();
  account.state.status = 'ready';
  account.identityKey = 'A';
  account.dispatchEvent(new Event('change'));
  assert.equal(guest.changedAccount, true);
  assert.equal(cancelled, 0);
  const discarded = watch();
  discarded.dispose();
  const signed = watch();
  account.dispatchEvent(new Event('change'));
  assert.equal(cancelled, 0);
  account.identityKey = 'B';
  account.dispatchEvent(new Event('change'));
  assert.equal(discarded.changedAccount, false);
  assert.equal(signed.changedAccount, true);
  assert.equal(cancelled, 1);
});

test('logging in after a guest entered co-op revokes the report without enabling a progress ledger', t => {
  for (const modeId of ['cordon', 'cordon-relay']) {
    const changed = t.mock.fn();
    const account = Object.assign(new EventTarget(), { state: { status: 'anonymous' }, flush: t.mock.fn() });
    const progress = createHostedTrainingProgress({ account, modeId, onOwnerChange: changed });
    progress.onEvent({ ...welcome, modeId });
    account.state = { status: 'ready', uid: 'other' };
    account.dispatchEvent(new Event('change'));
    assert.deepEqual(changed.mock.calls.map(call => call.arguments), [[false]]);
    progress.dispose();
    assert.equal(account.flush.mock.callCount(), 0);
  }
});
