// With the loopback qa-local server running, use node tools/qa-local/network-recovery.mjs
// for delayed WebSocket or append --webrtc / --webtransport for a direct pair.
// Add --require-gear to exercise two different gunsmith builds and their remote models.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { WEAPON_BY_ID } from '../../client/weapon-catalog.js';
import { standalonePreset } from '../../client/weapon-presets.js';
import { configureGraphics, waitForMenu, startRoom, readRoomDiagnostics } from './browser.mjs';

const flags = process.argv.slice(2);
const requireGear = flags.includes('--require-gear');
const paths = flags.filter(flag => flag !== '--require-gear');
assert.ok(new Set(flags).size === flags.length && paths.length <= 1 &&
  (!paths.length || ['--websocket', '--webrtc', '--webtransport'].includes(paths[0])));
const transport = paths[0]?.slice(2) || 'websocket';
const sidearms = [{ magazine: 'ext' }, { optic: 'reflex' }];
const base = 'http://127.0.0.1:18095';
const url = base + '/?online=engine' + (transport === 'webrtc' ? '&transport=webrtc' : '');
const out = (requireGear ? '.local/w18' : '.local/w17') + '/network-recovery-' + transport + '-' + Date.now();
const report = { started: new Date(), url, transport, requireGear, steps: [], blocked: [], errors: [] };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
async function step(name, data) {
  report.steps.push({ name, ...data });
  console.log(name);
  await save();
}

const pages = [];
const both = fn => Promise.all(pages.map(fn));
const wait = (p, test, arg, timeout = 15000) => p.waitForFunction(test, arg, { polling: 30, timeout });
const snap = (p, name) => p.screenshot({ path: out + '/' + name + '.jpg', quality: 88, timeout: 10000 });

