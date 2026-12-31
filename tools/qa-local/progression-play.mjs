// With tools/qa-local/server.go running, use node tools/qa-local/progression-play.mjs
// [--engine | --default]. Each run owns an isolated Toy stub and a fresh TDM room.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { profile } from '../../client/progress-ledger.js';
import { WEAPON_BY_ID, decodeUnlocksCompact } from '../../client/weapon-catalog.js';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';

const origin = 'http://127.0.0.1:18095';
const out = '.local/w20/progression-play-' + Date.now();
const report = { checks: [], errors: [] };
const [only, ...extra] = process.argv.slice(2);
assert.ok(!extra.length && [undefined, '--engine', '--default'].includes(only));
const seed = { xp: 650, matches: 1, wins: 0, kills: 4, allAttachmentsUnlocked: false,
  weapons: { ar: { kills: 4, headshots: 0, hipfireKills: 4 } } };
const wait = (page, fn, arg, timeout = 45000) => page.waitForFunction(fn, arg, { timeout, polling: 50 });

function setup({ origin, seed }) {
  if (location.origin !== origin) return;
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibili.com/toy/golden-hour/index.html' });
  // Seed this browser's own component. Both the pending file and cloud must
  // end up with the full totals, so a missing or double-applied delta is visible.
  const component = 'qa_progress_A';
  localStorage.setItem('gh_toy_component_v1', component);
  const qa = window.qa = {
    uid: 'toid_v1_k01_' + 'A'.repeat(44), component,
    cloud: {
      ['gh_growth_v1_' + component]: JSON.stringify({ v: 1, p: seed }),
      ['gh_kills_v1_' + component]: JSON.stringify({ online: seed.kills, training: 0 }),
    },
    calls: { recordKill: 0, awardMatch: 0 }, scores: [], unlocks: [], ends: [], kills: [], hits: 0, shots: 0,
    stats: () => document.querySelector('#online-room').matchStats?.(),
  };
  window.toy = {
    isSupport: async name => ['setCloudStorage', 'submitScore'].includes(name),
    getUserProfile: async () => ({ nickname: 'QA-A', toyOpenId: qa.uid }),
    getCloudStorage: async () => structuredClone(qa.cloud),
    setCloudStorage: async data => { Object.assign(qa.cloud, data); },
    getMyRank: async () => ({ ranked: true, score: qa.scores.at(-1) ?? seed.kills }),
    getRankList: async () => [],
    submitScore: async ({ score }) => { qa.scores.push(score); },
  };
  window.WebTransport = window.RTCPeerConnection = undefined;
  window.WebSocket = class extends WebSocket {
    constructor(url, protocols) {
      if (String(url) !== 'ws://127.0.0.1:18095/api/socket') throw Error('Expected local QA socket');
      super(url, protocols);
      if (!qa.host) qa.host = this;
    }
  };
  // Observe only the transport. The engine also re-emits events inside the renderer.
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    if (event.type !== 'event' || event.detail?.type !== 'welcome' || !this.writer || !this.transport)
      return dispatch.call(this, event);
    EventTarget.prototype.dispatchEvent = dispatch;
    qa.net = this;
    this.addEventListener('event', ({ detail: e }) => {
      if (e.type === 'room') qa.room = e;
      if (e.type === 'round-end') qa.ends.push(e);
      if (e.type === 'kill' && e.killer === this.id) qa.kills.push(e);
      if (e.type === 'damage' && e.attacker === this.id && e.id === qa.target) {
        qa.hits++;
        qa.lastHit = e;
      }
    });
    this.addEventListener('snapshot', ({ detail }) => {
      qa.me = detail.players.find(p => p.id === this.id);
      qa.other = detail.players.find(p => p.id === qa.target);
    });
    // Keep the actual trigger, cadence, ammo, shot sequence and server hit tests.
    // Pin only the aim on the stationary guest during the long 5000 HP QA drill.
    const send = this.send;
    this.send = function(cmd) {
      if (cmd.type === 'shot' && qa.aim) {
        qa.shots++;
        cmd = { ...cmd, ...qa.aim };
      }
      return send.call(this, cmd);
    };
    return dispatch.call(this, event);
  };
}

