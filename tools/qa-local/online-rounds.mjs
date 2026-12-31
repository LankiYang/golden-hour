// Run with the loopback tools/qa-local server. Both clients use a fresh
// browser context, a synthetic Toy identity and the real WebSocket transport.
// Append --engine to test three rounds with a missed start followed by a
// connected rematch. Without arguments this exercises the standalone view.
// --engine --require-stats also forces a live AI substitution and checks the
// private shot totals, match projection and visible report for each player.
// Add --resume-result for a separate one-round test that misses round-end.
// With --snapshot-first, disconnect only after the engine has applied a real
// binary over snapshot while the reliable outcome is still undelivered.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { WEAPON_BY_ID } from '../../client/weapon-catalog.js';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';

const base = 'http://127.0.0.1:18095';
const engine = process.argv.includes('--engine');
const requireStats = process.argv.includes('--require-stats');
const resumeResult = process.argv.includes('--resume-result');
const snapshotFirst = process.argv.includes('--snapshot-first');
assert.ok(!snapshotFirst || resumeResult, '--snapshot-first requires --resume-result');
assert.ok(!resumeResult || engine && requireStats, '--resume-result requires --engine --require-stats');
assert.ok(!requireStats || engine, '--require-stats requires --engine');
const url = base + (engine ? '/?online=engine' : '/?online=standalone');
const out = (engine ? '.local/w17/rounds-' : '.local/w16-protocol/rounds-') + Date.now();
const report = { url, requireStats, resumeResult, snapshotFirst, started: new Date(), blocked: [], errors: [], checks: [] };
const pages = [];
const both = fn => Promise.all(pages.map(fn));
const wait = (page, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { polling: 40, timeout });
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2));
async function check(name, data) {
  report.checks.push({ name, data });
  console.log(name);
  await save();
}
async function control(fields) {
  const response = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ ...report.seats, ...fields }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}
async function photo(page, name) {
  if (process.env.GH_QA_SKIP_SCREENSHOTS !== '1')
    await page.screenshot({ path: out + '/' + name + '.jpg', quality: 88, timeout: 15000 });
}

function setup({ label, engine, requireStats }) {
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
  window.WebTransport = window.RTCPeerConnection = undefined;
  window.WebSocket = class extends WebSocket {
    constructor(url, protocols) {
      if (String(url) !== 'ws://127.0.0.1:18095/api/socket') throw Error('Expected local QA socket');
      super(url, protocols);
      // WebSocket dispatch is not a DOM tree. This listener must run before
      // the transport queues each message, even for a non-bubbling target.
      this.addEventListener('message', event => window.qa.captureFinal?.(event));
    }
  };
  const qa = window.qa = {
    events: [], welcomes: [], starts: [], ends: [], commands: [], link: [], damage: [],
    engine, requireStats, results: [], markers: [], resumes: [], privateStats: [], projected: [], substitutes: [],
    completed: [],
    progress() {
      const { matches, xp, wins, kills } = GHProgress.readProfile();
      return { matches, xp, wins, kills };
    },
    stats: () => document.querySelector('#online-room')?.matchStats?.(),
    reportVisible() {
      const page = document.querySelector('#pg-end');
      return GH.debug.ctx.hud.menus.page === 'end' && (!engine || page.getAttribute('aria-busy') === 'false') &&
        page.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    },
    hud: id => document.querySelector('#training-layer .training-overlay')?.shadowRoot?.getElementById(id),
    sample() {
      const { ctx, match, input, network } = GH.debug;
      const slot = ctx.arsenal.slot, me = qa.me, s = engine && qa.stats(), local = s?.me;
      return {
        room: qa.room?.room, round: qa.room?.round, id: qa.net?.id, team: me?.team,
        generation: qa.net?.generation, transport: network.transport,
        game: engine ? s?.stage : GH.G.state, phase: engine ? s?.phase : match.state,
        enabled: engine ? s?.stage === 'playing' && qa.hud('ammo')?.checkVisibility() : input.enabled,
        previousReport: !!document.querySelector('#pg-end')?.checkVisibility(),
        loading: !document.querySelector('#match-loading').hidden,
        starts: qa.starts.length, ends: qa.ends.length, matches: GHProgress.readProfile().matches,
        server: [me?.weapon, me?.ammo, me?.reserve],
        local: engine ? [local?.weapon, local?.ammo, local?.reserve] : [slot?.def.id, slot?.ammo, slot?.reserve],
        hp: me?.hp, ack: me?.ack, shotAck: me?.shotAck, position: [me?.x, me?.z],
        magazine: engine ? qa.capacity?.[me?.weapon] : slot?.def.mag,
        hud: engine ? +qa.hud('ammo')?.textContent : +document.querySelector('#mag').textContent,
        ...(engine && { model: s?.weaponModel, localAck: local?.shotAck, tick: s?.tick,
          layerReused: qa.layer === document.querySelector('#training-layer') }),
      };
    },
    disconnect() {
      // Stall just the scheduled reconnect, not the server or the session
      // listeners. Its original retry budget and resume credential still apply.
      const connect = qa.net.connect;
      qa.waiting = false;
      const gate = new Promise(resolve => { qa.release = resolve; });
      qa.net.connect = async function(...args) {
        this.connect = connect;
        if (!args[2]?.recovering) throw Error('Expected automatic recovery');
        qa.waiting = true;
        await gate;
        return connect.apply(this, args);
      };
      qa.net.transport.close();
    },
  };
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    const e = event.detail;
    // The engine also replays welcome on a private per-round EventTarget.
    if (event.type === 'event' && e?.type === 'welcome' && (!qa.net || this === qa.net)) {
      if (!qa.net) {
        qa.net = this;
        const send = this.send;
        this.send = function(cmd) {
          if (['equip', 'scene-ready', 'start', 'shot'].includes(cmd.type) ||
              (engine && ['hello', 'loadout', 'reload'].includes(cmd.type)))
            qa.commands.push({ type: cmd.type, round: cmd.round ?? qa.room?.round,
              generation: this.generation, weapon: cmd.weapon, seq: cmd.shotSeq,
              ...(requireStats && cmd.type === 'hello' && { roundStats: cmd.roundStats }) });
          if (!engine && cmd.type === 'shot') GH.debug.input.handleMouse({ button: 0 }, false);
          return send.call(this, cmd);
        };
      }
      qa.welcomes.push({ id: e.id, room: e.room, generation: this.generation });
      if (engine) qa.capacity = Object.fromEntries(e.weapons.map(w => [w.id, w.mag]));
      qa.me = null;
    }
    if (this === qa.net) {
      if (event.type === 'event') {
        if (requireStats && Object.hasOwn(e, 'completedShots'))
          qa.completed.push({ type: e.type, generation: this.generation, id: e.id, room: e.room, stats: e.completedShots });
        if (requireStats && (e.type === 'round-end' || Object.hasOwn(e, 'shotStats')))
          qa.privateStats.push({ type: e.type, round: e.round, generation: this.generation, stats: e.shotStats });
        if (requireStats && e.type === 'shot' && e.id === qa.opponent &&
            qa.room?.players.some(p => p.id === qa.opponent && !p.connected && !p.bot))
          qa.substitutes.push({ round: qa.room.round, id: e.id, weapon: e.weapon });
        if (['room', 'round-start', 'round-end', 'error'].includes(e.type))
          qa.events.push({ type: e.type, round: e.round, phase: e.phase, deploying: e.deploying, message: e.message });
        if (e.type === 'damage') qa.damage.push(e);
        if (e.type === 'room') {
          qa.room = e;
          const result = dispatch.call(this, event);
          // Replay an actual withheld packet once, immediately after the new
          // reliable room. Do not synthesize a phase, tick or player row.
          if (qa.delayOver && e.round === 2 && e.phase === 'countdown' && e.deploying) {
            qa.delayOver = false;
            const late = qa.late;
            qa.late = null;
            const before = e.scores.slice();
            dispatch.call(this, new CustomEvent('snapshot', { detail: late }));
            qa.replay = { tick: late.tick, previous: qa.delivered, old: late.scores, before, after: e.scores.slice() };
          }
          return result;
        }
      } else if (event.type === 'snapshot') {
        if (qa.delayOver && e.phase === 'over') { qa.late = e; return true; }
        if (qa.delayOver && e.phase === 'countdown') return true;
        qa.delivered = e.tick;
        qa.me = e.players.find(p => p.id === this.id);
        qa.other = e.players.find(p => p.id === qa.opponent);
      } else if (['interrupted', 'recovered', 'disconnected'].includes(event.type)) {
        const result = dispatch.call(this, event);
        qa.link.push({ type: event.type, ...qa.sample() });
        return result;
      }
    }
    return dispatch.call(this, event);
  };
}