function setup({ label, transport, requireGear }) {
  if (location.origin !== 'http://127.0.0.1:18095') return;
  Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
  const cloud = {};
  // Earn the attachment choices in this isolated profile. Neither gun is
  // preconfigured, and the normal gunsmith and lobby must apply the parts.
  if (requireGear) cloud.gh_growth_v1_seed = JSON.stringify({ v: 1, p: {
    xp: 480000, matches: 410, wins: 195, kills: 400, allAttachmentsUnlocked: false,
    weapons: { pistol: [400, 100, 240, 160, 90, 75] },
  } });
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: 'QA-' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async value => { Object.assign(cloud, value); },
    getMyRank: async () => ({ ranked: false }), getRankList: async () => [], submitScore: async () => {},
    navigate: async () => {},
  };
  const qa = window.qa = {
    events: [], commands: [], markers: [], timeline: [], welcomes: [], probes: [], gear: [],
    frames: 0, dropped: 0, withheld: 0, rtt: [], takeover: [],
    stats: () => document.querySelector('#online-room')?.matchStats?.(),
    gearView() {
      const s = qa.stats(), seatUpdates = qa.gear.filter(e => Object.hasOwn(e, 'seat')).length;
      return { generation: qa.net?.generation, room: qa.room?.room, round: qa.room?.round,
        id: qa.net?.id, deaths: qa.me?.deaths, weapon: qa.me?.weapon, ammo: qa.me?.ammo,
        model: s?.weaponModel, localBuild: s?.build, actor: s?.remoteActors?.find(p => p.id === qa.other),
        frames: s?.frames, dropped: qa.dropped, withheld: qa.withheld,
        fulls: qa.gear.length - seatUpdates, seatUpdates, latest: qa.gear.at(-1) };
    },
    hud: id => document.querySelector('#training-layer .training-overlay')?.shadowRoot?.getElementById(id),
    disabled: () => ['resume', 'fullscreen-resume', 'online-drag', 'online-resume'].map(action =>
      document.querySelector('[data-act="' + action + '"]')?.disabled),
    sample() {
      const s = qa.stats();
      return {
        id: qa.net?.id, generation: qa.net?.generation, transport: qa.net?.metrics.transport,
        room: qa.room?.room, round: qa.room?.round, stage: s?.stage, tick: s?.tick,
        phase: s?.phase, local: s?.me, model: s?.weaponModel, server: qa.me, peer: qa.peer,
        hud: { weapon: qa.hud('weapon')?.textContent, ammo: +qa.hud('ammo')?.textContent,
          reserve: +qa.hud('reserve')?.textContent.replace(/\D/g, ''), hp: +qa.hud('health')?.textContent },
      };
    },
  };

  if (transport !== 'webtransport') window.WebTransport = undefined;
  else window.WebTransport = class extends WebTransport {
    constructor(url, config) {
      if (String(url) !== 'https://127.0.0.1:18468/connect') throw Error('Non-local WebTransport');
      super(url, config);
    }
  };
  if (transport !== 'webrtc') window.RTCPeerConnection = undefined;
  else window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(config) {
      if (config.iceServers?.length) throw Error('External ICE is disabled');
      super(config);
    }
    setRemoteDescription(answer) {
      const candidates = answer.sdp.split(/\r?\n/).filter(line => line.startsWith('a=candidate:'));
      if (!candidates.length || candidates.some(line => !line.includes(' 127.0.0.1 18469 ')))
        throw Error('Non-local WebRTC candidate');
      return super.setRemoteDescription(answer);
    }
  };
  if (transport !== 'websocket') window.WebSocket = undefined;
  else window.WebSocket = class extends WebSocket {
    constructor(url, protocols) {
      if (String(url) !== 'ws://127.0.0.1:18095/api/socket') throw Error('Non-local socket');
      super(url, protocols);
    }
    // Delay both directions by 40 ± 8 ms, preserving order and copied input bytes.
    delay(lane, fn) {
      const now = performance.now();
      const jitter = [-8, 4, 8, -4, 0][this[lane + 'Index'] ?? 0];
      this[lane + 'Index'] = ((this[lane + 'Index'] ?? 0) + 1) % 5;
      this[lane] = Math.max(now + 40 + jitter, this[lane] ?? 0);
      setTimeout(() => { if (this.readyState === WebSocket.OPEN) fn(); }, Math.ceil(this[lane] - now));
    }
    send(data) {
      const copy = typeof data === 'string' ? data : data.slice();
      this.delay('outgoing', () => super.send(copy));
    }
    addEventListener(type, fn, options) {
      if (type !== 'message') return super.addEventListener(type, fn, options);
      super.addEventListener(type, e => {
        if (e.data instanceof ArrayBuffer && [2, 4, 5].includes(new Uint8Array(e.data)[3]) && ++qa.frames % 20 === 0) {
          qa.dropped++;
          return;
        }
        this.delay('incoming', () => fn.call(this, e));
      }, options);
    }
  };

  function probe(when) {
    const menus = GH.debug.ctx.hud.menus;
    const disabled = qa.disabled();
    document.querySelector('#pg-pause [data-act=resume]').click();
    // Non-pointer shortcuts reach the menu callbacks even when a button is disabled.
    menus._act('online-resume');
    menus._act('online-drag');
    menus.cb.onResume();
    qa.probes.push({ when, writer: !!qa.net.writer, disabled, stage: qa.stats()?.stage, menu: menus.page });
  }

  // Reconstruct the expected roster independently of the game. Preserve the
  // exact wire rows for checking the scope of each change and each new join.
  function recordGear(event, generation) {
    const e = structuredClone(event), previous = qa.gear.at(-1);
    let roster = e.actors;
    if (Object.hasOwn(e, 'seat')) {
      const baseline = previous?.generation === generation && previous.room === e.room && previous.round === e.round
        ? previous.roster : [];
      roster = baseline.filter(row => row.id !== e.seat).concat(e.actors);
    }
    qa.gear.push({ ...e, generation, roster: [...roster].sort((a, b) => a.id - b.id) });
  }

  // Only observe the real Connection, never the per-round EventTarget which
  // replays the same welcome and snapshots to the combat core.
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function discover(event) {
    if (event.type !== 'event' || event.detail?.type !== 'welcome' || !this.writer || !this.transport)
      return dispatch.call(this, event);
    EventTarget.prototype.dispatchEvent = dispatch;
    qa.net = this;
    const send = this.send;
    this.send = function(command) {
      const { type, weapon, shotSeq, tick } = command;
      if (type !== 'ping') qa.commands.push({ type, weapon, shotSeq, tick, generation: this.generation });
      return send.call(this, command);
    };
    this.dispatchEvent = observe;
    return observe.call(this, event);
  };

  function observe(event) {
    const { type, detail: e } = event;
    const welcome = type === 'event' && e.type === 'welcome';
    if (welcome) {
      qa.welcomes.push({ id: e.id, room: e.room, generation: this.generation });
      qa.me = qa.room = null;
    }
    if (type === 'event') {
      if (e.type === 'actor-gear') recordGear(e, this.generation);
      if (e.type === 'welcome' || e.type === 'loadout') qa.sidearm = e.weaponBuilds?.pistol;
      if (e.type === 'room') {
        qa.room = e;
        // A snapshot keeps an AI-controlled seat visible as connected.
        // The reliable roster carries the human's actual connection state.
        qa.substituting = e.players.some(p => p.id === qa.other && !p.connected && !p.bot);
        if (qa.substituting) qa.disconnected = e.host;
      }
      if (e.type === 'pong') qa.rtt.push(this.metrics.rttMs);
      if (['damage', 'shot', 'error', 'reload', 'reload-rejected', 'equip-rejected'].includes(e.type)) qa.events.push(e);
    }
    if (type === 'snapshot') {
      const me = e.players.find(p => p.id === this.id);
      // Let the second shot do real damage while its final snapshot is lost.
      // Reconnecting must discard only the outstanding local prediction.
      if (qa.hold === this.generation && me.shotAck >= qa.heldAck) {
        qa.hidden = me;
        qa.withheld++;
        return true;
      }
      qa.me = me;
      qa.peer = e.players.find(p => p.id === qa.other);
      if (qa.peer && qa.substituting) {
        qa.takeover.push(qa.peer);
        if (requireGear && !qa.substituteGear) {
          const view = qa.gearView();
          if (view.actor?.variant === null && view.actor.weapon === 'pistol' &&
              view.latest?.roster.every(row => row.id !== qa.other)) qa.substituteGear = view;
        }
      }
      if (qa.welcomes.length === 2) qa.baseline ??= me;
    }
    const result = dispatch.call(this, event);
    if (type === 'interrupted') probe(type);
    if (welcome && qa.welcomes.length === 2) probe('welcome');
    if (['interrupted', 'recovered', 'disconnected'].includes(type)) {
      qa.timeline.push({ type, stage: qa.stats()?.stage, disabled: qa.disabled(), tick: qa.stats()?.tick });
    }
    return result;
  }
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
  p.on('pageerror', error => report.errors.push(String(error)));
  p.on('console', msg => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text())) report.errors.push(msg.text().slice(0, 400));
  });
  await p.addInitScript(configureGraphics);
  await p.addInitScript(setup, { label, transport, requireGear });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(p);
  assert.equal(p.url(), url);
  await p.locator('#pg-main [data-act=online]').first().click();
  await wait(p, () => GH.debug.ctx.hud.menus.page === 'online' && typeof document.querySelector('#online-room').matchStats === 'function');
  return p;
}

