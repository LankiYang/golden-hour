// Run against tools/qa-local/server.go with node tools/qa-local/report-identity.mjs.
// Each case gets a real room and two disposable Toy accounts in a fresh context.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { recordCombatKill } from '../../client/combat-progress.js';
import { emptyProfile, profile } from '../../client/progress-ledger.js';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';

const base = 'http://127.0.0.1:18095';
const out = '.local/w22/report-identity-' + Date.now();
const report = { checks: [], errors: [] };

// Exercise the same unlock rule as play. Only this local profile is seeded.
// The actual room still decides the score, shot counters and XP award.
const delta = emptyProfile(), earned = [];
for (let i = 0; i < 5; i++) earned.push(...recordCombatKill(delta, 'ar', false));
assert.deepEqual(earned.map(camo => camo.id), ['dune']);

function setup(origin) {
  if (location.origin !== origin) return;
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const qa = window.qa = {
    who: 'A', cloud: { A: {}, B: {} }, scores: [], uid: () => 'toid_v1_k01_' + qa.who.repeat(44),
  };
  window.toy = {
    isSupport: async name => ['setCloudStorage', 'submitScore'].includes(name),
    getUserProfile: async () => ({ nickname: 'QA-' + qa.who, toyOpenId: qa.uid() }),
    getCloudStorage: async () => structuredClone(qa.cloud[qa.who]),
    setCloudStorage: async data => { Object.assign(qa.cloud[qa.who], data); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [],
    submitScore: async () => { qa.scores.push(qa.who); },
  };
  window.WebTransport = window.RTCPeerConnection = undefined;
  window.WebSocket = class extends WebSocket {
    constructor(url, protocols) {
      if (String(url) !== 'ws://127.0.0.1:18095/api/socket') throw Error('Expected local QA socket');
      super(url, protocols);
      qa.socket = this;
      this.addEventListener('message', ({ data }) => {
        if (typeof data !== 'string') return;
        const event = JSON.parse(data);
        if (event.type === 'room') qa.room = event;
      });
    }
  };
}

function inspect() {
  const end = document.querySelector('#pg-end');
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const all = selector => [...end.querySelectorAll(selector)];
  const shown = selector => all(selector).filter(visible);
  const values = selector => shown(selector).map(el => el.innerText.trim());
  const fields = '.e-rank,.e-xp,.e-xpl,.e-camo,.e-career,#e-into,#e-bar,#e-lv,#e-tt,#e-emb,#e-up,#e-next,#e-rk';
  const identify = el => el.id || el.className;
  const panel = end.querySelector('#report-panel-0');
  const raw = el => el.textContent.trim();
  return {
    scores: values('.e-s b'), board: values('#e-board .rw:not(.hd)'),
    performance: values('.e-stats > div:nth-child(-n+4) b'),
    labels: values('.e-stats > div:is(:nth-child(5),:nth-child(8)) span'),
    shots: values('.e-stats > div:is(:nth-child(5),:nth-child(8)) b'),
    growth: values('#report-panel-0'), notices: values('.training-report-note'),
    privateFields: shown(fields).map(identify),
    unlock: values('.e-camo.new .cn b'), xp: values('.e-xp [data-roll]'),
    // A hidden rank, decoded XP target or camo row still belongs to the previous owner.
    dom: {
      fields: all(fields).map(identify), growth: raw(panel), notices: all('.training-report-note').map(raw),
      children: [...panel.children].map(identify), unlock: all('.e-camo.new').map(raw),
      progress: all('#report-panel-0 .e-camo:not(.new)').map(row => ({
        name: row.querySelector('.cn b')?.textContent.trim(),
        badge: row.querySelector('.cn i')?.textContent.trim(),
        goal: row.querySelector('.cr')?.textContent.trim(),
      })),
      xp: all('.e-xp [data-roll]').map(el => Number(el.dataset.roll)),
      shotRolls: all('.e-stats > div:is(:nth-child(5),:nth-child(8)) [data-roll]').map(el => el.dataset.roll),
    },
  };
}

async function waitForReport(page, during = false) {
  await page.waitForFunction(during => {
    const menus = GH.debug.ctx.hud.menus, end = document.querySelector('#pg-end');
    if (qa.room.phase !== 'over' || menus.page !== 'end' || !end) return false;
    if (during) {
      const counter = end.querySelector('.e-xp [data-roll]');
      const xp = Number(counter?.textContent.replaceAll(',', ''));
      return end.getAttribute('aria-busy') === 'true' && xp > 0 && xp < Number(counter.dataset.roll);
    }
    return end.hasAttribute('aria-busy') ? end.getAttribute('aria-busy') === 'false'
      : menus.endPhase === 9 && !menus.rolls.length;
  }, during, { timeout: 45000 });
}

function assertRevoked({ dom }) {
  assert.deepEqual(dom.children, ['training-report-note']);
  assert.deepEqual(dom.notices, [dom.growth]);
  assert.match(dom.growth, /切换.*账号|账号.*切换/);
  assert.doesNotMatch(dom.growth, /\d|XP|经验|奖励|解锁|DUNE|沙丘/i);
  for (const key of ['fields', 'xp', 'unlock', 'progress', 'shotRolls']) assert.deepEqual(dom[key], [], key);
}

async function checkSave(page, who) {
  const state = await page.evaluate(async () => {
    const { account } = GHToyAccess;
    await account.flush();
    const { localKey, key } = account.progress;
    return {
      ready: account.state.status === 'ready' && account.onlineIdentityKey === qa.uid() && localKey.includes(qa.uid()),
      who: qa.who, profile: GHProgress.readProfile(), ledger: account.progress.snapshot(),
      local: JSON.parse(localStorage.getItem(localKey)).own, awarded: JSON.parse(qa.cloud.A[key]).p,
      writesB: Object.keys(qa.cloud.B), submittedB: qa.scores.includes('B'),
    };
  });
  assert.ok(state.ready && state.who === who);
  assert.deepEqual(state.profile, state.ledger);
  assert.deepEqual([state.writesB, state.submittedB], [[], false]);
  if (who === 'B') {
    assert.deepEqual(state.profile, emptyProfile());
    assert.deepEqual(state.local, emptyProfile());
  } else {
    assert.ok(state.awarded.xp > 0 && state.awarded.matches === 1);
    for (const p of [state.profile, state.local, profile(state.awarded)])
      assert.deepEqual([p.xp, p.matches, p.kills, p.weapons.ar.kills], [state.awarded.xp, 1, 5, 5]);
  }
  return state.awarded;
}

async function run(page, engine, during) {
  const url = base + (engine ? '/?online=engine' : '/');
  await page.context().route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    if (origin === base) return route.continue();
    report.errors.push('Blocked ' + origin);
    return route.abort();
  });
  page.on('pageerror', error => report.errors.push(error.message));
  await page.addInitScript(configureGraphics);
  await page.addInitScript(setup, base);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(page);
  assert.equal(await page.evaluate(() => typeof document.querySelector('#online-room').matchStats === 'function'), engine);
  await page.locator('#pg-main [data-act=online]').first().click();
  await page.locator('#online-map [data-map=killhouse]').click();
  await page.locator('#online-create').click();
  await startRoom(page);
  await page.waitForFunction(engine => {
    const s = document.querySelector('#online-room').matchStats?.();
    return qa.room?.phase === 'live' && document.querySelector('#match-loading').hidden &&
      (engine ? s?.stage === 'playing' && s.phase === 'live' : GH.G.state === 'playing' && GH.debug.match.state === 'live');
  }, engine, { timeout: 90000 });
  const room = await page.evaluate(async ({ delta, camo, engine }) => {
    const { account } = GHToyAccess;
    if (account.onlineIdentityKey !== qa.uid()) throw Error('Expected A at kickoff');
    if (!await account.recordProgress(delta) || GHProgress.readProfile().weapons.ar.kills !== 5 ||
        account.progress.snapshot().weapons.ar.kills !== 5) throw Error('Expected A to own DUNE');
    // Only the original HUD consumes this explicit event. A mid-match
    // profile refresh itself must not count as a confirmed kill on either path.
    if (!engine) GH.debug.ctx.hud.unlock('ar', camo);
    return qa.room.room;
  }, { delta, camo: engine ? null : earned[0], engine });
  const res = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', signal: AbortSignal.timeout(5000), redirect: 'error',
    body: JSON.stringify({ Room: room, Action: 'end' }),
  });
  assert.equal(res.status, 200, await res.text());
  // Flush A's real award before changing the SDK's owner, including in the
  // early-switch case where the report may still be in its entrance animation.
  await page.waitForFunction(() => qa.room.phase === 'over' && GHProgress.readProfile().matches === 1,
    null, { timeout: 45000 });
  const award = await checkSave(page, 'A');
  await waitForReport(page, during);
  const before = await page.evaluate(inspect);
  const entry = { url, room, during, award, before };
  report.checks.push(entry);
  assert.deepEqual(before.dom.notices, []);
  for (const field of ['e-rank', 'e-career']) assert.ok(before.dom.fields.some(name => name.includes(field)));
  const arRows = before.dom.progress.filter(row => row.name?.includes('KR-7') && !!row.goal);
  assert.equal(arRows.length, 1);
  assert.equal(arRows[0].badge, '', 'Synced career kills must not count as round kills');
  if (engine) {
    assert.deepEqual(before.dom.unlock, []);
    const ar = before.dom.progress.filter(row => row.name?.includes('KR-7'));
    assert.equal(ar.length, 1);
    assert.match(ar[0].name, /TIMBERLINE|林线/i);
    assert.match(ar[0].goal, /^5\/15\s*(?:次击杀|ELIMINATIONS)$/i);
    assert.equal(ar[0].badge, '', 'Synced career kills must not count as round kills');
  } else {
    assert.equal(before.dom.unlock.length, 1);
    assert.match(before.dom.unlock[0], /DUNE|沙丘/i);
  }
  assert.deepEqual(before.dom.xp, [award.xp]);
  if (!during) {
    assert.deepEqual(before.scores, ['40', '0']);
    assert.equal(before.board.length, 10);
    assert.equal(before.performance.length, 4);
    assert.match(before.labels[0], /精准度|ACCURACY/i);
    assert.match(before.labels[1], /开火数|SHOTS FIRED/i);
    assert.equal(before.shots.length, 2);
    assert.deepEqual(before.shots, ['0%', '0']);
    assert.deepEqual(before.notices, []);
    for (const field of ['e-rank', 'e-career']) assert.ok(before.privateFields.some(name => name.includes(field)));
    if (engine) {
      assert.deepEqual(before.unlock, []);
      assert.match(before.growth.join(' '), /KR-7[^\n]*(?:TIMBERLINE|林线)\s+5\/15\b/i);
      assert.equal(before.performance[1], '0');
    } else assert.match(before.unlock.join(' '), /DUNE|沙丘/i);
    assert.equal(Number(before.xp[0].replaceAll(',', '')), award.xp);
  }

  await page.evaluate(async during => {
    if (during && document.querySelector('#pg-end').getAttribute('aria-busy') !== 'true')
      throw Error('Missed the animated switch');
    qa.who = 'B';
    await GHToyAccess.account.authorize();
    await new Promise(requestAnimationFrame);
  }, during);
  if (during) {
    assertRevoked(entry.interrupted = await page.evaluate(inspect));
    await waitForReport(page);
  }
  const after = entry.after = await page.evaluate(inspect);
  if (!during) {
    for (const key of ['scores', 'board', 'performance', 'labels']) assert.deepEqual(after[key], before[key]);
  } else {
    assert.deepEqual(after.scores, ['40', '0']);
    assert.equal(after.board.length, 10);
    assert.equal(after.performance.length, 4);
    assert.equal(after.labels.length, 2);
  }
  assert.deepEqual(after.shots, ['—', '—']);
  assert.equal(after.notices.length, 1);
  assert.match(after.notices[0], /切换.*账号|账号.*切换/);
  assert.deepEqual(after.growth, after.notices);
  assert.doesNotMatch(after.growth[0], /\d|XP|经验|奖励|解锁|DUNE|沙丘/i);
  assert.deepEqual(after.privateFields, []);
  assertRevoked(after);
  assert.deepEqual(await checkSave(page, 'B'), award);
  await page.locator('#pg-end [data-act=tomenu]').click();
  await page.waitForFunction(() => GH.debug.ctx.hud.menus.page === 'main' && qa.socket.readyState === WebSocket.CLOSED &&
    !document.body.classList.contains('online-session') && !document.querySelector('#training-layer'));
  assert.deepEqual(await checkSave(page, 'B'), award);
  assert.deepEqual(report.errors, []);
  console.log('PASS', url, during ? 'during XP' : 'after XP', before.labels, before.shots, '→', after.shots, award.xp, 'XP for A only');
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir(out, { recursive: true });
console.log(out);
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  for (const [engine, during] of [[true, false], [false, false], [true, true]]) {
    const page = await browser.newPage({ viewport: { width: 1120, height: 630 }, serviceWorkers: 'block' });
    try { await run(page, engine, during); }
    catch (error) {
      report.failure = { engine, during, error: error.stack, diagnostics: await readRoomDiagnostics(page) };
      await page.screenshot({ path: out + '/failure.jpg', timeout: 10000 }).catch(() => {});
      throw error;
    } finally { await page.context().close(); }
  }
} finally {
  await browser.close();
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
}
