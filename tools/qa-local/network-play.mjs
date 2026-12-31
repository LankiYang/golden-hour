// Local WebRTC only. Run against tools/qa-local/server.go from the project root.
// node tools/qa-local/network-play.mjs [killhouse | --map=hotel,terminal] [--mode=hardpoint] [--require-stats]
// node tools/qa-local/network-play.mjs --shotgun  (Killhouse TDM, requires private round stats)
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';
import { WEAPON_BY_ID, WEAPON_IDS } from '../../client/weapon-catalog.js';

const base = 'http://127.0.0.1:18095';
const url = base + '/?online=engine&transport=webrtc';
const out = '.local/w17/network-play-' + Date.now();
const report = { url, started: new Date(), matches: [], blocked: [], errors: [] };
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  map: { type: 'string', multiple: true }, mode: { type: 'string' }, 'require-stats': { type: 'boolean' },
  shotgun: { type: 'boolean' },
} });
const selected = [...positionals, ...(values.map ?? [])].flatMap(ids => ids.split(','));
const kit = values.shotgun ? { id: 'shotgun', magazine: 'ext', capacity: 8 } : { id: 'scar', magazine: 'scar30', capacity: 30 };
if (values.shotgun) {
  if (!selected.length) selected.push('killhouse');
  assert.ok(selected.every(id => id === 'killhouse') && (!values.mode || values.mode === 'tdm'), '--shotgun uses Killhouse TDM');
}
const modes = ['tdm', 'hardpoint'];
const pages = [], both = fn => Promise.all(pages.map(fn));
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
const wait = (page, fn, arg, timeout = 18000) => page.waitForFunction(fn, arg, { polling: 50, timeout });
const click = (page, selector, timeout = 15000) =>
  page.locator(selector)[page === pages[1] ? 'tap' : 'click']({ timeout });
