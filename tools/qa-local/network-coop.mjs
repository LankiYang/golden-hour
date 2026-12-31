// Run against tools/qa-local -cordon-field. SINGLE_MODE=cordon or
// SINGLE_MODE=cordon-relay selects one playlist. The controller protects
// the host, puts the guest in rescue range and expires the match timer.
// Damage, shots, rescue, bleed-out and results all come from the game.
// Pass --require-stats when the server supports private round-end.shotStats.
// Add --require-downed to verify the personal coop-state list and rescue HUD.
// --engine boots both pages independently and blocks the legacy game bundle.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';

const base = 'http://127.0.0.1:18095';
export function coopURL(engine) {
  return base + (engine ? '/?runtime=engine' : '/?online=engine') + '&transport=webrtc';
}
export function legacyBundle(url) {
  return /\/dist\/game\.js$/i.test(decodeURIComponent(new URL(url).pathname));
}
const engine = process.argv.includes('--engine');
const url = coopURL(engine);
const requireStats = process.argv.includes('--require-stats');
const requireDowned = process.argv.includes('--require-downed');
const modes = process.env.SINGLE_MODE ? [process.env.SINGLE_MODE] : ['cordon', 'cordon-relay'];
assert.ok(modes.every(mode => ['cordon', 'cordon-relay'].includes(mode)), 'Invalid stadium playlist');
const out = (engine ? '.local/p6/coop-engine-' : '.local/w17/coop-') + Date.now();
const report = { url, modes, engine, requireStats, requireDowned, started: new Date(),
  checks: [], errors: [], blocked: [], legacyRequests: 0 };