async function open(label) {
  const page = await browser.newPage({ viewport: { width: 1120, height: 630 }, serviceWorkers: 'block' });
  pages.push(page);
  await page.context().route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    if (origin === base) return route.continue();
    report.blocked.push(origin);
    return route.abort();
  });
  page.on('pageerror', error => report.errors.push(error.stack));
  page.on('console', message => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(message.text()))
      report.errors.push(message.text().slice(0, 400));
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(setup, { label, engine, requireStats });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(page);
  assert.equal(page.url(), url);
  await page.evaluate(() => {
    const { hud } = GH.debug.ctx;
    // The original HUD calls onMatchEnd again without a payload. Observe
    // only the entry that receives the actual result for this renderer.
    const hooks = qa.engine ? [[hud.cb, 'onMatchEnd', qa.ends]] :
      [[hud, 'matchStart', qa.starts], [hud, 'matchEnd', qa.ends]];
    for (const [target, key, log] of hooks) {
      const fn = target[key];
      target[key] = function(...args) {
        log.push(qa.room?.round);
        if (qa.engine) {
          const [outcome, match, award] = args;
          qa.results.push({ round: qa.room?.round, outcome, scores: match.scores.slice(), award: !!award });
          if (qa.requireStats) qa.projected.push({
            round: qa.room?.round, id: match.player.id, stats: { ...match.player.stats },
          });
        }
        return fn.apply(this, args);
      };
    }
    hud.menus._act('online');
  });
  await wait(page, () => GH.debug.ctx.hud.menus.page === 'online');
  return page;
}

const samples = () => both(page => page.evaluate(() => qa.sample()));
const live = round => both(page => wait(page, round => qa.room?.round === round &&
  qa.room.phase === 'live' && (qa.engine ?
    qa.stats()?.stage === 'playing' && qa.stats().phase === 'live' && qa.stats().round === round :
    GH.G.state === 'playing' && GH.debug.match.state === 'live') &&
  qa.me?.alive && document.querySelector('#match-loading').hidden &&
  !document.querySelector('#pg-end')?.checkVisibility(), round, 45000));
const ready = (page, weapon) => wait(page, weapon => {
  if (qa.engine) {
    const s = qa.sample();
    return s.enabled && s.model === weapon && s.local[0] === weapon && qa.me?.alive &&
      !qa.me.cooldown && !qa.me.reload && s.localAck === s.shotAck && s.hud === s.local[1] &&
      s.local.every((v, i) => v === s.server[i]) &&
      +qa.hud('reserve').textContent.replace(/\D/g, '') === s.local[2];
  }
  const { ctx, input } = GH.debug;
  const view = document.querySelector('#online-room').weaponStats?.();
  const { slot, state } = ctx.arsenal;
  return input.enabled && state === 'ready' && qa.me?.alive && qa.me.weapon === weapon &&
    slot.def.id === weapon && slot.ammo === qa.me.ammo && slot.reserve === qa.me.reserve &&
    +document.querySelector('#mag').textContent === slot.ammo && view?.active && view.id === weapon;
}, weapon);

