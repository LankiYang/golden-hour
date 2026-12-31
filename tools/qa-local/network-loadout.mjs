// Run from the project root with tools/qa-local/server.go on loopback.
// node tools/qa-local/network-loadout.mjs [--engine] [--require-gear] [--high]
// --engine boots both clients through the independent entry point, including
// the waiting-room and paused gunsmith, and always verifies both remote rigs.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';
import { WEAPON_BY_ID, WEAPON_IDS, WEAPON_DISPLAY_NAMES } from '../../client/weapon-catalog.js';
import { standalonePreset } from '../../client/weapon-presets.js';

const engine = process.argv.includes('--engine');
const requireGear = engine || process.argv.includes('--require-gear');
const high = process.argv.includes('--high');
const base = 'http://127.0.0.1:18095';
const url = base + (engine ? '/?runtime=engine' : '/?online=engine') + '&transport=webrtc';
const out = (engine ? '.local/integration/engine-loadout-' :
  requireGear ? '.local/w18/network-gear-' : '.local/w17/network-loadout-') + Date.now();
const report = { url, high, engine, started: new Date(), checks: [], errors: [], blocked: [] };
const pages = [], both = fn => Promise.all(pages.map(fn));
const wait = (p, fn, arg, timeout = 16000) => p.waitForFunction(fn, arg, { polling: 40, timeout });
const click = (p, selector) => p.locator(selector).click({ timeout: 20000 });
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
const sample = p => p.evaluate(() => qa.sample());
const photo = (p, name) => p.screenshot({ path: out + '/' + name + '.jpg', quality: 90, timeout: 20000 });
const scar = { id: 'scar', optic: 'scarprism', magazine: 'scar30', capacity: 30, reticle: 'prism' };
const guestScar = { id: 'scar', optic: 'irons', magazine: 'scar30', capacity: 30 };
const vector = { id: 'vector', optic: 'vecholo', magazine: 'vec40', capacity: 40, reticle: 'ring' };
const pistol = { id: 'pistol', optic: 'reflex', magazine: 'ext', capacity: 23, reticle: 'dot' };
const stock = { id: 'pistol', optic: 'irons', magazine: 'std', capacity: 15 };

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