const sample = page => page.evaluate(() => qa.sample());
async function photo(page, name) {
  if (name.endsWith('-end')) {
    await wait(page, () => {
      const end = document.querySelector('#pg-end[aria-busy="false"]');
      if (!end?.querySelector('.e-btns')?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const counters = [...end.querySelectorAll('[data-roll]')];
      return end.querySelector('.e-stats [data-roll]') && end.querySelector('.e-xp [data-roll]') &&
        counters.every(el => el.textContent.trim() && Number(el.textContent.replaceAll(',', '')) === Number(el.dataset.roll));
    });
  } else if (name.endsWith('-pause')) {
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      const page = document.getElementById('pg-' + GH.debug.ctx.hud.menus.page);
      const finite = page.getAnimations({ subtree: true })
        .filter(a => a.effect.getComputedTiming().endTime < 2000);
      await Promise.allSettled(finite.map(a => a.finished));
    });
  }
  const file = name + (page === pages[1] ? '-touch' : '-desktop') + '.jpg';
  await page.screenshot({ path: out + '/' + file, quality: 87, timeout: 25000 });
  return file;
}
async function control(fields) {
  const response = await fetch('http://127.0.0.1:18096/control', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ ...report.current.seats, ...fields }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

function setup({ label, ids, primary }) {
  // Only the disposable SDK has this growth history. The menus still have
  // to authorize each identity, pass the unlock gates and equip each part.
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
    setRemoteDescription(answer) {
      for (const candidate of answer.sdp.match(/^a=candidate:.+$/gm) ?? []) {
        if (candidate.split(' ')[4] !== '127.0.0.1') throw Error('Non-loopback RTC candidate');
      }
      return super.setRemoteDescription(answer);
    }
  };
  const qa = window.qa = {
    stats: () => document.querySelector('#online-room')?.matchStats?.(),
    hud: selector => document.querySelector('#training-layer .training-overlay')?.shadowRoot?.querySelector(selector),
    reset() {
      qa.markers?.disconnect();
      qa.room = qa.me = qa.peer = qa.hill = qa.opponent = qa.mag = null;
      qa.events = []; qa.commands = []; qa.ends = []; qa.hits = []; qa.displayStats = null;
      qa.before = GHProgress.readProfile().matches;
      qa.tick = qa.welcomes = 0;
    },
    sample() {
      const s = qa.stats();
      const actors = s?.remoteActors ?? s?.actors;
      const row = p => p && { id: p.id, team: p.team, weapon: p.weapon, ammo: p.ammo, reserve: p.reserve,
        ack: p.ack, shotAck: p.shotAck, hp: p.hp, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch };
      return {
        stage: s?.stage, phase: s?.phase, round: s?.round, mode: s?.mode, map: s?.map, device: s?.device,
        transport: GH.debug.network.transport, tick: s?.tick, remaining: s?.remaining, frames: s?.frames,
        triangles: s?.triangles, ads: s?.ads, weapon: s?.weaponModel, magazine: s?.magazineModel, mag: qa.mag,
        remote: Array.isArray(actors) && actors.find(a => a.id === qa.opponent), actorCount: actors?.length,
        players: s?.players?.map(p => p.id), local: row(s?.me), server: row(qa.me), peer: row(qa.peer),
        hud: { ammo: Number(qa.hud('#ammo')?.textContent), hp: Number(qa.hud('#health')?.textContent),
          touch: !!qa.hud('#touch')?.checkVisibility(), hill: qa.hud('.ghhp-name')?.textContent },
        matches: GHProgress.readProfile().matches - qa.before, ends: qa.ends, welcomes: qa.welcomes,
      };
    },
  };
  // Observe the actual connection, excluding events re-emitted by the match adapter.
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    const e = event.detail;
    if (!qa.net && event.type === 'event' && e?.type === 'welcome' && this.writer) {
      qa.net = this;
      const send = this.send;
      this.send = function(command) {
        const { type, round, weapon, shotSeq } = command;
        if (['shot', 'scene-ready', 'start', 'reload', 'equip'].includes(type))
          qa.commands.push({ type, round, weapon, shotSeq, at: performance.now() });
        return send.call(this, command);
      };
    }
    if (this === qa.net && event.type === 'snapshot') {
      qa.tick = e.tick;
      qa.me = e.players.find(p => p.id === this.id);
      qa.peer = e.players.find(p => p.id === qa.opponent);
    }
    if (this === qa.net && event.type === 'event') {
      if (e.type === 'welcome') qa.welcomes++;
      if (e.weapons) qa.mag = e.weapons.find(w => w.id === primary)?.mag;
      if (e.type === 'room') {
        qa.room = e;
        const hill = e.modeState;
        if (!qa.hill && e.phase === 'live' && e.modeId === 'hardpoint' && hill?.owner >= 0 &&
            !hill.contested && e.scores[hill.owner] > 0)
          qa.hill = { owner: hill.owner, name: hill.hillName, scores: e.scores.slice() };
      }
      if (['round-start', 'round-end', 'damage', 'kill', 'error'].includes(e.type)) qa.events.push(e);
    }
    return dispatch.call(this, event);
  };
}

