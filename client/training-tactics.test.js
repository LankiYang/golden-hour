import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createRadar, radarPings, standings, withTacticalDisplay } from './training-tactics.js';
import { navigationSpacing, renderRadarPlan } from './maps/radar-plan.js';
import { createCordonSquad } from './modes/cordon-radar.js';

const operator = (id, team, kills, deaths) => ({
  id, team, kills, deaths, connected: true, alive: true, score: kills * 100, name: '干员 ' + id,
});

function tacticalFixture() {
  const media = Object.assign(new EventTarget(), { matches: true });
  const doc = {
    defaultView: { matchMedia: () => media },
    createElement: tag => tag === 'table' ? {
      createCaption: () => ({ append() {} }), createTHead: () => ({ insertRow: () => ({ append() {} }) }),
      createTBody: () => ({ rows: [] }),
    } : {},
  };
  const panel = { ownerDocument: doc, firstElementChild: { children: [{}, {}] }, lastElementChild: { append() {} } };
  const radar = { ownerDocument: doc, width: 320, getContext: () => ({}) };
  const root = Object.assign(new EventTarget(), { ownerDocument: doc, append() {} });
  const toggle = Object.assign(new EventTarget(), { setAttribute() {} });
  const scope = { querySelector: selector => ({
    '#hud': root, '#score-toggle': toggle, '#standings': panel, '#radar': radar,
  })[selector] };
  return { scope, media, toggle, panel };
}

test('tactical display forwards confirmed unlocks and account changes, including on older HUDs', () => {
  const { scope } = tacticalFixture();
  const controller = new AbortController(), calls = [];
  const display = withTacticalDisplay({
    unlock(item) { calls.push(item); }, clearUnlocks() { calls.push('clear'); },
  }, controller.signal, scope);
  const item = { w: 'acr', weaponUnlock: true };
  display.unlock(item);
  display.clearUnlocks();
  const legacy = withTacticalDisplay({}, controller.signal, scope);
  legacy.unlock(item);
  legacy.clearUnlocks();
  assert.deepEqual(calls, [item, 'clear']);
  controller.abort();
});

test('both keyboard and touch boards suspend rewards on the same frame and the layout listener is released', () => {
  const { scope, media, toggle, panel } = tacticalFixture();
  const controller = new AbortController(), calls = [];
  const display = withTacticalDisplay({
    update(...args) { calls.push(args.slice(6)); },
  }, controller.signal, scope);
  const state = { me: { id: 1, life: 1, team: 0 }, players: [], scores: [0, 0] };
  const frame = scoreboard => display.update(.01, state, 0, 0, 'irons', null, { scoreboard });
  display.screen('playing', state);
  frame(true);
  assert.equal(panel.hidden, false);
  frame(false);
  assert.equal(panel.hidden, true);
  toggle.dispatchEvent(new Event('click'));
  frame(false);
  assert.equal(panel.hidden, false);
  media.dispatchEvent(Object.assign(new Event('change'), { matches: false }));
  frame(false);
  toggle.dispatchEvent(new Event('click'));
  frame(false);
  assert.equal(panel.hidden, true);
  assert.deepEqual(calls, [[true, true], [false, true], [true, true], [true, false], [false, false]]);
  controller.abort();
  assert.equal(getEventListeners(media, 'change').length, 0);
});

test('a team-one player sees their own team first, with the last elimination reflected in the final ranking', () => {
  const me = operator(1, 1, 3, 2), mate = operator(2, 1, 3, 1), opponent = operator(3, 0, 5, 0);
  const state = { me, players: [mate, opponent], room: { phase: 'live', players: [me, mate, opponent] } };
  assert.deepEqual(standings(state).map(team => team.map(p => p.id)), [[2, 1], [3]]);
  state.room = { phase: 'over', players: [operator(1, 1, 4, 2), mate, operator(3, 0, 5, 1)] };
  const [ours, theirs] = standings(state);
  assert.equal(ours[0].name, '你');
  assert.equal(ours[0].score, 400);
  assert.equal(theirs[0].deaths, 1);
  assert.equal(state.me.score, 300);
});

