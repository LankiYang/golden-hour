// Local QA only. Start tools/qa-local, then run node tools/qa-local/online-recovery.mjs
// for a delayed WebSocket pair, or append --webrtc / --webtransport for a direct pair.
// Add --swap to lose one sidearm equip and reconnect during a substitute's rifle reload.
// The existing shots.mjs exercises the default renderer independently.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { WEAPON_BY_ID } from '../../client/weapon-catalog.js';
import { configureGraphics, waitForMenu, startRoom, readRoomDiagnostics } from './browser.mjs';

const args = process.argv.slice(2), swap = args.includes('--swap');
const links = args.filter(flag => flag !== '--swap');
assert.ok(links.length <= 1);
const transport = links[0]?.slice(2) || 'websocket';
assert.ok(['websocket', 'webrtc', 'webtransport'].includes(transport));
const base = 'http://127.0.0.1:18095';
const url = base + '/?online=standalone' + (transport === 'webrtc' ? '&transport=webrtc' : '');
const out = '.local/p5-recovery/' + transport + (swap ? '-swap-' : '-') + Date.now();
const report = { url, transport, swap, started: new Date(), checks: [], errors: [], blocked: [] };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2));
const pages = [];
const both = fn => Promise.all(pages.map(fn));
const wait = (page, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { polling: 35, timeout });
const snap = (page, name) => page.screenshot({ path: out + '/' + name + '.jpg', quality: 88, timeout: 10000 });
const step = async (name, data) => { report.checks.push({ name, ...data }); console.log(name); await save(); };

await mkdir(out, { recursive: true });
console.log(out);
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});

