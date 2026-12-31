// Local QA only. Use the loopback qa-local server and run this file once
// normally (engine host, default guest) and once with --reverse.
// --engine uses the independent home opposite an explicit legacy client.
// --engine --reverse puts the late guest on the independent home.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';

const args = process.argv.slice(2);
assert.ok(new Set(args).size === args.length && args.every(arg => ['--reverse', '--engine'].includes(arg)));
const reverse = args.includes('--reverse');
const mixed = args.includes('--engine');
const base = 'http://127.0.0.1:18095';
const out = (mixed ? '.local/integration/waiting-' : '.local/w17/waiting-') +
  (reverse ? 'engine-guest-' : 'engine-host-') + Date.now();
const report = { started: new Date(), mixed, reverse, checks: [], blocked: [], errors: [] };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
const pages = [];
const both = fn => Promise.all(pages.map(fn));
const wait = (p, fn, arg, timeout = 45000) => p.waitForFunction(fn, arg, { polling: 50, timeout });
const photo = (p, name) => p.screenshot({ path: out + '/' + name + '.jpg', quality: 88, timeout: 15000 });
const samples = () => both(p => p.evaluate(() => qa.sample()));
async function check(name, data) {
  report.checks.push({ name, data });
  await save();
  console.log(name);
}

function setup({ engine, independent, guest, label }) {
  if (location.origin !== 'http://127.0.0.1:18095') return;
  Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const cloud = {};
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: 'QA-' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async value => { Object.assign(cloud, value); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [], submitScore: async () => {},
    navigate: async () => {},
  };
  window.WebTransport = window.RTCPeerConnection = undefined;
  window.WebSocket = class extends WebSocket {
    constructor(url, protocols) {
      if (String(url) !== 'ws://127.0.0.1:18095/api/socket') throw Error('Expected local QA socket');
      super(url, protocols);
    }
  };

  // Inactive menu pages keep layout boxes behind the current page. Include
  // inherited visibility and opacity when checking what the player sees.
  const visible = selector => !!document.querySelector(selector)?.checkVisibility({
    opacityProperty: true, visibilityProperty: true,
  });
  function summary(e) {
    const { phase, round, scores, winner, remaining, players, tick } = e;
    return {
      phase, round, scores: scores.slice(), winner, remaining, tick,
      nonzero: players.filter(p => p.kills !== 0 || p.deaths !== 0 || p.score !== 0).length,
      humans: players.filter(p => !p.bot && p.connected).map(p => p.id).sort((a, b) => a - b),
    };
  }
  function inspect(source, view) {
    if (!qa.guard || qa.unexpected.length >= 5) return;
    const { phase, scores, winner, nonzero, remaining } = view;
    const bad = guest ? phase !== 'lobby' || scores[0] !== 0 || scores[1] !== 0 ||
      winner !== -1 || nonzero !== 0 || (source === 'snapshot' && remaining !== 0) :
      phase !== 'over' || scores[0] !== 40 || scores[1] !== 0 || winner !== 0;
    if (bad) qa.unexpected.push({ source, view });
  }
  const qa = window.qa = {
    engine, independent, guest, visible, guard: guest, events: [], unexpected: [], links: [], welcomes: [], ready: [], reports: [],
    stats: () => document.querySelector('#online-room').matchStats?.(),
    page: () => qa.hud.menus.page,
    career() {
      const { matches, wins, xp } = qa.profile();
      return { matches, wins, xp };
    },
    // This fixture starts empty and never imports a guest save. Observe the
    // actual growth writes independently of the on-screen profile.
    cloud() {
      const totals = { matches: 0, wins: 0, xp: 0 };
      for (const [key, value] of Object.entries(cloud)) {
        if (!key.startsWith('gh_growth_v1_')) continue;
        const { p } = JSON.parse(value);
        for (const field of Object.keys(totals)) totals[field] += p[field];
      }
      return totals;
    },
    sample() {
      const stats = qa.stats();
      const career = qa.career();
      return {
        engine, independent, guest, id: qa.net?.id, generation: qa.net?.generation, transport: qa.net?.metrics.transport,
        room: qa.room?.room, host: qa.room?.host, roster: qa.roster, snapshot: qa.frame,
        remainsConnected: !!qa.net?.writer, links: qa.links, welcomes: qa.welcomes, ready: qa.ready,
        reports: qa.reports, matches: career.matches - qa.before, career, cloud: qa.cloud(),
        page: qa.page(), stage: engine ? stats?.stage : qa.legacy.G.state,
        phase: engine ? stats?.phase : qa.legacy.debug.match.state, result: visible('#pg-end'),
        roomResult: visible('#online-result'), loading: visible('#match-loading'),
        waiting: visible('#online-roster') && !document.querySelector('#online-room').hidden,
        heading: document.querySelector('#online-phase').textContent,
        status: document.querySelector('#online-status').textContent,
        next: visible('#online-next'), resume: visible('#online-resume'),
        events: qa.events, unexpected: qa.unexpected, observation: qa.observation, rankTrace: qa.rankTrace,
      };
    },
  };

  // Find the actual transport once. Per-round renderers can replay messages
  // internally, so attaching to every EventTarget would double-count results.
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    if (event.type !== 'event' || event.detail?.type !== 'welcome' || !this.writer || !this.transport)
      return dispatch.call(this, event);
    EventTarget.prototype.dispatchEvent = dispatch;
    qa.net = this;
    const send = this.send;
    this.send = function(cmd) {
      if (cmd.type === 'scene-ready') qa.ready.push(cmd.round);
      return send.call(this, cmd);
    };
    this.addEventListener('event', ({ detail: e }) => {
      if (e.type === 'welcome') qa.welcomes.push({ id: e.id, room: e.room, generation: this.generation });
      if (e.type === 'room') {
        const previousHumans = qa.roster?.humans.length;
        qa.room = e;
        qa.roster = summary(e);
        inspect('room', qa.roster);
        if (previousHumans === 1 && qa.roster.humans.length > 1) qa.captureRank?.('guest-arrived');
      }
      if (['round-start', 'round-end', 'error'].includes(e.type))
        qa.events.push({ type: e.type, round: e.round, message: e.message, winner: e.winner });
      if (qa.guard && guest && ('completedShots' in e || 'shotStats' in e))
        qa.unexpected.push({ source: e.type, priorStats: true });
    });
    this.addEventListener('snapshot', ({ detail: e }) => {
      qa.frame = summary(e);
      inspect('snapshot', qa.frame);
      const w = qa.observation;
      if (w && !w.finished) {
        const now = performance.now();
        w.maxGap = Math.max(w.maxGap, now - w.last);
        w.last = now;
        w.elapsed = now - w.start;
        w.frames++;
        w.tick = e.tick;
      }
    });
    for (const type of ['interrupted', 'disconnected', 'recovered'])
      this.addEventListener(type, () => qa.links.push(type));
    return dispatch.call(this, event);
  };
}

