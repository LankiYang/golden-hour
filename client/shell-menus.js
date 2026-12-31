import { difficultyLabel } from './online-lobby.js';
import { saveShellSettings } from './shell-settings.js';
import { teamTraining } from './training-modes.js';
import { createMainRefresh, createMenuNavigation } from './ui/menu-router.js';
import { el, keyLegend, navButton, sectionHeader } from './ui/primitives.js';
import { svgNode } from './ui/rank-emblem.js';
import { mountReport } from './ui/report-view.js';
import { focusReportPage } from './ui/report-tabs.js';
import { advanceReportClock, clearReportPage, reportRunning } from './report-clock.js';

// Pause and report tables clone the two HUD badges. Keep the team ID on
// the SVG itself so a perspective change can recolor every copy with CSS.
function installBadges(doc) {
  const marks = [
    'M6 9h4l2 6 2-6h4l-5 11h-2z',
    'M12 6c0 5-5 6-4 10l-2-2c0 3 2 5 5 5l1-4 1 4c5-1 6-6 3-9l-1 3z',
  ];
  for (const [team, d] of marks.entries()) {
    const holder = doc.getElementById(team ? 'embB' : 'embA');
    if (!holder || holder.firstElementChild) continue;
    const badge = svgNode(doc, 'svg', { class: 'emblem t' + team, viewBox: '0 0 24 24', 'aria-hidden': true });
    badge.append(
      svgNode(doc, 'path', { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8,
        d: team ? 'M12 1 22 7v10l-10 6-10-6V7z' : 'M12 1 22 5c0 10-3 15-10 18C5 20 2 15 2 5z' }),
      svgNode(doc, 'path', { d, fill: 'currentColor' }));
    holder.append(badge);
  }
}

function primaryPages(doc, menus) {
  const nav = (act, label, hint, options) => navButton({ doc, act, label, hint, ...options });
  const legend = last => keyLegend([
    { keys: ['↑', '↓'], label: '导航' }, { keys: ['ENTER'], label: '选择' }, last,
  ], { doc });
  const difficulty = nav('difficulty', '难度');
  const tier = el('span', { doc, id: 'diffv', 'aria-live': 'polite' });
  const arrow = (text, dir) => el('span', { doc, text, className: 'arr', dataset: { dir }, 'aria-hidden': true });
  difficulty.append(el('em', { doc }, arrow('‹', -1), tier, arrow('›', 1)));
  const loadcard = el('div', { doc, id: 'loadcard', dataset: { act: 'gunsmith', nav: '' } });
  const main = menus._page('main');
  main.append(
    el('div', { doc, className: 'lockup' },
      el('div', { doc, className: 'kicker', text: 'TACTICAL OPS' }),
      el('h1', { doc }, 'GOLDEN', el('span', { doc, text: 'HOUR' })),
      el('div', { doc, className: 'mode', text: '团队死斗 · 热点争夺 · 单人训练' })),
    el('nav', { doc, className: 'vnav' },
      nav('deploy', '部署', '›', { primary: true }), nav('gunsmith', '枪匠', '配件 · 迷彩'),
      difficulty, nav('settings', '设置', '操作 · 音频 · 画面')),
    loadcard, el('div', { doc, id: 'pcard' }), el('div', { doc, id: 'mastery' }),
    legend({ keys: ['←', '→'], label: '调整' }), el('div', { doc, className: 'ver', text: 'GOLDEN HOUR 1.0' }));

  // Slot configuration moves these elements and replaces deploy with online.
  // Header utilities and mastery rows own their clicks in the lobby installers.
  main.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if (menus.page !== 'main' || !button || button.disabled || button.hidden ||
        button.closest('.mw-top-nav, #mastery')) return;
    menus._act(button.dataset.act, Number(event.target.dataset.dir) || 1);
  });

  const resume = nav('resume', '继续', '›', { primary: true });
  const quit = nav('quit', '退出到主菜单', '', { danger: true });
  menus._page('pause').append(
    el('div', { doc, className: 'lockup' },
      el('div', { doc, className: 'kicker', text: '团队死斗' }),
      el('h1', { doc, text: '已暂停' }), el('div', { doc, className: 'p-score', id: 'p-score' })),
    el('nav', { doc, className: 'vnav' },
      resume, nav('gunsmith', '枪匠', '下次重生生效 ›'), nav('settings', '设置'), quit),
    el('div', { doc, id: 'p-board', className: 'e-col' },
      sectionHeader({ doc, title: '记分板', meta: '先到 40 分' }), el('div', { doc, id: 'p-board-in' })),
    legend({ keys: ['ESC'], label: '继续' }));
  // Pause uses the same focus highlight for mouse and keyboard selection.
  menus.pages.pause.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse') return;
    const button = event.target.closest('.nv');
    if (!button || button === doc.activeElement || button.disabled) return;
    button.focus({ preventScroll: true });
    menus.cb.sound('hover');
  });
  return { tier, resume, quit };
}

