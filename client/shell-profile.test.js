import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyProfile } from './progress-ledger.js';
import { xpForRank } from './rank-progress.js';
import { createShellProgress } from './shell-progress.js';
import { installShellProfile } from './shell-profile.js';
import { WEAPON_IDS } from './weapon-catalog.js';

function element(tag) {
  const attrs = {}, events = {};
  return {
    tag, dataset: {}, style: {}, children: [], textContent: '',
    get lastElementChild() { return this.children.at(-1); },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    getAttribute(k) { return attrs[k]; },
    setAttribute(k, v) { attrs[k] = v; },
    removeAttribute(k) { delete attrs[k]; },
    addEventListener(k, f) { events[k] = f; },
    click() { events.click(); },
    press(code) { events.keydown({ code, preventDefault() {} }); },
    classList: { toggle(k, on) { this[k] = on; } },
    find(key) {
      if ([this.tag, this.className, this.id, this.dataset.w].includes(key)) return this;
      for (const child of this.children) {
        const found = child.find?.(key);
        if (found) return found;
      }
    },
  };
}

function fixture() {
  const doc = { createElement: element, createElementNS: (_, tag) => element(tag) };
  const pcard = element('div'), mastery = element('div'), loadcard = element('div');
  const main = { querySelector: selector => ({ pcard, mastery, loadcard })[selector.slice(1)] };
  const actions = [];
  const menus = {
    page: 'main', pages: { main },
    _act(id) { this.page = id; actions.push(id); },
    _gsWeapon(id) { actions.push(id); },
    _gsRender() { actions.push('render'); },
  };
  const art = Promise.withResolvers();
  const runtime = { ctx: { settings: {}, hud: {} }, menus,
    devices: { keyBindings: { label: () => 'F4' } }, art: { ready: art.promise, card: () => '' } };
  const bridge = runtime.progressBridge = createShellProgress(runtime, { storage: null });
  runtime.weaponBuild = bridge.weaponBuild;
  installShellProfile(runtime, { doc });
  return { menus, pcard, mastery, loadcard, bridge, runtime, actions, art };
}

const texts = node => node.children.map(child => child.textContent);
const stats = card => card.find('pc-stats').children.map(texts);

test('home shows the same guest rank, career and ten weapon rows as the lobby', () => {
  const { pcard, mastery, loadcard, actions } = fixture();
  assert.deepEqual(stats(pcard), [['0', '对局'], ['0', '胜场'], ['0%', '胜率'], ['0', '击杀']]);
  assert.deepEqual(texts(pcard.find('pc-lvl')), ['1', '新兵']);
  assert.deepEqual(texts(pcard.find('pc-xp')), ['0 / 1,000 经验', '军衔 2']);
  assert.equal(pcard.find('svg').getAttribute('class'), 'rank-svg');
  assert.deepEqual(texts(loadcard.find('sech')), ['装备配置', '配件 0 / 5']);
  assert.deepEqual(texts(loadcard.find('lc-t')).slice(1), ['KR-7 CARBINE', '出厂配置']);
  assert.equal(loadcard.find('lc-sub').find('span').textContent, 'STRIX 9');
  assert.equal(loadcard.find('kbd').textContent, 'F4');
  assert.deepEqual(mastery.children.slice(1).map(el => el.dataset.w), WEAPON_IDS);
  for (const id of WEAPON_IDS) {
    const row = mastery.find(id);
    assert.equal(row.classList.eq, id === 'ar');
    assert.equal(row.find('mn').find('i').textContent, '击杀 0');
    assert.equal(row.find('mc').children.at(-1), '1/10');
  }
  mastery.find('pistol').press('Enter');
  assert.deepEqual(actions, ['gunsmith', 'pistol']);
});