async function fitSidearm(page, index) {
  const [[slot, part]] = Object.entries(sidearms[index]);
  await page.locator('[data-act=online-gunsmith]').click();
  await page.locator('#gs-tabs [data-w=pistol]').click();
  await page.locator('#pg-gunsmith [data-m=att]').click();
  await page.locator('#pg-gunsmith .slot[data-slot=' + slot + ']').click();
  await page.locator('#pg-gunsmith .opt[data-id=' + part + ']').click();
  await wait(page, ([slot, part]) => GHProgress.readLoadout().builds.pistol?.[slot] === part, [slot, part]);
  await page.locator('#pg-gunsmith .backb').click();
  await wait(page, ([slot, part]) => GH.debug.ctx.hud.menus.page === 'online' &&
    qa.room?.phase === 'lobby' && qa.sidearm?.[slot] === part, [slot, part]);
}

// Compare independent sources: the menu choice, the server's sparse
// roster, the actual local model and the other player's rendered weapon.
async function checkGear(name, weapons = ['pistol', 'pistol']) {
  const custom = weapons.map(id => id === 'pistol');
  const count = custom.filter(Boolean).length;
  await both((p, i) => wait(p, ({ own, other, variant, count }) => {
    const { generation, weapon, model, actor, latest } = qa.gearView();
    return weapon === own && model === own && actor?.alive && actor.weapon === other && actor.requestedWeapon === other &&
      !!actor.variant === variant && (!latest ? !count :
        latest.generation === generation && latest.roster.length === count);
  }, { own: weapons[i], other: weapons[1 - i], variant: custom[1 - i], count }));
  const views = await both(p => p.evaluate(() => qa.gearView()));
  const presets = weapons.map((id, i) => standalonePreset(id, custom[i] ? sidearms[i] : {}));
  const rows = views.flatMap(({ id, deaths, weapon }, i) =>
    custom[i] ? [{ id, deaths, weapon, build: sidearms[i] }] : []).sort((a, b) => a.id - b.id);
  for (const [i, view] of views.entries()) {
    const { actor, latest, room, round, generation } = view;
    assert.deepEqual(view.localBuild, presets[i].build);
    assert.equal(actor.id, views[1 - i].id);
    assert.deepEqual(actor.build, presets[1 - i].build);
    if (custom[1 - i]) assert.ok(typeof actor.variant === 'string' && actor.variant.length > 0);
    else assert.equal(actor.variant, null);
    if (latest) {
      assert.deepEqual([latest.room, latest.round, latest.generation], [room, round, generation]);
      assert.deepEqual(latest.roster, rows);
    }
  }
  await step(name, { views });
  return rows;
}