async function enter(host, guest) {
  await host.locator('#online-map [data-map="killhouse"]').click();
  await host.locator('#online-create').click();
  await wait(host, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
    document.querySelector('#match-loading').hidden, null, 90000);
  const { room: Room, host: Host, mapId, modeId } = await host.evaluate(() => qa.room);
  assert.deepEqual([mapId, modeId], ['killhouse', 'tdm']);
  await guest.locator('#online-list button[data-act="online-room:' + Room + '"][data-joinable=true]').click();
  await wait(guest, id => qa.room?.room === id && document.querySelector('#match-loading').hidden, Room, 90000);
  const Guest = await guest.evaluate(() => qa.net.id);
  assert.notEqual(Host, Guest);
  report.seats = { Room, Host, Guest };
  await both((page, i) => page.evaluate(opponent => {
    qa.opponent = opponent;
    qa.before = GHProgress.readProfile().matches;
    if (qa.engine) {
      // This path intentionally never starts a second native match. Count
      // actual presentations of the original layer, including a late join.
      qa.layer = document.querySelector('#training-layer');
      new MutationObserver(() => {
        if (qa.layer.hidden) return;
        // A user-initiated resume of the same match is not a fourth round.
        if (qa.resuming) { qa.resuming = false; qa.resumes.push(qa.stats().round); }
        else qa.starts.push(qa.stats().round);
      }).observe(qa.layer, { attributes: true, attributeFilter: ['hidden'] });
      const hit = qa.hud('hit');
      new MutationObserver(() => {
        if (!hit.hidden && hit.checkVisibility()) qa.markers.push({
          kind: hit.dataset.marker, confirmed: qa.damage.some(e => e.attacker === qa.net.id && e.id === opponent),
        });
      }).observe(hit, { attributes: true, attributeFilter: ['hidden'] });
    }
  }, i ? Host : Guest));
  await startRoom(host);
  await live(1);
  await control({ Weapon: WEAPON_BY_ID.ar.wireId, Ammo: 30 });
  if (!engine) await both(page => page.evaluate(() => GH.debug.ctx.hud.menus._act('online-drag')));
  await both(page => ready(page, 'ar'));
  await guest.keyboard.press('2');
  await ready(guest, 'pistol');
  await wait(host, () => qa.other?.weapon === 'pistol');
  const first = await samples();
  assert.deepEqual(first.map(s => s.transport), ['websocket', 'websocket']);
  assert.deepEqual(first.map(s => s.local[0]), ['ar', 'pistol']);
  await check('Host and guest entered round one with distinct weapons', first);
  return first;
}

async function finish(round) {
  await control({ Action: 'end' });
  await both(page => wait(page, n => GH.G.state === 'over' && qa.reportVisible() &&
    qa.room?.phase === 'over' && qa.room.round === n &&
    GHProgress.readProfile().matches >= qa.before + n, round, 45000));
  const counts = await both(page => page.evaluate(() => ({
    starts: qa.starts, ends: qa.ends, awards: GHProgress.readProfile().matches - qa.before,
    results: qa.events.filter(e => e.type === 'round-end').map(e => e.round),
  })));
  const expected = Array.from({ length: round }, (_, index) => index + 1);
  for (const item of counts)
    assert.deepEqual(item, { starts: expected, ends: expected, awards: round, results: expected });
  if (engine) {
    const reports = await both(p => p.evaluate(() => ({
      state: qa.sample(), result: qa.results.at(-1), winner: qa.room.winner,
      title: document.querySelector('#pg-end .e-k')?.textContent,
      expectedTitle: qa.room.modeName + ' · ' + qa.room.mapName,
      missingAward: !!document.querySelector('#pg-end .training-report-note'),
    })));
    for (const { state, result, winner, title, expectedTitle, missingAward } of reports) {
      assert.equal(state.game, 'over');
      assert.ok(state.layerReused && !state.enabled && state.previousReport && !missingAward);
      assert.equal(title, expectedTitle);
      assert.equal(winner, 0);
      assert.deepEqual(result, { round, outcome: Number(state.team !== winner), scores: [40, 0], award: true });
    }
    await check('Round ' + round + ' presented the correct results and team outcome', { reports });
    if (requireStats) await checkStats(round);
  }
  await check('Round ' + round + ' awarded and displayed exactly once', counts);
}

async function openRematch(host) {
  await host.locator('#pg-end [data-act=again]').click();
  await wait(host, () => GH.debug.ctx.hud.menus.page === 'online' && !document.querySelector('#online-next').disabled);
}

