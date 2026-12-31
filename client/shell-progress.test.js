import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installNativeProgress } from './native-progress.js';
import { joinBuildFields } from './online-builds.js';
import { emptyProfile, loadout } from './progress-ledger.js';
import { createShellProgress } from './shell-progress.js';
import { ToyAccount } from './toy-account.js';
import { WEAPON_IDS } from './weapon-catalog.js';
import { standalonePreset } from './weapon-presets.js';

const PROFILE = 'golden-hour-profile-v1', BUILDS = 'golden-hour-builds-v1', SETTINGS = 'golden-hour-settings-v1';

function open(seed = {}, sdk = null) {
  const data = new Map(Object.entries(seed)), writes = [], edits = [];
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem(key, value) { data.set(key, value); writes.push(key); },
  };
  const menus = { _gsEquip: id => bridge.equip(id) };
  const runtime = { ctx: { settings: { primary: 'ar' }, hud: { menus } } };
  const bridge = runtime.progressBridge = createShellProgress(runtime, { storage });
  runtime.weaponBuild = bridge.weaponBuild;
  const account = new ToyAccount({ sdk, storage, locks: null, window: {}, document: {} });
  bridge.bindAccount(account);
  const progression = installNativeProgress({ runtime, account, onLoadoutChange: () => edits.push(bridge.readLoadout()) });
  progression.captureGuestLoadout();
  return { runtime, bridge, data, edits, writes, account, progression, equip: menus._gsEquip };
}

test('factory builds fit every preset, save and network slot without creating a guest save', () => {
  const { bridge, runtime, writes } = open();
  assert.deepEqual(bridge.readProfile(), emptyProfile());
  assert.equal(bridge.savedProfileAtStartup, false);
  assert.equal(bridge.rank().rank, 1);
  const active = bridge.readLoadout();
  assert.deepEqual(loadout(active), active);
  for (const id of WEAPON_IDS) {
    assert.equal(standalonePreset(id, active.builds[id]), standalonePreset(id));
    assert.deepEqual(runtime.weaponBuild(id), active.builds[id]);
  }
  assert.equal(runtime.weaponBuild('constructor'), undefined);
  active.builds.ar.magazine = 'ext';
  const profile = bridge.readProfile();
  profile.weapons.ar.kills = 99;
  assert.equal(bridge.readProfile().weapons.ar.kills, 0);
  const wire = joinBuildFields(runtime, 'ar');
  assert.equal(wire.weaponBuilds.ar.magazine, 'std');
  assert.equal('camo' in wire.weaponBuilds.ar, false);
  assert.equal('stock' in wire.weaponBuilds.pistol, false);
  assert.deepEqual(writes, []);
});

test('bad saved counters or broken JSON grant no rights and never erase the original', () => {
  for (const raw of ['{', '[]', 'null', '{"weapons":{}}', JSON.stringify({ ...emptyProfile(), wins: 2 })]) {
    const { bridge, progression, data, writes, equip } = open({ [PROFILE]: raw, [BUILDS]: '{', [SETTINGS]: '[]' });
    assert.equal(progression.hasLegacy, false);
    assert.equal(bridge.savedProfileAtStartup, false);
    assert.equal(bridge.saveBuild('ar', { optic: 'irons' }), false);
    progression.kill('ar', false, 1);
    progression.finish(400, true);
    assert.equal(bridge.rank().rank, 2);
    assert.equal(equip('rpk'), true);
    assert.equal(data.get(PROFILE), raw);
    assert.equal(data.get(SETTINGS), '[]');
    assert.equal(data.get(BUILDS), '{');
    assert.deepEqual(writes, ['gh_guest_primary_v1_' + BUILDS]);
  }
});

test('a missing storage permission during startup cannot replace an unread profile or its equipment', () => {
  const storage = {
    getItem(key) { if (key === PROFILE) throw Error('blocked'); return null; },
    setItem() { this.written = true; },
  };
  const runtime = { ctx: { settings: {}, hud: { menus: {} } } };
  const bridge = runtime.progressBridge = createShellProgress(runtime, { storage });
  const account = new ToyAccount({ storage, locks: null, window: {}, document: {} });
  bridge.bindAccount(account);
  const progression = installNativeProgress({ runtime, account });
  storage.getItem = () => null;
  for (let i = 0; i < 5; i++) progression.kill('ar', false);
  assert.equal(bridge.saveBuild('ar', { camo: 'dune' }), true);
  assert.equal(bridge.weaponBuild('ar').camo, 'dune');
  assert.equal(storage.written, undefined);
});

