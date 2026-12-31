// Run with tools/qa-local/server.go on loopback. Reuse one live end screen
// across all viewport changes. The second, cooperative report is a UI sample.
// node tools/qa-local/report-layouts.mjs [--size=1120x630]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';

const sizes = ['1120x630', '960x540', '1024x768', '768x1024', '844x390', '667x320', '1280x720', '1920x1080'];
const { values } = parseArgs({ options: { size: { type: 'string' } } });
const size = values.size ?? process.env.SINGLE_SIZE;
assert.ok(!size || sizes.includes(size), 'Unknown viewport');
const base = 'http://127.0.0.1:18095';
const url = base + '/?online=engine';
const out = '.local/integration/report-layouts-' + Date.now();
const report = { url, layouts: [], errors: [], blocked: [] };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');

function setup(origin) {
  if (location.origin !== origin) return;
  Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const cloud = {};
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: '结算页验收', toyOpenId: 'toid_v1_k01_' + 'Q'.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async values => { Object.assign(cloud, values); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [], submitScore: async () => {},
    navigate: async () => {},
  };
  window.RTCPeerConnection = window.WebTransport = undefined;
  window.WebSocket = class extends WebSocket {
    constructor(url, protocols) {
      if (String(url) !== 'ws://127.0.0.1:18095/api/socket') throw Error('Expected local socket');
      super(url, protocols);
    }
  };
  const qa = window.qa = { stats: () => document.querySelector('#online-room')?.matchStats?.() };
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    if (event.type === 'event' && event.detail?.type === 'welcome' && this.writer && this.transport) {
      EventTarget.prototype.dispatchEvent = dispatch;
      qa.net = this;
      this.addEventListener('event', ({ detail: e }) => {
        if (e.type === 'room') qa.room = e;
      });
    }
    return dispatch.call(this, event);
  };
}

async function teamReport() {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(page);
  await page.evaluate(() => {
    const { cb, menus } = GH.debug.ctx.hud, onMatchEnd = cb.onMatchEnd;
    qa.ends = [];
    cb.onMatchEnd = function(outcome, match, award) {
      // Legacy builds call back without arguments after populating the menu.
      // Snapshot the award here so the expected values never come from the DOM.
      const legacy = arguments.length === 0;
      qa.ends.push({ legacy, outcome, scores: match?.scores?.slice(),
        award: structuredClone(legacy ? menus.endAward : award) });
      return onMatchEnd.apply(this, arguments);
    };
  });
  await page.locator('#pg-main [data-act=online]').click();
  await page.locator('#online-map [data-map=killhouse]').click();
  await page.locator('#online-create').click();
  await startRoom(page);
  await page.waitForFunction(() => {
    const s = qa.stats();
    return s?.stage === 'playing' && s.phase === 'live' && qa.room?.phase === 'live' &&
      s.players.some(p => p.kills > 0) && document.querySelector('#match-loading').hidden;
  }, null, { timeout: 90000 });
  const room = await page.evaluate(() => ({ id: qa.room.room, host: qa.net.id === qa.room.host,
    transport: qa.net.metrics.transport, map: qa.room.mapId, mode: qa.room.modeId }));
  assert.ok(room.id && room.host && room.transport === 'websocket' && room.map === 'killhouse' && room.mode === 'tdm');
  const res = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ Room: room.id, Action: 'end' }),
  });
  assert.equal(res.status, 200, await res.text());
  await page.waitForFunction(() => qa.room?.phase === 'over' && GH.debug.ctx.hud.menus.page === 'end', null, { timeout: 45000 });
  report.team = await page.evaluate(() => ({ room: qa.room.room, scores: qa.room.scores, winner: qa.room.winner,
    teams: [0, 1].map(team => qa.room.players.filter(p => p.team === team).length) }));
  assert.deepEqual(report.team, { room: room.id, scores: [40, 0], winner: 0, teams: [5, 5] });
  const ends = await page.evaluate(() => qa.ends);
  assert.equal(ends.length, 1, 'one callback for the completed match');
  assert.ok(ends[0].award?.before && ends[0].award.after && ends[0].award.gained > 0, 'expected a team award');
  if (!ends[0].legacy) assert.deepEqual(ends[0].scores, report.team.scores);
  assert.equal(await page.locator('#pg-end #e-board .rw:not(.hd)').count(), 10);
  assert.equal(await page.locator('#pg-end .e-rank').count(), 1);
  assert.ok(await page.locator('#pg-end .e-camo').count() >= 2);
  assert.equal(await page.locator('#pg-end .training-report-note').count(), 0);
}

