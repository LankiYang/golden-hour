// From the repository root, with tools/qa-local/server.go already running:
// node tools/qa-engine-session.mjs [--training-only | --online-only | --direct]
// --direct pairs WebTransport with WebRTC, reconnects each in turn, then
// swaps them between rooms on the same pages. No WebSocket fallback.
// Disposable browser contexts, loopback only, in-memory platform fixtures.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { configureGraphics, startRoom } from './qa-local/browser.mjs';
import { decodeSnapshot } from '../client/snapshot-codec.js';
import { WEAPON_BY_ID } from '../client/weapon-catalog.js';

const { values } = parseArgs({ options: {
  'training-only': { type: 'boolean' }, 'online-only': { type: 'boolean' }, direct: { type: 'boolean' },
} });
assert.ok(Object.keys(values).length <= 1, 'Select one scope or omit all switches');
const direct = values.direct && await import('./qa-local/engine-direct.mjs');
const online = !values['training-only'], training = !values['online-only'] && !direct;
const base = 'http://127.0.0.1:18095', url = base + '/?runtime=engine', socketURL = 'ws://127.0.0.1:18095/api/socket';
const out = '.local/p6/qa-match/' + Date.now();
const report = { url, online, training, direct: !!direct, started: new Date(), steps: [], traces: {}, blocked: [], errors: [], warnings: [] };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
const clients = [];
const both = fn => Promise.all(clients.map(fn));
const click = (p, selector) => p.locator(selector).first().click({ timeout: 16000 });
const wait = (p, fn, arg, timeout = 18000) => p.waitForFunction(fn, arg, { timeout, polling: 60 }).then(h => h.dispose());
const soloWorkers = p => p.workers().filter(w => new URL(w.url()).pathname.endsWith('/solo-worker.js'));
const stage = name => { report.step = name; console.log(name); };
function clean() {
  assert.deepEqual(report.blocked, []);
  assert.deepEqual(report.errors, []);
}
async function until(fn, message) {
  for (let i = 0; i < 180; i++) {
    clean();
    if (fn()) return;
    await delay(50);
  }
  throw Error(message);
}
async function control(fields) {
  const response = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ ...report.seats, ...fields }),
  });
  assert.equal(response.status, 200, await response.text());
}

function fixture({ label, direct }) {
  if (location.origin !== 'http://127.0.0.1:18095') return;
  const cloud = {};
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibilitoy.com/offline-qa' });
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: 'QA-' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async fields => { Object.assign(cloud, fields); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [], submitScore: async () => {},
    getAuthorRelation: async () => ({ status: 'ok', data: { isFollowing: true, isAuthor: false } }),
    getVideoUserActions: async () => ({ status: 'ok', items: [] }), navigate: async () => {},
  };
  if (!direct) window.WebTransport = window.RTCPeerConnection = undefined;
  const query = selector => document.querySelector(selector);
  const visible = node => !!node?.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  window.qa = {
    visible: selector => visible(query(selector)),
    stats: () => query('#training-layer')?.stats?.() ?? query('#online-room')?.matchStats?.(),
    hud: selector => query('#training-layer .training-overlay')?.shadowRoot?.querySelector(selector),
    view() {
      const s = qa.stats(), me = s?.me;
      return {
        runtime: document.documentElement.dataset.runtime, legacy: typeof window.GH !== 'undefined',
        firstMenuReady: window.firstMenuReady,
        pages: [...document.querySelectorAll('[id^="pg-"]')].filter(visible).map(e => e.id),
        loading: qa.visible('#match-loading'), lock: !!document.pointerLockElement,
        layers: document.querySelectorAll('#training-layer').length,
        stage: s?.stage, phase: s?.phase, round: s?.round, map: s?.map, mode: s?.mode,
        frames: s?.frames, tick: s?.tick, remaining: s?.remaining, yaw: me?.yaw, pitch: me?.pitch,
        triangles: s?.triangles, actors: s?.actors?.length ?? s?.actors,
        model: s?.weaponModel, id: me?.id, weapon: me?.weapon, ammo: me?.ammo, hp: me?.hp, ack: me?.shotAck,
        hudAmmo: qa.hud('#ammo')?.textContent, hudHP: qa.hud('#health')?.textContent,
        reserve: me?.reserve, hudReserve: qa.hud('#reserve')?.textContent, transport: qa.net?.metrics.transport,
        error: query('#online-error:not([hidden])')?.textContent, status: query('#online-status')?.textContent,
        trainingStatus: query('#training-status')?.textContent,
      };
    },
  };
}

