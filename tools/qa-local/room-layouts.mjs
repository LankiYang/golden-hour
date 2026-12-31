// Start tools/qa-local -cordon-field separately. This exercises the real menu,
// catalog and room event path with local layout samples, not a network match.
// node tools/qa-local/room-layouts.mjs [--size=568x320]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { configureGraphics, readRoomDiagnostics, waitForMenu } from './browser.mjs';

const devices = {
  phone: ['568x320', '667x320', '844x390'],
  tablet: ['1024x768'],
  desktop: ['1120x630', '1280x720'],
};
const selected = parseArgs({ options: { size: { type: 'string' } } }).values.size ?? process.env.SINGLE_SIZE;
assert.ok(!selected || Object.values(devices).flat().includes(selected), 'Unknown viewport');
const origin = 'http://127.0.0.1:18095';
const url = origin + '/?online=engine';
const out = '.local/integration/room-layouts-' + Date.now();
const report = { url, source: 'local room events', layouts: [], errors: [], blocked: [] };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
const viewport = size => {
  const [width, height] = size.split('x').map(Number);
  return { width, height };
};

function setup(origin) {
  if (location.origin !== origin) return;
  Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const cloud = {};
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: '名单验收', toyOpenId: 'toid_v1_k01_' + 'V'.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async values => { Object.assign(cloud, values); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [], submitScore: async () => {},
    navigate: async () => {},
  };
  window.WebSocket = window.WebTransport = window.RTCPeerConnection = undefined;
}

async function prepareSamples() {
  // Capture the existing session on the ordinary Create action, before any
  // transport opens. No duplicate lobby, custom markup or style overrides.
  const src = document.querySelector('link[href$="client/bootstrap.js"]');
  const { RoomSession } = await import(new URL('room-session.js', src.href).href);
  let session;
  const join = RoomSession.prototype.join;
  RoomSession.prototype.join = function() { session = this; };
  try { document.querySelector('#online-create').click(); }
  finally { RoomSession.prototype.join = join; }
  if (!session) throw Error('Create did not reach RoomSession');
  const catalog = await session.ui.catalog();
  const modes = {};
  for (const [id, mapId] of [['tdm', 'killhouse'], ['cordon', 'cordon-field']]) {
    const map = catalog.maps.find(m => m.id === mapId && m.modes.includes(id));
    const mode = catalog.modes.find(m => m.id === id);
    if (!map || !mode) throw Error('Missing ' + id + ' in local catalog. Start tools/qa-local -cordon-field');
    modes[id] = { mapId, mapName: map.name, modeId: id, modeName: mode.name, modeAdapter: mode.clientAdapter };
  }
  // Only mount the lobby. Consume periodic pings in memory and keep the
  // combat renderer inactive so an "over" sample cannot settle a real match.
  session.phase = 'joined';
  session.net.id = 1;
  session.net.writer = { write: async () => {} };
  session.net.metrics.transport = 'webrtc';
  session.scene.ready = true;
  session.scene.update = room => { session.scene.room = room; };
  window.qa = { session, modes };
}

async function updateRoom({ count = 10, host = 1, offline = [], bots = [], swapped = false, over = false, round = 1 }) {
  const coop = count <= 4, mode = qa.modes[coop ? 'cordon' : 'tdm'];
  const players = Array.from({ length: count }, (_, i) => ({
    id: i + 1, team: coop ? 0 : (i + Number(swapped)) % 2,
    bot: bots.includes(i + 1), connected: !offline.includes(i + 1),
    // Cover both the server's 20-code-point limit and overlong UI input.
    name: String(i + 1).padStart(2, '0') + (i % 2 ? '夜航观测员W'.repeat(3) : '远征North'.repeat(10)),
    kills: over ? 13 - i : 0, deaths: over ? 10 + i : 0,
  }));
  const room = {
    ...mode, type: 'room', room: mode.modeId, host, players, round, difficulty: 'normal',
    phase: over ? 'over' : 'lobby', teamCount: coop ? 1 : 2, teamSize: coop ? 4 : 5,
    capacity: coop ? 4 : 10, scores: over ? [40, 28] : [0, 0], winner: 0,
    modeState: coop && over ? { result: '行动结束' } : undefined,
  };
  qa.session.net.emit('event', room);
  if (qa.session.room !== room) throw Error('Room update was ignored');
  await document.fonts.ready;
  await new Promise(requestAnimationFrame);
  const animations = document.querySelector('#pg-online').getAnimations({ subtree: true });
  await Promise.allSettled(animations.filter(a => a.playState === 'running' &&
    a.effect.getComputedTiming().endTime < 1600).map(a => a.finished));
  await new Promise(requestAnimationFrame);
}