// This is only invoked after the ordinary "main menu" button has left the
// real room. No second matchEnd, progression award or replacement markup.
async function coopSample() {
  const src = document.querySelector('link[href$="client/bootstrap.js"]');
  const { renderCoopSummary } = await import(new URL('modes/coop-summary.js', src.href).href);
  const menus = GH.debug.ctx.hud.menus;
  const actors = ['本机队员', '通讯员', '医疗兵', '侦察员'].map((name, i) => ({
    id: i + 1, name, team: 0, isPlayer: i === 0, alive: true, kills: 46 - i * 3, deaths: i + 1, score: 5350 - i * 250,
  }));
  actors[0].stats = { shots: 187, hits: 112 };
  const match = { actors, player: actors[0], scores: [actors.reduce((n, a) => n + a.score, 0), 0], time: 0, scoreLimit: 0 };
  document.body.classList.add('coop-session');
  menus.buildEnd(0, match, null, { medals: { HEADSHOT: 18 }, streak: 15, unlocked: [], base: null });
  menus.go('end');
  renderCoopSummary(menus.pages.end, { modeId: 'cordon-relay', mapName: '运动场', modeName: '限时守点' },
    { result: '任务完成', wave: 8, personal: { 1: { assists: 24, rescues: 3, bestChain: 15, kicks: 12 } } }, 1);
}

function resetScroll() {
  for (const el of document.querySelectorAll('#pg-end, #pg-end .e-cols, #pg-end .e-col, #e-board'))
    el.scrollTo({ left: 0, top: 0, behavior: 'instant' });
}

// Bring each actual line into view using only user-scrollable ancestors.
// scrollIntoView() can move overflow:hidden ancestors which a user cannot
// scroll. Compare the painted part of each line against the other panels.
function inspect() {
  const root = document.querySelector('#pg-end');
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const panels = [...root.querySelectorAll('.e-cols > .e-col')].filter(visible);
  const neighbors = [...panels, ...root.querySelectorAll('.e-btns,.report-tabs,.e-s,.coop-end-summary')].filter(visible);
  const issues = new Set(), range = document.createRange();
  const lines = {};
  const first = root.querySelector('#e-board .rw:not(.hd)');
  const scoreboard = first?.closest('.e-col');
  if (scoreboard && visible(scoreboard)) {
    const viewport = scoreboard.getBoundingClientRect(), row = first.getBoundingClientRect();
    if (row.top < viewport.top - 1 || row.bottom > Math.min(viewport.bottom, innerHeight) + 1)
      issues.add('first full scoreboard row requires scrolling');
  }
  for (const panel of panels) {
    lines[panel.id] = 0;
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode, el = text.parentElement;
      if (!text.textContent.trim() || el.closest('svg') || !visible(el)) continue;
      const parents = [];
      for (let p = el; p && p !== root.parentElement; p = p.parentElement) {
        const style = getComputedStyle(p);
        if (style.display === 'contents' || style.display === 'inline') continue;
        parents.push({ p, x: style.overflowX, y: style.overflowY });
      }
      range.selectNodeContents(text);
      const length = range.getClientRects().length;
      for (let i = 0; i < length; i++) {
        if (!range.getClientRects()[i]?.width) continue;
        lines[panel.id]++;
        for (const { p, y } of parents) {
          if (!['auto', 'scroll'].includes(y) || p.scrollHeight <= p.clientHeight) continue;
          const line = range.getClientRects()[i], box = p.getBoundingClientRect();
          p.scrollBy({ top: line.top + line.height / 2 - box.top - p.clientHeight / 2, behavior: 'instant' });
        }
        const rect = range.getClientRects()[i];
        let left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
        let top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
        for (const { p, x, y } of parents) {
          const box = p.getBoundingClientRect();
          if (x !== 'visible') { left = Math.max(left, box.left); right = Math.min(right, box.right); }
          if (y !== 'visible') { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom); }
        }
        const name = panel.id + ' ' + text.textContent.trim().slice(0, 24);
        if (right <= left || bottom - top < rect.height * .7) issues.add('unreachable: ' + name);
        for (const other of neighbors) {
          if (other === panel) continue;
          const b = other.getBoundingClientRect();
          if (Math.min(right, b.right) - Math.max(left, b.left) > 1.5 &&
              Math.min(bottom, b.bottom) - Math.max(top, b.top) > 1.5)
            issues.add(name + ' overlaps ' + (other.id || other.className));
        }
      }
    }
    if (!lines[panel.id]) issues.add('empty panel ' + panel.id);
  }
  const buttons = [...root.querySelectorAll('.e-btns button')];
  for (const button of buttons) {
    const r = button.getBoundingClientRect();
    if (!visible(button) || button.disabled || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 ||
        r.bottom > innerHeight + 1 || !button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
      issues.add('unreachable button ' + button.dataset.act);
  }
  return { lines, issues: [...issues] };
}