function step(items, current, delta) {
  const index = items.indexOf(current);
  return items[index < 0 ? 0 : (index + items.length + delta) % items.length];
}

function initialButton(page) {
  return page.querySelector('.vnav .primary:enabled') ?? page.querySelector('[data-nav]:not([hidden]):enabled');
}

function menuKey(menus, doc, event) {
  const page = menus.pages[menus.page], active = doc.activeElement;
  const { code } = event;
  if (!page) return;
  if (code === 'Escape') {
    event.preventDefault();
    if (!event.repeat) menus.back();
    return;
  }
  // Native buttons activate on Enter. If a refresh removed the focused
  // control, restore focus instead of firing a different action by accident.
  if (code === 'Enter' && active === doc.body) {
    event.preventDefault();
    return initialButton(page)?.focus({ preventScroll: true });
  }
  if (menus.page === 'gunsmith' && menus._gsKey?.(event)) return event.preventDefault();
  const tabs = code === 'KeyQ' || code === 'KeyE';
  const vertical = ['ArrowUp', 'KeyW', 'ArrowDown', 'KeyS'].includes(code);
  const horizontal = code === 'ArrowLeft' || code === 'ArrowRight';
  if (horizontal && active?.dataset?.act === 'difficulty') {
    event.preventDefault();
    return menus._act('difficulty', code === 'ArrowLeft' ? -1 : 1);
  }
  if (!tabs && !vertical && !(horizontal && menus.page === 'end')) return;
  const items = [...page.querySelectorAll(tabs ? '.tab' : 'button, a[href], [data-nav]')].filter(node =>
    !node.disabled && !node.closest('[hidden], .gs-stage.camo .slot') && node.getClientRects().length);
  const current = tabs ? items.find(node => node.classList.contains('on')) : active;
  const next = step(items, current, ['ArrowUp', 'KeyW', 'ArrowLeft', 'KeyQ'].includes(code) ? -1 : 1);
  if (!next) return;
  event.preventDefault();
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (tabs) next.click();
  else menus.cb.sound('hover');
}