const pages = [];
const both = fn => Promise.all(pages.map(fn));
const wait = (p, fn, arg, timeout = 15000) => p.waitForFunction(fn, arg, { polling: 50, timeout });
const click = (p, selector) => p.locator(selector).click({ timeout: 15000 });
const localOnly = () => ({ redirect: 'error', signal: AbortSignal.timeout(5000) });
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2));
const sample = p => p.evaluate(() => qa.sample());
const progress = p => p.evaluate(() => qa.progress());
async function record(name, result) {
  report.checks.push({ name, result });
  console.log(name);
  await save();
}
async function photo(p, name) {
  if (process.env.GH_QA_SKIP_SCREENSHOTS !== '1')
    await p.screenshot({ path: out + '/' + name + '.jpg', quality: 88, timeout: 15000 });
}
async function control({ room: Room, host: Host }, Guest = 0, Action = 'cordon-drill') {
  const res = await fetch('http://127.0.0.1:18096/control', {
    ...localOnly(), method: 'POST', body: JSON.stringify({ Action, Room, Host, Guest }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).ok, true);
}

function setup({ label, requireDowned, engine }) {
  if (location.origin !== 'http://127.0.0.1:18095') return;
  Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const cloud = {}, ranks = [];
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: 'QA-' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async writes => { Object.assign(cloud, writes); },
    getMyRank: async () => ({ ranked: false }), submitScore: async value => { ranks.push(value); },
    getRankList: async () => [], navigate: async () => {},
  };
  window.WebTransport = undefined;
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(config) {
      if (config?.iceServers?.length) throw Error('Only direct local WebRTC is allowed');
      super(config);
    }
    setRemoteDescription(answer) {
      for (const candidate of answer.sdp.match(/^a=candidate:.+$/gm) ?? []) {
        if (!['127.0.0.1', '::1'].includes(candidate.split(/\s+/)[4])) throw Error('Non-loopback RTC candidate');
      }
      return super.setRemoteDescription(answer);
    }
  };
  const qa = window.qa = {
    reset() {
      qa.events = []; qa.commands = [];
      qa.reports = [];
      qa.displayStats = qa.contact = null;
      qa.walking = false;
      qa.leaks = [];
      if (requireDowned) { qa.downTrail = []; qa.downLeaks = []; }
      qa.room = qa.coop = qa.frame = qa.me = null;
    },
    stats: () => document.querySelector('#online-room').matchStats?.(),
    onPage: name => engine ? !!document.querySelector('#pg-' + name + '.on:not([inert])') :
      GH.debug.ctx.hud.menus.page === name,
    hud: selector => document.querySelector('#training-layer .training-overlay')?.shadowRoot?.querySelector(selector),
    visible: selector => !!qa.hud(selector)?.checkVisibility({ opacityProperty: true }),
    downedHud() {
      const s = qa.stats();
      return s.coop?.self.down > 0 && !s.me.alive && qa.visible('.cordon-prompt') &&
        qa.hud('.cordon-prompt').textContent.includes('倒地');
    },
    progress() {
      const pending = Object.keys(localStorage).filter(k => k.startsWith('gh_toy_pending_v1_'));
      // Each page has one fresh, isolated account with no previous cloud
      // components. Check the real local growth ledger and the career card.
      let growth;
      if (engine) {
        const keys = Object.keys(localStorage).filter(k => k.startsWith('gh_growth_pending_v1_'));
        if (keys.length !== 1) throw Error('Expected one local account growth record');
        growth = JSON.parse(localStorage.getItem(keys[0]));
        const cells = [...document.querySelectorAll('#pcard .pc-stats b')].map(el => el.textContent);
        if (cells.length !== 4 || !growth?.own) throw Error('Missing player profile');
        growth.career = cells;
      }
      return { profile: engine ? growth.own : GHProgress.readProfile(), ranks,
        ...(engine && { growth }),
        local: pending.map(k => JSON.parse(localStorage.getItem(k))),
        cloud: Object.entries(cloud).filter(([k]) => /^gh_(kills|growth)_v1_/.test(k)).map(([, value]) => value) };
    },
    sample() {
      const state = qa.stats() ?? {};
      const { stage, phase, mode, map, round, tick, frames, scores, device, weaponModel,
        remoteActors, spectatorId, camera, infected, me } = state;
      return { room: qa.room?.room, transport: qa.net?.metrics.transport,
        stage, phase, mode, map, round, tick, frames, scores, device, weaponModel, remoteActors, spectatorId, camera,
        infected: infected?.active, self: qa.coop?.self, wave: qa.coop?.wave, contact: qa.contact,
        ...(requireDowned && { downTrail: qa.downTrail, localDowned: state.coop?.downed, downLeaks: qa.downLeaks }),
        server: qa.me, me, hud: {
          ammo: qa.hud('#ammo')?.textContent, health: qa.hud('#health')?.textContent,
          prompt: qa.hud('.cordon-prompt')?.textContent, metric: qa.hud('.cordon-team')?.textContent,
          objective: qa.visible('.cordon-objective'), respawn: qa.visible('#respawn'), reticle: qa.visible('#reticle'),
        }, commands: qa.commands.slice(-8) };
    },
    tap() {
      // One press and release within the same frame exercises the input buffer.
      for (const type of ['mousedown', 'mouseup']) document.querySelector('#training-input')
        .dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
    },
    look(yaw, pitch) {
      const { me } = qa.stats();
      const angle = yaw - me.yaw;
      const { sens = 1, invertY } = engine ? JSON.parse(localStorage.getItem('golden-hour-settings-v1')) : GH.debug.ctx.settings;
      const gain = .00235 * sens;
      window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1,
        movementX: Math.round(-Math.atan2(Math.sin(angle), Math.cos(angle)) / gain),
        movementY: Math.round((me.pitch - pitch) / (invertY ? -gain : gain)) }));
    },
    walk(on) {
      if (qa.walking === on) return;
      qa.walking = on;
      // Crouch for precise movement inside the 1.5 m rescue radius.
      for (const code of ['KeyC', 'KeyW'])
        window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, cancelable: true }));
    },
  };
  qa.reset();
  // The match bridge re-dispatches welcome and snapshots. Observe only the
  // actual transport owner, so each count is independent of the view.
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    const e = event.detail;
    if (event.type === 'event' && e?.type === 'welcome' && this.transport && this !== qa.net) {
      qa.net = this;
      const send = this.send;
      this.send = function(cmd) {
        if (['scene-ready', 'shot', 'reload', 'coop-interact'].includes(cmd.type))
          qa.commands.push({ type: cmd.type, seq: cmd.shotSeq, round: cmd.round });
        return send.call(this, cmd);
      };
    }
    if (this === qa.net) {
      if (event.type === 'event') {
        if (e.type === 'room') qa.room = e;
        if (e.type === 'coop-state') qa.coop = e;
        if (requireDowned) {
          if (e.type === 'coop-state') {
            // Save transitions before dispatch. An absent field is different
            // from an empty array and from a value inferred from damage.
            const status = { round: e.round };
            if (Object.hasOwn(e, 'downed')) status.downed = structuredClone(e.downed);
            if (JSON.stringify(qa.downTrail.at(-1)) !== JSON.stringify(status)) qa.downTrail.push(status);
          } else if (Object.hasOwn(e, 'downed')) qa.downLeaks.push(e.type);
          if (Object.hasOwn(e.modeState ?? {}, 'downed') || e.players?.some?.(p => Object.hasOwn(p, 'downed')))
            qa.downLeaks.push(e.type);
        }
        if ((e.type !== 'round-end' && Object.hasOwn(e, 'shotStats')) ||
            e.players?.some?.(p => Object.hasOwn(p, 'shotStats'))) qa.leaks.push(e.type);
        if (['welcome', 'room', 'round-start', 'round-end', 'shot', 'zombie-hit', 'damage', 'spawn', 'error'].includes(e.type)) {
          const { type, round, phase, id, weapon, attacker, kill, head, hp, message, shotStats } = e;
          qa.events.push({ type, round, phase, id, weapon, attacker, kill, head, hp, message, shotStats });
        }
      } else if (event.type === 'snapshot') {
        qa.frame = e;
        qa.me = e.players.find(p => p.id === this.id);
      }
    }
    return dispatch.call(this, event);
  };
}

