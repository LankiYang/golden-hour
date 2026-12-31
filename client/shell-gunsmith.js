import { partLabel, slotLabels } from './attachment-profiles.js';
import { CAMO_CATALOG, camoName, legacyCamoUnlocked } from './camo-catalog.js';
import { balance } from './weapon-balance.js';
import { ATTACHMENT_SLOTS, DEFAULT_PRIMARY_WEAPON, WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID,
  WEAPON_CATALOG, isKnownWeapon } from './weapon-catalog.js';
import { attachmentName, weaponCamoStatus } from './weapon-challenges.js';
import { standalonePreset } from './weapon-presets.js';
import { camoSwatch } from './ui/camo-swatch.js';
import { actionButton, el, keyLegend, topBar } from './ui/primitives.js';
import { svgNode } from './ui/rank-emblem.js';
import { legacyStatus as legacyCamoProgress } from './ui/report-camos.js';
import { k9Icon } from './ui/report-medals.js';

const marks = {
  optic: 'M2 8h4V6h12v2h4v8h-4v2H6v-2H2zM12 6V3m-3 0h6M9 18v3m6-3v3',
  muzzle: 'M2 9h6v6H2m6-8h13v10H8zM12 8v4m4-4v4',
  underbarrel: 'M3 4h18v4H3zM9 8l-3 12h6l3-12M9 12h4m-5 4h4',
  magazine: 'M6 3h11c0 7 1 12 4 15l-9 4C8 17 6 10 6 3zM6 7h11m-6 3 2 7',
  stock: 'M2 5h6v2h13v5H10l-4 7H2zM5 5v14',
  camo: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
};
function icon(doc, key) {
  const svg = svgNode(doc, 'svg', { class: 'ic', viewBox: '0 0 24 24', 'aria-hidden': true });
  svg.append(svgNode(doc, 'path', { d: marks[key], fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }));
  return svg;
}

function finishStatus(profile, weapon, camo) {
  if (!camo.need) return { done: true, t: 1, text: '原厂涂装' };
  return weaponCamoStatus(profile, weapon, camo.id) ?? {
    ...legacyCamoProgress(profile, weapon, camo.need),
    done: legacyCamoUnlocked(profile, weapon, camo.id),
  };
}

function select(button, active) {
  button.classList.toggle('on', active);
  button.setAttribute('aria-pressed', String(active));
}

function label(slot, choice) {
  const id = choice.build[slot], name = attachmentName(id);
  if (name !== id) return name;
  if (id === 'none') return slot === 'muzzle' ? '原厂枪口' : '无下挂';
  if (slot === 'stock' && id === 'std') return '原厂枪托';
  return partLabel(slot, choice);
}

const percent = x => Math.round(x * 100) + '%';
const seconds = x => Number(x.toFixed(2)) + ' s';

function partNotes(slot, preset) {
  const id = preset.build[slot];
  if (slot === 'magazine') return (preset.pump ? '整管装填 ' : '整匣装填 ') + seconds(preset.reloadTime);
  if (slot === 'optic') {
    if (id === 'irons') return '通过照门和准星直接瞄准。';
    if (id.endsWith('reflex')) return '开放式红点，便于追踪移动目标。';
    if (id.endsWith('holo')) return '宽视窗环点分划，便于快速对准目标。';
    return '放大远处目标，适合观察长通道。';
  }
  if (slot === 'muzzle') {
    if (id === 'none') return '保留原厂枪口。';
    if (id === 'choke') return '弹丸更集中，射程更远。';
    if (preset.flashScale < 1) return '减弱枪口火光，伤害衰减更早开始。';
    return '减轻连续射击时枪口的跳动。';
  }
  if (slot === 'underbarrel') {
    if (id === 'none') return '保留裸露护木。';
    if (preset.laser) return '以可见光束指示瞄准方向。';
    if (id.endsWith('bipod')) return '护木下方安装两脚架。';
  }
  if (preset.build[slot] === WEAPON_ATTACHMENT_CHOICES[preset.weapon][slot][0]) return '保留出厂配置。';
  return '开镜时间 ' + Math.round(preset.adsTime * 1000) + ' 毫秒';
}

