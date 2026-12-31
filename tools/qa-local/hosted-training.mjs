// End-to-end coverage for training inside the original lobby. Use only
// loopback, a disposable browser profile and the game's real Go worker.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { configureGraphics, waitForMenu } from './browser.mjs';
import { recordHeapObjects } from './heap-objects.mjs';
import { trainingByMap } from '../../client/maps/training-catalog.js';
import { trainingAdapter } from '../../client/training-modes.js';

const { values } = parseArgs({ options: {
  base: { type: 'string' }, engine: { type: 'boolean' },
  out: { type: 'string', default: '.local/integration/hosted' },
  map: { type: 'string' }, mode: { type: 'string' }, touch: { type: 'boolean' }, rotate: { type: 'boolean' },
  headed: { type: 'boolean' }, offline: { type: 'boolean' }, repeat: { type: 'string', default: '1' },
  'heap-objects': { type: 'boolean' }, 'drop-worker': { type: 'boolean' },
  finish: { type: 'boolean' }, 'require-lock': { type: 'boolean' },
} });
const engine = !!values.engine;
const target = new URL(values.base || (engine ? 'http://127.0.0.1:19081/' : 'http://127.0.0.1:18095/'));
target.searchParams.set('runtime', engine ? 'engine' : 'legacy');
assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(target.hostname) &&
  ['http:', 'https:'].includes(target.protocol), 'Test only against a loopback game server');
const count = Number(values.repeat);
assert.ok(Number.isSafeInteger(count) && count > 0);
const requireLock = !!(values.headed || values['require-lock']);
assert.ok(!values.touch || !requireLock, 'Pointer lock is only available on desktop');
assert.ok(!values.rotate || values.touch, '--rotate requires --touch');
assert.ok(!values.finish || engine && !values.rotate, '--finish needs the independent menu without the portrait quit test');
const catalog = await (await fetch(new URL('assets/maps/catalog.json', target), { redirect: 'error' })).json();
const profiles = trainingByMap(catalog.training, new Map(catalog.maps.map(m => [m.id, m])), catalog.teamVariants);
const selected = values.map?.split(',');
const matches = [];
for (const { id } of catalog.maps) {
  if (selected && !selected.includes(id)) continue;
  const profile = profiles.get(id);
  if (!profile) continue;
  const modes = profile.modes.filter(mode => mode.id !== 'classic');
  // The classic tab is appended by the lobby, never a room-catalog mode.
  // On the legacy host this tab deliberately bypasses the hosted layer.
  if (engine && profile.classic) modes.push({ id: 'classic', name: trainingAdapter('classic', profile).name });
  for (const mode of modes) {
    if (trainingAdapter(mode.id, profile) && (!values.mode || values.mode === mode.id)) matches.push({ id, mode, cooperative: !!profile.cooperative });
  }
}
assert.ok(matches.length && (!selected || selected.every(id => matches.some(m => m.id === id))), 'Invalid playlist');
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const out = resolve(values.out);
await mkdir(out, { recursive: true });
const browser = await chromium.launchPersistentContext('', {
  executablePath: process.env.GH_CHROME_PATH || undefined,
  headless: !values.headed, serviceWorkers: 'block',
  viewport: values.headed ? null : values.touch ? { width: 844, height: 390 } : { width: 1366, height: 768 },
  hasTouch: !!values.touch, isMobile: !!values.touch,
  args: ['--window-size=1480,900', '--disable-background-timer-throttling'],
});
const page = requireLock ? await browser.newPage() : (browser.pages()[0] || await browser.newPage());
const report = { engine, touch: !!values.touch, headed: !!values.headed, requireLock,
  playlist: matches.map(({ id, mode }) => id + '/' + mode.id), matches: [], errors: [], blocked: [], legacyRequests: [] };