async function summarizeGear() {
  const clients = await both(p => p.evaluate(() => ({ view: qa.gearView(), events: qa.gear })));
  report.gear = clients.map(({ view, events }) => {
    const changes = events.filter((e, i) => !isDeepStrictEqual(e.roster, events[i - 1]?.roster ?? [])).length;
    const legacyFallback = !events.length && view.actor?.weapon === 'pistol' && !view.actor.variant;
    if (legacyFallback && view.actor.build) assert.deepEqual(view.actor.build, standalonePreset('pistol').build);
    if (requireGear) {
      assert.deepEqual(view.latest.roster, [], 'Stowed sidearms must be removed from the full roster');
      for (const [i, e] of events.entries()) {
        const previous = events[i - 1];
        assert.deepEqual([e.room, e.round], [view.room, view.round]);
        if (Object.hasOwn(e, 'seat')) {
          assert.equal(previous?.generation, e.generation, 'Each connection must begin with a full gear roster');
          assert.ok(Number.isInteger(e.seat) && e.seat > 0 && e.seat <= 0xffffffff);
          assert.ok(e.actors.length <= 1 && e.actors.every(row => row.id === e.seat));
          assert.ok(e.roster.length >= 2, 'Small rosters must be sent in full');
        }
        if (previous?.generation === e.generation)
          assert.notDeepEqual(e.roster, previous.roster, 'Redundant actor-gear in one connection');
      }
    }
    return { id: view.id, fulls: view.fulls, seatUpdates: view.seatUpdates, changes, legacyFallback, events };
  });
  console.log('Gear', report.gear.map(({ events, ...summary }) => summary));
}