function setup({ label, ids, requireGear, engine, names }) {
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
    createDataChannel(name, options) {
      const channel = super.createDataChannel(name, options);
      if (!requireGear || name !== 'reliable') return channel;
      // Observe real negotiation and the ordered feed. Never alter commands
      // or retain the rest of hello (account, resume token, private builds).
      const send = channel.send;
      channel.send = function(data) {
        if (typeof data === 'string' && data.includes('"hello"')) {
          const command = JSON.parse(data);
          if (command.type === 'hello') qa.gear.hello.push(command.actorGear);
        }
        return send.call(this, data);
      };
      let hasBaseline = false;
      channel.addEventListener('message', ({ data }) => {
        if (typeof data === 'string' && data.includes('"actor-gear"')) {
          const event = JSON.parse(data);
          if (event.type !== 'actor-gear') return;
          qa.gear.frames.push(event);
          if (!hasBaseline && Object.hasOwn(event, 'seat')) throw Error('Missing full actor gear on join or resume');
          hasBaseline = true;
        }
      });
      return channel;
    }
    setRemoteDescription(answer) {
      for (const line of answer.sdp.match(/^a=candidate:.+$/gm) ?? []) {
        if (line.split(' ')[4] !== '127.0.0.1') throw Error('Non-loopback RTC candidate');
      }
      return super.setRemoteDescription(answer);
    }
  };
  const qa = window.qa = {
    events: [], commands: [], transitions: [], builds: {}, specs: {},
    gear: requireGear ? { hello: [], frames: [] } : undefined,
    // Read the same choice the room presents to the player. While paused,
    // the queued primary may intentionally differ from the gun on screen.
    primary() {
      if (!engine) return GHProgress.readLoadout().primary;
      const equipped = document.querySelector('#online-loadout')?.textContent;
      return ids.find(id => equipped === names[id] + ' ›') ?? document.querySelector('#mastery .ms.eq')?.dataset.w;
    },
    page: () => engine ? document.querySelector('#ui .page.on')?.id.slice(3) : GH.debug.ctx.hud.menus.page,
    settings: () => engine ? JSON.parse(localStorage.getItem('golden-hour-settings-v1')) : GH.debug.ctx.settings,
    closed: () => !engine || (qa.canvas === document.querySelector('#c') &&
      !document.querySelector('#gs-view[data-preview], #gs-lines circle')),
    stats: () => document.querySelector('#online-room')?.matchStats?.(),
    hud: id => document.querySelector('#training-layer .training-overlay')?.shadowRoot?.getElementById(id),
    sample() {
      const state = qa.stats(), sight = qa.hud('reticle'), weapon = qa.me?.weapon;
      const row = p => p && { weapon: p.weapon, ammo: p.ammo, reserve: p.reserve, hp: p.hp,
        alive: p.alive, deaths: p.deaths, shotAck: p.shotAck, cooldown: p.cooldown };
      return { tick: qa.tick, stage: state?.stage, phase: state?.phase, life: state?.me?.life,
        server: row(qa.me), local: row(state?.me), peer: row(qa.peer), model: state?.weaponModel,
        optic: state?.opticModel, magazine: state?.magazineModel, ads: state?.ads, fov: state?.fov,
        applied: qa.builds[weapon], spec: qa.specs[weapon], primary: qa.primary(),
        hud: { ammo: Number(qa.hud('ammo')?.textContent), reserve: Number(qa.hud('reserve')?.textContent.replace(/\D/g, '')),
          name: qa.hud('weapon')?.textContent, visible: !!sight?.checkVisibility(), kind: sight?.dataset.kind } };
    },
  };
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    const e = event.detail;
    if (!qa.net && event.type === 'event' && e?.type === 'welcome' && this.writer) {
      qa.net = this;
      const send = this.send;
      this.send = function(command) {
        const { type, weapon, weaponBuilds, shotSeq } = command;
        if (['equip', 'loadout', 'shot', 'scene-ready', 'reload'].includes(type)) {
          qa.commands.push({ tick: qa.tick, type, weapon, shotSeq, deaths: qa.me?.deaths,
            phase: qa.room?.phase, vector: weaponBuilds?.vector, pistol: weaponBuilds?.pistol });
        }
        return send.call(this, command);
      };
    }
    if (this === qa.net && event.type === 'snapshot') {
      const me = e.players.find(p => p.id === this.id);
      if (me && (qa.me?.alive !== me.alive || qa.me.weapon !== me.weapon || qa.me.deaths !== me.deaths))
        qa.transitions.push({ tick: e.tick, alive: me.alive, deaths: me.deaths, weapon: me.weapon, ammo: me.ammo });
      qa.me = me;
      qa.peer = e.players.find(p => p.id === qa.opponent);
      qa.tick = e.tick;
    }
    if (this === qa.net && event.type === 'event') {
      if (e.type === 'room') qa.room = e;
      if (e.type === 'welcome' || e.type === 'loadout') {
        Object.assign(qa.builds, e.weaponBuilds);
        for (const { id, mag, reserve } of e.weapons) qa.specs[id] = { mag, reserve };
        qa.events.push({ type: e.type, tick: qa.tick, scar: qa.builds.scar, vector: qa.builds.vector, pistol: qa.builds.pistol });
      }
      if ((e.type === 'spawn' && e.id === this.id) || (e.type === 'kill' && e.victim === this.id) ||
          ['equipped', 'equip-rejected', 'error', 'round-start', 'round-end'].includes(e.type))
        qa.events.push({ ...e, tick: qa.tick });
    }
    return dispatch.call(this, event);
  };
}