function inspect() {
  const room = qa.session.room, coop = room.modeId === 'cordon', over = room.phase === 'over';
  const root = document.querySelector('#pg-online'), $ = s => root.querySelector(s);
  const table = $('#online-teams'), teams = [...table.children];
  const issues = [], check = (ok, message) => { if (!ok) issues.push(message); };
  const visible = el => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const box = el => el.getBoundingClientRect();
  const inside = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 &&
    a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  const overlaps = (a, b) => Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 &&
    Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1;
  // Never call scrollIntoView or a Playwright trial click. A visible computed
  // style and a hittable center can still hide half a row in a scroll pane.
  function inView(el) {
    if (!visible(el)) return false;
    const r = box(el);
    if (!r.width || !r.height || !inside(r, { left: 0, top: 0, right: innerWidth, bottom: innerHeight })) return false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (style.display === 'contents' || style.display === 'inline') continue;
      const b = box(p), x = b.left + p.clientLeft, y = b.top + p.clientTop;
      if (style.overflowX !== 'visible' && (r.left < x - 1 || r.right > x + p.clientWidth + 1)) return false;
      if (style.overflowY !== 'visible' && (r.top < y - 1 || r.bottom > y + p.clientHeight + 1)) return false;
    }
    return [.15, .5, .85].every(f => el.contains(document.elementFromPoint(r.left + f * r.width, r.top + r.height / 2)));
  }
  const range = document.createRange();
  function textFits(el, parent, useLineBox = false) {
    if (!inView(el)) return false;
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter(r => r.width && r.height);
    // A mixed-script line may yield more than one glyph rectangle.
    // Team scores have line-height:1. The range includes font leading
    // outside that line, so check the actual line box against its header.
    const field = box(el), area = box(parent);
    return rects.length && inside(field, area) && rects.every(r => (useLineBox || inside(r, area)) &&
      r.left >= field.left - 1 && r.right <= field.right + 1 &&
      Math.abs(r.top + r.height / 2 - rects[0].top - rects[0].height / 2) < r.height / 2);
  }

  const rows = [...table.querySelectorAll('.online-member')], bounds = [];
  let shown = 0, ellipses = 0, hosts = 0;
  check(teams.length === room.teamCount && rows.length === room.players.length, 'wrong team or seat count');
  check(!table.scrollTop && !table.scrollLeft && table.scrollHeight <= table.clientHeight + 1 &&
    table.scrollWidth <= table.clientWidth + 1, 'roster requires scrolling');
  check(!$('.online-squad').scrollTop && !root.scrollTop, 'roster parent scrolled');
  check($('.online-mode').textContent.includes(room.modeName), 'wrong mode');
  check($('#online-phase').textContent === (over ? '对局战绩' : '编队准备'), 'stale phase');
  const legend = $('#online-roster .sech span:last-child');
  check(legend.textContent === (over ? '击杀 / 死亡' : coop ? '最多四人合作' : '真人优先 · 自动补位') &&
    textFits(legend, $('#online-roster')) && !overlaps(box(legend), box($('#online-phase'))), 'stale or clipped roster legend');
  check(!!visible($('#online-result')) === over, 'stale result visibility');
  if (over) check(textFits($('#online-result'), $('#online-roster')) &&
    $('#online-result').textContent === (coop ? '行动结束' : '任务完成 · 胜利'), 'result clipped or stale');
  for (const [team, section] of teams.entries()) {
    const expected = room.players.filter(p => p.team === team);
    const members = [...section.querySelectorAll('.online-member')], header = section.querySelector('.th');
    const title = header.querySelector('b'), score = header.querySelector('em');
    check(section.classList.contains('t' + team) && members.length === expected.length, 'team ' + team + ' seats');
    check(title.textContent === (coop ? '抗感染小队' : ['先锋', '余烬'][team]) &&
      score.textContent === (over ? String(room.scores[team]) : expected.length + ' / ' + room.teamSize) &&
      textFits(title, header, true) && textFits(score, header, true) &&
      !overlaps(box(title), box(score)), 'team ' + team + ' header');
    for (const [i, row] of members.entries()) {
      const p = expected[i];
      if (!p) continue;
      const [num, cell, state] = row.children, name = cell.querySelector('b'), role = cell.querySelector('small');
      const host = p.id === room.host, self = p.id === qa.session.net.id, id = 'seat ' + p.id + ' ';
      const display = p.name + (self ? '（你）' : '');
      const status = over ? p.kills + ' / ' + p.deaths : p.bot ? '人机 · 就绪' :
        p.connected ? '在线' : coop ? '已断线' : '人机代打';
      if (inView(row) && inside(box(row), box(table)) && inside(box(row), box(section))) shown++;
      else issues.push(id + 'row clipped');
      check(row.classList.contains('me') === self && row.classList.contains('room-host') === host, id + 'markers');
      check(name.textContent === display && name.title === display && inView(name) &&
        inside(box(name), box(row)) && box(name).width >= 2 * parseFloat(getComputedStyle(name).fontSize), id + 'name');
      if (name.scrollWidth > name.clientWidth + 1) {
        ellipses++;
        const css = getComputedStyle(name);
        check(css.whiteSpace === 'nowrap' && css.textOverflow === 'ellipsis' &&
          ['hidden', 'clip'].includes(css.overflowX), id + 'missing ellipsis');
      }
      check(role.textContent === (host ? '房主' : p.bot ? '自动补位' : '真人干员'), id + 'role');
      if (host && visible(role)) hosts++;
      if (host || visible(role)) check(textFits(role, row), id + 'role clipped');
      check(state.textContent === status && textFits(state, row), id + 'status ' + status);
      const fields = [num, name, state, ...(visible(role) ? [role] : [])].map(box);
      check(!fields.some((a, n) => fields.slice(n + 1).some(b => overlaps(a, b))), id + 'fields overlap');
      bounds.push(box(row));
    }
  }
  check(shown === room.players.length && hosts === 1, 'missing visible row or host');
  if (!coop) check(ellipses > 0, 'long names did not exercise ellipsis');
  const actions = ['back', 'gunsmith', 'leave'];
  const teamButtons = [];
  if (room.host === qa.session.net.id) actions.push('next');
  if (!coop) actions.push('team-a', 'team-b');
  for (const act of ['back', 'gunsmith', 'leave', 'next', 'team-a', 'team-b', 'resume']) {
    const button = $('[data-act="online-' + act + '"]');
    if (!actions.includes(act)) { check(!visible(button), 'unexpected action ' + act); continue; }
    check(inView(button), 'unreachable ' + act);
    if (act === 'team-a' || act === 'team-b') {
      const team = act === 'team-a' ? 0 : 1, name = ['先锋', '余烬'][team];
      const seats = room.players.filter(p => p.team === team);
      const ours = seats.some(p => p.id === qa.session.net.id);
      const available = !ours && (seats.length < room.teamSize || seats.some(p => p.bot));
      const label = ours ? '已在' + name : available ? '加入' + name : name + '已满';
      check(button.getAttribute('aria-current') === (ours ? 'true' : null), 'incorrect membership for ' + act);
      check(button.disabled === !available && button.textContent === label && textFits(button, button),
        'incorrect state or clipped team action ' + act);
      teamButtons.push({ label: button.textContent, disabled: button.disabled });
    } else check(!button.disabled, 'disabled ' + act);
    bounds.push(box(button));
  }
  const next = over ? '再来一局' : '开始对局';
  check($('#online-status').textContent.includes(actions.includes('next') ? next : '等待房主开始对局'), 'wrong instruction');
  if (actions.includes('next')) check($('#online-next b').textContent === next, 'wrong next action');
  check(!bounds.some((a, n) => bounds.slice(n + 1).some(b => overlaps(a, b))), 'rows or actions overlap');
  return { shown, hosts, host: room.host, ellipses, actions, teamButtons, issues };
}

