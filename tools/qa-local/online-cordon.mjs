// Start the local fixture with -cordon-field. Optional SINGLE_MODE=cordon
// or SINGLE_MODE=cordon-relay repeats just one playlist. No external origin,
// account, stored profile, server event substitution or alternate game entry.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { configureGraphics, waitForMenu, startRoom, readRoomDiagnostics } from './browser.mjs';
import { waitForKnockdown } from './network-coop.mjs';

const base = 'http://127.0.0.1:18095';
const url = base + '/?online=standalone&transport=webrtc';
const out = '.local/p5-stadium/run-' + Date.now();
const { values: { pickup } } = parseArgs({ options: { pickup: { type: 'boolean' } } });
const modes = pickup ? ['cordon-relay'] : process.env.SINGLE_MODE ? [process.env.SINGLE_MODE] : ['cordon', 'cordon-relay'];
assert.ok(modes.every(id => id === 'cordon' || id === 'cordon-relay'));
const report = { url, modes, started: new Date(), checks: [], errors: [], blocked: [] };
const pages = [];
const both = fn => Promise.all(pages.map(fn));
const wait = (p, fn, arg, timeout = 15000) => p.waitForFunction(fn, arg, { polling: 50, timeout });
const click = (p, selector) => p.locator(selector).click({ timeout: 15000 });
const snap = (p, name) => p.screenshot({ path: out + '/' + name + '.jpg', quality: 90, timeout: 12000 });
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2));
const inspect = p => p.evaluate(() => qa.sample());
const localOnly = () => ({ redirect: 'error', signal: AbortSignal.timeout(5000) });
async function record(name, result) {
  report.checks.push({ name, result });
  console.log(name);
  await save();
}