function setup({ label, transport }) {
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
  const room = () => document.querySelector('#online-room');
  const qa = window.qa = {
    events: [], sent: [], timeline: [], welcomes: [], rtt: [], dropped: 0, frames: 0, withheld: 0,
    weapon: () => room()?.weaponStats?.(), actors: () => room()?.actorStats?.(),
    remote: () => qa.actors()?.actors.find(a => a.id === qa.other),
    pose() {
      const { player } = GH.debug;
      const point = p => p && [p.x, p.y, p.z];
      return {
        at: Math.round(performance.now()), eye: point(player.eye), yaw: player.yaw, pitch: player.pitch,
        server: point(qa.me), serverYaw: qa.me?.yaw, serverPitch: qa.me?.pitch, target: point(qa.peer),
      };
    },
    sample() {
      const { ctx, gfx } = GH.debug;
      const { slot, state } = ctx.arsenal;
      const { weapon, ammo, reserve, hp, shotAck, reload, team } = qa.me ?? {};
      return {
        id: qa.net?.id, generation: qa.net?.generation, room: qa.room?.room, round: qa.room?.round,
        transport: GH.debug.network?.transport, state: GH.G.state, enabled: GH.debug.input.enabled, pose: qa.pose(),
        server: { weapon, ammo, reserve, hp, shotAck, reload, team },
        local: { state, weapon: slot?.def.id, ammo: slot?.ammo, reserve: slot?.reserve },
        hud: { ammo: +document.querySelector('#mag').textContent, reserve: +document.querySelector('#res').textContent.replace(/\D/g, '') },
        view: qa.weapon(), borrowed: gfx.vmPass.scene !== gfx.vmScene && gfx.vmPass.camera !== gfx.vmCamera,
        remote: qa.remote(), actors: qa.actors()?.actors.length, failed: qa.actors()?.failed,
        visible: qa.actors()?.actors.filter(a => a.alive || a.visible).map(a => a.id),
        roster: GH.debug.match.actors.length,
        groups: gfx.scene.children.filter(c => c.name === 'online-actors').length,
      };
    },
  };

  if (transport !== 'webtransport') window.WebTransport = undefined;
  else window.WebTransport = class extends WebTransport {
    constructor(url, config) {
      if (String(url) !== 'https://127.0.0.1:18468/connect') throw Error('Expected local WebTransport');
      super(url, config);
    }
  };
  if (transport !== 'webrtc') window.RTCPeerConnection = undefined;
  else window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(config) {
      if (config?.iceServers?.length) throw Error('External ICE is disabled');
      super(config);
    }
    setRemoteDescription(answer) {
      const candidates = answer.sdp.split(/\r?\n/).filter(line => line.startsWith('a=candidate:'));
      if (!candidates.length || candidates.some(line => !line.includes(' 127.0.0.1 18469 ')))
        throw Error('Expected local WebRTC candidates');
      return super.setRemoteDescription(answer);
    }
  };
  if (transport !== 'websocket') window.WebSocket = undefined;
  else window.WebSocket = class extends WebSocket {
    constructor(url, protocols) {
      if (String(url) !== 'ws://127.0.0.1:18095/api/socket') throw Error('Expected local socket');
      super(url, protocols);
    }
    // Add 40 ± 8 ms per direction before the game reads a frame. Keep each
    // lane ordered. Copy input bytes because the native sender reuses its buffer.
    delay(side, callback) {
      const now = performance.now();
      const jitter = [-8, 4, 8, -4, 0][this[side + 'Index'] ?? 0];
      this[side + 'Index'] = ((this[side + 'Index'] ?? 0) + 1) % 5;
      this[side] = Math.max(now + 40 + jitter, this[side] ?? 0);
      setTimeout(() => { if (this.readyState === WebSocket.OPEN) callback(); }, Math.ceil(this[side] - now));
    }
    send(data) {
      const frame = typeof data === 'string' ? data : data.slice();
      this.delay('outgoing', () => super.send(frame));
    }
    addEventListener(type, listener, options) {
      if (type !== 'message') return super.addEventListener(type, listener, options);
      super.addEventListener(type, e => {
        // Drop one in twenty state snapshots, never a shot effect or reliable event.
        if (e.data instanceof ArrayBuffer && [2, 4, 5].includes(new Uint8Array(e.data)[3]) && ++qa.frames % 20 === 0) {
          qa.dropped++;
          return;
        }
        this.delay('incoming', () => listener.call(this, e));
      }, options);
    }
  };

  function tryEarlyResume() {
    // Buttons, keyboard, controller and touch can all resume a seat.
    const menus = GH.debug.ctx.hud.menus;
    const disabled = ['resume', 'fullscreen-resume', 'online-drag', 'online-resume'].map(act =>
      document.querySelector('[data-act="' + act + '"]')?.disabled);
    menus._act('online-drag');
    menus._act('online-resume');
    menus.cb.onResume();
    return { disabled, state: GH.G.state, enabled: GH.debug.input.enabled };
  }
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    const e = event.detail;
    if (event.type === 'event' && e?.type === 'welcome') {
      qa.net = this;
      qa.me = qa.room = null;
      qa.welcomes.push({ id: e.id, room: e.room, generation: this.generation, inputSeq: e.inputSeq });
      if (qa.swapLog && qa.welcomes.length === 2) {
        // This is the vulnerable interval: a new writer can send commands
        // but its authoritative room and weapon state have not arrived.
        const result = dispatch.call(this, event);
        qa.earlyWriter = { writer: !!this.writer, ...tryEarlyResume() };
        return result;
      }
    }
    if (this === qa.net) {
      if (event.type === 'event') {
        if (e.type === 'room') {
          qa.room = e;
          if (e.players.some(p => p.id === qa.other && !p.connected)) qa.sawDisconnect = true;
        }
        if (e.type === 'pong') qa.rtt.push(this.metrics.rttMs);
        if (['shot', 'damage', 'reload', 'reload-rejected', 'error'].includes(e.type)) qa.events.push(e);
      } else if (event.type === 'snapshot') {
        const me = e.players.find(p => p.id === this.id);
        if (qa.sampling) {
          for (const shot of qa.sent) {
            if (shot.seq <= me.shotAck) shot.ackMs ??= Math.round(performance.now()) - shot.at;
          }
        }
        // A final shot can land just before the connection dies. Withhold
        // only this generation's state while leaving reliable damage intact.
        if (qa.hold === this.generation) { qa.withheld++; qa.hidden = me; return true; }
        qa.me = me;
        qa.peer = e.players.find(p => p.id === qa.other);
        if (qa.welcomes.length === 2 && !qa.baseline) {
          qa.baseline = { tick: e.tick, ack: me.ack, shotAck: me.shotAck, pose: qa.pose(),
            weapon: me.weapon, ammo: me.ammo, reserve: me.reserve, reload: me.reload };
          if (qa.swapLog) {
            // Inspect the very first reconciliation before a later packet
            // or the resumed renderer could correct a stale weapon.
            const result = dispatch.call(this, event);
            qa.baseline.local = qa.sample().local;
            return result;
          }
        }
        if (qa.sampling) {
          const result = dispatch.call(this, event);
          const local = GH.debug.ctx.arsenal.slot.ammo;
          const pending = qa.sent.filter(s => s.seq > me.shotAck).length;
          if (pending) qa.pendingFrames++;
          if (local !== Math.max(0, me.ammo - pending))
            qa.mismatches.push({ local, server: me.ammo, pending, ack: me.shotAck });
          return result;
        }
      } else if (['interrupted', 'recovered', 'disconnected'].includes(event.type)) {
        const result = dispatch.call(this, event);
        if (qa.swapLog && event.type === 'interrupted') qa.earlyResume = tryEarlyResume();
        qa.timeline.push({ type: event.type, state: GH.G.state, enabled: GH.debug.input.enabled,
          generation: this.generation, at: Math.round(performance.now()) });
        return result;
      }
    }
    return dispatch.call(this, event);
  };
}