// The independent shell has no callback registry on window. Observe each
// mounted report once, even if two replacements happen in a single frame.
// Read the target scores before the entrance animation changes the text.
export function observeReports(page = document.querySelector('#pg-end'), q = globalThis.qa, Observer = MutationObserver) {
  const observer = new Observer(records => {
    for (const { addedNodes } of records) {
      const nodes = Array.from(addedNodes);
      const strip = nodes.find(node => node.matches?.('.e-s'));
      if (!strip) continue;
      const columns = nodes.find(node => node.matches?.('.e-cols'));
      q.reports.push({
        scores: [...strip.querySelectorAll('b[data-roll]')].map(el => Number(el.dataset.roll)),
        awarded: !!columns.querySelector('.e-xp, .e-career'),
      });
      if (columns.querySelectorAll('.e-stats').length !== 1 || columns.querySelector('.tbl .e-stats'))
        q.leaks.push('report');
    }
  });
  observer.observe(page, { childList: true });
}

async function checkEngine(p) {
  const state = await p.evaluate(() => ({
    runtime: document.documentElement.dataset.runtime,
    globals: ['GH', 'GHBoot', 'GHProgress'].filter(key => key in window),
    scripts: performance.getEntriesByType('resource').filter(entry => entry.initiatorType === 'script').map(e => e.name),
  }));
  assert.equal(state.runtime, 'engine');
  assert.deepEqual(state.globals, []);
  assert.ok(!state.scripts.some(legacyBundle));
  assert.equal(report.legacyRequests, 0);
  return { runtime: state.runtime, globals: state.globals, legacyRequests: report.legacyRequests };
}

async function open(browser, label) {
  const p = await browser.newPage({ viewport: { width: 1152, height: 648 }, serviceWorkers: 'block' });
  pages.push(p);
  await p.context().route('**/*', route => {
    const request = route.request().url(), origin = new URL(request).origin;
    if (legacyBundle(request)) {
      report.legacyRequests++;
      if (engine) {
        report.blocked.push(new URL(request).pathname);
        return route.abort();
      }
    }
    if (origin === base) return route.continue();
    report.blocked.push(origin);
    return route.abort();
  });
  await p.context().routeWebSocket('**/*', socket => {
    report.blocked.push(new URL(socket.url()).origin);
    return socket.close();
  });
  p.on('pageerror', e => report.errors.push(e.stack || e.message));
  p.on('console', msg => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text()))
      report.errors.push(msg.text().slice(0, 400));
  });
  p.on('worker', worker => {
    if (worker.url().includes('solo-worker')) report.errors.push('Online launched a local match worker');
  });
  await p.addInitScript(configureGraphics);
  await p.addInitScript(setup, { label, requireDowned, engine });
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (engine) {
    await wait(p, () => {
      if (document.querySelector('#startup-error')?.hidden === false) throw Error('Engine startup failed');
      if (window.firstMenuReady === false) throw Error('The first menu frame exposed an unfinished lobby');
      return window.firstMenuReady && qa.onPage('main') && !!document.querySelector('#online-map');
    }, null, 90000);
    await record('engine-boot-' + label, await checkEngine(p));
  } else await waitForMenu(p);
  assert.equal(p.url(), url);
  assert.equal(await p.evaluate(() => typeof document.querySelector('#online-room').matchStats), 'function');
  if (engine) await p.evaluate(observeReports);
  else await p.evaluate(() => {
    const { cb } = GH.debug.ctx.hud, end = cb.onMatchEnd;
    cb.onMatchEnd = function(outcome, match, award) {
      qa.reports.push({ scores: match.scores.slice(), awarded: !!award });
      if (match.player?.stats) qa.displayStats = { ...match.player.stats };
      if (match.actors?.some(actor => !actor.isPlayer && actor.stats)) qa.leaks.push('report');
      return end.apply(this, arguments);
    };
  });
  return p;
}

async function lobby(p) {
  await p.evaluate(() => qa.reset());
  await click(p, '#pg-main [data-act=online]');
  await wait(p, () => qa.onPage('online') && !document.querySelector('#online-create').disabled &&
    document.querySelector('#online-name').textContent.startsWith('QA-'));
}