async function open(browser, label) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1280, height: 720 } });
  pages.push(page);
  await page.context().route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (engine && pathname.endsWith('/dist/game.js')) {
      report.blocked.push('Legacy bundle requested by ' + label);
      return route.abort();
    }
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
  if (high) await page.addInitScript(() => {
    localStorage.setItem('golden-hour-settings-v1', JSON.stringify({
      quality: 'high', renderVersion: 4, renderScale: 1,
    }));
  });
  await page.addInitScript(setup, { label, ids: WEAPON_IDS, requireGear, engine, names: WEAPON_DISPLAY_NAMES });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (engine) {
    await wait(page, () => {
      if (document.querySelector('#startup-error')?.hidden === false) throw Error('Independent startup failed');
      if (window.firstMenuReady === false) throw Error('The first menu exposed an unfinished lobby');
      return window.firstMenuReady && qa.page() === 'main' && !!document.querySelector('#online-map');
    }, null, 90000);
    assert.deepEqual(await page.evaluate(() => {
      qa.canvas = document.querySelector('#c');
      return [document.documentElement.dataset.runtime, !!qa.canvas, typeof window.GH, typeof window.GHProgress];
    }), ['engine', true, 'undefined', 'undefined']);
  } else await waitForMenu(page);
  assert.equal(page.url(), url);
  await click(page, '#pg-main [data-act=online]');
  await wait(page, engine ? () => qa.page() === 'online' && !document.querySelector('#online-create').disabled &&
    document.querySelector('[data-toy-save-state]')?.textContent === '成长云档已同步' :
    () => !document.querySelector('#online-create').disabled &&
      GHWeaponChallenges.canEquipWeapon('scar') && GHWeaponChallenges.canEquipWeapon('vector'));
  assert.equal(await page.evaluate(() => qa.primary()), 'ar');
  return page;
}

async function parts(page, id, attachments) {
  await click(page, '#gs-tabs [data-w=' + id + ']');
  await click(page, '#pg-gunsmith [data-m=att]');
  if (engine) await page.locator('#gs-tabs .on[data-w=' + id + ']:not(.gh-wlocked)').waitFor();
  for (const [slot, part] of Object.entries(attachments)) {
    await click(page, '#pg-gunsmith .slot[data-slot=' + slot + ']');
    await click(page, '#pg-gunsmith .opt[data-id=' + part + ']');
    if (engine) await page.locator('#gs-opts .opt[data-id=' + part + '].on[aria-pressed=true]').waitFor();
    else await wait(page, ([id, slot, part]) => GHProgress.readLoadout().builds[id]?.[slot] === part, [id, slot, part]);
  }
  if (engine) {
    const { capacity } = standalonePreset(id, attachments);
    assert.equal(await page.locator('.gs-right .sb .sl b').first().evaluate(el => parseInt(el.textContent, 10)), capacity);
  }
  if (id === 'pistol') return;
  if (await page.evaluate(() => qa.primary()) !== id) await click(page, '#gs-equip');
  await wait(page, id => qa.primary() === id, id);
  if (engine) assert.ok(await page.locator('#gs-equip').isDisabled());
}

// Exclude moving SVG guides and buttons from the sampled pixels. A menu
// that updates only its labels while a stopped match owns #c must fail.
async function spin(page, tag) {
  await wait(page, () => qa.page() === 'gunsmith' && !document.pointerLockElement &&
    document.querySelector('#gs-view[data-preview=ready]') && document.querySelector('#gs-lines circle'));
  const { x, y, width, height } = await page.locator('#gs-view').boundingBox();
  const cx = x + width / 2, cy = y + height / 2;
  const clip = { x: cx - width * .41, y: cy - height * .13, width: width * .82, height: height * .26 };
  const capture = async () => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    return (await page.screenshot({ clip, style: '#gs-lines { visibility:hidden !important }' })).toString('base64');
  };
  const shots = () => page.evaluate(() => qa.commands.filter(c => c.type === 'shot').length);
  const count = await shots();
  await page.mouse.move(cx, cy);
  const before = await capture();
  await page.mouse.down();
  await page.mouse.move(cx + 105, cy + 28, { steps: 6 });
  await page.mouse.up();
  const turned = await capture();
  await page.mouse.dblclick(cx, cy);
  const reset = await capture();
  const result = await page.evaluate(async encoded => {
    const [original, turned, reset] = await Promise.all(encoded.map(async value => {
      const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
      ctx.drawImage(image, 0, 0);
      image.close();
      return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
    }));
    function diff(other) {
      let changed = 0;
      for (let i = 0; i < original.length; i++) if (Math.abs(other[i] - original[i]) > 12) changed++;
      return changed / original.length;
    }
    return { drag: diff(turned), reset: diff(reset), phase: qa.room.phase, stage: qa.stats()?.stage };
  }, [before, turned, reset]);
  assert.ok(result.drag > .01 && result.reset < .001, tag + ': ' + JSON.stringify(result));
  assert.equal(await shots(), count, 'Inspecting a gun fired it');
  await photo(page, tag);
  await check(tag, result);
}