// Read actual WebSocket traffic separately from the predicted view. Never log
// full messages, which can contain identity and reconnect information.
function observe(socket, trace) {
  const wire = { starts: [], ends: [], ready: [], commands: [], shots: [], hits: [], phases: [], welcomes: 0, left: 0 };
  trace.push(wire);
  socket.on('close', () => { wire.closed = true; });
  socket.on('framesent', ({ payload }) => {
    if (typeof payload !== 'string') return;
    const { type, round, shotSeq } = JSON.parse(payload);
    if (type === 'scene-ready') wire.ready.push(round);
    if (type === 'shot') wire.shots.push(shotSeq);
    if (['hello', 'start', 'leave'].includes(type)) wire.commands.push(type);
  });
  socket.on('framereceived', ({ payload }) => {
    if (typeof payload !== 'string') {
      const frame = decodeSnapshot(payload);
      if (frame) {
        wire.tick = frame.tick;
        wire.remaining = frame.remaining;
        wire.humans = frame.players.filter(p => !p.bot && p.connected).map(({ id, hp, ammo, shotAck, x, y, z, yaw, pitch }) =>
          ({ id, hp, ammo, shotAck, x, y, z, yaw, pitch }));
      }
      return;
    }
    for (const line of payload.trim().split('\n')) {
      const e = JSON.parse(line);
      if (e.type === 'welcome') { wire.welcomes++; wire.id = e.id; wire.room = e.room; }
      if (e.type === 'room') {
        if (wire.phases.at(-1) !== e.phase) wire.phases.push(e.phase);
        wire.host = e.host;
        wire.seats = e.players.filter(p => !p.bot && p.connected).map(p => p.id);
        wire.bots = e.players.filter(p => p.bot).length;
      }
      if (e.type === 'round-start') wire.starts.push(e.round);
      if (e.type === 'round-end') wire.ends.push({ round: e.round, stats: e.shotStats });
      if (e.type === 'damage' && wire.seats?.includes(e.attacker) && wire.seats.includes(e.id))
        wire.hits.push({ shooter: e.attacker, target: e.id, hp: Math.ceil(e.hp), amount: e.amount });
      if (e.type === 'left') wire.left++;
      if (e.type === 'error') report.errors.push([report.step, e.message]);
    }
  });
}
async function open(browser, label) {
  const p = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1120, height: 630 } });
  const trace = report.traces[label] = [];
  const client = { p, label, trace, get wire() { return trace.at(-1); } };
  clients.push(client);
  await p.context().route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin === base && !/\/dist\/game\.js$/i.test(decodeURIComponent(pathname))) return route.continue();
    report.blocked.push([label, origin, pathname]);
    return route.abort();
  });
  await p.context().routeWebSocket(direct ? '**/*' : new RegExp('^(?!' + RegExp.escape(socketURL) + '$)'), socket => {
    report.blocked.push([label, new URL(socket.url()).origin]);
    return socket.close();
  });
  p.on('websocket', socket => observe(socket, trace));
  p.on('pageerror', e => report.errors.push([label, report.step, e.stack ?? String(e)]));
  p.on('console', msg => {
    const text = msg.text().slice(0, 500);
    if (msg.type() === 'error' || /WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(text))
      report.errors.push([label, report.step, text]);
    else if (msg.type() === 'warning' && report.warnings.length < 16) report.warnings.push([label, report.step, text]);
  });
  await p.addInitScript(configureGraphics);
  await p.addInitScript(fixture, { label, direct: !!direct });
  if (direct) await p.addInitScript(direct.localProtocols);
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await wait(p, () => {
    if (qa.visible('#startup-error')) throw Error(document.querySelector('#startup-error').innerText);
    if (window.firstMenuReady === false) throw Error('An unfinished lobby was exposed');
    return window.firstMenuReady && qa.visible('#pg-main [data-act=training]');
  }, null, 60000);
  assert.equal(await p.evaluate(() => typeof window.GH), 'undefined');
  assert.equal(trace.length, 0);
  if (direct) await p.evaluate(direct.observeConnection);
  return client;
}
async function checkpoint(...list) {
  const views = await Promise.all(list.map(({ p }) => p.evaluate(() => qa.view())));
  report.steps.push({ step: report.step, views });
  await save();
  clean();
  for (const [i, view] of views.entries()) {
    assert.equal(list[i].p.url(), url);
    assert.equal(view.runtime, 'engine');
    assert.equal(view.legacy, false);
    assert.equal(view.loading, false);
    assert.ok(!view.error, view.error);
  }
  return views;
}
async function hall({ p, label }) {
  await click(p, '#pg-main [data-act=online]');
  await wait(p, label => qa.visible('#online-create:enabled') &&
    document.querySelector('#online-name').textContent === 'QA-' + label, label);
}
async function create(host) {
  const { p } = host;
  await click(p, '#online-map [data-map=killhouse]');
  await click(p, '#online-create');
  await wait(p, () => {
    if (qa.visible('#online-error')) throw Error(qa.view().error);
    return qa.visible('#online-next:enabled') && !qa.visible('#match-loading') && qa.stats()?.stage === 'lobby';
  }, null, 90000);
  const wire = direct ? await p.evaluate(() => qa.link) : host.wire;
  assert.ok(wire?.room && wire.host === wire.id);
  assert.deepEqual(wire.phases, ['lobby']);
  return wire.room;
}
async function play({ p }, round) {
  await wait(p, round => {
    if (qa.visible('#online-error')) throw Error(qa.view().error);
    const s = qa.stats();
    return s?.stage === 'playing' && s.phase === 'live' && (!round || s.round === round) &&
      s.frames > 2 && s.me?.alive && s.me.ammo > 0 && s.me.ammo === Number(qa.hud('#ammo')?.textContent) &&
      qa.visible('#training-layer') && qa.hud('#hud')?.checkVisibility() && !qa.visible('#match-loading');
  }, round, 90000);
  const s = await p.evaluate(() => qa.view());
  assert.deepEqual([s.map, s.mode, s.actors, s.layers, s.model], ['killhouse', 'tdm', 9, 1, s.weapon]);
  assert.ok(s.triangles > 100 && s.weapon);
  assert.equal(soloWorkers(p).length, round ? 0 : 1);
}
async function start(host, round) {
  await startRoom(host.p);
  await both(c => play(c, round));
  const views = await checkpoint(...clients);
  for (const [i, c] of clients.entries()) {
    assert.equal(views[i].id, c.wire.id);
    assert.equal(c.trace.length, 1);
    assert.deepEqual(c.wire.starts, round === 1 ? [1] : [1, 2]);
    assert.deepEqual(c.wire.ready, c.wire.starts);
    assert.equal(c.wire.welcomes, 1);
  }
}