const k9Map = matches.find(m => m.id === 'hotel' && m.mode.id === 'classic') ?? matches.find(m => m.mode.id === 'classic');
const wait = fn => page.waitForFunction(fn, null, { timeout: 60000 });
const click = selector => page.locator(selector).first()[values.touch ? 'tap' : 'click']({ timeout: 15000 });
const layer = '#training-layer ';
const pause = () => values.touch ? click(layer + '#pause') : page.keyboard.press('p');
const snap = name => page.screenshot({ path: resolve(out, name + '.jpg'), quality: 87 });
const stats = () => page.evaluate(() => document.querySelector('#training-layer')?.stats?.());
const memory = () => page.evaluate(engine => {
  if (engine) {
    const canvas = document.getElementById('c'), gl = canvas?.getContext('webgl2');
    if (!gl || gl.isContextLost() || canvas !== window.initialCanvas || gl !== window.initialContext ||
        document.querySelectorAll('canvas[data-engine]').length !== 1 || !canvas.hasAttribute('data-engine'))
      throw Error('Lobby and round must share one live WebGL canvas');
    if (document.documentElement.dataset.runtime !== 'engine' || globalThis.GH !== undefined)
      throw Error('Expected independent runtime without GH');
    return { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, ratio: canvas.width / canvas.clientWidth };
  }
  const renderer = GH.debug.gfx.renderer;
  return { ...renderer.info.memory, programs: renderer.info.programs.length, ratio: renderer.getPixelRatio() };
}, engine);
const workerCount = () => page.workers().filter(w => new URL(w.url()).pathname.endsWith('/solo-worker.js')).length;
report.workerRequests = 0;
report.menuTrackRequests = 0;
report.resourceFailures = [];
page.on('requestfailed', request => {
  const url = new URL(request.url());
  if (url.origin === target.origin)
    report.resourceFailures.push({ path: url.pathname, error: request.failure()?.errorText });
});
page.on('pageerror', err => report.errors.push(String(err)));
page.on('websocket', socket => report.errors.push('Unexpected WebSocket ' + new URL(socket.url()).pathname));
page.on('console', msg => {
  if (/^WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text())) report.errors.push(msg.text().slice(0, 400));
});
await browser.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin === target.origin && url.pathname.endsWith('/assets/first-light.mp3')) report.menuTrackRequests++;
  if (url.origin === target.origin && url.pathname.endsWith('/solo-worker.js')) {
    report.workerRequests++;
    if (values['drop-worker'] && report.workerRequests === 1) return route.abort('connectionreset');
  }
  if (engine && url.pathname.endsWith('/dist/game.js')) {
    report.legacyRequests.push(url.pathname);
    return route.abort();
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin === target.origin) return route.continue();
  report.blocked.push(url.hostname);
  return route.abort();
});
await page.addInitScript(configureGraphics);
if (values.finish) await page.addInitScript(() => {
  // Observe actual end events, independently of the DOM and save ledger.
  window.Worker = class extends Worker {
    constructor(url, options) {
      super(url, options);
      if (!String(url).includes('/solo-worker.js')) return;
      const events = window.workerOutcomes = [];
      this.addEventListener('message', ({ data }) => {
        if (data instanceof Uint8Array) return;
        const event = typeof data === 'string' ? JSON.parse(data) : data;
        if (event.type === 'round-end') events.push(event);
      });
    }
  };
});

const career = () => page.evaluate(() => {
  const { xp = 0, matches = 0, kills = 0 } = JSON.parse(localStorage.getItem('golden-hour-profile-v1') || '{}');
  return { xp, matches, kills };
});

async function finishRound(tag, cooperative, before) {
  const [worker] = page.workers().filter(w => new URL(w.url()).pathname.endsWith('/solo-worker.js'));
  // Fast-forward only after real input and pause checks. Go still decides
  // each step, each shot and the winner. There is no fake end packet.
  await worker.evaluate(() => {
    const step = self.soloStep;
    self.soloStep = () => { for (let i = 0; i < 20; ++i) step(); };
  });
  await page.locator('#pg-end.on[aria-busy=false] .e-btns').waitFor({ state: 'visible', timeout: 150000 });
  const events = await page.evaluate(() => window.workerOutcomes);
  assert.equal(events.length, 1);
  const { shots, hits } = events[0].shotStats;
  assert.ok(shots > 0 && hits >= 0 && hits <= shots);
  const field = n => page.locator('#pg-end .e-stats > div:nth-child(' + n + ') b').textContent();
  assert.equal(await field(8), String(shots));
  assert.equal(await field(5), Math.round(hits * 100 / shots) + '%');
  const saved = await career();
  if (cooperative) assert.deepEqual(saved, before);
  else {
    assert.equal(saved.matches, before.matches + 1);
    assert.ok(saved.xp > before.xp);
  }
  await snap(tag + '-report');
  if (values.offline) await browser.setOffline(false);
  await click('#pg-end [data-act=tomenu]');
  return { shots, hits, saved, winner: events[0].winner };
}