async function applyFinalSnapshot(guest) {
  await guest.evaluate(() => {
    const { generation, transport } = qa.net;
    const probe = qa.finalSnapshot = { generation, liveTick: qa.stats().tick, held: [] };
    // The QA server writes one JSON event per text message. Capture only on
    // this socket, before SocketTransport queues the reliable stream. Its
    // withheld messages die with the socket. Never intercept the new welcome.
    qa.captureFinal = event => {
      if (event.currentTarget !== transport.socket) return;
      const { data } = event;
      if (typeof data === 'string') {
        const { type, phase, round } = JSON.parse(data);
        if (type === 'round-end' || (type === 'room' && phase === 'over')) {
          event.stopImmediatePropagation();
          probe.held.push({ type, phase, round });
        }
        return;
      }
      // Observe the wire header only. The game decodes and consumes the
      // original binary frame unchanged, including compact snapshots.
      if (!(data instanceof ArrayBuffer) || data.byteLength < 24) return;
      const v = new DataView(data), kind = v.getUint8(3);
      if (v.getUint16(0, true) !== 0x4748 || v.getUint8(2) !== 1 ||
          ![2, 4, 5].includes(kind) || v.getUint8(12) !== 3) return;
      probe.wire = { kind, tick: v.getUint32(4, true), scores: [v.getUint16(14, true), v.getUint16(16, true)] };
    };
  });
  await control({ Action: 'end' });
  await wait(guest, () => {
    const { held, wire } = qa.finalSnapshot;
    const state = qa.stats();
    return held.some(e => e.type === 'round-end') && held.some(e => e.type === 'room') &&
      wire && qa.delivered === wire.tick && state.tick === wire.tick && state.phase === 'over';
  });
  const seen = await guest.evaluate(() => {
    const { tick, phase, scores, round } = qa.stats();
    const evidence = {
      ...qa.finalSnapshot, applied: { tick, phase, scores, round }, delivered: qa.delivered,
      generationAtClose: qa.net.generation, roomPhase: qa.room.phase, reports: qa.ends.length,
      received: qa.events.filter(e => e.type === 'round-end' || e.type === 'room' && e.phase === 'over'),
    };
    qa.disconnect();
    delete qa.captureFinal;
    return evidence;
  });
  assert.equal(seen.generationAtClose, seen.generation);
  assert.ok(seen.wire.tick > seen.liveTick);
  assert.equal(seen.delivered, seen.wire.tick);
  assert.deepEqual(seen.wire.scores, [40, 0]);
  assert.deepEqual(seen.applied, { tick: seen.wire.tick, phase: 'over', scores: [40, 0], round: 1 });
  assert.deepEqual([seen.roomPhase, seen.reports, seen.received], ['live', 0, []]);
  assert.deepEqual(seen.held.filter(e => e.type === 'round-end').map(e => e.round), [1]);
  assert.ok(seen.held.some(e => e.type === 'room' && e.phase === 'over' && e.round === 1));
  await check('Guest applied the binary result before any reliable terminal event', seen);
}

async function missedResult(host, guest) {
  const before = await both(p => p.evaluate(() => qa.progress()));
  // First miss the result entirely. Then reconnect from the open report to
  // exercise a second real welcome without replaying any synthetic events.
  for (const attempt of [1, 2]) {
    if (snapshotFirst && attempt === 1) await applyFinalSnapshot(guest);
    else await guest.evaluate(() => qa.disconnect());
    await wait(guest, n => qa.waiting && qa.link.length === 2 * n - 1 &&
      qa.link.at(-1).type === 'interrupted', attempt);
    await wait(host, () => qa.room.players.some(p => p.id === qa.opponent && !p.connected));
    if (attempt === 1) {
      if (!snapshotFirst) await control({ Action: 'end' });
      await wait(host, () => qa.room.phase === 'over' && qa.events.some(e => e.type === 'round-end'));
      const offline = await guest.evaluate(() => ({
        state: qa.stats().stage, phase: qa.room.phase, displayed: qa.ends.length,
        received: qa.privateStats.length, progress: qa.progress(),
      }));
      assert.deepEqual(offline, { state: 'paused', phase: 'live', displayed: 0, received: 0, progress: before[1] });
      await check('Guest disconnected without a reliable outcome or award', offline);
    }
    await guest.evaluate(() => qa.release());
    await wait(guest, n => qa.link.length === 2 * n && qa.link.at(-1).type === 'recovered', attempt);
    await wait(host, () => qa.room.players.some(p => p.id === qa.opponent && p.connected));
    await both(p => wait(p, () => qa.room.phase === 'over' && qa.stats().stage === 'over' &&
      qa.reportVisible() && document.querySelector('#match-loading').hidden, null, 45000));
    const views = await both(p => p.evaluate(() => ({
      state: qa.sample(), progress: qa.progress(), welcomes: qa.welcomes, completed: qa.completed,
      starts: qa.starts, ends: qa.ends, reports: qa.results, projected: qa.projected,
      terminal: qa.events.filter(e => e.type === 'round-end').map(e => e.round),
      retries: qa.commands.filter(c => c.type === 'hello').map(c => [c.generation, c.roundStats]),
      ready: qa.commands.filter(c => c.type === 'scene-ready').map(c => c.round),
      note: !!document.querySelector('#pg-end .training-report-note'),
    })));
    for (const [index, view] of views.entries()) {
      const restored = index === 1, id = restored ? report.seats.Guest : report.seats.Host;
      assert.deepEqual(view.starts, [1]);
      assert.deepEqual(view.ends, [1]);
      assert.deepEqual(view.ready, [1]);
      assert.deepEqual(view.terminal, restored ? [] : [1]);
      assert.deepEqual(view.reports, [{
        round: 1, outcome: Number(view.state.team !== 0), scores: [40, 0], award: !restored,
      }]);
      assert.equal(view.note, restored);
      assert.deepEqual(view.projected, [{ round: 1, id, stats: { shots: index, hits: index, head: 0 } }]);
      assert.equal(view.welcomes.length, restored ? attempt + 1 : 1);
      assert.ok(view.welcomes.every(w => w.id === id && w.room === report.seats.Room));
      assert.deepEqual(view.retries, view.welcomes.slice(1).map(w => [w.generation, true]));
      assert.deepEqual(view.completed, view.welcomes.slice(1).map(w => ({
        ...w, type: 'welcome', stats: { round: 1, shots: 1, hits: 1, head: 0 },
      })));
    }
    assert.equal(views[0].progress.matches, before[0].matches + 1);
    assert.deepEqual(views[1].progress, before[1]);
    if (attempt === 1) report.settled = views.map(v => v.progress);
    else assert.deepEqual(views.map(v => v.progress), report.settled);
    await check('Result recovery ' + attempt + ' preserved a single report and no guest award', views);
  }
  await checkStats(1);
  await photo(guest, 'guest-resumed-result');
}

