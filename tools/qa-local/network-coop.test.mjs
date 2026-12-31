import assert from 'node:assert/strict';
import test from 'node:test';
import { CROUCH, World, motion, STEP } from '../../client/simulation.js';
import { createCanvas } from '@napi-rs/canvas';
import { createCordonSquad } from '../../client/modes/cordon-radar.js';
import { createRadar } from '../../client/training-tactics.js';
import { coopURL, downedView, legacyBundle, observeReports, verifyDowned, verifyShotStats, waitForKnockdown } from './network-coop.mjs';

test('co-op engine boots the independent page and rejects legacy scripts under versioned asset prefixes', () => {
  assert.equal(coopURL(false), 'http://127.0.0.1:18095/?online=engine&transport=webrtc');
  assert.equal(coopURL(true), 'http://127.0.0.1:18095/?runtime=engine&transport=webrtc');
  for (const file of ['/dist/game.js', '/assets/version/dist/game.js?v=3', '/assets/dist%2Fgame%2Ejs'])
    assert.equal(legacyBundle(new URL(file, coopURL(true))), true);
  for (const file of ['/assets/version/client/online-game.js', '/client/boot-engine.js', '/assets/maps/scene.glb'])
    assert.equal(legacyBundle(new URL(file, coopURL(true))), false);
});

test('independent report observation counts separate mounts and ignores animation changes', () => {
  const q = { reports: [], leaks: [] }, page = {};
  let emit;
  observeReports(page, q, class {
    constructor(callback) { emit = callback; }
    observe(target, options) { assert.equal(target, page); assert.deepEqual(options, { childList: true }); }
  });
  const mount = (score, award) => ({ addedNodes: [
    { matches: key => key === '.e-s', querySelectorAll: () => [score, 0].map(roll => ({ dataset: { roll: String(roll) } })) },
    { matches: key => key === '.e-cols', querySelector: key => key === '.e-xp, .e-career' && award,
      querySelectorAll: () => Array(award ? 2 : 1) },
  ] });
  emit([mount(1234, false), { addedNodes: [{}] }, mount(752, true)]);
  assert.deepEqual(q.reports, [{ scores: [1234, 0], awarded: false }, { scores: [752, 0], awarded: true }]);
  assert.deepEqual(q.leaks, ['report']);
});

test('guest walks into contact inside rescue range from every approach angle', () => {
  const world = new World([{ min: [-8, -1, -8], max: [8, 0, 8] }]);
  // Reproduce the failed relay formation. The original fixture put the guest 1 m
  // east, and infected already targeting the host prefer it by a factor .78.
  const host = { id: 87, x: 4, y: 0, z: 2, alive: true, protected: true };
  const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  for (let i = 0; i < 36; i++) {
    const angle = i * Math.PI / 18;
    const zombie = { id: 12, x: host.x + .8 * Math.cos(angle), y: 0, z: host.z + .8 * Math.sin(angle) };
    const me = { ...motion({ x: 5, y: 0, z: 2 }), alive: true };
    const q = { me, frame: { players: [host, me], zombies: [zombie] },
      look(yaw) { this.yaw = yaw; }, walk(on) { this.walking = on; } };
    for (let tick = 0; tick < 2 / STEP; tick++) {
      if (tick % Math.round(.05 / STEP) === 0) assert.ok(!waitForKnockdown(host.id, q));
      world.move(me, { forward: q.walking ? 1 : 0, right: 0, yaw: q.yaw, buttons: q.walking ? CROUCH : 0 });
      assert.ok(distance(me, host) < 1.5);
    }
    assert.ok(distance(me, zombie) < .78 * distance(host, zombie));
    assert.equal(q.walking, false);
  }
});

test('a wave on the protected host keeps one target through the windup, even as the nearest changes', () => {
  const host = { id: 351, x: 4, y: 0, z: 2, alive: true, protected: true };
  const me = { id: 352, x: 5, y: 0, z: 2, alive: true, protected: true };
  const west = { id: 10, x: 3.2, y: 0, z: 2 };
  const south = { id: 11, x: 4, y: 0, z: 3 };
  const q = { me, frame: { players: [host, me], zombies: [south, west] },
    look(yaw) { this.yaw = yaw; }, walk(on) { this.walking = on; } };
  assert.equal(waitForKnockdown(host.id, q), false);
  assert.equal(q.walking, false);
  me.protected = false;
  waitForKnockdown(host.id, q);
  assert.equal(q.walking, true);
  assert.equal(q.contact.id, west.id);
  assert.ok(q.contact.x < host.x);
  south.z = 2.6;
  waitForKnockdown(host.id, q);
  assert.equal(q.contact.id, west.id);
  q.frame.zombies = [];
  waitForKnockdown(host.id, q);
  assert.equal(q.walking, false);
});

test('a down requires a fresh server hit, the renderer HUD and a stopped guest', () => {
  const q = {
    me: { alive: false, hp: 0 }, coop: { self: { down: 24 } }, net: { id: 88 },
    offset: 1, events: [{ type: 'damage', id: 88, weapon: 'zombie', hp: 0 }],
    downedHud: () => true, walk(on) { this.walking = on; },
  };
  assert.equal(waitForKnockdown(87, q), false);
  assert.equal(q.walking, false);
  q.events.push(q.events[0]);
  assert.equal(waitForKnockdown(87, q), true);
  q.downedHud = () => false;
  assert.equal(waitForKnockdown(87, q), false);
});

