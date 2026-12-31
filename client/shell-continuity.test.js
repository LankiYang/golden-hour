import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { hostedTrainingLoadout } from './hosted-training-loadout.js';
import { createHostedTrainingProgress } from './hosted-training-progress.js';
import { installNativeProgress } from './native-progress.js';
import { createOnlineKit } from './online-kit.js';
import { emptyProfile, loadout, profile, ProgressLedger } from './progress-ledger.js';
import { installWeaponChallenges } from './rpk-challenges.js';
import { createShellProgress } from './shell-progress.js';
import { createShellSettings, saveShellSettings } from './shell-settings.js';
import { ToyAccount } from './toy-account.js';
import { ToyWeaponAccess, WEAPON_CAMPAIGN } from './toy-weapons.js';

// These are the public v1 keys. Check the original storage format directly,
// so renaming both the new reader and its writer cannot make a test pass.
const SETTINGS = 'golden-hour-settings-v1';
const HUD = 'golden-hour-hud-v1';
const PROFILE = 'golden-hour-profile-v1';
const BUILDS = 'golden-hour-builds-v1';

function device(t, seed = {}) {
  const data = new Map(Object.entries(seed).map(([key, value]) => [key, JSON.stringify(value)]));
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    read: key => JSON.parse(storage.getItem(key)),
  };
  for (const key of ['GHWeaponChallenges', 'GHRPKChallenges']) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  }
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network call'));
  t.after(() => assert.equal(fetch.mock.callCount(), 0));
  return storage;
}

// Exercise real storage, ownership, unlock and match adapters. Only the menu
// button and the optional Toy host are simulated.
function open(storage, sdk = null) {
  const settings = createShellSettings({ storage, defaultRenderScale: .85 });
  const menus = { page: 'main', _refreshMain() {}, _gsEquip() { bridge.equip(this.gs.w); } };
  const runtime = { independent: true, game: { state: 'menu' }, menus, ctx: { settings, hud: { menus, toasts: [] } } };
  const bridge = runtime.progressBridge = createShellProgress(runtime, { storage });
  runtime.weaponBuild = bridge.weaponBuild;
  const account = new ToyAccount({ sdk, storage, locks: null, window: {}, document: {} });
  bridge.bindAccount(account);
  const progression = installNativeProgress({ runtime, account });
  const gate = installWeaponChallenges({ runtime, progression, account });
  const access = new ToyWeaponAccess(account);
  gate.setSocialGate({ isUnlocked: id => access.canUse(id) });
  const allowed = id => gate.canEquipWeapon(id);
  progression.setWeaponPolicy(allowed);
  bridge.setWeaponPolicy(allowed);
  access.addEventListener('change', () => progression.refresh());
  return {
    account, settings, bridge, progression, gate, access,
    equip(w) { menus.gs = { w }; menus._gsEquip(); },
    training: () => hostedTrainingLoadout(runtime, gate),
    online: () => createOnlineKit({ runtime, gate }).selection(),
  };
}

function victory({ account, progression }, weapon = 'ar') {
  const { onEvent, dispose } = createHostedTrainingProgress({ account, progression });
  const room = { type: 'room', room: 'solo', modeId: 'tdm', round: 1 };
  const player = { id: 1, team: 0 };
  try {
    onEvent({ ...room, type: 'welcome', id: 1 });
    onEvent({ ...room, phase: 'live', players: [{ ...player, kills: 0 }] });
    const kill = { type: 'kill', round: 1, killer: 1, victim: 2, weapon, ads: true, range: 20, kills: 1 };
    onEvent(kill);
    onEvent(kill);
    onEvent({ type: 'round-end', round: 1, winner: 0 });
    return onEvent({ ...room, phase: 'over', players: [{ ...player, kills: 1 }], winner: 0 });
  } finally { dispose(); }
}

const veteran = {
  [SETTINGS]: { primary: 'rpk', renderVersion: 4, quality: 'low', renderScale: .5, antialias: 'off',
    sens: 1.25, master: .8, custom: { legacy: true } },
  [PROFILE]: { xp: 3200, matches: 12, wins: 6, kills: 132, weapons: {
    rpk: { kills: 132, headshots: 26, adsKills: 60 },
  } },
  [BUILDS]: { rpk: { camo: 'gold', magazine: 'rpk75' }, pistol: { muzzle: 'suppressor' } },
};