async function enter(host, guest) {
  await host.locator('#online-map [data-map="killhouse"]').click();
  await host.locator('#online-create').click();
  await wait(host, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
    document.querySelector('#match-loading').hidden, null, 90000);
  const { room: Room, mapId, modeId } = await host.evaluate(() => qa.room);
  assert.deepEqual([mapId, modeId], ['killhouse', 'tdm']);
  await guest.locator('#online-list button[data-act="online-room:' + Room + '"][data-joinable=true]').click();
  await wait(guest, id => qa.room?.room === id && document.querySelector('#match-loading').hidden, Room, 90000);
  if (requireGear) await both(fitSidearm);
  await startRoom(host);
  await both(p => wait(p, () => qa.stats()?.stage === 'playing' && qa.stats().phase === 'live' &&
    qa.me?.alive && document.querySelector('#match-loading').hidden, null, 90000));
  const [Host, Guest] = await both(p => p.evaluate(() => qa.net.id));
  assert.notEqual(Host, Guest);
  await both((p, i) => p.evaluate(other => {
    qa.other = other;
    const hit = qa.hud('hit');
    new MutationObserver(() => {
      if (!hit.hidden && hit.checkVisibility()) {
        qa.markers.push({ kind: hit.dataset.marker, confirmed: qa.events.some(e => e.type === 'damage' && e.attacker === qa.net.id) });
      }
    }).observe(hit, { attributes: true, attributeFilter: ['hidden'] });
  }, i ? Host : Guest));

  // Position both humans once, before any firing. The normal loadout, switch
  // command and server-owned sidearm inventory survive the rest of the test.
  const response = await fetch('http://127.0.0.1:18096/control', { method: 'POST', redirect: 'error',
    body: JSON.stringify({ Room, Host, Guest, Weapon: WEAPON_BY_ID.ar.wireId, Ammo: 20 }) });
  assert.equal(response.status, 200, await response.clone().text());
  await both(p => wait(p, () => qa.peer?.hp === 5000 && qa.me.hp === 5000 && qa.me.weapon === 'ar' && qa.me.ammo === 20));
  if (requireGear) {
    await checkGear('Factory rifles with both custom sidearms stowed', ['ar', 'ar']);
    // Separate the switches so a single seat can change against a delivered baseline.
    await host.keyboard.press('2');
    await checkGear('First sidearm establishes the roster', ['pistol', 'ar']);
    await guest.keyboard.press('2');
  } else await both(p => p.keyboard.press('2'));
  await both(ready);
  // Allow the 350 ms draw animation to complete even on a slow renderer.
  await wait(host, start => qa.stats().frames >= start + 9, await host.evaluate(() => qa.stats().frames));
  const initial = await both(p => p.evaluate(() => qa.sample()));
  assert.notEqual(initial[0].server.team, initial[1].server.team);
  for (const s of initial) {
    assert.equal(s.transport, transport);
    assert.equal(s.server.shotAck, 0);
    assert.equal(s.hud.weapon, WEAPON_BY_ID.pistol.short);
  }
  if (requireGear) {
    assert.deepEqual(initial.map(s => s.server.ammo), sidearms.map(parts => standalonePreset('pistol', parts).capacity));
    await checkGear('Distinct sidearm builds after deployment');
  }
  await step('Two opposing players switched to sidearms', { Room, Host, Guest, initial });
}