async function enter(host, guest, mode) {
  await lobby(host);
  await click(host, '#online-map [data-map=cordon-field]');
  await click(host, '#online-mode-tabs [data-value=' + mode + ']');
  await click(host, '#online-coop-tabs [data-value=veteran]');
  await click(host, '#online-create');
  await wait(host, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
    document.querySelector('#match-loading').hidden, null, 90000);
  const room = await host.evaluate(() => qa.room);
  assert.deepEqual([room.mapId, room.modeId, room.teamCount], ['cordon-field', mode, 1]);
  await lobby(guest);
  await click(guest, '#online-list [data-act="online-room:' + room.room + '"][data-joinable=true]');
  await both(p => wait(p, id => qa.room?.room === id && qa.room.phase === 'lobby' &&
    qa.room.players.length === 2 && !document.querySelector('#online-room').hidden &&
    document.querySelector('#match-loading').hidden, room.room, 90000));
  const peer = await guest.evaluate(() => qa.room);
  assert.ok(peer.players.every(p => p.connected && !p.bot && p.team === 0));
  const id = await guest.evaluate(() => qa.net.id);
  assert.notEqual(id, room.host);
  const before = await both(progress);
  assert.ok(before.every(s => s.local.length === 1), 'Expected two authenticated fixture profiles');
  await startRoom(host);
  await both(p => wait(p, () => {
    const s = qa.stats();
    return s?.stage === 'playing' && s.phase === 'live' && s.frames > 1 && qa.frame?.phase === 'live' &&
      qa.coop?.self && qa.coop.round === qa.room.round && qa.visible('#gh-cordon') && document.querySelector('#match-loading').hidden;
  }, null, 60000));
  await control(room);
  await squad(room, id, 'start');
  await both(p => p.evaluate(() => { qa.initialAmmo = qa.me.ammo + qa.me.reserve; }));
  return { room, id, before };
}

async function squad(room, id, stage) {
  await both(p => wait(p, () => {
    const s = qa.stats(), peer = s.remoteActors?.[0];
    return s.me.alive && qa.me.alive && s.me.ammo === qa.me.ammo && +qa.hud('#ammo').textContent === qa.me.ammo &&
      qa.visible('#reticle') && peer?.alive && peer.visible && peer.weapon === 'ar' && !peer.reloading;
  }));
  const pair = await both(sample);
  for (const [i, s] of pair.entries()) {
    assert.deepEqual([s.room, s.mode, s.map, s.transport, s.round], [room.room, room.modeId, 'cordon-field', 'webrtc', 1]);
    assert.deepEqual([s.me.id, s.me.team, s.me.weapon, s.weaponModel, s.me.reserve],
      [i ? id : room.host, 0, 'ar', 'ar', s.server.reserve]);
    assert.equal(s.remoteActors.length, 1);
    const [peer] = s.remoteActors;
    assert.deepEqual([peer.id, peer.team, peer.palette, peer.requestedWeapon], [i ? room.host : id, 0, 0, 'ar']);
    assert.equal(s.hud.objective, room.modeId === 'cordon-relay');
    assert.match(s.hud.metric, room.modeId === 'cordon-relay' ? /信标 A/ : /小队击杀/);
    assert.ok(!s.spectatorId && !s.hud.respawn);
  }
  await record(room.modeId + '-' + stage, pair);
}

async function fireAndReload(host, guest, room) {
  await wait(host, () => !qa.me.cooldown);
  const { server: { ammo, reserve, shotAck } } = await sample(host);
  assert.equal(ammo, 30);
  await host.evaluate(() => qa.tap());
  await Promise.all([
    wait(host, ({ mag, ack }) => {
      const s = qa.stats();
      return qa.me.shotAck === ack && s.me.shotAck === ack && qa.me.ammo === mag &&
        s.me.ammo === mag && +qa.hud('#ammo').textContent === mag;
    }, { mag: ammo - 1, ack: shotAck + 1 }),
    wait(guest, id => qa.events.some(e => e.type === 'shot' && e.id === id && e.weapon === 'ar'), room.host),
  ]);
  const shots = await host.evaluate(() => qa.commands.filter(c => c.type === 'shot').map(c => c.seq));
  assert.deepEqual(shots, [shotAck + 1]);
  await host.keyboard.press('r');
  await Promise.all([
    wait(host, () => qa.me.reload > 0 && qa.visible('#reload')),
    wait(guest, () => qa.stats().remoteActors[0].reloading),
  ]);
  await wait(host, n => !qa.me.reload && qa.me.ammo === n && qa.stats().me.ammo === n && +qa.hud('#ammo').textContent === n, ammo);
  await wait(guest, () => !qa.stats().remoteActors[0].reloading);
  const after = await sample(host);
  assert.deepEqual([after.me.reserve, after.server.reserve], [reserve - 1, reserve - 1]);
  assert.equal(await guest.evaluate(() => qa.events.filter(e => e.type === 'shot').length), 1);
  await record(room.modeId + '-confirmed-shot-and-reload', { shots, ammo: [ammo, ammo - 1, after.me.ammo],
    reserve: [reserve, after.me.reserve] });
}

