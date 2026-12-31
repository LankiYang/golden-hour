// Native lobby, two disposable identities and a local Go worker. Exercise
// the account boundary and the loading overlay at the actual menu buttons.
// node tools/qa-local/training-lifecycle.mjs --base=http://127.0.0.1:18095/
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { configureGraphics, waitForMenu } from './browser.mjs';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  out: { type: 'string', default: '.local/integration/training-lifecycle' },
  realtime: { type: 'boolean' },
} });
const target = new URL(values.base);
assert.ok(target.protocol === 'http:' && target.hostname === '127.0.0.1' &&
  target.href === target.origin + '/', 'Use the root URL of an HTTP server on 127.0.0.1');
const out = resolve(values.out);
await mkdir(out, { recursive: true });

function installFixtures() {
  // The referrer only selects the in-memory SDK. All requests outside the
  // loopback origin are blocked before the first navigation.
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibilitoy.com/offline-qa' });
  const qa = window.qa = { who: 'A', cloud: { A: {}, B: {} }, rounds: [], awards: [], writes: [] };
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ toyOpenId: qa.who, nickname: 'Local ' + qa.who }),
    getCloudStorage: async () => ({ ...qa.cloud[qa.who] }),
    setCloudStorage: async fields => {
      qa.writes.push([qa.who, Object.keys(fields)]);
      Object.assign(qa.cloud[qa.who], fields);
    },
    getMyRank: async () => ({ ranked: false }),
    submitScore: async () => {},
    getRankList: async () => [],
    getAuthorRelation: async () => ({ status: 'ok', data: { isFollowing: false, isAuthor: qa.who === 'A' } }),
    getVideoUserActions: async () => ({ status: 'ok', items: [] }),
  };
  window.stats = () => document.querySelector('#training-layer')?.stats?.();
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      if (!String(args[0]).includes('/solo-worker.js')) return;
      const data = this.data = { number: qa.rounds.length + 1, owner: qa.who };
      qa.rounds.push(data);
      if (qa.blurOnStart) {
        qa.blurOnStart = false;
        window.dispatchEvent(new Event('blur'));
      }
      this.addEventListener('message', ({ data: e }) => {
        if (e instanceof Uint8Array) return;
        if (typeof e === 'string') e = JSON.parse(e);
        if (e.type === 'welcome') data.welcome = e.id;
        if (e.type === 'room' && e.phase === 'over') data.final = e.scores;
      });
    }
    postMessage(...args) {
      if (this.data && args[0]?.kind === 'join') {
        this.data.join = args[0].value.primary;
        // The first worker must be discarded before welcome can be sent.
        if (qa.holdJoin) {
          qa.holdJoin = false;
          this.data.held = true;
          return;
        }
      }
      super.postMessage(...args);
    }
    terminate() {
      if (this.data) this.data.closed = true;
      super.terminate();
    }
  };
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
const log = { steps: [], errors: [], blocked: [], accelerated: 0 };
let page, accelerate = false;
async function setup() {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1366, height: 768 } });
  page = await ctx.newPage();
  page.on('pageerror', error => log.errors.push(error.stack));
  page.on('console', message => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(message.text()))
      log.errors.push(message.text().slice(0, 400));
  });
  await ctx.routeWebSocket('**/*', socket => {
    log.blocked.push('WebSocket');
    return socket.close();
  });
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== target.origin) {
      log.blocked.push(url.origin);
      return route.abort();
    }
    // Batch unmodified simulation steps after the first six seconds in the
    // round we play to completion. --realtime skips this hook entirely.
    if (accelerate && url.pathname.endsWith('/client/solo-worker.js')) {
      const response = await route.fetch({ maxRedirects: 0 });
      const raw = await response.text();
      const body = raw.replace('const clock = createSoloClock(() => self.soloStep());',
        'let n = 0; const clock = createSoloClock(() => { for (let i=0, times=++n>360?20:1; i<times; i++) self.soloStep(); });');
      if (body === raw) log.errors.push('Missing solo clock hook, rerun with --realtime');
      else log.accelerated++;
      return route.fulfill({ response, body });
    }
    return route.continue();
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(installFixtures);
  await page.goto(target.href);
  await waitForMenu(page, '#training-start');
  log.bundle = await page.evaluate(() => {
    const award = GHProgress.awardMatch;
    GHProgress.awardMatch = function (...args) {
      const result = award.apply(this, args);
      qa.awards.push({ who: qa.who, result });
      return result;
    };
    return document.documentElement.dataset.bundle;
  });
}