const handling = [
  ['弹量', p => p.capacity, x => x + ' 发', 75],
  ['开镜时间', p => p.adsTime, x => Math.round(x * 1000) + ' ms', .6, true],
  ['装填时间', p => p.reloadTime, seconds, 4.5, true],
  ['后坐动作', p => p.kickScale, percent, 1.25, true],
  ['移动速度', p => p.movement.mobility, percent, 1.25],
  ['开镜移动', p => p.movement.adsMove, percent, 1.25],
];

function delta(doc, current, base, lower, title = '') {
  const change = Math.round(100 * (current / base - 1));
  if (!change) return null;
  return el('i', { doc, className: (change < 0) === !!lower ? 'up' : 'dn',
    text: title + (change > 0 ? ' +' : ' ') + change + '%' });
}

// Derive both the tradeoffs in a slot and the equipped weapon's comparison
// with factory settings from the same presets the match renderer will use.
function compareParts(doc, slot, preset, factory) {
  const changes = handling.map(([title, read, , , lower]) => delta(doc, read(preset), read(factory), lower, title));
  if (slot === 'optic') changes.push(el('span', { doc, text: Number((preset.zoom ?? preset.magnification).toFixed(2)) + '×' }));
  if (preset.build[slot] === factory.build[slot]) changes.push(el('span', { doc, className: 'nt', text: '原厂配置' }));
  if (slot === 'muzzle' && preset.flashScale < 1) changes.push(el('span', { doc, className: 'dn', text: '缩短射程' }));
  return el('div', { doc, className: 'dl' }, changes);
}

function statsPanel(doc, preset, factory, equipped, progress) {
  const { stats } = balance[preset.weapon];
  const mode = preset.pump ? '泵动' : preset.boltAction ? '栓动' : preset.auto ? '全自动' : '半自动';
  const tag = text => el('span', { doc, className: 'tag', text });
  const scale = (kind, value) => el('i', { doc, className: kind, style: { transform: 'scaleX(' + Math.min(value, 1) + ')' } });
  const bars = handling.map(([title, read, format, max, lower]) => {
    const value = read(preset), base = read(factory);
    const extent = lower ? max - value : value, before = lower ? max - base : base;
    return el('div', { doc, className: 'sb' },
      el('div', { doc, className: 'sl' }, title, el('b', { doc }, format(value), delta(doc, value, base, lower))),
      el('div', { doc, className: 'st' },
        extent > before ? scale('gain', extent / max) : extent < before &&
          el('i', { doc, className: 'loss', style: { left: percent(extent / max), width: percent((before - extent) / max) } }),
        scale('cur', Math.min(extent, before) / max)));
  });
  const number = (title, value) => el('div', { doc }, el('b', { doc, text: value }), el('span', { doc, text: title }));
  return [
    el('div', { doc, id: 'gs-tags' },
      equipped && el('span', { doc, className: 'tag hot', text: '已装备' }), tag(mode), tag(camoName(preset.build.camo))),
    ...bars,
    el('div', { doc, id: 'gs-nums' }, number('近伤', stats.dmg[0]), number('远伤', stats.dmg[1]),
      number('弹丸', stats.pellets), number('RPM', preset.rpm)),
    progress,
  ];
}

