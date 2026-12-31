// Run after starting tools/qa-local on loopback. All identities, saves and
// shots belong to disposable test clients. Never use a production origin.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { configureGraphics, waitForMenu, startRoom, readRoomDiagnostics } from './browser.mjs';

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const base = 'http://127.0.0.1:18095';
const out = '.local/p5-accept';
const map = process.env.SINGLE_MAP || 'killhouse';
const report = { map, checks: [], blocked: [], errors: [] };
const actorsURL = base + '/?actors=standalone&transport=webrtc';
const pages = [];
const step = name => { report.checks.push(name); console.log(name); };
const wait = (p, fn, arg, timeout = 15000) => p.waitForFunction(fn, arg, { timeout, polling: 50 });
const snap = (p, name) => p.screenshot({ path: out + '/' + name + '.jpg', quality: 86 });
const stats = p => p.evaluate(() => qa.stats());
const room = p => p.evaluate(() => qa.room);
const both = fn => Promise.all(pages.map(fn));

async function control(body) {
  const res = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', body: JSON.stringify(body), redirect: 'error',
  });
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

await mkdir(out, { recursive: true });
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
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    report.blocked.push(url.origin);
    return route.abort();
  });
  await context.routeWebSocket('**/*', socket => {
    report.blocked.push(new URL(socket.url()).origin);
    return socket.close();
  });
  const page = await context.newPage();
  pages.push(page);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', msg => {
    if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text())) report.errors.push(msg.text().slice(0, 400));
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(label => {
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
    // Only the local QA server's direct WebRTC connection is allowed.
    window.WebTransport = undefined;
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        if (config?.iceServers?.length) throw Error('This test requires empty ICE servers');
        super(config);
      }
    };
    const qa = window.qa = {
      events: [], stats: () => document.querySelector('#online-room').actorStats?.() ?? null,
      groups: () => GH.debug.gfx.scene.children.filter(node => node.name === 'online-actors'),
    };
    const dispatch = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function(event) {
      const e = event.detail;
      if (event.type === 'event' && e?.type) {
        if (e.type === 'welcome') qa.net = this;
        if (e.type === 'room') qa.room = e;
        if (['shot', 'damage', 'kill', 'spawn', 'round-start', 'error'].includes(e.type)) qa.events.push(e);
      } else if (event.type === 'snapshot' && this === qa.net) {
        qa.me = e.players.find(p => p.id === this.id);
      }
      return dispatch.call(this, event);
    };
  }, label);
  await navigate(page, actorsURL);
  return page;
}

async function navigate(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(page);
  await page.evaluate(() => {
    const { botCtx } = GH.debug.ctx;
    const create = botCtx.createCharacter;
    const roots = [];
    botCtx.createCharacter = function(...args) {
      const rig = create.apply(this, args);
      roots.push(rig.root);
      return rig;
    };
    qa.native = () => roots.filter(root => root.parent === botCtx.scene).length;
  });
}

async function lobby(p) {
  await p.evaluate(() => {
    qa.room = null;
    qa.events = [];
    GH.debug.ctx.hud.menus._act('online');
  });
  await wait(p, () => GH.debug.ctx.hud.menus.page === 'online');
}
async function create(p) {
  await lobby(p);
  await p.locator('#online-map [data-map="' + map + '"]').click();
  await p.locator('#online-create').click();
  await wait(p, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-room').hidden &&
    !document.querySelector('#online-next').disabled && document.querySelector('#match-loading').hidden, null, 90000);
  const r = await room(p);
  assert.equal(r.mapId, map);
  assert.equal(r.modeId, 'tdm');
  assert.equal(r.clientScene, 'gltf');
  return r.room;
}
async function join(p, id) {
  await lobby(p);
  await p.locator('#online-list button[data-act="online-room:' + id + '"][data-joinable="true"]').click();
  await wait(p, id => qa.room?.room === id && document.querySelector('#match-loading').hidden, id, 90000);
}
async function live(p) {
  await wait(p, () => GH.G.state === 'playing' && GH.debug.match.state === 'live' &&
    document.querySelector('#match-loading').hidden && GH.debug.match.actors.length === 10, null, 90000);
  assert.equal(await p.evaluate(() => GH.debug.network.transport), 'webrtc');
}
async function leave(p) {
  await p.evaluate(() => GH.debug.ctx.hud.menus._act('online-leave'));
  await wait(p, () => !document.body.classList.contains('online-session') && GH.debug.ctx.hud.menus.page === 'main');
  assert.deepEqual(await p.evaluate(() => [qa.stats(), qa.groups().length, qa.native()]), [null, 0, 0]);
}