test('both downs show the direction prompt and a painted rescue cross, and both exits erase it', () => {
  const me = { id: 87, team: 0, alive: true, connected: true, x: 5, z: 3, yaw: 2.5999999046325684, deaths: 0 };
  // First reproduce the recorded knockdown under the translucent view cone.
  const peer = { ...me, id: 88, x: 5.02699089050293, z: 3.7276458740234375 };
  const room = { round: 1, modeAdapter: 'zombies', players: [me, peer] };
  const s = { me, players: [peer], room, phase: 'live', round: 1, coop: { round: 1 } };
  const squad = createCordonSquad();
  const canvas = createCanvas(320, 320);
  canvas.ownerDocument = { createElement: () => createCanvas(1, 1) };
  const radar = createRadar(canvas, (_, mark) => squad.radar(mark));
  radar.prepare({ bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 }, colliders: [] });
  const q = {
    net: me, stats: () => s, get coop() { return s.coop; },
    downTrail: [s.coop], downLeaks: [],
    visible: key => key === '#radar' ? !canvas.hidden : !!q.prompt,
    hud: key => key === '#radar' ? canvas : { textContent: key === '.cordon-prompt' ? q.prompt : '' },
  };
  squad.update(s);
  radar.draw(.1, s);
  for (const stage of ['down', 'revived', 'down-again', 'bled-out']) {
    const down = stage.startsWith('down');
    if (stage === 'down-again') Object.assign(peer, { x: me.x + .7, z: me.z });
    Object.assign(peer, { alive: stage === 'revived', hp: stage === 'revived' ? 40 : 0, deaths: Number(stage === 'bled-out') });
    s.coop = down ? { round: 1, downed: [peer.id] } : { round: 1 };
    q.downTrail.push(s.coop);
    q.prompt = squad.update(s);
    const args = { id: peer.id, stage };
    assert.equal(downedView(args, q), false, 'stale radar still in view');
    radar.draw(.1, s);
    const host = downedView(args, q);
    assert.ok(host && (down ? host.gold > 300 : host.gold === 0));
    const guest = downedView(args, {
      net: peer, stats: () => ({ me: peer, round: 1, coop: { round: 1 } }), coop: { round: 1 },
      visible: () => false, downTrail: [{ round: 1 }], downLeaks: [],
    });
    verifyDowned([host, guest], peer.id, stage);
  }
  radar.dispose();
});

test('strict downed checks reject legacy omission, self listing, stale local state and shared data', () => {
  const absent = { round: 1 }, present = { round: 1, downed: [88] };
  const host = { viewer: 87, trail: [absent, present, absent], local: absent, leaks: [] };
  const guest = { viewer: 88, trail: [absent], local: absent, leaks: [] };
  const reject = (a, b) => assert.throws(() => verifyDowned([{ ...host, ...a }, { ...guest, ...b }], 88, 'revived'),
    assert.AssertionError);
  reject({ trail: [absent] });
  reject({ trail: [absent, { round: 1, downed: [87] }, absent] });
  reject({}, { trail: [absent, present, absent] });
  reject({ local: present });
  reject({ trail: [absent, present, { round: 1, downed: [] }] });
  reject({ leaks: ['room'] });
});

test('private shot totals distinguish a non-firing spectator, missing fields and legacy servers', () => {
  const views = [{ shots: 8, hits: 4, head: 1 }, { shots: 0, hits: 0, head: 0 }].map((expected, i) =>
    ({ id: 87 + i, expected, stats: { ...expected }, projected: { ...expected }, leaks: [],
      fired: String(expected.shots), roll: i ? '0' : '50' }));
  assert.equal(verifyShotStats(views, true), 'round-end');
  const dom = views.map(view => ({ ...view, projected: null }));
  assert.equal(verifyShotStats(dom, true, true), 'round-end');
  assert.throws(() => verifyShotStats(dom, true), /Incorrect report totals/);
  for (const edit of [{ fired: '7' }, { roll: '40' }, { stats: views[1].stats }, { leaks: ['report'] }])
    assert.throws(() => verifyShotStats([{ ...dom[0], ...edit }, dom[1]], true, true), assert.AssertionError);
  const invalid = update => {
    const pair = structuredClone(views);
    update(pair);
    assert.throws(() => verifyShotStats(pair, false), assert.AssertionError);
  };
  invalid(([host, guest]) => { guest.stats = host.stats; });
  invalid(([host]) => { host.stats.hits++; });
  invalid(([host]) => { host.projected.head++; });
  invalid(([, guest]) => { guest.leaks.push('room'); });
  invalid(([host]) => { host.roll = '49'; });
  invalid(([host]) => { delete host.stats; });
  const legacy = views.map(({ id, expected }) => ({ id, expected, leaks: [], projected: null, fired: '—', text: '—' }));
  assert.equal(verifyShotStats(legacy, false), 'legacy');
  assert.throws(() => verifyShotStats(legacy, true), /Missing private/);
  legacy[1].text = '0%';
  assert.throws(() => verifyShotStats(legacy, false), assert.AssertionError);
});