async function control({ room: Room, host: Host }, Guest = 0, Action = 'cordon-drill') {
  const res = await fetch('http://127.0.0.1:18096/control', {
    ...localOnly(), method: 'POST', body: JSON.stringify({ Action, Room, Host, Guest }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).ok, true);
}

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

async function open(label) {
  const context = await browser.newContext({ viewport: { width: 1152, height: 648 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    if (origin === base) return route.continue();
    report.blocked.push(origin);
    return route.abort();
  });
  await context.routeWebSocket('**/*', socket => {
    report.blocked.push(new URL(socket.url()).origin);
    return socket.close();
  });
  const page = await context.newPage();
  pages.push(page);
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('console', msg => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text()))
      report.errors.push(msg.text().slice(0, 400));
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(label => {
    Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
    window.toy = {
      isSupport: async () => true,
      getUserProfile: async () => ({ nickname: 'QA-' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
      getCloudStorage: async () => ({}), setCloudStorage: async () => {},
      getMyRank: async () => ({ ranked: false }), submitScore: async () => {}, getRankList: async () => [],
      navigate: async () => {},
    };
    window.WebTransport = undefined;
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        if (config?.iceServers?.length) throw Error('Only direct local WebRTC is allowed');
        super(config);
      }
    };
    const el = selector => document.querySelector(selector);
    const qa = window.qa = {
      events: [], sent: [], offset: 0, walking: false,
      weapon: () => el('#online-room').weaponStats(),
      actors: () => el('#online-room').actorStats(),
      watching: () => document.body.classList.contains('gh-spectating'),
      get frame() { return qa.snapshot; },
      look(yaw, pitch) {
        GH.debug.player.yaw = yaw;
        GH.debug.player.pitch = pitch;
      },
      walk(on) {
        if (qa.walking === on) return;
        qa.walking = on;
        for (const code of ['KeyC', 'KeyW']) GH.debug.input.handleKeyboard({ code }, on);
      },
      downedHud() {
        return !qa.weapon().active && el('#slim').textContent.includes('倒地');
      },
      sample() {
        const { gfx, player, ctx, network } = GH.debug;
        const pass = gfx.vmPass;
        const groups = name => gfx.scene.children.filter(n => n.name === name);
        const suits = groups('online-actors').flatMap(group => group.children.flatMap(root => {
          const body = root.getObjectByName('body');
          if (!body?.isSkinnedMesh) return [];
          const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
          body.material.onBeforeCompile(shader);
          return [{ palette: shader.uniforms.opposition.value, visible: root.visible }];
        }));
        const watch = el('.gh-spectate-controls');
        const { id, team, hp, alive, ammo, reserve, shotAck, reload, deaths, score, x, y, z } = qa.me || {};
        const nearbyAmmo = (qa.coop?.supplies || []).filter(({ kind, pos }) => kind === 'ammo' &&
          Math.hypot(pos[0] - x, pos[2] - z) <= 1.05 && Math.abs(pos[1] - y) <= 1.5).map(item => item.pos);
        return {
          room: qa.room?.room, round: qa.room?.round, mode: qa.room?.modeId, transport: network.transport,
          nearbyAmmo, me: { id, team, hp, alive, ammo, reserve, shotAck, reload, deaths, score }, local: {
            alive: player.alive, team: player.team, state: ctx.arsenal.state, ammo: ctx.arsenal.slot?.ammo,
            reserve: ctx.arsenal.slot?.reserve, counter: Number(el('#mag').textContent),
          },
          actors: qa.actors(), weapon: qa.weapon(), suits, native: qa.native(),
          actorGroups: groups('online-actors').length, infectedGroups: groups('cordon-infected').length,
          infected: qa.snapshot?.zombies?.length || 0, wave: qa.coop?.wave, self: qa.coop?.self, contact: qa.contact,
          clock: el('#clock').textContent, status: el('#slim').textContent,
          startOverlay: ['#intro', '#count'].filter(selector => el(selector)?.checkVisibility({ opacityProperty: true })),
          watching: qa.watching(), follow: watch?.hidden ? null : watch?.querySelector('span').textContent,
          camera: [...gfx.camera.position.toArray(), gfx.camera.rotation.y],
          pass: { enabled: pass.enabled, nativeScene: pass.scene === gfx.vmScene, nativeCamera: pass.camera === gfx.vmCamera,
            hands: ['support-hand', 'trigger-hand'].every(name => pass.scene.getObjectByName(name)?.isMesh) },
        };
      },
    };
    const dispatch = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function(event) {
      const e = event.detail;
      if (event.type === 'event' && e?.type) {
        if (e.type === 'welcome') qa.net = this;
        if (e.type === 'room') qa.room = e;
        if (e.type === 'coop-state') qa.coop = e;
        if (e.type === 'round-start') qa.coop = null;
        if (['round-start', 'room', 'shot', 'damage', 'reload', 'spawn', 'zombie-hit', 'error'].includes(e.type))
          qa.events.push(e);
      } else if (event.type === 'snapshot' && qa.net === this) {
        qa.snapshot = e;
        qa.me = e.players.find(player => player.id === this.id);
      }
      return dispatch.call(this, event);
    };
  }, label);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await waitForMenu(page);
  assert.equal(page.url(), url);
  await page.evaluate(() => {
    const { botCtx } = GH.debug.ctx, create = botCtx.createCharacter, roots = [];
    botCtx.createCharacter = function(...args) {
      const rig = create.apply(this, args);
      roots.push(rig.root);
      return rig;
    };
    qa.native = () => roots.filter(root => root.parent === botCtx.scene).length;
    const room = document.querySelector('#online-room');
    if (typeof room.actorStats !== 'function' || typeof room.weaponStats !== 'function')
      throw Error('Missing online preview hooks');
  });
  return page;
}

async function lobby(p) {
  await p.evaluate(() => {
    qa.events = []; qa.sent = [];
    qa.me = qa.room = qa.coop = qa.snapshot = qa.contact = null;
    GH.debug.ctx.hud.menus._act('online');
  });
  await wait(p, () => GH.debug.ctx.hud.menus.page === 'online');
}
async function create(p, mode) {
  await lobby(p);
  await click(p, '#online-map [data-map=cordon-field]');
  await click(p, '#online-mode-tabs [data-value=' + mode + ']');
  await click(p, '#online-coop-tabs [data-value=' + (mode === 'cordon' ? 'veteran' : 'recruit') + ']');
  await click(p, '#online-create');
  await wait(p, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-room').hidden &&
    !document.querySelector('#online-next').disabled && document.querySelector('#match-loading').hidden, null, 90000);
  const room = await p.evaluate(() => qa.room);
  assert.deepEqual([room.mapId, room.modeId, room.clientScene, room.modeAdapter, room.teamCount],
    ['cordon-field', mode, 'gltf', 'zombies', 1]);
  console.log('Created', room.modeId, room.room);
  return room;
}
async function join(p, room) {
  await lobby(p);
  await click(p, '#online-list [data-act="online-room:' + room.room + '"][data-joinable=true]');
  await wait(p, id => qa.room?.room === id && document.querySelector('#match-loading').hidden, room.room, 90000);
  const peer = await p.evaluate(() => qa.room);
  assert.deepEqual([peer.host, peer.mapId, peer.modeId, peer.clientScene], [room.host, room.mapId, room.modeId, 'gltf']);
  assert.equal(peer.players.length, 2);
  assert.ok(peer.players.every(p => p.connected && !p.bot && p.team === 0));
  return peer.players.find(p => p.id !== room.host).id;
}
async function live(p) {
  await wait(p, () => GH.G.state === 'playing' && GH.debug.match.state === 'live' &&
    qa.snapshot?.phase === 'live' && qa.room?.round === qa.coop?.round && qa.coop?.self &&
    document.querySelector('#match-loading').hidden, null, 60000);
  assert.equal(await p.evaluate(() => GH.debug.network.transport), 'webrtc');
}
async function standing(p) {
  await wait(p, () => {
    const w = qa.weapon(), a = qa.actors(), peer = a?.actors[0];
    return qa.me?.alive && GH.debug.player.alive && w?.active && w.frames > 1 && GH.debug.ctx.arsenal.state === 'ready' &&
      a?.frames > 1 && peer?.alive && peer.visible && !qa.watching() && !qa.coop?.self.spectator && !qa.coop?.self.down &&
      +document.querySelector('#mag').textContent === qa.me.ammo;
  });
  const s = await inspect(p);
  assert.equal(s.transport, 'webrtc');
  assert.deepEqual([s.me.team, s.local.team, s.actorGroups, s.infectedGroups, s.native], [0, 0, 1, 1, 0]);
  assert.deepEqual(s.suits, [{ palette: 0, visible: true }]);
  assert.equal(s.actors.actors.length, 1);
  const [peer] = s.actors.actors;
  assert.deepEqual([peer.team, peer.palette, peer.weapon, peer.requestedWeapon], [0, 0, 'ar', 'ar']);
  assert.deepEqual([s.actors.failed, s.actors.disposed, s.weapon.id, s.weapon.failed, s.weapon.pending],
    [[], false, 'ar', false, false]);
  assert.deepEqual(s.pass, { enabled: true, nativeScene: false, nativeCamera: false, hands: true });
  assert.deepEqual([s.local.ammo, s.local.reserve], [s.me.ammo, s.me.reserve]);
  return s;
}
async function squad(name, room, id) {
  const [a, b] = await both(standing);
  assert.deepEqual([a.me.id, b.me.id, a.actors.actors[0].id, b.actors.actors[0].id], [room.host, id, id, room.host]);
  assert.equal(a.room, room.room);
  assert.equal(b.room, room.room);
  await record(name, [a, b]);
}

async function fireAndReload(host, guest, room) {
  await host.evaluate(() => {
    GH.debug.ctx.hud.menus._act('online-drag');
    const { player } = GH.debug, peer = qa.actors().actors[0];
    const aim = new GH.three.Vector3(peer.x, peer.y + 1.1, peer.z).sub(player.eye).normalize();
    player.yaw = Math.atan2(-aim.x, -aim.z);
    player.pitch = Math.asin(aim.y);
  });
  await wait(host, () => GH.debug.input.enabled && qa.me.cooldown === 0);
  await snap(host, room.modeId + '-squad');
  const [before, other] = await both(inspect);
  const { ammo, reserve, shotAck } = before.me;
  assert.equal(ammo, 30);
  await host.evaluate(() => {
    qa.sent = [];
    const send = qa.net.send, input = GH.debug.input;
    // Release the real trigger after the first command. Forward it unchanged.
    qa.net.send = function(command) {
      if (command.type === 'shot') {
        qa.sent.push(command.shotSeq);
        input.handleMouse({ button: 0 }, false);
        this.send = send;
      }
      return send.call(this, command);
    };
    input.handleMouse({ button: 0 }, true);
  });
  await wait(host, n => qa.sent.length === 1 && qa.me.shotAck === qa.sent[0] && qa.me.ammo === n &&
    GH.debug.ctx.arsenal.slot.ammo === n && +document.querySelector('#mag').textContent === n, ammo - 1);
  await wait(guest, ({ count, id }) => qa.actors().shots === count + 1 &&
    qa.events.some(e => e.type === 'shot' && e.id === id), { count: other.actors.shots, id: room.host });
  const [shot, seen] = await both(inspect);
  assert.equal(shot.me.shotAck, shotAck + 1);
  assert.equal(shot.me.reserve, reserve);
  assert.equal(shot.weapon.shots, before.weapon.shots + 1);
  assert.equal(shot.actors.shots, before.actors.shots);
  assert.equal(seen.me.hp, other.me.hp);
  assert.equal(seen.weapon.shots, other.weapon.shots);
  await host.keyboard.press('r');
  await Promise.all([
    wait(host, () => qa.me.reload > 0 && GH.debug.ctx.arsenal.state === 'reload' && qa.weapon().active),
    wait(guest, () => qa.actors().actors[0].reloading && qa.actors().actors[0].visible),
  ]);
  await wait(host, n => qa.me.ammo === n && !qa.me.reload && GH.debug.ctx.arsenal.state === 'ready', ammo);
  await wait(guest, () => !qa.actors().actors[0].reloading);
  // Wave-one melee can leave a crate at the host's feet. At the cap it
  // remains untouched until the tick *after* a reload creates room for it.
  // Require independent evidence of a pickup, never accept a free refill.
  const crates = reserve === 150 ? shot.nearbyAmmo : [];
  if (crates.length) {
    await wait(host, ({ crates, score }) => qa.me.score === score + 25 && qa.me.reserve === 150 &&
      crates.some(pos => !qa.coop.supplies?.some(item => item.kind === 'ammo' &&
        item.pos.every((v, i) => v === pos[i]))), { crates, score: shot.me.score });
  }
  const full = await standing(host);
  assert.equal(full.me.reserve, reserve - 1 + (crates.length ? 1 : 0));
  if (crates.length) {
    assert.equal(full.me.score - shot.me.score, 25);
    assert.equal(full.nearbyAmmo.length, crates.length - 1);
  }
  assert.equal(full.weapon.shots, shot.weapon.shots);
  await record(room.modeId + '-confirmed-fire-and-reload', { ammo: [ammo, shot.me.ammo, full.me.ammo],
    reserve: [reserve, full.me.reserve], ack: shot.me.shotAck, remoteShots: seen.actors.shots,
    nearbyAmmo: [shot.nearbyAmmo.length, full.nearbyAmmo.length], scoreDelta: full.me.score - shot.me.score });
}

async function down(host, guest, room, id) {
  // Approach a real infected even when it arrived on the opposite
  // side of the protected host. Stay within rescue range.
  await guest.evaluate(() => GH.debug.ctx.hud.menus._act('online-drag'));
  await wait(guest, () => GH.debug.input.enabled);
  await guest.evaluate(() => { qa.events = []; qa.contact = null; });
  await control(room, id);
  try {
    await wait(guest, waitForKnockdown, room.host, 35000);
  } finally { await guest.evaluate(() => qa.walk(false)); }
  await wait(host, () => qa.coop?.self.interaction === '救援队友' && !qa.actors().actors[0].alive);
  const s = await inspect(guest);
  assert.equal(s.watching, false);
  assert.deepEqual(s.startOverlay, []);
  assert.deepEqual(s.suits, [{ palette: 0, visible: true }]);
  assert.equal(s.me.hp, 0);
  return s;
}

async function spectator(guest, room, late) {
  await wait(guest, late => {
    const peer = qa.actors()?.actors[0];
    return !qa.me.alive && qa.watching() && !qa.weapon()?.active && peer?.alive && !peer.visible &&
      (late ? qa.coop?.self.spectator : qa.coop?.self.down === 0 && qa.me.deaths > 0) &&
      document.querySelector('.gh-spectate-controls')?.checkVisibility();
  }, late, late ? 20000 : 55000);
  // Follow the same living teammate across several frames. A transient mask
  // or a hidden status widget alone cannot satisfy the camera assertions.
  const frames = await guest.evaluate(() => qa.actors().frames);
  await wait(guest, n => qa.actors().frames >= n + 6, frames);
  const s = await inspect(guest);
  const peer = s.actors.actors[0];
  assert.deepEqual([s.watching, s.weapon.active, s.native, s.me.alive, s.local.alive], [true, false, 0, false, false]);
  assert.deepEqual(s.suits, [{ palette: 0, visible: false }]);
  assert.deepEqual([s.actors.actors.length, peer.id, peer.alive, peer.visible], [1, room.host, true, false]);
  assert.equal(s.follow, '观战 · ' + room.players.find(p => p.id === room.host).name);
  assert.deepEqual(s.startOverlay, []);
  assert.equal(s.status, late ? '等待下一波入场' : '等待下一波复活');
  assert.ok(Math.hypot(s.camera[0] - peer.x, s.camera[1] - peer.y - 1.62, s.camera[2] - peer.z) < .03);
  await snap(guest, room.modeId + '-spectate');
  await record(room.modeId + (late ? '-late-spectator' : '-death-spectator'), s);
}

async function rescue(host, guest, room, id) {
  await record('infected-knockdown', await down(host, guest, room, id));
  await snap(guest, 'cordon-down');
  await host.keyboard.press('h');
  await wait(host, () => qa.coop?.self.acting === '救援队友');
  await wait(guest, () => qa.events.some(e => e.type === 'spawn' && e.id === qa.net.id) &&
    qa.me.alive && qa.me.hp === 40 && qa.coop.self.down === 0);
  await control(room);
  await squad('rescue-revives-original-peer', room, id);
  await snap(guest, 'cordon-revived');
  await down(host, guest, room, id);
  await spectator(guest, room, false);
}

// Exercise the actual wave transition. The fixture does not touch the wave,
// infected, seat allocation or respawn. Drive the native melee contact hook
// only against nearby infected received through normal WebRTC snapshots.
async function clearWave(host, guest, room, id) {
  await host.waitForFunction(() => {
    if (qa.coop.wave > 1) return true;
    const { player, ctx } = GH.debug;
    let target, distance = 2.1;
    for (const z of qa.snapshot.zombies || []) {
      const delta = new GH.three.Vector3(z.x, z.y + 1.1, z.z).sub(player.eye);
      if (delta.length() < distance) {
        distance = delta.length();
        target = delta;
      }
    }
    if (target) ctx.combat.melee(player, player.eye, target.normalize());
    return false;
  }, null, { polling: 690, timeout: 90000 });
  await wait(guest, () => qa.coop.wave > 1 && !qa.coop.self.spectator && qa.me.alive);
  await control(room);
  const kills = await host.evaluate(() => qa.events.filter(e => e.type === 'zombie-hit' && e.kill && e.attacker === qa.net.id).length);
  assert.ok(kills > 0);
  await squad('late-join-restored-in-wave-two', room, id);
  await snap(guest, 'cordon-relay-wave-two');
}

async function finish(room) {
  await control(room, 0, 'timeout');
  await both(p => wait(p, () => GH.G.state === 'over' && GH.debug.ctx.hud.menus.page === 'end' &&
    qa.room.phase === 'over' && !qa.watching(), null, 45000));
  const summary = await both(p => p.evaluate(() => document.querySelector('#pg-end .coop-end-summary')?.textContent));
  assert.ok(summary.every(text => text?.includes('超时')));
  if (room.modeId === 'cordon') assert.ok(summary[0].includes('救援 1'));
  await snap(pages[0], room.modeId + '-end');
  await both(async p => {
    await click(p, '#pg-end [data-act=again]');
    await wait(p, id => GH.debug.ctx.hud.menus.page === 'online' && qa.room.room === id &&
      !document.querySelector('#online-room').hidden && !document.querySelector('#online-result').hidden, room.room);
  });
  await record(room.modeId + '-original-room', summary);
}
async function leave(p) {
  await click(p, '#online-leave');
  await wait(p, () => !document.body.classList.contains('online-session') && GH.debug.ctx.hud.menus.page === 'main');
  assert.deepEqual(await p.evaluate(() => {
    const { gfx } = GH.debug;
    return [qa.weapon(), qa.actors(), qa.native(), qa.watching(), gfx.vmPass.scene === gfx.vmScene,
      gfx.vmPass.camera === gfx.vmCamera, !!gfx.scene.getObjectByName('online-actors'),
      !!gfx.scene.getObjectByName('cordon-infected'),
      document.querySelectorAll('.gh-online-optic,.gh-spectate-controls,.coop-marker,body.cordon-session,body.coop-session').length];
  }), [null, null, 0, false, true, true, false, false, 0]);
}

async function endless(host, guest, room) {
  const guestID = await join(guest, room);
  await startRoom(host);
  await both(live);
  await control(room);
  await squad('cordon-first-person-and-blue-only', room, guestID);
  await fireAndReload(host, guest, room);
  await rescue(host, guest, room, guestID);
}

// Optional drill. Walk to a real drop with ordinary player movement. Neither
// the inventory nor the drops are written by the test controller.
async function reloadOnCrate(host, guest, room) {
  await host.evaluate(() => GH.debug.ctx.hud.menus._act('online-drag'));
  await wait(host, () => GH.debug.input.enabled && qa.me.alive);
  try {
    await host.waitForFunction(() => {
      const me = qa.me;
      let target, best = Infinity;
      for (const { kind, pos: [x, y, z] } of qa.coop.supplies || []) {
        const d = Math.hypot(x - me.x, z - me.z);
        if (kind === 'ammo' && Math.abs(y - me.y) < 1.3 && d < best) {
          target = [x, z];
          best = d;
        }
      }
      if (!target) { qa.walk(false); return false; }
      if (best < .65 && me.reserve === 150) return true;
      qa.look(Math.atan2(me.x - target[0], me.z - target[1]), 0);
      qa.walk(true);
      return false;
    }, null, { polling: 45, timeout: 18000 });
  } finally {
    await host.evaluate(() => qa.walk(false));
  }
  await wait(host, () => Math.hypot(qa.me.vx, qa.me.vz) < .02);
  const start = await inspect(host);
  assert.equal(start.me.reserve, 150);
  assert.ok(start.nearbyAmmo.length);
  // At most one crate can be consumed per single-round reload. A final
  // reload on the empty floor must deduct exactly one round as usual.
  for (let i = 0; i <= start.nearbyAmmo.length; ++i) {
    await fireAndReload(host, guest, room);
    const now = await inspect(host);
    assert.equal(now.me.reserve, i < start.nearbyAmmo.length ? 150 : 149);
  }
}

async function relay(host, guest, room) {
  await startRoom(host);
  await live(host);
  await control(room);
  await wait(host, () => qa.coop?.relay && qa.coop.alive > 0 && qa.snapshot.zombies?.length &&
    qa.weapon()?.active && qa.actors()?.actors.length === 0);
  const lateID = await join(guest, room);
  await live(guest);
  await spectator(guest, room, true);
  await clearWave(host, guest, room, lateID);
  if (pickup) await reloadOnCrate(host, guest, room);
  else await fireAndReload(host, guest, room);
}

try {
  const host = await open('C'), guest = await open('D');
  let previous;
  for (const mode of modes) {
    const room = await create(host, mode);
    assert.notEqual(room.room, previous);
    previous = room.room;
    if (mode === 'cordon') await endless(host, guest, room);
    else await relay(host, guest, room);
    await finish(room);
    await leave(guest);
    await leave(host);
    await record(mode + '-menu-cleanup');
  }
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  report.ok = true;
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async (p, index) => {
    const diagnostics = await readRoomDiagnostics(p);
    const state = await inspect(p).catch(String);
    await snap(p, 'failure-' + index).catch(() => {});
    return { ...diagnostics, state };
  });
  throw error;
} finally {
  // Send leave before closing so failed tests do not retain UID reservations.
  await both(p => p.evaluate(() => {
    if (document.body.classList.contains('online-session')) GH.debug.ctx.hud.menus._act('online-leave');
  }).catch(() => {}));
  await browser.close();
  await save();
}
