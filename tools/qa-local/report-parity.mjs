// With tools/qa-local/server.go running, use node tools/qa-local/report-parity.mjs.
// Both renders use the same #pg-end, fake account and finished match. No room or award is created.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { configureGraphics, waitForMenu } from './browser.mjs';

const base = 'http://127.0.0.1:18095';
const out = '.local/w21/report-parity-' + Date.now();
const sizes = [{ width: 1600, height: 900 }, { width: 844, height: 390 }];
const seed = { xp: 2350, matches: 2, wins: 1, kills: 14, allAttachmentsUnlocked: false,
  weapons: { ar: { kills: 11, headshots: 3 }, pistol: { kills: 2, headshots: 1 } } };
const report = { url: base + '/', checks: [], errors: [] };

function setup({ base, seed }) {
  if (location.origin !== base) return;
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const component = 'qa_report_parity';
  localStorage.setItem('gh_toy_component_v1', component);
  const qa = window.qa = {
    uid: 'toid_v1_k01_' + 'Q'.repeat(44), scores: [],
    cloud: {
      ['gh_growth_v1_' + component]: JSON.stringify({ v: 1, p: seed }),
      ['gh_kills_v1_' + component]: JSON.stringify({ online: seed.kills, training: 0 }),
    },
  };
  window.toy = {
    isSupport: async name => ['setCloudStorage', 'submitScore'].includes(name),
    getUserProfile: async () => ({ nickname: '战报验收', toyOpenId: qa.uid }),
    getCloudStorage: async () => structuredClone(qa.cloud),
    setCloudStorage: async data => { Object.assign(qa.cloud, data); },
    getMyRank: async () => ({ ranked: true, score: seed.kills }), getRankList: async () => [],
    submitScore: async ({ score }) => { qa.scores.push(score); },
  };
  window.WebTransport = window.RTCPeerConnection = undefined;
}

async function profile() {
  const { account } = GHToyAccess;
  await account.flush();
  return {
    authorized: account.onlineIdentityKey === qa.uid, local: localStorage.getItem(account.progress.localKey),
    guest: localStorage.getItem(GHProgress.profileKey), profile: GHProgress.readProfile(),
    ledger: account.progress.snapshot(), cloud: qa.cloud, scores: qa.scores, primary: GHProgress.readLoadout().primary,
  };
}

function fixture() {
  // Zulu and Alpha tie on score and kills, in reverse alphabetical order.
  // The second team has a lower-kill player listed before the local player.
  const actors = [
    [0, 'Zulu', 900, 8, 11], [1, '渡鸦', 1250, 9, 10],
    [0, 'Alpha', 900, 8, 9], [1, '本机', 1250, 10, 4],
    [0, '海岸', 900, 7, 8], [1, '飞隼', 600, 6, 0],
    [0, '北风', 1250, 11, 5], [1, '暮色', 850, 8, 13],
    [0, '泉水', 200, 2, 7], [1, '南星', 750, 7, 9],
  ].map(([team, name, score, kills, deaths], i) => ({
    id: i + 1, team, name, score, kills, deaths, alive: i % 2 === 0, isPlayer: i === 3,
  }));
  actors.push({ id: 11, team: 1, name: 'K9', score: 9999, kills: 99, deaths: 0, isK9: true });
  const player = actors[3];
  player.stats = { shots: 59, hits: 23, head: 3 };
  return {
    outcome: 0, match: { actors, player, scores: [36, 40], scoreLimit: 40, time: 0 },
    stat: { base: { ar: { kills: 4 }, pistol: { kills: 1 } }, streak: 6,
      medals: { HEADSHOT: 3, 'DOUBLE KILL': 2, 'K9 TAKEDOWN': 2, BLOODTHIRSTY: 1, 'K9 DESTROYED': 1 },
      unlocked: [{ w: 'ar', camo: { id: 'dune', name: 'DUNE' } }] },
    award: { gained: 1850,
      before: { rank: 1, title: 'RECRUIT', into: 500, span: 1000, t: .5 },
      after: { rank: 2, title: 'RECRUIT', into: 1350, span: 1700, t: 1350 / 1700 } },
    score: player.score, primary: GHProgress.readLoadout().primary, profile: GHProgress.readProfile(),
    heading: '团队死斗 · 暮色酒店', boardRule: '先到 40 分',
  };
}

