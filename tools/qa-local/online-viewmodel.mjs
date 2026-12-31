// Local QA server only. Run from the project root with Playwright as in
// tools/qa-local/README.md. Optional positional arguments select primaries.
// Example: node tools/qa-local/online-viewmodel.mjs ar m200 --context
// Short two-player slide, melee, rifle and pistol run: node tools/qa-local/online-viewmodel.mjs --actions
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { configureGraphics, waitForMenu, startRoom, readRoomDiagnostics } from './browser.mjs';
import { standalonePreset } from '../../client/weapon-presets.js';
import { WEAPON_IDS, WEAPON_BY_ID } from '../../client/weapon-catalog.js';

const base = 'http://127.0.0.1:18095';
const url = base + '/?online=standalone&transport=webrtc';
const parts = {
  ar: { optic: 'reflex' },
  smg: { optic: 'holo', magazine: 'ext', camo: 'tigerstripe' },
  scar: { optic: 'scarholo', magazine: 'scar30', camo: 'gold' },
  m200: { optic: 'm200long', magazine: 'm200ext' },
  rpk: { optic: 'rpkprism', magazine: 'rpk75' },
  shotgun: { magazine: 'ext', muzzle: 'choke', underbarrel: 'laser' },
  acr: { optic: 'acrreflex', magazine: 'acr45' },
  vector: { optic: 'vecholo', magazine: 'vec40' },
  mk14: { optic: 'mk14scope', magazine: 'mk1430' },
  pistol: { optic: 'reflex', magazine: 'ext' },
};
assert.deepEqual(Object.keys(parts).sort(), [...WEAPON_IDS].sort());
const presets = Object.fromEntries(WEAPON_IDS.map(id => [id, standalonePreset(id, parts[id])]));
const args = process.argv.slice(2), recover = args.includes('--context');
const actions = args.includes('--actions');
const requested = args.filter(arg => arg !== '--context' && arg !== '--actions');
const primaries = requested.length ? requested : actions ? ['ar'] : Object.keys(parts).filter(id => id !== 'pistol');
if (actions) assert.deepEqual(primaries, ['ar'], '--actions uses the two-player rifle room');
for (const id of primaries) assert.equal(WEAPON_BY_ID[id]?.slot, 'primary');
assert.equal(new Set(primaries).size, primaries.length, 'Select each primary only once');
const out = '.local/p5-viewcheck/run-' + Date.now();
const report = { url, primaries, recover, actions, started: new Date(), checks: [], errors: [], blocked: [] };
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2));
const wait = (p, fn, arg, timeout = 14000) => p.waitForFunction(fn, arg, { timeout, polling: 35 });
const snap = (p, name) => p.screenshot({ path: out + '/' + name + '.jpg', quality: 91, timeout: 12000 });
const click = (p, selector) => p.locator(selector).first().click({ timeout: 8500 });
const pages = new Set();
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