async function boot() {
  await page.goto(target.href);
  if (engine) {
    await page.waitForFunction(() => {
      if (document.getElementById('startup-error')?.hidden === false) throw Error('Engine startup failed');
      if (window.firstMenuReady === false) throw Error('First menu frame was incomplete');
      return window.firstMenuReady && document.querySelector('#pg-main.on [data-act=training]') &&
        !!document.querySelector('#training-start');
    }, null, { timeout: 90000 });
    await page.evaluate(() => {
      window.initialCanvas = document.getElementById('c');
      window.initialContext = window.initialCanvas.getContext('webgl2');
    });
  } else {
    await waitForMenu(page, '#training-start');
    await page.evaluate(() => {
      window.initialRenderer = GH.debug.gfx.renderer;
      window.initialCanvas = window.initialRenderer.domElement;
    });
  }
  report.before = await memory();
}

async function stance(name) {
  return (await page.waitForFunction(expected => {
    const s = document.querySelector('#training-layer')?.stats?.();
    return s?.me?.alive && s.classic?.tick === s.tick && s.classic.stance === expected &&
      { tick: s.tick, eye: s.me.eyeY - s.me.y };
  }, name, { timeout: 5000 })).jsonValue();
}

// Hold the actual on-screen stick and use a second finger for the dive.
// A keyboard event in a touch run can silently switch the active device.
async function withDirection(key, action) {
  if (!values.touch) {
    await page.keyboard.down(key);
    try { return await action(() => page.keyboard.press('x')); }
    finally { await page.keyboard.up(key); }
  }
  const point = async (selector, id) => {
    const box = await page.locator(layer + selector).boundingBox();
    assert.ok(box, 'Missing touch control ' + selector);
    return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const start = await point('#move', 1), button = await point('[data-key=dive]', 2);
  const [dx, dy] = { w: [0, -1], a: [-1, 0], s: [0, 1], d: [1, 0] }[key];
  const stick = { ...start, x: start.x + dx * 28, y: start.y + dy * 28 };
  const cdp = await browser.newCDPSession(page);
  const send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    await send('touchStart', start);
    await send('touchMove', stick);
    return await action(() => send('touchStart', stick, button));
  } finally {
    try { await send('touchEnd'); } finally { await cdp.detach(); }
  }
}

async function classicActions(first, tag) {
  const press = key => values.touch ? click(layer + '[data-key=dive]') : page.keyboard.press(key);
  await press('x');
  const prone = await stance('prone');
  assert.ok(Math.abs(prone.eye - .5) < .01);
  await press('z');
  const standing = await stance('stand');
  assert.ok(Math.abs(standing.eye - 1.62) < .01);
  // Pick the direction towards the arena centre. Some hotel spawns face
  // an open ledge which would turn this into a fall/respawn test.
  const { x, z, yaw } = first.me;
  const forward = x * Math.sin(yaw) + z * Math.cos(yaw), right = -x * Math.cos(yaw) + z * Math.sin(yaw);
  const key = Math.abs(forward) > Math.abs(right) ? forward > 0 ? 'w' : 's' : right > 0 ? 'd' : 'a';
  const dive = await withDirection(key, async tap => {
    await tap();
    return stance('dive');
  });
  assert.ok(Math.abs(dive.eye - .5) < .01);
  await stance('prone');
  // A dive can end under a table. Moving back out must clear the hint
  // without permitting the actor to stand through solid cover.
  const underCover = !!(await stats()).classic.riseBlocked;
  if (underCover) {
    await press('z');
    const prompt = page.locator(layer + '.classic-prompt');
    await prompt.waitFor({ state: 'visible', timeout: 2000 });
    assert.match(await prompt.textContent(), /爬出后起身/);
    await snap(tag + '-cover');
    const back = { w: 's', a: 'd', s: 'w', d: 'a' }[key];
    await withDirection(back, () => page.waitForFunction(() => {
      const s = document.querySelector('#training-layer')?.stats?.();
      return s?.me.alive && s.classic.stance === 'prone' && !s.classic.riseBlocked;
    }, null, { timeout: 5000 }));
    await prompt.waitFor({ state: 'hidden', timeout: 2000 });
  }
  await press('z');
  await stance('stand');
  if (values.touch) assert.equal((await stats()).device, 'touch');
  return { prone, standing, dive, underCover };
}