async function checkStats(round) {
  const views = await both(page => page.evaluate(() => {
    const accuracy = document.querySelector('#pg-end .e-stats > div:nth-child(5) b');
    const shots = document.querySelector('#pg-end .e-stats > div:nth-child(8) b');
    const visible = node => node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    if (!visible(accuracy) || !visible(shots)) throw Error('Shot statistics are not visible');
    return {
      id: qa.net.id, generation: qa.net.generation, roundStats: qa.net.hello.roundStats,
      privateStats: qa.privateStats, projected: qa.projected, resumes: qa.resumes, completed: qa.completed,
      shotCommands: qa.commands.filter(c => c.type === 'shot' && c.round === qa.room.round),
      roll: accuracy?.dataset.roll ?? accuracy?.querySelector('[data-roll]')?.dataset.roll,
      accuracy: accuracy.innerText.trim(), shots: shots.innerText.trim(),
    };
  }));
  for (const [index, view] of views.entries()) {
    const guest = index === 1;
    // Guest lands one body shot every round and deliberately misses once
    // after resuming in round three. Host fires only a miss in round two.
    // The server's substitute spends ammunition outside these human totals.
    const hits = guest ? 1 : 0;
    const shots = hits + Number(guest ? round === 3 : round === 2);
    const stats = { shots, hits, head: 0 };
    assert.equal(view.id, guest ? report.seats.Guest : report.seats.Host);
    assert.equal(view.roundStats, true);
    assert.equal(view.shotCommands.length, shots);
    if (resumeResult && guest) {
      assert.deepEqual(view.privateStats, [], 'A missed round-end must never be replayed');
      assert.deepEqual(view.completed, [view.generation - 1, view.generation].map(generation => ({
        type: 'welcome', generation, id: view.id, room: report.seats.Room, stats: { round, ...stats },
      })));
    } else {
      assert.deepEqual(view.completed, [], 'Only a seat resuming during results may receive completedShots');
      assert.equal(view.privateStats.length, round, 'Private totals must appear only once on round-end');
      assert.deepEqual(view.privateStats.at(-1), { type: 'round-end', round, generation: view.generation, stats });
    }
    assert.equal(view.projected.length, round);
    assert.deepEqual(view.projected.at(-1), { round, id: view.id, stats });
    assert.deepEqual(view.resumes, guest && round === 3 ? [3] : []);
    assert.equal(view.shots, String(shots));
    const percent = shots ? Math.round(100 * hits / shots) : 0;
    if (view.roll !== undefined) assert.equal(view.roll, String(percent));
    assert.equal(view.accuracy, percent + '%');
  }
  await check('Round ' + round + ' private shot totals match player inputs and the displayed results', views);
}

async function miss(shooter, viewer, round) {
  await ready(shooter, 'pistol');
  const before = await shooter.evaluate(() => {
    const s = qa.sample(), { sens = 1, invertY } = GH.debug.ctx.settings;
    const pitch = qa.stats().me.pitch;
    window.dispatchEvent(new MouseEvent('mousemove', {
      buttons: 1, movementY: Math.round((pitch - 1.35) / (.00235 * sens)) * (invertY ? -1 : 1),
    }));
    return { ...s, damage: qa.damage.length, markers: qa.markers.length };
  });
  assert.deepEqual([before.round, before.shotAck], [round, 0]);
  await wait(shooter, () => qa.stats().me.pitch > 1.3);
  await shooter.mouse.down();
  await shooter.mouse.up();
  const ammo = before.server[1] - 1;
  await wait(shooter, ammo => {
    const s = qa.sample();
    return s.localAck === 1 && s.shotAck === 1 && s.server[1] === ammo && s.hud === ammo && !qa.me.cooldown;
  }, ammo);
  await wait(viewer, ammo => qa.other.shotAck === 1 && qa.other.ammo === ammo, ammo);
  const after = await shooter.evaluate(() => ({
    ...qa.sample(), damage: qa.damage.length, markers: qa.markers.length,
  }));
  assert.deepEqual([after.damage, after.markers], [before.damage, before.markers]);
  await check('Round ' + round + ' deliberate miss consumed exactly one round without a hit', { before, after });
}

