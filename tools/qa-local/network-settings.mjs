// Local WebRTC only. Start tools/qa-local/server.go separately.
// node tools/qa-local/network-settings.mjs [--engine] [--keyboard | --touch] [--headed | --require-lock]
// Default: run both in separate, disposable profiles.
// --engine starts with the independent lobby and rejects the legacy bundle.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';
import { WEAPON_BY_ID } from '../../client/weapon-catalog.js';

const { values } = parseArgs({ args: import.meta.main ? process.argv.slice(2) : [], options: {
  engine: { type: 'boolean' }, keyboard: { type: 'boolean' }, touch: { type: 'boolean' }, headed: { type: 'boolean' },
  'require-lock': { type: 'boolean' },
} });
const requireLock = !!(values.headed || values['require-lock']);
if (values['require-lock']) assert.ok(!values.touch || values.keyboard, '--require-lock needs the keyboard check');
const base = 'http://127.0.0.1:18095';
export function settingsURL(engine) {
  return base + (engine ? '/?runtime=engine' : '/?online=engine') + '&transport=webrtc';
}

export function settingsResource(url, engine) {
  const target = new URL(url);
  if (target.origin !== base) return 'blocked';
  const path = decodeURIComponent(target.pathname);
  if (engine && /\/(?:dist\/game|client\/bootstrap)\.js$/i.test(path)) return 'blocked';
  if (engine && path.endsWith('/client/boot-engine.js')) return 'boot';
  if (path.endsWith('/client/webgl-context.js')) return 'context';
  return 'allow';
}

// Observe the actual boot result in this disposable page only, as in
// network-cycle. Do not boot twice or replace the application's renderer.
export function observeSettingsBoot(source) {
  const call = 'await bootEngine();';
  assert.equal(source.split(call).length, 2, 'Expected a single call to bootEngine');
  return source.replace(call, 'window.qa.runtime = ' + call);
}

const engine = !!values.engine, url = settingsURL(engine);
const out = (engine ? '.local/p6/network-settings-engine-' : '.local/integration/network-settings-') + Date.now();
const report = { url, engine, headed: !!values.headed, requireLock, started: new Date(), checks: [], blocked: [], errors: [] };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
const launch = {
  headless: !values.headed, executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--window-size=1480,900', '--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-gpu-shader-disk-cache', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
};

function localUser({ label, origin, engine }) {
  if (location.origin !== origin) return;
  Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const cloud = {};
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: 'QA-' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async value => { Object.assign(cloud, value); },
    getMyRank: async () => ({ ranked: false }), submitScore: async () => {}, getRankList: async () => [],
    navigate: async () => {},
  };
  window.WebTransport = window.WebSocket = undefined;
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(config) {
      if (config?.iceServers?.length) throw Error('External ICE disabled');
      super(config);
    }
    setRemoteDescription(answer) {
      const candidates = answer.sdp.split(/\r?\n/).filter(line => line.startsWith('a=candidate:'));
      if (!candidates.length || candidates.some(line => {
        const [, , , , host, port] = line.split(/\s+/);
        return host !== '127.0.0.1' || port !== '18469';
      }))
        throw Error('Expected loopback-only WebRTC');
      return super.setRemoteDescription(answer);
    }
  };
  const qa = window.qa = {
    welcomes: 0, events: [], stats: () => document.querySelector('#online-room')?.matchStats?.(),
    host: () => engine ? qa.runtime : window.GH?.debug,
    page: () => qa.host()?.ctx.hud.menus.page,
    sameSurface: () => qa.host().gfx.renderer === qa.renderer && qa.renderer.domElement === qa.canvas &&
      qa.canvas === document.querySelector('canvas#c') && qa.renderer.getContext() === qa.gl,
    hud: selector => document.querySelector('#training-layer .training-overlay')?.shadowRoot?.querySelector(selector),
    sample() {
      const { stage, phase, map, mode, me, device, frames, tick, ads, quality, lost } = qa.stats() || {};
      const player = p => p && ({ id: p.id, x: p.x, z: p.z, yaw: p.yaw, ammo: p.ammo, shotAck: p.shotAck });
      return { stage, phase, map, mode, device, frames, tick, ads, quality, lost,
        page: qa.page(), room: qa.room?.room, round: qa.room?.round, welcomes: qa.welcomes,
        player: player(me), server: player(qa.me), serverTick: qa.tick, hudAmmo: Number(qa.hud('#ammo')?.textContent),
        lock: document.pointerLockElement?.id ?? null, stick: qa.hud('#move i')?.style.transform,
        context: qa.context?.()?.status, borrowed: qa.runtime?.stage?.borrowed,
        error: document.querySelector('#online-error:not([hidden])')?.textContent };
    },
  };
  // Observe the real transport once. The match bridge redispatches the same
  // welcome and snapshots to its private EventTarget.
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    const e = event.detail;
    if (event.type === 'event' && e?.type === 'welcome' && this.writer) {
      qa.net = this;
      qa.welcomes++;
      qa.id = e.id;
    }
    if (this === qa.net) {
      if (event.type === 'event' && e.type === 'room') {
        qa.room = e;
        qa.events.push({ type: e.type, room: e.room, round: e.round, phase: e.phase });
      }
      if (event.type === 'event' && e.type === 'error') qa.events.push({ type: e.type, message: e.message });
      if (event.type === 'snapshot') {
        qa.tick = e.tick;
        qa.me = e.players.find(p => p.id === qa.id);
      }
    }
    return dispatch.call(this, event);
  };
}