async function checkRoster(p, roster) {
  await wait(p, () => qa.stats()?.actors.length === 9 && qa.stats().frames > 1);
  const view = await p.evaluate(() => {
    const groups = qa.groups();
    // Inspect the suits assigned by the renderer, including off-camera
    // teammates that haven't had a shader compiled yet.
    const palettes = groups.flatMap(group => group.children.flatMap(node => {
      const body = node.getObjectByName('body');
      if (!body?.isSkinnedMesh) return [];
      const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
      body.material.onBeforeCompile(shader);
      return [shader.uniforms.opposition.value];
    }));
    return { id: qa.net.id, team: GH.debug.player.team, groups: groups.length, palettes, ...qa.stats() };
  });
  assert.equal(view.groups, 1);
  assert.equal(await p.evaluate(() => qa.native()), 0);
  assert.equal(view.disposed, false);
  assert.deepEqual(view.failed, []);
  assert.equal(view.team, roster.find(p => p.id === view.id).team);
  const remotes = roster.filter(player => player.id !== view.id);
  assert.deepEqual(view.actors.map(a => a.id).sort(), remotes.map(a => a.id).sort());
  assert.deepEqual(view.palettes, view.actors.map(a => a.palette));
  assert.equal(view.palettes.filter(value => value === 0).length, 4);
  for (const actor of view.actors) {
    assert.equal(actor.team, remotes.find(p => p.id === actor.id).team);
    assert.equal(actor.palette, Number(actor.team !== view.team));
    if (actor.alive) assert.ok(actor.visible && actor.weapon === actor.requestedWeapon);
  }
  return view;
}

async function respawn(roster) {
  const bots = roster.filter(p => p.bot).map(p => p.id);
  const kill = await wait(pages[0], ids => qa.events.find(e => e.type === 'kill' && ids.includes(e.killer) &&
    ids.includes(e.victim) && qa.stats().actors.some(a => a.id === e.victim && !a.alive)),
    bots, 90000).then(handle => handle.jsonValue());
  assert.notEqual(roster.find(p => p.id === kill.killer).team, roster.find(p => p.id === kill.victim).team);
  await both(p => wait(p, k => qa.events.some(e => e.type === 'kill' && e.killer === k.killer &&
    e.victim === k.victim && String(e.scores) === String(k.scores)) &&
    qa.stats().actors.some(a => a.id === k.victim && !a.alive), kill));
  await both(p => wait(p, id => {
    const killed = qa.events.findLastIndex(e => e.type === 'kill' && e.victim === id);
    return qa.events.slice(killed + 1).some(e => e.type === 'spawn' && e.id === id) &&
      qa.stats().actors.some(a => a.id === id && a.visible && a.alive);
  }, kill.victim));
  return { killer: kill.killer, respawned: kill.victim, scores: kill.scores };
}