async function open(browser, label, touch) {
  const page = await browser.newPage({ serviceWorkers: 'block', hasTouch: touch, isMobile: touch,
    viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 } });
  pages.push(page);
  await page.context().route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    if (origin === base) return route.continue();
    report.blocked.push(origin);
    return route.abort();
  });
  await page.context().routeWebSocket('**/*', socket => {
    report.blocked.push(new URL(socket.url()).origin);
    return socket.close();
  });
  page.on('pageerror', error => report.errors.push({ label, error: error.stack }));
  page.on('console', msg => {
    if (msg.type() === 'error' || /WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(msg.text()))
      report.errors.push({ label, error: msg.text().slice(0, 400) });
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(setup, { label, ids: WEAPON_IDS, primary: kit.id });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMenu(page);
  assert.equal(page.url(), url);
  await page.evaluate(() => {
    const { cb } = GH.debug.ctx.hud, end = cb.onMatchEnd;
    qa.renderer = GH.debug.gfx.renderer;
    cb.onMatchEnd = function(outcome, match, award) {
      qa.ends.push({ outcome, scores: match.scores.slice(), award: !!award });
      if (match.player?.stats) qa.displayStats = { ...match.player.stats };
      return end.apply(this, arguments);
    };
  });
}

async function hall(page, equip) {
  await click(page, '#pg-main [data-act=online]');
  await wait(page, id => GH.debug.ctx.hud.menus.page === 'online' && !document.querySelector('#online-create').disabled &&
    GHWeaponChallenges.canEquipWeapon(id) && document.querySelector('#online-name').textContent.startsWith('QA-'), kit.id);
  if (equip) {
    await click(page, '[data-act=online-gunsmith]');
    for (const selector of ['#gs-tabs [data-w=' + kit.id + ']', '[data-m=att]', '.slot[data-slot=magazine]',
      '.opt[data-id=' + kit.magazine + ']'])
      await click(page, '#pg-gunsmith ' + selector);
    await wait(page, ({ id, magazine }) => GHProgress.readLoadout().builds[id]?.magazine === magazine, kit);
    if (await page.evaluate(() => GHProgress.readLoadout().primary) !== kit.id) await click(page, '#gs-equip');
    await click(page, '#pg-gunsmith .backb');
    await wait(page, () => GH.debug.ctx.hud.menus.page === 'online');
  }
  assert.deepEqual(await page.evaluate(() => {
    qa.reset();
    const loadout = GHProgress.readLoadout();
    return [loadout.primary, loadout.builds[loadout.primary]?.magazine];
  }), [kit.id, kit.magazine]);
}

async function enter(item) {
  const [host, guest] = pages;
  const { map, mode } = item;
  await both(page => hall(page, report.matches.length === 0));
  await click(host, '#online-map [data-map="' + map + '"]');
  await click(host, '#online-mode-tabs [data-value="' + mode + '"]');
  await click(host, '#online-create');
  await wait(host, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-room').hidden &&
    !document.querySelector('#online-next').disabled && document.querySelector('#match-loading').hidden, null, 90000);
  const { room: Room, host: Host, mapId, modeId } = await host.evaluate(() => qa.room);
  assert.deepEqual([mapId, modeId], [map, mode]);
  await click(guest, '#online-list [data-act="online-room:' + Room + '"][data-joinable=true]', 60000);
  await wait(guest, id => qa.room?.room === id && qa.room.phase === 'lobby' && !document.querySelector('#online-room').hidden &&
    document.querySelector('#match-loading').hidden && !document.querySelector('#online-team-a').disabled, Room, 90000);
  assert.equal(await guest.locator('#online-next').isVisible(), false);
  const Guest = await guest.evaluate(() => qa.net.id);
  assert.ok(Host && Guest && Host !== Guest);
  item.seats = { Room, Host, Guest };
  await both((p, i) => p.evaluate(opponent => { qa.opponent = opponent; }, i ? Host : Guest));
  await wait(host, () => qa.room.players.some(p => p.id === qa.opponent && p.connected));
  const roster = await host.evaluate(() => qa.room.players);
  assert.equal(roster.filter(p => p.bot).length, 8);
  for (const team of [0, 1]) assert.equal(roster.filter(p => p.team === team).length, 5);
  await startRoom(host);
  await both(page => wait(page, () => {
    const s = qa.stats();
    const actors = s?.remoteActors ?? s?.actors;
    return s?.active && s.stage === 'playing' && s.phase === 'live' && s.frames > 1 &&
      s.me?.alive && qa.me?.alive && qa.peer && s.players?.length === 9 &&
      actors?.find?.(p => p.id === qa.opponent)?.weapon === qa.peer.weapon &&
      qa.hud('#ammo')?.checkVisibility() && document.querySelector('#match-loading').hidden;
  }, null, 90000));
  // Check the actual spawn, before the aiming fixture can set ammunition.
  item.spawn = await both(sample);
  for (const [i, view] of item.spawn.entries()) {
    const id = i ? Guest : Host;
    assert.deepEqual([view.local.id, view.server.id, view.peer.id], [id, id, i ? Host : Guest]);
    assert.deepEqual([view.map, view.mode, view.transport, view.device, view.hud.touch],
      [map, mode, 'webrtc', i ? 'touch' : 'keyboard', !!i]);
    assert.deepEqual([view.server.weapon, view.local.weapon, view.weapon, view.magazine],
      [kit.id, kit.id, kit.id, kit.magazine]);
    assert.deepEqual([view.mag, view.server.ammo, view.local.ammo, view.hud.ammo], Array(4).fill(kit.capacity));
    assert.deepEqual(view.players.sort(), roster.filter(p => p.id !== id).map(p => p.id).sort());
    assert.deepEqual([view.remote.weapon, view.remote.team], [kit.id, view.peer.team]);
    assert.notEqual(view.local.team, view.peer.team);
    assert.ok(view.triangles > 100 && view.welcomes === 1 && view.matches === 0);
    assert.equal(await pages[i].locator('#training-layer #gh-hardpoint').isVisible(), mode === 'hardpoint');
    assert.equal(await pages[i].evaluate(() => GH.debug.gfx.renderer === qa.renderer), true);
    assert.equal(pages[i].workers().some(w => w.url().endsWith('/solo-worker.js')), false);
  }
  item.live = await both(page => photo(page, item.tag + '-live'));
  if (mode === 'hardpoint') {
    // Wait before retiring the bots. The controller must not manufacture a hill capture.
    const hills = await both(async p => {
      await wait(p, () => qa.hill && qa.hud('.ghhp-name')?.textContent === qa.hill.name, null, 90000);
      return p.evaluate(() => qa.hill);
    });
    assert.deepEqual(hills[0], hills[1]);
    item.hill = hills[0];
  }
}

async function lane(item) {
  const spots = await control({ Weapon: WEAPON_BY_ID[kit.id].wireId, Ammo: item.spawn[0].server.ammo });
  await both((page, i) => wait(page, spot => {
    const s = qa.stats(), me = s.me;
    return qa.me.hp === 5000 && qa.peer?.hp === 5000 && me.hp === 5000 && me.ground &&
      qa.me.ammo === qa.mag && me.ammo === qa.mag && !me.reloading && !qa.me.cooldown &&
      Math.hypot(me.x - spot.X, me.z - spot.Z) < .04 &&
      Math.abs(Math.hypot(qa.peer.x - me.x, qa.peer.z - me.z) - 4) < .1;
  }, i ? spots.guest : spots.host));
  await both(page => page.evaluate(() => {
    const marker = qa.hud('#hit');
    qa.markers = new MutationObserver(() => {
      if (!marker.hidden && marker.checkVisibility()) qa.hits.push({ marker: marker.dataset.marker,
        confirmed: qa.events.some(e => e.type === 'damage' && e.attacker === qa.net.id && e.id === qa.opponent) });
    });
    qa.markers.observe(marker, { attributes: true, attributeFilter: ['hidden'] });
  }));
}

// Drag under ADS using measured aim error. Deliver only mouse motion to the
// controls, never edit the camera, predicted player, or outgoing command.
async function aim(host, height = 1.12) {
  await wait(host, () => qa.stats()?.ads && qa.hud('#reticle').classList.contains('ads'));
  for (let attempt = 0; attempt < 5; attempt++) {
    const frame = await host.evaluate(height => {
      const { me, frames } = qa.stats(), { x, y, z } = qa.peer;
      const dx = x - me.x, dz = z - me.z;
      const angle = Math.atan2(-dx, -dz) - me.yaw;
      const yaw = Math.atan2(Math.sin(angle), Math.cos(angle));
      const pitch = Math.atan2(y + height - me.eyeY, Math.hypot(dx, dz)) - me.pitch;
      if (Math.hypot(yaw, pitch) < .012) return null;
      const { sens = 1, adsSens = .9, invertY } = GH.debug.ctx.settings;
      const gain = .00145 * sens * adsSens / .9;
      document.querySelector('#training-input').dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, buttons: 2, movementX: Math.round(-yaw / gain),
        movementY: Math.round(pitch / gain) * (invertY ? 1 : -1),
      }));
      return frames;
    }, height);
    if (frame == null) return;
    await wait(host, n => qa.stats().frames > n, frame);
  }
  assert.fail('Mouse drag did not converge on the other player');
}