async function join(host, guest) {
  await click(host, '#online-map [data-map=killhouse]');
  await click(host, '#online-create');
  await wait(host, () => qa.room?.phase === 'lobby' && !document.querySelector('#online-next').disabled &&
    document.querySelector('#match-loading').hidden, null, 90000);
  const { room: Room, host: Host, mapId, modeId } = await host.evaluate(() => qa.room);
  assert.deepEqual([mapId, modeId], ['killhouse', 'tdm']);
  await click(guest, '#online-list [data-act="online-room:' + Room + '"][data-joinable=true]');
  await wait(guest, room => qa.room?.room === room && !document.querySelector('#online-team-a').disabled &&
    document.querySelector('#match-loading').hidden, Room, 90000);
  const Guest = await guest.evaluate(() => qa.net.id);
  report.seats = { Room, Host, Guest };
  if (requireGear) assert.deepEqual(await both(p => p.evaluate(() => qa.gear.hello)), [[true], [true]]);
  await both(async (page, i) => {
    await page.evaluate(id => { qa.opponent = id; }, i ? Host : Guest);
    await click(page, '[data-act=online-gunsmith]');
    await parts(page, 'scar', i ? { magazine: scar.magazine } : { optic: scar.optic, magazine: scar.magazine });
    if (engine && !i) await spin(page, 'room-scar-preview');
    await click(page, '#pg-gunsmith .backb');
    await wait(page, () => qa.page() === 'online' && qa.closed() && qa.room.phase === 'lobby' &&
      qa.builds.scar?.magazine === 'scar30' && qa.events.some(e => e.type === 'equipped' && e.weapon === 'scar'));
    assert.deepEqual(await page.evaluate(() => [qa.net.metrics.transport, qa.specs.scar.mag, qa.specs.pistol.mag]),
      ['webrtc', 30, 15]);
  });
  await check('Both players equipped SCAR-H in the room', await both(p => p.evaluate(() => qa.builds.scar)));
  await startRoom(host);
  await both(page => wait(page, () => {
    const s = qa.stats();
    return s?.stage === 'playing' && s.phase === 'live' && s.me?.alive && qa.me?.alive &&
      s.weaponModel === 'scar' && s.magazineModel === 'scar30' && qa.hud('ammo')?.checkVisibility() &&
      document.querySelector('#match-loading').hidden;
  }, null, 90000));
  const initial = await both(sample);
  for (const view of initial) {
    assert.deepEqual([view.server.weapon, view.server.ammo, view.local.ammo, view.hud.ammo], ['scar', 30, 30, 30]);
  }
  await check('Unmodified spawn before positioning', initial);
  // This is the only positioning call during the gameplay checks. It retires
  // bots and grants 5000 HP, retaining the actual weapon and starting magazine.
  // Every later life, attachment and magazine must come from gameplay.
  await control({ Weapon: WEAPON_BY_ID.scar.wireId, Ammo: initial[0].server.ammo });
  await both(page => wait(page, () => qa.me.hp === 5000 && qa.peer?.hp === 5000 &&
    Math.abs(Math.hypot(qa.me.x - qa.peer.x, qa.me.z - qa.peer.z) - 4) < .1));
}

// Mesh selection is asynchronous. Wait for the rig actually carried in the
// other browser, independently of the reliable gear feed and local HUD.
async function remoteModel(page, { id, optic, magazine, capacity }, ammo) {
  const expected = standalonePreset(id, { optic, magazine });
  assert.equal(expected.capacity, capacity);
  const result = await wait(page, ({ id, optic, magazine, ammo }) => {
    const rig = qa.stats().remoteActors.find(a => a.id === qa.opponent);
    if (qa.peer?.alive && qa.peer.weapon === id && qa.peer.ammo === ammo &&
        rig?.alive && rig.visible && rig.weapon === id && rig.requestedWeapon === id &&
        rig.build?.optic === optic && rig.build.magazine === magazine) {
      return { tick: qa.tick, ammo: qa.peer.ammo, deaths: qa.peer.deaths, rig };
    }
  }, { id, optic, magazine, ammo });
  const view = await result.jsonValue();
  assert.deepEqual(view.rig.build, expected.build);
  if (id === stock.id && magazine === stock.magazine) assert.equal(view.rig.variant, null);
  else assert.ok(typeof view.rig.variant === 'string' && view.rig.variant.length > 0);
  return { ...view, modelCapacity: expected.capacity };
}