test('v1 guest keeps veteran attachments and RPK gold through a new settings and gunsmith edit', t => {
  const storage = device(t, veteran);
  const s = open(storage);
  for (const { weapon, build, partner } of [s.online(), s.training()]) {
    assert.equal(weapon, 'rpk');
    assert.equal(build.camo, 'gold');
    assert.equal(build.magazine, 'rpk75');
    assert.equal(partner.build.muzzle, 'suppressor');
  }
  assert.equal(s.gate.canUseAttachment('m200', 'm200long'), true);
  assert.equal(s.gate.canUseAttachment('acr', 'acrreflex'), false);
  s.bridge.saveBuild('m200', { optic: 'm200long' });
  s.equip('m200');
  assert.equal(saveShellSettings(s.settings, { sens: 1.5, master: .75 }), true);
  const settings = storage.read(SETTINGS);
  for (const [key, value] of Object.entries({ ...veteran[SETTINGS], primary: 'm200', sens: 1.5, master: .75 }))
    assert.deepEqual(settings[key], value, key);
  const saved = profile(storage.read(PROFILE));
  assert.equal(saved.weapons.rpk.adsKills, 60);
  assert.equal(saved.allAttachmentsUnlocked, true);
  const { builds } = loadout({ primary: settings.primary, builds: storage.read(BUILDS) });
  assert.equal(builds.rpk.camo, 'gold');
  assert.equal(builds.m200.optic, 'm200long');
  assert.equal(builds.pistol.muzzle, 'suppressor');
  const resumed = open(storage);
  assert.equal(resumed.training().weapon, 'm200');
  assert.equal(resumed.training().build.optic, 'm200long');
  assert.deepEqual(resumed.bridge.readProfile(), saved);
});

test('only an actual pre-challenge blank save grants the original six weapons their veteran attachments', t => {
  const storage = device(t);
  const fresh = open(storage);
  assert.equal(fresh.progression.hasLegacy, false);
  assert.equal(storage.getItem(PROFILE), null);
  storage.setItem(PROFILE, JSON.stringify({ xp: 0, matches: 0, wins: 0, kills: 0, weapons: {} }));
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = open(storage);
    assert.equal(s.progression.hasLegacy, true);
    for (const [id, part] of Object.entries({
      ar: 'holo', smg: 'vgrip', shotgun: 'choke', pistol: 'suppressor', rpk: 'rpk75', m200: 'm200long',
    })) assert.equal(s.gate.canUseAttachment(id, part), true, id);
    assert.equal(s.gate.canUseAttachment('acr', 'acrreflex'), false);
    assert.equal(s.gate.canUseWeapon('acr'), false);
  }
  storage.setItem(PROFILE, JSON.stringify(emptyProfile()));
  assert.equal(open(storage).progression.hasLegacy, false);
});

test('a guest victory persists earned unlocks once without bypassing the separate social requirement', t => {
  const start = emptyProfile();
  Object.assign(start, { xp: 4400, matches: 4, wins: 2, kills: 49 });
  Object.assign(start.weapons.ar, { kills: 14, adsKills: 7 });
  const storage = device(t, { [PROFILE]: start });
  const s = open(storage);
  assert.equal(s.gate.canUseAttachment('ar', 'irons'), false);
  assert.equal(s.gate.canUseWeapon('acr'), false);
  assert.equal(victory(s).award.gained, 700);
  const expected = structuredClone(start);
  Object.assign(expected, { xp: 5100, matches: 5, wins: 3, kills: 50,
    unlockedWeapons: ['acr'], unlockedAttachments: { ar: ['irons'] } });
  Object.assign(expected.weapons.ar, { kills: 15, adsKills: 8 });
  assert.deepEqual(profile(storage.read(PROFILE)), expected);
  s.bridge.saveBuild('ar', { optic: 'irons' });
  const resumed = open(storage);
  assert.equal(resumed.online().build.optic, 'irons');
  assert.equal(resumed.gate.canUseWeapon('acr'), true);
  assert.equal(resumed.gate.weaponGate('acr').reason, 'social');
  resumed.equip('acr');
  assert.equal(resumed.training().weapon, 'ar');
  assert.equal(resumed.account.state.total, 0);
});

function host() {
  const clouds = { a: {}, b: {} };
  const scores = [];
  const sdk = {
    owner: 'a', offline: false,
    async isSupport(method) { return ['setCloudStorage', 'submitScore'].includes(method); },
    async getUserProfile() { return { toyOpenId: this.owner, nickname: '同名玩家' }; },
    async getCloudStorage() { return { ...clouds[this.owner] }; },
    async setCloudStorage(items) {
      if (this.offline) throw Error('offline');
      Object.assign(clouds[this.owner], items);
    },
    async getMyRank() { return { ranked: false }; },
    async submitScore({ score }) { scores.push([this.owner, score]); },
  };
  async function login(s, owner) {
    sdk.owner = owner;
    await s.account.authorize();
    await tick();
    assert.equal(s.account.state.status, owner ? 'ready' : 'error');
  }
  return { clouds, scores, sdk, login };
}

