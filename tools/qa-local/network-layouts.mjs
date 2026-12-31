// Start tools/qa-local separately. Run all four layouts, or use
// node tools/qa-local/network-layouts.mjs --size=667x320
// Add --engine to start on the independent home page and forbid dist/game.js.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { configureGraphics } from './browser.mjs';

const { values } = parseArgs({ options: { size: { type: 'string' }, engine: { type: 'boolean', default: false } } });
const { engine } = values;
const selected = values.size ?? process.env.SINGLE_SIZE;
const sizes = ['1120x630', '1024x768', '844x390', '667x320'];
assert.ok(!selected || sizes.includes(selected), 'Choose --size=' + sizes.join(' or --size='));
const origin = 'http://127.0.0.1:18095';
const url = origin + (engine ? '/?runtime=engine' : '/?online=engine') + '&transport=webrtc';
const out = '.local/integration/network-layouts-' + Date.now();
const report = { url, engine, layouts: [], errors: [], blocked: [], legacyRequests: 0 };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');

function legacyBundle(target) {
  // Both the unversioned dev path and /assets/<version>/dist/game.js may be requested.
  return /\/dist\/game\.js$/i.test(decodeURIComponent(target.pathname));
}

function setup({ origin, label }) {
  if (location.origin !== origin) return;
  Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const cloud = {};
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: '本机验收' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async value => { Object.assign(cloud, value); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [], submitScore: async () => {},
    navigate: async () => {},
  };
  window.WebTransport = window.WebSocket = undefined;
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(config) {
      if (config?.iceServers?.length) throw Error('External ICE disabled');
      super(config);
    }
    setRemoteDescription(answer) {
      const candidates = answer.sdp.match(/^a=candidate:.+$/gm) ?? [];
      if (!candidates.length || candidates.some(line => line.split(/\s+/).slice(4, 6).join(':') !== '127.0.0.1:18469'))
        throw Error('Expected local WebRTC');
      return super.setRemoteDescription(answer);
    }
  };
  const qa = window.qa = {
    stats: () => document.querySelector('#online-room')?.matchStats?.(),
    onPage: name => !!document.querySelector('#ui #pg-' + name + '.on:not([inert])')
      ?.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    inGame: () => !document.querySelector('#ui').checkVisibility() &&
      document.querySelector('#training-layer:not([hidden])')?.checkVisibility(),
    starts: 0, welcomes: 0,
  };
  // Subscribe once to the real room. A render adapter may replay its events.
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    if (event.type === 'event' && event.detail?.type === 'welcome' && this.writer && this.transport) {
      EventTarget.prototype.dispatchEvent = dispatch;
      qa.net = this;
      this.addEventListener('event', ({ detail: e }) => {
        if (e.type === 'room') qa.room = e;
        if (e.type === 'round-start') qa.starts++;
        if (e.type === 'welcome') qa.welcomes++;
      });
    }
    return dispatch.call(this, event);
  };
}

// Keep failures useful even if startup stopped before the room was attached.
// Do not log account or reconnect information from the connection.
function diagnostics() {
  const q = window.qa, s = q?.stats();
  return {
    runtime: document.documentElement.dataset.runtime,
    page: document.querySelector('#ui .page.on')?.id,
    room: q?.room?.room, phase: q?.room?.phase, round: q?.room?.round,
    stage: s?.stage, tick: s?.tick, frames: s?.frames, ammo: s?.me?.ammo,
    transport: q?.net?.metrics.transport, connected: !!q?.net?.writer,
    starts: q?.starts, welcomes: q?.welcomes,
    startup: document.querySelector('#startup-error:not([hidden])')?.textContent,
    online: document.querySelector('#online-error:not([hidden])')?.textContent,
    loading: document.querySelector('#match-loading:not([hidden]) [role="status"]')?.textContent,
  };
}