test('late images, a match and an owner change reuse the active cards without editing saves', async () => {
  const { pcard, mastery, loadcard, bridge, runtime, menus, art } = fixture();
  const sync = element('button'), cta = element('span'), identity = pcard.find('pc-k');
  pcard.append(sync);
  loadcard.append(cta);
  identity.textContent = '干员档案 · 测试';
  const profile = Object.assign(emptyProfile(), { xp: 1350, matches: 2, wins: 1, kills: 30,
    unlockedAttachments: { rpk: ['rpk75'] } });
  profile.weapons.ar.kills = 5;
  Object.assign(profile.weapons.rpk, { kills: 25, adsKills: 8 });
  bridge.writeProfile(profile);
  bridge.writeLoadout({ primary: 'rpk', builds: { rpk: { camo: 'fracture', magazine: 'rpk75' } } });
  const row = mastery.find('rpk');
  runtime.art.card = id => 'card-' + id;
  runtime.ctx.hud.sil = id => 'sil-' + id;
  art.resolve(true);
  await art.promise;
  assert.equal(mastery.find('rpk'), row);
  assert.equal(row.classList.eq, true);
  assert.equal(row.find('img').getAttribute('src'), 'sil-rpk');
  assert.equal(row.find('mc').children.at(-1), '3/10');
  assert.equal(row.find('mc').title, '碎裂');
  assert.equal(mastery.find('ar').find('mc').children.at(-1), '2/10');
  assert.equal(loadcard.find('lc-img').getAttribute('src'), 'card-rpk');
  assert.equal(loadcard.find('sech').lastElementChild.textContent, '配件 1 / 5');
  assert.deepEqual(loadcard.find('lc-t').find('span').children, ['LIGHT MACHINE GUN', ' · 碎裂']);
  assert.equal(loadcard.find('lc-t').find('i').textContent, '75 发弹鼓');
  assert.deepEqual(texts(pcard.find('pc-xp')), ['350 / 1,700 经验', '军衔 3']);
  assert.deepEqual(stats(pcard).map(([value]) => value), ['2', '1', '50%', '30']);
  assert.deepEqual(bridge.readProfile(), profile);

  bridge.writeProfile({ ...emptyProfile(), xp: xpForRank(55) + 1200 });
  bridge.writeLoadout({ primary: 'ar', builds: {} });
  menus._refreshProfile();
  assert.deepEqual(texts(pcard.find('pc-lvl')), ['55', '传奇']);
  assert.deepEqual(texts(pcard.find('pc-xp')), ['额外 1,200 经验', '满级']);
  assert.equal(pcard.find('xpbar').find('i').style.transform, 'scaleX(1)');
  assert.equal(row.find('mc').children.at(-1), '1/10');
  assert.equal(row.find('mc').title, '原厂');
  assert.equal(row.classList.eq, false);
  assert.equal(pcard.find('pc-k').textContent, '干员档案 · 测试');
  assert.equal(loadcard.lastElementChild, cta);
  assert.equal(pcard.lastElementChild, sync);
});

test('sidearm counts only permitted non-factory attachments, including across cloud resets', () => {
  const { loadcard, bridge, menus } = fixture();
  const label = loadcard.find('lc-sub').find('span');
  const profile = Object.assign(emptyProfile(), { kills: 5, unlockedAttachments: { pistol: ['suppressor'] } });
  profile.weapons.pistol.kills = 5;
  bridge.writeProfile(profile);
  bridge.writeLoadout({ primary: 'ar', builds: { pistol: { muzzle: 'suppressor', magazine: 'ext', camo: 'dune' } } });
  menus._refreshProfile();
  assert.equal(label.textContent, 'STRIX 9 · 配件 1');
  assert.equal(loadcard.find('sech').lastElementChild.textContent, '配件 0 / 5');
  bridge.writeProfile({ ...profile, allAttachmentsUnlocked: true });
  menus._refreshProfile();
  assert.equal(label.textContent, 'STRIX 9 · 配件 2');
  bridge.writeProfile(emptyProfile());
  menus._refreshProfile();
  assert.equal(label.textContent, 'STRIX 9');
});

test('a maxed career keeps all ten completed mastery rows and the active identity across refreshes', () => {
  const { bridge, menus, mastery, pcard } = fixture();
  const profile = Object.assign(emptyProfile(), { xp: xpForRank(55) + 500, wins: 110, matches: 200, kills: 20000 });
  for (const stats of Object.values(profile.weapons))
    Object.assign(stats, { kills: 2000, headshots: 600, hipfireKills: 800, adsKills: 1200, longshots: 500, multikills: 400 });
  bridge.writeProfile(profile);
  const identity = pcard.find('pc-k');
  identity.textContent = '干员档案 · 甲';
  for (let i = 0; i < 3; i++) menus._refreshProfile();
  assert.equal(pcard.find('pc-k'), identity);
  assert.equal(identity.textContent, '干员档案 · 甲');
  assert.deepEqual(texts(pcard.find('pc-xp')), ['额外 500 经验', '满级']);
  for (const id of WEAPON_IDS) {
    const row = mastery.find(id);
    assert.equal(row.find('mc').children.at(-1), '10/10');
    assert.equal(row.find('mbar').find('i').style.transform, 'scaleX(1)');
    assert.equal(row.find('mn').find('i').textContent, '击杀 2,000');
    assert.equal(row.getAttribute('role'), 'button');
    assert.equal(row.tabIndex, 0);
  }
});

test('opening a weapon while the atlas loads refreshes the gunsmith without reopening the lobby', async () => {
  const { mastery, art, actions, menus } = fixture();
  mastery.find('m200').click();
  art.resolve(true);
  await art.promise;
  assert.deepEqual(actions, ['gunsmith', 'm200', 'render']);
  assert.equal(menus.page, 'gunsmith');
});