async function run(chromium, touch) {
  const device = touch ? 'touch' : 'keyboard';
  const viewport = touch ? { width: 844, height: 390 } : { width: 1366, height: 768 };
  // Use a fresh ordinary profile for a headed desktop as in the solo
  // checks. Private contexts can have different pointer-lock permissions.
  const context = await chromium.launchPersistentContext('', {
    ...launch, viewport: values.headed && !touch ? null : viewport,
    isMobile: touch, hasTouch: touch, serviceWorkers: 'block',
  });
  let contextModule;
  await context.route('**/*', async route => {
    const target = route.request().url();
    const resource = settingsResource(target, engine);
    if (resource === 'blocked') {
      report.blocked.push(new URL(target).origin === base ? new URL(target).pathname : new URL(target).origin);
      return route.abort();
    }
    if (resource === 'boot') {
      try {
        const response = await route.fetch({ maxRedirects: 0 });
        assert.ok(response.ok(), 'Independent boot request failed');
        return route.fulfill({ response, body: observeSettingsBoot(await response.text()) });
      } catch (error) {
        report.errors.push(device + ' ' + String(error));
        return route.abort();
      }
    }
    // Use the exact module instance holding the canvas diagnostics. Asset
    // prefixes vary and neither entry point needs a bootstrap preload link.
    if (resource === 'context') contextModule = target;
    return route.continue();
  });
  await context.routeWebSocket('**/*', socket => {
    report.blocked.push(new URL(socket.url()).origin);
    return socket.close();
  });
  // In Chromium the persistent context's startup document can reject lock
  // with WrongDocumentError even when permissions report "granted".
  const page = !touch && requireLock ? await context.newPage() : (context.pages()[0] || await context.newPage());
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.errors.push(device + ' ' + String(error)));
  page.on('console', msg => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error|WebGL resource restoration failed/.test(msg.text()))
      report.errors.push(device + ' ' + msg.text().slice(0, 400));
  });
  if (!touch) {
    report.locks = [];
    await page.exposeFunction('qaLockEvent', event => report.locks.push(event));
    await page.addInitScript(() => {
      for (const type of ['pointerlockchange', 'pointerlockerror']) document.addEventListener(type, () => {
        void window.qaLockEvent({ type, target: document.pointerLockElement?.id, focus: document.hasFocus(),
          visible: document.visibilityState, stage: window.qa?.stats?.()?.stage });
      });
    });
  }
  await page.addInitScript(configureGraphics);
  await page.addInitScript(localUser, { label: touch ? 'Y' : 'J', origin: base, engine });
  const wait = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { polling: 50, timeout });
  const click = selector => page.locator(selector)[touch ? 'tap' : 'click']();
  const snap = async name => {
    if (process.env.GH_QA_SKIP_SCREENSHOTS !== '1')
      await page.screenshot({ path: out + '/' + device + '-' + name + '.jpg', quality: 86 });
  };
  const sample = () => page.evaluate(() => qa.sample());
  const check = async (name, extra) => {
    report.checks.push({ name, ...await sample(), ...extra });
    console.log(device, name);
    await save();
  };
  const ticks = async count => wait(tick => qa.tick >= tick, (await sample()).serverTick + count);
  const resume = '#pg-pause [data-act=resume]';
  const paused = () => wait(() => qa.stats()?.stage === 'paused' && qa.page() === 'pause' &&
    !document.pointerLockElement && !qa.hud('#hud')?.checkVisibility());
  const pause = async () => {
    if (touch) await click('#training-layer #pause');
    else await page.keyboard.press('p');
    await paused();
  };
  // Chromium can deny pointer lock in a headless window. Exercise the
  // visible game with real pointer motion in either case. A fresh press
  // can also grant a lock that was denied during the initial deployment.
  async function mouseLook(step) {
    if (requireLock) await wait(() => document.pointerLockElement?.id === 'training-input', null, 4000);
    const x = viewport.width / 2, y = viewport.height / 2;
    await page.mouse.move(x, y);
    await wait(frames => {
      const state = qa.stats();
      return state.frames > frames && Math.abs(Math.sin(state.me.yaw - qa.me.yaw)) < .01;
    }, (await sample()).frames);
    const before = await sample();
    const drag = before.lock === null;
    if (drag) await page.mouse.down({ button: 'right' });
    else assert.equal(before.lock, 'training-input', 'Another surface owns the mouse');
    try {
      if (drag) await wait(() => qa.stats()?.ads);
      await page.mouse.move(x + 120, y, { steps: 4 });
      await wait(({ player, server }) => {
        const local = qa.stats()?.me;
        return local && qa.me && Math.sin(local.yaw - player.yaw) < -.03 &&
          Math.sin(qa.me.yaw - server.yaw) < -.03 && Math.abs(Math.sin(local.yaw - qa.me.yaw)) < .01;
      }, before);
      const after = await sample();
      if (after.lock !== null || !drag) assert.equal(after.lock, 'training-input');
      assert.equal(after.server.shotAck, before.server.shotAck, 'Turning fired the weapon');
      await check('mouse look on ' + step, {
        method: !drag ? 'pointer lock' : after.lock ? 'lock on press' : 'right drag',
        initialYaw: before.server.yaw, finalYaw: after.server.yaw,
      });
    } finally {
      if (drag) await page.mouse.up({ button: 'right' });
    }
    await wait(() => !qa.stats()?.ads);
  }
  async function play(step) {
    const before = await sample();
    await click(resume);
    await wait(frames => {
      const s = qa.stats();
      return s?.stage === 'playing' && s.phase === 'live' && s.frames > frames + 1 &&
        !s.lost && s.me.alive && qa.hud('#hud')?.checkVisibility() && !qa.page();
    }, before.frames, 45000);
    assert.equal(await page.locator('#training-layer #move').isVisible(), touch);
    const after = await sample();
    assert.equal(after.device, device);
    assert.equal(after.ads, false, 'Aim survived the interruption');
    assert.equal(after.stick, '', 'Joystick was still held on resume');
    assert.equal(after.room, before.room);
    assert.equal(after.round, before.round);
    assert.equal(after.welcomes, 1);
    if (touch) assert.equal(after.lock, null);
    else await mouseLook(step);
  }
  async function confirmedShot() {
    const { server } = await sample();
    if (touch) await click('#training-layer [data-key=fire]');
    else await page.keyboard.press('j');
    await wait(({ shotAck, ammo }) => {
      const s = qa.stats();
      return qa.me?.shotAck > shotAck && qa.me.ammo < ammo && s?.me.shotAck === qa.me.shotAck &&
        s.me.ammo === qa.me.ammo && Number(qa.hud('#ammo').textContent) === qa.me.ammo;
    }, server);
    const shot = await sample();
    assert.equal(server.ammo - shot.server.ammo, shot.server.shotAck - server.shotAck);
    await check('confirmed fire', { priorAmmo: server.ammo });
  }
  async function settings() {
    await pause();
    const before = await sample();
    await click('#pg-pause [data-act=settings]');
    await click('#pg-settings .tab[data-tab=controls]');
    const key = '#pg-settings [data-key-action=fire] [data-key-slot="0"]';
    await click(key);
    await page.keyboard.press('j');
    assert.equal(await page.locator(key).textContent(), 'J');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('gh-key-bindings-v1')).bindings.fire), ['KeyJ']);
    await snap('rebind');
    await click('#pg-settings .tab[data-tab=graphics]');
    await click('#pg-settings [data-row="graphics:0"] button[data-o="2"]');
    await wait(() => qa.host().ctx.settings.quality === 'medium' && qa.host().gfx.quality === 'medium');
    if (engine) assert.equal(await page.evaluate(() =>
      JSON.parse(localStorage.getItem('golden-hour-settings-v1')).quality), 'medium');
    await page.keyboard.press('j');
    await ticks(12);
    const menu = await sample();
    assert.equal(menu.stage, 'paused');
    assert.ok(menu.serverTick > before.serverTick);
    assert.equal(menu.server.shotAck, before.server.shotAck, 'Fired behind settings');
    await snap('quality');
    await click('#pg-settings [data-act=back]');
    await paused();
    await play('settings resume');
    assert.equal((await sample()).quality, 'medium');
    await page.mouse.click(viewport.width / 2, viewport.height / 2);
    await ticks(15);
    const old = await sample();
    assert.equal(old.server.shotAck, before.server.shotAck, 'Original fire binding was still active');
    assert.equal(old.hudAmmo, before.server.ammo);
    await check('menu rebind Mouse0 to J, low to medium');
    await confirmedShot();
  }
  async function gestures(rotate) {
    const cdp = await context.newCDPSession(page);
    const send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const box = await page.locator('#training-layer #move').boundingBox();
    const stick = { id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const look = { id: 2, x: viewport.width * .6, y: viewport.height * .36 };
    const before = await sample();
    try {
      await send('touchStart', stick);
      await send('touchStart', stick, look);
      // Require two consecutive segments of translation and rotation, with
      // both contacts held throughout and both changes reaching the server.
      let prior = before;
      for (let segment = 0; segment < 2; segment++) {
        for (let i = 1; i <= 4; i++) {
          await send('touchMove', { ...stick, y: stick.y - 28 - i }, { ...look, x: look.x + (4 * segment + i) * 12 });
        }
        await wait(({ player, server }) => {
          const moved = (a, b) => b && Math.hypot(b.x - a.x, b.z - a.z) > .1 && Math.sin(b.yaw - a.yaw) < -.13;
          return qa.hud('#move i')?.style.transform && moved(player, qa.stats()?.me) && moved(server, qa.me);
        }, prior);
        prior = await sample();
      }
      assert.equal(prior.server.shotAck, before.server.shotAck);
      await check(rotate ? 'two fingers before portrait' : 'two fingers after portrait', { start: before.server });
      if (rotate) {
        await page.setViewportSize({ width: viewport.height, height: viewport.width });
        await page.locator('#touch-rotate [data-rotate-action=quit]').waitFor({ state: 'visible' });
        await paused();
      }
    } finally {
      await send('touchEnd');
      await cdp.detach();
    }
    await wait(() => qa.hud('#move i')?.style.transform === '');
    if (!rotate) return;
    await ticks(24);
    const stopped = await sample();
    await snap('portrait');
    await ticks(18);
    const portrait = await sample();
    assert.equal(portrait.stage, 'paused');
    assert.ok(Math.hypot(stopped.server.x - portrait.server.x, stopped.server.z - portrait.server.z) < .05,
      'Movement continued behind the portrait prompt');
    await check('portrait stopped movement while server clock advanced');
    await page.setViewportSize(viewport);
    await page.locator('#touch-rotate').waitFor({ state: 'hidden' });
    await ticks(12);
    await paused();
    await snap('landscape-paused');
    await play('landscape resume');
    await ticks(15);
    const after = await sample();
    assert.ok(Math.hypot(portrait.server.x - after.server.x, portrait.server.z - after.server.z) < .05,
      'A stale gesture restarted movement');
    await check('landscape requires resume');
  }
  async function recovery() {
    if (touch) await click('#training-layer [data-key=ads]');
    else await page.mouse.down({ button: 'right' });
    await wait(() => qa.stats()?.ads);
    const before = await sample();
    const original = await page.evaluate(() => {
      const state = qa.context();
      qa.ext = qa.gl.getExtension('WEBGL_lose_context');
      if (!qa.ext) throw Error('WEBGL_lose_context is unavailable');
      qa.ext.loseContext();
      return { lossCount: state.lossCount, restoreCount: state.restoreCount };
    });
    await wait(() => qa.context().status === 'lost' && qa.renderer.getContext().isContextLost());
    await paused();
    if (!touch) await page.mouse.up({ button: 'right' });
    if (await page.locator(resume).isEnabled()) await click(resume);
    await ticks(12);
    await paused();
    const lost = await sample();
    assert.equal(lost.lost, true);
    assert.equal(await page.evaluate(() => qa.context().lossCount), original.lossCount + 1);
    assert.equal(lost.server.shotAck, before.server.shotAck);
    await check('WebGL lost, resume blocked');
    await page.evaluate(() => qa.ext.restoreContext());
    await wait(() => qa.context().status === 'restored' && !qa.renderer.getContext().isContextLost(), null, 60000);
    await paused();
    await play('WebGL recovery');
    await wait(() => qa.stats()?.triangles > 0 && qa.stats()?.calls > 0);
    assert.equal((await sample()).quality, before.quality);
    assert.ok(await page.evaluate(() => qa.sameSurface()));
    assert.equal(await page.evaluate(() => qa.context().restoreCount), original.restoreCount + 1);
    await confirmedShot();
    await snap('restored');
    await check('WebGL restored with original controls and canvas');
  }
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    if (engine) {
      await wait(() => {
        if (!document.querySelector('#startup-error')?.hidden) throw Error('Independent startup failed');
        if (window.firstMenuReady === false) throw Error('The first menu frame exposed an unfinished lobby');
        if (typeof window.GH !== 'undefined') throw Error('Legacy runtime present');
        return window.firstMenuReady && qa.runtime?.independent && qa.page() === 'main' &&
          document.documentElement.dataset.runtime === 'engine' && !!document.querySelector('#online-map');
      }, null, 90000);
      assert.deepEqual(report.blocked, []);
    } else await waitForMenu(page);
    if (values.headed || requireLock && !touch) await page.bringToFront();
    if (!touch) {
      const environment = await page.evaluate(async () => ({
        width: innerWidth, height: innerHeight, focus: document.hasFocus(),
        permission: await navigator.permissions?.query({ name: 'pointer-lock' }).then(s => s.state).catch(() => 'unknown'),
      }));
      report.desktop = environment;
      Object.assign(viewport, { width: environment.width, height: environment.height });
    }
    assert.equal(page.url(), url);
    assert.ok(contextModule, 'Missing shared WebGL context module');
    assert.ok(await page.evaluate(async src => {
      const { contextDiagnostics } = await import(src);
      qa.renderer = qa.host().gfx.renderer;
      qa.canvas = qa.renderer.domElement;
      qa.gl = qa.renderer.getContext();
      qa.context = () => contextDiagnostics(qa.canvas);
      return qa.sameSurface() && qa.context()?.status === 'ready' && !qa.gl.isContextLost();
    }, contextModule), 'The lobby must own a live, observed WebGL canvas');
    await click('#pg-main [data-act=online]');
    await click('#online-map [data-map=killhouse]');
    await click('#online-create');
    if (touch) {
      await wait(() => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
        !document.querySelector('#online-room').hidden && document.querySelector('#match-loading').hidden, null, 90000);
      await click('#online-next');
    } else await startRoom(page);
    await wait(() => {
      const s = qa.stats();
      return s?.stage === 'playing' && s.phase === 'live' && s.me?.alive && s.frames > 1 &&
        qa.room?.phase === 'live' && qa.me?.alive && document.querySelector('#match-loading').hidden;
    }, null, 90000);
    const initial = await sample();
    assert.deepEqual([initial.map, initial.mode, initial.device], ['killhouse', 'tdm', device]);
    if (engine) {
      assert.equal(initial.borrowed, true);
      assert.equal(initial.quality, 'low');
      assert.ok(await page.evaluate(() => qa.sameSurface() && !qa.page()));
    }
    assert.equal(await page.evaluate(() => qa.net.metrics.transport), 'webrtc');
    // Retire bots so a respawn cannot masquerade as recovered input. No
    // changes to the host's aim, shot sequence, network or local game state.
    const seats = await page.evaluate(() => ({ Room: qa.room.room, Host: qa.id, Guest: qa.room.players.find(p => p.bot).id }));
    const response = await fetch('http://127.0.0.1:18096/control', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ ...seats, Weapon: WEAPON_BY_ID.ar.wireId, Ammo: 20 }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const { host } = await response.json();
    await wait(({ X, Z }) => {
      const m = qa.stats()?.me;
      return qa.me?.hp === 5000 && qa.me.ammo === 20 && m?.ammo === 20 && Math.hypot(m.x - X, m.z - Z) < .05;
    }, host);
    await check(engine ? 'independent menu, room and live match' : 'original menu, room and live match');
    if (touch) {
      assert.equal(initial.lock, null);
      await gestures(true);
      await gestures(false);
      await confirmedShot();
    } else {
      await mouseLook('deployment');
      await settings();
    }
    await recovery();
    await pause();
    await click('#pg-pause [data-act=quit]');
    await click('#pg-pause [data-act=quit]');
    await wait(() => qa.page() === 'main' && !document.querySelector('#training-layer') &&
      !document.body.classList.contains('online-session') && !document.pointerLockElement && document.querySelector('#match-loading').hidden);
    assert.equal(await page.locator('#pg-main [data-act=online]').isVisible(), true);
    assert.equal((await sample()).stage, 'idle');
    if (engine) {
      assert.equal((await sample()).borrowed, false);
      assert.ok(await page.evaluate(() => qa.sameSurface() && !qa.gl.isContextLost() && typeof window.GH === 'undefined'));
      assert.deepEqual(report.blocked, []);
    }
    assert.deepEqual(report.errors, []);
    await check('quit back to main menu');
  } catch (error) {
    report.failure = { device, error: error.stack, last: await sample().catch(String),
      diagnostics: engine ? await page.evaluate(() => ({
        page: document.querySelector('#ui .page.on')?.id,
        startup: document.querySelector('#startup-error:not([hidden])')?.textContent,
        online: document.querySelector('#online-error:not([hidden])')?.textContent,
        loading: document.querySelector('#match-loading:not([hidden]) [role="status"]')?.textContent,
        events: window.qa?.events.slice(-5),
      })).catch(String) : await readRoomDiagnostics(page) };
    await snap('failure').catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

if (import.meta.main) {
  const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
  await mkdir(out, { recursive: true });
  console.log(out);
  try {
    if (!values.touch || values.keyboard) await run(chromium, false);
    if (!values.keyboard || values.touch) await run(chromium, true);
    report.ok = true;
  } finally {
    await save();
  }
}