// Replay the ordered wire data independently of the renderer. Keep every
// field except the patch selector so strict payload checks still catch leaks.
function gearStates(frames) {
  const states = [];
  for (const frame of frames) {
    if (!Object.hasOwn(frame, 'seat')) {
      states.push(frame);
      continue;
    }
    const previous = states.at(-1);
    const { seat, actors, ...header } = frame;
    assert.ok(previous && previous.room === frame.room && previous.round === frame.round, 'Missing gear baseline');
    assert.ok(Number.isSafeInteger(seat) && seat > 0);
    assert.ok(Array.isArray(actors) && (actors.length === 0 || (actors.length === 1 && actors[0].id === seat)));
    assert.notDeepEqual(previous.actors.find(a => a.id === seat), actors[0], 'Unchanged gear patch');
    const next = previous.actors.filter(a => a.id !== seat).concat(actors).sort((a, b) => a.id - b.id);
    assert.ok(next.length >= 2, 'Small rosters require full replacements');
    states.push({ ...header, actors: next });
  }
  return states;
}

function verifyGear({ events, gear }) {
  const { Room, Host, Guest } = report.seats;
  const round = events.find(e => e.type === 'round-start').round;
  const frame = (weapon, deaths = 0) => {
    const actors = [{ id: Guest, weapon: 'scar', deaths: 0, build: { magazine: guestScar.magazine } }];
    if (weapon) actors.push({ id: Host, weapon: weapon.id, deaths,
      build: { optic: weapon.optic, magazine: weapon.magazine } });
    return { type: 'actor-gear', room: Room, round, actors: actors.sort((a, b) => a.id - b.id) };
  };
  // Check every update, including changes between visual samples.
  // Exact payloads exclude account data, bots, pending and holstered parts.
  // The host disappears on stock pistol and death. One snapshot may show
  // the respawned SCAR before the automatic Vector switch reaches the host.
  const states = gearStates(gear.frames);
  const expected = [frame(scar), frame(), frame(scar), frame()];
  if (states[4]?.actors.some(a => a.id === Host && a.weapon === 'scar')) expected.push(frame(scar, 1));
  expected.push(frame(vector, 1), frame(pistol, 1), frame(vector, 1), frame(pistol, 1));
  assert.deepEqual(states, expected);
}

async function inspect(build, ammo, tag, fire = false) {
  const [host, guest] = pages;
  await wait(host, id => {
    const s = qa.stats();
    return s?.stage === 'playing' && s.me?.alive && s.me.weapon === id && qa.me?.weapon === id &&
      s.weaponModel === id && !qa.me.cooldown && !qa.me.reload && !s.ads && +qa.hud('ammo').textContent === qa.me.ammo;
  }, build.id);
  await wait(guest, id => qa.peer?.weapon === id && qa.stats().actors.some(a =>
    a.id === qa.opponent && a.alive && a.weapon === id && a.requestedWeapon === id), build.id);
  const before = await sample(host);
  const { id, capacity, magazine, optic, reticle } = build;
  assert.deepEqual([before.server.ammo, before.local.ammo, before.hud.ammo, before.spec.mag], [ammo, ammo, ammo, capacity]);
  assert.deepEqual([before.local.reserve, before.hud.reserve], [before.server.reserve, before.server.reserve]);
  assert.deepEqual([before.optic, before.applied.optic, before.magazine, before.applied.magazine],
    [optic, optic, magazine, magazine]);
  assert.equal(before.hud.name, WEAPON_BY_ID[id].short);
  if (requireGear) {
    before.seenByGuest = await remoteModel(guest, build, ammo);
    assert.equal(before.seenByGuest.deaths, before.server.deaths);
    assert.equal(before.seenByGuest.modelCapacity, before.spec.mag);
    if (build === stock) await photo(guest, 'remote-stock-pistol');
  }
  await host.mouse.move(640, 360);
  await host.mouse.down({ button: 'right' });
  try {
    await wait(host, () => qa.stats().ads && qa.hud('reticle').classList.contains('ads'));
    const sight = await sample(host);
    assert.deepEqual([sight.hud.visible, sight.hud.kind], [!!reticle, reticle]);
    assert.ok(sight.fov < before.fov);
    await photo(host, tag);
    if (!fire) return check(tag, { before, sight });
    await Promise.all([host.mouse.down(), host.mouse.up()]);
    const expected = { ack: before.server.shotAck + 1, ammo: ammo - 1, id };
    await wait(host, ({ ack, ammo, id }) => {
      const me = qa.stats().me;
      return qa.me.weapon === id && me.weapon === id && qa.me.shotAck === ack && me.shotAck === ack &&
        qa.me.ammo === ammo && me.ammo === ammo && +qa.hud('ammo').textContent === ammo;
    }, expected);
    await wait(guest, ({ ack, ammo, id }) =>
      qa.peer.weapon === id && qa.peer.shotAck === ack && qa.peer.ammo === ammo, expected);
    const shot = await host.evaluate(() => qa.commands.findLast(c => c.type === 'shot'));
    assert.deepEqual([shot.weapon, shot.shotSeq], [id, expected.ack]);
    await check(tag, { before, sight, shot, after: await sample(host) });
  } finally {
    await host.mouse.up({ button: 'right' });
    await wait(host, () => !qa.stats().ads && !qa.hud('reticle').classList.contains('ads'));
  }
}

