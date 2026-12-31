// node tools/qa-local/report-isolated.mjs --base=http://127.0.0.1:18193/
// Exercise the shipped report in a fresh document, without booting a game or signing in.
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { base: { type: 'string', default: 'http://127.0.0.1:18095/' } } });
const base = new URL(values.base);
assert.ok(base.protocol === 'http:' && base.hostname === '127.0.0.1' && !base.username && !base.password &&
  !base.search && !base.hash && base.pathname.endsWith('/'), 'Use a local HTTP directory on 127.0.0.1');
const url = file => new URL(file, base).href;
const modules = [
  'menu-layout', 'report-clock', 'round-hud', 'rank-progress', 'match-pause-board', 'modes/teams',
  'camo-catalog', 'weapon-challenges', 'weapon-catalog', 'ui/primitives', 'ui/camo-swatch',
  'ui/rank-emblem', 'ui/rank-timeline', 'ui/report-view', 'ui/report-frame', 'ui/report-growth',
  'ui/report-camos', 'ui/report-medals', 'ui/report-performance', 'ui/report-tabs', 'ui/report-animation',
];
const css = ['client/pvp.css', 'client/menu-layout.css'];
const allowed = new Set([...css, ...modules.map(name => 'client/' + name + '.js')].map(url));

async function fixture() {
  const response = await fetch(base, { redirect: 'error', signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200);
  // Copy only the shipped CSS. Never navigate to the original preloads, bootstrap or translator.
  const styles = (await response.text()).match(/<style\b[^>]*>[\s\S]*?<\/style>/gi)?.join('\n');
  assert.match(styles ?? '', /#pg-end\b/, 'Missing report styles in index.html');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">${styles}
    ${css.map(path => '<link rel="stylesheet" href="' + path + '">').join('\n')}
    </head><body><div id="ui" data-bg="dark"><div id="ui-scrim"></div>
    <div id="pg-end" class="page on"></div></div></body></html>`;
}

async function install() {
  const load = file => import(new URL('client/' + file + '.js', location.href).href);
  const { renderReport } = await load('ui/report-view');
  const { startReportAnimation } = await load('ui/report-animation');
  const { showReportNotice } = await load('round-hud');
  const { rankProgress } = await load('rank-progress');
  const { installMenuLayout } = await load('menu-layout');
  const removeLayout = installMenuLayout();
  const page = document.querySelector('#pg-end');
  const sounds = [];
  let animation;
  function mount() {
    const old = animation;
    old?.dispose();
    // A recent trial click can still have a CSS hover transition on the action button.
    const active = page.getAnimations({ subtree: true }).some(a => !(a instanceof CSSTransition));
    if (old && (!old.finished || active)) throw Error('Unreleased report effects');
    sounds.length = 0;
    const actors = Array.from({ length: 10 }, (_, i) => ({
      id: i + 1, name: i ? '队员' + i : 'QA-PRIVATE-NAME', team: i % 2, isPlayer: !i,
      kills: 10 - i, deaths: 2, score: 2000 - i * 100, alive: true,
    }));
    const player = actors[0];
    player.stats = { shots: 80, hits: 36 };
    const award = { before: rankProgress(0), after: rankProgress(1850), gained: 1850 };
    renderReport(page, {
      outcome: 0, award, score: 1250, primary: 'ar', heading: '团队死斗 · 训练场', boardRule: '先到 40 分',
      match: { actors, player, scores: [40, 31], scoreLimit: 40, time: 0 },
      stat: { medals: { HEADSHOT: 3, LONGSHOT: 1 }, streak: 6,
        unlocked: [{ w: 'ar', camo: { id: 'dune' } }], base: { ar: { kills: 0 } } },
      profile: { accountId: 'QA-PRIVATE-ID', matches: 1, wins: 1, kills: 10, xp: 1850,
        weapons: { ar: { kills: 10, headshots: 3 }, pistol: { kills: 0 } } },
    });
    if (page.getAnimations({ subtree: true }).length) throw Error('Rendering alone started an animation');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    animation = startReportAnimation(page, { award, sound: name => sounds.push(name), reducedMotion, speed: 1 });
    const before = page.innerHTML;
    old?.update(10);
    if (page.innerHTML !== before || sounds.length) throw Error('Stale clock changed the next report');
    return animation.finished;
  }
  function settle(revoke = false) {
    animation.update(-.01);
    for (let frame = 0; frame < 250; frame++) {
      if (revoke && frame === 90) {
        animation.revoke();
        showReportNotice(page, true);
      }
      animation.update(.02);
    }
    if (!animation.finished) throw Error('Report clock did not finish');
    animation.update(10);
    return sounds;
  }
  function interrupt() {
    animation.update(1.8);
    const xp = Number(page.querySelector('.e-xp [data-roll]').textContent.replaceAll(',', ''));
    if (!(xp > 0 && xp < 1850 && !animation.finished)) throw Error('Expected an in-flight XP count');
  }
  window.qa = { mount, settle, interrupt, dispose() { animation.dispose(); removeLayout(); } };
}

function inspect() {
  const root = document.querySelector('#pg-end');
  const all = selector => [...root.querySelectorAll(selector)];
  const texts = selector => all(selector).map(node => node.textContent);
  const ids = all('[id]').map(node => node.id);
  const visible = node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const fields = all('.e-t,.e-s,.e-btns');
  if (fields.some(node => !visible(node)) || !all('.e-col').some(visible)) {
    throw Error('Report visibility after playback ' + JSON.stringify([root, ...fields, ...all('.e-col')].map(node => {
      const style = getComputedStyle(node);
      return [node.className, style.opacity, style.visibility, style.display, node.getAnimations().map(a => a.constructor.name)];
    })));
  }
  return {
    leaked: root.innerHTML.includes('QA-PRIVATE'), duplicateIds: ids.length - new Set(ids).size,
    scores: texts('.e-s b'), stats: texts('.e-stats > div > b'), rows: texts('#e-board .rw:not(.hd) span:nth-child(2)'),
    medals: all('.e-medals .em').map(el => [el.title, el.textContent, !!el.querySelector('svg.medal-svg')]),
    privateFields: all('.e-rank,.e-camo,.e-career,.e-xp,.e-stats > div:nth-child(5) [data-roll]').length,
    growth: texts('#report-panel-0'), award: texts('.e-xp [data-roll]'), level: texts('#e-lv'),
    bar: root.querySelector('#e-bar')?.style.transform, effects: root.getAnimations({ subtree: true }).length,
    titles: texts('.e-k,.e-t'), buttons: texts('.e-btns button'),
  };
}

async function checkTabs(page) {
  await page.setViewportSize({ width: 844, height: 390 });
  const tabs = page.getByRole('tablist', { name: '对局结算详情' });
  await tabs.waitFor();
  assert.deepEqual(await tabs.getByRole('tab').allTextContents(), ['成长进度', '本局表现', '全场战绩']);
  assert.equal(await tabs.getByRole('tab', { selected: true }).textContent(), '本局表现');
  await tabs.getByRole('tab', { name: '成长进度' }).click();
  for (const [key, index] of [[null, 0], ['ArrowLeft', 2], ['ArrowRight', 0], ['End', 2], ['Home', 0]]) {
    if (key) await page.keyboard.press(key);
    const tab = tabs.getByRole('tab', { selected: true });
    assert.equal(await tab.getAttribute('aria-controls'), 'report-panel-' + index);
    assert.ok(await tab.evaluate(el => el.tabIndex === 0 && document.activeElement === el));
    assert.equal(await page.getByRole('tabpanel').getAttribute('aria-labelledby'), 'report-tab-' + index);
  }
}

const html = await fixture();
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route('**/*', async route => {
    const request = route.request();
    if (request.method() === 'GET') {
      if (request.url() === url('report-isolated.html') && request.isNavigationRequest())
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
      if (allowed.has(request.url()) && ['script', 'stylesheet'].includes(request.resourceType())) {
        const response = await route.fetch({ maxRedirects: 0 });
        if (response.ok()) return route.fulfill({ response });
      }
    }
    errors.push('Blocked or missing resource ' + new URL(request.url()).pathname);
    return route.abort();
  });
  await page.context().routeWebSocket('**/*', socket => {
    errors.push('Unexpected socket');
    return socket.close();
  });
  await page.goto(url('report-isolated.html'));
  await page.evaluate(install);
  assert.equal(await page.evaluate(() => qa.mount()), false);
  assert.deepEqual(await page.evaluate(() => qa.settle()), ['unlock', 'rankup']);
  const report = await page.evaluate(inspect);
  assert.deepEqual([report.leaked, report.duplicateIds, report.effects], [false, 0, 0]);
  assert.deepEqual(report.titles, ['团队死斗 · 训练场', '胜利']);
  assert.deepEqual(report.scores, ['40', '31']);
  assert.deepEqual(report.stats, ['2,000', '10', '2', '5.00', '45%', '3', '6', '80']);
  assert.deepEqual(report.rows, ['你', '队员2', '队员4', '队员6', '队员8', '队员1', '队员3', '队员5', '队员7', '队员9']);
  assert.deepEqual(report.medals, [['爆头', '×3', true], ['远距离击杀', '×1', true]]);
  assert.deepEqual([report.award, report.level, report.bar], [['1,850'], ['2'], 'scaleX(0.5)']);
  assert.match(report.growth[0], /新兵.*军衔提升.*850 \/ 1,700 经验.*计入成长的得分 \+1250.*胜利奖励 \+600.*迷彩进度.*沙丘.*已解锁.*总经验/s);
  assert.deepEqual(report.buttons, ['再来一局', '主菜单']);
  assert.equal(await page.getByRole('tabpanel').count(), 3);
  for (const action of ['again', 'tomenu'])
    await page.locator('#pg-end [data-act=' + action + ']').click({ trial: true });
  await checkTabs(page);

  assert.deepEqual(await page.evaluate(() => { qa.mount(); return qa.settle(true); }), [],
    'Account switch replayed private reward cues');
  const revoked = await page.evaluate(inspect);
  assert.deepEqual([revoked.leaked, revoked.privateFields, revoked.effects], [false, 0, 0]);
  assert.match(revoked.growth[0], /切换.*账号/);
  assert.doesNotMatch(revoked.growth[0], /\d|经验|迷彩|解锁/);
  assert.deepEqual(revoked.stats, ['2,000', '10', '2', '5.00', '—', '3', '6', '—']);
  assert.deepEqual(revoked.rows, report.rows);
  assert.deepEqual(revoked.scores, report.scores);
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++) { qa.mount(); qa.interrupt(); }
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.evaluate(() => qa.mount()), true);
  assert.deepEqual(await page.evaluate(inspect), report);
  assert.deepEqual(await page.evaluate(() => qa.settle()), []);
  await page.evaluate(() => qa.dispose());
  assert.deepEqual(await page.evaluate(() => [
    !!window.GH, !!window.GHProgress, !!window.GHToyAccess, !!window.toy, localStorage.length, sessionStorage.length,
  ]), [false, false, false, false, 0, 0]);
  assert.deepEqual(errors, []);
  console.log('PASS isolated report • progression, medals, teams, keyboard, account switch, replay, reduced motion');
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