async function open(label) {
  const context = await browser.newContext({ viewport: { width: 1120, height: 630 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    if (target.origin === base) return route.continue();
    report.blocked.push(target.origin);
    return route.abort();
  });
  const p = await context.newPage();
  pages.push(p);
  p.on('pageerror', e => report.errors.push(String(e)));
  p.on('console', msg => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text())) report.errors.push(msg.text().slice(0, 400));
  });
  await p.addInitScript(configureGraphics);
  await p.addInitScript(setup, { label, transport });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(p);
  assert.equal(p.url(), url);
  await p.evaluate(() => GH.debug.ctx.hud.menus._act('online'));
  await wait(p, () => GH.debug.ctx.hud.menus.page === 'online');
  return p;
}

async function enter(host, guest) {
  await host.locator('#online-map [data-map="killhouse"]').click();
  await host.locator('#online-create').click();
  await wait(host, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
    document.querySelector('#match-loading').hidden, null, 90000);
  const { room: Room, mapId, modeId, clientScene } = await host.evaluate(() => qa.room);
  assert.deepEqual([mapId, modeId, clientScene], ['killhouse', 'tdm', 'gltf']);
  await guest.locator('#online-list button[data-act="online-room:' + Room + '"][data-joinable=true]').click();
  await wait(guest, id => qa.room?.room === id && document.querySelector('#match-loading').hidden, Room, 90000);
  await startRoom(host);
  await both(p => wait(p, () => GH.G.state === 'playing' && GH.debug.match.state === 'live' &&
    qa.me?.alive && document.querySelector('#match-loading').hidden, null, 90000));
  const [Host, Guest] = await both(p => p.evaluate(() => qa.net.id));
  assert.notEqual(Host, Guest);
  await both((p, i) => p.evaluate(other => {
    qa.other = other;
    GH.debug.ctx.hud.menus._act('online-drag');
    const { fx, hud } = GH.debug.ctx;
    const send = qa.net.send;
    qa.net.send = function(command) {
      if (qa.swapLog && (command.type === 'equip' || command.type === 'reload')) {
        qa.swapLog.push([command.type, command.weapon]);
        if (qa.dropSidearm && command.type === 'equip' && command.weapon === 'pistol') {
          // The client completed a write just before losing its connection.
          // Leave both native weapon animations and the server untouched.
          qa.dropSidearm = false;
          return Promise.resolve();
        }
      }
      if (command.type === 'shot') {
        qa.sent.push({ weapon: command.weapon, seq: command.shotSeq, at: Math.round(performance.now()),
          yaw: command.yaw, pitch: command.pitch, tick: command.tick, pose: qa.pose() });
        if (qa.sent.length === qa.stop) GH.debug.input.handleMouse({ button: 0 }, false);
      }
      return send.call(this, command);
    };
    for (const name of ['hmBody', 'hmHead', 'hmKill']) {
      const anim = hud.a[name], play = anim.play;
      anim.play = function(...args) {
        if (this.effect.target.checkVisibility()) qa.markers++;
        return play.apply(this, args);
      };
    }
    for (const name of ['tracer', 'bodyHit']) {
      const original = fx[name];
      fx[name] = function(...args) { qa[name]++; return original.apply(this, args); };
    }
    qa.reset = () => {
      qa.sent = []; qa.events = [];
      qa.pendingFrames = 0; qa.mismatches = [];
      qa.markers = qa.tracer = qa.bodyHit = 0;
      qa.localShots = qa.weapon().shots;
      qa.remoteShots = qa.actors().shots;
    };
    qa.aim = () => {
      const { x, y, z } = qa.peer;
      const { player } = GH.debug;
      const dir = new GH.three.Vector3(x, y + 1.1, z).sub(player.eye).normalize();
      player.yaw = Math.atan2(-dir.x, -dir.z);
      player.pitch = Math.asin(dir.y);
    };
  }, i ? Host : Guest));
  return { Room, Host, Guest };
}