async function ready(p) {
  await wait(p, () => {
    const s = qa.sample();
    return s.stage === 'playing' && s.phase === 'live' && s.peer?.connected && s.peer.weapon === 'pistol' &&
      s.local?.alive && s.server?.weapon === 'pistol' && s.local.weapon === 'pistol' && s.model === 'pistol' &&
      !s.server.reload && !s.server.cooldown && !s.local.reloading && s.server.shotAck === s.local.shotAck &&
      s.hud.ammo === s.local.ammo && s.local.ammo === s.server.ammo &&
      s.hud.reserve === s.server.reserve && s.local.reserve === s.server.reserve &&
      qa.hud('ammo').checkVisibility() && qa.hud('hit').hidden &&
      Math.hypot(s.local.x - s.server.x, s.local.z - s.server.z) < .04;
  });
}

async function fire(name, hold = false) {
  const [host, guest] = pages;
  await ready(host);
  await both(p => p.evaluate(() => { qa.commands = []; qa.events = []; qa.markers = []; }));
  const before = await host.evaluate(hold => {
    const s = qa.sample(), { local: me, peer } = s;
    if (hold) {
      qa.hold = qa.net.generation;
      qa.heldAck = s.server.shotAck + 1;
    }
    // Aim using the regular drag input. Never patch the view, the combat
    // state, the shot command or the receiving player's collision model.
    const x = peer.x - me.x, z = peer.z - me.z;
    const yaw = Math.atan2(-x, -z), pitch = Math.atan2(peer.y + 1.1 - (me.eyeY ?? me.y + 1.62), Math.hypot(x, z));
    const { sens = 1, invertY } = GH.debug.ctx.settings;
    const gain = .00235 * sens;
    window.dispatchEvent(new MouseEvent('mousemove', {
      buttons: 1, movementX: Math.round((me.yaw - yaw) / gain),
      movementY: Math.round((me.pitch - pitch) / gain) * (invertY ? -1 : 1),
    }));
    return { ...s, yaw, pitch };
  }, hold);
  await wait(host, ({ yaw, pitch }) => {
    const me = qa.stats().me;
    return Math.abs(me.yaw - yaw) < .01 && Math.abs(me.pitch - pitch) < .01;
  }, { yaw: before.yaw, pitch: before.pitch });
  const expected = { ack: before.server.shotAck + 1, ammo: before.server.ammo - 1, hold };
  await host.mouse.down();
  await host.mouse.up();
  await wait(host, ({ ack, ammo, hold }) => {
    const s = qa.sample(), frame = hold ? qa.hidden : qa.me;
    return frame?.shotAck === ack && frame.ammo === ammo && s.local.ammo === ammo && s.hud.ammo === ammo &&
      qa.markers.length && qa.events.some(e => e.type === 'damage' && e.id === qa.other);
  }, expected);
  await wait(guest, ({ ack, ammo }) => {
    const s = qa.sample(), hit = qa.events.find(e => e.type === 'damage' && e.id === qa.net.id);
    return hit && s.peer?.shotAck === ack && s.peer.ammo === ammo && s.server.hp === Math.ceil(hit.hp) &&
      s.hud.hp === s.server.hp && s.local.hp === s.server.hp && qa.events.some(e => e.type === 'shot' && e.id === qa.other);
  }, expected);
  const [shooter, victim] = await both(p => p.evaluate(() => ({
    state: qa.sample(), commands: qa.commands, events: qa.events, markers: qa.markers,
    hidden: qa.hold === qa.net.generation ? qa.hidden : undefined, withheld: qa.withheld,
  })));
  assert.deepEqual(shooter.commands.map(c => [c.type, c.weapon, c.shotSeq]), [['shot', 'pistol', expected.ack]]);
  assert.deepEqual(shooter.markers, [{ kind: 'hit', confirmed: true }]);
  assert.deepEqual(victim.markers, []);
  assert.equal(shooter.events.length, 1);
  const [hit] = shooter.events;
  assert.deepEqual([hit.type, hit.attacker, hit.id, hit.weapon], ['damage', before.id, victim.state.id, 'pistol']);
  assert.deepEqual(victim.events.filter(e => e.type === 'damage'), [hit]);
  assert.deepEqual(victim.events.filter(e => e.type === 'shot').map(e => [e.id, e.weapon]), [[before.id, 'pistol']]);
  assert.ok(victim.state.hud.hp < before.peer.hp);
  assert.equal(shooter.state.local.shotAck, hold ? before.server.shotAck : expected.ack);
  if (hold) {
    assert.ok(shooter.withheld > 0);
    assert.equal(shooter.state.server.ammo, before.server.ammo);
  }
  await step(name, { before, expected, shooter, victim });
  return expected;
}

