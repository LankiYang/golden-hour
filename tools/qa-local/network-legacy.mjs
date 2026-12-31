// From the project root: node tools/qa-local/network-legacy.mjs
// Uses the installed Go cache, local Git history and Playwright. No QA server
// or control endpoint. Only the real server from this revision runs here.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configureGraphics, startRoom, waitForMenu } from './browser.mjs';
import { WEAPON_IDS } from '../../client/weapon-catalog.js';
import { standalonePreset } from '../../client/weapon-presets.js';

const revision = '8f4305f1c2c4e3e8874051aa91da4ed22bbf66fb';
const base = 'http://127.0.0.1:18195';
const url = base + '/?online=engine&transport=webrtc';
const out = '.local/w18/legacy';
const report = { revision, url, started: new Date(), errors: [], blocked: [], ok: false };
const pages = [], both = fn => Promise.all(pages.map(fn));
const wait = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { polling: 40, timeout });
const click = (page, selector) => page.locator(selector).click({ timeout: 30000 });
const sample = page => page.evaluate(() => qa.sample());

// The old static server verifies every embedded map against its serving
// root. Keep its exact metadata, including maps outside the tested room.
// Share unchanged worlds read-only and serve this checkout's frontend.
function build(stage) {
  const git = (...args) => execFileSync('git', args, { maxBuffer: 16 << 20 });
  const worlds = 'assets/maps/*/*/world.json';
  const changed = git('diff', '--name-only', revision, '--', worlds).toString().trim().split('\n').filter(Boolean);
  const archive = git('archive', revision, '--', 'go.mod', 'go.sum', 'cmd/server', 'internal', ':!internal/**/*_test.go',
    'assets/embed.go', 'assets/training/catalog.json', 'assets/maps/catalog.json', 'assets/maps/*/*/manifest.json',
    'assets/maps/*/*/gameplay.json', 'assets/maps/*/*/build.json', ...changed.filter(f => git('ls-tree', revision, f).length));
  execFileSync('tar', ['-xf', '-', '-C', stage], { input: archive });
  for (const file of git('ls-tree', '-r', '--name-only', revision, 'assets/maps').toString().trim().split('\n')) {
    const target = join(stage, file);
    if (existsSync(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    if (file.endsWith('/world.json')) linkSync(file, target);
    else symlinkSync(resolve(file), target);
  }
  function expose(file) {
    const target = join(stage, file);
    if (existsSync(target)) return;
    mkdirSync(dirname(target), { recursive: true });
    symlinkSync(resolve(file), target);
  }
  for (const name of ['index.html', 'renderer.html', 'training.html', 'i18n-zh.js', 'dist/game.js']) expose(name);
  for (const dir of ['assets', 'assets/training']) for (const name of readdirSync(dir)) expose(join(dir, name));
  // Go's WalkDir skips symlink directories. Link client files individually.
  for (const file of readdirSync('client', { recursive: true, withFileTypes: true })) {
    if (file.isFile()) expose(join(file.parentPath, file.name));
  }
  execFileSync('go', ['build', '-mod=readonly', '-buildvcs=false', '-ldflags=-s -w', '-o', 'server', './cmd/server'], {
    cwd: stage, stdio: 'inherit', env: { ...process.env, GOPROXY: 'off', GOWORK: 'off', GOTOOLCHAIN: 'local' },
  });
}

async function ready(server) {
  for (let n = 0; n < 150; n++) {
    assert.equal(server.exitCode, null, 'Legacy server exited during startup');
    const res = await fetch(base + '/api/config', { redirect: 'error', signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (res?.ok) {
      const config = await res.json();
      assert.equal(config.url, 'https://127.0.0.1:18568/connect');
      assert.deepEqual(config.rtc.iceServers, []);
      return;
    }
    await delay(200);
  }
  throw Error('Legacy server startup timed out');
}

function setup({ label, ids }) {
  // Disposable accounts unlock a non-default magazine through the normal UI.
  const growth = { xp: 480000, matches: 410, wins: 195, kills: 400 * ids.length, allAttachmentsUnlocked: false,
    weapons: Object.fromEntries(ids.map(id => [id, [400, 100, 240, 160, 90, 75]])) };
  const cloud = { gh_growth_v1_seed: JSON.stringify({ v: 1, p: growth }) };
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibilitoy.com/offline-qa' });
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: 'QA-' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async fields => { Object.assign(cloud, fields); },
    getMyRank: async () => ({ ranked: false }), submitScore: async () => {}, getRankList: async () => [],
    getAuthorRelation: async () => ({ status: 'ok', data: { isFollowing: true, isAuthor: false } }),
    getVideoUserActions: async () => ({ status: 'ok', items: [{ bvid: 'BV1drWB6wEyr', aid: 117609609626997,
      status: 'ok', liked: true, coinCount: 1, favorited: true }] }), navigate: async () => {},
  };
  const qa = window.qa = {
    hello: [], welcome: [], shots: [], gear: 0, left: 0, leave: 0, errors: 0,
    stats: () => document.querySelector('#online-room')?.matchStats?.(),
    hud: () => document.querySelector('#training-layer .training-overlay')?.shadowRoot?.getElementById('ammo'),
    sample() {
      const s = qa.stats();
      const row = p => p && ({ id: p.id, weapon: p.weapon, ammo: p.ammo, ack: p.shotAck });
      const actor = s?.remoteActors?.find(a => a.id === qa.opponent);
      return { stage: s?.stage, phase: s?.phase, page: GH.debug.ctx.hud.menus.page, transport: GH.debug.network.transport,
        tick: qa.tick, model: s?.weaponModel, magazine: s?.magazineModel, local: row(s?.me), hud: +qa.hud()?.textContent,
        self: row(qa.me), peer: row(qa.peer), actor, variants: s?.actorVariants, pending: s?.pendingActorVariants,
        failed: s?.failedActorVariants, hello: qa.hello, welcome: qa.welcome, gear: qa.gear, shots: qa.shots,
        leave: qa.leave, left: qa.left, errors: qa.errors, closed: qa.pc?.signalingState === 'closed' };
    },
  };
  // Observe unmodified channel traffic. Retain only public protocol fields.
  window.WebTransport = undefined;
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(config) {
      if (config?.iceServers?.length) throw Error('Only direct loopback WebRTC is allowed');
      super(config);
      qa.pc = this;
    }
    setRemoteDescription(answer) {
      for (const line of answer.sdp.match(/^a=candidate:.+$/gm) ?? []) {
        if (line.split(' ')[4] !== '127.0.0.1') throw Error('Non-loopback ICE candidate');
      }
      return super.setRemoteDescription(answer);
    }
    createDataChannel(label, options) {
      const channel = super.createDataChannel(label, options);
      if (label !== 'reliable') return channel;
      const decoder = new TextDecoder(), send = channel.send;
      function observe(data, outgoing) {
        const text = typeof data === 'string' ? data : decoder.decode(data);
        for (const line of text.trim().split('\n')) {
          const e = JSON.parse(line);
          if (outgoing) {
            if (e.type === 'hello') qa.hello.push({ actorGear: e.actorGear, roundStats: e.roundStats, shotAcks: e.shotAcks });
            if (e.type === 'shot') qa.shots.push([e.weapon, e.shotSeq]);
            if (e.type === 'leave') qa.leave++;
          } else {
            if (e.type === 'welcome') qa.welcome.push({ id: e.id, room: e.room, protocol: e.protocol,
              magazine: e.weaponBuilds?.scar?.magazine, capacity: e.weapons.find(w => w.id === 'scar')?.mag,
              extras: ['actorGear', 'roundStats', 'completedShots', 'shotStats'].filter(key => Object.hasOwn(e, key)) });
            if (e.type === 'actor-gear') qa.gear++;
            if (e.type === 'room') qa.room = { id: e.room, phase: e.phase, map: e.mapId, mode: e.modeId,
              humans: e.players.filter(p => !p.bot && p.connected).map(p => p.id) };
            if (e.type === 'left') qa.left++;
            if (e.type === 'error') qa.errors++;
          }
        }
      }
      channel.addEventListener('message', event => observe(event.data, false));
      channel.send = function(data) { send.call(this, data); observe(data, true); };
      return channel;
    }
  };
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    if (event.type === 'snapshot' && this.writer) {
      qa.tick = event.detail.tick;
      qa.me = event.detail.players.find(p => p.id === this.id);
      qa.peer = event.detail.players.find(p => p.id === qa.opponent);
    }
    return dispatch.call(this, event);
  };
}

async function open(browser, label) {
  const p = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1280, height: 720 } });
  pages.push(p);
  await p.context().route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    if (origin === base) return route.continue();
    report.blocked.push(origin);
    return route.abort();
  });
  await p.context().routeWebSocket('**/*', socket => { report.blocked.push(new URL(socket.url()).origin); return socket.close(); });
  p.on('pageerror', e => report.errors.push([label, e.stack]));
  p.on('console', m => {
    if (m.type() === 'error' || /WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(m.text()))
      report.errors.push([label, m.text().slice(0, 300)]);
  });
  await p.addInitScript(configureGraphics);
  await p.addInitScript(setup, { label, ids: WEAPON_IDS });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(p);
  await click(p, '#pg-main [data-act=online]');
  await wait(p, () => !document.querySelector('#online-create').disabled && GHWeaponChallenges.canEquipWeapon('scar'));
  await click(p, '[data-act=online-gunsmith]');
  for (const selector of ['#gs-tabs [data-w=scar]', '[data-m=att]', '.slot[data-slot=magazine]', '.opt[data-id=scar30]'])
    await click(p, '#pg-gunsmith ' + selector);
  await wait(p, () => GHProgress.readLoadout().builds.scar?.magazine === 'scar30');
  if (await p.evaluate(() => GHProgress.readLoadout().primary) !== 'scar') await click(p, '#gs-equip');
  await click(p, '#pg-gunsmith .backb');
  await wait(p, () => GH.debug.ctx.hud.menus.page === 'online' && GHProgress.readLoadout().primary === 'scar');
  return p;
}