async function open(label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    if (target.origin === base) return route.continue();
    report.blocked.push(target.origin);
    return route.abort();
  });
  await context.routeWebSocket('**/*', socket => {
    report.blocked.push(new URL(socket.url()).origin);
    return socket.close();
  });
  const p = await context.newPage();
  pages.add(p);
  p.on('pageerror', error => report.errors.push(String(error.stack)));
  p.on('console', msg => {
    if (msg.type() === 'error' || /WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text()))
      report.errors.push(msg.text().slice(0, 400));
  });
  await p.addInitScript(configureGraphics);
  await p.addInitScript(({ label, ids }) => {
    // Disposable in-memory growth only. The same weapon/part gates used by
    // the lobby must still approve every selection.
    const growth = { xp: 480000, matches: 410, wins: 195, kills: 400 * ids.length, allAttachmentsUnlocked: false,
      weapons: Object.fromEntries(ids.map(id => [id, [400, 100, 240, 160, 90, 75]])) };
    const cloud = { gh_growth_v1_seed: JSON.stringify({ v: 1, p: growth }) };
    Object.defineProperty(document, 'referrer', { get: () => 'https://www.bilibili.com/toy/golden-hour/index.html' });
    window.toy = {
      isSupport: async () => true,
      getUserProfile: async () => ({ nickname: 'QA-' + label, toyOpenId: 'toid_v1_k01_' + label.repeat(44) }),
      getCloudStorage: async () => structuredClone(cloud),
      setCloudStorage: async value => { Object.assign(cloud, value); },
      getMyRank: async () => ({ ranked: false }), submitScore: async () => {}, getRankList: async () => [],
      getAuthorRelation: async () => ({ status: 'ok', data: { isFollowing: true, isAuthor: false } }),
      getVideoUserActions: async () => ({ status: 'ok', items: [{ bvid: 'BV1drWB6wEyr', aid: 117609609626997,
        status: 'ok', liked: true, coinCount: 1, favorited: true }] }), navigate: async () => {},
    };
    window.WebTransport = undefined;
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        if (config?.iceServers?.length) throw Error('Only direct local WebRTC is allowed');
        super(config);
      }
    };
    const el = s => document.querySelector(s);
    const qa = window.qa = {
      events: [], sent: [], markers: 0,
      stats: () => el('#online-room')?.weaponStats?.() ?? null,
      actors: () => el('#online-room')?.actorStats?.() ?? null,
      sample() {
        const { gfx, player, ctx } = GH.debug;
        const { vmPass: pass, vmScene, vmCamera } = gfx;
        const { slot, state, clipName } = ctx.arsenal;
        const { weapon, ammo, reserve, shotAck, hp, reload } = qa.me || {};
        const stats = qa.stats(), actors = qa.actors();
        const model = stats?.id === 'ar' ? 'carbine' : stats?.id;
        const optic = el('.gh-online-optic'), scope = el('#m200-scope');
        const nearest = actors?.actors.filter(a => a.visible).map(a => ({ id: a.id, alive: a.alive,
          distance: Math.hypot(a.x - player.eye.x, a.z - player.eye.z) })).sort((a, b) => a.distance - b.distance)[0];
        const visible = node => !!node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        const rect = optic?.getBoundingClientRect();
        return {
          stats, state, clipName, ads: player.adsK, quality: gfx.quality, fov: gfx.camera.fov,
          server: { weapon, ammo, reserve, shotAck, hp, reload },
          local: { weapon: slot?.def.id, ammo: slot?.ammo, reserve: slot?.reserve },
          hud: { ammo: el('#mag').textContent, reserve: el('#res').textContent, name: el('#wname').textContent,
            optics: document.querySelectorAll('.gh-online-optic').length,
            optic: visible(optic) ? optic.dataset.kind : null, visible: visible(optic),
            cross: visible(el('#cross')),
            offset: visible(optic) ? [rect.x + (rect.width - innerWidth) / 2, rect.y + (rect.height - innerHeight) / 2] : null,
            scope: visible(scope) ? scope.dataset.optic : null },
          pass: { nativeScene: pass.scene === vmScene, nativeCamera: pass.camera === vmCamera,
            enabled: pass.enabled, visible: pass.scene.visible, blur: !!gfx.vmBlurPass?.enabled,
            scene: pass.scene.uuid, environment: pass.scene.environment === gfx.scene.environment,
            meshes: [model, 'support-hand', 'trigger-hand'].filter(k => k && pass.scene.getObjectByName(k)?.isMesh) },
          actors: actors && { nearest, count: actors.actors.length, failed: actors.failed, shots: actors.shots },
        };
      },
    };
    const dispatch = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function(event) {
      const e = event.detail;
      if (event.type === 'event' && e?.type) {
        if (e.type === 'welcome') { qa.net = this; qa.specs = e.weapons; }
        if (e.type === 'room') qa.room = e;
        if (['room', 'damage', 'shot', 'error'].includes(e.type)) qa.events.push(e);
      } else if (event.type === 'snapshot' && qa.net === this) {
        qa.me = e.players.find(player => player.id === this.id);
      }
      return dispatch.call(this, event);
    };
  }, { label, ids: WEAPON_IDS });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(p);
  assert.equal(p.url(), url);
  await click(p, '#pg-main [data-act=toy-profile-action]');
  await wait(p, () => document.querySelector('[data-toy-save-state]')?.textContent === '成长云档已同步' &&
    GHWeaponChallenges.canEquipWeapon('mk14'));
  assert.equal(await p.evaluate(() => GHProgress.readProfile().allAttachmentsUnlocked), false);
  return p;
}