async function open(guest) {
  const engine = guest === reverse;
  const independent = mixed && engine;
  const url = base + (mixed ? (engine ? '/?runtime=engine' : '/?runtime=legacy') : (engine ? '/?online=engine' : '/'));
  const page = await browser.newPage({ viewport: { width: 1120, height: 630 }, serviceWorkers: 'block' });
  pages.push(page);
  await page.context().route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url());
    const path = decodeURIComponent(pathname);
    if (origin !== base || (independent && /\/(?:dist\/game|client\/bootstrap)\.js$/i.test(path))) {
      report.blocked.push(origin !== base ? origin : path);
      return route.abort();
    }
    if (independent && path.endsWith('/client/boot-engine.js')) {
      // Keep the returned runtime in the isolated test page. This lets the
      // same end callback and real progress bridge drive both sets of checks.
      const response = await route.fetch({ maxRedirects: 0 });
      const source = await response.text();
      const body = source.replace('await bootEngine();', 'window.qa.runtime = await bootEngine();');
      if (!response.ok() || body === source) {
        report.errors.push('Unable to observe bootEngine');
        return route.abort();
      }
      return route.fulfill({ response, body });
    }
    return route.continue();
  });
  page.on('pageerror', e => report.errors.push(String(e)));
  page.on('console', msg => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text())) report.errors.push(msg.text().slice(0, 400));
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(setup, { engine, independent, guest, label: guest ? 'Y' : 'X' });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (independent) {
    await wait(page, () => {
      if (document.querySelector('#startup-error')?.hidden === false) throw Error('Engine startup failed');
      if (window.firstMenuReady === false) throw Error('Unfinished first menu');
      if (typeof window.GH !== 'undefined' || typeof window.GHProgress !== 'undefined')
        throw Error('Legacy runtime or save bridge exposed in independent client');
      return window.firstMenuReady && qa.runtime?.independent && qa.runtime.menus.page === 'main' &&
        document.querySelector('#online-map') != null;
    }, null, 90000);
    await page.evaluate(() => {
      qa.hud = qa.runtime.ctx.hud;
      qa.profile = () => qa.runtime.progressBridge.readProfile();
    });
  } else {
    await waitForMenu(page);
    await page.evaluate(() => {
      qa.legacy = window.GH;
      qa.hud = qa.legacy.debug.ctx.hud;
      qa.profile = () => window.GHProgress.readProfile();
    });
  }
  if (mixed) assert.equal(await page.evaluate(() => document.documentElement.dataset.runtime), independent ? 'engine' : 'legacy');
  assert.equal(page.url(), url);
  assert.equal(await page.evaluate(() => typeof document.querySelector('#online-room').matchStats === 'function'), engine);
  await page.evaluate(() => {
    const { hud } = qa;
    if (qa.guest) {
      const observer = new MutationObserver(() => {
        if (!qa.guard || qa.unexpected.length >= 5) return;
        const page = hud.menus.page;
        if (page === 'end' || qa.visible('#pg-end')) qa.unexpected.push({ source: '#pg-end', page });
        if (qa.visible('#online-result')) qa.unexpected.push({ source: '#online-result', page });
      });
      for (const selector of ['#pg-end', '#online-result'])
        observer.observe(document.querySelector(selector), { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
    } else {
      // A roster refresh must leave the finished report on screen even if
      // the guest is still loading. Observe the same fields in both menus.
      const page = document.querySelector('#pg-end');
      qa.rankTrace = [];
      qa.readRank = () => {
        const read = selector => qa.visible('#pg-end ' + selector) ? page.querySelector(selector).innerText.trim() : '';
        const bar = page.querySelector('#e-bar');
        const track = bar?.parentElement.getBoundingClientRect().width;
        return {
          busy: page.getAttribute('aria-busy'), rank: read('#e-lv'), into: read('#e-into'),
          displayedGain: read('.e-xp [data-roll]').replaceAll(',', ''), bar: bar?.style.transform,
          fraction: track && qa.visible('#pg-end #e-bar') ? bar.getBoundingClientRect().width / track : null,
        };
      };
      qa.captureRank = source => {
        if (qa.room?.round !== 1 || qa.observation?.finished) return;
        qa.rankTrace.push({ source, now: performance.now(), page: hud.menus.page, ...qa.readRank() });
      };
      qa.rankReady = () => {
        const { gained, after } = qa.award ?? {};
        const view = qa.readRank();
        return after && (!qa.engine || view.busy === 'false') &&
          view.rank === String(after.rank) && view.displayedGain === String(gained) &&
          Number.isFinite(view.fraction) && Math.abs(view.fraction - after.t) < .004 &&
          view.into.replaceAll(',', '').match(/\d+/g)?.join('/') === after.into + '/' + after.span;
      };
      new MutationObserver(() => {
        if (qa.guard && !qa.observation?.finished && qa.unexpected.length < 5 && !qa.rankReady())
          qa.unexpected.push({ source: 'host report changed', view: qa.readRank() });
      }).observe(page, { childList: true, characterData: true, subtree: true,
        attributes: true, attributeFilter: ['aria-busy', 'style', 'class'] });
    }
    // The original HUD invokes its callback without arguments after building
    // the report. Intercept only the one entry that carries the award.
    const target = qa.engine ? hud.cb : hud, key = qa.engine ? 'onMatchEnd' : 'matchEnd';
    const end = target[key];
    target[key] = function(outcome, match, award) {
      qa.award = structuredClone(award);
      const seat = qa.room?.players.find(p => p.id === qa.net.id);
      qa.reports.push({ round: qa.room?.round, outcome, scores: match.scores.slice(), awarded: !!award,
        id: seat?.id, team: seat?.team, kills: seat?.kills, gained: award?.gained });
      const result = end.apply(this, arguments);
      qa.captureRank?.('result-shown');
      return result;
    };
  });
  await page.locator('#pg-main [data-act=online]').first().click();
  await wait(page, () => qa.page() === 'online' && !document.querySelector('#online-create').disabled);
  await page.evaluate(() => { qa.before = qa.profile().matches; });
  return page;
}

const live = (page, round) => wait(page, round => {
  const stats = qa.stats();
  return qa.room?.round === round && qa.room.phase === 'live' && qa.frame?.phase === 'live' &&
    (qa.engine ? stats?.stage === 'playing' && stats.phase === 'live' && stats.round === round :
      qa.legacy.G.state === 'playing' && qa.legacy.debug.match.state === 'live') &&
    document.querySelector('#match-loading').hidden && qa.page() !== 'end' && !qa.visible('#pg-end');
}, round, 90000);

async function finish(round) {
  const response = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ Room: report.room, Action: 'end' }),
  });
  assert.equal(response.status, 200, await response.text());
  await both(p => wait(p, round => qa.room?.round === round && qa.room.phase === 'over' && qa.frame?.phase === 'over' &&
    qa.page() === 'end' && qa.visible('#pg-end') && qa.visible('#pg-end .e-btns') &&
    (!qa.engine || document.querySelector('#pg-end').getAttribute('aria-busy') === 'false') &&
    document.querySelector('#match-loading').hidden, round));
  if (mixed) await both(p => wait(p, () => qa.cloud().matches === qa.career().matches));
}