async function ready(p, weapon) {
  await wait(p, weapon => {
    const { slot, state } = GH.debug.ctx.arsenal, view = qa.weapon();
    return GH.debug.input.enabled && state === 'ready' && slot.def.id === weapon &&
      qa.me?.weapon === weapon && !qa.me.reload && slot.ammo === qa.me.ammo && slot.reserve === qa.me.reserve &&
      +document.querySelector('#mag').textContent === qa.me.ammo && view?.active && view.id === weapon &&
      qa.remote()?.weapon === weapon && !qa.remote().reloading && qa.remote().visible && qa.peer?.connected;
  }, weapon);
}

async function lane(peers, weapon, ammo) {
  const res = await fetch('http://127.0.0.1:18096/control', { method: 'POST', redirect: 'error',
    body: JSON.stringify({ ...peers, Weapon: WEAPON_BY_ID[weapon].wireId, Ammo: ammo }) });
  assert.equal(res.status, 200, await res.clone().text());
  const spots = await res.json();
  // The replacement AI moves the seat during an interruption. After a
  // fixture teleport, let the eye absorb the position correction before
  // aiming, or a shot from the new server origin can miss the old sight line.
  await both((p, i) => wait(p, ({ spot, ammo }) => {
    const { eye } = GH.debug.player;
    const paired = qa.me.hp === 5000 && qa.me.ammo === ammo &&
      qa.actors()?.actors.filter(a => a.alive || a.visible).length === 1 &&
      Math.abs(Math.hypot(qa.peer.x - qa.me.x, qa.peer.z - qa.me.z) - 4) < .1;
    if (paired && qa.timeline.length) (qa.correction ??= []).push(qa.pose());
    return paired && Math.hypot(qa.me.x - spot.X, qa.me.z - spot.Z) < .01 &&
      Math.hypot(eye.x - spot.X, eye.z - spot.Z) < .035;
  }, { spot: i ? spots.guest : spots.host, ammo }));
  await both(p => ready(p, weapon));
  await both(p => p.evaluate(() => qa.aim()));
}

async function views(weapon) {
  const pairs = await both(p => p.evaluate(() => qa.sample()));
  for (const s of pairs) {
    assert.equal(s.transport, transport);
    // The fixture retires eight bots. Fresh rigs are allocated only for live
    // players after welcome, but the match roster still includes every seat.
    assert.deepEqual([s.roster, s.groups, s.failed], [10, 1, []]);
    assert.deepEqual(s.visible, [s.remote.id]);
    assert.ok(s.borrowed && s.view.active && !s.view.failed && !s.view.pending && s.view.frames > 1);
    assert.ok(s.remote.alive && s.remote.visible && s.remote.id !== s.id);
    assert.deepEqual([s.server.weapon, s.local.weapon, s.view.id, s.remote.weapon, s.remote.requestedWeapon],
      Array(5).fill(weapon));
    assert.deepEqual([s.local.ammo, s.hud.ammo, s.local.reserve, s.hud.reserve],
      [s.server.ammo, s.server.ammo, s.server.reserve, s.server.reserve]);
  }
  assert.notEqual(pairs[0].server.team, pairs[1].server.team);
  return pairs;
}