async function bench(p, ids) {
  await click(p, '#loadcard');
  for (const id of ids) {
    await click(p, '#gs-tabs [data-w=' + id + ']');
    await click(p, '#pg-gunsmith [data-m=att]');
    for (const [slot, part] of Object.entries(parts[id])) {
      const paint = slot === 'camo';
      await click(p, paint ? '#pg-gunsmith [data-m=camo]' : '#pg-gunsmith .slot[data-slot=' + slot + ']');
      await click(p, '#pg-gunsmith .' + (paint ? 'cm' : 'opt') + '[data-id=' + part + ']');
      await wait(p, ([id, key, value]) => GHProgress.readLoadout().builds[id][key] === value, [id, slot, part], 3500);
    }
    if (id !== 'pistol' && await p.evaluate(() => GHProgress.readLoadout().primary) !== id) await click(p, '#gs-equip');
    await click(p, '#pg-gunsmith [data-m=att]');
  }
  await click(p, '#pg-gunsmith .backb');
  await wait(p, id => GH.debug.ctx.hud.menus.page === 'main' && GHProgress.readLoadout().primary === id, ids.at(-1));
}

async function lobby(p) {
  await p.evaluate(() => {
    qa.events = []; qa.room = qa.me = null;
    GH.debug.ctx.hud.menus._act('online');
  });
  await wait(p, () => GH.debug.ctx.hud.menus.page === 'online');
}