async function substitution(host, guest) {
  // The cross-round interruption ended before the countdown. Now let a
  // substitute actually shoot in play, between two human trigger pulls.
  const prior = await guest.evaluate(() => {
    const state = qa.sample();
    const commands = qa.commands.length;
    qa.disconnect();
    return { state, commands };
  });
  await wait(guest, () => qa.waiting && qa.link.at(-1).type === 'interrupted');
  await wait(host, ammo => qa.substitutes.some(e => e.round === 3) &&
    qa.other.ammo < ammo && qa.other.shotAck === 2, prior.state.server[1], 8000);
  const substitute = await host.evaluate(() => ({
    shots: qa.substitutes.filter(e => e.round === 3), weapon: qa.other.weapon, ammo: qa.other.ammo,
  }));
  assert.ok(substitute.shots.every(e => e.id === prior.state.id && e.weapon === 'pistol'));
  await guest.evaluate(() => qa.release());
  await wait(guest, () => qa.link.length === 4 && qa.link.at(-1).type === 'recovered' &&
    qa.stats()?.stage === 'paused' && qa.stats().me?.shotAck === 0 && qa.me?.shotAck === 0);
  const restored = await guest.evaluate(() => ({
    state: qa.sample(), link: qa.link.slice(-2),
  }));
  assert.deepEqual(restored.link.map(e => [e.type, e.game]), [['interrupted', 'paused'], ['recovered', 'paused']]);
  const s = restored.state;
  assert.deepEqual([s.id, s.team, s.room, s.round, s.generation],
    [prior.state.id, prior.state.team, prior.state.room, 3, prior.state.generation + 1]);
  assert.deepEqual(s.local, s.server);
  assert.equal(s.server[0], 'pistol');
  assert.ok(s.server[1] > 0 && s.server[1] <= substitute.ammo);
  await guest.evaluate(() => { qa.resuming = true; });
  await guest.locator('#pg-pause [data-act=resume]').click();
  await ready(guest, 'pistol');
  await miss(guest, host, 3);
  const extra = await guest.evaluate(start => ({
    commands: qa.commands.slice(start), lastWelcome: qa.welcomes.at(-1), welcomes: qa.welcomes.length,
  }), prior.commands);
  assert.deepEqual(extra.commands.map(c => c.type), ['hello', 'shot']);
  assert.equal(extra.commands[0].roundStats, true);
  assert.deepEqual([extra.commands[1].seq, extra.commands[1].weapon, extra.commands[1].generation],
    [1, 'pistol', s.generation]);
  assert.deepEqual(extra.lastWelcome, { id: s.id, room: s.room, generation: s.generation });
  assert.equal(extra.welcomes, 3);
  await check('Observed AI fire before the same guest returned to the original seat', { prior, substitute, restored, extra });
}

async function rematch(host, guest, first) {
  await openRematch(host);
  await host.evaluate(() => { qa.delayOver = true; });
  await wait(host, () => !!qa.late);
  await guest.evaluate(() => qa.disconnect());
  await wait(guest, () => qa.waiting && qa.link[0]?.type === 'interrupted', null, 3000);
  await wait(host, () => qa.room.players.some(p => p.id === qa.opponent && !p.connected), null, 3000);
  await startRoom(host);
  // An extra roster broadcast can mask a rejected spawn. Require a genuine
  // scene-ready and a released countdown before allowing any peer to rejoin.
  await wait(host, () => qa.replay && qa.commands.some(c => c.type === 'scene-ready' && c.round === 2) &&
    qa.room.round === 2 && !qa.room.deploying, null, 8000);
  await guest.evaluate(() => qa.release());
  const replay = await host.evaluate(() => qa.replay);
  assert.ok(replay.tick > replay.previous);
  assert.deepEqual([replay.old, replay.before, replay.after], [[40, 0], [0, 0], [0, 0]]);
  await wait(guest, () => qa.link.some(e => e.type === 'recovered'), null, 14000);
  const recovery = await guest.evaluate(() => ({
    welcomes: qa.welcomes, link: qa.link, starts: qa.events.filter(e => e.type === 'round-start').map(e => e.round),
    commands: qa.commands.filter(c => c.generation === qa.net.generation),
  }));
  assert.deepEqual(recovery.link.map(e => e.type), ['interrupted', 'recovered']);
  assert.deepEqual(recovery.welcomes.map(w => [w.id, w.room]), Array(2).fill([first[1].id, first[1].room]));
  assert.deepEqual(recovery.starts, [1], 'the guest must actually miss the second round-start');
  const [before, connected] = recovery.link;
  assert.deepEqual([before.game, before.previousReport, before.round], ['over', true, 1]);
  assert.ok(connected.generation > before.generation);
  // A new room can finish its handshake before the asynchronous weapon
  // model and HUD are presented. Check both boundaries without resuming.
  if (engine) {
    assert.deepEqual([connected.round, connected.ends, connected.shotAck], [2, 1, 0]);
    await ready(guest, 'pistol');
    recovery.presented = await guest.evaluate(() => qa.sample());
  }
  const after = recovery.presented ?? connected;
  assert.deepEqual([after.game, after.round, after.team, after.starts, after.ends], ['playing', 2, first[1].team, 2, 1]);
  assert.deepEqual(after.local, after.server);
  assert.deepEqual([after.server[0], after.server[1], after.shotAck], ['pistol', after.magazine, 0]);
  assert.ok(!recovery.commands.some(c => c.type === 'equip'));
  await check('Delayed result ignored and original guest restored without a local equip', { replay, recovery });
  // No menu action, resume or position fixture until the new HUD and
  // sidearm are visible and the guest can accept input on its own.
  await live(2);
  await ready(guest, 'pistol');
  const second = await samples();
  assert.deepEqual(second.map(s => [s.id, s.team, s.room]), first.map(s => [s.id, s.team, s.room]));
  assert.deepEqual(second.map(s => s.local[0]), ['ar', 'pistol']);
  assert.equal(second[1].previousReport, false);
  assert.equal(second[1].loading, false);
  await check('Both clients live in round two before the aiming fixture', second);
}

async function connectedRematch(host, first) {
  await openRematch(host);
  await startRoom(host);
  await live(3);
  // Unlike the recovered seat above, a connected player starts a new life
  // with the primary from the lobby. Verify the natural slot, then switch
  // both clients back to their pistols to check the next shot sequence.
  await both(p => ready(p, 'ar'));
  for (const s of await samples()) assert.deepEqual(s.local, ['ar', 30, 150]);
  await both(p => p.keyboard.press('2'));
  await both(p => ready(p, 'pistol'));
  const third = await samples();
  assert.deepEqual(third.map(s => [s.id, s.team, s.room]), first.map(s => [s.id, s.team, s.room]));
  const [hostState, guestState] = third;
  assert.deepEqual([hostState.generation, guestState.generation],
    [first[0].generation, first[1].generation + 1]);
  assert.deepEqual([guestState.shotAck, guestState.localAck], [1, 1]);
  for (const s of third) {
    assert.deepEqual([s.starts, s.ends, s.previousReport, s.layerReused], [3, 2, false, true]);
    assert.deepEqual([s.server[0], s.server[1], s.hud], ['pistol', s.magazine, s.magazine]);
  }
  await check('Both clients entered round three on their existing connections', third);
}