const cases = {
  full: {},
  transfer: { host: 10, offline: [3, 6] },
  replaceBot: { bots: [2] },
  switched: { swapped: true, host: 10, bots: [2] },
  rematch: { over: true },
  guestResult: { over: true, host: 10 },
  reset: { round: 2 },
  solo: { count: 1 },
  pair: { count: 2, host: 2 },
  trio: { count: 3, offline: [2] },
  squad: { count: 4, host: 4, offline: [2] },
  squadResult: { count: 4, over: true },
  reduced: { count: 1, round: 2 },
};

async function run(device, sizes) {
  const touch = device !== 'desktop';
  const userAgent = touch ? 'Mozilla/5.0 (Linux; Android 13; ' + (device === 'tablet' ? 'Tablet' : 'Mobile') +
    ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + browser.version() + ' Safari/537.36' : undefined;
  const context = await browser.newContext({ viewport: viewport(sizes[0]), userAgent, hasTouch: touch, isMobile: touch,
    reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.errors.push(device + ' ' + error.message));
  try {
    await context.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === origin) return route.continue();
      report.blocked.push(target.origin);
      return route.abort();
    });
    await context.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(configureGraphics);
    await page.addInitScript(setup, origin);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await waitForMenu(page);
    assert.equal(page.url(), url);
    await page.locator('#pg-main [data-act=online]:visible')[touch ? 'tap' : 'click']();
    await page.locator('#online-create:enabled').waitFor({ state: 'visible' });
    await page.evaluate(prepareSamples);
    for (const size of sizes) {
      const item = { device, size, samples: {}, failures: [] };
      report.layouts.push(item);
      await page.setViewportSize(viewport(size));
      await page.waitForFunction(({ width, height }) => innerWidth === width && innerHeight === height, viewport(size));
      for (const [label, sample] of Object.entries(cases)) {
        await page.evaluate(updateRoom, sample);
        const result = item.samples[label] = await page.evaluate(inspect);
        if (result.issues.length) item.failures.push(label);
        if (result.issues.length || ['transfer', 'switched', 'rematch', 'squad', 'squadResult'].includes(label)) {
          result.image = size + '-' + label + '.jpg';
          await page.screenshot({ path: out + '/' + result.image, quality: 82, scale: 'css' });
        }
      }
      assert.equal(await page.evaluate(() => document.body.dataset.menuDevice), device);
      await save();
      console.log(size, item.failures.length ? JSON.stringify(item.failures) : 'passed');
    }
  } catch (error) {
    report.errors.push({ device, message: error.message, diagnostics: await readRoomDiagnostics(page) });
    console.error(device, error.message);
    await page.screenshot({ path: out + '/' + device + '-failure.jpg' }).catch(() => {});
  } finally {
    await context.close();
    await save();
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
  for (const [device, sizes] of Object.entries(devices)) {
    if (!selected || sizes.includes(selected)) await run(device, selected ? [selected] : sizes);
  }
  report.ok = !report.errors.length && report.layouts.length === (selected ? 1 : Object.values(devices).flat().length) &&
    report.layouts.every(item => !item.failures.length && Object.keys(item.samples).length === Object.keys(cases).length);
  assert.ok(report.ok, 'Room layout failures in ' + out + '/report.json');
} finally {
  await browser.close();
  await save();
}