async function render({ version, data }) {
  const menus = GH.debug.ctx.hud.menus, page = menus.pages.end;
  if (page !== document.querySelector('#pg-end')) throw Error('Expected the live report page');
  document.body.classList.add('online-session');
  document.body.dataset.teamView = String(data.match.player.team);
  if (version === 'legacy') {
    // Read the bundled methods directly, even if the application has installed
    // an engine adapter on the live menu instance. Reuse the normal TDM labels.
    const { installReportTabs } = await import('/client/ui/report-tabs.js');
    const { prepareTeamHud } = await import('/client/modes/teams.js');
    menus.show(null);
    const native = Object.getPrototypeOf(menus);
    const ref = qa.legacy = Object.assign(Object.create(native), {
      root: menus.root, pages: { end: page }, hud: menus.hud, cb: { sound() {} }, rolls: [],
      // Keep the legacy clamp for the first rAF sample after show().
      _endFrame(dt) { return native._endFrame.call(this, Math.max(0, dt)); },
    });
    const restore = prepareTeamHud({ engine: { ctx: { hud: { menus: ref } } },
      room: { modeName: '团队死斗', mapName: '暮色酒店', capacity: 10, scoreLimit: 40 } });
    try { ref.buildEnd(data.outcome, data.match, data.award, data.stat); }
    finally { restore(); }
    installReportTabs(page);
    ref.show('end');
    return;
  }

  cancelAnimationFrame(qa.legacy.raf);
  const { renderReport } = await import('/client/ui/report-view.js');
  const { startReportAnimation } = await import('/client/ui/report-animation.js');
  renderReport(page, { ...data, swatches: GH.debug.swatches });
  const animation = startReportAnimation(page, { award: data.award, reducedMotion: true, speed: 1, sound() {} });
  animation.update(12);
  animation.dispose();
}

function inspect() {
  const root = document.querySelector('#pg-end');
  const all = (selector, parent = root) => [...parent.querySelectorAll(selector)];
  const text = node => node.textContent.trim().replace(/\s+/g, ' ');
  const labels = (selector, parent) => all(selector, parent).map(text);
  const stats = selector => all(selector).map(row => labels(':scope > span, :scope > b', row));
  const team = node => node.classList.contains('t0') ? 0 : node.classList.contains('t1') ? 1 : null;
  const badge = node => {
    const id = team(node);
    const original = document.querySelector(id === 0 ? '#embA .emblem' : '#embB .emblem');
    const paths = svg => all('path', svg).map(path => path.getAttribute('d'));
    if (!original || !paths(node).length || JSON.stringify(paths(node)) !== JSON.stringify(paths(original)))
      throw Error('Wrong badge for team ' + id);
    return id;
  };
  const rank = root.querySelector('#e-emb .rank-svg');
  const bars = all('.e-camo').map(row => {
    const bar = row.querySelector('.xpbar i'), canvas = row.querySelector('canvas');
    const painted = canvas.getContext('2d').getImageData(32, 32, 1, 1).data[3] > 0;
    const [name, extra, description] = labels('.cn b,.cn i,.cr', row);
    return { name: name.replace(/ · DUNE$/, ' · 沙丘').replace(/ · TIMBERLINE$/, ' · 林线'),
      extra, description, unlocked: row.classList.contains('new'), target: Number(bar.dataset.to),
      fill: new DOMMatrix(bar.style.transform).a, painted };
  });
  return {
    heading: labels('.e-k'), verdict: labels('.e-t'), strip: labels('.e-s span,.e-s b'),
    badges: all('.e-s .emblem, .e-mvp .emblem, #e-board .th .emblem').map(badge),
    columns: all('.e-cols > .e-col').map(panel => labels('.sech span', panel)),
    controls: labels('.report-tabs button, .e-btns button'),
    rank: labels('#e-lv,#e-tt,#e-up,#e-into,#e-next'),
    // Compare the shield and rank marks even when the growth tab is hidden.
    rankMarks: all('path', rank).map(path => path.getAttribute('d')
      .replace(/-?\d+(?:\.\d+)?/g, n => String(Number(Number(n).toFixed(3))))),
    fraction: new DOMMatrix(root.querySelector('#e-bar').style.transform).a,
    xp: labels('.e-xp,.e-xp + .e-xpl span').map(s => s.replace('计入成长的得分', '对局得分').replaceAll(',', '')),
    career: stats('.e-career > div'), camos: bars, performance: stats('.e-stats > div'),
    medals: all('.e-medals .em').map(row => {
      const svg = row.querySelector('svg.medal-svg');
      const glyph = svg.querySelector('g[fill="currentColor"]');
      return [row.title, text(row.querySelector('b')), text(svg), getComputedStyle(glyph).color];
    }),
    mvp: labels('.e-mvp span, .e-mvp b, .e-mvp i'),
    board: all('#e-board .tbl > div').map(group => ({
      team: team(group), heading: labels('.th b,.th em', group), headers: labels('.rw.hd span', group),
      rows: all('.rw:not(.hd)', group).map(row => ({
        cells: labels('span', row), me: row.classList.contains('me'), dead: row.classList.contains('dead'),
      })),
    })),
  };
}