async function changeDuringLife(host) {
  await host.keyboard.press('p');
  await wait(host, () => qa.stats().stage === 'paused' && qa.page() === 'pause');
  await click(host, '#pg-pause [data-act=gunsmith]');
  await parts(host, 'pistol', { optic: pistol.optic, magazine: pistol.magazine });
  await parts(host, 'vector', { optic: vector.optic, magazine: vector.magazine });
  if (engine) await spin(host, 'paused-vector-preview');
  await photo(host, 'queued-vector');
  await click(host, '#pg-gunsmith .backb');
  await wait(host, () => qa.page() === 'pause' && qa.closed() && qa.commands.some(c => c.type === 'loadout' &&
    c.vector?.magazine === 'vec40' && c.vector.optic === 'vecholo' && c.pistol?.magazine === 'ext' && c.pistol.optic === 'reflex'));
  const pending = await host.evaluate(() => ({
    primary: qa.primary(), weapon: qa.me.weapon, ammo: qa.me.ammo,
    vector: qa.specs.vector.mag, pistol: qa.specs.pistol.mag,
    equips: qa.commands.filter(c => c.type === 'equip' && c.phase === 'live'),
  }));
  assert.deepEqual(pending, { primary: 'vector', weapon: 'scar', ammo: 29, vector: 25, pistol: 15, equips: [] });
  await check('Menu changed, both active slots retained their original builds', pending);
  await click(host, '#pg-pause [data-act=resume]');
  await inspect(scar, 29, 'same-life-scar');
  await host.keyboard.press('2');
  await inspect(stock, 15, 'same-life-pistol', true);
  await host.keyboard.press('1');
  await inspect(scar, 29, 'same-life-return');
}

// Use the same mouse input path for sighting the opponent and presenting
// the side profile of a weapon. Allow interpolation to catch up for photos.
async function aim(page, pose) {
  await page.evaluate(pose => {
    const state = qa.stats(), me = state.me, other = qa.peer;
    const { sens = 1, adsSens = .9, invertY } = qa.settings();
    const gain = pose === 'head' ? .00145 * sens * adsSens / .9 : .00235 * sens / (state.zoom || 1);
    const x = other.x - me.x, z = other.z - me.z;
    const yaw = Math.atan2(-x, -z) + (pose === 'side' ? Math.PI / 2 : 0);
    const delta = yaw - me.yaw;
    const height = pose === 'head' ? 1.63 : 1.05;
    const pitch = pose === 'side' ? 0 : Math.atan2(other.y + height - me.eyeY, Math.hypot(x, z));
    qa.aim = { yaw, pitch, tick: qa.tick + (pose === 'head' ? 0 : 12) };
    document.querySelector('#training-input').dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true, buttons: 2, movementX: Math.round(-Math.atan2(Math.sin(delta), Math.cos(delta)) / gain),
      movementY: Math.round((pitch - me.pitch) / gain) * (invertY ? 1 : -1),
    }));
  }, pose);
  await wait(page, () => qa.tick >= qa.aim.tick && Math.cos(qa.me.yaw - qa.aim.yaw) > .99995 &&
    Math.abs(qa.me.pitch - qa.aim.pitch) < .01);
}