// Share the original #ui, page elements, callbacks and router with all
// installers. The bootstrap reveal owns #ui.hidden until the first frame.
export function createShellMenus(runtime, { doc = document } = {}) {
  const { ctx } = runtime, root = doc.getElementById('ui');
  const pages = Object.create(null);
  let quitTimer, frame, last;
  const win = doc.defaultView;
  let session, reportOptions;
  const main = createMainRefresh(() => {
    tier.textContent = difficultyLabel(ctx.settings.difficulty);
    menus._refreshProfile?.();
  });
  const action = (name, fallback) => () => {
    if (!session?.[name]) return fallback();
    const result = session[name]();
    return result === false ? fallback() : result;
  };
  const menus = {
    root, pages, page: null, hud: ctx.hud,
    bindSession(actions) { session = actions; },
    cb: {
      sound: name => ctx.audio?.ui?.(name),
      onResume: action('onResume', () => runtime.game.resume?.()),
      onAgain: action('onAgain', () => runtime.game.again?.()),
      onQuit: action('onQuit', () => ctx.hud.show('menu')),
    },
    _page(id, html) {
      if (!pages[id]) {
        const page = pages[id] = el('section', { doc, className: 'page', id: 'pg-' + id });
        page.inert = true;
        root.append(page);
      }
      // The touch-layout installer supplies its own static editor markup.
      if (html) pages[id].innerHTML = html;
      return pages[id];
    },
    onMainRefresh: main.observe,
    _refreshMain: main.refresh,
    _refreshPause() {
      // Match adapters own the projected roster and scores. A refresh must
      // leave them intact when navigating back from settings or the room.
      if (menus.page === 'pause' && !pages.pause.contains(doc.activeElement))
        resume.focus({ preventScroll: true });
    },
    show(screen) {
      // Route an exit through go so open editors also get their onLeave.
      menus.go(screen === 'menu' ? 'main' : screen === 'paused' ? 'pause' : screen);
    },
    go: (id, force) => router.go(id, { force }),
    back: () => router.back(),
    _hide: () => router.go(null),
    _key: event => router.key(event),
    _act: (name, direction) => router.act(name, direction),
    bindReports(options) { reportOptions = options; },
    onReportReady: showReport,
    buildEnd(...args) {
      const reports = reportOptions?.reports;
      return reports ? reports.show(menus, args, renderEnd) : renderEnd(args);
    },
    dispose() {
      doc.removeEventListener('keydown', key);
      menus.show(null);
      for (const page of Object.values(pages)) page.remove();
    },
  };
  installBadges(doc);
  const { tier, resume, quit } = primaryPages(doc, menus);
  const router = menus._router = createMenuNavigation(menus, {
    present, hide, back,
    key: event => menuKey(menus, doc, event),
    inSubpage: page => page === 'gunsmith' && menus.gs?.mode === 'camo',
  });
  for (const id of ['pause', 'end', 'settings', 'gunsmith'])
    router.registerPage(id, { element: menus._page(id) });

  function present(id, force) {
    if (id == null) return hide();
    const page = pages[id];
    if (!page) throw Error('Unknown menu page: ' + id);
    const changed = menus.page !== id;
    if (changed) closePage();
    if (id === 'main' || id === 'pause' || id === 'end') router.clearReturn();
    menus.page = id;
    root.dataset.bg = id === 'main' || id === 'online' ? 'menu' : id === 'gunsmith' ? 'dark' : 'dim';
    root.classList.remove('hidden');
    page.inert = false;
    page.classList.add('on');
    if (id === 'main') menus._refreshMain();
    if (id === 'pause') menus._refreshPause();
    if (id === 'end') {
      if (changed) showReport();
    } else if (!root.hidden && (changed || force)) initialButton(page)?.focus({ preventScroll: true });
  }
  function back() {
    if (menus.page === 'gunsmith' && menus.gs?.mode === 'camo') return menus._gsBack();
    if (menus.page === 'pause') return router.act('resume');
    if (menus.page === 'end') return router.act('tomenu');
    if (menus.page === 'main') {
      const drawer = pages.main.querySelector('[aria-controls="mastery"][aria-expanded="true"]');
      drawer?.click();
      drawer?.focus({ preventScroll: true });
    } else if (menus.page) menus.go(runtime.game.state === 'paused' ? 'pause' : 'main');
  }
  function renderEnd([outcome, match, award, stat]) {
    const name = reportOptions?.trainingMap?.();
    mountReport(menus, { outcome, match, award, stat, primary: ctx.settings.primary, swatches: runtime.swatches,
      profile: award && runtime.progressBridge?.readProfile(),
      heading: name ? '单人训练 · ' + name : pages.pause.querySelector('.kicker').textContent });
  }
  // Hosted matches mount before showing the page. A replacement result can
  // also arrive while the page is already visible and the old clock stopped.
  function showReport() {
    if (menus.page !== 'end') return;
    focusReportPage(pages.end);
    if (frame != null) win.cancelAnimationFrame(frame);
    last = win.performance.now();
    frame = reportRunning(pages.end) ? win.requestAnimationFrame(animateReport) : null;
  }
  function animateReport(now) {
    frame = null;
    if (menus.page !== 'end') return;
    // A presentation timestamp can predate the call that opened the page.
    const elapsed = Math.max(0, now - last);
    last += elapsed;
    advanceReportClock(pages.end, elapsed / 1000);
    if (menus.page === 'end' && reportRunning(pages.end)) frame = win.requestAnimationFrame(animateReport);
  }
  function disarm() {
    clearTimeout(quitTimer);
    quitTimer = null;
    delete quit.dataset.armed;
    quit.querySelector('b').textContent = '退出到主菜单';
  }
  function closePage() {
    const current = pages[menus.page];
    if (!current) return;
    if (quitTimer != null) disarm();
    if (frame != null) win.cancelAnimationFrame(frame);
    frame = last = null;
    if (current === pages.end) clearReportPage(current);
    current.inert = true;
    current.classList.remove('on');
  }
  function hide() {
    closePage();
    router.clearReturn();
    menus.page = null;
    root.classList.add('hidden');
  }
  function key(event) {
    if (!menus.page || root.hidden || event.defaultPrevented || event.isComposing ||
        event.altKey || event.metaKey || event.ctrlKey ||
        (event.target !== doc.body && !root.contains(event.target))) return;
    if (event.code !== 'Escape') {
      // Leave horizontal adjustment to native sliders and text entry to the
      // browser. Vertical movement and Q/E still work from a settings range.
      if (event.target.type === 'range') {
        if (!['ArrowUp', 'ArrowDown', 'KeyQ', 'KeyE'].includes(event.code)) return;
      } else if (event.target.closest('input, textarea, select, [contenteditable=true]')) return;
    }
    if (event.repeat && ['Enter', 'Space'].includes(event.code)) return event.preventDefault();
    menus._key(event);
  }
  doc.addEventListener('keydown', key);
  router.registerActions({
    back: router.back,
    settings: () => router.go('settings', { returnTo: menus.page }),
    gunsmith: () => router.go('gunsmith', { returnTo: menus.page }),
    difficulty(delta = 1) {
      const values = teamTraining.difficulties;
      const difficulty = step(values, ctx.settings.difficulty, delta);
      saveShellSettings(ctx.settings, { difficulty });
      tier.textContent = difficultyLabel(ctx.settings.difficulty);
    },
    resume: () => menus.page === 'pause' && !resume.disabled && menus.cb.onResume(),
    again: () => menus.page === 'end' && menus.cb.onAgain(),
    tomenu: () => menus.page === 'end' && menus.cb.onQuit(),
    quit() {
      if (menus.page !== 'pause') return;
      if (quitTimer != null) {
        disarm();
        return menus.cb.onQuit();
      }
      quit.dataset.armed = '';
      quit.querySelector('b').textContent = '再按一次确认放弃';
      quitTimer = setTimeout(disarm, 2500);
    },
  }, { sound: 'click' });
  return menus;
}