async function confirmed(count) {
  // A shot ACK can also mean a command was rejected. Require the magazine,
  // damage, opponent HP and visible counters to agree independently.
  await both((page, i) => wait(page, ({ count, guest }) => {
    const s = qa.stats(), shooter = guest ? qa.peer : qa.me;
    const target = guest ? qa.me : qa.peer;
    const hits = qa.events.filter(e => e.type === 'damage' && e.attacker === shooter.id && e.id === target.id);
    const landed = shooter.weapon === 'shotgun' ? hits.length > 1 && !shooter.cooldown : hits.length === count;
    if (!landed || shooter.shotAck !== count || shooter.ammo !== qa.mag - count ||
        target.hp !== Math.ceil(hits.at(-1).hp)) return false;
    if (guest) return s.me.hp === target.hp && +qa.hud('#health').textContent === target.hp;
    return qa.hits.length > 0 && s.me.shotAck === count && s.me.ammo === shooter.ammo &&
      +qa.hud('#ammo').textContent === shooter.ammo;
  }, { count, guest: !!i }));
  const [shooter, target] = await both(page => page.evaluate(({ Host, Guest }) => ({
    view: qa.sample(), shots: qa.commands.filter(c => c.type === 'shot'), markers: qa.hits,
    damage: qa.events.filter(e => e.type === 'damage' && e.attacker === Host && e.id === Guest),
  }), report.current.seats));
  assert.deepEqual(shooter.shots.map(c => [c.weapon, c.shotSeq]),
    Array.from({ length: count }, (_, i) => [kit.id, i + 1]));
  assert.deepEqual(shooter.damage, target.damage);
  assert.ok(shooter.damage.every(e => e.weapon === kit.id && e.amount > 0));
  assert.ok(shooter.markers.every(m => m.confirmed && m.marker === 'hit'));
  assert.equal(target.markers.length, 0);
  return { count, commands: shooter.shots, damage: target.damage, markers: shooter.markers,
    ammo: [shooter.view.hud.ammo, shooter.view.server.ammo, target.view.peer.ammo], hp: target.view.hud.hp };
}

