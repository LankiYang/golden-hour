import { DEFAULT_PRIMARY_WEAPON, PRIMARY_WEAPON_IDS } from './weapon-catalog.js';
import { teamTraining } from './training-modes.js';
import { requestFullscreenElement } from './screen-orientation.js';
import { el, keyLegend, topBar } from './ui/primitives.js';
import { svgNode } from './ui/rank-emblem.js';
import { contextDiagnostics } from './webgl-context.js';

const gameKey = 'golden-hour-settings-v1', hudKey = 'golden-hour-hud-v1';
const stores = new WeakMap();
const tabs = { controls: '操作', mouse: '鼠标与视角', audio: '音频', graphics: '画面', interface: '界面' };
const colors = { white: '#fff', cyan: '#5cf4ff', lime: '#acff45', amber: '#ffbc35' };
const percent = value => Math.round(value * 100) + '%';
const volume = value => Math.round(value * 100);
const toggle = [[false, '关'], [true, '开']];
const effect = [['off', '关闭'], ['on', '开启']];

function fieldsFor({ mobile = false, defaultRenderScale = .85 } = {}) {
  function range(key, label, initial, min, max, step, format, description) {
    return { key, label, initial, min, max, step, format, description };
  }
  function choice(key, label, initial, options, description) {
    return { key, label, initial, options, description };
  }
  const lo = mobile ? .4 : .5, hi = mobile ? 1 : 1.25;
  const scale = Number.isFinite(defaultRenderScale) ? Math.min(hi, Math.max(lo, defaultRenderScale)) : .85;
  return {
    mouse: [
      range('sens', '鼠标灵敏度', 1, .2, 3, .05, value => value.toFixed(2), '降低灵敏度方便微调瞄准，提高灵敏度可以更快地转身。'),
      range('adsSens', '开镜灵敏度倍率', .9, .4, 1.5, .05, value => value.toFixed(2) + '×', '在鼠标灵敏度的基础上单独调整开镜后的转向速度。'),
      choice('invertY', '垂直视角反转', false, toggle, '开启后，向前推鼠标时视角向下。'),
      range('fov', '视场角', 100, 80, 120, 1, value => value + '°', '水平视场角越大，两侧能看到的范围越广，远处的目标也越小。'),
    ],
    audio: [
      range('master', '主音量', .8, 0, 1, .01, volume, '控制游戏内所有声音的音量。'),
      range('sfx', '音效音量', 1, 0, 1, .01, volume, '调整武器、脚步、击中目标和菜单操作的声音。'),
      range('music', '音乐音量', .6, 0, 1, .01, volume, '调整大厅配乐的音量。'),
    ],
    graphics: [
      choice('quality', '特效质量', 'auto',
        [['auto', '自动'], ['low', '低'], ['medium', '中'], ['high', '高'], ['ultra', '极高']],
        '自动模式会根据设备选择特效档位。如果画面卡顿，可以手动调低。'),
      range('renderScale', '渲染分辨率', scale, lo, hi, .05, percent,
        '降低渲染分辨率可以提升帧率，画面细节会减少。菜单清晰度不受影响。'),
      choice('antialias', '抗锯齿', 'auto', [['auto', '自动'], ['enhanced', '增强'], ['off', '关闭']],
        '刷新页面后生效。增强模式请求浏览器平滑物体边缘，实际效果取决于设备支持。'),
      choice('filmGrain', '胶片颗粒', 'off', effect, '在中档及以上画质的对局中叠加细微颗粒。关闭可以减轻显卡负担。'),
      choice('adsEdgeBlur', '瞄准边缘模糊', 'off', effect, '在高或极高画质下，开镜时柔化画面边缘，保持瞄准区域清晰。'),
      choice('motionBlur', '动态模糊', 'off', [['off', '关'], ['low', '低'], ['high', '高']],
        '在中档及以上画质下，快速转向时沿镜头运动方向添加模糊。静止时保持清晰。'),
      choice('fullscreen', '全屏', false, toggle, '使用浏览器全屏显示游戏。按 Esc 可退出全屏。'),
    ],
    interface: [
      choice('minimap', '小地图', 'rotate', [['rotate', '旋转'], ['fixed', '北向上'], ['off', '关']],
        '旋转模式下，箭头始终指向上方。北向上模式下，地图方向固定，箭头随视角转动。'),
      choice('xhair', '准星颜色', 'white', [['white', '白色'], ['cyan', '青色'], ['lime', '绿色'], ['amber', '琥珀色']],
        '选择腰射时的准星颜色，开镜后仍使用瞄具自带的标记。'),
      range('hudScale', 'HUD 缩放', 1, .8, 1.2, .05, percent, '调整生命值与弹药数字的大小，触屏按键布局保持不变。'),
      choice('hints', '操作提示', true, toggle, '显示瞄准和射击提示及按键名称。'),
    ],
  };
}

