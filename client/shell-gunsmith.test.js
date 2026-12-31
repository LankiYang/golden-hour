import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { hostedTrainingLoadout } from './hosted-training-loadout.js';
import { installNativeProgress } from './native-progress.js';
import { createOnlineKit } from './online-kit.js';
import { installWeaponChallenges } from './rpk-challenges.js';
import { installShellGunsmith } from './shell-gunsmith.js';
import { createShellProgress } from './shell-progress.js';
import { ToyAccount } from './toy-account.js';
import { createMenuNavigation } from './ui/menu-router.js';
import { WEAPON_ATTACHMENT_CHOICES, WEAPON_IDS } from './weapon-catalog.js';

// Only the display surface and the Toy relation are simulated. The actual
// router dispatches the rendered buttons through the storage and unlock hooks.
function fixture(signedIn = false) {
  class Node extends EventTarget {
    children = [];
    dataset = {};
    style = { setProperty(key, value) { this[key] = value; } };
    className = '';
    classList = {
      contains: key => this.className.split(' ').includes(key),
      add: key => { this.className += ' ' + key; },
      remove: key => { this.className = this.className.split(' ').filter(k => k !== key).join(' '); },
      toggle: (key, on) => { this.classList.remove(key); if (on) this.classList.add(key); },
    };
    setAttribute(name, value) { this[name] = value; }
    get firstElementChild() { return this.children[0]; }
    append(...items) {
      for (const item of items) if (typeof item === 'object') {
        item.parentElement = this;
        this.children.push(item);
      }
    }
    replaceChildren(...items) { this.children = []; this.append(...items); }
    focus() { doc.activeElement = this; this.dispatchEvent(new Event('focus')); }
    scrollIntoView() {}
    querySelectorAll(selector) {
      const name = selector.split(' ').at(-1).split('[')[0];
      const matches = n => name.startsWith('#') ? n.id === name.slice(1) : n.classList.contains(name.slice(1));
      return this.children.flatMap(n => [...(matches(n) ? [n] : []), ...n.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  }
  const doc = { createElement: () => new Node(), createElementNS: () => new Node() };
  const page = new Node(), settings = { primary: 'ar' }, previews = [], writes = new Map();
  page.ownerDocument = doc;
  const menus = { pages: { gunsmith: page, main: new Node(), 'toy-unlock': new Node() },
    root: new Node(), page: 'main', cb: { sound() {} }, _refreshMain() {} };
  const router = menus._router = createMenuNavigation(menus, {
    inSubpage: id => id === 'gunsmith' && menus.gs.mode === 'camo', back: () => menus._gsBack(),
  });
  const runtime = { independent: true, menus, ctx: { settings, hud: { menus } },
    gunsmithPreview: { render: (id, build) => previews.push({ id, build }), clear: () => previews.push(null) } };
  const storage = { getItem: key => writes.get(key), setItem: (key, value) => writes.set(key, value) };
  const bridge = runtime.progressBridge = Object.freeze(createShellProgress(runtime, { storage }));
  runtime.weaponBuild = bridge.weaponBuild;
  installShellGunsmith(runtime, { doc });
  const actions = ['_gsRender', '_gsPick', '_gsEquip'];
  const initial = actions.map(key => menus[key]);
  const sdk = {
    async isSupport(name) { return name === 'setCloudStorage'; },
    async getUserProfile() { return { toyOpenId: 'test-A', nickname: '测试' }; },
    async getCloudStorage() { return {}; },
    async setCloudStorage() {},
  };
  const account = signedIn ? new ToyAccount({ sdk, storage: null, locks: null, window: {}, document: {} })
    : Object.assign(new EventTarget(), { state: { status: 'guest' } });
  bridge.bindAccount(account);
  const edits = [];
  const progression = Object.freeze(installNativeProgress({ runtime, account, onLoadoutChange: () => edits.push(bridge.readLoadout()) }));
  const globals = ['GHWeaponChallenges', 'GHRPKChallenges'];
  const installed = globals.map(key => globalThis[key]);
  const gate = installWeaponChallenges({ runtime, progression, account });
  globals.forEach((key, i) => assert.equal(globalThis[key], installed[i]));
  actions.forEach((key, i) => assert.equal(menus[key], initial[i]));
  assert.equal(gate.canEquipWeapon('smg'), false, 'closed before the official gate is installed');
  const verify = verified => gate.setSocialGate({ isUnlocked: () => verified,
    onOpen: () => router.go('toy-unlock', { returnTo: 'gunsmith' }) });
  verify(false);
  progression.setWeaponPolicy(gate.canEquipWeapon);
  bridge.setWeaponPolicy(gate.canEquipWeapon);
  router.go('gunsmith', { returnTo: 'main' });
  const click = target => {
    const button = typeof target === 'string' ? page.querySelector(target) : target;
    assert.ok(button && !button.disabled && !button.hidden, 'visible enabled button ' + target);
    router.act(button.dataset.act);
  };
  return { menus, page, runtime, bridge, settings, gate, router, verify, writes, previews, click, account, progression, edits,
    tab: id => click(page.querySelectorAll('.tab').find(n => n.dataset.w === id)),
    pick: id => page.querySelector('#gs-opts').children.find(n => n.dataset.id === id),
    key: code => menus._gsKey({ code }) };
}

test('all weapons expose their real slots, and the secondary cannot replace the selected primary', () => {
  const { page, menus, settings, tab, router, writes, previews, click } = fixture();
  assert.deepEqual(page.querySelectorAll('.tab').map(n => n.dataset.w), WEAPON_IDS);
  for (const id of WEAPON_IDS) {
    tab(id);
    for (const button of page.querySelectorAll('.slot')) {
      const options = WEAPON_ATTACHMENT_CHOICES[id][button.dataset.slot];
      assert.equal(button.hidden, !options.length);
      if (!options.length) continue;
      click(button);
      assert.deepEqual(page.querySelectorAll('.opt').map(n => n.dataset.id), options);
      assert.equal(previews.at(-1).id, id);
    }
  }
  tab('pistol');
  assert.equal(menus.gs.slot, 'optic');
  assert.equal(page.querySelector('#gs-equip').disabled, true);
  menus._gsEquip();
  assert.equal(settings.primary, 'ar');
  router.key({ code: 'ArrowRight' });
  assert.equal(menus.gs.w, 'm200');
  assert.equal(writes.size, 0);
  router.back();
  assert.equal(previews.at(-1), null);
});

test('a signed-in primary, five slots, paint and reset each persist and redraw once even after refresh', async t => {
  const { account, bridge, click, edits, menus, pick, previews, progression, tab, writes } = fixture(true);
  await account.authorize();
  await account.recordProgress({ ...bridge.readProfile(), kills: 5,
    weapons: { rpk: { kills: 5, headshots: 0 } } });
  await account.recordUnlocks({ unlockedAttachments: { rpk: ['rpkprism', 'rpkbrake', 'rpkfold', 'rpk75', 'rpkfoldstock'] } });
  await tick();
  const save = t.mock.method(account, 'saveLoadout');
  const guest = [...writes];
  tab('rpk');
  async function expectEdit(action) {
    const before = previews.length, count = edits.length;
    action();
    await tick();
    for (let i = 0; i < 3; i++) progression.refresh();
    assert.equal(save.mock.callCount(), count + 1, 'one call to the account ledger');
    assert.equal(edits.length, count + 1, 'one room update');
    assert.equal(previews.length, before + 1, 'the acknowledgement does not rebuild the page');
    assert.deepEqual(account.state.loadout, bridge.readLoadout());
    assert.deepEqual(edits.at(-1), bridge.readLoadout());
    assert.deepEqual([...writes], guest, 'signed-in edits cannot change guest keys');
  }
  await expectEdit(() => click('#gs-equip'));
  for (const [slot, id] of Object.entries({
    optic: 'rpkprism', muzzle: 'rpkbrake', underbarrel: 'rpkfold', magazine: 'rpk75', stock: 'rpkfoldstock',
  })) {
    menus._gsSlot(slot);
    pick(id).focus();
    await expectEdit(() => click(pick(id)));
    assert.equal(account.state.loadout.builds.rpk[slot], id);
  }
  menus._router.act('gs-camo');
  pick('dune').focus();
  await expectEdit(() => click(pick('dune')));
  assert.equal(account.state.loadout.builds.rpk.camo, 'dune');
  await expectEdit(() => click('#gs-reset'));
  assert.equal(account.state.loadout.builds.rpk.camo, 'factory');
  assert.equal(account.state.loadout.builds.rpk.magazine, 'rpk40');
  const before = previews.length;
  menus._gsPick('factory');
  menus._gsEquip();
  await tick();
  assert.equal(save.mock.callCount(), 8, 're-selecting the same kit is silent');
  assert.equal(edits.length, 8);
  assert.equal(previews.length, before);
});

test('both social verification and growth are checked through buttons and keys, including the camo return path', () => {
  const { page, menus, bridge, settings, gate, verify, router, tab, key, click, writes } = fixture();
  tab('acr');
  key('KeyC');
  assert.match(page.querySelector('#gs-equip').textContent, /三连/);
  click('#gs-equip');
  assert.equal(menus.page, 'toy-unlock');
  verify(true);
  router.back();
  assert.deepEqual([menus.page, menus.gs.w, menus.gs.mode], ['gunsmith', 'acr', 'camo']);
  key('KeyF');
  assert.match(page.querySelector('#gs-conf').textContent, /武器未解锁/);
  assert.equal(settings.primary, 'ar');
  assert.equal(writes.size, 0);
  bridge.writeProfile({ ...bridge.readProfile(), unlockedWeapons: ['acr'] });
  menus._gsRender(false);
  key('KeyF');
  assert.equal(settings.primary, 'acr');
  verify(false);
  assert.equal(gate.canEquipWeapon('acr'), false);
  assert.equal(hostedTrainingLoadout({ ctx: { settings }, weaponBuild: bridge.weaponBuild }, gate).weapon, 'ar');
  router.back();
  assert.equal(menus.gs.mode, 'att');
  router.back();
  assert.equal(menus.page, 'main');
});

test('inspecting locked parts and finishes never edits storage, and earned builds reach training and online play', () => {
  const { menus, page, bridge, gate, runtime, tab, click, key, pick, writes, previews } = fixture();
  tab('rpk');
  key('Digit4');
  assert.ok(pick('rpk75').classList.contains('gh-locked'));
  pick('rpk75').focus();
  assert.equal(previews.at(-1).build.magazine, 'rpk75');
  click(pick('rpk75'));
  assert.equal(bridge.weaponBuild('rpk').magazine, 'rpk40');
  page.querySelector('#gs-opts').dispatchEvent(new Event('pointerleave'));
  assert.equal(previews.at(-1).build.magazine, 'rpk40');
  key('KeyC');
  click(pick('timberline'));
  assert.equal(bridge.weaponBuild('rpk').camo, 'factory');
  assert.equal(writes.size, 0);
  const profile = bridge.readProfile();
  profile.kills = 30;
  profile.weapons.rpk.kills = profile.weapons.pistol.kills = 15;
  profile.unlockedAttachments.rpk = ['rpk75'];
  bridge.writeProfile(profile);
  menus._gsRender();
  assert.ok(pick('timberline').classList.contains('lock'), 'RPK also requires hipfire kills');
  click(pick('dune'));
  key('Digit4');
  click(pick('rpk75'));
  click('#gs-equip');
  for (const selection of [hostedTrainingLoadout(runtime, gate), createOnlineKit({ runtime, gate }).selection()]) {
    assert.deepEqual([selection.weapon, selection.build.magazine, selection.build.camo], ['rpk', 'rpk75', 'dune']);
  }
  assert.equal(JSON.parse(writes.get(bridge.buildKey)).rpk.magazine, 'rpk75');
  tab('pistol');
  key('KeyC');
  click(pick('timberline'));
  assert.equal(bridge.weaponBuild('pistol').camo, 'timberline');
  key('KeyR');
  assert.equal(bridge.weaponBuild('pistol').camo, 'factory');
  assert.equal(bridge.weaponBuild('rpk').magazine, 'rpk75');
  tab('rpk');
  click('#gs-reset');
  assert.equal(bridge.weaponBuild('rpk').magazine, 'rpk40');
  assert.equal(bridge.weaponBuild('rpk').camo, 'factory');
});

test('a late primary save cannot notify a new owner or replay unlocks across repeated identity restores', async t => {
  const { account, bridge, edits, menus, previews, progression, runtime } = fixture();
  let complete;
  account.saveLoadout = t.mock.fn(() => new Promise(resolve => { complete = resolve; }));
  const change = state => {
    account.state = state;
    account.dispatchEvent(new Event('change'));
  };
  const guest = bridge.readLoadout();
  const profile = bridge.readProfile();
  const a = { status: 'ready', uid: 'A', progress: { ...profile, unlockedAttachments: { rpk: ['rpk75'] } },
    loadout: { primary: 'rpk', builds: { rpk: { magazine: 'rpk75' } } } };
  const b = { status: 'ready', uid: 'B', progress: profile, loadout: null };
  const toasts = runtime.ctx.hud.toasts = [];
  runtime.game = { state: 'playing' };
  change(a);
  const afterLogin = previews.length;
  for (let i = 0; i < 3; i++) progression.refresh();
  assert.equal(previews.length, afterLogin, 'omitted factory slots do not count as an edit');
  assert.equal(bridge.weaponBuild('rpk').magazine, 'rpk75');
  menus._gsWeapon('m200');
  menus._gsEquip();
  assert.equal(account.saveLoadout.mock.callCount(), 1);
  change(b);
  assert.deepEqual(bridge.readLoadout(), guest);
  const afterReplacement = previews.length;
  complete(true);
  await tick();
  assert.equal(previews.length, afterReplacement);
  assert.deepEqual(edits, []);
  for (const state of [a, b, a, { status: 'authorizing' }, { status: 'guest' }]) {
    change(state);
    progression.refresh();
    progression.onChallengesChanged();
  }
  assert.equal(account.saveLoadout.mock.callCount(), 1);
  assert.deepEqual(bridge.readLoadout(), guest);
  assert.deepEqual(toasts, []);
});

test('guest import applies its loadout once and never continues under a replacement identity', async t => {
  const { account, bridge, edits, previews, progression } = fixture();
  bridge.equip('m200');
  await tick();
  const profile = bridge.readProfile(), guest = bridge.readLoadout();
  const login = uid => {
    account.state = { status: 'ready', uid, progress: profile, loadout: null };
    account.dispatchEvent(new Event('change'));
  };
  let complete;
  account.importLegacy = t.mock.fn(() => new Promise(resolve => { complete = resolve; }));
  account.saveLoadout = t.mock.fn(async loadout => {
    account.state.loadout = loadout;
    account.dispatchEvent(new Event('change'));
    return true;
  });
  account.flush = t.mock.fn(async () => {});
  login('A');
  const first = progression.importLegacy();
  assert.equal(progression.importLegacy(), first);
  login('B');
  complete(true);
  await first;
  assert.equal(account.saveLoadout.mock.callCount(), 0);
  assert.equal(account.flush.mock.callCount(), 0);
  assert.equal(bridge.readLoadout().primary, 'ar');
  const second = progression.importLegacy(), before = previews.length;
  assert.equal(progression.importLegacy(), second);
  complete(true);
  await second;
  assert.equal(account.importLegacy.mock.callCount(), 2);
  assert.equal(account.saveLoadout.mock.callCount(), 1);
  assert.equal(account.flush.mock.callCount(), 1);
  assert.deepEqual(bridge.readLoadout(), guest);
  assert.equal(previews.length, before + 1);
  assert.deepEqual(edits, [guest], 'only the original guest edit notifies the room');
});