async function eliminate(host, guest) {
  // The second player holds the trigger through normal automatic reloads.
  // Only mouse events turn the camera. A real kill and spawn are required.
  await guest.mouse.move(640, 360);
  await guest.mouse.down({ button: 'right' });
  try {
    await wait(guest, () => qa.stats().ads && qa.hud('reticle').classList.contains('ads'));
    await aim(guest, 'head');
    await guest.mouse.down();
    try {
      await wait(host, () => !qa.me.alive && qa.events.some(e => e.type === 'kill' && e.killer === qa.opponent &&
        e.victim === qa.net.id && e.weapon === 'scar'), null, 70000);
    } finally { await guest.mouse.up(); }
  } finally { await guest.mouse.up({ button: 'right' }); }
  await wait(host, () => !qa.stats().me.alive && qa.hud('respawn')?.checkVisibility());
  const dead = await sample(host);
  await photo(host, 'eliminated');
  await check('Server kill and respawn countdown', dead);
  await wait(host, () => {
    const index = qa.events.findLastIndex(e => e.type === 'kill');
    const after = qa.events.slice(index + 1);
    return after.some(e => e.type === 'spawn') && after.some(e => e.type === 'loadout') &&
      qa.me.alive && qa.stats().me.alive && qa.specs.vector.mag === 40 && qa.specs.pistol.mag === 23;
  });
  // No controller call, number key or other switch before this first shot.
  await inspect(vector, 40, 'respawn-vector-first-shot', true);
  const revived = await sample(host);
  assert.equal(revived.life, dead.life + 1);
  assert.deepEqual([revived.local.hp, revived.server.hp], [100, 100]);
  assert.deepEqual(await host.evaluate(() => qa.commands
    .filter(c => c.type === 'equip' && c.phase === 'live' && c.weapon === 'vector')
    .map(c => c.deaths)), [revived.server.deaths], 'Expected a single Vector switch on respawn');
  await host.keyboard.press('2');
  await inspect(pistol, 23, 'respawn-pistol-first-shot', true);
  await host.keyboard.press('1');
  await inspect(vector, 39, 'respawn-vector-retained');
  await host.keyboard.press('2');
  await inspect(pistol, 22, 'respawn-pistol-retained');
}

async function scarPhotos(host, guest) {
  const [seenByHost, seenByGuest] = await Promise.all([
    remoteModel(host, guestScar, 30), remoteModel(guest, scar, 30),
  ]);
  assert.notEqual(seenByHost.rig.variant, seenByGuest.rig.variant);
  await Promise.all([aim(guest, 'side'), aim(host, 'watch')]);
  await photo(host, 'remote-scar-irons');
  await Promise.all([aim(host, 'side'), aim(guest, 'watch')]);
  await photo(guest, 'remote-scar-prism');
  await check('Two simultaneous SCAR-H builds observed on opposite rigs', { seenByHost, seenByGuest });
}

async function closeups(host, guest) {
  // TDM respawns behind cover. Only after all gameplay checks and timeline
  // capture, place both pistols at 4 m with 15 rounds and 5000 HP for photos.
  await guest.keyboard.press('2');
  await wait(guest, () => qa.me.weapon === 'pistol' && !qa.me.cooldown);
  await control({ Weapon: WEAPON_BY_ID.pistol.wireId, Ammo: 15 });
  await both(page => wait(page, () => qa.me.hp === 5000 && qa.peer.hp === 5000 &&
    Math.abs(Math.hypot(qa.stats().me.x - qa.peer.x, qa.stats().me.z - qa.peer.z) - 4) < .1));
  await Promise.all([aim(host, 'side'), aim(guest, 'watch')]);
  await guest.keyboard.down('w');
  try {
    await wait(guest, () => Math.hypot(qa.me.x - qa.peer.x, qa.me.z - qa.peer.z) < 2.7);
  } finally { await guest.keyboard.up('w'); }
  await wait(guest, () => Math.hypot(qa.stats().me.vx, qa.stats().me.vz) < .05);
  await aim(guest, 'watch');
  const extended = await remoteModel(guest, pistol, 15);
  await photo(guest, 'remote-extended-pistol');
  await host.keyboard.press('1');
  const primary = await remoteModel(guest, vector, 39);
  await photo(guest, 'remote-vector-holo');
  await check('Photos only after repositioning and resetting both pistols to 15 rounds', { extended, primary });
}

