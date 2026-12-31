// Run against tools/qa-local/server.go with node tools/qa-local/report-clock.mjs.
// Replay two display-only settlements in a fresh guest page, without a room.
import assert from 'node:assert/strict';
import { configureGraphics, waitForMenu } from './browser.mjs';

const base = 'http://127.0.0.1:18095';
const samples = [
  { gained: 600, rank: 1, into: 600, span: 1000 },
  { gained: 1850, rank: 2, into: 850, span: 1700 },
];

function profile() {
  return { current: GHProgress.readProfile(), saved: localStorage.getItem(GHProgress.profileKey) };
}

function replay({ gained, rank, into, span }) {
  const { menus } = GH.debug.ctx.hud;
  const before = GHProgress.rank();
  const after = { ...before, rank, into, span, t: into / span };
  const player = { id: 1, name: '本机玩家', team: 0, isPlayer: true, alive: true,
    kills: 0, deaths: 0, score: gained - 600 };
  const match = { player, actors: [player], scores: [40, 0], scoreLimit: 40, time: 0 };
  // Hiding the menu first makes show() start its own clock, as after a match.
  menus.show(null);
  menus.buildEnd(0, match, { gained, before, after }, { medals: {}, streak: 0, unlocked: [], base: null });
  menus.show('end');
  const start = menus.last, page = menus.pages.end;
  if (menus.page !== 'end' || !menus.raf || !(start > 8)) throw Error('Missing report clock');
  const numbers = selector => page.querySelector(selector).textContent.replace(/,/g, '').match(/\d+/g)?.map(Number);
  const read = () => ({
    seconds: menus.endT, phase: menus.endPhase, rolls: menus.rolls.length,
    xp: numbers('#e-into'), rank: Number(page.querySelector('#e-lv').textContent),
    gained: numbers('.e-xp [data-roll]')?.[0], bar: page.querySelector('#e-bar').style.transform,
  });
  // Stay in one task. Consume the menu's pending request and call its actual
  // frame handler with a controlled rAF timestamp. Leave every other loop alone.
  function frame(offset) {
    cancelAnimationFrame(menus.raf);
    menus._frame(start + offset);
  }
  const initial = read();
  frame(-8);
  const first = read();
  let rankedUp = false;
  for (let ms = 20; ms <= 5000; ms += 20) {
    frame(ms);
    if (menus.endPhase === 1) rankedUp = true;
  }
  const settled = read();
  // A late timestamp after completion must not revive the finished animation,
  // even briefly. Compare the full UI state on every subsequent frame.
  let changed;
  for (let ms = 4980; ms <= 10000; ms += 20) {
    frame(ms);
    const state = read();
    if (!changed && JSON.stringify(state) !== JSON.stringify(settled)) changed = { ms, state };
  }
  menus.show(null);
  return { initial, first, rankedUp, settled, changed };
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === base && ['GET', 'HEAD'].includes(request.method())) return route.continue();
    errors.push('Blocked ' + request.method() + ' ' + url.origin);
    return route.abort();
  });
  await page.context().routeWebSocket('**/*', socket => {
    errors.push('Unexpected socket');
    return socket.close();
  });
  await page.addInitScript(configureGraphics);
  await page.goto(base + '/?online=engine', { waitUntil: 'domcontentloaded' });
  await waitForMenu(page);
  const original = await page.evaluate(profile);
  assert.equal(original.current.xp, 0, 'Expected a fresh guest');
  for (const sample of samples) {
    const result = await page.evaluate(replay, sample);
    const { rank, into, span, gained } = sample;
    console.log(JSON.stringify({ sample, ...result }));
    assert.deepEqual(await page.evaluate(profile), original, 'Report playback changed the guest save');
    assert.deepEqual(result.initial.xp, [0, 1000]);
    assert.equal(result.initial.seconds, 0);
    assert.ok(result.first.seconds >= 0, 'Early first frame stopped the report clock');
    assert.deepEqual(result.settled, {
      seconds: -1, phase: 9, rolls: 0, xp: [into, span], rank, gained, bar: 'scaleX(' + into / span + ')',
    });
    assert.equal(result.rankedUp, rank > 1);
    assert.equal(result.changed, undefined, 'Finished report restarted');
  }
  assert.deepEqual(errors, []);
  console.log('Report clock passed for both awards. Guest profile unchanged.');
} finally {
  await browser.close();
}