async function play(item) {
  const [host, guest] = pages;
  await lane(item);
  const { width, height } = host.viewportSize();
  await host.mouse.move(width / 2, height / 2);
  await host.mouse.down({ button: 'right' });
  try {
    await aim(host, 1.63);
    item.ads = await photo(host, item.tag + '-ads');
    // A tap between draws must survive until the next sampled frame.
    await Promise.all([host.mouse.down(), host.mouse.up()]);
    item.firstShot = await confirmed(1);
    assert.equal(item.firstShot.damage[0].head, true);
    await wait(host, () => !qa.me.cooldown && qa.hud('#hit').hidden);
    if (values.shotgun) {
      const pellets = item.firstShot.damage;
      assert.ok(pellets.filter(e => e.head).length > 1, 'One shell must produce multiple head contacts');
      assert.ok(new Set(pellets.map(e => JSON.stringify(e.point))).size > 1, 'Expected distinct pellet impacts');
      console.log('one M12 shell', pellets.length, 'confirmed pellet impacts');
    } else {
      await aim(host);
      await host.mouse.down();
      try {
        await wait(host, () => qa.commands.filter(c => c.type === 'shot').length >= 4);
      } finally { await host.mouse.up(); }
      const total = await host.evaluate(() => qa.commands.filter(c => c.type === 'shot').length);
      item.burst = await confirmed(total);
      assert.ok(item.burst.markers.length >= 2, 'Separate tap and burst must both show a hit marker');
    }
  } finally { await host.mouse.up({ button: 'right' }); }
  await wait(host, () => !qa.stats().ads);
  const before = await sample(host);
  await host.keyboard.down('w');
  try {
    await wait(host, p => qa.me.ack > p.ack && Math.hypot(qa.me.x - p.x, qa.me.z - p.z) > .35, before.server);
  } finally { await host.keyboard.up('w'); }
  await wait(guest, p => Math.hypot(qa.peer.x - p.x, qa.peer.z - p.z) > .35, before.server);
  item.movement = { from: before.server, to: (await sample(host)).server, peer: (await sample(guest)).peer };
  await host.keyboard.press('r');
  await wait(host, () => qa.me.reload > 0 && qa.hud('#reload').checkVisibility());
  await click(guest, '#training-layer [data-key=ads]');
  await wait(guest, () => qa.stats().ads && qa.hud('#reticle').classList.contains('ads'));
  await click(guest, '#training-layer [data-key=fire]');
  await wait(guest, () => qa.me.shotAck === 1 && qa.me.ammo === qa.mag - 1 && qa.stats().me.ammo === qa.mag - 1 &&
    +qa.hud('#ammo').textContent === qa.mag - 1);
  item.touch = await sample(guest);
  await click(guest, '#training-layer [data-key=ads]');
  await wait(guest, () => !qa.stats().ads && qa.peer.ammo === qa.mag && !qa.peer.reload);
  await wait(host, () => !qa.me.reload && qa.me.ammo === qa.mag && qa.stats().me.ammo === qa.mag &&
    +qa.hud('#ammo').textContent === qa.mag && qa.peer.ammo === qa.mag - 1 && qa.peer.shotAck === 1);
  item.reload = (await sample(host)).server;
  assert.equal(item.reload.reserve, before.server.reserve - (item.burst ?? item.firstShot).count);
}