// The fixture finds a walkable spot within rescue range. Infected can remain locked
// onto the protected host from the other side. Move between that host and
// one approaching infected using normal controls, keeping the same target
// through a windup. Read positions from one server frame, never prediction.
// Each renderer supplies its own input adapter and downed HUD check.
export function waitForKnockdown(hostId, q = globalThis.qa) {
  if (!q.me?.alive || q.me.protected) {
    q.walk(false);
    return q.me?.alive === false && q.me.hp === 0 && q.coop?.self.down > 0 && q.downedHud() &&
      q.events.slice(q.offset).some(e => e.type === 'damage' && e.id === q.net.id && e.weapon === 'zombie' && e.hp === 0);
  }
  const host = q.frame.players.find(p => p.id === hostId);
  if (!host?.alive) return q.walk(false);
  const distance = z => Math.hypot(z.x - host.x, z.z - host.z);
  const near = (q.frame.zombies ?? []).filter(z => Math.abs(z.y - host.y) < 1.2 && distance(z) < 2.2);
  const target = near.find(z => z.id === q.contact?.id) ??
    near.sort((a, b) => distance(a) - distance(b))[0];
  if (!target) return q.walk(false);
  const scale = .65 / Math.max(1, distance(target));
  const x = host.x + (target.x - host.x) * scale, z = host.z + (target.z - host.z) * scale;
  const dx = x - q.me.x, dz = z - q.me.z;
  q.contact = { id: target.id, x, z, tick: q.frame.tick };
  if (Math.hypot(dx, dz) < (q.walking ? .18 : .32)) return q.walk(false);
  q.look(Math.atan2(-dx, -dz), 0);
  q.walk(true);
}

// The personal status, player snapshot and 20 Hz radar arrive on separate
// clocks. Let the visible frame catch up before checking the full wire trail.
export function downedView({ id, stage }, q = globalThis.qa) {
  const s = q.stats(), own = q.net.id === id;
  const player = own ? s.me : s.players.find(p => p.id === id);
  const down = stage === 'down' || stage === 'down-again';
  if (!player || player.alive !== (stage === 'revived') || player.deaths !== Number(stage === 'bled-out') ||
      !s.coop || s.coop.round !== s.round || q.coop.round !== s.round) return false;
  const prompt = q.visible('.cordon-prompt') ? q.hud('.cordon-prompt').textContent : '';
  const needsMarker = !own && down;
  if (prompt.includes('队友倒地 · ') !== needsMarker) return false;
  if (!down && (Object.hasOwn(q.coop, 'downed') || Object.hasOwn(s.coop, 'downed'))) return false;
  if (!own && !down && q.hud('#gh-cordon-interact').textContent.includes('救援队友')) return false;
  const radar = q.visible('#radar');
  if (!radar && !own) return false;
  let gold = 0;
  if (radar) {
    // The radar paints #ffe9a931 over the #ffcb60 cross inside the view
    // cone. Allow one channel step for rounding that blend, excluding the
    // #ffd36a player arrow and supply dots.
    const canvas = q.hud('#radar');
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== 255 || data[i + 3] !== 255) continue;
      const green = data[i + 1], blue = data[i + 2];
      if ((green === 203 && blue === 96) || (Math.abs(green - 209) <= 1 && Math.abs(blue - 110) <= 1)) gold++;
    }
  }
  if (needsMarker ? gold < 300 : gold !== 0) return false;
  const local = { round: s.coop.round };
  if (Object.hasOwn(s.coop, 'downed')) local.downed = s.coop.downed;
  return { viewer: q.net.id, local, trail: q.downTrail, leaks: q.downLeaks, prompt, radar, gold };
}

export function verifyDowned(pair, id, stage) {
  const step = ['down', 'revived', 'down-again', 'bled-out'].indexOf(stage);
  assert.ok(step >= 0);
  assert.notEqual(pair[0].viewer, id);
  assert.equal(pair[1].viewer, id);
  for (const [i, view] of pair.entries()) {
    const absent = { round: 1 }, present = { round: 1, downed: [id] };
    const expected = i ? [absent] : [absent, present, absent, present, absent].slice(0, step + 2);
    assert.deepEqual(view.leaks, [], 'Personal downed list appeared outside coop-state');
    assert.deepEqual(view.trail, expected, 'Unexpected coop-state.downed transitions for ' + view.viewer);
    assert.deepEqual(view.local, expected.at(-1), 'Incorrect local downed list for ' + view.viewer);
  }
}