async function duel(host, guest, Room, Host, Guest) {
  // The existing local fixture clears bots and sets a 4 m unobstructed line.
  const spots = await control({ Room, Host, Guest, Ammo: 20, Weapon: 0 });
  await both(p => wait(p, () => qa.me?.hp === 5000 && qa.me.ammo === 20 && GH.debug.ctx.arsenal.state === 'ready' &&
    qa.stats().actors.filter(a => a.alive).length === 1));
  await both((p, i) => p.evaluate(target => {
    const { player, ctx } = GH.debug;
    ctx.hud.menus._act('online-drag');
    const aim = new GH.three.Vector3(target.X, target.Y + 1.15, target.Z).sub(player.eye).normalize();
    player.yaw = Math.atan2(-aim.x, -aim.z);
    player.pitch = Math.asin(aim.y);
  }, i ? spots.host : spots.guest));
  await both(p => wait(p, () => GH.debug.input.enabled && qa.stats().actors.every(a => a.alive || !a.visible)));
  await snap(host, 'host-rifle');
  await snap(guest, 'guest-rifle');
  const initial = await both(stats);

  await guest.evaluate(id => {
    qa.events = [];
    qa.flashes = 0;
    qa.traces = 0;
    const fx = GH.debug.ctx.fx;
    const tracer = fx.tracer;
    fx.tracer = function(...args) { qa.traces++; return tracer.apply(this, args); };
    let previous = false;
    qa.watch = true;
    requestAnimationFrame(function sample() {
      if (!qa.watch) return;
      const visible = qa.stats()?.actors.find(a => a.id === id)?.muzzle;
      if (visible && !previous) qa.flashes++;
      previous = visible;
      requestAnimationFrame(sample);
    });
  }, Host);
  await host.evaluate(() => {
    const { ctx, input } = GH.debug;
    qa.events = [];
    qa.markers = 0;
    qa.sent = [];
    for (const name of ['hmBody', 'hmHead', 'hmKill']) {
      const anim = ctx.hud.a[name], play = anim.play;
      anim.play = function(...args) {
        if (this.effect.target.checkVisibility()) qa.markers++;
        return play.apply(this, args);
      };
    }
    // Release the trigger on the first native command. Neither outgoing
    // commands nor the incoming snapshots or confirmations are modified.
    const held = input.held, send = qa.net.send;
    input.held = function(key) { return key === 'Mouse0' ? qa.fire : held.call(this, key); };
    qa.net.send = function(command) {
      if (command.type === 'shot') {
        qa.sent.push(command.shotSeq);
        qa.fire = false;
      }
      return send.call(this, command);
    };
    qa.fire = true;
  });
  await wait(host, () => qa.sent.length && qa.me.shotAck === qa.sent[0] && qa.me.ammo === 19 &&
    GH.debug.ctx.arsenal.slot.ammo === 19 && qa.markers);
  await wait(guest, () => qa.flashes && qa.traces && qa.me.hp < 5000);
  const [shooter, viewer] = await both(p => p.evaluate(() => {
    qa.watch = false;
    return { shots: qa.stats().shots, flashes: qa.flashes, traces: qa.traces, markers: qa.markers, sent: qa.sent,
      ammo: qa.me.ammo, hp: qa.me.hp, ack: qa.me.shotAck, damage: qa.events.filter(e => e.type === 'damage'),
      remoteShots: qa.events.filter(e => e.type === 'shot').map(e => e.id) };
  }));
  assert.equal(shooter.sent.length, 1);
  assert.ok(shooter.ack > 0);
  assert.equal(shooter.markers, 1);
  assert.equal(shooter.damage.length, 1);
  assert.equal(shooter.damage[0].attacker, Host);
  assert.equal(shooter.damage[0].id, Guest);
  assert.deepEqual(viewer.damage, shooter.damage);
  assert.equal(viewer.hp, Math.ceil(shooter.damage[0].hp));
  assert.deepEqual(viewer.remoteShots, [Host]);
  assert.equal(shooter.shots, initial[0].shots);
  assert.equal(viewer.shots, initial[1].shots + 1);
  assert.equal(viewer.flashes, 1);
  assert.equal(viewer.traces, 1);
  report.shot = { shooter, viewer };
  step('One confirmed hit, one marker, one remote flash and tracer, no local replay');

  await host.keyboard.press('r');
  await wait(guest, id => qa.stats().actors.some(a => a.id === id && a.reloading), Host);
  await wait(host, () => qa.me.ammo === 30 && GH.debug.ctx.arsenal.state === 'ready');
  for (const [key, weapon] of [['2', 'pistol'], ['1', 'ar']]) {
    await host.keyboard.press(key);
    await wait(host, id => qa.me.weapon === id && GH.debug.ctx.arsenal.slot.def.id === id &&
      GH.debug.ctx.arsenal.state === 'ready', weapon);
    await wait(guest, ({ Host, weapon }) => qa.stats().actors.some(a => a.id === Host &&
      a.requestedWeapon === weapon && a.weapon === weapon && !a.reloading && a.visible), { Host, weapon });
    if (weapon === 'pistol') await snap(guest, 'guest-pistol');
  }
  const final = await stats(guest);
  assert.deepEqual(final.failed, []);
  assert.ok(final.models.includes('pistol'));
  report.models = final.models;
  step('Remote reload and rifle → pistol → rifle through keyboard input');
}