const click = selector => page.locator(selector).first().click({ timeout: 10000 });
const wait = (fn, timeout = 60000) => page.waitForFunction(fn, null, { timeout });
const shot = name => page.screenshot({ path: resolve(out, name + '.jpg'), quality: 85 });
const focus = type => page.evaluate(type => window.dispatchEvent(new Event(type)), type);
const live = () => wait(() => stats()?.phase === 'live');

async function snap(name) {
  const state = await page.evaluate(() => {
    const s = stats(), profile = GHProgress.readProfile();
    return {
      account: GHToyAccess.account.identityKey, selected: GHProgress.readLoadout().primary,
      xp: profile.xp, matches: profile.matches, kills: profile.kills, awards: qa.awards.length,
      menu: GH.debug.ctx.hud.menus.page, stage: s?.stage, phase: s?.phase, tick: s?.tick,
      weapon: s?.me?.weapon, model: s?.weaponModel, remaining: s?.remaining,
      loading: !document.querySelector('#match-loading').hidden,
      error: document.querySelector('#training-status').textContent,
      note: document.querySelector('.training-report-note')?.innerText,
      last: qa.rounds.at(-1), lost: GH.debug.gfx.renderer.getContext().isContextLost(),
    };
  });
  state.count = page.workers().filter(w => new URL(w.url()).pathname.endsWith('/solo-worker.js')).length;
  log.steps.push({ name, ...state });
  console.log(name, JSON.stringify(state));
  return state;
}

async function login(who) {
  await page.evaluate(async name => {
    const account = GHToyAccess.account;
    qa.who = name;
    await account.authorize();
    await account.flush();
    if (account.identityKey !== name || account.state.status !== 'ready') throw Error('Identity switch failed');
  }, who);
}

async function begin() {
  if (await page.evaluate(() => GH.debug.ctx.hud.menus.page === 'main')) await click('#pg-main [data-act=training]');
  await click('#training-map [data-map="killhouse"]');
  await click('#training-start');
}

async function countdown(label) {
  await wait(() => document.querySelector('#match-loading').hidden && stats()?.stage === 'playing' && stats()?.me?.weapon);
  const s = await snap(label);
  assert.equal(s.phase, 'countdown');
  assert.equal(s.count, 1);
  assert.equal(s.model, s.weapon);
  assert.equal(s.weapon, s.selected);
  assert.equal(s.last.join, s.selected);
  assert.ok(s.remaining > 2.3);
}

async function pause() {
  await page.keyboard.press('p');
  await wait(() => GH.debug.ctx.hud.menus.page === 'pause' && stats().stage === 'paused');
}

async function quit() {
  await pause();
  await click('#pg-pause [data-act=quit]');
  await click('#pg-pause [data-act=quit][data-armed]');
  await wait(() => GH.debug.ctx.hud.menus.page === 'main' && !document.querySelector('#training-layer'));
  await page.waitForTimeout(350);
  const s = await snap('home');
  assert.equal(s.count, 0);
  assert.equal(s.loading, false);
  assert.equal(s.last.closed, true);
}

async function switchBeforeWelcome() {
  await click('#pg-main [data-act=toy-profile-action]');
  await wait(() => GHToyAccess.account.state.status === 'ready' && GHToyAccess.canUse('smg'));
  await page.evaluate(async () => {
    const account = GHToyAccess.account;
    await account.saveLoadout({ primary: 'smg', builds: {} });
    await account.flush();
    qa.holdJoin = true;
  });
  assert.equal((await snap('A')).selected, 'smg');
  await begin();
  await wait(() => qa.rounds[0]?.held);
  const before = await snap('A-before-welcome');
  assert.ok(before.loading && before.stage === 'starting' && before.last.join === 'smg' && !before.last.welcome);
  await login('B');
  await wait(() => GH.debug.ctx.hud.menus.page === 'training' && !document.querySelector('#training-layer') &&
    !document.querySelector('#training-start').disabled);
  await page.waitForTimeout(300);
  const after = await snap('B-cancelled');
  await shot('cancelled');
  assert.match(after.error, /账号已切换/);
  assert.equal(after.selected, 'ar');
  assert.equal(after.count, 0);
  assert.equal(after.last.closed, true);
  assert.equal(after.xp, 0);
  assert.equal(after.awards, 0);
}