async function inspectSize(mode, size) {
  const [width, height] = size.split('x').map(Number);
  const ids = mode === 'tdm' ? [0, 1, 2] : [1, 2];
  const item = { mode, size, images: [], lines: {}, issues: [] };
  report.layouts.push(item);
  const photo = async suffix => {
    const path = [mode, size, suffix].join('-') + '.jpg';
    await page.screenshot({ path: out + '/' + path, quality: 82, scale: 'css' });
    item.images.push(path);
  };
  try {
    await page.setViewportSize({ width, height });
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    });
    const tabs = item.tabs = await page.locator('#pg-end .report-tabs').isVisible();
    if (tabs) assert.equal(await page.locator('#pg-end [role=tab]').count(), ids.length);
    for (const id of tabs ? ids : [null]) {
      if (tabs) {
        const tab = page.locator('#report-tab-' + id);
        await tab.click();
        assert.equal(await tab.getAttribute('aria-selected'), 'true');
        assert.equal(await tab.getAttribute('aria-controls'), 'report-panel-' + id);
      } else {
        for (const index of ids) await page.locator('#report-panel-' + index).click();
      }
      await page.evaluate(resetScroll);
      await photo(tabs ? 'tab-' + id : 'columns');
      if (mode === 'tdm' && (id === 0 || id === null)) {
        // Hidden tab panels have no computed transform. Measure the visible fill
        // against its own track before scrolling or selecting another tab.
        const shown = item.award = await page.evaluate(rankProgress);
        if (!Number.isFinite(shown.fraction) || Math.abs(shown.fraction - shown.after.t) > .004)
          item.issues.push('visible rank bar disagrees with settled progress');
      }
      const { lines, issues } = await page.evaluate(inspect);
      assert.deepEqual(Object.keys(lines), (tabs ? [id] : ids).map(n => 'report-panel-' + n));
      Object.assign(item.lines, lines);
      item.issues.push(...issues);
      if (await page.evaluate(() => [...document.querySelectorAll('#pg-end .e-cols, #pg-end .e-col')].some(n => n.scrollTop > 1)))
        await photo(tabs ? 'tab-' + id + '-bottom' : 'bottom');
      for (const action of ['again', 'tomenu'])
        await page.locator('#pg-end [data-act=' + action + ']').click({ trial: true });
    }
  } catch (error) {
    item.issues.push(error.message.slice(0, 360));
    await photo('failure').catch(() => {});
  }
  await save();
  console.log(mode, size, item.issues.length ? JSON.stringify(item.issues.slice(0, 4)) : 'passed');
}