async function aimAndTap(p, target) {
  await p.evaluate(() => {
    const hit = qa.hud('#hit');
    qa.markers = [];
    qa.markerObserver?.disconnect();
    qa.markerObserver = new MutationObserver(() => {
      if (!hit.hidden && hit.checkVisibility()) qa.markers.push(hit.dataset.marker);
    });
    qa.markerObserver.observe(hit, { attributes: true, attributeFilter: ['hidden'] });
  });
  await p.mouse.move(560, 315);
  await p.mouse.down({ button: 'right' });
  try {
    await wait(p, () => qa.stats().ads);
    for (let i = 0; i < 6; i++) {
      const frame = await p.evaluate(target => {
        const { me, frames } = qa.stats();
        const dx = target.x - me.x, dz = target.z - me.z;
        const raw = Math.atan2(-dx, -dz) - me.yaw;
        const yaw = Math.atan2(Math.sin(raw), Math.cos(raw));
        const pitch = Math.atan2(target.y + 1.1 - me.eyeY, Math.hypot(dx, dz)) - me.pitch;
        if (Math.hypot(yaw, pitch) < .012) return null;
        document.querySelector('#training-input').dispatchEvent(new MouseEvent('mousemove', {
          bubbles: true, buttons: 2, movementX: Math.round(-yaw / .00145), movementY: Math.round(-pitch / .00145),
        }));
        return frames;
      }, target);
      if (frame == null) break;
      assert.ok(i < 5, 'ADS did not converge');
      await wait(p, frame => qa.stats().frames > frame, frame);
    }
    await Promise.all([p.mouse.down(), p.mouse.up()]);
  } finally { await p.mouse.up({ button: 'right' }); }
}