async function blurWhileLoading() {
  await page.evaluate(() => { qa.blurOnStart = true; });
  await begin();
  await wait(() => stats()?.stage === 'ready');
  await page.waitForTimeout(3300);
  const s = await snap('B-blurred');
  assert.ok(s.loading && s.stage === 'ready' && s.tick === 0 && !s.last.join);
  await focus('focus');
  await countdown('B-focused');
  await live();
  await quit();
}

async function switchDuringPause() {
  await login('A');
  assert.equal((await snap('A-restored')).selected, 'smg');
  accelerate = !values.realtime;
  await begin();
  await countdown('A-reentered');
  accelerate = false;
  await live();
  await pause();
  await login('B');
  const other = await snap('paused-B');
  assert.equal(other.selected, 'ar');
  await login('A');
  const original = await snap('paused-A');
  assert.equal(original.selected, 'smg');
  assert.equal(original.tick, other.tick);
  await click('#pg-pause [data-act=resume]');
  await wait(() => stats()?.stage === 'playing');
  await wait(() => GH.debug.ctx.hud.menus.page === 'end', values.realtime ? 540000 : 90000);
  await page.waitForTimeout(450);
  const s = await snap('switched-end');
  await shot('switched-end');
  assert.ok(s.last.final && s.note.includes('本局期间切换了账号'));
  assert.equal(s.xp, 0);
  assert.equal(s.matches, 0);
  assert.equal(s.awards, 0);
}

async function replayAfterRecovery() {
  await page.evaluate(() => {
    const renderer = GH.debug.gfx.renderer;
    window.ext = renderer.getContext().getExtension('WEBGL_lose_context');
    if (!window.ext) throw Error('Browser lacks WEBGL_lose_context');
    renderer.domElement.addEventListener('webglcontextlost', () => { qa.lost = true; }, { once: true });
    renderer.domElement.addEventListener('webglcontextrestored', () => { qa.restored = true; }, { once: true });
    ext.loseContext();
  });
  await wait(() => qa.lost);
  const again = () => click('#pg-end [data-act=again]');
  await again();
  await page.waitForTimeout(400);
  const lost = await snap('again-lost');
  assert.ok(lost.lost && lost.menu === 'end' && !lost.loading && lost.stage === 'over');
  await page.evaluate(() => ext.restoreContext());
  await wait(() => qa.restored);
  await page.waitForTimeout(450);
  await focus('blur');
  await again();
  await page.waitForTimeout(350);
  const blurred = await snap('again-blurred');
  assert.ok(!blurred.lost && blurred.menu === 'end' && !blurred.loading && blurred.stage === 'over');
  await focus('focus');
  await again();
  await countdown('again-restored');
  await live();
  await shot('replayed');
  await quit();
  await login('B');
  const s = await snap('B-final');
  assert.equal(s.xp, 0);
  assert.equal(s.matches, 0);
  assert.equal(s.awards, 0);
  assert.equal(s.selected, 'ar');
}

try {
  await setup();
  await switchBeforeWelcome();
  await blurWhileLoading();
  await switchDuringPause();
  await replayAfterRecovery();
  assert.equal(log.accelerated, values.realtime ? 0 : 1);
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.blocked, []);
  const rounds = await page.evaluate(() => qa.rounds);
  assert.equal(rounds.length, 4);
  assert.ok(rounds.every(round => round.closed));
} catch (error) {
  log.error = error.stack;
  if (page) {
    await snap('failure').catch(() => {});
    await shot('failure').catch(() => {});
  }
  throw error;
} finally {
  if (page) log.evidence = await page.evaluate(() => window.qa).catch(() => null);
  await browser.close();
  await writeFile(resolve(out, 'report.json'), JSON.stringify(log, null, 2) + '\n');
}