const timeline = page => page.evaluate(() => ({
  view: qa.sample(), events: qa.events, commands: qa.commands, transitions: qa.transitions,
  specs: qa.specs, page: qa.page(), gear: qa.gear,
  ...(qa.gear && { remote: qa.stats()?.remoteActors?.find(a => a.id === qa.opponent), aim: qa.aim }),
}));
await mkdir(out, { recursive: true });
console.log(out);
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  const host = await open(browser, 'L'), guest = await open(browser, 'M');
  await join(host, guest);
  if (requireGear) await scarPhotos(host, guest);
  await inspect(scar, 30, 'initial-scar-first-shot', true);
  await changeDuringLife(host);
  await eliminate(host, guest);
  report.timeline = await both(timeline);
  for (const { commands, events } of report.timeline) {
    assert.equal(commands.filter(c => c.type === 'scene-ready').length, 1);
    assert.equal(events.filter(e => e.type === 'welcome').length, 1);
    assert.deepEqual(events.filter(e => e.type === 'error' || e.type === 'equip-rejected'), []);
  }
  const { commands, events } = report.timeline[0];
  assert.deepEqual(commands.filter(c => c.type === 'shot').map(c => c.weapon), ['scar', 'pistol', 'vector', 'pistol']);
  assert.equal(events.slice(events.findIndex(e => e.type === 'round-start')).filter(e => e.type === 'loadout').length, 1);
  if (requireGear) {
    for (const trace of report.timeline) verifyGear(trace);
    await check('Both reliable gear feeds contain only the currently held non-stock parts',
      report.timeline.map(({ gear }) => ({ hello: gear.hello, frames: gear.frames.length,
        patches: gear.frames.filter(frame => Object.hasOwn(frame, 'seat')).length })));
    await closeups(host, guest);
  }
  await control({ Action: 'end' });
  await both(p => wait(p, () => qa.room?.phase === 'over' && qa.page() === 'end', null, 45000));
  for (const page of [guest, host]) {
    await click(page, '#pg-end [data-act=tomenu]');
    await wait(page, () => qa.page() === 'main' && qa.closed() && !document.querySelector('#training-layer') && !qa.net.writer);
    if (engine) assert.deepEqual(await page.evaluate(() => [typeof window.GH, typeof window.GHProgress,
      document.querySelector('#mastery .ms.eq')?.dataset.w]), ['undefined', 'undefined', page === host ? 'vector' : 'scar']);
  }
  assert.deepEqual(report.blocked, []);
  assert.deepEqual(report.errors, []);
  report.ok = true;
  console.log('PASS', out + '/report.json');
} catch (error) {
  report.failure = error.stack;
  report.diagnostics = await both(async (page, i) => {
    const room = engine ? await page.evaluate(() => ({
      page: qa.page(), stage: qa.stats()?.stage, phase: qa.room?.phase, preview: document.querySelector('#gs-view')?.dataset.preview,
      online: document.querySelector('#online-error:not([hidden])')?.textContent,
      loading: document.querySelector('#match-loading:not([hidden]) [role="status"]')?.textContent,
      sync: document.querySelector('[data-toy-save-state]')?.textContent,
      weapon: document.querySelector('#gs-tabs .tab.on')?.dataset.w, part: document.querySelector('#gs-opts .opt.on')?.dataset.id,
    })).catch(String) : await readRoomDiagnostics(page);
    const client = await timeline(page).catch(String);
    await photo(page, 'failure-' + i).catch(() => {});
    return { room, client };
  });
  throw error;
} finally {
  report.finished = new Date();
  try { await save(); } finally { await browser.close(); }
}