async function enter(p, guest, id) {
  await lobby(p);
  await click(p, '#online-map [data-map=killhouse]');
  await click(p, '#online-create');
  await wait(p, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
    !document.querySelector('#online-room').hidden && document.querySelector('#match-loading').hidden, null, 90000);
  const { room, mapId, modeId, clientScene } = await p.evaluate(() => qa.room);
  assert.deepEqual([mapId, modeId, clientScene], ['killhouse', 'tdm', 'gltf']);
  if (guest) {
    await lobby(guest);
    await click(guest, '#online-list button[data-act="online-room:' + room + '"][data-joinable=true]');
    await wait(guest, room => qa.room?.room === room && document.querySelector('#match-loading').hidden, room, 90000);
  }
  await startRoom(p);
  await Promise.all([...pages].map(page => wait(page, () => GH.G.state === 'playing' &&
    GH.debug.match.state === 'live' && qa.me?.alive && document.querySelector('#match-loading').hidden, null, 90000)));
  // Record the magazine as issued by the actual server, before the fixture.
  const spawn = await p.evaluate(() => ({ transport: GH.debug.network.transport, host: qa.net.id,
    bot: qa.room.players.find(player => player.bot)?.id, weapon: qa.me.weapon, ammo: qa.me.ammo,
    mags: qa.specs.map(s => [s.id, s.mag]) }));
  report.checks.push({ name: id + '-spawn', room, spawn });
  const capacity = presets[id].capacity;
  assert.deepEqual([spawn.transport, spawn.weapon, spawn.ammo], ['webrtc', id, capacity]);
  for (const key of [id, 'pistol']) assert.equal(Object.fromEntries(spawn.mags)[key], presets[key].capacity);
  await p.evaluate(() => GH.debug.ctx.hud.menus._act('online-drag'));
  await ready(p, id);
  await record(p, id, id + '-natural', capacity);
  // The local QA server clears bots and places the two players 4 m apart.
  // For solo runs the guest seat is a disabled bot. Keep the issued ammo.
  const Guest = guest ? await guest.evaluate(() => qa.net.id) : spawn.bot;
  const res = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', redirect: 'error',
    body: JSON.stringify({ Room: room, Host: spawn.host, Guest, Weapon: WEAPON_BY_ID[id].wireId, Ammo: spawn.ammo }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  const target = (await res.json()).guest;
  await Promise.all([...pages].map(page => wait(page, () => qa.me?.hp === 5000 && qa.actors()?.actors.length === 9)));
  // The fixture can place the camera inside a falling bot. Record the
  // closest rig and wait for death animations before capturing the hip pose.
  const afterTeleport = await p.evaluate(() => qa.sample());
  report.checks.push({ name: id + '-teleported', ...afterTeleport });
  if (afterTeleport.actors.nearest?.distance < .65) await snap(p, id + '-teleported');
  await wait(p, alive => {
    const actors = qa.actors().actors;
    return actors.filter(a => a.alive).length === alive && actors.every(a => a.alive || !a.visible);
  }, guest ? 1 : 0);
  await p.evaluate(target => {
    const { ctx, player, input } = GH.debug;
    const aim = new GH.three.Vector3(target.X, target.Y + 1.15, target.Z).sub(player.eye).normalize();
    player.yaw = Math.atan2(-aim.x, -aim.z);
    player.pitch = Math.asin(aim.y);
    // Release the native trigger on its first command. Do not alter the
    // command, shot acceptance, incoming events, snapshots or weapon timing.
    if (qa.observed !== qa.net) {
      qa.observed = qa.net;
      const send = qa.net.send;
      qa.net.send = function(command) {
        if (command.type === 'shot') {
          qa.sent.push({ id: command.weapon, seq: command.shotSeq });
          const { yaw, pitch } = command;
          const ray = new GH.three.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
          const projected = player.eye.clone().addScaledVector(ray, 60).project(GH.debug.gfx.camera);
          qa.projection = { shot: [innerWidth * projected.x / 2, -innerHeight * projected.y / 2],
            mark: qa.sample().hud.offset };
          input.handleMouse({ button: 0 }, false);
        }
        return send.call(this, command);
      };
    }
    if (!qa.markersObserved) {
      qa.markersObserved = true;
      for (const name of ['hmBody', 'hmHead', 'hmKill']) {
        const anim = ctx.hud.a[name], play = anim.play;
        anim.play = function(...args) {
          if (this.effect.target.checkVisibility()) qa.markers++;
          return play.apply(this, args);
        };
      }
    }
  }, target);
  await ready(p, id);
  return { host: spawn.host, guest: Guest };
}

async function ready(p, id) {
  await wait(p, id => {
    const s = qa.stats(), a = GH.debug.ctx.arsenal;
    return GH.debug.input.enabled && qa.me.weapon === id && a.slot.def.id === id &&
      a.state === 'ready' && s?.id === id && s.active && s.frames > 1 &&
      +document.querySelector('#mag').textContent === qa.me.ammo;
  }, id, 20000);
}

async function record(p, id, name, ammo, picture = true) {
  const s = await p.evaluate(() => qa.sample());
  const { pass, stats, local, server, actors, hud } = s;
  report.checks.push({ name, ...s });
  if (picture) await snap(p, name);
  await save();
  console.log(name, stats?.id, stats?.reticle, 'ammo', server.ammo, local.ammo, hud.ammo, 'ack', server.shotAck);
  const q = presets[id];
  assert.ok(stats?.active && stats.frames > 1);
  assert.equal(stats.id, id);
  assert.deepEqual(stats.build, q.build);
  assert.equal(stats.reticle, s.ads > .87 && s.state !== 'reload' ? q.reticle ?? null : null);
  assert.deepEqual([stats.failed, stats.pending], [false, false]);
  assert.equal(actors.count, 9);
  assert.deepEqual(actors.failed, []);
  assert.ok(pass.enabled && !pass.nativeScene && !pass.nativeCamera && !pass.blur && pass.environment);
  assert.deepEqual(pass.meshes, [id === 'ar' ? 'carbine' : id, 'support-hand', 'trigger-hand']);
  assert.deepEqual([local.weapon, server.weapon], [id, id]);
  assert.deepEqual([local.ammo, server.ammo, Number(hud.ammo)], [ammo, ammo, ammo]);
  assert.equal(local.reserve, server.reserve);
  assert.equal(Number(hud.reserve.replace(/\D/g, '')), server.reserve);
  if (s.ads < .01 || s.ads > .99) assert.equal(pass.visible, !(id === 'm200' && s.ads > .99));
  if (s.ads < .01) assert.ok(!hud.visible && !hud.scope);
  return s;
}

async function inspectActions(p, guest, peers) {
  const start = await record(p, 'ar', 'before-actions', presets.ar.capacity, false);
  await guest.evaluate(() => { qa.events = []; });
  await p.evaluate(guest => {
    const { gfx, ctx, player } = GH.debug;
    const { scene, camera } = gfx.vmPass;
    const render = gfx.render, drawn = new Set();
    const frames = qa.frames = [], pictures = {};
    qa.events = []; qa.markers = 0;
    function track({ detail }) {
      qa.target = detail.players.find(other => other.id === guest);
      if (qa.me.sliding) qa.slid = true;
    }
    qa.net.addEventListener('snapshot', track);
    // Count actual mesh draws, including the first and last frames of
    // each animation. A model can remain in the scene without rendering.
    const meshes = ['carbine', 'support-hand', 'trigger-hand'].map(name => scene.getObjectByName(name));
    const original = meshes.map(mesh => mesh.onAfterRender);
    meshes.forEach((mesh, i) => {
      mesh.onAfterRender = function(...args) {
        drawn.add(this);
        original[i].apply(this, args);
      };
    });
    gfx.render = function(...args) {
      drawn.clear();
      const result = render.apply(this, args);
      const { state, clipT } = ctx.arsenal;
      const slide = player.mode === 'slide', melee = state === 'melee';
      const active = qa.stats()?.active && gfx.vmPass.scene === scene && gfx.vmPass.camera === camera;
      frames.push({ slide, melee, time: melee ? clipT : qa.me.slideTime, active, drawn: drawn.size });
      const name = slide && qa.me.slideTime >= .1 ? 'slide' : melee && clipT >= .185 ? 'melee' : null;
      if (name) pictures[name] ??= gfx.renderer.domElement.toDataURL('image/jpeg', .92);
      return result;
    };
    qa.stop = () => {
      gfx.render = render;
      meshes.forEach((mesh, i) => { mesh.onAfterRender = original[i]; });
      qa.net.removeEventListener('snapshot', track);
      return { frames, pictures, markers: qa.markers, hits: qa.events.filter(e => e.type === 'damage') };
    };
  }, peers.guest);
  // Hold crouch to brake inside melee range on the existing 4 m lane.
  await p.keyboard.down('Shift');
  await p.keyboard.down('w');
  await p.keyboard.down('c');
  await wait(p, () => qa.slid && qa.frames.some(f => f.slide), null, 3500);
  await p.keyboard.up('w');
  await p.keyboard.up('Shift');
  await wait(p, () => !qa.me.sliding && GH.debug.player.mode === 'normal');
  await p.keyboard.up('c');
  await wait(p, () => !qa.me.crouch && !qa.me.vx && !qa.me.vz && GH.debug.player.stance === 'stand' &&
    Math.hypot(GH.debug.player.eye.x - qa.me.x, GH.debug.player.eye.z - qa.me.z) < .04);
  const range = await p.evaluate(() => {
    const { player } = GH.debug, { x, y, z } = qa.target;
    const aim = new GH.three.Vector3(x, y + 1.1, z).sub(player.eye);
    player.yaw = Math.atan2(-aim.x, -aim.z);
    player.pitch = Math.asin(aim.y / aim.length());
    return aim.length();
  });
  assert.ok(range < 2.2, 'Slide stopped outside melee range at ' + range + ' m');
  await p.keyboard.press('v');
  await wait(p, () => qa.frames.some(f => f.melee) && GH.debug.ctx.arsenal.state === 'ready' &&
    qa.markers && qa.events.some(e => e.type === 'damage'));
  const { frames, pictures, markers, hits } = await p.evaluate(() => qa.stop());
  report.checks.push({ name: 'slide-melee', range, frames, markers, hits });
  for (const name of ['slide', 'melee']) {
    const count = frames.filter(f => f[name]).length;
    console.log(name, count, 'frames');
    assert.ok(count >= 2 && pictures[name], 'Missing ' + name + ' frames');
    await writeFile(out + '/' + name + '.jpg', Buffer.from(pictures[name].split(',')[1], 'base64'));
  }
  assert.deepEqual(frames.filter(f => !f.active || f.drawn !== 3), [], 'Lost rifle or hands during actions');
  assert.deepEqual(hits.map(e => [e.attacker, e.id, e.weapon, e.amount]), [[peers.host, peers.guest, 'melee', 150]]);
  assert.equal(markers, 1);
  await wait(guest, hp => qa.me.hp === hp && qa.events.some(e => e.type === 'damage'), hits[0].hp);
  assert.deepEqual(await guest.evaluate(() => qa.events.filter(e => e.type === 'damage')), hits);
  const after = await record(p, 'ar', 'after-actions', start.server.ammo, false);
  assert.deepEqual([after.server.shotAck, after.stats.shots], [start.server.shotAck, start.stats.shots]);
}

async function inspectGun(p, id, guest, peers) {
  const q = presets[id], mag = q.capacity;
  const first = await record(p, id, id + '-hip', mag);
  await p.evaluate(() => GH.debug.input.handleMouse({ button: 2 }, true));
  try {
    await wait(p, () => GH.debug.player.adsK > .999);
    const ads = await record(p, id, id + '-ads', mag);
    assert.ok(ads.fov < first.fov);
    assert.equal(ads.hud.scope, q.boltAction ? q.build.optic : null);
    assert.equal(ads.hud.visible, !!q.reticle);
    if (q.reticle) {
      assert.equal(ads.hud.optics, 1);
      assert.equal(ads.hud.cross, false);
      assert.equal(ads.hud.optic, q.reticle);
      assert.ok(Math.hypot(...ads.hud.offset) < 12, 'Optic outside aim area ' + ads.hud.offset);
    }
    if (guest) await guest.evaluate(() => { qa.events = []; });
    if (id === 'shotgun') await p.evaluate(async () => {
      // Observe only the current trigger, without changing its rays, aim or receipt.
      const src = [...document.querySelectorAll('link[href]')].find(l => l.href.endsWith('client/bootstrap.js'));
      const { World } = await import(new URL('simulation.js', src.href).href);
      const trace = World.prototype.raycast;
      qa.pattern = [];
      const range = qa.specs.find(s => s.id === 'shotgun').range;
      World.prototype.raycast = function(eye, dir, limit, ...args) {
        if (qa.sent.length === 1 && limit === range) qa.pattern.push([dir.x, dir.y, dir.z]);
        return trace.call(this, eye, dir, limit, ...args);
      };
      qa.stopPattern = () => { World.prototype.raycast = trace; };
    });
    // Exercise a complete automatic-weapon tap in the gap between two frames.
    // The normal suite still tests a held trigger released on the first shot.
    const quickTap = actions && id === 'ar';
    await p.evaluate(tap => {
      qa.sent = []; qa.events = []; qa.markers = 0;
      GH.debug.input.handleMouse({ button: 0 }, true);
      if (tap) GH.debug.input.handleMouse({ button: 0 }, false);
    }, quickTap);
    await wait(p, n => qa.sent.length && qa.me.shotAck === qa.sent[0].seq && qa.me.ammo === n &&
      GH.debug.ctx.arsenal.slot.ammo === n && +document.querySelector('#mag').textContent === n, mag - 1);
    const fired = await record(p, id, id + '-shot', mag - 1);
    if (quickTap) report.checks.at(-1).sameFrameTap = true;
    assert.equal(fired.server.shotAck, ads.server.shotAck + 1);
    assert.deepEqual(await p.evaluate(() => qa.sent), [{ id, seq: fired.server.shotAck }]);
    assert.equal(fired.stats.shots, ads.stats.shots + 1);
    report.checks.at(-1).projection = await p.evaluate(() => qa.projection);
    if (guest) {
      await wait(p, ({ host, guest }) => qa.markers && qa.events.some(e => e.type === 'damage' &&
        e.id === guest && e.attacker === host), peers);
      await wait(guest, host => qa.me.hp < 5000 && qa.events.some(e => e.type === 'shot' && e.id === host), peers.host);
      const pelletCount = id === 'shotgun' ? 8 : 1;
      await wait(p, n => qa.events.filter(e => e.type === 'damage').length >= n, pelletCount);
      const damage = await p.evaluate(() => qa.events.filter(e => e.type === 'damage'));
      assert.equal(damage.length, pelletCount);
      const remaining = Math.ceil(damage.at(-1).hp);
      await wait(guest, ([hp, n]) => qa.me.hp === hp && qa.events.filter(e => e.type === 'damage').length >= n,
        [remaining, pelletCount]);
      const markers = await p.evaluate(() => qa.markers);
      if (id === 'shotgun') {
        const { rays, spec } = await p.evaluate(() => {
          qa.stopPattern();
          return { rays: qa.pattern, spec: qa.specs.find(s => s.id === 'shotgun') };
        });
        assert.equal(spec.mag, 8);
        assert.equal(spec.pellets, pelletCount);
        assert.ok(Math.abs(spec.spread - .045 * .72 * .74) < 1e-10);
        assert.equal(rays.length, pelletCount);
        const errors = rays.map((ray, i) => Math.hypot(...ray.map((x, j) => x - damage[i].dir[j])));
        report.checks.at(-1).pattern = { rays, spread: spec.spread, errors };
        assert.ok(Math.max(...errors) < 1e-6, 'Displayed rays diverged from the hit directions');
        assert.ok(markers > 0);
      } else assert.equal(markers, 1);
      const remote = await guest.evaluate(() => ({ hp: qa.me.hp, damage: qa.events.filter(e => e.type === 'damage'),
        shots: qa.events.filter(e => e.type === 'shot').map(e => e.id) }));
      assert.deepEqual(remote.damage, damage);
      assert.deepEqual(remote.shots, [peers.host]);
      assert.equal(remote.hp, remaining);
      report.checks.push({ name: id + '-hit', markers, remote });
    }
  } finally {
    await p.evaluate(() => GH.debug.input.handleMouse({ button: 2 }, false));
  }
  await wait(p, bolt => {
    const a = GH.debug.ctx.arsenal;
    return GH.debug.player.adsK < .001 && a.state === 'ready' && (!bolt || a.sinceFire > 1.25);
  }, q.boltAction);
  await p.keyboard.press('r');
  await wait(p, pump => {
    const a = GH.debug.ctx.arsenal;
    return qa.me.reload > 0 && a.state === 'reload' && (pump ? a.clipName === 'reloadShell' : a.clipT / a.clipDur > .25);
  }, q.pump);
  await record(p, id, id + '-reload', mag - 1);
  await wait(p, mag => qa.me.ammo === mag && !qa.me.reload, mag);
  await ready(p, id);
  const full = await record(p, id, id + '-full', mag, false);
  assert.equal(full.server.reserve, first.server.reserve - 1);
  assert.equal(full.stats.shots, first.stats.shots + 1);
  return full.pass.scene;
}

async function rendering(p, id) {
  for (const quality of ['medium', 'low']) {
    await p.evaluate(quality => {
      const { gfx } = GH.debug;
      qa.oldPass = gfx.vmPass;
      qa.frames = qa.stats().frames;
      gfx.setQuality(quality);
    }, quality);
    await wait(p, quality => GH.debug.gfx.quality === quality && qa.stats().frames > qa.frames + 2, quality);
    await record(p, id, id + '-' + quality, presets[id].capacity);
    const released = await p.evaluate(() => {
      const { gfx } = GH.debug;
      return qa.oldPass !== gfx.vmPass && qa.oldPass.scene === gfx.vmScene && qa.oldPass.camera === gfx.vmCamera;
    });
    assert.ok(released, 'Old quality pass still references the online model');
  }
  if (!recover) return;
  await p.evaluate(async () => {
    const src = [...document.querySelectorAll('link[href]')].find(l => l.href.endsWith('client/bootstrap.js'));
    const { contextDiagnostics } = await import(new URL('webgl-context.js', src.href).href);
    const { renderer } = GH.debug.gfx;
    qa.context = () => contextDiagnostics(renderer.domElement);
    qa.ext = renderer.getContext().getExtension('WEBGL_lose_context');
    qa.ext.loseContext();
  });
  await wait(p, () => qa.context().status === 'lost' && GH.G.state === 'paused');
  const lost = await p.evaluate(() => qa.sample().pass);
  assert.ok(lost.nativeScene && lost.nativeCamera);
  await p.evaluate(() => qa.ext.restoreContext());
  await wait(p, () => qa.context().status === 'restored', null, 45000);
  await p.evaluate(() => GH.debug.ctx.hud.menus._act('online-drag'));
  await ready(p, id);
  await record(p, id, id + '-restored', presets[id].capacity);
}

async function leave(p, name) {
  await p.evaluate(() => GH.debug.ctx.hud.menus._act('online-leave'));
  await wait(p, () => !document.body.classList.contains('online-session') && GH.debug.ctx.hud.menus.page === 'main');
  const state = await p.evaluate(() => {
    const { gfx } = GH.debug;
    return { stats: qa.stats(), actors: qa.actors(), optics: document.querySelectorAll('.gh-online-optic').length,
      nativeScene: gfx.vmPass.scene === gfx.vmScene, nativeCamera: gfx.vmPass.camera === gfx.vmCamera,
      blur: gfx.vmBlurPass?.enabled, quality: gfx.quality };
  });
  report.checks.push({ name: name + '-exit', ...state });
  assert.equal(state.stats, null);
  assert.equal(state.actors, null);
  assert.equal(state.optics, 0);
  assert.ok(state.nativeScene && state.nativeCamera);
}

try {
  const host = await open('V');
  report.bundle = await host.evaluate(() => document.documentElement.dataset.bundle);
  for (const [index, id] of primaries.entries()) {
    report.testing = id;
    console.log('Testing', id);
    const other = id === 'ar' || id === 'shotgun' ? await open('W') : null;
    await bench(host, index ? [id] : ['pistol', id]);
    const peers = await enter(host, other, id);
    if (actions) await inspectActions(host, other, peers);
    const scene = await inspectGun(host, id, other, peers);
    await host.keyboard.press('2');
    await ready(host, 'pistol');
    if (!index) await inspectGun(host, 'pistol', other, peers);
    else await record(host, 'pistol', id + '-secondary', presets.pistol.capacity, false);
    await host.keyboard.press('1');
    await ready(host, id);
    const swapped = await record(host, id, id + '-primary', presets[id].capacity, false);
    assert.equal(swapped.pass.scene, scene);
    if (other) {
      await leave(other, 'guest');
      pages.delete(other);
      await other.context().close();
    }
    if (!index && (!actions || recover)) await rendering(host, id);
    await leave(host, id);
    await save();
  }
  await snap(host, 'menu');
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  delete report.testing;
  report.ok = true;
  console.log('PASS', report.checks.length, 'checks');
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await Promise.all([...pages].map(async (p, i) => {
    const room = await readRoomDiagnostics(p);
    const state = await p.evaluate(() => ({ ...qa.sample(), sent: qa.sent, markers: qa.markers,
      actions: qa.frames && { frames: qa.frames, slid: qa.slid, player: qa.me, target: qa.target },
      context: qa.context?.(), menu: GH.debug.ctx.hud.menus.page, loadout: GHProgress.readLoadout(),
      save: document.querySelector('[data-toy-save-state]')?.textContent })).catch(String);
    await snap(p, 'failure-' + i).catch(() => {});
    return { room, state };
  }));
  throw error;
} finally {
  report.finished = new Date();
  await browser.close();
  await save();
}
