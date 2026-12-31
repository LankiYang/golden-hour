// Run with the local QA server. Use --map=hotel to exercise just one scene.
// The original game owns the countdown, outcome, guest save and menu callbacks.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { xpForRank } from '../../client/rank-progress.js';
import { trainingByMap } from '../../client/training-modes.js';
import { configureGraphics, readRoomDiagnostics, waitForMenu } from './browser.mjs';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' }, map: { type: 'string' },
} });
const base = new URL(values.base);
assert.ok(base.protocol === 'http:' && base.hostname === '127.0.0.1' && !base.username && !base.password &&
  !base.search && !base.hash && base.pathname === '/', 'Use a local QA server on 127.0.0.1');
const response = await fetch(new URL('assets/maps/catalog.json', base), {
  redirect: 'error', signal: AbortSignal.timeout(10000),
});
assert.equal(response.status, 200);
const catalog = await response.json();
const profiles = trainingByMap(catalog.training, new Map(catalog.maps.map(m => [m.id, m])), catalog.teamVariants);
const classic = catalog.maps.filter(m => profiles.get(m.id)?.classic).map(m => m.id);
const selected = values.map?.split(',') ?? classic;
assert.ok(selected.length && selected.every(id => classic.includes(id)), 'Choose a classic map from ' + classic);
if (!values.map) for (const id of ['hotel', 'sublevel-07', 'shipment', 'terminal', 'nuketown'])
  assert.ok(classic.includes(id), 'Missing classic map ' + id);

const cap = xpForRank(55);
const seed = { xp: cap - 350, matches: 200, wins: 120, kills: 4,
  weapons: { ar: { kills: 4, headshots: 1 } }, allAttachmentsUnlocked: false };
const out = '.local/integration/classic-report-' + Date.now();
const report = { url: new URL('?training=native', base).href, selected, rounds: [], errors: [] };

function observe() {
  const { hud } = GH.debug.ctx, { menus } = hud;
  const { account } = GHToyAccess;
  const qa = window.qa = { page: menus.pages.end, ends: [], opened: 0, again: 0, quit: 0, login: false };
  function checkGuest() {
    if (account.isToy || account.state.authenticated || account.state.status !== 'anonymous' ||
        account.onlineIdentityKey || window.toy || document.getElementById('bilibili-login-required')) qa.login = true;
  }
  qa.checkGuest = checkGuest;
  checkGuest();
  account.addEventListener('change', checkGuest);
  menus._router.onVisibilityChange(() => {
    checkGuest();
    if (menus.page === 'end') qa.opened++;
  });
  const end = hud.cb.onMatchEnd;
  hud.cb.onMatchEnd = function(...args) {
    const result = end.apply(this, args);
    const root = qa.page;
    qa.ends.push({
      busy: root.getAttribute('aria-busy'), reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      effects: root.getAnimations({ subtree: true }).filter(a => !(a instanceof CSSTransition)).length,
    });
    return result;
  };
  for (const [action, key] of [['onAgain', 'again'], ['onQuit', 'quit']]) {
    const original = menus.cb[action];
    menus.cb[action] = function(...args) {
      qa[key]++;
      return original.apply(this, args);
    };
  }
}