// The presenter owns gate messages and authorization. The bridge validates
// every mutation again and notifies the current ledger after a real edit.
export function installShellGunsmith(runtime, { doc = document } = {}) {
  const { menus, progressBridge: bridge } = runtime;
  const page = menus.pages.gunsmith, router = menus._router;
  page.classList.add('shell-gunsmith');
  const gs = menus.gs = { w: DEFAULT_PRIMARY_WEAPON, mode: 'att', slot: 'optic' };
  let presenter;
  menus.bindGunsmithPresenter = next => { presenter = next; };
  const div = (className, id, ...children) => el('div', { doc, className, id }, children);
  const button = (className, act, data, ...children) => el('button', {
    doc, type: 'button', className, dataset: { act, nav: '', ...data },
  }, children);
  const header = topBar({ doc, title: '枪匠', backAct: 'back' });
  header.firstElementChild.append(el('kbd', { doc, text: 'ESC' }));
  const tabs = WEAPON_CATALOG.map(({ id, name }) =>
    button('tab', 'gs-weapon-' + id, { w: id }, el('span', { doc, text: name })));
  header.append(div('tabs', 'gs-tabs', tabs),
    div('tb-keys', null, el('kbd', { doc, text: 'Q' }), el('kbd', { doc, text: 'E' }), '武器'));
  const pill = el('i', { doc, className: 'pill', style: { width: 'calc(50% - .2rem)' } });
  const parts = button('', 'gs-att', { m: 'att' }, icon(doc, 'optic'), '配件');
  const paint = button('', 'gs-camo', { m: 'camo' }, icon(doc, 'camo'), '迷彩');
  const heading = div('gs-h'), options = div('', 'gs-opts'), info = div('', 'gs-cinfo');
  const left = div('gs-left', null, div('seg', 'gs-mode', pill, parts, paint), div('gs-pane', null, heading, options, info));
  left.style.overflowY = 'auto';

  const view = div('', 'gs-view'), name = div('gs-name');
  const lines = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  lines.id = 'gs-lines';
  lines.setAttribute('aria-hidden', 'true');
  const slots = ATTACHMENT_SLOTS.map((slot, i) => {
    const value = div('sv');
    return { slot, value, node: button('slot', 'gs-slot-' + slot, { slot },
      div('sk', null, icon(doc, slot), slotLabels[slot], el('kbd', { doc, text: i + 1 })), value) };
  });
  const stage = div('gs-stage', null, view, lines, slots.map(s => s.node), name);
  const right = div('gs-right');
  const note = div('gs-note', 'gs-note');
  const equip = actionButton({ doc, id: 'gs-equip', act: 'gs-equip', variant: 'primary' });
  const reset = actionButton({ doc, id: 'gs-reset', act: 'gs-reset', label: '重置配置', variant: 'ghost' });
  const confirm = el('div', { doc, id: 'gs-conf', role: 'status' });
  const k9 = el('kbd', { doc });
  page.replaceChildren(header, left, stage, right, div('gs-actions', null, note, equip, reset), confirm,
    div('', 'gs-fu', div('ri', null, k9Icon(doc)), el('b', { doc }, '战地升级 · ', el('em', { doc, text: 'K9 军犬' })),
      el('span', { doc, text: '每 80 秒充能 · 猎杀 40 秒' }), k9),
    keyLegend([{ keys: ['1', '–', '5'], label: '槽位' }, { keys: ['↑', '↓'], label: '选项' }, { keys: ['ENTER'], label: '装备' },
      { keys: ['C'], label: '配件 / 迷彩' }, { keys: ['F'], label: '设为主武器' }, { keys: ['R'], label: '重置' },
      { keys: ['ESC'], label: '返回' }], { doc }));

  function camoInfo(camo, status) {
    info.replaceChildren(div('ci-t', null, '等级 ' + camo.tier + ' · ' + camo.name), div('ci-n', null, camoName(camo.id)),
      div('ci-d', null, camo.desc), div('ci-p', null,
        div('xpbar', null, el('i', { doc, style: { transform: 'scaleX(' + status.t + ')' } })),
        div('ci-r', null, status.text),
        div('ci-r', null, el('b', { doc, className: status.done ? 'ok' : 'no', text: status.done ? '已解锁' : '未解锁' }),
          percent(status.t))));
  }

  // Hovering or focusing an option is a visual inspection only. An
  // unearned item can never enter the build returned by the bridge.
  let inspection = null, restoringFocus = false;
  function inspect(item, build, describe) {
    const show = () => {
      if (restoringFocus || menus.page !== 'gunsmith' || item.parentElement !== options || inspection === item) return;
      if (item.classList.contains('on')) return restore();
      describe?.();
      inspection = item;
      void runtime.gunsmithPreview?.render(gs.w, build, view);
    };
    item.addEventListener('pointerenter', show);
    item.addEventListener('focus', show);
  }
  function restore() {
    if (!inspection || menus.page !== 'gunsmith') return;
    inspection = null;
    const build = bridge.weaponBuild(gs.w);
    if (gs.mode === 'camo') {
      const camo = CAMO_CATALOG.find(c => c.id === build.camo);
      camoInfo(camo, finishStatus(bridge.readProfile(), gs.w, camo));
    }
    void runtime.gunsmithPreview?.render(gs.w, build, view);
  }
  options.addEventListener('pointerleave', restore);
  options.addEventListener('focusout', event => { if (!options.contains(event.relatedTarget)) restore(); });

  function camos(preset, progress, unlocked) {
    const items = CAMO_CATALOG.map(camo => {
      const status = progress.get(camo.id), active = camo.id === preset.build.camo;
      const show = () => camoInfo(camo, status);
      if (active) show();
      const item = button(status.done ? 'cm' : 'cm lock', 'gs-pick-' + camo.id, { id: camo.id },
        camoSwatch(doc, camo.id, 64, runtime.swatches),
        el('span', { doc, className: 'ck', text: '✓' }),
        !status.done && el('span', { doc, className: 'lk' }, icon(doc, 'lock')),
        !status.done && el('span', { doc, className: 'pc', text: percent(status.t) }),
        !status.done && el('span', { doc, className: 'pb' }, el('i', { doc, style: { width: percent(status.t) } })));
      item.setAttribute('aria-label', camoName(camo.id) + ' · ' + (status.done ? '已解锁' : status.text));
      inspect(item, { ...preset.build, camo: camo.id }, show);
      select(item, active);
      return item;
    });
    heading.replaceChildren(icon(doc, 'camo'), '武器迷彩', el('i', { doc, text: '已解锁 ' + unlocked + ' / ' + items.length }));
    return items;
  }

  function attachments(preset, choices) {
    const { weapon, build } = preset, { slot } = gs;
    const factory = standalonePreset(weapon, { ...build, [slot]: choices[slot][0] });
    const index = choices[slot].indexOf(build[slot]);
    heading.replaceChildren(icon(doc, slot), slotLabels[slot], el('i', { doc, text: (index + 1) + ' / ' + choices[slot].length }));
    return choices[slot].map(id => {
      const choice = standalonePreset(weapon, { ...build, [slot]: id });
      const item = button('opt', 'gs-pick-' + id, { id },
        div('on-n', null, label(slot, choice), el('span', { doc, className: 'eqd', text: '已装备' })),
        div('od', null, partNotes(slot, choice)),
        compareParts(doc, slot, choice, factory));
      inspect(item, choice.build);
      select(item, id === build[slot]);
      return item;
    });
  }

  menus._gsRender = () => {
    inspection = null;
    for (const animation of confirm.getAnimations?.() ?? []) animation.cancel();
    const weapon = WEAPON_BY_ID[gs.w], choices = WEAPON_ATTACHMENT_CHOICES[gs.w];
    const preset = standalonePreset(gs.w, bridge.weaponBuild(gs.w)), factory = standalonePreset(gs.w);
    const secondary = weapon.slot === 'secondary', equipped = secondary || runtime.ctx.settings.primary === gs.w;
    const camo = gs.mode === 'camo';
    for (const tab of tabs) {
      const id = tab.dataset.w;
      select(tab, id === gs.w);
      if (tab.childElementCount === 1) {
        const src = runtime.art?.line(id);
        if (src) tab.prepend(el('img', { doc, attrs: { src, alt: '' }, style: { width: '4rem' } }));
      }
    }
    select(parts, !camo);
    select(paint, camo);
    pill.style.transform = camo ? 'translateX(calc(100% + .4rem))' : 'none';
    stage.classList.toggle('camo', camo);
    if (!choices[gs.slot]?.length) gs.slot = 'optic';
    for (const { node, slot, value } of slots) {
      node.hidden = !choices[slot].length;
      node.disabled = camo || node.hidden;
      node.classList.toggle('mod', preset.build[slot] !== factory.build[slot]);
      select(node, slot === gs.slot);
      value.textContent = label(slot, preset);
    }
    info.hidden = !camo;
    options.className = camo ? 'camogrid' : '';
    const focused = doc.activeElement?.parentElement === options && doc.activeElement.dataset.id;
    const profile = bridge.readProfile(), stats = profile.weapons?.[gs.w];
    const progress = new Map(CAMO_CATALOG.map(c => [c.id, finishStatus(profile, gs.w, c)]));
    const unlocked = [...progress.values()].filter(status => status.done).length;
    const items = camo ? camos(preset, progress, unlocked) : attachments(preset, choices);
    options.replaceChildren(...items);
    // Restoring keyboard focus is part of the current draw, not a request
    // to preview the old owner's selection or render the same model twice.
    if (focused) {
      restoringFocus = true;
      try { items.find(item => item.dataset.id === focused)?.focus({ preventScroll: true }); }
      finally { restoringFocus = false; }
    }
    const cls = balance[gs.w].stats.cls;
    name.replaceChildren(el('span', { doc, text: cls }), el('b', { doc, text: weapon.name }),
      el('i', { doc, text: '拖动旋转 · 双击复位' }));
    const next = CAMO_CATALOG.find(c => !progress.get(c.id).done);
    const mastery = el('div', { doc, style: { marginTop: '2rem' } },
      div('sech', null, '武器精通', el('span', { doc, text: '迷彩 ' + unlocked + ' / ' + progress.size })),
      div('xpbar', null, el('i', { doc, style: { transform: 'scaleX(' + (next ? progress.get(next.id).t : 1) + ')' } })),
      div('pc-xp', null, '击杀 ' + (stats?.kills ?? 0) + ' · 爆头 ' + (stats?.headshots ?? 0),
        el('span', { doc, text: next ? '下一个 · ' + camoName(next.id) : '迷彩全部解锁', style: { color: 'var(--or2)' } })));
    right.replaceChildren(...statsPanel(doc, preset, factory, equipped, mastery));
    k9.textContent = runtime.devices?.keyBindings?.label('k9') ?? 'B';
    note.textContent = '配件和迷彩自动保存';
    equip.disabled = equipped;
    equip.textContent = secondary ? '已装备为副武器' : equipped ? '已装备为主武器' : '装备为主武器';
    reset.disabled = preset === factory;
    presenter?.render(profile);
    if (doc.body?.classList.contains('compact-menu') && menus.page === 'gunsmith')
      tabs.find(tab => tab.dataset.w === gs.w)?.scrollIntoView({ block: 'nearest', inline: 'center' });
    if (menus.page === 'gunsmith') void runtime.gunsmithPreview?.render(gs.w, preset.build, view);
  };

  menus._gsConfirm = message => {
    confirm.textContent = message;
    for (const animation of confirm.getAnimations?.() ?? []) animation.cancel();
    confirm.animate?.([{ opacity: 0 }, { opacity: 1, offset: .06 }, { opacity: 1, offset: .84 }, { opacity: 0 }], 2200);
  };
  function reject(message) {
    menus.cb.sound('error');
    menus._gsConfirm(message);
  }
  function save(patch, message) {
    const before = bridge.weaponBuild(gs.w);
    if (Object.keys(patch).every(key => before[key] === patch[key])) return;
    if (!bridge.saveBuild(gs.w, patch)) return reject('无法应用此配置');
    menus._gsRender();
    menus.cb.sound('confirm');
    menus._gsConfirm(message);
  }
  menus._gsPick = id => {
    const { w, slot, mode } = gs;
    if (mode === 'camo') {
      const camo = CAMO_CATALOG.find(entry => entry.id === id);
      if (!camo) return;
      const status = finishStatus(bridge.readProfile(), w, camo);
      camoInfo(camo, status);
      if (!status.done) return reject('迷彩未解锁 · ' + status.text);
      save({ camo: id }, '已装备 · ' + camoName(id));
    } else if (WEAPON_ATTACHMENT_CHOICES[w][slot].includes(id)) {
      if (presenter && !presenter.authorizeAttachment(id)) return;
      save({ [slot]: id }, '已改装 · ' + slotLabels[slot]);
    }
  };
  menus._gsEquip = () => {
    if (WEAPON_BY_ID[gs.w]?.slot !== 'primary') return;
    if (presenter && !presenter.authorizePrimary()) return;
    if (runtime.ctx.settings.primary === gs.w) return;
    if (!bridge.equip(gs.w)) return reject('武器暂不可用');
    menus._gsRender();
    menus.cb.sound('confirm');
    menus._gsConfirm('已装备 · ' + WEAPON_BY_ID[gs.w].short);
  };
  menus._gsWeapon = id => {
    if (!isKnownWeapon(id)) return;
    gs.w = id;
    menus._gsRender();
    left.scrollTop = 0;
  };
  menus._gsSlot = slot => {
    if (!ATTACHMENT_SLOTS.includes(slot) || !WEAPON_ATTACHMENT_CHOICES[gs.w][slot].length) return;
    gs.slot = slot;
    gs.mode = 'att';
    menus._gsRender();
    left.scrollTop = 0;
  };
  menus._gsBack = () => menus._gsSlot(gs.slot);
  menus._gsKey = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return false;
    if (event.repeat && ['KeyC', 'KeyF', 'KeyR'].includes(event.code)) return true;
    if (/^Digit[1-5]$/.test(event.code) || event.code === 'KeyC') {
      if (event.code === 'KeyC') router.act(gs.mode === 'att' ? 'gs-camo' : 'gs-att');
      else menus._gsSlot(ATTACHMENT_SLOTS[Number(event.code.at(-1)) - 1]);
      options.querySelector('.on')?.focus();
    }
    else if (event.code === 'KeyF') { if (!equip.disabled) menus._gsEquip(); }
    else if (event.code === 'KeyR') { if (!reset.disabled) router.act('gs-reset'); }
    else return false;
    event.preventDefault?.();
    return true;
  };
  router.registerPage('gunsmith', {
    onEnter(previous) {
      if (previous !== 'toy-unlock' && previous !== 'gunsmith') {
        Object.assign(gs, { w: runtime.ctx.settings.primary, mode: 'att', slot: 'optic' });
        left.scrollTop = 0;
      }
      menus._gsRender();
    },
    onLeave() { inspection = null; runtime.gunsmithPreview?.clear(); },
  });
  router.registerHorizontal('gunsmith', (active, step) => {
    if (active === view) return false;
    const index = tabs.findIndex(tab => tab.dataset.w === gs.w);
    const tab = tabs[(index + tabs.length + step) % tabs.length];
    menus._gsWeapon(tab.dataset.w);
    tab.focus({ preventScroll: true });
    tab.scrollIntoView({ block: 'nearest', inline: 'center' });
    return true;
  });
  router.registerPrefix('gs-weapon-', id => menus._gsWeapon(id), { sound: 'click' });
  router.registerPrefix('gs-slot-', slot => menus._gsSlot(slot), { sound: 'click' });
  router.registerPrefix('gs-pick-', id => menus._gsPick(id));
  router.registerActions({
    'gs-att': () => menus._gsBack(),
    'gs-camo': () => { gs.mode = 'camo'; menus._gsRender(); left.scrollTop = 0; },
    'gs-equip': () => menus._gsEquip(),
    'gs-reset': () => {
      const factory = standalonePreset(gs.w).build;
      const patch = Object.fromEntries(Object.entries(factory).filter(([, id]) => id));
      save(patch, '已恢复原厂配置');
    },
  });
}