// Mixed Chinese and Latin text can generate several rectangles on one
// baseline. Count vertically distinct lines and check the actual glyphs.
function inspectSeats() {
  const roster = document.querySelector('#online-teams');
  const states = [...roster.querySelectorAll('.online-member > span:last-child')];
  const table = roster.getBoundingClientRect();
  const range = document.createRange(), issues = [];
  const visible = node => node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const inside = (r, box) => r.left >= box.left - 1 && r.right <= box.right + 1 &&
    r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  const overlaps = (a, b) => Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 &&
    Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1;
  const glyphs = node => {
    if (!node) return [];
    range.selectNodeContents(node);
    return [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
  };
  // checkVisibility alone also passes for fully clipped scroll children.
  const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  for (let p = roster; p; p = p.parentElement) {
    const css = getComputedStyle(p), rect = p.getBoundingClientRect();
    if (css.display === 'contents') continue;
    if (p === roster || css.overflowX !== 'visible') {
      clip.left = Math.max(clip.left, rect.left + p.clientLeft);
      clip.right = Math.min(clip.right, rect.left + p.clientLeft + p.clientWidth);
    }
    if (p === roster || css.overflowY !== 'visible') {
      clip.top = Math.max(clip.top, rect.top + p.clientTop);
      clip.bottom = Math.min(clip.bottom, rect.top + p.clientTop + p.clientHeight);
    }
  }
  let inView = 0, hosts = 0;
  const teams = [0, 1].map(id => roster.querySelectorAll('section.t' + id + ' .online-member').length);
  if (teams.some(count => count !== 5)) issues.push({ teams });
  const legend = document.querySelector('#online-roster .sech span:last-child');
  const expected = qa.room.phase === 'lobby' ? '真人优先 · 自动补位' : '击杀 / 死亡';
  if (!visible(legend) || legend.textContent !== expected) issues.push({ legend: legend?.textContent, expected });
  if (roster.scrollTop || roster.scrollLeft) issues.push({ scrolled: [roster.scrollLeft, roster.scrollTop] });
  for (const [index, state] of states.entries()) {
    const member = state.parentElement, cell = member.children[1];
    const name = cell.querySelector('b') ?? cell.firstChild, role = cell.querySelector('small');
    const rects = glyphs(state), names = glyphs(name), roles = visible(role) ? glyphs(role) : [];
    const box = state.getBoundingClientRect(), row = member.getBoundingClientRect();
    const team = state.closest('section').getBoundingClientRect();
    const lines = [];
    for (const r of rects) {
      const mid = (r.top + r.bottom) / 2;
      if (!lines.some(l => mid >= l.top && mid <= l.bottom)) lines.push(r);
    }
    const overflow = state.scrollWidth > state.clientWidth + 1 || rects.some(r =>
      r.left < Math.max(box.left, row.left, team.left, table.left) - 1 ||
      r.right > Math.min(box.right, row.right, team.right, table.right) + 1 ||
      r.top < row.top - 1 || r.bottom > row.bottom + 1);
    if (lines.length !== 1 || overflow || !visible(state))
      issues.push({ seat: index + 1, text: state.textContent, lines: lines.length, overflow, width: box.width });
    const clipped = !inside(row, clip) || !visible(cell) || !visible(state) || !rects.length || !names.length ||
      (name.nodeType === Node.ELEMENT_NODE && !visible(name)) ||
      [...names, ...roles, ...rects].some(r => !inside(r, row) || !inside(r, team) || !inside(r, clip) ||
        !member.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)));
    if (!clipped) inView++;
    const overlap = [...names, ...roles].some(r => rects.some(s => overlaps(r, s))) ||
      names.some(r => roles.some(s => overlaps(r, s)));
    if (clipped || overlap) issues.push({ seat: index + 1, name: name?.textContent, clipped, overlap });
    if (!clipped && roles.length && role.textContent === '房主') hosts++;
  }
  if (hosts !== 1) issues.push({ visibleHostLabels: hosts });
  return { seats: states.length, teams, inView, hosts, ready: states.filter(s => s.textContent.includes('就绪')).length, issues };
}

