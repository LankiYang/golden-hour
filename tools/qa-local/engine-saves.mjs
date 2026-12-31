// With tools/qa-local/server.go running, use node tools/qa-local/engine-saves.mjs.
// The control port is exclusive for this run. All saves live in a disposable
// browser context or these two in-memory SDK accounts. No external SDK loads.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ProgressLedger, profile } from '../../client/progress-ledger.js';
import { finishDrill, inspectReport, observeDrill, playDrill } from './progression-drill.mjs';

const { values } = parseArgs({ options: {
  realtime: { type: 'boolean' }, out: { type: 'string', default: '.local/integration/engine-saves-' + Date.now() },
} });
const out = resolve(values.out);
await mkdir(out, { recursive: true });
const base = 'http://127.0.0.1:18095';
const socket = 'ws://127.0.0.1:18095/api/socket';
const settings = 'golden-hour-settings-v1', builds = 'golden-hour-builds-v1', guestKey = 'golden-hour-profile-v1';
const component = 'qa_engine_saves';
const ids = { a: 'toid_v1_k01_' + 'A'.repeat(44), b: 'toid_v1_k01_' + 'C'.repeat(44) };
const seed = {
  [settings]: { quality: 'low', renderVersion: 4, renderScale: .5, antialias: 'off',
    primary: 'rpk', sens: 1.25, master: .8, music: 0 },
  'golden-hour-hud-v1': { xhair: 'lime', minimap: 'fixed', hudScale: 1, hints: false, seen: 7, k9seen: 3 },
  [guestKey]: { xp: 3200, matches: 12, wins: 6, kills: 132, weapons: {
    rpk: { kills: 132, headshots: 26, adsKills: 60 },
  } },
  [builds]: { rpk: { camo: 'gold', magazine: 'rpk75' }, pistol: { muzzle: 'suppressor' } },
};
const clouds = {
  a: {
    gh_growth_v1_old: JSON.stringify({ v: 1, p: { xp: 900, matches: 3, wins: 1, kills: 6,
      allAttachmentsUnlocked: true, weapons: { ar: [6, 1, 2] } } }),
    gh_kills_v1_old: JSON.stringify({ online: 6, training: 0 }),
    gh_loadout_v1: JSON.stringify({ v: 1, at: 1, device: 'old', value: {
      primary: 'm200', builds: { ar: ['reflex', '', '', '', '', 'dune'], m200: ['m200long'] },
    } }),
  }, b: {},
};
const writes = [], scores = [], errors = [];
const report = { origin: base, realtime: !!values.realtime, boots: [], rounds: [], writes, scores, errors };
let owner = 'a', runtime, scripts, multiplayer = false;

function offlineToy(key, data) {
  if (key === 'id') return { toyOpenId: ids[owner], nickname: '同名玩家' };
  if (key === 'read') return clouds[owner];
  if (key === 'write') {
    writes.push({ owner, keys: Object.keys(data) });
    Object.assign(clouds[owner], data);
    return;
  }
  if (key === 'rank') {
    const score = scores.findLast(entry => entry.owner === owner)?.score ?? (owner === 'a' ? 6 : 0);
    return { ranked: score > 0, score };
  }
  if (key === 'score') { scores.push({ owner, score: data }); return; }
  errors.push('Unexpected SDK operation ' + key);
}