async function pauseAndResume(item) {
  const [host, guest] = pages;
  await host.keyboard.press('p');
  await click(guest, '#training-layer #pause');
  await both(p => wait(p, () => qa.stats()?.stage === 'paused' && GH.debug.ctx.hud.menus.page === 'pause' &&
    document.querySelector('#pg-pause').checkVisibility() && !document.pointerLockElement));
  const paused = await both(sample);
  item.paused = await both(p => photo(p, item.tag + '-pause'));
  // Local input stops on both clients. The server continues to update the round.
  await host.keyboard.down('w');
  try {
    await both((page, i) => wait(page, tick => qa.tick > tick + 20, paused[i].tick));
  } finally { await host.keyboard.up('w'); }
  item.pauseClock = await both(async (page, i) => {
    const current = await sample(page), start = paused[i];
    assert.equal(current.stage, 'paused');
    assert.equal(current.matches, 0);
    assert.equal(current.ends.length, 0);
    assert.ok(Math.hypot(current.server.x - start.server.x, current.server.z - start.server.z) < .1);
    const tick = await page.evaluate(() => qa.tick);
    await click(page, '#pg-pause [data-act=resume]');
    await wait(page, t => qa.stats()?.stage === 'playing' && qa.stats().tick > t && qa.hud('#ammo').checkVisibility(), tick);
    const resumed = await sample(page);
    assert.deepEqual([resumed.local.ammo, resumed.hud.ammo], [start.server.ammo, start.server.ammo]);
    return { start: start.tick, paused: tick, resumed: resumed.tick };
  });
}

async function miss(item) {
  // One deliberately high shot after the reload gives the desktop player a
  // nontrivial percentage, distinct from either outcome of the single tap.
  const [host] = pages;
  const { width, height } = host.viewportSize();
  await host.mouse.move(width / 2, height / 2);
  await host.mouse.down({ button: 'right' });
  try {
    await aim(host, 10);
    await Promise.all([host.mouse.down(), host.mouse.up()]);
    await both((page, i) => wait(page, ({ guest, ack }) => {
      const shooter = guest ? qa.peer : qa.me;
      return shooter.shotAck === ack && shooter.ammo === qa.mag - 1 &&
        (guest || (qa.stats().me.ammo === qa.mag - 1 && +qa.hud('#ammo').textContent === qa.mag - 1));
    }, { guest: !!i, ack: (item.burst ?? item.firstShot).count + 1 }));
  } finally { await host.mouse.up({ button: 'right' }); }
  await wait(host, () => !qa.stats().ads && !qa.me.cooldown);
  item.finalAmmo = await both(page => page.evaluate(() => ({
    ammo: qa.me.ammo, reserve: qa.me.reserve, ack: qa.me.shotAck,
  })));
}