async function engineShot(host, guest, round) {
  const { magazine, shotAck } = await guest.evaluate(() => qa.sample());
  const expected = { ammo: magazine - 1, ack: round === 3 ? 2 : 1 };
  assert.equal(shotAck, expected.ack - 1);
  if (round === 2) {
    await host.keyboard.press('2');
    await ready(host, 'pistol');
  }
  // Round one already has a clear firing lane. On subsequent spawns both
  // players have independently drawn a full sidearm before repositioning.
  if (round > 1) {
    for (const s of await samples()) assert.deepEqual(s.server.slice(0, 2), ['pistol', magazine]);
    await control({ Weapon: WEAPON_BY_ID.pistol.wireId, Ammo: magazine });
  }
  await wait(guest, () => {
    const { me } = qa.stats();
    return qa.me.hp === 5000 && qa.other?.hp === 5000 && me.ground &&
      Math.hypot(me.x - qa.me.x, me.z - qa.me.z) < .035 &&
      Math.abs(Math.hypot(me.x - qa.other.x, me.z - qa.other.z) - 4) < .1;
  });
  await both(p => p.evaluate(() => { qa.damage = []; qa.markers = []; }));
  const aim = await guest.evaluate(() => {
    const { me } = qa.stats(), { x, y, z } = qa.other;
    const yaw = Math.atan2(me.x - x, me.z - z);
    const pitch = Math.atan2(y + 1.1 - me.eyeY, Math.hypot(x - me.x, z - me.z));
    const { sens = 1, invertY } = GH.debug.ctx.settings;
    const gain = .00235 * sens;
    window.dispatchEvent(new MouseEvent('mousemove', {
      buttons: 1, movementX: Math.round((me.yaw - yaw) / gain),
      movementY: Math.round((me.pitch - pitch) / gain) * (invertY ? -1 : 1),
    }));
    return { yaw, pitch, frame: qa.stats().frames };
  });
  await wait(guest, ({ yaw, pitch, frame }) => {
    const { me, frames } = qa.stats();
    return frames > frame + 8 && Math.abs(me.yaw - yaw) < .01 && Math.abs(me.pitch - pitch) < .01;
  }, aim);
  await guest.mouse.down();
  await guest.mouse.up();
  await wait(guest, ({ ack, ammo }) => {
    const s = qa.sample();
    return s.shotAck === ack && s.localAck === ack && s.server[1] === ammo &&
      s.local[1] === ammo && s.hud === ammo && qa.markers.length;
  }, expected);
  await wait(host, ({ ack, ammo }) => qa.other.shotAck === ack && qa.other.ammo === ammo &&
    qa.damage.length && qa.me.hp < 5000 && qa.me.hp === Math.ceil(qa.damage[0].hp) &&
    +qa.hud('health').textContent === qa.me.hp, expected);
  const markers = await both(p => p.evaluate(() => qa.markers));
  assert.deepEqual(markers, [[], [{ kind: 'hit', confirmed: true }]]);
  return expected.ack;
}

async function standaloneShot(host, guest) {
  // Preserve the restored handgun magazine. Retire bots and put the two
  // players on a clear four-metre line only after checking their real spawns.
  const ammo = await guest.evaluate(() => qa.me.ammo);
  const spots = await control({ Weapon: WEAPON_BY_ID.pistol.wireId, Ammo: ammo });
  await host.keyboard.press('2');
  await both(page => ready(page, 'pistol'));
  await wait(guest, point => qa.me.hp === 5000 && qa.other?.hp === 5000 &&
    Math.hypot(GH.debug.player.eye.x - point.X, GH.debug.player.eye.z - point.Z) < .035 &&
    Math.abs(Math.hypot(qa.me.x - qa.other.x, qa.me.z - qa.other.z) - 4) < .1, spots.guest);
  await both(page => page.evaluate(() => { qa.damage = []; }));
  await guest.evaluate(() => {
    const { player, input } = GH.debug;
    const { x, y, z } = qa.other;
    const aim = new GH.three.Vector3(x, y + 1.1, z).sub(player.eye).normalize();
    player.yaw = Math.atan2(-aim.x, -aim.z);
    player.pitch = Math.asin(aim.y);
    input.handleMouse({ button: 2 }, true);
  });
  await wait(guest, () => GH.debug.player.adsK > .99);
  try {
    await guest.evaluate(() => GH.debug.input.handleMouse({ button: 0 }, true));
    await wait(guest, n => qa.me.shotAck === 1 && qa.me.ammo === n - 1 &&
      GH.debug.ctx.arsenal.slot.ammo === n - 1 && +document.querySelector('#mag').textContent === n - 1, ammo);
  } finally {
    await guest.evaluate(() => {
      for (const button of [0, 2]) GH.debug.input.handleMouse({ button }, false);
    });
  }
  await wait(host, n => qa.me.hp < 5000 && qa.other.shotAck === 1 && qa.other.ammo === n - 1, ammo);
  return 1;
}