async function recover(last) {
  const [host, guest] = pages;
  const before = await host.evaluate(() => {
    const s = qa.sample();
    qa.commands = [];
    qa.net.transport.close();
    return s;
  });
  await wait(host, () => qa.timeline.some(e => e.type === 'recovered') && qa.room?.phase === 'live' &&
    qa.me?.shotAck === 0 && qa.stats()?.me?.shotAck === 0, null, 22000);
  await wait(guest, () => qa.disconnected && !qa.substituting && qa.peer?.connected && qa.peer.shotAck === 0 && qa.takeover.length);
  const recovery = await host.evaluate(() => ({
    paused: qa.sample(), probes: qa.probes, welcomes: qa.welcomes, baseline: qa.baseline,
    timeline: qa.timeline, commands: qa.commands,
  }));
  const { paused, probes, welcomes, baseline, timeline } = recovery;
  const other = await guest.evaluate(() => ({ id: qa.net.id, host: qa.disconnected, takeover: qa.takeover, peer: qa.peer }));
  assert.equal(other.host, other.id, 'The connected guest must become room host');
  assert.ok(other.takeover.every(p => p.id === before.id && p.alive && !p.bot && p.weapon === 'pistol'));
  assert.deepEqual(timeline.map(e => [e.type, e.stage]), [['interrupted', 'paused'], ['recovered', 'paused']]);
  assert.deepEqual(probes, ['interrupted', 'welcome'].map((when, i) =>
    ({ when, writer: !!i, stage: 'paused', menu: 'pause', disabled: Array(4).fill(true) })));
  assert.deepEqual(timeline.at(-1).disabled, Array(4).fill(false));
  assert.deepEqual(welcomes.map(e => [e.id, e.room]), Array(2).fill([before.id, before.room]));
  assert.ok(paused.generation > before.generation);
  assert.equal(paused.transport, transport);
  assert.deepEqual([paused.stage, paused.round, paused.room], ['paused', before.round, before.room]);
  assert.deepEqual(recovery.commands.map(c => c.type), ['hello']);
  // The substitute may shoot. Compare against the first new server frame
  // and the other client's independently received inventory before resuming.
  assert.ok(baseline.ammo > 0 && baseline.ammo <= last.ammo);
  for (const me of [baseline, paused.server, paused.local, other.peer]) {
    assert.deepEqual([me.id, me.team, me.weapon, me.shotAck, me.ammo, me.reserve],
      [before.id, before.server.team, 'pistol', 0, baseline.ammo, before.server.reserve]);
  }
  const drift = Math.hypot(paused.local.x - paused.server.x, paused.local.z - paused.server.z);
  assert.ok(drift < .15, 'Restored seat is displaced by ' + drift + ' m');
  await snap(host, 'recovered-paused');
  // Pause is local. Let server time advance before clicking the real button.
  await wait(host, tick => qa.stats().tick > tick && qa.stats().stage === 'paused', paused.tick);
  await host.locator('#pg-pause [data-act=resume]').click();
  await both(ready);
  const resumed = await both(p => p.evaluate(() => ({
    state: qa.sample(), players: qa.room.players.filter(p => !p.bot && p.connected).map(p => p.id).sort(),
    commands: qa.commands,
  })));
  for (const s of resumed) assert.deepEqual(s.players, [before.id, other.id].sort());
  assert.deepEqual(resumed[0].commands.map(c => c.type), ['hello']);
  const { state } = resumed[0];
  assert.deepEqual([state.local.shotAck, state.hud.ammo, state.hud.reserve, state.hud.weapon],
    [0, baseline.ammo, baseline.reserve, before.hud.weapon]);
  if (requireGear) {
    const substitute = await guest.evaluate(() => qa.substituteGear);
    assert.equal(substitute?.actor.id, before.id, 'Observer did not see the factory fallback during substitution');
    assert.deepEqual(substitute.actor.build, standalonePreset('pistol').build);
    assert.deepEqual(substitute.latest.roster, [{ id: other.id, deaths: substitute.deaths,
      weapon: 'pistol', build: sidearms[1] }]);
    other.substituteGear = substitute;
    const expected = await checkGear('Fresh sidearm roster and remote models on the recovered connection');
    const first = await host.evaluate(() => qa.gear.find(e => e.generation === qa.net.generation));
    assert.ok(first && !Object.hasOwn(first, 'seat'), 'Resume requires a fresh full gear roster');
    assert.deepEqual(first.roster, expected, 'Both custom sidearms must be present on resume');
  }
  await step('Same seat and server inventory after substitution, early resume blocked', { before, recovery, other, resumed });
  return baseline;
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
  await enter(host, guest);
  await fire('First fully acknowledged sidearm hit');
  const last = await fire('Second confirmed hit with its acknowledgement withheld', true);
  if (requireGear) await checkGear('Sidearm models during acknowledgement loss');
  const restored = await recover(last);
  const first = await fire('First restored shot confirmed by both clients');
  assert.deepEqual([first.ack, first.ammo], [1, restored.ammo - 1]);
  if (requireGear) await checkGear('Sidearm models after restored shot acknowledgement');
  await both((p, i) => snap(p, i ? 'victim' : 'shooter'));
  if (requireGear) {
    await both(ready);
    await guest.keyboard.press('1');
    await checkGear('Guest stowed the pistol, host still holds the extended magazine', ['pistol', 'ar']);
    await host.keyboard.press('1');
    await checkGear('Both views returned to factory rifles', ['ar', 'ar']);
  }
  await summarizeGear();
  report.links = await both(p => p.evaluate(() => ({
    rtt: qa.rtt, frames: qa.frames, dropped: qa.dropped,
    snapshots: qa.net.metrics.snapshots, gaps: qa.net.metrics.snapshotGaps, welcomes: qa.welcomes.length,
  })));
  assert.deepEqual(report.links.map(link => link.welcomes), [2, 1]);
  if (transport === 'websocket') for (const link of report.links) {
    assert.ok(link.dropped > 0 && link.dropped === Math.floor(link.frames / 20));
    assert.ok(link.rtt.some(ms => ms >= 60), 'Missing delayed round trip');
  }
  for (const p of [guest, host]) {
    await p.evaluate(() => GH.debug.ctx.hud.menus._act('online-leave'));
    await wait(p, () => !document.querySelector('#training-layer') && GH.debug.ctx.hud.menus.page === 'main');
  }
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  report.ok = true;
  console.log('PASS', transport, report.links);
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async (p, i) => {
    const room = await readRoomDiagnostics(p);
    const state = await p.evaluate(() => ({
      ...qa.sample(), timeline: qa.timeline, welcomes: qa.welcomes, probes: qa.probes,
      commands: qa.commands, markers: qa.markers, events: qa.events, hidden: qa.hidden, baseline: qa.baseline,
      gear: qa.gear, gearView: qa.gearView(), substituteGear: qa.substituteGear, sidearm: qa.sidearm,
      disconnected: qa.disconnected, takeover: qa.takeover, dropped: qa.dropped, withheld: qa.withheld,
    })).catch(String);
    await snap(p, 'failure-' + i).catch(() => {});
    return { room, state };
  });
  throw error;
} finally {
  report.finished = new Date();
  await browser.close();
  await save();
}