function guardBridge() {
  const bridge = globalThis.GHProgress;
  for (const name of Object.keys(qa.calls)) {
    Object.defineProperty(bridge, name, { configurable: false, writable: false, value() {
      qa.calls[name]++;
      throw Error('Online progression called GHProgress.' + name);
    } });
  }
  qa.bridge = bridge;
  qa.guestSave = localStorage.getItem(bridge.profileKey);
  const { hud } = GH.debug.ctx, original = hud.unlock;
  hud.unlock = function(weapon, camo) {
    qa.unlocks.push([weapon, camo.id, camo.name]);
    return original.apply(this, arguments);
  };
  const engine = typeof document.querySelector('#online-room').matchStats === 'function';
  if (engine) {
    // A migrated round must never redirect unlocks by swapping the old HUD.
    for (const key of ['stat', 'toasts']) {
      Object.defineProperty(hud, key, { value: hud[key], configurable: true, writable: false });
    }
    hud.unlock = () => { throw Error('Legacy unlock used by engine'); };
    hud.matchEnd = () => { throw Error('Legacy matchEnd used by engine'); };
    hud.menus.buildEnd = () => { throw Error('Legacy buildEnd used by engine'); };
  }
  return engine;
}

// Only A needs a renderer. The idle guest joins through the same local server
// and receives the same kill independently. No simulated incoming game events.
function joinGuest() {
  const socket = qa.guest = new WebSocket(qa.host.url, 'gh-pvp-v1');
  const send = msg => socket.send(JSON.stringify(msg) + '\n');
  socket.onopen = () => send({ type: 'hello', name: 'QA-B', room: qa.room.room,
    uid: 'toid_v1_k01_' + 'B'.repeat(44), primary: 'ar' });
  const heartbeat = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN) send({ type: 'ping' });
  }, 5000);
  socket.onclose = () => clearInterval(heartbeat);
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') return;
    const e = JSON.parse(data);
    if (e.type === 'error') throw Error(e.message);
    if (e.type === 'welcome') qa.target = e.id;
    if (e.type === 'kill' && e.killer === qa.net.id) qa.guestKill = e;
  };
}