async function fire(name, count, hold = false) {
  const [host, guest] = pages;
  await both(p => p.evaluate(() => qa.reset()));
  const before = await host.evaluate(() => {
    qa.aim();
    return qa.sample();
  });
  const { ammo, weapon, shotAck } = before.server;
  const expected = { ammo: ammo - count, ack: shotAck + count, count, hold };
  await host.evaluate(({ count, hold }) => {
    if (hold) qa.hold = qa.net.generation;
    qa.sampling = true;
    qa.stop = count;
    // Native trigger, recoil, fire cadence and commands. Only steer the
    // player's view toward the stationary chest while holding the trigger.
    function steer() {
      qa.aim();
      if (qa.sent.length < count) requestAnimationFrame(steer);
    }
    steer();
    GH.debug.input.handleMouse({ button: 0 }, true);
  }, expected);
  await wait(host, ({ ack, ammo, count, hold }) => {
    const row = hold ? qa.hidden : qa.me;
    return row?.shotAck === ack && row.ammo === ammo && qa.sent.length >= count &&
      qa.events.filter(e => e.type === 'damage').length >= count &&
      GH.debug.ctx.arsenal.slot.ammo === ammo && +document.querySelector('#mag').textContent === ammo;
  }, expected);
  await wait(guest, ({ ack, ammo, count }) => qa.peer?.shotAck === ack && qa.peer.ammo === ammo &&
    qa.events.filter(e => e.type === 'shot').length >= count && qa.tracer >= count, expected);
  await host.evaluate(() => { qa.sampling = false; });
  const [shooter, viewer] = await both(p => p.evaluate(() => ({
    view: qa.sample(), sent: qa.sent, markers: qa.markers, impacts: qa.bodyHit, traces: qa.tracer,
    pendingFrames: qa.pendingFrames, mismatches: qa.mismatches,
    locallyRendered: qa.weapon().shots - qa.localShots, remotelyRendered: qa.actors().shots - qa.remoteShots,
    shots: qa.events.filter(e => e.type === 'shot').map(e => [e.id, e.weapon]),
    rays: qa.events.filter(e => e.type === 'shot'),
    hits: qa.events.filter(e => e.type === 'damage'),
    withheld: qa.withheld, hiddenAck: qa.hidden?.shotAck,
  })));
  assert.deepEqual(shooter.sent.map(s => [s.weapon, s.seq]),
    Array.from({ length: count }, (_, i) => [weapon, shotAck + i + 1]));
  assert.ok(shooter.sent.every(s => Number.isFinite(s.ackMs)));
  assert.deepEqual(shooter.mismatches, []);
  if (transport === 'websocket' && count > 1) assert.ok(shooter.pendingFrames > 0);
  assert.equal(shooter.view.server.shotAck, hold ? shotAck : expected.ack);
  if (hold) assert.ok(shooter.withheld > 0 && shooter.hiddenAck === expected.ack);
  assert.equal(shooter.hits.length, count);
  assert.ok(shooter.hits.every(e => e.attacker === before.id && e.id === viewer.view.id && e.weapon === weapon));
  assert.deepEqual(viewer.hits, shooter.hits);
  assert.equal(viewer.view.server.hp, Math.ceil(shooter.hits.at(-1).hp));
  assert.deepEqual(viewer.shots, Array(count).fill([before.id, weapon]));
  assert.deepEqual([shooter.markers, shooter.impacts, shooter.locallyRendered, viewer.remotelyRendered, viewer.traces],
    Array(5).fill(count));
  assert.deepEqual([shooter.shots.length, shooter.remotelyRendered, viewer.markers, viewer.locallyRendered], [0, 0, 0, 0]);
  await step(name, { expected, before, shooter, viewer });
  return expected.ammo;
}