async function checkAccuracy(item) {
  const connected = item.burst ?? item.firstShot;
  const views = item.accuracy = await both(page => page.evaluate(weapon => {
    const end = qa.events.find(e => e.type === 'round-end');
    const field = document.querySelector('#pg-end .e-stats > div:nth-child(5) b');
    const shots = document.querySelector('#pg-end .e-stats > div:nth-child(8) b');
    const visible = node => node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    if (!visible(field) || !visible(shots)) throw Error('Shot statistics are not visible');
    return {
      id: qa.net.id, stats: end?.shotStats, projected: qa.displayStats,
      roll: field?.dataset.roll ?? field?.querySelector('[data-roll]')?.dataset.roll,
      text: field.innerText.trim(), fired: shots.innerText.trim(),
      commands: qa.commands.filter(c => c.type === 'shot').map(c => c.shotSeq),
      damage: qa.events.filter(e => e.type === 'damage' && e.weapon === weapon &&
        (e.attacker === qa.net.id || e.attacker === qa.opponent)),
    };
  }, kit.id));
  assert.deepEqual(views[0].damage, views[1].damage);
  const legacy = views.every(view => view.stats === undefined);
  item.statsSource = legacy ? 'legacy' : 'round-end';
  assert.ok(!legacy || !report.scope.requireStats, 'Missing private round-end.shotStats on both clients');
  for (const [i, view] of views.entries()) {
    const start = item.spawn[i].server, end = item.finalAmmo[i];
    // Reserve plus magazine accounts for the full reload and ignores any
    // trigger commands acknowledged without actually consuming a round.
    const shots = start.ammo + start.reserve - end.ammo - end.reserve;
    const hits = view.damage.filter(e => e.attacker === view.id);
    const head = hits.filter(e => e.head).length;
    assert.equal(start.id, view.id);
    assert.ok(hits.every(e => e.id === views[1 - i].id && e.amount > 0));
    assert.equal(shots, i ? 1 : connected.count + 1);
    assert.deepEqual(view.commands, Array.from({ length: shots }, (_, j) => j + 1));
    assert.equal(end.ack, shots);
    if (!i) assert.deepEqual(hits, connected.damage, 'Shot above the other player produced extra damage');
    // Each player fired only one potentially connecting shell. All desktop
    // contacts were captured before the deliberate miss, and the guest fired once.
    view.expected = values.shotgun ? { shots, hits: Number(hits.length > 0), head: Number(head > 0) }
      : { shots, hits: hits.length, head };
    if (values.shotgun && !i) assert.deepEqual(view.expected, { shots: 2, hits: 1, head: 1 });
    view.percent = Math.round(view.expected.hits / shots * 100);
    if (legacy) {
      assert.deepEqual([view.text, view.roll, view.fired], ['—', undefined, '—']);
    } else {
      assert.deepEqual(view.stats, view.expected, 'Private shot totals for player ' + view.id);
      assert.deepEqual(view.projected, view.expected, 'Report totals for player ' + view.id);
      assert.equal(view.fired, String(shots));
      if (view.roll !== undefined) assert.equal(view.roll, String(view.percent));
      assert.equal(view.text, view.percent + '%');
    }
  }
  assert.notEqual(views[0].percent, views[1].percent);
}