// Stabilize the lane using the local QA controller. Keep the natural weapon
// and magazine. Aim via mouse motion and check both clients against the wire.
async function shoot(shooter, victim, expected) {
  const { p } = shooter, before = await p.evaluate(() => qa.view());
  assert.deepEqual([before.ammo, before.ack, before.hudAmmo], [30, expected - 1, '30']);
  const previousHits = shooter.wire.hits.length;
  await control({ Weapon: WEAPON_BY_ID[before.weapon].wireId, Ammo: before.ammo });
  await both(c => wait(c.p, () => {
    const me = qa.stats().me;
    return me.hp === 5000 && me.ground;
  }));
  await until(() => shooter.wire.humans?.length === 2 && shooter.wire.humans.every(row => row.hp === 5000), 'No shooting lane');
  const target = shooter.wire.humans.find(row => row.id === victim.wire.id);
  await aimAndTap(p, target);
  await until(() => clients.every(({ wire }) => wire.hits.length > previousHits &&
    wire.humans?.some(row => row.id === shooter.wire.id && row.shotAck === expected && row.ammo === before.ammo - 1) &&
    wire.humans.some(row => row.id === target.id && row.hp === wire.hits.at(-1).hp)), 'Shot not confirmed on both sockets');
  assert.deepEqual(shooter.wire.shots, Array.from({ length: expected }, (_, i) => i + 1));
  assert.deepEqual(shooter.wire.hits, victim.wire.hits);
  const hit = shooter.wire.hits.at(-1);
  assert.equal(shooter.wire.hits.length, previousHits + 1);
  assert.ok(hit.amount > 0 && hit.shooter === shooter.wire.id && hit.target === target.id);
  await wait(p, ([n, ack]) => {
    const me = qa.stats().me;
    return qa.markers.length && me.shotAck === ack && me.ammo === n && Number(qa.hud('#ammo').textContent) === n;
  }, [before.ammo - 1, expected]);
  await wait(victim.p, n => qa.stats().me.hp === n && Number(qa.hud('#health').textContent) === n, hit.hp);
  const markers = await p.evaluate(() => qa.markers);
  (report.shots ??= []).push({ room: shooter.wire.room, round: before.round, seq: expected, hit, markers });
  assert.deepEqual(markers, ['hit']);
  await checkpoint(...clients);
}