async function reload(weapon, manual) {
  const [host, guest] = pages;
  const { ammo, reserve, shotAck } = await host.evaluate(() => qa.me);
  if (manual) await host.keyboard.press('r');
  await wait(host, () => qa.me.reload > 0 && GH.debug.ctx.arsenal.state === 'reload' && qa.weapon()?.active);
  await wait(guest, () => qa.remote().reloading && qa.peer.reload > 0);
  const during = await both(p => p.evaluate(() => qa.sample()));
  await ready(host, weapon);
  await ready(guest, weapon);
  const [full] = await views(weapon);
  const mag = await host.evaluate(() => GH.debug.ctx.arsenal.slot.def.mag);
  assert.deepEqual([full.server.ammo, full.server.reserve, full.server.shotAck], [mag, reserve - (mag - ammo), shotAck]);
  for (const p of pages) {
    const events = await p.evaluate(id => qa.events.filter(e =>
      e.type === 'reload-rejected' || e.type === 'reload' && e.id === id).map(e => e.type), full.id);
    assert.deepEqual(events, ['reload']);
  }
  await step((manual ? 'Manual' : 'Automatic') + ' reload confirmed by both clients', { during, full });
}

async function recover(remaining, rifle) {
  const [host, guest] = pages;
  const before = await host.evaluate(() => qa.sample());
  const weapon = rifle ? 'ar' : 'pistol';
  assert.equal(before.server.weapon, weapon);
  await host.evaluate(() => qa.net.transport.close());
  await wait(host, () => qa.timeline.some(e => e.type === 'recovered') && qa.me?.shotAck === 0 &&
    qa.room?.phase === 'live' && GH.debug.ctx.arsenal.slot.ammo === qa.me.ammo, null, 22000);
  await wait(guest, () => qa.sawDisconnect && qa.peer?.connected && qa.peer.shotAck === 0);
  const { timeline, welcomes, paused } = await host.evaluate(() =>
    ({ timeline: qa.timeline, welcomes: qa.welcomes, paused: qa.sample() }));
  assert.deepEqual(timeline.map(e => [e.type, e.state, e.enabled]),
    [['interrupted', 'paused', false], ['recovered', 'paused', false]]);
  assert.deepEqual(welcomes.map(e => [e.id, e.room]), Array(2).fill([before.id, before.room]));
  assert.ok(paused.generation > before.generation);
  assert.deepEqual([paused.round, paused.server.team, paused.server.weapon, paused.server.shotAck],
    [before.round, before.server.team, weapon, 0]);
  assert.ok(!paused.borrowed && !paused.view.active);
  // Covering AI can use ammunition while the player is away. Observe the
  // original seat and magazine before any second call to the fixture.
  if (rifle) {
    const { baseline, earlyResume, earlyWriter, disabled } = await host.evaluate(() => ({
      baseline: qa.baseline, earlyResume: qa.earlyResume, earlyWriter: qa.earlyWriter,
      disabled: ['resume', 'fullscreen-resume', 'online-drag', 'online-resume'].map(act =>
        document.querySelector('[data-act="' + act + '"]')?.disabled),
    }));
    assert.deepEqual(earlyResume, { disabled: [true, true, true, true], state: 'paused', enabled: false });
    assert.deepEqual(disabled, [false, false, false, false], 'resume controls must recover after the baseline');
    assert.deepEqual(earlyWriter, { writer: true, ...earlyResume });
    paused.resumeGate = { earlyResume, earlyWriter, disabled };
    assert.ok(baseline.reload > 0, 'Expected an in-progress substitute reload on the first restored frame');
    assert.deepEqual([baseline.weapon, baseline.ammo, baseline.local.weapon, baseline.local.ammo, baseline.local.state],
      ['ar', remaining, 'ar', remaining, 'reload']);
  } else assert.ok(paused.server.ammo > 0 && paused.server.ammo <= remaining);
  await host.evaluate(() => {
    // Capture the first actual update that enables shooting. The paused
    // camera may still be at its pre-interruption position. Observe this
    // frame before any QA positioning, aiming or artificial delay.
    const { player, input, ctx } = GH.debug;
    const update = player.update;
    player.update = function(...args) {
      const value = update.apply(this, args);
      if (GH.G.state === 'playing' && input.enabled) {
        player.update = update;
        const pose = qa.pose();
        qa.firstFrame = {
          pose, ack: qa.me.ack, shotAck: qa.me.shotAck, ammo: ctx.arsenal.slot.ammo,
          weapon: ctx.arsenal.slot.def.id, serverAmmo: qa.me.ammo,
          error: Math.hypot(pose.eye[0] - pose.server[0], pose.eye[2] - pose.server[2]),
        };
      }
      return value;
    };
    ctx.hud.menus._act('online-drag');
  });
  await both(p => ready(p, weapon));
  const { baseline, firstFrame } = await host.evaluate(() => ({ baseline: qa.baseline, firstFrame: qa.firstFrame }));
  assert.deepEqual([baseline.shotAck, firstFrame.shotAck, firstFrame.weapon, firstFrame.ammo],
    [0, 0, weapon, rifle ? firstFrame.serverAmmo : paused.server.ammo]);
  // Allow a small interpolation offset from the AI's residual velocity.
  assert.ok(firstFrame.error < .15, 'First playable frame eye offset ' + firstFrame.error + ' m');
  const resumed = await views(weapon);
  if (rifle) {
    const mag = await host.evaluate(() => GH.debug.ctx.arsenal.slot.def.mag);
    assert.deepEqual([resumed[0].server.ammo, resumed[0].server.reserve, resumed[0].server.shotAck],
      [mag, baseline.reserve - (mag - remaining), 0]);
    assert.deepEqual(await host.evaluate(() => qa.swapLog), [['equip', 'pistol']], 'Recovery must not resubmit equip or reload');
  } else assert.equal(resumed[0].server.ammo, paused.server.ammo);
  assert.equal(resumed[1].remote.id, before.id);
  assert.equal(resumed[0].view.shots, before.view.shots);
  assert.deepEqual(resumed[0].view.build, (rifle ?? before).view.build);
  const seats = await both(p => p.evaluate(() => qa.room.players.filter(v => !v.bot && v.connected).map(v => v.id)));
  assert.deepEqual(seats[0], seats[1]);
  assert.deepEqual(seats[0].sort(), resumed.map(s => s.id).sort());
  await step('Same seat, weapon, ammunition and remote actors after interruption',
    { before, timeline, welcomes, baseline, paused, firstFrame, resumed, seats });
  return resumed[0].server.ammo;
}