// Read the server roster, live counters and painted pause board in one task.
// The menu refreshes every 500 ms while the simulation continues to run.
async function inspectPauseBoard(roomId) {
  const all = (root, selector) => [...root.querySelectorAll(selector)];
  const text = (root, selector) => root.querySelector(selector)?.textContent.trim();
  const visible = node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    node.getBoundingClientRect().height > 0;
  const paths = svg => svg && all(svg, 'path').map(p => p.getAttribute('d')?.replace(/[\s,]+/g, '')).join('|');
  const deadline = performance.now() + 2500;
  let sample;
  do {
    const room = qa.room, live = qa.stats(), page = document.querySelector('#pg-pause');
    const board = page.querySelector('#p-board-in'), score = page.querySelector('#p-score');
    const issues = [], check = (pass, message) => { if (!pass) issues.push(message); };
    const me = room.players.find(p => p.id === qa.net.id);
    const members = new Map([live.me, ...live.players].map(p => [p.id, p]));
    const heading = text(page, '.kicker');
    check(room.room === roomId && room.round === live.round && room.phase === 'live' &&
      live.map === 'killhouse' && live.mode === 'tdm' && live.stage === 'paused', 'wrong room, round or phase');
    check(heading === room.modeName + ' · ' + room.mapName && !board.querySelector('.bd-h'), 'stale map heading');
    check(me?.team === live.me.team && String(me?.team) === document.body.dataset.teamView, 'wrong team perspective');
    check(room.players.length === 10 && members.size === 10 && room.players.every(p => members.get(p.id)?.team === p.team),
      'snapshot does not match room seats');
    const shown = visible(board);
    // The independent client shows the table even on a 320px-high phone.
    // Only a native layout without the training layer may collapse it.
    check(shown || (!document.querySelector('#training-layer') && matchMedia('(max-height: 375px)').matches),
      'hidden pause table');
    check(all(board, '.tbl').length === 1 && all(board, '.tbl > *').length === 2 &&
      all(board, '.rw:not(.hd)').length === 10 && all(board, '.rw.me').length === 1, 'duplicate or missing rows');
    const icons = all(score, 'svg.emblem');
    check(icons.length === 2 && icons.every(visible) && paths(icons[0]) !== paths(icons[1]) &&
      all(score, 'b').length === 2 && all(board, 'svg.emblem').length === 2,
      'missing or duplicated team emblems');
    const teams = ['先锋', '余烬'].map((name, team) => {
      const cls = 't' + team, group = all(board, '.tbl > *')[team];
      if (!group?.classList.contains(cls)) { issues.push('missing or misplaced ' + cls); return null; }
      const icon = group.querySelector('.th svg.emblem');
      check(icons[team]?.classList.contains(cls) && icon?.classList.contains(cls) && paths(icon) &&
        paths(icon) === paths(icons[team]) && (!shown || visible(icon)), cls + ' emblem');
      check(text(group, '.th b') === name && text(group, '.th em') === String(live.scores[team]) &&
        text(score, 'b.' + cls) === String(live.scores[team]), cls + ' heading or score');
      check(all(group, '.rw.hd').length === 1 && !!group.querySelector('.rw.hd .srt svg.ic'), cls + ' score header');
      const expected = room.players.filter(p => p.team === team)
        .map(p => ({ ...members.get(p.id), label: p.id === qa.net.id ? '你' : p.name }))
        .sort((a, b) => b.score - a.score || b.kills - a.kills);
      const rows = all(group, '.rw:not(.hd)');
      check(rows.length === 5 && expected.length === 5, cls + ' team size');
      const names = rows.map((row, index) => {
        const cells = all(row, ':scope > span').map(cell => cell.textContent.trim());
        const p = expected[index], mine = p?.id === qa.net.id, style = getComputedStyle(row);
        check(!shown || visible(row), cls + ' invisible row ' + index);
        check(row.classList.contains('me') === mine && (!mine || style.backgroundImage !== 'none' || style.boxShadow !== 'none'),
          cls + ' highlight ' + index);
        if (p) {
          const values = [index + 1, p.label, p.score, p.kills, p.deaths, (p.kills / (p.deaths || 1)).toFixed(2)].map(String);
          check(cells.length === values.length && values.every((v, i) => cells[i] === v),
            cls + ' expected ' + values.join('/') + ', got ' + cells.join('/'));
        }
        return cells[1];
      });
      return { team, name, names, score: live.scores[team] };
    });
    sample = { heading, round: live.round, tick: live.tick, team: me?.team, shown, teams, issues };
    if (!issues.length) return sample;
    await new Promise(resolve => setTimeout(resolve, 75));
  } while (performance.now() < deadline);
  return sample;
}