async function checkDowned(room, id, stage) {
  if (!requireDowned) return;
  const pair = await both(async p => {
    const handle = await wait(p, downedView, { id, stage }, 4000);
    try { return await handle.jsonValue(); } finally { await handle.dispose(); }
  });
  verifyDowned(pair, id, stage);
  await record(room.modeId + '-rescue-hud-' + stage, pair);
}

async function knockdown(host, guest, room, id) {
  await guest.evaluate(() => { qa.offset = qa.events.length; qa.contact = null; });
  await control(room, id);
  try {
    await wait(guest, waitForKnockdown, room.host, 40000);
  } finally { await guest.evaluate(() => qa.walk(false)); }
  await wait(host, () => qa.coop.self.interaction === '救援队友' && !qa.stats().remoteActors[0].alive &&
    qa.visible('#gh-cordon-interact:enabled') && qa.hud('#gh-cordon-interact').textContent.includes('救援队友'));
  const down = await sample(guest);
  assert.ok(!down.spectatorId && !down.hud.respawn && !down.hud.reticle);
  return down;
}

async function rescue(host, guest, room, id) {
  const down = await knockdown(host, guest, room, id);
  await checkDowned(room, id, 'down');
  await record(room.modeId + '-down', down);
  await photo(guest, room.modeId + '-down');
  await host.keyboard.press('h');
  await wait(host, () => qa.coop.self.acting === '救援队友');
  await wait(guest, () => qa.me.alive && qa.me.hp === 40 && qa.coop.self.down === 0 &&
    qa.stats().me.alive && +qa.hud('#health').textContent === 40 &&
    qa.events.slice(qa.offset).some(e => e.type === 'spawn' && e.id === qa.net.id));
  await control(room);
  await squad(room, id, 'revived');
  await checkDowned(room, id, 'revived');
  assert.equal((await sample(guest)).me.life, down.me.life + 1);
  await photo(guest, room.modeId + '-revived');
  // Exercise the recovered controls without cancelling the revive protection.
  await guest.keyboard.press('2');
  await wait(guest, () => qa.me.weapon === 'pistol' && qa.stats().weaponModel === 'pistol');
  await wait(host, () => qa.stats().remoteActors[0].weapon === 'pistol');
  await guest.keyboard.press('1');
  await wait(guest, () => qa.me.weapon === 'ar' && qa.stats().weaponModel === 'ar');
  await wait(host, () => qa.stats().remoteActors[0].weapon === 'ar');
}

async function spectate(host, guest, room, id) {
  await knockdown(host, guest, room, id);
  await checkDowned(room, id, 'down-again');
  await wait(guest, host => !qa.me.alive && qa.me.deaths === 1 && qa.coop.self.down === 0 &&
    qa.stats().spectatorId === host && qa.visible('.gh-spectate-controls') &&
    qa.visible('.cordon-prompt') && qa.hud('.cordon-prompt').textContent.includes('等待下一波复活'), room.host, 55000);
  const first = await sample(guest);
  await checkDowned(room, id, 'bled-out');
  await guest.evaluate(() => qa.tap());
  await wait(guest, frames => qa.stats().frames >= frames + 6, first.frames);
  const seen = await sample(guest);
  const { camera, remoteActors: [peer] } = seen;
  assert.deepEqual([seen.me.alive, seen.hud.respawn, seen.hud.reticle, seen.spectatorId, peer.id, peer.visible],
    [false, false, false, room.host, room.host, false]);
  assert.ok(Math.hypot(camera.x - peer.x, camera.y - peer.y - 1.62, camera.z - peer.z) < .03);
  assert.equal(await guest.evaluate(() => qa.commands.filter(c => c.type === 'shot').length), 0);
  assert.equal(seen.server.ammo, first.server.ammo);
  const name = room.players.find(p => p.id === room.host).name;
  assert.ok(await guest.evaluate(name => qa.hud('.gh-spectate-controls').textContent.includes('观战 · ' + name), name));
  await photo(guest, room.modeId + '-spectate');
  await record(room.modeId + '-spectate', seen);
}