async function lostSwap(rifle) {
  const [host, guest] = pages;
  // Start below the substitute's reload threshold and establish a nonzero
  // shot sequence. The disconnect should leave an unfinished rifle reload.
  const remaining = await fire('Rifle hit before the lost equip', 1);
  await host.evaluate(() => { qa.swapLog = []; qa.dropSidearm = true; });
  await host.keyboard.press('2');
  await wait(host, () => !qa.dropSidearm && GH.debug.ctx.arsenal.state === 'ready' &&
    GH.debug.ctx.arsenal.slot.def.id === 'pistol' && qa.weapon()?.active && qa.weapon().id === 'pistol');
  const stale = await host.evaluate(() => ({ ...qa.sample(), swapLog: qa.swapLog }));
  assert.deepEqual(stale.swapLog, [['equip', 'pistol']]);
  assert.deepEqual([stale.local.weapon, stale.server.weapon, stale.server.ammo], ['pistol', 'ar', remaining]);
  assert.equal(await guest.evaluate(() => qa.peer.weapon), 'ar');
  await step('Native switch completed locally while the server retained the rifle', { stale });
  const ammo = await recover(remaining, rifle);
  // Do not reposition either seat or rewrite its magazine between the
  // interruption and the first hit. Let the substitute's movement settle.
  await host.evaluate(() => GH.debug.input.handleMouse({ button: 2 }, true));
  await wait(host, () => GH.debug.player.adsK > .99 &&
    Math.hypot(GH.debug.player.eye.x - qa.me.x, GH.debug.player.eye.z - qa.me.z) < .035);
  assert.equal(await fire('First restored shot uses the server rifle and hits the other player', 1), ammo - 1);
  await host.evaluate(() => GH.debug.input.handleMouse({ button: 2 }, false));
  await both(p => p.keyboard.press('2'));
  await both(p => ready(p, 'pistol'));
  assert.deepEqual(await host.evaluate(() => qa.swapLog), [['equip', 'pistol'], ['equip', 'pistol']]);
  await step('Manual sidearm switch reaches both clients after recovery', { views: await views('pistol') });
  await fire('First manual sidearm shot after the lost switch', 1);
}