async function pause({ p }) {
  await p.keyboard.press('p');
  await wait(p, () => qa.visible('#pg-pause [data-act=resume]') && qa.stats().stage === 'paused' && !document.pointerLockElement);
}
async function home(c) {
  await wait(c.p, () => qa.visible('#pg-main [data-act=training]') && !document.pointerLockElement &&
    !qa.visible('#match-loading') && !document.querySelector('#training-layer,#training-input,.training-overlay') &&
    !document.body.classList.contains('online-session') && !qa.stats()?.active);
  await until(() => !soloWorkers(c.p).length && c.trace.every(w => w.closed && w.left === 1), 'A session did not close cleanly');
  await checkpoint(c);
}
async function quit(c) {
  await pause(c);
  await click(c.p, '#pg-pause [data-act=quit]');
  await click(c.p, '#pg-pause [data-act=quit][data-armed]');
  await home(c);
}
async function multiplayer(host, guest) {
  stage('Create and join from the public directory');
  await both(hall);
  await create(host);
  const Room = host.wire.room;
  await guest.p.locator('#online-list [data-act="online-room:' + Room + '"][data-joinable=true]').click({ timeout: 40000 });
  await wait(guest.p, () => qa.visible('#online-roster') && !qa.visible('#match-loading') && qa.stats()?.stage === 'lobby', null, 90000);
  await until(() => clients.every(c => c.wire?.seats?.length === 2), 'Missing player in the room');
  const Host = host.wire.id, Guest = guest.wire.id;
  report.seats = { Room, Host, Guest };
  assert.ok(Host && Guest && Host !== Guest);
  for (const { wire } of clients) {
    assert.deepEqual([wire.room, wire.host, wire.bots, wire.phases], [Room, Host, 8, ['lobby']]);
    assert.deepEqual(new Set(wire.seats), new Set([Host, Guest]));
  }
  assert.equal(await guest.p.locator('#online-next').isVisible(), false);
  await checkpoint(host, guest);
  stage('Start by host, both players live');
  await start(host, 1);
  stage('Confirm a real mouse tap against snapshots, damage and HUD');
  await shoot(host, guest, 1);
  stage('Pause, inspect the active room and resume');
  await pause(host);
  await click(host.p, '#pg-pause [data-act=online]');
  await click(host.p, '#online-resume:enabled');
  await wait(host.p, frames => qa.stats().stage === 'playing' && qa.stats().frames > frames &&
    qa.visible('#training-layer'), report.steps.at(-1).views[0].frames);
  await checkpoint(host, guest);
  stage('End by local QA timer, compare reports and return to same room');
  await control({ Action: 'timeout' });
  await both(async ({ p, wire }, i) => {
    await wait(p, () => qa.stats()?.stage === 'over' && qa.visible('#pg-end[aria-busy=false] .e-btns'), null, 45000);
    const shots = i ? 0 : 1;
    assert.deepEqual(wire.ends, [{ round: 1, stats: { shots, hits: shots, head: 0 } }]);
    const read = n => p.locator('#pg-end .e-stats > div:nth-child(' + n + ') b').innerText();
    assert.deepEqual([await read(8), await read(5)], [String(shots), i ? '0%' : '100%']);
    // Looking only at the final room misses a transient visit to the lobby.
    // Record old values as well, including changes in a single JS turn.
    await p.evaluate(() => {
      const main = document.querySelector('#pg-main');
      let activated = main.classList.contains('on');
      const watch = new MutationObserver(changes => {
        activated ||= main.classList.contains('on') ||
          changes.some(change => change.oldValue?.split(/\s+/).includes('on'));
      });
      watch.observe(main, { attributeFilter: ['class'], attributeOldValue: true });
      qa.mainActivated = () => { watch.disconnect(); return activated; };
    });
    await click(p, '#pg-end [data-act=again]');
    await wait(p, () => qa.visible('#online-result') && !qa.visible('#pg-main') && !qa.visible('#pg-end'));
    assert.equal(await p.evaluate(() => qa.mainActivated()), false, 'Lobby activated behind the report or room');
  });
  await checkpoint(host, guest);
  stage('Rematch without reconnecting');
  await start(host, 2);
  stage('First shot of the rematch continues the sequence');
  await shoot(host, guest, 2);
  stage('Guest leaves via room, host quits from pause');
  await pause(guest);
  await click(guest.p, '#pg-pause [data-act=online]');
  await click(guest.p, '#online-leave');
  await home(guest);
  await until(() => host.wire.seats.length === 1 && host.wire.bots === 9, 'Guest seat not replaced by a bot');
  await quit(host);
  assert.deepEqual(host.wire.commands, ['hello', 'start', 'start', 'leave']);
  assert.deepEqual(guest.wire.commands, ['hello', 'leave']);
  for (const c of clients) assert.equal(c.wire.ends.length, 1);
}
async function solo(host) {
  stage('Enter single-player training, pause and quit');
  const { p, trace } = host, before = trace.length;
  await click(p, '#pg-main [data-act=training]');
  await click(p, '#training-map [data-map=killhouse]');
  await click(p, '#training-mode-tabs [role=radio]:has-text("团队死斗")');
  await click(p, '#training-start');
  await play(host, 0);
  await checkpoint(host);
  await quit(host);
  assert.equal(trace.length, before);
}