function rankProgress() {
  const page = document.querySelector('#pg-end');
  const read = id => page.querySelector('#' + id)?.textContent ?? '';
  const bar = page.querySelector('#e-bar');
  const { legacy, award: { gained, before, after } } = qa.ends[0];
  return {
    legacy, gained, before, after, xp: GHProgress.readProfile().xp, busy: page.getAttribute('aria-busy'),
    displayed: Number(page.querySelector('.e-xp [data-roll]')?.textContent.replaceAll(',', '')),
    into: read('e-into'), rank: read('e-lv'), bar: bar?.style.transform,
    fraction: bar?.parentElement.clientWidth
      ? bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width : null,
  };
}

async function inspectReport(mode) {
  if (mode === 'tdm') report.progress = [await page.evaluate(rankProgress)];
  await page.waitForFunction(mode => {
    const menu = GH.debug.ctx.hud.menus, root = document.querySelector('#pg-end');
    if (menu.page !== 'end' || Number(getComputedStyle(root.querySelector('.e-btns')).opacity) <= .95) return false;
    if (mode === 'tdm' && !qa.ends[0].legacy) return root.getAttribute('aria-busy') === 'false';
    // The synthetic co-op example deliberately exercises the original renderer.
    return menu.endT === -1 && (mode !== 'tdm' || menu.endPhase === 9) && !menu.rolls.length;
  }, mode);
  const pending = await page.locator('#pg-end [data-roll]').evaluateAll(nodes => nodes
    .filter(node => node.textContent.replaceAll(',', '').trim() !== node.dataset.roll)
    .map(node => ({ expected: node.dataset.roll, shown: node.textContent })));
  assert.deepEqual(pending, [], 'all counters reached their final values before layout checks');
  if (mode === 'tdm') report.progress.push(await page.evaluate(rankProgress));
  for (const viewport of size ? [size] : sizes) await inspectSize(mode, viewport);
  if (mode === 'tdm') {
    const final = await page.evaluate(rankProgress);
    report.progress.push(final);
    await save();
    if (!final.legacy) assert.equal(final.busy, 'false', 'resizing did not restart the report');
    assert.equal(final.xp, final.gained, 'this fresh trial profile holds one award');
    assert.equal(final.displayed, final.gained, 'settled XP counter');
    assert.equal(Number(final.rank), final.after.rank);
    const values = final.into.replace(/,/g, '').match(/\d+/g)?.map(Number);
    assert.deepEqual(values, [final.after.into, final.after.span], 'settled rank label');
    assert.equal(final.bar, 'scaleX(' + final.after.t + ')', 'settled rank value');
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
const page = await browser.newPage({ viewport: { width: 1120, height: 630 }, serviceWorkers: 'block' });
page.setDefaultTimeout(10000);
try {
  await page.context().route('**/*', route => {
    const target = new URL(route.request().url());
    if (target.origin === base) return route.continue();
    report.blocked.push(target.origin);
    return route.abort();
  });
  page.on('pageerror', e => report.errors.push(e.message));
  await page.addInitScript(configureGraphics);
  await page.addInitScript(setup, base);
  await teamReport();
  await inspectReport('tdm');
  await page.locator('#pg-end [data-act=tomenu]').click();
  await page.waitForFunction(() => GH.debug.ctx.hud.menus.page === 'main' &&
    !document.querySelector('#training-layer') && !document.body.classList.contains('online-session'));
  await page.evaluate(coopSample);
  await page.locator('#pg-end .coop-end-summary').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#pg-end #e-board .rw:not(.hd)').count(), 4);
  await inspectReport('coop-sample');
  assert.equal(await page.evaluate(() => qa.ends.length), 1, 'resizing and the co-op sample did not replay the result');
  report.ok = !report.errors.length && report.layouts.every(item => !item.issues.length);
  assert.ok(report.ok, 'Report layout failures in ' + out + '/report.json');
} catch (error) {
  report.failure = { message: error.message, diagnostics: await readRoomDiagnostics(page) };
  await page.screenshot({ path: out + '/failure.jpg', quality: 80 }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await save();
}