function verifyHistory(s, starts, ends) {
  assert.equal(s.room, report.room);
  assert.equal(s.host, report.host);
  assert.equal(s.transport, 'websocket');
  assert.ok(s.remainsConnected && !s.loading);
  assert.deepEqual(s.links, []);
  assert.deepEqual(s.unexpected, []);
  assert.deepEqual(s.welcomes, [{ id: s.id, room: report.room, generation: s.generation }]);
  assert.deepEqual(s.ready, starts);
  assert.deepEqual(s.events.filter(e => e.type === 'round-start').map(e => e.round), starts);
  assert.deepEqual(s.events.filter(e => e.type === 'round-end').map(e => e.round), ends);
  assert.deepEqual(s.events.filter(e => e.type === 'error'), []);
  assert.deepEqual(s.reports.map(r => r.round), ends);
  assert.equal(s.matches, ends.length);
  for (const result of s.reports) {
    assert.ok(result.awarded);
    assert.deepEqual(result.scores, [40, 0]);
  }
  if (mixed) {
    assert.equal(s.independent, s.guest === reverse);
    const expected = { matches: ends.length, wins: 0, xp: 0 };
    for (const result of s.reports) {
      const end = s.events.find(e => e.type === 'round-end' && e.round === result.round);
      assert.equal(end.winner, 0);
      assert.equal(result.id, s.id);
      assert.ok([0, 1].includes(result.team));
      const won = end.winner === result.team;
      // Both sockets stay connected. No substitute can score for a player.
      const gained = result.kills * 100 + (won ? 600 : 250);
      assert.equal(result.outcome, won ? 0 : 1);
      assert.equal(result.gained, gained);
      expected.xp += gained;
      if (won) expected.wins++;
    }
    assert.deepEqual(s.career, expected, 'Unexpected local settlement for seat ' + s.id);
    assert.deepEqual(s.cloud, expected, 'Unexpected simulated cloud settlement for seat ' + s.id);
  }
}