async function lateJoin(host, guest) {
  stage('Open a fresh room and start with one human');
  await both(hall);
  await create(host);
  assert.notEqual(host.wire.room, report.seats.Room);
  await startRoom(host.p);
  await play(host, 1);
  assert.deepEqual([host.wire.seats, host.wire.bots], [[host.wire.id], 9]);
  const Room = host.wire.room, started = host.wire.tick;
  stage('Late arrival in an already live match');
  await guest.p.locator('#online-list [data-act="online-room:' + Room + '"][data-phase=live][data-joinable=true]')
    .click({ timeout: 40000 });
  await play(guest, 1);
  await until(() => clients.every(c => c.wire?.seats?.length === 2), 'Late join did not replace a bot');
  const Host = host.wire.id, Guest = guest.wire.id;
  report.seats = { Room, Host, Guest };
  assert.deepEqual(guest.wire.phases, ['live']);
  assert.deepEqual(guest.wire.starts, []);
  assert.deepEqual(guest.wire.ready, []);
  assert.deepEqual(host.wire.starts, [1]);
  const samples = await checkpoint(host, guest);
  for (const [i, { wire, trace }] of clients.entries()) {
    const s = samples[i], row = wire.humans.find(row => row.id === s.id);
    assert.deepEqual([trace.length, wire.welcomes, wire.room, wire.host, wire.bots], [2, 1, Room, Host, 8]);
    assert.ok(s.tick >= started && s.remaining > 0 && row);
    assert.deepEqual([s.id, s.ammo, s.ack, s.hudAmmo], [wire.id, row.ammo, row.shotAck, String(row.ammo)]);
  }
  stage('Late join clock and mouse rotation reach both clients');
  const { p } = guest;
  await p.mouse.move(560, 315);
  await p.mouse.down({ button: 'right' });
  try {
    await wait(p, () => qa.stats().ads);
    const before = await p.evaluate(() => qa.view());
    await p.mouse.move(700, 365, { steps: 2 });
    await wait(p, prev => {
      const s = qa.stats();
      return s.tick > prev.tick + 20 && s.remaining < prev.remaining &&
        Math.abs(s.me.yaw - prev.yaw) > .1 && Math.abs(s.me.pitch - prev.pitch) > .04;
    }, before);
    const after = await p.evaluate(() => qa.view());
    await until(() => clients.every(({ wire }) => wire.tick >= after.tick && wire.humans.some(row =>
      row.id === Guest && Math.abs(row.yaw - after.yaw) < .001 && Math.abs(row.pitch - after.pitch) < .001)),
    'Late arrival view not replicated');
    report.rotation = { before, after };
  } finally { await p.mouse.up({ button: 'right' }); }
  await wait(p, () => !qa.stats().ads);
  stage('Late arrival fires and leaves through the pause menu');
  await shoot(guest, host, 1);
  await quit(guest);
  await until(() => host.wire.seats.length === 1 && host.wire.bots === 9, 'Late arrival seat was not released');
  await quit(host);
  assert.deepEqual(host.wire.commands, ['hello', 'start', 'leave']);
  assert.deepEqual(guest.wire.commands, ['hello', 'leave']);
}

async function cleanup({ p, wire }) {
  if (!direct && (!wire || wire.closed)) return;
  const tryClick = async selector => {
    const button = p.locator(selector).first();
    if (await button.isVisible()) await button.click({ timeout: 2500 });
  };
  if (await p.evaluate(() => qa.stats()?.stage === 'playing')) await p.keyboard.press('p');
  await tryClick('#pg-end [data-act=tomenu]');
  await tryClick('#pg-pause [data-act=online]');
  await tryClick('#online-leave');
}

await mkdir(out, { recursive: true });
console.log(out);
let browser;
try {
  stage('Boot independent home');
  const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
  browser = await chromium.launch({ headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const host = await open(browser, 'H');
  const guest = online && await open(browser, 'G');
  await checkpoint(...clients);
  if (direct) {
    await direct.matches({ host, guest, both, report, click, wait, hall, create, play, quit,
      stage, checkpoint, control, aimAndTap });
  } else {
    if (online) await multiplayer(host, guest);
    if (training) await solo(host);
    if (online) await lateJoin(host, guest);
  }
  clean();
  report.ok = true;
  console.log('PASS', out + '/report.json');
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async ({ p, label }) => {
    const view = await p.evaluate(() => window.qa?.view()).catch(String);
    await p.screenshot({ path: out + '/' + label + '.jpg', quality: 75, timeout: 5000 }).catch(() => {});
    const connection = direct && await p.evaluate(() => window.qa?.link).catch(String);
    return { label, view, connection };
  });
  await both(c => cleanup(c).catch(() => {}));
  throw error;
} finally {
  report.finished = new Date();
  try { await save(); } finally { await browser?.close(); }
}