async function finish(item) {
  await control({ Action: 'end' });
  await both(p => wait(p, () => qa.room?.phase === 'over' && GH.debug.ctx.hud.menus.page === 'end' &&
    document.querySelector('#pg-end').checkVisibility() && GHProgress.readProfile().matches > qa.before, null, 45000));
  item.results = await both(page => photo(page, item.tag + '-end'));
  item.settlement = await both(page => page.evaluate(() => ({
    matches: GHProgress.readProfile().matches - qa.before, ends: qa.ends, welcomes: qa.welcomes,
    team: qa.me.team, scores: qa.room.scores, winner: qa.room.winner, round: qa.room.round,
    ready: qa.commands.filter(c => c.type === 'scene-ready').map(c => c.round),
    results: qa.events.filter(e => e.type === 'round-end').map(e => e.round),
    errors: qa.events.filter(e => e.type === 'error'),
  })));
  for (const result of item.settlement) {
    const { scores, winner, team, round } = result;
    assert.deepEqual([result.matches, result.welcomes, result.results, result.ready, result.errors], [1, 1, [round], [round], []]);
    assert.deepEqual(result.ends, [{ outcome: winner < 0 ? -1 : Number(winner !== team), scores, award: true }]);
  }
  assert.deepEqual(item.settlement[0].scores, item.settlement[1].scores);
  await checkAccuracy(item);
  await both(async page => {
    await click(page, '#pg-end [data-act=again]');
    await wait(page, () => GH.debug.ctx.hud.menus.page === 'online' && document.querySelector('#online-result').checkVisibility());
    assert.equal(await page.evaluate(() => qa.room.room), item.seats.Room);
  });
  assert.ok(await pages[0].locator('#online-next').isEnabled());
  for (const page of [pages[1], pages[0]]) {
    await click(page, '#online-leave');
    await wait(page, () => GH.debug.ctx.hud.menus.page === 'main' && !document.pointerLockElement &&
      !document.querySelector('#training-layer') && !qa.stats()?.active && document.querySelector('#match-loading').hidden);
    assert.deepEqual(await page.evaluate(() => [GHProgress.readProfile().matches - qa.before, qa.ends.length,
      GH.debug.gfx.renderer === qa.renderer, !!qa.net.writer]), [1, 1, true, false]);
  }
}

await mkdir(out, { recursive: true });
console.log(out);
let browser;
try {
  const response = await fetch(base + '/api/catalog', { redirect: 'error', signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200);
  const { maps } = await response.json();
  const catalog = modes.flatMap(mode => maps.filter(m => m.modes.includes(mode)).map(m => ({ map: m.id, mode })));
  const modeFilter = values.shotgun ? 'tdm' : values.mode;
  const matches = catalog.filter(m => (!selected.length || selected.includes(m.map)) && (!modeFilter || m.mode === modeFilter));
  report.scope = { catalog, matches, requireStats: !!(values.shotgun || values['require-stats']) };
  if (values.shotgun) report.scope.weapon = kit.id;
  assert.ok(matches.length && selected.every(id => matches.some(m => m.map === id)), 'Unknown map or mode');
  if (!selected.length && !values.mode) assert.equal(matches.length, 12, 'Expected all nine TDM and three Hardpoint maps');
  const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
  browser = await chromium.launch({
    headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  await open(browser, 'H', false);
  await open(browser, 'T', true);
  for (const { map, mode } of matches) {
    const item = report.current = { map, mode, tag: mode + '-' + map };
    for (const step of [enter, play, pauseAndResume, miss, finish]) {
      item.step = step.name;
      console.log(item.tag, item.step);
      await save();
      await step(item);
      assert.deepEqual(report.blocked, []);
      assert.deepEqual(report.errors, []);
    }
    delete item.step;
    report.matches.push(item);
    delete report.current;
    await save();
    console.log('verified', item.tag, item.statsSource,
      item.accuracy.map(v => v.expected.hits + '/' + v.expected.shots + ' (' + v.percent + '%)'), 'both clients settled once');
  }
  report.ok = true;
  console.log('PASS', report.matches.length, 'matches', out + '/report.json');
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async page => ({
    room: await readRoomDiagnostics(page),
    client: await page.evaluate(() => ({ view: qa.sample(), events: qa.events, commands: qa.commands,
      hits: qa.hits, hill: qa.hill, tick: qa.tick, current: qa.room?.phase, stage: qa.stats()?.stage })).catch(String),
    screenshot: await photo(page, 'failure').catch(String),
  }));
  throw error;
} finally {
  report.finished = new Date();
  try { await save(); } finally { await browser?.close(); }
}