function verify(data) {
  assert.deepEqual(data.verdict, ['胜利']);
  assert.deepEqual(data.strip, ['先锋', '36', '40', '余烬']);
  assert.deepEqual(data.badges, [0, 1, 0, 0, 1]);
  assert.deepEqual(data.columns, [
    ['进度', '', '迷彩进度'], ['你的表现', '余烬', '勋章', '9'], ['记分板', '先到 40 分'],
  ]);
  assert.deepEqual(data.controls, ['成长进度', '本局表现', '全场战绩', '再来一局', '主菜单']);
  assert.deepEqual(data.board.map(t => t.rows.map(r => r.cells[1])), [
    ['北风', 'Zulu', 'Alpha', '海岸', '泉水'], ['你', '渡鸦', '暮色', '南星', '飞隼'],
  ]);
  assert.deepEqual(data.board.flatMap(t => t.rows.filter(r => r.me).map(r => r.cells)),
    [['1', '你', '1250', '10', '4', '2.50']]);
  assert.deepEqual(data.board[1].rows[4].cells, ['5', '飞隼', '600', '6', '0', '6.00']);
  assert.deepEqual(data.mvp, ['全场 MVP', '北风', '11 杀 5 死 1,250 分']);
  assert.deepEqual(data.performance.map(([value]) => value), ['1,250', '10', '4', '2.50', '39%', '3', '6', '59', '2', '1']);
  assert.deepEqual(data.medals.map(([title]) => title), ['嗜血', '爆头', '双杀', 'K9 击倒', '击毁 K9']);
  assert.deepEqual(data.xp, ['+1850经验', '对局得分 +1250', '胜利奖励 +600']);
  assert.deepEqual(data.rank, ['2', '新兵', '军衔提升', '1,350 / 1,700 经验', '军衔 3']);
  assert.equal(data.rankMarks.length, 5);
  assert.ok(Math.abs(data.fraction - 1350 / 1700) < .00001);
  assert.deepEqual(data.camos.map(c => [c.unlocked, c.extra, c.target, c.painted]),
    [[true, '已解锁', 1, true], [false, '+7', .733, true], [false, '+1', .4, true]]);
  for (const camo of data.camos) assert.ok(Math.abs(camo.fill - camo.target) < .00001);
}