function inspect() {
  qa.checkGuest();
  const { match } = GH.debug.ctx, root = qa.page;
  const all = selector => [...root.querySelectorAll(selector)];
  const text = selector => all(selector).map(el => el.textContent.trim());
  const numbers = selector => text(selector).map(s => Number(s.replaceAll(',', '')));
  const totals = ({ xp, matches, wins, kills }) => [xp, matches, wins, kills];
  return {
    guest: !qa.login, ends: qa.ends.length, opened: qa.opened, firstFrame: qa.ends.at(-1),
    busy: root.getAttribute('aria-busy'), samePage: root === document.querySelector('#pg-end'),
    title: text('.e-k,.e-t'), scores: numbers('.e-s b'), actual: [...match.scores],
    rows: all('#e-board .rw:not(.hd)').length, self: all('#e-board .rw.me').length,
    actions: all('.e-btns button').map(el => [el.dataset.act, el.textContent.trim(), el.disabled]),
    gained: numbers('.e-xp [data-roll]'), playerScore: match.player.score, career: numbers('.e-career b'),
    rank: text('#e-lv,#e-into,#e-next'), bar: root.querySelector('#e-bar')?.style.transform,
    profile: totals(GHProgress.readProfile()), saved: totals(JSON.parse(localStorage.getItem(GHProgress.profileKey))),
  };
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
const wait = fn => page.waitForFunction(fn, null, { timeout: 90000 });
const click = selector => page.locator(selector).click({ timeout: 20000 });

async function round(id, replay, playAgain) {
  const n = report.rounds.length + 1, name = catalog.manifests[id].name;
  console.log('Classic training', n, id, replay ? 'replay' : 'deploy');
  await wait(() => {
    const loading = document.getElementById('match-loading');
    const error = document.getElementById('training-status')?.textContent;
    if (loading.hidden && error) throw Error(error);
    return loading.hidden && GH.G.state === 'playing' && GH.debug.match.state === 'live';
  });
  const before = await page.evaluate(replay => {
    const { match, hud } = GH.debug.ctx;
    if (document.querySelector('#training-layer') || document.body.classList.contains('online-session') ||
        match.bots.length !== 9 || hud.menus.page || qa.page.childElementCount || qa.page.hasAttribute('aria-busy'))
      throw Error('Expected classic training with a clean result page');
    const { xp, matches, wins, kills } = GHProgress.readProfile();
    // Expire the real match clock with a decisive lead. The game can still
    // record bot eliminations in slow motion before settling the final score.
    match.scores[replay ? 1 : 0] = 20;
    match.time = .001;
    return [xp, matches, wins, kills];
  }, replay);
  assert.deepEqual(before, report.rounds.at(-1)?.profile ?? [seed.xp, seed.matches, seed.wins, seed.kills]);
  await wait(() => {
    if (GH.debug.ctx.hud.menus.page !== 'end') return false;
    if (!qa.page.hasAttribute('aria-busy')) throw Error('Classic match bypassed the shared report');
    return GH.G.state === 'over' && qa.page.getAttribute('aria-busy') === 'false';
  });
  const data = await page.evaluate(inspect);
  report.rounds.push({ id, replay, ...data });
  assert.ok(data.guest && data.samePage);
  assert.deepEqual([data.ends, data.opened, data.busy], [n, n, 'false']);
  assert.equal(data.firstFrame.reduced, !replay);
  assert.equal(data.firstFrame.busy, replay ? 'true' : 'false');
  if (!replay) assert.equal(data.firstFrame.effects, 0);
  assert.deepEqual(data.title, ['单人训练 · ' + name, replay ? '失败' : '胜利']);
  assert.deepEqual(data.actions, [['again', '再来一局', false], ['tomenu', '主菜单', false]]);
  assert.deepEqual(data.scores, data.actual);
  assert.deepEqual([data.rows, data.self], [10, 1]);
  const gained = data.playerScore + (replay ? 250 : 600);
  const [xp, matches, wins, kills] = before;
  assert.deepEqual(data.gained, [gained]);
  assert.deepEqual(data.profile, [xp + gained, matches + 1, wins + Number(!replay), kills]);
  assert.deepEqual(data.saved, data.profile);
  assert.deepEqual(data.career, [matches + 1, wins + Number(!replay), kills, xp + gained]);
  assert.deepEqual(data.rank, ['55', '额外 ' + (xp + gained - cap).toLocaleString('en-US') + ' 经验', '满级']);
  assert.equal(data.bar, 'scaleX(1)');
  if (!process.env.GH_QA_SKIP_SCREENSHOTS)
    await page.screenshot({ path: out + '/' + n + '-' + id + '.jpg', quality: 85 });
  if (playAgain) await page.emulateMedia({ reducedMotion: 'no-preference' });
  await click('#pg-end .e-btns [data-act=' + (playAgain ? 'again' : 'tomenu') + ']');
  if (playAgain) await wait(() => GH.G.state === 'playing');
  else await wait(() => GH.G.state === 'menu' && GH.debug.ctx.hud.menus.page === 'main');
  const left = await page.evaluate(() => {
    qa.checkGuest();
    return [qa.login, qa.page.childElementCount, qa.page.hasAttribute('aria-busy'),
      qa.ends.length, qa.opened, qa.again, qa.quit, GHProgress.readProfile().matches];
  });
  assert.deepEqual(left, [false, 0, false, n, n, 1, n - 1, matches + 1]);
  assert.deepEqual(report.errors, []);
}

try {
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('worker', worker => {
    if (worker.url().includes('solo-worker.js')) report.errors.push('Unexpected training worker');
  });
  await page.context().route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === base.origin && ['GET', 'HEAD'].includes(request.method())) return route.continue();
    report.errors.push('Blocked request to ' + url.origin);
    return route.abort();
  });
  await page.context().routeWebSocket('**/*', socket => {
    report.errors.push('Unexpected WebSocket');
    return socket.close();
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(({ origin, seed }) => {
    if (location.origin !== origin) return;
    window.WebTransport = window.RTCPeerConnection = undefined;
    localStorage.setItem('golden-hour-profile-v1', JSON.stringify(seed));
  }, { origin: base.origin, seed });
  await page.goto(report.url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(page, '#training-map', 150000);
  await page.evaluate(observe);
  for (const [index, id] of selected.entries()) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await click('#pg-main [data-act=training]');
    await click('#training-map [data-map="' + id + '"]');
    await page.locator('#training-mode-tabs').getByRole('radio', { name: '经典训练', exact: true }).click();
    assert.equal(await page.locator('#training-mode-tabs [aria-checked=true]').textContent(), '经典训练');
    await click('#training-start');
    await round(id, false, index === 0);
    if (!index) await round(id, true, false);
  }
  report.ok = true;
  console.log('Classic guest reports passed', report.rounds.length, out);
} catch (error) {
  report.failure = String(error);
  report.diagnostics = await readRoomDiagnostics(page);
  console.error(out, report.diagnostics);
  throw error;
} finally {
  await browser.close();
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
}