try {
  const host = await open('J'), guest = await open('K');
  const peers = await enter(host, guest);
  await lane(peers, 'ar', swap ? 5 : 20);
  const initial = await views('ar');
  await step('Two active players, shared native room and independent views', { peers, views: initial });
  if (swap) await lostSwap(initial[0]);
  else {
    await host.evaluate(() => GH.debug.input.handleMouse({ button: 2 }, true));
    await wait(host, () => GH.debug.player.adsK > .99);
    await fire('Sustained rifle fire through the last round', 20);
    await host.evaluate(() => GH.debug.input.handleMouse({ button: 2 }, false));
    await reload('ar', false);
    await fire('First shot after empty reload', 1);

    await both(p => p.keyboard.press('2'));
    await both(p => ready(p, 'pistol'));
    await step('Both clients changed to sidearms', { views: await views('pistol') });
    const remaining = await fire('Last sidearm hit confirmed while outgoing seat still lacks its snapshot', 1, true);
    const resumed = await recover(remaining);
    await lane(peers, 'pistol', resumed);
    report.correction = await host.evaluate(() => qa.correction);
    await fire('First shot after reconnect starts a new sequence', 1);
  }
  await reload('pistol', true);
  await fire('First shot after sidearm reload', 1);
  await both((p, i) => snap(p, i ? 'viewer' : 'shooter'));
  report.links = await both(p => p.evaluate(() => ({
    rtt: qa.rtt, frames: qa.frames, dropped: qa.dropped, withheld: qa.withheld,
    snapshots: qa.net.metrics.snapshots, gaps: qa.net.metrics.snapshotGaps,
  })));
  if (transport === 'websocket') {
    for (const link of report.links) {
      assert.ok(link.dropped > 0 && link.dropped === Math.floor(link.frames / 20));
      assert.ok(link.rtt.some(ms => ms >= 60), 'No measured delayed round trip');
    }
  }
  for (const p of [guest, host]) {
    await p.evaluate(() => GH.debug.ctx.hud.menus._act('online-leave'));
    await wait(p, () => !document.body.classList.contains('online-session') && GH.debug.ctx.hud.menus.page === 'main');
    assert.ok(await p.evaluate(() => !qa.actors() && !qa.weapon() &&
      !GH.debug.gfx.scene.getObjectByName('online-actors') && GH.debug.gfx.vmPass.scene === GH.debug.gfx.vmScene));
  }
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  report.ok = true;
  console.log('PASS', transport, report.links);
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async (p, i) => {
    const room = await readRoomDiagnostics(p);
    const state = await p.evaluate(() => ({ ...qa.sample(), timeline: qa.timeline, welcomes: qa.welcomes,
      sent: qa.sent, markers: qa.markers, traces: qa.tracer, hidden: qa.hidden, peer: qa.peer,
      baseline: qa.baseline, firstFrame: qa.firstFrame, swapLog: qa.swapLog,
      events: qa.events, rtt: qa.rtt, withheld: qa.withheld, dropped: qa.dropped, mismatches: qa.mismatches })).catch(String);
    await snap(p, 'failure-' + i).catch(() => {});
    return { room, state };
  });
  throw error;
} finally {
  report.finished = new Date();
  await browser.close();
  await save();
}