async function deployDog(tag, live) {
  console.log(tag + ' · waiting for real 80-second K9 charge');
  await page.waitForFunction(() => {
    const s = document.querySelector('#training-layer')?.stats?.();
    if (s?.stage !== 'playing') throw Error('Round interrupted before K9 deployment');
    return s.me.alive && s.classic?.k9Charge === 1;
  }, null, { timeout: 140000 });
  const charged = await stats();
  assert.ok(await page.locator(layer + (values.touch ? '[data-key=k9].ready' : '.classic-panel.ready')).isVisible());
  if (values.touch) await click(layer + '[data-key=k9]');
  else await page.keyboard.press('b');
  const dog = await (await page.waitForFunction(() => {
    const s = document.querySelector('#training-layer')?.stats?.();
    const unit = s?.classic?.k9?.find(dog => dog.owner === s.me.id);
    return unit && s.k9Actors > 0 && s.classic.k9Charge === 0 && unit;
  }, null, { timeout: 5000 })).jsonValue();
  assert.equal(dog.team, charged.me.team);
  assert.ok(dog.hp > 0 && dog.battery > 0 && dog.battery <= 1);
  await snap(tag + '-k9');
  return { waitedMs: Date.now() - live, chargedTick: charged.tick, dog };
}

async function reload(first, fired) {
  if (values.touch) await click(layer + '[data-key=reload]');
  else await page.keyboard.press('r');
  await page.waitForFunction(() => {
    const me = document.querySelector('#training-layer')?.stats?.().me;
    return me?.reloading && me.reload > 0;
  }, null, { timeout: 5000 });
  await page.waitForFunction(ammo => {
    const me = document.querySelector('#training-layer')?.stats?.().me;
    return me?.alive && !me.reloading && me.ammo === ammo;
  }, first.me.ammo, { timeout: 8000 });
  const { me } = await stats();
  assert.equal(me.life, fired.me.life, 'respawn cannot count as a reload');
  assert.ok(me.reserve < fired.me.reserve, 'confirmed reload did not consume reserve');
  assert.equal(Number(await page.locator(layer + '#ammo').textContent()), first.me.ammo);
  return { ammo: me.ammo, reserve: me.reserve };
}

// Rotate while the worker is live. The landscape prompt covers the ordinary
// pause controls, so the second rotation must provide its own way out.
async function checkRotation(tag, landscape) {
  const portrait = { width: landscape.height, height: landscape.width };
  const quit = '#touch-rotate [data-rotate-action=quit]';
  const rotate = async () => {
    await page.setViewportSize(portrait);
    await page.locator(quit).waitFor({ state: 'visible', timeout: 5000 });
    assert.equal((await stats()).stage, 'paused');
  };
  const clock = async () => {
    const { stage, tick, remaining } = await stats();
    return { stage, tick, remaining };
  };
  await rotate();
  // Allow an already-posted snapshot to arrive before checking the clock.
  await page.waitForTimeout(250);
  const frozen = await clock();
  assert.equal(frozen.stage, 'paused');
  assert.ok(Number.isFinite(frozen.tick) && Number.isFinite(frozen.remaining));
  await page.waitForTimeout(1200);
  assert.deepEqual(await clock(), frozen, 'simulation advanced behind the orientation prompt');
  await snap(tag + '-portrait');
  await page.setViewportSize(landscape);
  await page.locator('#touch-rotate').waitFor({ state: 'hidden', timeout: 5000 });
  await page.waitForTimeout(1000);
  assert.deepEqual(await clock(), frozen, 'returning to landscape resumed without a gesture');
  await click('#pg-pause [data-act=resume]');
  await page.waitForFunction(tick => {
    const state = document.querySelector('#training-layer')?.stats?.();
    return state?.stage === 'playing' && state.tick > tick;
  }, frozen.tick, { timeout: 10000 });
  const resumed = await clock();
  assert.equal(workerCount(), 1);
  await rotate();
  report.rotation = { tag, frozen, resumed };
  await click(quit);
}

