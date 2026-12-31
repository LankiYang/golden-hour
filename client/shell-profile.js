import { CAMO_CATALOG, camoName, legacyCamoUnlocked } from './camo-catalog.js';
import { balance } from './weapon-balance.js';
import { ATTACHMENT_SLOTS, WEAPON_BY_ID, WEAPON_CATALOG } from './weapon-catalog.js';
import { attachmentName, weaponCamoUnlocked } from './weapon-challenges.js';
import { standalonePreset } from './weapon-presets.js';
import { camoSwatch } from './ui/camo-swatch.js';
import { el, sectionHeader } from './ui/primitives.js';
import { rankEmblem } from './ui/rank-emblem.js';
import { rankLabels } from './ui/rank-timeline.js';
import { k9Icon } from './ui/report-medals.js';

const format = n => n.toLocaleString('en-US');

function picture(node, src) {
  if (src && src !== node.getAttribute('src')) node.setAttribute('src', src);
  if (!src) node.removeAttribute('src');
}

function mountCareer(doc, card) {
  const level = el('b', { doc }), title = el('span', { doc }), bar = el('i', { doc });
  const into = el('span', { doc }), next = el('span', { doc });
  // The account adapter owns .pc-k and appends a live sync control to #pcard.
  const identity = el('div', { doc, className: 'pc-id' },
    el('div', { doc, className: 'pc-k', text: '干员档案' }),
    el('div', { doc, className: 'pc-lvl' }, level, title),
    el('div', { doc, className: 'xpbar' }, bar),
    el('div', { doc, className: 'pc-xp' }, into, next));
  const top = el('div', { doc, className: 'pc-top' });
  const stats = el('div', { doc, className: 'pc-stats' });
  const cell = (value, label) => el('div', { doc },
    el('b', { doc, text: value }), el('span', { doc, text: label }));
  card.append(top, stats);
  return ({ matches, wins, kills }, rank) => {
    const labels = rankLabels(rank);
    if (level.textContent !== String(rank.rank)) top.replaceChildren(rankEmblem(doc, rank.rank), identity);
    level.textContent = String(rank.rank);
    title.textContent = labels.title;
    bar.style.transform = 'scaleX(' + rank.t + ')';
    into.textContent = labels.into;
    next.textContent = labels.next;
    const winRate = matches ? Math.round(100 * wins / matches) : 0;
    stats.replaceChildren(cell(format(matches), '对局'), cell(format(wins), '胜场'),
      cell(winRate + '%', '胜率'), cell(format(kills), '击杀'));
  };
}

function changedSlots(preset) {
  const factory = standalonePreset(preset.weapon);
  return ATTACHMENT_SLOTS.filter(slot => preset.build[slot] !== factory.build[slot]);
}

function mountLoadout(doc, card, runtime) {
  const header = sectionHeader({ doc, title: '装备配置', meta: '' });
  const image = id => el('img', { doc, id, attrs: { alt: '' } });
  const gun = image('lc-img'), sidearm = image(), frag = image();
  const type = el('span', { doc }), name = el('b', { doc }), parts = el('i', { doc });
  const sidearmName = el('span', { doc }), key = el('kbd', { doc });
  card.append(header,
    el('div', { doc, className: 'lc-main' }, gun, el('div', { doc, className: 'lc-t' }, type, name, parts)),
    el('div', { doc, className: 'lc-sub' },
      el('div', { doc }, sidearm, sidearmName),
      el('div', { doc }, frag, '破片手雷 ×2')),
    el('div', { doc, className: 'lc-fu' },
      el('div', { doc, className: 'ri' }, k9Icon(doc)),
      el('div', { doc }, el('b', { doc }, '战地升级 — ', el('em', { doc, text: 'K9 军犬' })),
        el('span', { doc, text: '每 80 秒充能 · 自主猎杀 40 秒' })), key));
  return id => {
    const preset = standalonePreset(id, runtime.weaponBuild(id));
    const changed = changedSlots(preset);
    const secondary = changedSlots(standalonePreset('pistol', runtime.weaponBuild('pistol'))).length;
    const labels = changed.map(slot => attachmentName(preset.build[slot]));
    header.lastElementChild.textContent = '配件 ' + changed.length + ' / ' + ATTACHMENT_SLOTS.length;
    // Leave the English class in its own text node for the existing translator.
    type.replaceChildren(balance[id].stats.cls);
    if (preset.build.camo !== 'factory') type.append(' · ' + camoName(preset.build.camo));
    name.textContent = WEAPON_BY_ID[id].name;
    sidearmName.textContent = WEAPON_BY_ID.pistol.name + (secondary ? ' · 配件 ' + secondary : '');
    parts.textContent = parts.title = labels.join(' · ') || '出厂配置';
    key.textContent = runtime.devices?.keyBindings?.label('k9') ?? 'B';
    picture(gun, runtime.art?.card(id));
    picture(sidearm, runtime.art?.card('pistol'));
    picture(frag, runtime.art?.card('frag'));
  };
}

