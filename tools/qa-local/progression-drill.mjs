// Shared loopback-only TDM fixture for both lobbies. Install as an init
// script alongside the caller's disposable SDK, then run one drill per page.
import assert from 'node:assert/strict';
import { WEAPON_BY_ID } from '../../client/weapon-catalog.js';
import { startRoom } from './browser.mjs';

const wait = (page, fn, arg, timeout = 45000) => page.waitForFunction(fn, arg, { timeout, polling: 50 });

export function observeDrill() {
  if (location.origin !== 'http://127.0.0.1:18095') return;
  window.WebTransport = window.RTCPeerConnection = undefined;
  window.WebSocket = class extends WebSocket {
    constructor(url, protocols) {
      if (String(url) !== 'ws://127.0.0.1:18095/api/socket') throw Error('Expected local QA socket');
      super(url, protocols);
      if (!qa.host) qa.host = this;
    }
  };
  // Observe only the transport. The engine also re-emits events inside the renderer.
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    if (event.type !== 'event' || event.detail?.type !== 'welcome' || !this.writer || !this.transport)
      return dispatch.call(this, event);
    EventTarget.prototype.dispatchEvent = dispatch;
    qa.net = this;
    this.addEventListener('event', ({ detail: e }) => {
      if (e.type === 'room') qa.room = e;
      if (e.type === 'round-end') qa.ends.push(e);
      if (e.type === 'kill' && e.killer === this.id) qa.kills.push(e);
      if (e.type === 'damage' && e.attacker === this.id && e.id === qa.target) {
        qa.hits++;
        qa.lastHit = e;
      }
    });
    this.addEventListener('snapshot', ({ detail }) => {
      qa.me = detail.players.find(p => p.id === this.id);
      qa.other = detail.players.find(p => p.id === qa.target);
    });
    // Keep the actual trigger, cadence, ammo, shot sequence and server hit tests.
    // Pin only the aim on the stationary guest during the long 5000 HP QA drill.
    const send = this.send;
    this.send = function(cmd) {
      if (cmd.type === 'shot' && qa.aim) {
        qa.shots++;
        cmd = { ...cmd, ...qa.aim };
      }
      return send.call(this, cmd);
    };
    return dispatch.call(this, event);
  };
}

// Only A needs a renderer. The idle guest joins through the same local server
// and receives the same kill independently. No simulated incoming game events.
function joinGuest() {
  const socket = qa.guest = new WebSocket(qa.host.url, 'gh-pvp-v1');
  const send = msg => socket.send(JSON.stringify(msg) + '\n');
  socket.onopen = () => send({ type: 'hello', name: 'QA-B', room: qa.room.room,
    uid: 'toid_v1_k01_' + 'B'.repeat(44), primary: 'ar' });
  const heartbeat = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN) send({ type: 'ping' });
  }, 5000);
  socket.onclose = () => clearInterval(heartbeat);
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') return;
    const e = JSON.parse(data);
    if (e.type === 'error') throw Error(e.message);
    if (e.type === 'welcome') qa.target = e.id;
    if (e.type === 'kill' && e.killer === qa.net.id) qa.guestKill = e;
  };
}

async function control(fields) {
  const response = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', signal: AbortSignal.timeout(5000), redirect: 'error', body: JSON.stringify(fields),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

export async function playDrill(page, engine) {
  assert.equal(new URL(page.url()).origin, 'http://127.0.0.1:18095');
  await page.locator('#pg-main [data-act=online]').first().click();
  await page.locator('#online-map [data-map=killhouse]').click();
  await page.locator('#online-create').click();
  await wait(page, () => qa.room?.phase === 'lobby' && document.querySelector('#match-loading').hidden, null, 90000);
  await page.evaluate(joinGuest);
  await wait(page, () => qa.room.players.some(p => p.id === qa.target && p.connected));
  const seats = await page.evaluate(() => {
    const { room, host, players, modeId, mapId } = qa.room;
    if (qa.net.id !== host || qa.net.metrics.transport !== 'websocket') throw Error('Expected local room host');
    return { room, host, guest: qa.target, modeId, mapId, teams: [0, 1].map(t => players.filter(p => p.team === t).length),
      humans: players.filter(p => !p.bot).map(p => p.team).sort() };
  });
  assert.deepEqual([seats.modeId, seats.mapId, seats.teams, seats.humans], ['tdm', 'killhouse', [5, 5], [0, 1]]);
  await startRoom(page);
  await wait(page, engine => {
    const s = qa.stats();
    return qa.room?.phase === 'live' && qa.me?.alive && qa.other?.alive && document.querySelector('#match-loading').hidden &&
      (engine ? s?.stage === 'playing' && s.phase === 'live' : GH.G.state === 'playing' && GH.debug.match.state === 'live');
  }, engine, 90000);
  assert.equal(await page.evaluate(() => qa.me.weapon), 'ar');
  const Room = seats.room;
  await control({ Room, Host: seats.host, Guest: seats.guest, Weapon: WEAPON_BY_ID.ar.wireId, Ammo: 120 });
  if (!engine) await page.evaluate(() => GH.debug.ctx.hud.menus._act('online-drag'));
  await wait(page, engine => qa.me?.hp === 5000 && qa.other?.hp === 5000 && qa.me.ground && qa.other.ground &&
    Math.abs(Math.hypot(qa.me.x - qa.other.x, qa.me.z - qa.other.z) - 4) < .1 &&
    (engine ? qa.stats().me?.ammo === 120 : GH.debug.input.enabled && GH.debug.ctx.arsenal.state === 'ready' &&
      GH.debug.ctx.arsenal.slot.ammo === 120), engine);
  await page.evaluate(() => {
    const a = qa.me, b = qa.other;
    qa.aim = { yaw: Math.atan2(a.x - b.x, a.z - b.z), pitch: Math.atan2((b.y + 1.63) - (a.y + 1.62), 4) };
  });
  if (engine) {
    await page.mouse.move(640, 360);
    await page.mouse.down();
  } else await page.evaluate(() => GH.debug.input.handleMouse({ button: 0 }, true));
  try {
    await wait(page, () => qa.kills.length && qa.guestKill, null, 90000);
  } finally {
    if (engine) await page.mouse.up();
    else await page.evaluate(() => GH.debug.input.handleMouse({ button: 0 }, false));
  }
  return seats;
}

// Expire only the clock. Go resolves the score, winner and final roster.
export const finishDrill = seats => control({ Room: seats.room, Action: 'timeout' });

export function inspectReport() {
  const end = document.querySelector('#pg-end');
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const text = selector => [...end.querySelectorAll(selector)].filter(visible).map(el => el.innerText.trim());
  const numbers = selector => text(selector).flatMap(s => (s.replaceAll(',', '').match(/\d+/g) ?? []).map(Number));
  const me = qa.room.players.find(p => p.id === qa.net.id);
  return {
    ends: qa.ends, scores: qa.room.scores, winner: qa.room.winner, me,
    finished: end.getAttribute('aria-busy'),
    medals: numbers('.e-stats > div:is(:nth-child(6), :nth-child(7)) b'),
    shotDisplay: text('.e-stats > div:is(:nth-child(5), :nth-child(8)) b'),
    board: text('#e-board .rw:not(.hd)').length, scoreLine: numbers('.e-s b'),
    performance: numbers('.e-stats > div:nth-child(-n+2) b'), gained: numbers('.e-xp [data-roll]'),
    rank: numbers('#e-lv'), xp: numbers('#e-into'), career: numbers('.e-career b'), unlock: text('.e-camo.new .cn b'),
  };
}