// Turn through the normal mouse input path. Fire at nearby infected until a
// kill is confirmed. This creates nonzero scores for the isolation checks.
async function fight(host, guest, room) {
  await wait(host, () => qa.stats().infected?.active > 0 && qa.frame.zombies?.length);
  await host.waitForFunction(() => {
    if (qa.events.some(e => e.type === 'zombie-hit' && e.attacker === qa.net.id && e.kill)) return true;
    const { me, camera } = qa.stats();
    if (qa.me.cooldown || me.reloading || qa.me.reload || qa.me.shotAck !== me.shotAck) return false;
    let target, nearest = 5;
    for (const z of qa.frame.zombies ?? []) {
      const dx = z.x - camera.x, dy = z.y + 1.1 - camera.y, dz = z.z - camera.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= nearest) continue;
      nearest = dist;
      target = { yaw: Math.atan2(-dx, -dz), pitch: Math.asin(dy / dist) };
    }
    if (!target) return false;
    qa.look(target.yaw, target.pitch);
    qa.tap();
    return false;
  }, null, { polling: 185, timeout: 25000 });
  await wait(host, () => qa.visible('#notice') && qa.hud('#target-name').textContent === '感染者' &&
    qa.hud('#hit').dataset.marker === 'kill' && qa.me.kills > 0 && qa.me.kills === qa.stats().me.kills);
  await wait(guest, host => qa.events.some(e => e.type === 'zombie-hit' && e.kill && e.attacker === host) &&
    qa.stats().scores[0] > 0 && qa.stats().players.some(p => p.id === host && p.kills > 0), room.host);
  const hits = await host.evaluate(() => qa.events.filter(e => e.type === 'zombie-hit' && e.attacker === qa.net.id));
  assert.ok(hits.some(e => e.weapon === 'ar' && e.kill));
  await host.keyboard.down('Tab');
  await wait(host, () => qa.visible('#standings') && qa.hud('#standings').querySelectorAll('tbody tr').length === 2);
  assert.equal(await host.locator('#training-layer #standings table').count(), 1);
  await photo(host, room.modeId + '-squad-score');
  await host.keyboard.up('Tab');
  await record(room.modeId + '-confirmed-infected-kill', { hits, state: await sample(host) });
}

export function verifyShotStats(views, required, domOnly = false) {
  const legacy = views.every(v => v.stats === undefined);
  assert.ok(!required || !legacy, 'Missing private round-end.shotStats on both clients');
  for (const [i, view] of views.entries()) {
    const { shots, hits, head } = view.expected;
    assert.deepEqual(view.leaks, [], 'Private totals leaked outside the personal report');
    if (i) assert.deepEqual(view.expected, { shots: 0, hits: 0, head: 0 });
    else assert.ok(shots > 0 && hits > 0 && head <= hits && hits <= shots);
    if (legacy) {
      assert.deepEqual([view.projected, view.text, view.roll, view.fired], [null, '—', undefined, '—']);
      continue;
    }
    assert.deepEqual(view.stats, view.expected, 'Incorrect personal totals for ' + view.id);
    // Only the old host exposes the report model. Both entry points must
    // show the correct accuracy and shot count from the private wire data.
    if (!domOnly) assert.deepEqual(view.projected, view.expected, 'Incorrect report totals for ' + view.id);
    assert.equal(view.fired, String(shots));
    const percent = shots ? Math.round(hits / shots * 100) : 0;
    if (view.roll !== undefined) assert.equal(view.roll, String(percent));
    else assert.equal(view.text, percent + '%');
  }
  return legacy ? 'legacy' : 'round-end';
}