test('an unsynced Toy loadout and victory follow only their owner across a switch and reload', async t => {
  const storage = device(t, veteran);
  const { clouds, sdk, scores, login } = host();
  clouds.a = {
    gh_growth_v1_old: JSON.stringify({ v: 1, p: { xp: 900, matches: 3, wins: 1, kills: 6,
      allAttachmentsUnlocked: false, weapons: { ar: [6, 1, 2] } } }),
    gh_loadout_v1: JSON.stringify({ v: 1, at: 1, device: 'old', value: {
      primary: 'm200', builds: { ar: ['reflex', '', '', '', '', 'dune'] },
    } }),
    gh_unlocks_v1_old: '{"v":1}',
  };
  const s = open(storage, sdk);
  const guest = storage.getItem(PROFILE), builds = storage.getItem(BUILDS);
  await login(s, 'a');
  assert.equal(s.training().weapon, 'm200');
  assert.equal(s.bridge.readProfile().kills, 6);
  assert.equal(s.bridge.weaponBuild('rpk').camo, 'factory');
  assert.equal(saveShellSettings(s.settings, { master: .75 }), true);
  assert.equal(storage.read(SETTINGS).primary, 'rpk');
  sdk.offline = true;
  s.equip('ar');
  victory(s);
  await s.account.flush();
  assert.equal(s.account.state.sync, 'error');
  await login(s, 'b');
  assert.deepEqual(s.bridge.readProfile(), emptyProfile());
  assert.equal(s.training().weapon, 'ar');
  assert.equal(s.training().build.camo, 'factory');
  assert.equal(s.training().partner.build.muzzle, 'none');
  assert.equal(s.account.state.total, 0);
  assert.deepEqual(clouds.b, {});
  assert.deepEqual(scores, []);
  sdk.offline = false;
  const resumed = open(storage, sdk);
  assert.equal(resumed.training().build.camo, 'gold');
  await login(resumed, 'a');
  assert.equal(resumed.training().weapon, 'ar');
  assert.equal(resumed.training().build.camo, 'dune');
  await resumed.account.flush();
  assert.equal(resumed.account.state.sync, 'synced');
  assert.deepEqual(scores, [['a', 1]]);
  const reader = new ProgressLedger(null);
  reader.open({ identity: 'a', component: 'anotherDevice', data: clouds.a });
  const expected = emptyProfile();
  Object.assign(expected, { xp: 1600, matches: 4, wins: 2, kills: 7 });
  Object.assign(expected.weapons.ar, { kills: 7, headshots: 1, adsKills: 3 });
  assert.deepEqual(reader.snapshot(), expected);
  assert.equal(reader.preferences.value.primary, 'ar');
  assert.equal(reader.preferences.value.builds.ar.camo, 'dune');
  await login(resumed, null);
  assert.equal(resumed.training().weapon, 'rpk');
  assert.equal(resumed.training().build.camo, 'gold');
  assert.equal(storage.getItem(PROFILE), guest);
  assert.equal(storage.getItem(BUILDS), builds);
  assert.equal(storage.read(SETTINGS).master, .75);
  assert.deepEqual(clouds.b, {});
});

test('an empty cloud starts clean, explicit import recovers a guest primary hidden by old shared settings', async t => {
  const storage = device(t, { ...veteran, [SETTINGS]: { ...veteran[SETTINGS], primary: 'm200' } });
  storage.setItem('gh_guest_primary_v1_' + BUILDS, 'rpk');
  const { sdk, clouds, scores, login } = host();
  const s = open(storage, sdk);
  assert.equal(s.training().weapon, 'rpk');
  await login(s, 'b');
  assert.deepEqual(s.bridge.readProfile(), emptyProfile());
  assert.equal(s.training().weapon, 'ar');
  assert.equal(s.progression.hasLegacy, true);
  assert.deepEqual(clouds.b, {});
  await s.progression.importLegacy();
  await tick();
  assert.equal(s.progression.hasLegacy, false);
  const reader = new ProgressLedger(null);
  reader.open({ identity: 'b', component: 'anotherDevice', data: clouds.b });
  assert.equal(reader.snapshot().kills, 132);
  assert.equal(reader.snapshot().weapons.rpk.headshots, 26);
  assert.equal(reader.preferences.value.primary, 'rpk');
  assert.equal(reader.preferences.value.builds.rpk.camo, 'gold');
  assert.deepEqual(clouds.a, {});
  assert.deepEqual(scores, []);
});