async function smoke(browser) {
  const host = await open(browser, 'H'), guest = await open(browser, 'G');
  await click(host, '#online-map [data-map=killhouse]');
  await click(host, '#online-create');
  await wait(host, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
    document.querySelector('#match-loading').hidden, null, 90000);
  const room = await host.evaluate(() => qa.room.id);
  await click(guest, '#online-list [data-act="online-room:' + room + '"][data-joinable=true]');
  await both(p => wait(p, id => qa.room?.id === id && qa.room.phase === 'lobby' && qa.room.humans.length === 2 &&
    !document.querySelector('#online-room').hidden && document.querySelector('#match-loading').hidden, room, 90000));
  const ids = await both(p => p.evaluate(() => qa.welcome[0].id));
  assert.ok(ids[0] && ids[1] && ids[0] !== ids[1]);
  await both((p, i) => p.evaluate(id => { qa.opponent = id; }, ids[1 - i]));
  await startRoom(host);
  await both(p => wait(p, () => {
    const s = qa.stats();
    return s?.active && s.stage === 'playing' && s.phase === 'live' && s.map === 'killhouse' && s.mode === 'tdm' &&
      s.frames > 2 && s.triangles > 100 && s.me?.alive && qa.me?.alive && qa.peer?.alive && qa.hud()?.checkVisibility() &&
      s.remoteActors?.some(a => a.id === qa.opponent && a.weapon === 'scar' && a.alive) &&
      document.querySelector('#match-loading').hidden;
  }, null, 90000));
  report.spawn = await both(sample);
  for (const [i, s] of report.spawn.entries()) {
    assert.equal(s.transport, 'webrtc');
    assert.deepEqual(s.hello, [{ actorGear: true, roundStats: true, shotAcks: true }]);
    assert.deepEqual(s.welcome, [{ id: ids[i], room, protocol: 1, magazine: 'scar30', capacity: 30, extras: [] }]);
    assert.deepEqual([s.model, s.magazine, s.local.ammo, s.self.ammo, s.peer.ammo, s.hud], ['scar', 'scar30', 30, 30, 30, 30]);
    assert.deepEqual([s.self.ack, s.peer.ack, s.shots.length], [0, 0, 0]);
    assert.deepEqual([s.actor.requestedWeapon, s.actor.variant, s.actor.build], ['scar', null, standalonePreset('scar').build]);
    assert.deepEqual([s.gear, s.variants, s.pending, s.failed], [0, [], [], []]);
  }
  // Acknowledging a command can also mean rejection. Check the actual
  // magazine on both connections, plus the predicted and displayed ammo.
  await both(p => p.mouse.click(640, 360));
  await both(p => wait(p, () => {
    const s = qa.stats();
    return qa.me?.shotAck === 1 && qa.peer?.shotAck === 1 && qa.me.ammo === 29 && qa.peer.ammo === 29 &&
      !qa.me.cooldown && s.me.shotAck === 1 && s.me.ammo === 29 && +qa.hud().textContent === 29;
  }));
  report.fired = await both(sample);
  for (const [i, s] of report.fired.entries()) {
    assert.deepEqual(s.shots, [['scar', 1]]);
    assert.deepEqual(s.self, s.local);
    assert.deepEqual(s.self, report.fired[1 - i].peer);
  }
  await both(p => p.keyboard.press('p'));
  await both(p => wait(p, () => qa.stats()?.stage === 'paused' && GH.debug.ctx.hud.menus.page === 'pause' &&
    document.querySelector('#pg-pause').checkVisibility() && !document.pointerLockElement));
  report.paused = await both(sample);
  for (const p of [guest, host]) {
    await click(p, '#pg-pause [data-act=quit]');
    await click(p, '#pg-pause [data-act=quit][data-armed]');
    await wait(p, () => GH.debug.ctx.hud.menus.page === 'main' && !document.querySelector('#training-layer') &&
      document.querySelector('#match-loading').hidden && !document.pointerLockElement && qa.pc.signalingState === 'closed');
  }
  report.exit = await both(sample);
  for (const s of report.exit)
    assert.deepEqual([s.hello.length, s.welcome.length, s.leave, s.left, s.closed, s.gear, s.errors], [1, 1, 1, 1, true, 0, 0]);
  assert.deepEqual(report.blocked, []);
  assert.deepEqual(report.errors, []);
}

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(resolve(out, 'server-'));
const result = join(out, 'report-' + Date.now() + '.json');
let browser, server;
try {
  console.log('Legacy server', revision, result);
  build(stage);
  server = spawn(join(stage, 'server'), ['-http-addr=127.0.0.1:18195', '-addr=127.0.0.1:18568',
    '-rtc-addr=127.0.0.1:18569', '-public-url=https://127.0.0.1:18568', '-origins=' + base, '-ice-servers=[]'], {
    cwd: stage, stdio: 'inherit', env: { PATH: process.env.PATH },
  });
  await ready(server);
  browser = await chromium.launch({ headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  await smoke(browser);
  report.ok = true;
  console.log('PASS legacy server, two stock remote models, both magazines 30 -> 29, both exits acknowledged');
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(p => sample(p).catch(String));
  throw error;
} finally {
  try { await browser?.close(); } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const done = once(server, 'exit');
      server.kill('SIGTERM');
      await done;
    }
    rmSync(stage, { recursive: true, force: true });
    writeFileSync(result, JSON.stringify(report, null, 2) + '\n');
  }
}