try {
  const catalog = await (await fetch(base + '/api/catalog', { redirect: 'error' })).json();
  assert.ok(catalog.maps.some(m => m.id === map && m.modes.includes('tdm')), 'Unknown TDM map');
  const host = await open('A'), guest = await open('B');
  const first = await create(host);
  await join(guest, first);
  await startRoom(host);
  await both(live);
  const roster = (await room(host)).players;
  assert.equal(roster.filter(p => p.bot).length, 8);
  report.views = await both(p => checkRoster(p, roster));
  const [a, b] = report.views;
  assert.notEqual(a.team, b.team);
  assert.deepEqual(roster.filter(p => !p.bot).map(p => p.id).sort(), [a.id, b.id].sort());
  step('Two WebRTC players and eight bots, nine remote suits per client, four blue and five red');
  report.bot = await respawn(roster);
  step('Same bot kill, score and visible respawn on both clients');
  await duel(host, guest, first, a.id, b.id);
  await control({ Room: first, Action: 'end' });
  await both(p => wait(p, () => GH.G.state === 'over' && GH.debug.ctx.hud.menus.page === 'end', null, 45000));
  await leave(guest);
  await leave(host);
  step('Both results screens and full cleanup');

  await navigate(guest, base + '/?transport=webrtc');
  const second = await create(host);
  assert.notEqual(second, first);
  await startRoom(host);
  await live(host);
  const soloRoster = (await room(host)).players;
  assert.equal(soloRoster.filter(p => p.bot).length, 9);
  await checkRoster(host, soloRoster);
  await join(guest, second);
  await live(guest);
  await wait(host, () => qa.room.players.filter(p => p.bot).length === 8 &&
    qa.stats()?.actors.some(a => qa.room.players.some(p => !p.bot && p.id === a.id)));
  const updated = (await room(host)).players;
  report.rejoin = await checkRoster(host, updated);
  await wait(guest, () => qa.native() === 9);
  assert.deepEqual(await guest.evaluate(() => [qa.stats(), qa.groups().length]), [null, 0]);
  assert.equal((await room(guest)).room, second);
  await snap(guest, 'default-late-join');
  await leave(guest);
  await leave(host);
  step('Fresh room, live seat replacement by a default-renderer client, both clients cleaned up');
  assert.deepEqual(report.errors, []);
  report.ok = true;
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async (p, index) => {
    const diagnostics = await readRoomDiagnostics(p);
    const state = await p.evaluate(() => ({ stats: qa.stats(), native: qa.native(), me: qa.me,
      sent: qa.sent, markers: qa.markers, flashes: qa.flashes, traces: qa.traces,
      enabled: GH.debug.input.enabled, arsenal: GH.debug.ctx.arsenal.state })).catch(String);
    await snap(p, 'failure-' + index).catch(() => {});
    return { ...diagnostics, state };
  });
  throw error;
} finally {
  await browser.close();
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2));
}