async function settle(room, before) {
  // One projectile per AR shot, no supply pickup in this fixture. Account
  // for the reload without treating an input ACK as a discharged round.
  await both(p => p.evaluate(() => { qa.spent = qa.initialAmmo - qa.me.ammo - qa.me.reserve; }));
  await control(room, 0, 'timeout');
  await both(p => wait(p, () => qa.room.phase === 'over' && qa.onPage('end') &&
    document.querySelector('#pg-end[aria-busy="false"] .coop-end-summary')?.checkVisibility({
      opacityProperty: true, visibilityProperty: true,
    }), null, 45000));
  if (requireDowned) {
    const leaks = await both(p => p.evaluate(() => qa.downLeaks));
    assert.deepEqual(leaks, [[], []], 'Personal downed list leaked into a shared result');
  }
  const accuracy = await both(p => p.evaluate(() => {
    const field = document.querySelector('#pg-end .e-stats > div:nth-child(5) b');
    const shots = document.querySelector('#pg-end .e-stats > div:nth-child(8) b');
    const visible = node => node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    if (!visible(field) || !visible(shots)) throw Error('Shot statistics are not visible');
    const hits = qa.events.filter(e => e.type === 'zombie-hit' && e.attacker === qa.net.id && e.weapon === 'ar');
    return { id: qa.net.id, stats: qa.events.find(e => e.type === 'round-end')?.shotStats,
      projected: qa.displayStats, leaks: qa.leaks, text: field.innerText.trim(),
      roll: field?.dataset.roll ?? field?.querySelector('[data-roll]')?.dataset.roll,
      fired: shots.innerText.trim(),
      expected: { shots: qa.spent, hits: hits.length, head: hits.filter(e => e.head).length } };
  }));
  const source = verifyShotStats(accuracy, requireStats, engine);
  for (const { text, roll } of accuracy) if (roll !== undefined) assert.equal(text, roll + '%');
  await record(room.modeId + '-shot-stats', { source, accuracy });
  const summaries = await both(p => p.evaluate(() => ({
    reports: qa.reports,
    summary: document.querySelector('#pg-end .coop-end-summary').textContent,
    enemies: document.querySelectorAll('#pg-end .tbl > .t1').length,
    total: Number(document.querySelector('#pg-end .tbl > .t0 .th em').textContent),
    expected: qa.room.players.reduce((sum, seat) => sum + seat.score, 0),
    verdict: qa.room.modeState.result,
    rescues: qa.room.modeState.personal[qa.net.id].rescues,
    welcomes: qa.events.filter(e => e.type === 'welcome').length,
    starts: qa.events.filter(e => e.type === 'round-start').length,
    ends: qa.events.filter(e => e.type === 'round-end').length,
    ready: qa.commands.filter(c => c.type === 'scene-ready').length,
  })));
  for (const [i, s] of summaries.entries()) {
    assert.match(s.verdict, /超时/);
    assert.equal(s.rescues, i ? 0 : 1);
    assert.ok(s.summary.includes(s.verdict) && s.summary.includes('救援 ' + s.rescues));
    assert.ok(s.expected > 0);
    assert.deepEqual(s.reports, [{ scores: [s.expected, 0], awarded: false }]);
    assert.deepEqual([s.total, s.enemies, s.welcomes, s.starts, s.ends, s.ready], [s.expected, 0, 1, 1, 1, 1]);
  }
  assert.deepEqual(await both(progress), before, 'Co-op settlement changed team progression');
  await photo(pages[0], room.modeId + '-end');
  await both(async p => {
    await click(p, '#pg-end [data-act=again]');
    await wait(p, id => qa.onPage('online') && qa.room.room === id &&
      !document.querySelector('#online-room').hidden && !document.querySelector('#online-result').hidden, room.room);
  });
  await record(room.modeId + '-settlement', summaries);
}

async function leave(p) {
  await click(p, '#online-leave');
  await wait(p, () => qa.onPage('main') && !document.querySelector('#training-layer') &&
    !document.pointerLockElement && !document.body.classList.contains('online-session'));
  assert.equal(await p.evaluate(() => !!qa.stats()?.active ||
    !!document.querySelector('.gh-spectate-controls, .coop-marker, body.coop-session, body.cordon-session')), false);
}

if (import.meta.main) {
  await mkdir(out, { recursive: true });
  console.log(out);
  const catalog = await (await fetch(base + '/api/catalog', localOnly())).json();
  const map = catalog.maps.find(m => m.id === 'cordon-field');
  assert.ok(map?.modes.includes('cordon') && map.modes.includes('cordon-relay'), 'Start QA with -cordon-field');
  const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({
    headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });

  try {
    const host = await open(browser, 'U'), guest = await open(browser, 'V');
    for (const mode of modes) {
      const { room, id, before } = await enter(host, guest, mode);
      await fireAndReload(host, guest, room);
      await rescue(host, guest, room, id);
      await spectate(host, guest, room, id);
      await fight(host, guest, room);
      await settle(room, before);
      await leave(guest);
      await leave(host);
      if (engine) await record(mode + '-engine-exit', await both(checkEngine));
      const after = await both(progress);
      assert.deepEqual(after, before, 'Co-op exit changed team progression');
      await record(mode + '-clean-exit', after.map(({ profile, ranks, local }) => ({
        matches: profile.matches, kills: profile.kills, xp: profile.xp, submissions: ranks.length, local,
      })));
    }
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.blocked, []);
    report.ok = true;
  } catch (error) {
    report.failure = error.stack;
    report.diagnostics = await both(async (p, i) => {
      const diagnostics = engine ? await p.evaluate(() => ({
        page: document.querySelector('.page.on')?.id,
        startup: document.querySelector('#startup-error:not([hidden])')?.textContent,
        online: document.querySelector('#online-error:not([hidden])')?.textContent,
        events: window.qa?.events.slice(-5),
      })).catch(String) : await readRoomDiagnostics(p);
      const state = await sample(p).catch(String);
      await photo(p, 'failure-' + i).catch(() => {});
      return { ...diagnostics, state };
    });
    throw error;
  } finally {
    await both(p => p.evaluate(independent => {
      if (!document.body.classList.contains('online-session')) return;
      if (independent) document.querySelector('#online-leave')?.click();
      else GH.debug.ctx.hud.menus._act('online-leave');
    }, engine).catch(() => {}));
    await browser.close();
    await save();
  }
}