function mountWeapon(doc, drawer, runtime, { id, name }) {
  const image = el('img', { doc, attrs: { alt: '' } });
  const kills = el('i', { doc }), bar = el('i', { doc }), count = el('div', { doc, className: 'mc' });
  const row = el('div', { doc, className: 'ms', dataset: { w: id, nav: '' }, role: 'button', tabIndex: 0 },
    image,
    el('div', { doc },
      el('div', { doc, className: 'mn' }, el('span', { doc, text: name }), kills),
      el('div', { doc, className: 'mbar' }, bar)),
    count);
  row.addEventListener('click', () => {
    if (runtime.menus.page !== 'main') return;
    runtime.menus._act('gunsmith');
    runtime.menus._gsWeapon(id);
  });
  row.addEventListener('keydown', event => {
    if (event.code !== 'Space' && event.code !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) row.click();
  });
  drawer.append(row);
  let paint, source, sample;
  return (profile, { primary, builds }) => {
    row.classList.toggle('eq', id === primary);
    picture(image, runtime.ctx.hud.sil?.(id));
    kills.textContent = '击杀 ' + format(profile.weapons[id].kills);
    const earned = CAMO_CATALOG.filter(camo =>
      weaponCamoUnlocked(profile, id, camo.id) ?? legacyCamoUnlocked(profile, id, camo.id));
    // Factory paint is available from the start. The bar measures earned finishes.
    bar.style.transform = 'scaleX(' + (earned.length - 1) / (CAMO_CATALOG.length - 1) + ')';
    const camo = builds[id].camo;
    const bitmap = runtime.swatches?.get(camo);
    if (camo !== paint || source !== bitmap) {
      paint = camo;
      source = bitmap;
      sample = camoSwatch(doc, paint, 32, runtime.swatches);
      count.title = camoName(paint);
    }
    count.replaceChildren(sample, earned.length + '/' + CAMO_CATALOG.length);
  };
}

// Retain the host's card nodes, theme CTA, sync controls and weapon focus.
// Refresh from the current owner each time, even after a late atlas download.
export function installShellProfile(runtime, { doc = document } = {}) {
  const { menus, progressBridge } = runtime;
  const main = menus.pages.main;
  const career = mountCareer(doc, main.querySelector('#pcard'));
  const loadout = mountLoadout(doc, main.querySelector('#loadcard'), runtime);
  const drawer = main.querySelector('#mastery');
  drawer.append(sectionHeader({ doc, title: '武器精通', meta: '迷彩' }));
  const weapons = WEAPON_CATALOG.map(gun => mountWeapon(doc, drawer, runtime, gun));
  menus._refreshProfile = () => {
    const profile = progressBridge.readProfile();
    const selection = progressBridge.readLoadout();
    career(profile, progressBridge.rank());
    loadout(selection.primary);
    for (const weapon of weapons) weapon(profile, selection);
  };
  menus._refreshProfile();
  runtime.art?.ready?.then(loaded => {
    if (!loaded) return;
    if (menus.page === 'gunsmith') menus._gsRender(false);
    else if (menus.page === 'main') menus._refreshProfile();
  });
}