async function capture(page, version, size) {
  const item = { version, size, images: [] };
  report.checks.push(item);
  await page.setViewportSize(size);
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  });
  const tabs = await page.locator('#pg-end .report-tabs').isVisible();
  assert.equal(tabs, size.height === 390);
  for (const index of tabs ? [0, 1, 2] : [null]) {
    if (tabs) await page.locator('#report-tab-' + index).click();
    const pages = await page.evaluate(index => {
      const panels = [...document.querySelectorAll('#pg-end .e-cols > .e-col')];
      const shown = panels.filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
      if (panels.length !== 3 || (index === null ? shown.length !== 3 : shown.length !== 1 || shown[0] !== panels[index]))
        throw Error('Incorrect visible report panels');
      if (index === 1) {
        const panel = panels[index];
        panel.scrollTop = 0;
        const bounds = panel.getBoundingClientRect();
        const dogs = panel.querySelectorAll('.e-stats .k9c');
        if (dogs.length !== 2) throw Error('Expected both K9 counters');
        for (const cell of dogs) {
          const count = cell.querySelector('b').getBoundingClientRect();
          const label = cell.querySelector('span').getBoundingClientRect();
          if (Math.max(count.bottom, label.bottom) > bounds.bottom + 1 ||
              Math.min(count.top, label.top) < bounds.top - 1 || count.right > label.left ||
              Math.max(count.top, label.top) >= Math.min(count.bottom, label.bottom) ||
              label.right > bounds.right + 1)
            throw Error('Compact K9 value and label should share a fully visible row');
        }
      }
      return Math.max(...shown.map(el => Math.ceil(el.scrollHeight / el.clientHeight)));
    }, index);
    assert.ok(Number.isFinite(pages) && pages > 0 && pages < 12);
    for (let n = 0; n < pages; n++) {
      await page.evaluate(n => {
        for (const el of document.querySelectorAll('#pg-end .e-col')) el.scrollTo({ top: el.clientHeight * n, behavior: 'instant' });
      }, n);
      const file = [version, size.width + 'x' + size.height, index === null ? 'columns' : 'tab-' + index, n].join('-') + '.png';
      await page.screenshot({ path: out + '/' + file, scale: 'css' });
      item.images.push(file);
    }
  }
  item.data = await page.evaluate(inspect);
  return item.data;
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir(out, { recursive: true });
console.log(out);
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
const page = await browser.newPage({ viewport: sizes[0], serviceWorkers: 'block' });
try {
  page.on('pageerror', error => report.errors.push(error.message));
  await page.context().route('**/*', route => {
    const req = route.request();
    if (new URL(req.url()).origin === base && ['GET', 'HEAD'].includes(req.method())) return route.continue();
    report.errors.push('Blocked ' + req.method() + ' ' + req.url());
    return route.abort();
  });
  await page.context().routeWebSocket('**/*', socket => {
    report.errors.push('Unexpected socket');
    return socket.close();
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(setup, { base, seed });
  await page.goto(report.url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(page);
  await page.locator('#pg-main [data-act=toy-profile-action]').click();
  await page.waitForFunction(() => GHToyAccess.account.state.status === 'ready' && GHProgress.readProfile().xp === 2350);
  const before = await page.evaluate(profile);
  assert.ok(before.authorized && before.primary === 'ar');
  const data = report.fixture = await page.evaluate(fixture);
  for (const version of ['legacy', 'engine']) {
    await page.evaluate(render, { version, data });
    if (version === 'legacy') await page.waitForFunction(() => qa.legacy.endPhase === 9 &&
      qa.legacy.endT === -1 && !qa.legacy.rolls.length);
    for (const size of sizes) await capture(page, version, size);
    assert.deepEqual(await page.evaluate(profile), before, version + ' replay changed progress');
  }
  report.profileUnchanged = true;
  for (const item of report.checks) {
    verify(item.data);
    assert.deepEqual(item.data, report.checks[0].data, item.version + ' ' + item.size.width);
  }
  assert.deepEqual(report.errors, []);
  report.ok = true;
  console.log('PASS report parity at both sizes. Simulated profile unchanged.');
} catch (error) {
  report.failure = error.stack;
  await page.screenshot({ path: out + '/failure.png', timeout: 10000 }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
}