async function run(size) {
  const [width, height] = size.split('x').map(Number);
  const touch = size !== '1120x630';
  const item = { size, touch, buttons: {}, images: [], problems: [], legacyRequests: 0 };
  report.layouts.push(item);
  const tablet = size === '1024x768';
  const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch,
    userAgent: tablet ? 'Mozilla/5.0 (Linux; Android 13; Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' +
      browser.version() + ' Safari/537.36' : undefined,
    reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const wait = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout, polling: 50 });
  const press = selector => page.locator(selector)[touch ? 'tap' : 'click']();
  const photo = async stage => {
    const path = size + '-' + stage + '.jpg';
    await page.screenshot({ path: out + '/' + path, quality: 76, scale: 'css' });
    item.images.push(path);
  };
  async function settle(menu) {
    await menu.evaluate(async node => {
      await new Promise(requestAnimationFrame);
      const finite = node.getAnimations({ subtree: true }).filter(a =>
        a.playState === 'running' && a.effect.getComputedTiming().endTime < 1600);
      await Promise.allSettled(finite.map(a => a.finished));
    });
  }
  async function buttons(stage, root, required, disabled = []) {
    const menu = page.locator(root);
    await settle(menu);
    // The original .vnav remains in the DOM underneath the responsive dock.
    // Settings and rankings move to the header, #loadcard is the armory,
    // and the difficulty radios live in training. Check each visible entry.
    const selectors = required.map(act => '[data-act="' + act + '"]');
    if (stage === 'home') selectors.push('.mw-top-nav button', '.vnav [data-act]', '#loadcard');
    if (stage === 'pause') selectors.push('.vnav [data-act]');
    if (stage === 'training') selectors.push('#training-difficulty-tabs [role=radio]');
    const candidates = menu.locator(selectors.join(','));
    const entries = await candidates.evaluateAll(nodes => nodes.flatMap((node, i) => {
      if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
      const action = node.dataset.act || node.getAttribute('aria-controls') || 'difficulty';
      const label = node.id || (action === 'difficulty' ? 'difficulty-' + node.textContent : action);
      return [{ i, action, label }];
    }));
    for (const act of required) {
      if (!entries.some(entry => entry.action === act)) item.problems.push(stage + '/' + act + ' has no visible entry');
    }
    item.buttons[stage] = entries.map(entry => entry.label);
    for (const { i, label: act } of entries) {
      const button = candidates.nth(i);
      try {
        await button.evaluate(n => n.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }), null, { timeout: 3000 });
        assert.equal(await button.isDisabled(), disabled.includes(act), act + ' disabled state');
        if (!disabled.includes(act)) await button[touch ? 'tap' : 'click']({ trial: true, timeout: 3000 });
        const reachable = await button.evaluate(n => {
          const r = n.getBoundingClientRect();
          if (n.id === 'online-team-a' || n.id === 'online-team-b') {
            const range = document.createRange();
            range.selectNodeContents(n);
            const text = range.getBoundingClientRect();
            if (!text.width || !text.height || text.left < r.left - 1 || text.right > r.right + 1 ||
                text.top < r.top - 1 || text.bottom > r.bottom + 1 ||
                r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) return false;
          }
          return n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
            n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
        if (!reachable) item.problems.push(stage + '/' + act + ' is covered after scrolling');
      } catch (error) {
        item.problems.push(stage + '/' + act + ' ' + error.message.split('\n')[0]);
      }
    }
    await menu.evaluate(n => {
      for (const el of [n, ...n.querySelectorAll('.vnav,.online-commands,.online-squad,#online-teams')])
        el.scrollTo({ top: 0, behavior: 'instant' });
    });
  }
  // The real room contains one human and nine replaceable bots. Measure both
  // buttons, including the current team and the locked pair during combat.
  async function roomButtons(stage, team) {
    const active = stage === 'activeRoom';
    const teams = ['online-team-a', 'online-team-b'];
    const required = ['online-back', active ? 'online-resume' : 'online-next', 'online-gunsmith', 'online-leave', ...teams];
    await buttons(stage, '#pg-online', required, active ? teams : [teams[team]]);
    assert.equal(await page.evaluate(() => qa.room.players.find(p => p.id === qa.net.id)?.team), team);
    assert.deepEqual(await page.locator('.online-team-actions button').allTextContents(),
      team === 0 ? ['已在先锋', '加入余烬'] : ['加入先锋', '已在余烬']);
  }
  async function checkRuntime() {
    const state = await page.evaluate(() => ({
      runtime: document.documentElement.dataset.runtime,
      legacyGlobals: ['GH', 'GHBoot', 'GHProgress', 'GHWeaponChallenges', 'GHToyAccess'].filter(key => key in window),
      stats: typeof document.querySelector('#online-room')?.matchStats === 'function',
    }));
    assert.equal(state.runtime, engine ? 'engine' : 'legacy');
    assert.equal(state.stats, true, 'The network match adapter is missing');
    if (engine) {
      assert.deepEqual(state.legacyGlobals, [], 'The independent client exposed legacy state');
      assert.equal(item.legacyRequests, 0, 'The independent client requested dist/game.js');
    }
    return state.runtime;
  }
  const paused = () => wait(() => qa.stats()?.stage === 'paused' && qa.onPage('pause') &&
    document.querySelector('#training-layer')?.hidden && !document.pointerLockElement &&
    document.querySelectorAll('#p-board-in .rw:not(.hd)').length === 10);
  const pause = async () => {
    if (touch) await press('#training-layer #pause');
    else await page.keyboard.press('p');
    await paused();
  };
  const viewRoom = async () => {
    await press('#pg-pause [data-act=online]');
    await wait(id => qa.onPage('online') && qa.room.room === id && qa.room.phase === 'live' &&
      qa.stats()?.stage === 'paused' && !document.querySelector('#online-resume').disabled, item.room.id);
  };
  try {
    // Count even requests that fail or follow redirects, including preloads.
    context.on('request', request => {
      if (legacyBundle(new URL(request.url()))) {
        item.legacyRequests++;
        report.legacyRequests++;
      }
    });
    await context.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === origin && (!engine || !legacyBundle(target))) return route.continue();
      report.blocked.push({ size, origin: target.origin, path: target.pathname });
      return route.abort();
    });
    await context.routeWebSocket('**/*', socket => {
      report.blocked.push({ size, origin: new URL(socket.url()).origin });
      return socket.close();
    });
    page.on('pageerror', e => report.errors.push(size + ' ' + e.message));
    await page.addInitScript(configureGraphics);
    await page.addInitScript(setup, { origin, label: 'LMNO'[sizes.indexOf(size)] });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await wait(() => {
      if (document.querySelector('#startup-error')?.hidden === false) throw Error('Game startup failed');
      if (window.firstMenuReady === false) throw Error('The first menu frame exposed an unfinished lobby');
      return window.firstMenuReady && qa.onPage('main') && !!document.querySelector('#online-map');
    }, null, 90000);
    assert.equal(page.url(), url);
    item.runtime = await checkRuntime();
    item.device = await page.evaluate(() => document.body.dataset.menuDevice);
    if (tablet) assert.equal(item.device, 'tablet');
    await buttons('home', '#pg-main', ['online', 'training', 'gunsmith', 'settings', 'toy-ranks', 'mastery']);
    await press('#pg-main [data-act=training]:visible');
    await page.locator('#training-difficulty-tabs [role=radio]:enabled').first().waitFor({ state: 'visible' });
    await buttons('training', '#pg-training', ['training-back', 'training-start', 'difficulty']);
    await press('#pg-training [data-act=training-back]');
    await press('#pg-main [data-act=online]:visible');
    await press('#online-map [data-map=killhouse]');
    await buttons('hall', '#pg-online', ['online-back', 'online-create', 'online-quick', 'online-refresh', 'online-gunsmith']);
    await press('#online-create');
    await wait(() => qa.onPage('online') && qa.room?.phase === 'lobby' && qa.stats()?.stage === 'lobby' &&
      !document.querySelector('#online-room').hidden && !document.querySelector('#online-next').disabled &&
      document.querySelector('#match-loading').hidden, null, 90000);
    // Check the untouched viewport before any button trial can scroll it.
    await settle(page.locator('#pg-online'));
    item.initialRoster = await page.evaluate(inspectSeats);
    if (item.initialRoster.inView !== 10 || item.initialRoster.issues.length)
      item.problems.push({ initialRoster: item.initialRoster });
    await roomButtons('room', 0);
    await photo('room');
    item.room = await page.evaluate(() => ({ id: qa.room.room, phase: qa.room.phase, transport: qa.net.metrics.transport,
      host: qa.room.host === qa.net.id, seats: qa.room.players.length, bots: qa.room.players.filter(p => p.bot).length,
      starts: qa.starts, active: !document.querySelector('#training-layer').hidden }));
    assert.ok(item.room.id);
    assert.deepEqual(item.room, { id: item.room.id, phase: 'lobby', transport: 'webrtc', host: true,
      seats: 10, bots: 9, starts: 0, active: false });
    item.roster = await page.evaluate(inspectSeats);
    if (item.roster.seats !== 10 || item.roster.ready !== 9 || item.roster.issues.length)
      item.problems.push('Waiting roster has missing, wrapped or overflowing text');
    // Verify both directions and keep the tablet on team 1 for the pause board.
    for (const team of tablet ? [1] : [1, 0]) {
      await press(team ? '#online-team-b' : '#online-team-a');
      await wait(id => qa.room.players.find(p => p.id === qa.net.id)?.team === id &&
        document.querySelector('#pg-online').dataset.teamView === String(id), team);
      await roomButtons('switched-' + team, team);
      const switched = await page.evaluate(inspectSeats);
      if (switched.seats !== 10 || switched.ready !== 9 || switched.inView !== 10 || switched.issues.length)
        item.problems.push({ team, switched });
    }
    await press('#online-next');
    await wait(id => {
      const s = qa.stats();
      return qa.room?.room === id && s?.stage === 'playing' && s.phase === 'live' && qa.inGame() &&
        s.map === 'killhouse' && s.me?.alive && s.frames > 1 && document.querySelector('#match-loading').hidden;
    }, item.room.id, 90000);
    assert.equal(await page.evaluate(() => qa.stats().device), touch ? 'touch' : 'keyboard');
    await pause();
    await buttons('pause', '#pg-pause', ['resume', 'gunsmith', 'settings', 'online', 'toy-ranks', 'quit']);
    item.board = await page.evaluate(inspectPauseBoard, item.room.id);
    if (item.board.issues.length) item.problems.push({ board: item.board.issues });
    if (tablet) assert.equal(item.board.team, 1);
    await photo('pause');
    await viewRoom();
    await roomButtons('activeRoom', tablet ? 1 : 0);
    const active = item.activeRoster = await page.evaluate(inspectSeats);
    if (active.seats !== 10 || active.issues.length) item.problems.push({ active });
    await photo('active-room');
    // Back must restore the pause page without leaving the room. Returning to
    // combat on the next visit must advance the same round, not start another.
    await press('#pg-online [data-act=online-back]');
    await paused();
    await viewRoom();
    const prior = await page.evaluate(() => {
      const s = qa.stats();
      return { tick: s.tick, frames: s.frames };
    });
    await press('#online-resume');
    await wait(({ tick, frames }) => {
      const s = qa.stats();
      return qa.inGame() && s?.stage === 'playing' && s.tick > tick && s.frames > frames;
    }, prior);
    item.resumed = await page.evaluate(() => ({
      id: qa.room.room, round: qa.stats().round, transport: qa.net.metrics.transport,
      starts: qa.starts, welcomes: qa.welcomes,
    }));
    assert.deepEqual(item.resumed, { id: item.room.id, round: item.board.round, transport: 'webrtc', starts: 1, welcomes: 1 });
    await pause();
    await settle(page.locator('#pg-pause'));
    item.reopened = await page.evaluate(inspectPauseBoard, item.room.id);
    if (item.reopened.issues.length) item.problems.push({ reopened: item.reopened.issues });
    assert.equal(item.reopened.round, item.board.round);
    assert.equal(item.reopened.team, item.board.team);
    assert.ok(item.reopened.tick > item.board.tick);
    await photo('pause-reopened');
    await press('#pg-pause [data-act=quit]');
    await press('#pg-pause [data-act=quit]');
    await wait(() => qa.onPage('main') && qa.stats()?.stage === 'idle' && !qa.net.writer &&
      !document.querySelector('#training-layer') && !document.pointerLockElement &&
      !document.body.classList.contains('online-session') && document.querySelector('#match-loading').hidden);
    await checkRuntime();
    item.returned = true;
  } catch (error) {
    item.problems.push(error.message.slice(0, 360));
    item.diagnostics = await page.evaluate(diagnostics).catch(error => ({ error: String(error) }));
    await photo('failure').catch(() => {});
  } finally {
    await context.close();
    await save();
    console.log(size, item.problems.length ? JSON.stringify(item.problems) : 'passed');
  }
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir(out, { recursive: true });
console.log(out);
const browser = await chromium.launch({
  headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  for (const size of selected ? [selected] : sizes) await run(size);
  report.ok = !report.errors.length && !report.blocked.length && (!engine || !report.legacyRequests) &&
    report.layouts.every(item => item.returned && !item.problems.length);
  assert.ok(report.ok, 'Layout failures in ' + out + '/report.json');
} finally {
  await browser.close();
  await save();
}