async function play(host, guest, round) {
  const ack = engine ? await engineShot(host, guest, round) : await standaloneShot(host, guest);
  const hits = await both(page => page.evaluate(() => qa.damage));
  assert.deepEqual(hits[0], hits[1]);
  assert.equal(hits[0].length, 1);
  const hit = hits[0][0];
  assert.deepEqual([hit.attacker, hit.id, hit.weapon], [report.seats.Guest, report.seats.Host, 'pistol']);
  const before = await guest.evaluate(() => qa.sample());
  await guest.keyboard.down('w');
  try {
    await wait(guest, start => qa.me.ack > start.ack &&
      Math.hypot(qa.me.x - start.position[0], qa.me.z - start.position[1]) > .5, before, 4000);
  } finally {
    await guest.keyboard.up('w');
  }
  const after = await guest.evaluate(() => qa.sample());
  assert.deepEqual(after.local, after.server);
  assert.deepEqual([after.enabled, after.game, after.shotAck], [true, 'playing', ack]);
  const shots = await guest.evaluate(() => qa.commands.filter(c => c.type === 'shot'));
  const expected = engine ? [[1, 'pistol', 1], [2, 'pistol', 1], [3, 'pistol', 2]].slice(0, round) : [[2, 'pistol', 1]];
  assert.deepEqual(shots.map(c => [c.round, c.weapon, c.seq]), expected);
  await check('Round ' + round + ' first shot confirmed on both clients and movement acknowledged', { hit, shots, before, after });
  await photo(guest, engine ? 'guest-playing-' + round : 'guest-playing');
}

async function checkConnections() {
  const logs = await both(page => page.evaluate(() => ({
    commands: qa.commands, welcomes: qa.welcomes, starts: qa.events.filter(e => e.type === 'round-start').map(e => e.round),
  })));
  for (const [index, log] of logs.entries()) {
    const sent = type => log.commands.filter(c => c.type === type);
    const expectedRounds = index ? [1, 3] : [1, 2, 3];
    assert.deepEqual(log.starts, expectedRounds);
    assert.deepEqual(sent('scene-ready').map(c => c.round), expectedRounds);
    assert.equal(log.welcomes.length, index ? 2 : 1);
    // Recording begins on the first welcome. Every subsequent hello must
    // belong to the single guest recovery and match its new generation.
    assert.deepEqual(sent('hello').map(c => c.generation), log.welcomes.slice(1).map(w => w.generation));
    assert.deepEqual(sent('equip').map(c => [c.round, c.weapon]), [
      [0, 'ar'], [index ? 1 : 2, 'pistol'], [3, 'ar'], [3, 'pistol'],
    ]);
    assert.deepEqual(sent('loadout'), []);
    assert.deepEqual(sent('reload'), []);
  }
  await check('Restored seats kept their weapon and connected respawns selected the lobby primary', logs);
}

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
try {
  const host = await open('U'), guest = await open('V');
  const first = await enter(host, guest);
  if (engine) await play(host, guest, 1);
  if (resumeResult) await missedResult(host, guest);
  else {
    await finish(1);
    await photo(guest, 'guest-results');
    await rematch(host, guest, first);
    await play(host, guest, 2);
    if (requireStats) await miss(host, guest, 2);
    await finish(2);
    if (engine) {
      await connectedRematch(host, first);
      await play(host, guest, 3);
      if (requireStats) {
        // Check the original handshake and weapon sequence unchanged before
        // exercising the additional live recovery in the statistics variant.
        await checkConnections();
        await substitution(host, guest);
      }
      await finish(3);
      if (!requireStats) await checkConnections();
    }
  }
  const acknowledgements = await host.evaluate(() => qa.commands.filter(c => c.type === 'scene-ready').map(c => c.round));
  assert.deepEqual(acknowledgements, resumeResult ? [1] : engine ? [1, 2, 3] : [1, 2]);
  for (const page of [guest, host]) {
    await page.locator('#pg-end [data-act=tomenu]').click();
    await wait(page, () => !document.body.classList.contains('online-session') &&
      GH.debug.ctx.hud.menus.page === 'main' && document.querySelector('#match-loading').hidden);
    if (engine) {
      assert.deepEqual(await page.evaluate(() => ({
        stage: qa.stats()?.stage, layer: !!document.querySelector('#training-layer'), connected: !!qa.net.writer,
        locked: !!document.pointerLockElement, matches: GHProgress.readProfile().matches - qa.before,
      })), { stage: 'idle', layer: false, connected: false, locked: false, matches: resumeResult ? Number(page === host) : 3 });
      if (resumeResult) {
        const guestPage = page === guest;
        assert.deepEqual(await page.evaluate(() => ({
          progress: qa.progress(), ends: qa.ends, terminal: qa.events.filter(e => e.type === 'round-end').length,
        })), { progress: report.settled[Number(guestPage)], ends: [1], terminal: Number(!guestPage) });
      }
    }
    assert.deepEqual(await page.evaluate(() => qa.events.filter(e => e.type === 'error')), []);
  }
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  await check('One host acknowledgement per round and both menus restored', { acknowledgements });
  report.ok = true;
  console.log('PASS', out + '/report.json');
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async (page, i) => {
    const room = await readRoomDiagnostics(page);
    const client = await page.evaluate(() => ({
      state: qa.sample(), link: qa.link, events: qa.events, commands: qa.commands, replay: qa.replay,
      finalSnapshot: qa.finalSnapshot,
      starts: qa.starts, ends: qa.ends, welcomes: qa.welcomes, damage: qa.damage,
      results: qa.results, markers: qa.markers, camera: qa.stats()?.camera, me: qa.stats()?.me, other: qa.other,
      privateStats: qa.privateStats, completed: qa.completed, projected: qa.projected,
      substitutes: qa.substitutes, resumes: qa.resumes, progress: qa.progress(),
    })).catch(String);
    await photo(page, 'failure-' + i).catch(() => {});
    return { room, client };
  });
  throw error;
} finally {
  report.finished = new Date();
  try { await save(); } finally { await browser.close(); }
}