test('the legacy migration accepts valid saved slots only and never repeats on a marked save', () => {
  const old = { xp: 100, matches: 1, wins: 0, kills: 0, weapons: {}, allAttachmentsUnlocked: false };
  const builds = { ar: { magazine: 'holo', optic: 'irons', camo: 'gold' } };
  const { bridge, data, writes } = open({ [PROFILE]: JSON.stringify(old), [BUILDS]: JSON.stringify(builds) });
  assert.deepEqual(bridge.readProfile().unlockedAttachments, { ar: ['irons'] });
  assert.equal(bridge.weaponBuild('ar').optic, 'irons');
  assert.equal(bridge.weaponBuild('ar').magazine, 'std');
  assert.equal(bridge.weaponBuild('ar').camo, 'factory');
  assert.deepEqual(writes, [PROFILE]);
  const next = open({ [PROFILE]: data.get(PROFILE), [BUILDS]: JSON.stringify({ ar: { optic: 'holo' } }) });
  assert.equal(next.bridge.weaponBuild('ar').optic, 'reflex');
  assert.deepEqual(next.writes, []);
});

test('restore is memory only, rejected edits are atomic, and a complete edit queues one notification', async () => {
  const { bridge, data, edits, writes } = open({ [BUILDS]: '{"pistol":{"muzzle":"suppressor"}}' });
  const player = emptyProfile();
  player.unlockedAttachments = { ar: ['irons', 'ext'] };
  player.kills = player.weapons.ar.kills = 5;
  bridge.writeProfile(player);
  player.weapons.ar.kills = 0;
  bridge.writeLoadout({ primary: 'ar', builds: { ar: { optic: 'holo' } } });
  assert.equal(bridge.weaponBuild('ar').optic, 'reflex');
  for (const patch of [{ optic: 'irons', camo: 'gold' }, { magazine: 'irons' }, { extra: 1 }, { camo: 'unknown' }])
    assert.equal(bridge.saveBuild('ar', patch), false);
  assert.equal(bridge.saveBuild('pistol', { stock: 'heavy' }), false);
  assert.equal(bridge.saveBuild('constructor', { camo: 'factory' }), false);
  assert.equal(bridge.equip('pistol'), false);
  assert.equal(bridge.equip('smg'), false);
  bridge.writeLoadout({ primary: 'smg', builds: {} });
  assert.equal(bridge.readLoadout().primary, 'ar');
  bridge.setWeaponPolicy(() => true);
  assert.equal(bridge.equip('acr'), false, 'a policy cannot grant missing growth');
  assert.equal(bridge.weaponBuild('ar').optic, 'reflex');
  await Promise.resolve();
  assert.deepEqual(edits, []);
  assert.deepEqual(writes, []);
  const otherTab = JSON.parse(data.get(BUILDS));
  otherTab.ar = { stock: 'light' };
  data.set(BUILDS, JSON.stringify(otherTab));
  const patch = { optic: 'irons', magazine: 'ext', camo: 'dune' };
  assert.equal(bridge.saveBuild('ar', patch), true);
  assert.equal(bridge.saveBuild('ar', patch), true);
  await Promise.resolve();
  assert.deepEqual(writes, [BUILDS]);
  assert.deepEqual(edits, [bridge.readLoadout()]);
  assert.deepEqual(JSON.parse(data.get(BUILDS)).pistol, { muzzle: 'suppressor' });
  assert.deepEqual(JSON.parse(data.get(BUILDS)).ar, { ...patch, stock: 'light' });
});

test('pending authentication freezes equipment, a failed cloud read preserves the guest, and retry starts clean', async () => {
  const guest = emptyProfile();
  guest.unlockedAttachments = { ar: ['irons'] };
  let offline = true;
  const cloud = {};
  const sdk = {
    async isSupport(name) { return name === 'setCloudStorage'; },
    async getUserProfile() { return { toyOpenId: 'test-player', nickname: '玩家' }; },
    async getCloudStorage() { if (offline) throw Error('offline'); return { ...cloud }; },
    async setCloudStorage(patch) { Object.assign(cloud, patch); },
  };
  const { account, bridge, progression, equip, data } = open({ [PROFILE]: JSON.stringify(guest) }, sdk);
  const login = account.authorize();
  assert.equal(bridge.saveBuild('ar', { optic: 'irons' }), false);
  assert.equal(equip('rpk'), false);
  await login;
  assert.equal(account.state.status, 'error');
  assert.equal(bridge.saveBuild('ar', { optic: 'irons' }), true);
  assert.equal(equip('m200'), true);
  progression.kill('ar', false);
  await account.flush();
  assert.deepEqual(cloud, {});
  assert.equal(JSON.parse(data.get(PROFILE)).kills, 1);
  offline = false;
  await account.retrySync();
  assert.equal(account.state.status, 'ready');
  assert.deepEqual(bridge.readProfile(), emptyProfile());
  assert.equal(bridge.readLoadout().primary, 'ar');
  assert.equal(bridge.weaponBuild('ar').optic, 'reflex');
  assert.equal(equip('rpk'), true);
  await account.flush();
  assert.equal(account.state.loadout.primary, 'rpk');
  assert.equal(account.state.loadout.builds.ar.optic, 'reflex');
  assert.equal(JSON.parse(data.get(BUILDS)).ar.optic, 'irons');
  assert.equal(JSON.parse(data.get(SETTINGS)).primary, 'm200');
  assert.equal(JSON.parse(data.get(PROFILE)).kills, 1);
});