async function firstRound(host) {
  await host.locator('#online-map [data-map=killhouse]').click();
  await host.locator('#online-create').click();
  await wait(host, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
    document.querySelector('#match-loading').hidden, null, 90000);
  const { room, host: id, mapId, modeId, startPolicy } = await host.evaluate(() => qa.room);
  assert.deepEqual([mapId, modeId, startPolicy], ['killhouse', 'tdm', 'host']);
  report.room = room;
  report.host = id;
  await startRoom(host);
  await live(host, 1);
  // Let the real bots produce a kill and a death. Zeroing just team scores
  // would otherwise pass even if the lobby exposed the old player records.
  await wait(host, () => qa.frame.nonzero >= 2, null, 60000);
  await finish(1);
  const [s] = await samples();
  assert.equal(s.id, id);
  verifyHistory(s, [1], [1]);
  assert.ok(s.result && s.snapshot.nonzero >= 2);
  assert.equal(s.snapshot.winner, 0);
  await wait(host, () => qa.rankReady());
  await host.evaluate(() => { qa.captureRank('settled'); qa.guard = true; });
  await check('Manual TDM host retained a real result with individual records', s);
}

async function joinWaiting(host, guest) {
  // Only a listed host-created room stays in the ended phase until the
  // host acts. Wait for the directory itself to offer this exact room.
  const button = guest.locator('#online-list button[data-act="online-room:' + report.room +
    '"][data-phase=over][data-joinable=true]:enabled');
  await button.waitFor({ state: 'visible', timeout: 45000 });
  const listing = await button.evaluate(el => el.closest('section').textContent);
  assert.match(listing, /等待再战/);
  await photo(guest, 'public-listing');
  await button.click();
  await wait(guest, room => qa.room?.room === room && qa.frame && document.querySelector('#match-loading').hidden &&
    qa.page() === 'online' && qa.visible('#online-roster'), report.room, 90000);
  const guestID = report.guest = await guest.evaluate(() => qa.net.id);
  assert.notEqual(guestID, report.host);
  await wait(host, id => qa.roster.humans.includes(id) && qa.frame.humans.includes(id), guestID);

  // Measure from after loading. Both clocks must advance on received
  // snapshots beyond the 5 s watchdog, without another welcome or reconnect.
  await both(p => p.evaluate(() => {
    const now = performance.now();
    qa.observation = { start: now, last: now, firstTick: qa.frame.tick, elapsed: 0, frames: 0, maxGap: 0 };
    qa.captureRank?.('waiting-start');
  }));
  await both(p => wait(p, () => qa.observation.elapsed >= 6400 || qa.links.length > 0, null, 18000));
  await both(p => p.evaluate(() => {
    qa.captureRank?.('waiting-end');
    qa.observation.finished = true;
  }));
  const [original, newcomer] = await samples();
  verifyHistory(original, [1], [1]);
  verifyHistory(newcomer, [], []);
  const occupants = [report.host, guestID].sort((a, b) => a - b);
  for (const s of [original, newcomer]) {
    const w = s.observation;
    assert.ok(w.elapsed >= 6400 && w.frames >= 30 && w.tick > w.firstTick && w.maxGap < 5000);
    assert.deepEqual(s.roster.humans, occupants);
    assert.deepEqual(s.snapshot.humans, occupants);
    assert.equal(s.roster.round, 1);
    for (const view of [s.roster, s.snapshot]) {
      assert.deepEqual([view.phase, view.scores, view.winner], s.guest ? ['lobby', [0, 0], -1] : ['over', [40, 0], 0]);
      if (s.guest) assert.equal(view.nonzero, 0);
      else assert.ok(view.nonzero > 0);
    }
  }
  assert.deepEqual([original.page, original.stage, original.phase, original.result], ['end', 'over', 'over', true]);
  assert.deepEqual([newcomer.page, newcomer.phase, newcomer.heading, newcomer.snapshot.remaining],
    ['online', 'lobby', '编队准备', 0]);
  assert.match(newcomer.status, /等待房主开始/);
  assert.ok(newcomer.waiting && !newcomer.roomResult && !newcomer.result && !newcomer.next && !newcomer.resume);
  // A roster refresh and the provisional arrival of another player must
  // not restart the original host's rank animation or reset its progress.
  original.reward = await host.evaluate(() => ({ ...qa.award, xp: qa.profile().xp, ...qa.readRank() }));
  await both((p, i) => photo(p, i ? 'guest-waiting' : 'host-report'));
  report.reward = original.reward;
  const { after, gained, xp, rank, into, bar, fraction, displayedGain } = original.reward;
  assert.equal(xp, gained);
  assert.equal(displayedGain, String(gained));
  assert.equal(rank, String(after.rank));
  assert.deepEqual(into.replace(/,/g, '').match(/\d+/g)?.map(Number), [after.into, after.span]);
  assert.equal(bar, 'scaleX(' + after.t + ')');
  assert.ok(Number.isFinite(fraction) && Math.abs(fraction - after.t) < .004);
  await check('Host saw the previous result while a new guest received only a live, empty lobby', { listing, original, newcomer });
}