async function play({ id, mode, cooperative }, round) {
  const before = values.finish && await career();
  const tag = [id, mode.id, round].join('-');
  const classic = mode.id === 'classic', hardpoint = mode.id === 'hardpoint', grenades = mode.id === 'tdm' || classic;
  report.current = tag;
  await click('#pg-main [data-act=training]');
  await click('#training-map [data-map="' + id + '"]');
  await click('#training-mode-tabs [role=radio]:has-text("' + mode.name + '")');
  if (engine) await click('#training-difficulty-tabs [role=radio]:first-child');
  if (requireLock) await page.bringToFront();
  const started = Date.now();
  await click('#training-start');
  await page.waitForFunction(coop => {
    const error = document.getElementById('training-status')?.textContent;
    if (error && !document.querySelector('#training-layer')) throw Error(error);
    const state = document.querySelector('#training-layer')?.stats?.();
    return document.querySelector('#match-loading').hidden && state?.stage === 'playing' &&
      state.actors === (coop ? 0 : 9) && state.frames > 1;
  }, cooperative, { timeout: 60000 });
  const visible = Date.now();
  const first = await stats();
  assert.equal(first.map, id);
  assert.equal(first.mode, mode.id);
  assert.equal(first.phase, 'countdown');
  assert.equal(first.weaponModel, first.me.weapon);
  assert.equal(first.device, values.touch ? 'touch' : 'keyboard');
  assert.ok(first.remaining >= 2.5, 'countdown started while the loading screen was still visible');
  assert.equal(first.me.grenades, grenades ? 2 : 0);
  assert.equal(await page.locator(layer + '.ammo small').isVisible(), grenades);
  assert.equal(await page.locator(layer + '[data-key=grenade]').isVisible(), !!values.touch && grenades);
  assert.equal(await page.locator(layer + '#gh-hardpoint').isVisible(), hardpoint);
  if (engine) {
    assert.equal(await page.locator(layer + '#classic-hud').count(), Number(classic));
    assert.equal(await page.locator(layer + '.classic-panel').isVisible(), classic && !values.touch);
    for (const key of ['k9', 'dive'])
      assert.equal(await page.locator(layer + '[data-key=' + key + ']').isVisible(), classic && !!values.touch);
  }
  assert.equal(await page.locator('#training-layer').count(), 1);
  assert.equal(workerCount(), 1);
  if (engine) {
    await memory();
    assert.equal(await page.locator('#ui .page.on').count(), 0);
  } else assert.ok(await page.evaluate(() => !GH.debug.ctx.hud.menus.page &&
    GH.debug.gfx.renderer === window.initialRenderer && GH.debug.gfx.renderer.domElement === window.initialCanvas));
  assert.equal(await page.locator('iframe').count(), 0);
  if (requireLock) await page.waitForFunction(() => document.pointerLockElement?.id === 'training-input', null, { timeout: 4000 });
  if (values.offline) await browser.setOffline(true);
  await wait(() => document.querySelector('#training-layer')?.stats?.().phase === 'live');
  const live = Date.now();
  const posture = classic && await classicActions(first, tag);
  if (values.touch) await click(layer + '[data-key=fire]');
  else {
    await page.mouse.down();
    await page.waitForTimeout(180);
    await page.mouse.up();
  }
  await wait(() => document.querySelector('#training-layer')?.stats?.().me.shotAck > 0);
  const fired = await stats();
  assert.ok(fired.me.ammo < first.me.ammo);
  const reloaded = engine && await reload(first, fired);
  if (cooperative) {
    await wait(() => document.querySelector('#training-layer')?.stats?.().coop?.self?.interaction === '无人机扫描');
    if (values.touch) await click(layer + '#gh-cordon-interact');
    else {
      await page.keyboard.press('l');
      await wait(() => document.querySelector('#training-layer')?.stats?.().torch);
      await page.keyboard.press('h');
    }
    await wait(() => {
      const s = document.querySelector('#training-layer')?.stats?.();
      return s?.infected?.active > 0 && (s.coop?.self?.scan > 0 || s.coop?.flight?.job === 'scan');
    });
    assert.ok(await page.locator(layer + '#gh-cordon').isVisible());
  }
  await snap(tag + '-live');
  if (classic && round === 1 && id === k9Map?.id) report.k9 = { tag, ...await deployDog(tag, live) };
  if (values.touch) await click(layer + '#score-toggle');
  else await page.keyboard.down('Tab');
  await page.locator(layer + '#standings').waitFor({ state: 'visible', timeout: 4000 });
  assert.equal(await page.locator(layer + '#standings tbody tr').count(), cooperative ? 1 : 10);
  assert.equal(await page.locator(layer + '#standings table').count(), cooperative ? 1 : 2);
  if (values.touch) await click(layer + '#score-toggle');
  else await page.keyboard.up('Tab');
  await pause();
  await page.waitForFunction(engine => (engine ? document.querySelector('#pg-pause.on') : GH.debug.ctx.hud.menus.page === 'pause') &&
    document.querySelector('#training-layer')?.dataset.stage === 'paused', engine);
  assert.ok((await page.locator('#pg-pause .kicker').first().textContent()).includes(mode.name));
  await page.waitForTimeout(230);
  const paused = await stats();
  await page.waitForTimeout(220);
  assert.equal((await stats()).tick, paused.tick);
  await click('#pg-pause [data-act=resume]');
  await wait(() => document.querySelector('#training-layer')?.dataset.stage === 'playing');
  if (requireLock) await page.waitForFunction(() => document.pointerLockElement?.id === 'training-input', null, { timeout: 4000 });
  await page.waitForFunction(tick => document.querySelector('#training-layer')?.stats().tick > tick, paused.tick);
  const landscape = values.rotate && !report.matches.length && page.viewportSize();
  let result;
  if (values.finish) {
    result = await finishRound(tag, cooperative, before);
  } else if (landscape) {
    await checkRotation(tag, landscape);
    if (values.offline) await browser.setOffline(false);
  } else {
    await pause();
    if (values.offline) await browser.setOffline(false);
    await click('#pg-pause [data-act=quit]');
    await click('#pg-pause [data-act=quit]');
  }
  await page.waitForFunction(engine => (engine ? document.querySelector('#pg-main.on') : GH.debug.ctx.hud.menus.page === 'main') &&
    !document.querySelector('#training-layer') && !document.pointerLockElement && document.querySelector('#match-loading').hidden, engine);
  await page.waitForTimeout(450);
  assert.equal(workerCount(), 0);
  if (result) assert.deepEqual(await career(), result.saved, 'quitting must not repeat the settlement');
  if (landscape) {
    await page.setViewportSize(landscape);
    await page.locator('#touch-rotate').waitFor({ state: 'hidden', timeout: 5000 });
    assert.ok(await page.locator('#pg-main [data-act=training]').isVisible());
    // The orientation hint and the renderer listen to different browser
    // events. Wait for the first landscape paint, not just the earlier CSS
    // visibility change, before comparing both drawing-buffer dimensions.
    if (engine) await page.waitForFunction(({ width, height }) => {
      const canvas = document.getElementById('c');
      return canvas.width === width && canvas.height === height;
    }, report.before, { timeout: 3000 });
  }
  assert.ok(await page.evaluate(() => !document.body.classList.contains('coop-session')));
  const after = await memory();
  assert.equal(after.ratio, report.before.ratio);
  const item = { tag, visibleMs: visible - started, countdownMs: live - visible, actors: first.actors,
    remaining: first.remaining, weapon: first.weaponModel, ammo: [first.me.ammo, fired.me.ammo],
    ...(engine && { reloaded }), ...(classic && { posture }), result,
    shotAck: fired.me.shotAck, infected: paused.infected?.active, offline: !!values.offline, firstCalls: first.calls, firstTriangles: first.triangles, after };
  report.matches.push(item);
  delete report.current;
  console.log(JSON.stringify(item));
}

try {
  await boot();
  const cdp = values['heap-objects'] && await browser.newCDPSession(page);
  for (let i = 1; i <= count; ++i) {
    for (const match of matches) await play(match, i);
    if (cdp) await recordHeapObjects(cdp, report, i, count);
  }
  assert.equal(report.matches.length, count * matches.length);
  if (k9Map) assert.ok(report.k9);
  if (values['drop-worker']) assert.ok(report.workerRequests >= report.matches.length + 1,
    'one worker script must have failed before the successful attempt');
  if (engine && !report.resourceFailures.some(f => f.path.endsWith('/assets/first-light.mp3')))
    assert.ok(report.menuTrackRequests <= 1, 'returning from training downloaded the menu track again');
  assert.deepEqual(report.legacyRequests, []);
  assert.deepEqual(report.errors, []);
} catch (error) {
  report.errors.push(String(error));
  report.lastStats = await stats().catch(() => null);
  await snap('error').catch(() => {});
  throw error;
} finally {
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