function read(storage, key) {
  const raw = storage?.getItem(key);
  if (raw == null) return {};
  const value = JSON.parse(raw);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function valid(field, value) {
  if (field.options) return field.options.some(([option]) => option === value) ? value : undefined;
  if (Number.isFinite(value)) return Math.max(field.min, Math.min(field.max, value));
}

// Apply the same render migrations on load and on the first edit. The editor
// re-reads the latest disk version instead of replaying a stale in-memory copy.
function migrate(saved, mobile, scale) {
  if (saved.renderVersion >= 4) return saved;
  const next = { ...saved, renderVersion: 4 };
  if (!saved.renderVersion) {
    next.quality ??= 'auto';
    next.motionBlur ??= 'off';
  }
  if (!(saved.renderVersion >= 3) && next.antialias === 'enhanced') next.antialias = 'auto';
  if ((mobile && !(saved.renderVersion >= 2)) || (next.quality ?? 'auto') === 'auto') next.renderScale = scale;
  return next;
}

// Loading is read-only. The account bridge can later replace primary in memory
// without making that account's weapon the next local guest's weapon.
export function createShellSettings({ storage, policy = {}, defaultRenderScale = policy.defaultRenderScale } = {}) {
  const groups = fieldsFor({ ...policy, defaultRenderScale:
    typeof defaultRenderScale === 'function' ? defaultRenderScale() : defaultRenderScale });
  const fields = new Map(Object.values(groups).flat().filter(field => field.key !== 'fullscreen')
    .map(field => [field.key, field]));
  fields.set('difficulty', { initial: teamTraining.defaultDifficulty, options: teamTraining.difficulties.map(value => [value]) });
  const upgrade = value => migrate(value, policy.mobile, fields.get('renderScale').initial);
  const hudKeys = new Set(groups.interface.map(field => field.key));
  let saved, hud;
  try {
    if (storage === undefined) storage = globalThis.localStorage;
    saved = read(storage, gameKey);
  } catch { /* Storage is optional, including when the getter itself throws. */ }
  try { hud = read(storage, hudKey); } catch { /* Independent of the game settings. */ }
  const settings = { ...upgrade(saved ?? {}) };
  for (const [name, field] of fields)
    settings[name] = valid(field, hudKeys.has(name) ? hud?.[name] : settings[name]) ?? field.initial;
  settings.primary = PRIMARY_WEAPON_IDS.includes(saved?.primary) ? saved.primary : DEFAULT_PRIMARY_WEAPON;
  // Mirror the bounded mobile boot without replacing the saved desktop preset.
  if (policy.mobile) settings.quality = 'auto';
  stores.set(settings, { storage, fields, groups, upgrade, hudKeys });
  return settings;
}

// Never serialize the live settings object. Another tab or the guest loadout
// store may have changed an unrelated field since this page opened.
export function saveShellSettings(settings, patch) {
  const store = stores.get(settings);
  if (!store) return false;
  const changes = new Map();
  for (const [name, value] of Object.entries(patch)) {
    const field = store.fields.get(name);
    if (!field) continue;
    const next = valid(field, value);
    if (next === undefined) continue;
    const key = store.hudKeys.has(name) ? hudKey : gameKey;
    if (!changes.has(key)) changes.set(key, {});
    changes.get(key)[name] = settings[name] = next;
  }
  if (!store.storage || !changes.size) return false;
  let success = true;
  for (const [key, delta] of changes) {
    try {
      const saved = read(store.storage, key);
      if (!saved) { success = false; continue; }
      const base = key === gameKey ? store.upgrade(saved) : saved;
      store.storage.setItem(key, JSON.stringify({ ...base, ...delta }));
    } catch { success = false; }
  }
  return success;
}

const tabIcons = {
  controls: 'M2 5h20v14H2zM5 9h2m2 0h2m2 0h2m2 0h2M5 12h2m2 0h2m2 0h2m2 0h2M8 15h8',
  mouse: 'M6 9a6 6 0 1 1 12 0v6a6 6 0 1 1-12 0ZM12 6v4',
  audio: 'M3 9h4l5-5v16l-5-5H3ZM15 8q4 4 0 8M18 5q7 7 0 14',
  graphics: 'M2 4h20v13H2ZM12 17v3m-5 0h10',
  interface: 'M2 4h20v16H2ZM5 8h4m6 0h4M5 16h6m4 0h4M10 12h4m-2-2v4',
};

function tabButton(doc, tab) {
  const icon = svgNode(doc, 'svg', { class: 'ic', viewBox: '0 0 24 24', 'aria-hidden': true });
  icon.append(svgNode(doc, 'path', { d: tabIcons[tab], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }));
  return el('button', { doc, type: 'button', className: 'tab', dataset: { tab, nav: '' },
    id: 'st-tab-' + tab, role: 'tab', 'aria-controls': 'st-panel-' + tab }, icon, tabs[tab]);
}

function sidePanel(doc, settings) {
  const title = el('h4', { doc }), detail = el('p', { doc });
  const extra = el('div', { doc }), status = el('p', { doc, role: 'status' });
  const node = el('aside', { doc, className: 'st-side' }, title, detail, extra, status);
  function describe(field) {
    title.textContent = field.label;
    detail.textContent = field.description;
    extra.replaceChildren();
    if (field.key === 'xhair') {
      const cross = el('div', { doc, id: 'cross-prev' },
        ['t', 'b', 'l', 'r'].map(className => el('i', { doc, className })), el('u', { doc }));
      cross.style.setProperty('--xc', colors[settings.xhair]);
      extra.append(el('div', { doc, className: 'xh-prev', 'aria-hidden': true }, cross));
    } else if (field.key === 'quality') {
      const levels = ['按设备性能选择起始档位。', '减少阴影开销，优先保持流畅。',
        '平衡场景细节与帧率。', '提高阴影更新频率，部分场景显示反射。', '提高反射和阴影更新频率，对显卡要求更高。'];
      extra.append(el('div', { doc, className: 'ql' }, field.options.map(([value, label], i) => {
        const className = settings.quality === value ? 'on' : '';
        return [el('b', { doc, className, text: label }), el('span', { doc, className, text: levels[i] })];
      })));
    }
  }
  return { node, describe, status };
}

function graphicsStatus(doc, runtime, panel) {
  const status = el('p', { doc, className: 'gh-device', style: { overflowWrap: 'anywhere' } });
  panel.append(status);
  if (runtime.diagnostics?.report) {
    const copy = el('button', { doc, type: 'button', className: 'btn gh-copy-diagnostics',
      text: '复制故障诊断', dataset: { nav: '' } });
    copy.addEventListener('click', async () => {
      try {
        await doc.defaultView.navigator.clipboard.writeText(JSON.stringify(runtime.diagnostics.report(), null, 2));
        copy.textContent = '已复制，可随问题反馈';
      } catch { copy.textContent = '复制失败，请允许剪贴板访问后重试'; }
    });
    panel.append(copy);
  }
  return () => {
    const { gfx } = runtime, canvas = gfx?.renderer?.domElement;
    if (!canvas) return;
    const device = contextDiagnostics(canvas);
    const level = { low: '低', medium: '中', high: '高', ultra: '极高' }[gfx.quality];
    status.textContent = ['当前特效 ' + level, '渲染分辨率 ' + percent(gfx._renderScale),
      device?.renderer].filter(Boolean).join(' · ');
  };
}

function mountField(doc, field, rowIndex, side, update) {
  const id = 'st-' + field.key;
  const label = el('label', { doc, text: field.label, id: id + '-label', attrs: { for: field.options ? null : id } });
  const row = el('div', { doc, className: 'row', dataset: { row: rowIndex } }, label);
  const describe = () => side.describe(field);
  row.addEventListener('pointerenter', describe);
  row.addEventListener('focusin', describe);
  if (!field.options) {
    const { min, max, step } = field;
    const input = el('input', { doc, id, type: 'range', attrs: { min, max, step }, dataset: { nav: '' } });
    const output = el('output', { doc, attrs: { for: id } });
    row.append(input, output);
    input.addEventListener('input', () => update(field, Number(input.value)));
    return { row, render(value) {
      input.value = value;
      output.textContent = field.format(value);
      input.style.setProperty('--p', percent((value - min) / (max - min)));
    } };
  }
  const pill = el('i', { doc, className: 'pill' });
  const buttons = field.options.map(([value, text], o) => el('button', {
    doc, type: 'button', text, dataset: { o, nav: '' }, on: { click: () => update(field, value) },
  }));
  row.append(el('div', { doc, className: 'seg', role: 'group', 'aria-labelledby': label.id }, pill, buttons));
  return { row, render(value) {
    for (const [i, button] of buttons.entries()) {
      const on = field.options[i][0] === value;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
      if (on) {
        pill.style.width = button.offsetWidth + 'px';
        pill.style.transform = 'translateX(' + button.offsetLeft + 'px)';
      }
    }
  } };
}

function applyHudSettings(overlay, settings) {
  overlay.querySelector('#radar').dataset.minimap = settings.minimap;
  overlay.style.setProperty('--hip-color', colors[settings.xhair]);
  overlay.style.setProperty('--readout-scale', settings.hudScale === 1 ? 'none' : String(settings.hudScale));
  overlay.toggleAttribute('data-hide-hints', !settings.hints);
}

// The lobby and unfiltered rounds never load the shader module. A release
// or a second pause can overtake its first import, so check the owner again.
function configureFilters(runtime, surface) {
  const { settings } = runtime.ctx, { quality } = runtime.gfx;
  const enabled = quality !== 'low' && (settings.filmGrain === 'on' || settings.motionBlur !== 'off' ||
    (settings.adsEdgeBlur === 'on' && (quality === 'high' || quality === 'ultra')));
  if (!enabled) {
    surface.filters?.dispose();
    surface.filters = null;
    return;
  }
  if (surface.filters) return;
  const pending = surface.filters = { draw() {}, dispose() {} };
  import('./shell-filters.js').then(({ createShellFilters }) => {
    if (surface.filters === pending) surface.filters = createShellFilters(runtime.three, surface.gfx, settings);
  }).catch(error => {
    if (surface.filters === pending) surface.filters = null;
    runtime.diagnostics?.record('filter-load', error.name);
  });
}

// Install before startGame adds its input/gyro/key-binding controls. Never
// rebuild a panel on navigation: those installers own the live control nodes.
export function installShellSettings(runtime, { doc = document } = {}) {
  const { settings } = runtime.ctx, menus = runtime.menus ?? runtime.ctx.hud.menus;
  const page = menus.pages.settings, router = menus._router;
  const { groups } = stores.get(settings);
  const header = topBar({ doc, title: '设置', backAct: 'back' });
  header.firstElementChild.append(el('kbd', { doc, text: 'ESC' }));
  const bar = el('div', { doc, className: 'tabs', role: 'tablist', 'aria-label': '设置分类' });
  header.append(bar, el('div', { doc, className: 'tb-keys' }, el('kbd', { doc, text: 'Q' }), el('kbd', { doc, text: 'E' })));
  const body = el('div', { doc, className: 'st-body' });
  const legend = keyLegend([
    { keys: ['↑', '↓'], label: '导航' }, { keys: ['←', '→'], label: '调整' },
    { keys: ['Q', 'E'], label: '切换标签' }, { keys: ['ESC'], label: '返回' },
  ], { doc });
  page.replaceChildren(header, body, legend);
  const sections = new Map(), renderers = new Map();
  const fullscreen = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement);
  const refresh = () => {
    for (const field of groups[current] ?? []) renderers.get(field.key)(field.key === 'fullscreen' ? fullscreen() : settings[field.key]);
    sections.get(current).refreshStatus?.();
  };
  let current = 'controls';
  async function change(tab, field, value) {
    const side = sections.get(tab).side;
    if (field.key === 'fullscreen') {
      let changed = fullscreen() === value;
      try {
        if (!changed && value) changed = (await requestFullscreenElement(doc)).entered;
        else if (!changed) {
          await (doc.exitFullscreen ?? doc.webkitExitFullscreen).call(doc);
          changed = true;
        }
      } catch { /* The browser can deny an exit as well as an entry. */ }
      side.status.textContent = changed ? '' : '浏览器未允许切换全屏。';
      renderers.get(field.key)(fullscreen());
      return;
    }
    const saved = saveShellSettings(settings, { [field.key]: value });
    if (field.key === 'quality') runtime.gfx.setQuality(settings.quality);
    if (field.key === 'renderScale') runtime.gfx.setRenderScale(settings.renderScale);
    if (tab === 'audio') {
      const { master, sfx, music } = settings;
      runtime.ctx.audio?.setVolumes?.({ master, sfx, music });
    }
    side.status.textContent = saved ? '' : '浏览器未能保存设置，重新打开后需再次调整。';
    side.describe(field);
    renderers.get(field.key)(settings[field.key]);
    sections.get(tab).refreshStatus?.();
  }
  function select(tab) {
    if (!sections.has(tab)) return;
    current = tab;
    for (const [name, { button, panel }] of sections) {
      const active = tab === name;
      button.classList.toggle('on', active);
      button.setAttribute('aria-selected', String(active));
      panel.classList.toggle('on', active);
      panel.hidden = !active;
    }
    refresh();
  }
  for (const tab of Object.keys(tabs)) {
    const button = tabButton(doc, tab);
    button.addEventListener('click', () => {
      menus.cb.sound('click');
      select(tab);
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    const panel = el('section', { doc, className: 'st-panel', dataset: { tab },
      role: 'tabpanel', id: 'st-panel-' + tab, 'aria-labelledby': button.id });
    bar.append(button);
    body.append(panel);
    const section = { button, panel };
    sections.set(tab, section);
    if (tab === 'controls') {
      panel.append(el('div', { doc, className: 'binds' }));
      continue;
    }
    const rows = el('div', { doc, className: 'st-rows' });
    const side = section.side = sidePanel(doc, settings);
    if (tab === 'graphics') section.refreshStatus = graphicsStatus(doc, runtime, side.node);
    panel.append(rows, side.node);
    for (const [i, field] of groups[tab].entries()) {
      const { row, render } = mountField(doc, field, tab + ':' + i, side,
        (item, value) => change(tab, item, value));
      rows.append(row);
      renderers.set(field.key, render);
    }
    side.describe(groups[tab][0]);
  }
  select(current);
  menus._tab = select;
  runtime.applyHudSettings = (overlay, surface) => {
    applyHudSettings(overlay, settings);
    if (surface) configureFilters(runtime, surface);
  };
  router.registerHorizontal('settings', (active, direction) => {
    const container = active?.closest('.tabs, .seg');
    if (!container) return false;
    const items = [...container.querySelectorAll('button')];
    const next = items[(items.indexOf(active) + direction + items.length) % items.length];
    next.focus();
    next.click();
    return true;
  });
  const observer = new doc.defaultView.ResizeObserver(refresh);
  router.registerPage('settings', {
    onEnter() {
      refresh();
      observer.observe(body);
      doc.addEventListener('fullscreenchange', refresh);
      doc.addEventListener('webkitfullscreenchange', refresh);
    },
    onLeave() {
      observer.disconnect();
      doc.removeEventListener('fullscreenchange', refresh);
      doc.removeEventListener('webkitfullscreenchange', refresh);
    },
  });
  return page;
}