test('radar reports only the last opposing muzzle, never a moving opponent, and expires it on game time', () => {
  const me = operator(1, 1, 0, 0), opponent = operator(2, 0, 0, 0);
  const state = { me, players: [opponent, operator(3, 1, 0, 0)], phase: 'live' };
  const r = radarPings(), e = { id: 2, type: 'shot', x: 4, z: 5 };
  for (const ignore of [{ local: true }, { id: 3 }, { id: 1 }, { suppressed: true }, { z: NaN }])
    r.event({ ...e, ...ignore }, state);
  assert.equal(r.pings.size, 0);
  r.event(e, state);
  opponent.x = 30;
  r.advance(1, state);
  assert.equal(r.pings.get(2).x, 4);
  r.advance(.25, state);
  assert.equal(r.pings.size, 0);
  r.event(e, state);
  r.event({ type: 'kill', victim: 2 }, state);
  assert.equal(r.pings.size, 0);
  r.event(e, state);
  opponent.team = 1;
  r.advance(.1, state);
  assert.equal(r.pings.size, 0);
});

test('the radar handles fractional grids, vertical links, and irregular maps with no regular pitch', () => {
  const grid = [{ pos: [1.1, 0, 0], links: [1, 3] }, { pos: [2.8, 0, 0], links: [0, 2] },
    { pos: [4.5, 0, 0], links: [1] }, { pos: [1.1, 4, 0], links: [0] }];
  assert.equal(navigationSpacing(grid), 1.7);
  const lines = [], rects = [];
  const context = { save() {}, restore() {}, scale() {}, translate() {}, beginPath() {}, stroke() {},
    fill() {}, rect() {}, moveTo() {}, lineTo: (...p) => lines.push(p), fillRect: (...p) => rects.push(p) };
  const canvas = { getContext() { return context; } };
  const bounds = { minX: -100, maxX: 100, minZ: -20, maxZ: 20 };
  renderRadarPlan(canvas, { nodes: grid, bounds });
  assert.equal(lines.length, 8);
  assert.ok(canvas.width <= 1024 && canvas.height <= 1024);
  renderRadarPlan(canvas, { nodes: [], bounds,
    colliders: [{ min: [1, 0, 0], max: [5, 2, 11] }, { min: [0, -1, -1], max: [1, 0, 0] }] });
  assert.equal(rects.length, 2);
  assert.deepEqual(rects.at(-1), [1, 0, 4, 11]);
});

test('co-op radar follows the interpolated teammate without changing the player or drawing a second self marker', () => {
  const rotations = [], observers = [], points = [];
  const ctx = { save() {}, restore() {}, scale() {}, translate() {}, fillRect() {}, clearRect() {}, drawImage() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {}, fill() {},
    rotate(angle) { rotations.push(angle); }, arc(x, z) { points.push([x, z]); } };
  const sheet = { getContext: () => ctx };
  const radar = createRadar({ width: 320, ...sheet, ownerDocument: { createElement: () => sheet } },
    (state, mark, observer) => { observers.push(observer); mark(1.5, 3, .5, 'red'); });
  radar.prepare({ bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }, colliders: [] });
  const me = { ...operator(1, 0, 0, 1), alive: false };
  const other = { ...operator(2, 0, 0, 0), x: 2, z: 4, yaw: .8 };
  const watching = { ...other, x: 1.5, z: 3, yaw: .65 };
  const state = { me, players: [other], coop: {} };
  radar.draw(.01, state, false, watching);
  assert.deepEqual(points, [[0, 0]]);
  assert.deepEqual(rotations, [.65, -0]);
  assert.equal(observers[0], watching);
  assert.equal(state.me, me);
  radar.draw(.01, state, false, null);
  assert.equal(observers.length, 1);
  radar.dispose();
  assert.equal(sheet.width, 0);
});

function squadFixture() {
  const me = { ...operator(1, 0, 0, 0), x: 0, z: 0, yaw: 0 };
  const mate = { ...operator(2, 0, 1, 0), x: -8, z: 0, yaw: 0, hp: 100 };
  const waiting = { ...operator(3, 0, 0, 0), x: 0, z: 1, yaw: 0, hp: 0, alive: false };
  const room = { round: 1, phase: 'live', modeAdapter: 'zombies', players: [me, mate, waiting].map(p => ({ ...p })) };
  const state = { me, players: [mate, waiting], phase: 'live', room, coop: {} };
  return { me, mate, waiting, room, state, squad: createCordonSquad() };
}