test('without browser storage or a host, a fresh guest can finish a match and keep playing', t => {
  const storage = device(t);
  storage.getItem = storage.setItem = () => { throw Error('storage disabled'); };
  const s = open(storage);
  assert.equal(s.progression.hasLegacy, false);
  assert.equal(s.gate.canUseAttachment('ar', 'holo'), false);
  assert.equal(saveShellSettings(s.settings, { master: .75 }), false);
  assert.equal(s.settings.master, .75);
  s.equip('rpk');
  assert.equal(s.training().weapon, 'rpk');
  assert.equal(victory(s, 'rpk').award.gained, 700);
  assert.equal(s.progression.legacy.weapons.rpk.kills, 1);
  assert.equal(s.progression.legacy.matches, 1);
  assert.equal(s.bridge.readProfile().xp, 700);
  assert.equal(s.account.state.total, 0);
});

test('an audio edit and a guest weapon change cannot roll back a migrated auto render scale', t => {
  const hud = { minimap: 'fixed', xhair: 'lime', hudScale: .95, hints: false, seen: 7, k9seen: 3 };
  const storage = device(t, { [HUD]: hud, [SETTINGS]: {
    renderVersion: 1, quality: 'auto', renderScale: .5, primary: 'rpk', sens: 1.25,
  } });
  const s = open(storage);
  const migratedScale = s.settings.renderScale;
  assert.equal(migratedScale, .85);
  s.equip('m200');
  assert.equal(s.settings.xhair, 'lime');
  assert.equal(saveShellSettings(s.settings, { master: .6, xhair: 'amber' }), true);
  assert.deepEqual(storage.read(HUD), { ...hud, xhair: 'amber' });
  assert.equal(storage.read(SETTINGS).xhair, undefined);
  const next = open(storage);
  assert.equal(next.settings.renderScale, migratedScale);
  assert.equal(next.settings.sens, 1.25);
  assert.equal(next.settings.master, .6);
  assert.equal(next.settings.xhair, 'amber');
  assert.equal(next.training().weapon, 'm200');
});

test('the same saved ACR requires a fresh social grant before either renderer can use it', async t => {
  const storage = device(t);
  const { clouds, sdk, login } = host();
  const cloud = {
    gh_growth_v1_pc: JSON.stringify({ v: 1, p: { xp: 5100, kills: 50, matches: 5, wins: 3,
      allAttachmentsUnlocked: false, weapons: { acr: [15, 3, 8] } } }),
    gh_loadout_v1: JSON.stringify({ v: 1, at: 1, device: 'pc', value: {
      primary: 'acr', builds: { acr: ['acrreflex'] },
    } }),
    gh_unlocks_v1_pc: '{"v":1}',
  };
  clouds.a = { ...cloud };
  clouds.b = { ...cloud };
  sdk.isSupport = async () => true;
  sdk.getVideoUserActions = async () => ({ status: 'ok', items: [
    { ...WEAPON_CAMPAIGN.videos[0], status: 'ok', liked: true, coinCount: 1, favorited: true },
  ] });
  const check = Promise.withResolvers();
  sdk.getAuthorRelation = async () => sdk.owner === 'a' ? check.promise :
    { status: 'ok', data: { isFollowing: false } };
  const s = open(storage, sdk);
  await login(s, 'a');
  assert.equal(s.gate.canUseWeapon('acr'), true);
  assert.equal(s.training().weapon, 'ar');
  assert.equal(s.online().weapon, 'ar');
  check.resolve({ status: 'ok', data: { isFollowing: true } });
  await s.access.check();
  for (const { weapon, build } of [s.online(), s.training()]) {
    assert.equal(weapon, 'acr');
    assert.equal(build.optic, 'acrreflex');
  }
  await login(s, 'b');
  s.equip('acr');
  assert.equal(s.training().weapon, 'ar');
  assert.equal(s.online().weapon, 'ar');
  await s.account.flush();
  assert.deepEqual(clouds, { a: cloud, b: cloud });
  assert.equal(storage.read(PROFILE), null);
  assert.equal(storage.read(BUILDS), null);
  assert.equal(storage.read(SETTINGS), null);
});