function installMock(origin) {
  if (location.origin !== origin) return;
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibilitoy.com/offline-qa' });
  window.toy = {
    isSupport: async method => ['submitScore', 'setCloudStorage'].includes(method),
    getUserProfile: () => window.offlineToy('id'),
    getCloudStorage: () => window.offlineToy('read'),
    setCloudStorage: fields => window.offlineToy('write', fields),
    getMyRank: () => window.offlineToy('rank'),
    getRankList: async () => [],
    submitScore: ({ score }) => window.offlineToy('score', score),
  };
  const qa = window.qa = {
    stats: () => document.querySelector('#online-room')?.matchStats?.(),
    shots: 0, hits: 0, kills: [], ends: [], solo: { ends: [], kills: [] },
  };
  // Observe the local simulator's output, independently of the report UI.
  window.Worker = class extends Worker {
    constructor(url, options) {
      super(url, options);
      if (!String(url).includes('/solo-worker.js')) return;
      const { solo } = qa;
      this.addEventListener('message', ({ data }) => {
        if (data instanceof Uint8Array) return;
        const event = typeof data === 'string' ? JSON.parse(data) : data;
        if (event.type === 'welcome') solo.id = event.id;
        if (event.type === 'kill' && event.killer === solo.id) solo.kills.push(event);
        if (event.type === 'round-end') solo.ends.push(event);
        if (event.type === 'room' && event.phase === 'over') solo.room = event;
      });
    }
  };
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--disable-gpu-shader-disk-cache', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const storage = Object.entries(seed).map(([name, value]) => ({ name, value: JSON.stringify(value) }));
storage.push({ name: 'gh_toy_component_v1', value: component });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 720 }, serviceWorkers: 'block',
  storageState: { cookies: [], origins: [{ origin: base, localStorage: storage }] },
});
const page = await ctx.newPage();
await page.exposeFunction('offlineToy', offlineToy);
await ctx.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== base || !multiplayer && url.pathname.startsWith('/api/')) {
    errors.push('Blocked ' + url.origin + url.pathname);
    return route.abort();
  }
  if (url.pathname.endsWith('/dist/game.js')) {
    scripts++;
    if (runtime === 'engine') { errors.push('Engine requested legacy bundle'); return route.abort(); }
  }
  return route.continue();
});
await ctx.routeWebSocket(url => !multiplayer || url.href !== socket, route => {
  errors.push('Blocked socket ' + route.url());
  return route.close();
});
page.on('pageerror', e => errors.push(e.stack));
await page.addInitScript(installMock, base);
await page.addInitScript(observeDrill);
page.setDefaultTimeout(18000);
const click = selector => page.locator(selector).click();
const wait = (fn, arg, timeout = 18000) => page.waitForFunction(fn, arg, { timeout });
const state = () => page.evaluate(() => ({
  card: document.querySelector('#loadcard')?.innerText,
  status: document.querySelector('[data-toy-save-state]')?.textContent,
  stats: document.querySelector('#pcard')?.innerText,
  career: [...document.querySelectorAll('#pcard .pc-stats b')].map(b => b.textContent),
  error: document.querySelector('#online-error:not([hidden])')?.textContent,
  phase: qa.room?.phase, soloEnd: !!qa.solo.room, shots: qa.shots, hits: qa.hits,
  tab: document.querySelector('#gs-tabs .tab.on')?.dataset.w,
  view: document.querySelector('.page.on')?.id,
  primary: JSON.parse(localStorage.getItem('golden-hour-settings-v1')).primary,
}));
const read = key => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const old = () => page.evaluate(() => ({
  loadout: GHProgress.readLoadout(), profile: GHProgress.readProfile(), settings: {
    sens: GH.debug.ctx.settings.sens, master: GH.debug.ctx.settings.master,
  },
}));
const go = async next => {
  runtime = next;
  scripts = 0;
  await page.goto(base + '/?runtime=' + next, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await wait(() => {
    if (document.querySelector('#startup-error')?.hidden === false) throw Error('startup failed');
    return document.querySelector('#startup')?.hidden && !!document.querySelector('#pg-main.on #loadcard');
  }, null, 90000);
  report.boots.push({ runtime, legacyRequests: scripts });
  console.log('Guest lobby', next);
  assert.equal(scripts, next === 'engine' ? 0 : 1);
  if (next === 'engine') assert.equal(await page.evaluate(() => typeof window.GH), 'undefined');
};
const smith = async id => {
  await click('#loadcard');
  await click('#gs-tabs [data-w=' + id + ']');
  await click('#pg-gunsmith [data-m=att]');
};
const edit = async (slot, id, update = true) => {
  await click('#pg-gunsmith .slot[data-slot=' + slot + ']');
  const selector = '#gs-opts .opt[data-id=' + id + ']';
  if (update) await click(selector);
  await page.locator(selector + '.on').waitFor();
};
const back = async () => {
  await click('#pg-gunsmith .backb');
  await page.locator('#pg-main.on').waitFor();
};
const sync = async () => {
  await click('#pg-main [data-act=toy-profile-action]');
  await wait(() => document.querySelector('[data-toy-save-state]')?.textContent === '成长云档已同步' &&
    !document.querySelector('#pg-main [data-act=toy-profile-action]')?.disabled);
  assert.deepEqual(errors, []);
};

function cloudProfile() {
  // An independent reader gets neither the local pending component nor a
  // reference to the active menu. Missing or double-counted uploads fail here.
  const reader = new ProgressLedger(null);
  reader.open({ identity: ids.a, component: 'anotherDevice', data: clouds.a });
  return reader.snapshot();
}

async function soloRound() {
  await click('#pg-main [data-act=training]');
  await click('#training-map [data-map=killhouse]');
  await click('#training-mode-tabs [role=radio]:has-text("团队死斗")');
  await click('#training-start');
  await wait(() => {
    const game = document.querySelector('#training-layer')?.stats?.();
    return game?.phase === 'live' && game.stage === 'playing' && game.me?.alive;
  }, null, 90000);
  const workers = page.workers().filter(w => new URL(w.url()).pathname.endsWith('/solo-worker.js'));
  assert.equal(workers.length, 1);
  // As in training-lifecycle, batch the real simulation steps. The Go worker
  // still owns every shot, the roster and the end condition.
  if (!values.realtime) await workers[0].evaluate(() => {
    const step = self.soloStep;
    self.soloStep = () => { for (let i = 0; i < 20; i++) step(); };
  });
  await wait(() => qa.solo.room, null, values.realtime ? 540000 : 120000);
  return page.evaluate(() => {
    const { id, room, kills, ends } = qa.solo;
    return { ends, kills, me: room.players.find(p => p.id === id), winner: room.winner };
  });
}

async function onlineRound() {
  multiplayer = true;
  const seats = await playDrill(page, true);
  const battle = await page.evaluate(() => ({
    shots: qa.shots, hits: qa.hits, kills: qa.kills, witnessed: qa.guestKill,
  }));
  assert.ok(battle.shots >= battle.hits && battle.hits > 0);
  assert.deepEqual(battle.kills, [battle.witnessed]);
  assert.equal(battle.witnessed.killer, seats.host);
  assert.equal(battle.witnessed.victim, seats.guest);
  assert.equal(battle.witnessed.weapon, 'ar');
  await finishDrill(seats);
  await wait(() => qa.room?.phase === 'over');
  const { ends, me, winner } = await page.evaluate(inspectReport);
  return { ends, me, winner, kills: battle.kills };
}

async function verifyRound(mode) {
  const before = cloudProfile(), uploads = writes.length;
  const online = mode === 'online';
  const { ends, kills, me, winner } = await (online ? onlineRound() : soloRound());
  assert.equal(ends.length, 1);
  assert.equal(ends[0].winner, winner);
  assert.equal(me.kills, online ? 1 : 0);
  assert.equal(kills.length, me.kills);
  const won = me.team === winner, gain = (won ? 600 : 250) + me.kills * 100;
  const expected = structuredClone(before);
  expected.xp += gain;
  expected.matches++;
  expected.wins += Number(won);
  for (const event of kills) {
    expected.kills++;
    const weapon = expected.weapons[event.weapon];
    weapon.kills++;
    weapon.headshots += Number(!!event.head);
    weapon[event.ads ? 'adsKills' : 'hipfireKills']++;
    weapon.longshots += Number(event.range >= 35);
    weapon.multikills += Number(!!event.multikill);
  }
  await wait(() => document.querySelector('#pg-end.on[aria-busy=false]') &&
    document.querySelector('[data-toy-save-state]')?.textContent === '成长云档已同步', null, 60000);
  const result = await page.evaluate(() => {
    const numbers = selector => [...document.querySelectorAll('#pg-end ' + selector)]
      .map(el => Number(el.textContent.replace(/[^0-9]/g, '')));
    return { gained: numbers('.e-xp [data-roll]'), career: numbers('.e-career b') };
  });
  assert.deepEqual(result, { gained: [gain], career: [expected.matches, expected.wins, expected.kills, expected.xp] });
  const key = 'gh_growth_v1_' + component;
  assert.equal(writes.slice(uploads).filter(w => w.keys.includes(key)).length, 1);
  assert.deepEqual(cloudProfile(), expected);
  const pending = await read('gh_growth_pending_v1_' + ids.a + '_' + component);
  assert.deepEqual(pending.own, profile(JSON.parse(clouds.a[key]).p));
  const counts = { online: expected.kills - 6, training: 0 };
  assert.deepEqual(await read('gh_toy_pending_v1_' + ids.a + '_' + component), counts);
  assert.deepEqual(JSON.parse(clouds.a['gh_kills_v1_' + component] ?? '{"online":0,"training":0}'), counts);
  assert.deepEqual(scores, counts.online ? [{ owner: 'a', score: 7 }] : []);
  const saved = structuredClone({ clouds, writes, scores });
  await click('#pg-end [data-act=tomenu]');
  await wait(() => document.querySelector('#pg-main.on') && !document.querySelector('#training-layer'));
  if (online) {
    await wait(() => qa.host.readyState === WebSocket.CLOSED);
    await page.evaluate(() => qa.guest.send(JSON.stringify({ type: 'leave' }) + '\n'));
    await wait(() => qa.guest.readyState === WebSocket.CLOSED);
    multiplayer = false;
  }
  await sync();
  assert.deepEqual({ clouds, writes, scores }, saved, 'leaving and syncing must never settle the match again');
  assert.equal(await page.locator('#pg-end .e-col, #pg-end [data-roll]').count(), 0);
  const round = { mode, gain, won, matches: expected.matches, kills: expected.kills, xp: expected.xp,
    confirmedKills: me.kills, writes: writes.length - uploads };
  report.rounds.push(round);
  console.log('PASS', round);
  return expected;
}

try {
  await go('legacy');
  assert.equal((await old()).loadout.builds.rpk.camo, 'gold');
  await smith('rpk');
  await edit('optic', 'rpkscope');
  await back();
  const guest = (await old()).profile;
  assert.equal(guest.kills, 132);
  assert.equal(guest.allAttachmentsUnlocked, true);
  assert.equal((await read(builds)).rpk.optic, 'rpkscope');
  await sync();
  assert.equal((await old()).profile.kills, 6);
  await smith('m200');
  await edit('magazine', 'm200ext');
  await back();
  await sync();
  assert.equal((await old()).loadout.builds.m200.magazine, 'm200ext');
  await go('engine');
  assert.match((await state()).card, /RPK/);
  await smith('rpk');
  await edit('optic', 'rpkscope', false);
  await click('#pg-gunsmith [data-m=camo]');
  await page.locator('#gs-opts .cm[data-id=gold].on').waitFor();
  await click('#gs-tabs [data-w=m200]');
  await click('#pg-gunsmith [data-m=att]');
  await edit('optic', 'm200prism');
  await click('#gs-equip');
  await back();
  const guestBuilds = await read(builds);
  assert.equal(guestBuilds.rpk.camo, 'gold');
  assert.equal(guestBuilds.m200.optic, 'm200prism');
  assert.equal((await read(settings)).primary, 'm200');
  await sync();
  await smith('m200');
  await edit('magazine', 'm200ext', false);
  await click('#gs-tabs [data-w=ar]');
  await edit('optic', 'holo');
  await click('#gs-equip');
  await back();
  await sync();
  await click('#pg-main .mw-top-nav [data-act=settings]');
  await click('#pg-settings .tab[data-tab=audio]');
  await click('#pg-settings [data-row="audio:0"] input[type=range]');
  await click('#pg-settings [data-act=back]');
  const audio = (await read(settings)).master;
  assert.notEqual(audio, .8);
  assert.equal((await read(settings)).primary, 'm200');
  assert.deepEqual(await read(guestKey), guest);
  assert.deepEqual(await read(builds), guestBuilds);
  await verifyRound('training');
  const expected = await verifyRound('online');
  const saved = structuredClone({ clouds, writes, scores });
  owner = 'b';
  await go('engine');
  assert.match((await state()).card, /M200/);
  await sync();
  const fresh = await state();
  assert.match(fresh.card, /KR-7/);
  assert.deepEqual(fresh.career, ['0', '0', '0%', '0']);
  assert.deepEqual(await read('gh_toy_pending_v1_' + ids.b + '_' + component), { online: 0, training: 0 });
  assert.deepEqual(clouds.b, {});
  owner = 'a';
  await go('legacy');
  const restored = await old();
  assert.equal(restored.settings.master, audio);
  assert.equal(restored.settings.sens, 1.25);
  assert.equal(restored.loadout.primary, 'm200');
  assert.equal(restored.loadout.builds.m200.optic, 'm200prism');
  assert.equal(restored.loadout.builds.rpk.camo, 'gold');
  assert.equal(restored.loadout.builds.rpk.optic, 'rpkscope');
  assert.equal(restored.loadout.builds.pistol.muzzle, 'suppressor');
  assert.deepEqual(restored.profile, guest);
  await sync();
  const signed = await old();
  assert.equal(signed.loadout.primary, 'ar');
  assert.equal(signed.loadout.builds.ar.optic, 'holo');
  assert.equal(signed.loadout.builds.ar.camo, 'dune');
  assert.equal(signed.loadout.builds.m200.magazine, 'm200ext');
  assert.deepEqual(signed.profile, expected);
  assert.deepEqual({ clouds, writes, scores }, saved);
  assert.deepEqual(await read(builds), guestBuilds);
  assert.deepEqual(clouds.b, {});
  assert.deepEqual(errors, []);
  report.ok = true;
  console.log('PASS legacy → engine → legacy, isolated guest and two same-name accounts', out);
} catch (err) {
  report.failure = { details: err.stack, state: await state().catch(String) };
  console.error('Failed', report.failure.state, errors.slice(0, 4), writes, scores);
  throw err;
} finally {
  await browser.close();
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