async function nextRound(host, guest) {
  await host.locator('#pg-end [data-act=again]').click();
  await wait(host, () => qa.page() === 'online' &&
    qa.visible('#online-result') && qa.visible('#online-next') && !document.querySelector('#online-next').disabled);
  assert.equal(await host.locator('#online-next b').textContent(), '再来一局');
  assert.deepEqual(await host.locator('#online-teams .th em').allTextContents(), ['40', '0']);
  await photo(host, 'host-rematch');
  await both(p => p.evaluate(() => { qa.guard = false; }));
  await startRoom(host);
  await both(p => live(p, 2));
  const active = await samples();
  for (const [i, s] of active.entries()) {
    verifyHistory(s, i ? [2] : [1, 2], i ? [] : [1]);
    assert.deepEqual([s.id, s.stage, s.phase, s.roster.round, s.result],
      [i ? report.guest : report.host, 'playing', 'live', 2, false]);
  }
  await both((p, i) => photo(p, i ? 'guest-playing' : 'host-playing'));
  await check('Both original connections entered the next match through the host menu', active);
  await finish(2);
  const completed = await samples();
  verifyHistory(completed[0], [1, 2], [1, 2]);
  verifyHistory(completed[1], [2], [2]);
  await photo(guest, 'guest-first-report');
  for (const p of [guest, host]) {
    await p.locator('#pg-end [data-act=tomenu]').click();
    await wait(p, () => qa.page() === 'main' && !qa.net.writer &&
      !document.body.classList.contains('online-session') && !document.querySelector('#training-layer'));
    if (mixed) {
      const expected = completed[p === guest ? 1 : 0];
      const home = await p.evaluate(() => ({ career: qa.career(), cloud: qa.cloud(), count: qa.reports.length }));
      assert.deepEqual(home, { career: expected.career, cloud: expected.cloud, count: expected.reports.length });
      if (expected.independent) assert.deepEqual(await p.evaluate(() => [typeof window.GH, typeof window.GHProgress]),
        ['undefined', 'undefined']);
    }
  }
  await check('Guest received only the second match settlement and both players returned home', completed);
}

await mkdir(out, { recursive: true });
console.log(out);
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  const host = await open(false);
  await firstRound(host);
  const guest = await open(true);
  report.urls = pages.map(p => p.url());
  await joinWaiting(host, guest);
  await nextRound(host, guest);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  report.ok = true;
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async (p, i) => {
    const room = mixed && (!!i === reverse) ? await p.evaluate(() => ({
      page: window.qa?.runtime?.menus?.page, status: document.querySelector('#online-status')?.textContent,
      online: document.querySelector('#online-error:not([hidden])')?.textContent,
      loading: document.querySelector('#match-loading:not([hidden]) [role="status"]')?.textContent,
      network: window.qa?.runtime?.network,
    })).catch(String) : await readRoomDiagnostics(p);
    const client = await p.evaluate(() => qa.sample()).catch(String);
    await photo(p, 'failure-' + i).catch(() => {});
    return { room, client };
  });
  throw error;
} finally {
  report.finished = new Date();
  try { await save(); } finally { await browser.close(); }
}
console.log('PASS', out + '/report.json');