test('the rescue cue follows the closest casualty, never the spectator waiting for a seat', () => {
  const { squad, state, me, mate, waiting, room } = squadFixture();
  assert.equal(squad.update(state), undefined);
  Object.assign(mate, { hp: 0, alive: false });
  assert.equal(squad.update(state), '队友倒地 · 左侧 8m');
  const marks = [];
  squad.radar((...args) => marks.push(args));
  assert.deepEqual(marks, [[-8, 0, 0, '#ffcb60', false, 'rescue']]);
  me.yaw = Math.PI / 2;
  assert.equal(squad.update(state), '队友倒地 · 前方 8m');
  waiting.alive = true;
  squad.update(state);
  waiting.alive = false;
  assert.equal(squad.update(state), '2 人倒地 · 左侧 1m');
  waiting.deaths++;
  assert.equal(squad.update(state), '队友倒地 · 前方 8m');
  room.players[1].connected = false;
  assert.equal(squad.update(state), undefined);
  room.players[1].connected = true;
  assert.equal(squad.update(state), undefined);
  Object.assign(mate, { alive: true, hp: 40 });
  squad.update(state);
  Object.assign(mate, { hp: 0, alive: false });
  room.round++;
  assert.equal(squad.update(state), undefined);
});

test('a reliable infected knockdown can precede the first draw and a spawn removes the cue before the next frame', () => {
  const { squad, state, mate } = squadFixture();
  Object.assign(mate, { hp: 0, alive: false });
  const hit = { type: 'damage', weapon: 'zombie', id: mate.id, hp: 0 };
  squad.event({ ...hit, hp: 1 }, state);
  assert.equal(squad.update(state), undefined);
  squad.reset();
  squad.event(hit, state);
  assert.equal(squad.update(state), '队友倒地 · 左侧 8m');
  squad.event({ type: 'spawn', id: mate.id }, state);
  assert.equal(squad.update(state), undefined);
  squad.radar(() => assert.fail('revived teammate still marked'));
  squad.event(hit, state);
  mate.deaths++;
  assert.equal(squad.update(state), undefined);
  squad.event(hit, state);
  state.room.players.splice(1, 1);
  assert.equal(squad.update(state), undefined);
});

test('a late observer or reconnected player locates only casualties named in this round’s coop-state', () => {
  const { squad, state, room, me, mate, waiting } = squadFixture();
  Object.assign(mate, { hp: 0, alive: false });
  me.alive = false;
  state.coop = { round: 0, downed: [waiting.id] };
  squad.update(state);
  squad.radar(() => assert.fail('stale round marked a spectator'));
  state.coop = { round: 1, downed: [mate.id], self: { spectator: true } };
  assert.equal(squad.update(state), undefined);
  const marks = [];
  squad.radar((...args) => marks.push(args));
  assert.deepEqual(marks, [[-8, 0, 0, '#ffcb60', false, 'rescue']]);
  me.alive = true;
  assert.equal(squad.update(state), '队友倒地 · 左侧 8m');
  room.players[1].connected = false;
  state.coop = { round: 1, downed: [mate.id] };
  assert.equal(squad.update(state), undefined);
  room.players[1].connected = true;
  assert.equal(squad.update(state), undefined);
  state.coop = { round: 1, downed: [mate.id] };
  assert.equal(squad.update(state), '队友倒地 · 左侧 8m');
  state.coop = { round: 1 };
  assert.equal(squad.update(state), undefined);
  squad.radar(() => assert.fail('empty report retained a marker'));
});

test('a revive or bleed-out retires the marker before the next status message', () => {
  const { squad, state, mate } = squadFixture();
  Object.assign(mate, { hp: 0, alive: false });
  state.coop = { round: 1, downed: [mate.id] };
  squad.event({ type: 'spawn', id: mate.id }, state);
  assert.equal(squad.update(state), undefined);
  state.coop = { round: 1 };
  squad.event({ type: 'damage', weapon: 'zombie', id: mate.id, hp: 0 }, state);
  assert.equal(squad.update(state), '队友倒地 · 左侧 8m');
  state.coop = { round: 1, downed: [mate.id] };
  mate.deaths++;
  assert.equal(squad.update(state), undefined);
  state.coop = { round: 1, downed: [mate.id] };
  assert.equal(squad.update(state), undefined);
  state.room.players[1].deaths = mate.deaths;
  state.coop = { round: 1, downed: [mate.id] };
  assert.equal(squad.update(state), '队友倒地 · 左侧 8m');
  squad.reset();
  state.coop = { round: 1 };
  mate.alive = true;
  squad.update(state);
  state.coop = { round: 1 };
  mate.alive = false;
  assert.equal(squad.update(state), '队友倒地 · 左侧 8m');
});