async function control(fields) {
  const response = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', signal: AbortSignal.timeout(5000), redirect: 'error', body: JSON.stringify(fields),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

async function play(page, engine, item) {
  await page.locator('#pg-main [data-act=online]').first().click();
  await page.locator('#online-map [data-map=killhouse]').click();
  await page.locator('#online-create').click();
  await wait(page, () => qa.room?.phase === 'lobby' && document.querySelector('#match-loading').hidden, null, 90000);
  await page.evaluate(joinGuest);
  await wait(page, () => qa.room.players.some(p => p.id === qa.target && p.connected));
  const seats = item.seats = await page.evaluate(() => {
    const { room, host, players, modeId, mapId } = qa.room;
    if (qa.net.id !== host || qa.net.metrics.transport !== 'websocket') throw Error('Expected local room host');
    return { room, host, guest: qa.target, modeId, mapId, teams: [0, 1].map(t => players.filter(p => p.team === t).length),
      humans: players.filter(p => !p.bot).map(p => p.team).sort() };
  });
  assert.deepEqual([seats.modeId, seats.mapId, seats.teams, seats.humans], ['tdm', 'killhouse', [5, 5], [0, 1]]);
  await startRoom(page);
  await wait(page, engine => {
    const s = qa.stats();
    return qa.room?.phase === 'live' && qa.me?.alive && qa.other?.alive && document.querySelector('#match-loading').hidden &&
      (engine ? s?.stage === 'playing' && s.phase === 'live' : GH.G.state === 'playing' && GH.debug.match.state === 'live');
  }, engine, 90000);
  assert.equal(await page.evaluate(() => qa.me.weapon), 'ar');
  const Room = seats.room;
  await control({ Room, Host: seats.host, Guest: seats.guest, Weapon: WEAPON_BY_ID.ar.wireId, Ammo: 120 });
  if (!engine) await page.evaluate(() => GH.debug.ctx.hud.menus._act('online-drag'));
  await wait(page, engine => qa.me?.hp === 5000 && qa.other?.hp === 5000 && qa.me.ground && qa.other.ground &&
    Math.abs(Math.hypot(qa.me.x - qa.other.x, qa.me.z - qa.other.z) - 4) < .1 &&
    (engine ? qa.stats().me?.ammo === 120 : GH.debug.input.enabled && GH.debug.ctx.arsenal.state === 'ready' &&
      GH.debug.ctx.arsenal.slot.ammo === 120), engine);
  await page.evaluate(() => {
    const a = qa.me, b = qa.other;
    qa.aim = { yaw: Math.atan2(a.x - b.x, a.z - b.z), pitch: Math.atan2((b.y + 1.63) - (a.y + 1.62), 4) };
  });
  if (engine) {
    await page.mouse.move(640, 360);
    await page.mouse.down();
  } else await page.evaluate(() => GH.debug.input.handleMouse({ button: 0 }, true));
  try {
    await wait(page, () => qa.kills.length && qa.guestKill, null, 90000);
  } finally {
    if (engine) await page.mouse.up();
    else await page.evaluate(() => GH.debug.input.handleMouse({ button: 0 }, false));
  }
  const battle = item.battle = await page.evaluate(() => ({
    shots: qa.shots, hits: qa.hits, lastHit: qa.lastHit, kills: qa.kills, guestKill: qa.guestKill,
    unlocks: qa.unlocks, calls: qa.calls, profile: GHProgress.readProfile(),
  }));
  assert.deepEqual(battle.calls, { recordKill: 0, awardMatch: 0 });
  assert.ok(battle.shots >= battle.hits && battle.hits > 0 && battle.lastHit.hp === 0);
  assert.deepEqual(battle.kills, [battle.guestKill]);
  const kill = battle.kills[0];
  assert.deepEqual([kill.killer, kill.victim, kill.weapon, kill.kills, kill.head], [seats.host, seats.guest, 'ar', 1, true]);
  if (engine) {
    assert.deepEqual(battle.unlocks, []);
    const feed = page.locator('#training-layer #feed [data-unlock="ar:camo:dune"]');
    await feed.waitFor({ state: 'visible', timeout: 2000 });
    assert.equal(await feed.count(), 1);
    battle.unlockText = await feed.innerText();
    assert.match(battle.unlockText, /迷彩已解锁.*沙丘/s);
    await page.screenshot({ path: out + '/engine-unlock.jpg', quality: 88 });
  } else assert.deepEqual(battle.unlocks, [['ar', 'dune', 'DUNE']]);
  assert.deepEqual([battle.profile.xp, battle.profile.matches, battle.profile.kills, battle.profile.weapons.ar.kills],
    [650, 1, 5, 5]);
  // Expire only the clock. Go resolves the actual score, winner and final roster.
  await control({ Room, Action: 'timeout' });
  await wait(page, () => {
    const menus = GH.debug.ctx.hud.menus;
    const busy = menus.pages.end.getAttribute('aria-busy');
    return qa.room.phase === 'over' && menus.page === 'end' &&
      (busy === null ? menus.endPhase === 9 && !menus.rolls.length : busy === 'false');
  });
}

function inspectReport() {
  const end = document.querySelector('#pg-end');
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const text = selector => [...end.querySelectorAll(selector)].filter(visible).map(el => el.innerText.trim());
  const numbers = selector => text(selector).flatMap(s => (s.replaceAll(',', '').match(/\d+/g) ?? []).map(Number));
  const me = qa.room.players.find(p => p.id === qa.net.id);
  return {
    ends: qa.ends, scores: qa.room.scores, winner: qa.room.winner, me,
    finished: end.getAttribute('aria-busy'),
    medals: numbers('.e-stats > div:is(:nth-child(6), :nth-child(7)) b'),
    shotDisplay: text('.e-stats > div:is(:nth-child(5), :nth-child(8)) b'),
    board: text('#e-board .rw:not(.hd)').length, scoreLine: numbers('.e-s b'),
    performance: numbers('.e-stats > div:nth-child(-n+2) b'), gained: numbers('.e-xp [data-roll]'),
    rank: numbers('#e-lv'), xp: numbers('#e-into'), career: numbers('.e-career b'), unlock: text('.e-camo.new .cn b'),
  };
}

async function checkSave(page, expected) {
  const state = await page.evaluate(() => {
    const { account } = GHToyAccess, { key, localKey, unlocksKey } = account.progress;
    const saved = JSON.parse(localStorage.getItem(localKey));
    return {
      owner: account.onlineIdentityKey === qa.uid && localKey.includes(qa.uid),
      synced: account.state.progressSync, calls: qa.calls, guarded: GHProgress === qa.bridge,
      guestUnchanged: qa.guestSave === localStorage.getItem(GHProgress.profileKey),
      profile: GHProgress.readProfile(), ledger: account.progress.snapshot(),
      local: { ...saved.own, ...saved.unlocks }, cloud: JSON.parse(qa.cloud[key]).p,
      unlocks: qa.cloud[unlocksKey] && JSON.parse(qa.cloud[unlocksKey]),
      localKills: JSON.parse(localStorage.getItem('gh_toy_pending_v1_' + qa.uid + '_' + qa.component)),
      cloudKills: JSON.parse(qa.cloud['gh_kills_v1_' + qa.component]), scores: qa.scores,
    };
  });
  assert.ok(state.owner && state.guarded && state.guestUnchanged);
  assert.equal(state.synced, 'synced');
  assert.deepEqual(state.calls, { recordKill: 0, awardMatch: 0 });
  const cloud = profile({ ...state.cloud, ...(state.unlocks && decodeUnlocksCompact(state.unlocks)) });
  for (const saved of [state.ledger, state.local, cloud]) assert.deepEqual(saved, state.profile);
  const counters = { ...state.profile, unlockedAttachments: {}, unlockedWeapons: [] };
  assert.deepEqual(counters, expected);
  for (const kills of [state.localKills, state.cloudKills])
    assert.deepEqual(kills, { online: 5, training: 0 });
  assert.deepEqual(state.scores, [5]);
  return { profile: state.profile, synced: state.synced, calls: state.calls, scores: state.scores };
}

async function run(page, engine) {
  const url = origin + (engine ? '/?online=engine' : '/');
  const item = { url };
  report.checks.push(item);
  await page.context().route('**/*', route => {
    const source = new URL(route.request().url()).origin;
    if (source === origin) return route.continue();
    report.errors.push('Blocked ' + source);
    return route.abort();
  });
  page.on('pageerror', error => report.errors.push(error.stack));
  await page.addInitScript(configureGraphics);
  await page.addInitScript(setup, { origin, seed });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(page);
  assert.equal(await page.evaluate(guardBridge), engine);
  await page.locator('#pg-main [data-act=toy-profile-action]').click();
  await wait(page, () => GHToyAccess.account.state.status === 'ready' && GHProgress.readProfile().kills === 4);
  assert.deepEqual(await page.evaluate(() => {
    const p = GHProgress.readProfile();
    return [p.xp, p.weapons.ar.kills, GHProgress.readLoadout().primary,
      +document.querySelector('#pcard .pc-lvl b').textContent, document.querySelector('#mastery [data-w=ar] .mc').textContent.trim()];
  }), [650, 4, 'ar', 1, '1/10']);
  await play(page, engine, item);
  const end = item.end = await page.evaluate(inspectReport);
  assert.equal(end.ends.length, 1);
  assert.deepEqual(end.medals, [1, 1], 'one confirmed headshot elimination and a one-kill streak');
  assert.equal(end.finished, 'false', 'both paths must complete on the shared report clock');
  const verified = end.ends[0].shotStats;
  assert.ok(verified?.shots > 0 && verified.hits > 0 && verified.hits <= verified.shots,
    'the actual shooter must receive private hits');
  assert.deepEqual(end.shotDisplay, [Math.round(verified.hits / verified.shots * 100) + '%',
    verified.shots.toLocaleString('en-US')], 'no local prediction or native zero in final accuracy');
  assert.deepEqual([end.ends[0].winner, end.ends[0].scores, end.scoreLine, end.board], [end.winner, end.scores, end.scores, 10]);
  assert.deepEqual([end.me.score, end.me.kills, end.performance], [100, 1, [100, 1]]);
  const won = end.winner === end.me.team, gain = won ? 700 : 350;
  const expected = profile(seed);
  Object.assign(expected, { xp: seed.xp + gain, matches: 2, wins: Number(won), kills: 5 });
  const ar = expected.weapons.ar;
  ar.kills++;
  ar.headshots++;
  ar[item.battle.kills[0].ads ? 'adsKills' : 'hipfireKills']++;
  assert.deepEqual([end.gained, end.rank, end.xp, end.career],
    [[gain], [2], [expected.xp - 1000, 1700], [2, Number(won), 5, expected.xp]]);
  assert.equal(end.unlock.length, 1);
  assert.equal(await page.locator('#pg-end .e-camo:not(.new) .cn i').first().textContent(), '+1');
  assert.match(end.unlock[0], /DUNE|沙丘/i);
  item.save = await checkSave(page, expected);
  const photo = name => page.screenshot({ path: out + '/' + (engine ? 'engine-' : 'default-') + name + '.jpg', quality: 88 });
  await photo('report');
  // Inspect each presentation synchronously. Waiting for the final page alone
  // misses intermediate room joins or the native 190 ms outgoing-page fade.
  await page.evaluate(() => {
    const menus = GH.debug.ctx.hud.menus;
    qa.returns = [];
    qa.stopWatching = menus._router.onVisibilityChange(() => {
      if (menus.root.classList.contains('hidden')) return;
      const ghosts = Object.entries(menus.pages).filter(([id, element]) =>
        id !== menus.page && element.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
      qa.returns.push({ active: menus.page, ghosts: ghosts.map(([id]) => id) });
    });
  });
  await page.locator('#pg-end [data-act=tomenu]').click();
  await wait(page, () => GH.debug.ctx.hud.menus.page === 'main' && qa.host.readyState === WebSocket.CLOSED &&
    !document.body.classList.contains('online-session') && !document.querySelector('#training-layer'));
  assert.equal(await page.locator('#pg-end .e-col, #pg-end [data-roll]').count(), 0,
    'closed result must not retain personal fields');
  await page.evaluate(() => qa.guest.send(JSON.stringify({ type: 'leave' }) + '\n'));
  await wait(page, () => qa.guest.readyState === WebSocket.CLOSED);
  item.returns = await page.evaluate(async () => {
    qa.stopWatching();
    const animations = document.querySelector('#pg-main').getAnimations();
    await Promise.all(animations.filter(a => Number.isFinite(a.effect.getComputedTiming().endTime))
      .map(a => a.finished.catch(() => {})));
    return qa.returns;
  });
  assert.deepEqual(item.returns, [{ active: 'main', ghosts: [] }]);
  await page.locator('#pg-main [aria-controls=mastery]').click();
  const home = item.home = await page.evaluate(() => {
    const read = selector => {
      const el = document.querySelector('#pg-main ' + selector);
      if (!el?.checkVisibility({ visibilityProperty: true })) throw Error('Hidden menu field ' + selector);
      return el.innerText.replaceAll(',', '').match(/\d+/g).map(Number);
    };
    return { rank: read('#pcard .pc-lvl b'), xp: read('#pcard .pc-xp span:first-child'),
      kills: read('#mastery [data-w=ar] .mn i'), camos: read('#mastery [data-w=ar] .mc') };
  });
  assert.deepEqual(home, { rank: [2], xp: end.xp, kills: [5], camos: [2, 10] });
  assert.deepEqual(await checkSave(page, expected), item.save);
  await photo('home');
  assert.deepEqual(report.errors, []);
  console.log('PASS', url, 'AR 4 → 5, DUNE, XP', expected.xp, 'rank 2, local and cloud match, no legacy calls');
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir(out, { recursive: true });
console.log(out);
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  for (const engine of only ? [only === '--engine'] : [true, false]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
    try { await run(page, engine); }
    catch (error) {
      report.failure = { engine, error: error.stack, diagnostics: await readRoomDiagnostics(page),
        details: await page.evaluate(() => ({
          calls: qa.calls, shots: qa.shots, hits: qa.hits, lastHit: qa.lastHit, unlocks: qa.unlocks,
          me: qa.me, other: qa.other, kills: qa.kills, ends: qa.ends, page: GH.debug.ctx.hud.menus.page,
        })).catch(String) };
      await page.screenshot({ path: out + '/failure.jpg', timeout: 10000 }).catch(() => {});
      throw error;
    } finally { await page.context().close(); }
  }
} finally {
  await browser.close();
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
}