test('a disconnected cooperative seat is hidden immediately even with a connected snapshot, keeping the original frame intact', () => {
  const { squad, state, room, mate } = squadFixture();
  const players = [state.me, ...state.players];
  const b = { players, byId: new Map(players.map(p => [p.id, p])) };
  state.snapshots = { a: b, b, t: .25 };
  assert.equal(squad.actorFrame(state), state.snapshots);
  room.players = room.players.map(p => p.id === mate.id ? { ...p, connected: false } : p);
  const filtered = squad.actorFrame(state);
  assert.equal(filtered.b.byId.has(mate.id), false);
  assert.deepEqual(filtered.b.players.map(p => p.id), [1, 3]);
  assert.equal(b.byId.get(mate.id), mate);
  assert.equal(mate.connected, true);
  assert.equal(standings(state)[0][0].name, '干员 2 · 已断线');
  state.snapshots = { a: b, b, t: .75 };
  assert.equal(squad.actorFrame(state).t, .75);
  assert.equal(squad.actorFrame(state).b, filtered.b);
  room.players = room.players.map(p => ({ ...p, connected: true }));
  assert.equal(squad.actorFrame(state), state.snapshots);
  assert.equal(standings(state)[0][0].name, '干员 2');
});

test('rescue crosses stay within the radar rim and disconnected bots remain visible only in competitive modes', () => {
  const { squad, state, room, mate, waiting } = squadFixture();
  const translations = [], colors = [];
  const ctx = { save() {}, restore() {}, scale() {}, clearRect() {}, drawImage() {}, beginPath() {}, arc() {},
    moveTo() {}, lineTo() {}, closePath() {}, stroke() {}, rotate() {},
    translate(x, z) { translations.push([x, z]); },
    fill() { colors.push(this.fillStyle); }, fillRect() { colors.push(this.fillStyle); } };
  const sheet = { getContext: () => ctx };
  const radar = createRadar({ width: 320, ...sheet, ownerDocument: { createElement: () => sheet } },
    (_, mark) => squad.radar(mark));
  radar.prepare({ bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 }, colliders: [] });
  waiting.alive = true;
  room.players[2].connected = false;
  squad.update(state);
  Object.assign(mate, { x: 100, alive: false, hp: 0 });
  squad.update(state);
  radar.draw(.1, state);
  assert.ok(translations.some(([x, z]) => x === 136 && z === 0));
  assert.equal(colors.filter(c => c === '#ffcb60').length, 2);
  assert.ok(!colors.includes('#72ddff'));
  mate.x = 0;
  squad.update(state);
  radar.draw(.1, state);
  assert.ok(translations.some(([x, z]) => x === 0 && z === -40));
  squad.reset();
  state.coop = null;
  for (const mode of ['teams', 'hardpoint']) {
    room.modeAdapter = mode;
    colors.length = 0;
    radar.draw(.1, state);
    assert.ok(colors.includes('#72ddff'));
    assert.ok(!standings(state)[0].some(p => p.name.includes('断线')));
  }
  radar.dispose();
});

test('north-up turns the view cone, keeps rescue crosses upright, and can switch off or resume rotating mid-round', () => {
  const angles = [];
  const ctx = { save() {}, restore() {}, scale() {}, translate() {}, fillRect() {}, clearRect() {}, drawImage() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {}, fill() {}, arc() {},
    rotate(angle) { angles.push(angle); } };
  const sheet = { getContext: () => ctx };
  const canvas = { width: 320, ...sheet, dataset: { minimap: 'fixed' }, ownerDocument: { createElement: () => sheet } };
  const radar = createRadar(canvas, (_, mark) => mark(5, 0, 1, 'red', false, 'rescue'));
  radar.prepare({ bounds: { minX: -16, maxX: 16, minZ: -16, maxZ: 16 }, colliders: [] });
  const me = { ...operator(1, 0, 0, 0), x: 0, z: 0, yaw: .7 };
  const state = { me, coop: {}, players: [] };
  radar.draw(.1, state, false);
  assert.deepEqual(angles, [0, -0, -.7, -0]);
  angles.length = 0;
  canvas.dataset.minimap = 'off';
  radar.draw(.1, state, false);
  assert.equal(canvas.hidden, true);
  assert.deepEqual(angles, []);
  canvas.dataset.minimap = 'rotate';
  radar.draw(.1, state, false);
  assert.equal(canvas.hidden, false);
  assert.deepEqual(angles, [.7, -.7, -0]);
  radar.dispose();
});
