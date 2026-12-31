import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Engine } from './engine.js';
import { prepareTeamSpectator } from './modes/team-spectator.js';
import { prepareCordonHud } from './modes/cordon-hud.js';
import { createOnlineActorView } from './online-actor-view.js';
import { createRemote, pruneRemotes } from './remote-actors.js';
import { SceneLayers } from './scene-layers.js';
import { loadStandaloneThree } from './three-runtime.js';

const THREE = await loadStandaloneThree();
const row = (id, changes) => ({
  id, team: 0, name: 'P' + id, x: id, y: 1, z: -2, yaw: 0, pitch: 0, vx: 0, vz: 0, deaths: 0,
  ground: true, connected: true, alive: id !== 1, weapon: 'ar', reload: 0, ...changes,
});
const index = players => new Map(players.map(p => [p.id, p]));

class Element extends EventTarget {
  children = [];
  attributes = [];
  get childNodes() { return this.children; }
  querySelectorAll() { return []; }
  append(node) { this.children.push(node); }
  setAttribute() {}
  remove() { this.removed = true; }
  set innerHTML(html) {
    if (html.includes('role="status"')) this.children = [new Element(), new Element(), new Element()];
  }
}

async function fixture(t, independent = true) {
  const { window, document, self, createImageBitmap } = globalThis;
  t.after(() => Object.assign(globalThis, { window, document, self, createImageBitmap }));
  const classes = new Set();
  let watch;
  globalThis.window = new EventTarget();
  globalThis.document = {
    body: { classList: { add: c => classes.add(c), remove: c => classes.delete(c) } },
    querySelector: () => ({ after: el => { watch = el; } }),
    createElement: () => new Element(), getElementById: () => new Element(),
  };
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const uniforms = { uLowHealth: { value: 1 }, uHurt: { value: 1 } };
  const gfx = { scene, camera, uniforms };
  const player = { ...row(1), pos: new THREE.Vector3() };
  const mapUpdate = (_, target) => target;
  const map = { update: mapUpdate };
  const runtime = {
    player, game: { state: 'playing' }, ctx: { gfx, hud: { map } }, input: {},
    updateDeathCamera() { camera.position.set(-99, 0, 0); },
    createRemote: p => createRemote(p, player, { scene, createCharacter: () => ({
      root: new THREE.Group(), setWeapon() {}, update() {}, resets: 0, reset() { this.resets++; },
    }) }),
  };
  const engine = new Engine({ id: 1 }, { runtime });
  engine.phase = 'live';
  engine.predicted = {};
  if (independent) {
    globalThis.self = globalThis;
    globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
    const view = await createOnlineActorView({ THREE, gfx, layers: new SceneLayers(scene),
      fetcher: async url => new Response(await readFile(url)) });
    t.after(() => view.dispose());
    engine.setOnlineActorView(view);
  }
  function snapshot(rows) {
    const players = [row(1), ...rows];
    engine.lastSnapshot = { players };
    engine.roster = index(players);
    pruneRemotes(engine.remotes, engine.roster, player.team);
    for (const p of rows) if (!engine.remotes.has(p.id)) engine.createRemote(p);
  }
  function draw(rows, before = rows, dt = .016) {
    engine.stream.sample = () => ({ a: { byId: index(before) }, b: { players: rows, byId: index(rows) }, t: .5 });
    engine.update(dt);
  }
  const radar = () => map.update(.016, player);
  const visible = () => engine.onlineActorView.stats().actors.filter(p => p.visible).map(p => p.id);
  const controls = () => watch;
  return { engine, camera, map, player, mapUpdate, snapshot, draw, radar, controls, visible, classes, uniforms };
}

test('late join follows the sampled teammate before mode culling and radar, with no native rig', async t => {
  const { engine, snapshot, draw, radar, camera, controls, visible, classes, uniforms, player, map, mapUpdate } = await fixture(t);
  const hud = prepareCordonHud(engine, () => false);
  const ally = row(2, { x: 5, pitch: .5, yaw: -Math.PI + .1, crouch: true });
  const before = row(2, { x: 3, pitch: -.25, yaw: Math.PI - .1 });
  const enemy = row(3, { team: 1 }), other = row(4, { x: 9, sliding: true });
  const rows = [enemy, ally, other];
  snapshot([enemy, { ...ally, sliding: true }, other]);
  assert.equal(engine.remotes.get(2).rig, undefined);
  const late = { self: { spectator: true }, wave: 2 };
  const culledAt = [];
  engine.modeFrame = (_, watching) => { culledAt.push([camera.position.x, watching]); hud.render(late); };
  draw(rows, [before]);
  assert.equal(radar(), player);
  draw(rows, [before]);
  assert.deepEqual(culledAt, [[-99, false], [4, true]]);
  assert.deepEqual(camera.position.toArray(), [4, 1 + 1.03, -2]);
  assert.deepEqual(camera.rotation.toArray(), [.125, Math.PI, 0, 'YXZ']);
  assert.deepEqual([radar().id, radar().pos.x, radar().yaw, radar().team], [2, 4, Math.PI, 0]);
  assert.deepEqual([uniforms.uLowHealth.value, uniforms.uHurt.value], [0, 0]);
  assert.ok(classes.has('gh-spectating'));
  assert.deepEqual(visible(), [3, 4]);
  const watch = controls(), [, label, next] = watch.children;
  assert.match(label.textContent, /P2/);
  next.dispatchEvent(new Event('click'));
  engine.modeSpectate(); // A control can switch targets before another actor pass.
  assert.equal(radar().id, 4);
  assert.equal(camera.position.y, 1 + .78);
  assert.deepEqual(visible(), [3, 2]);
  globalThis.window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'ArrowLeft' }));
  draw(rows);
  assert.deepEqual(visible(), [3, 4]);
  assert.equal(radar().id, 2);
  player.alive = true;
  engine.modeSpectate();
  assert.equal(radar(), player);
  assert.deepEqual(visible(), [3, 2, 4]);
  assert.ok(watch.hidden && !classes.has('gh-spectating'));
  const standing = { self: { down: 0 }, wave: 2 };
  hud.render(standing);
  player.alive = false;
  engine.modeFrame = null;
  draw(rows);
  assert.ok(watch.hidden, 'a stale standing state cannot suppress rescue');
  hud.render({ self: { down: 5 }, wave: 2 });
  draw(rows);
  assert.ok(watch.hidden);
  hud.render({ self: { down: 0 }, wave: 2 });
  draw(rows);
  assert.equal(radar().id, 2);
  hud.dispose();
  assert.ok(watch.removed && !classes.has('gh-spectating'));
  assert.deepEqual(visible(), [3, 2, 4]);
  assert.equal(engine.modeSpectate, undefined);
  assert.equal(map.update, mapUpdate);
});

test('team changes, disconnects and fading casualties cannot lend a camera', async t => {
  const { engine, snapshot, draw, controls, radar, camera, visible, player } = await fixture(t);
  const dispose = prepareTeamSpectator(engine);
  const enemy = row(2, { team: 1, x: 50 }), ally = row(2), other = row(3);
  snapshot([ally, other]);
  draw([enemy]);
  assert.equal(camera.position.x, -99);
  assert.ok(controls().hidden);
  assert.equal(engine.onlineActorView.spectatorBody(2, 0), null);
  draw([row(1, { team: 1 }), ally]);
  assert.ok(controls().hidden, 'the local player was on the other side in the rendered frame');
  draw([ally], [enemy]);
  assert.equal(camera.position.x, 2);
  assert.ok(controls().children[0].disabled, 'a new teammate is absent from the sampled frame');
  draw([ally, other]);
  assert.equal(controls().children[0].disabled, false);
  engine.roster.set(2, enemy);
  draw([ally, other]);
  assert.equal(radar().id, 3);
  assert.deepEqual(visible(), [2]);
  engine.roster.delete(3);
  draw([ally, other]);
  assert.equal(radar(), player);
  assert.deepEqual(visible(), [2, 3]);
  snapshot([ally, { ...other, connected: false }]);
  draw([ally, other]);
  assert.equal(radar().id, 2);
  assert.deepEqual(visible(), [3]);
  const dead = { ...ally, alive: false };
  snapshot([dead]);
  draw([dead]);
  assert.equal(radar(), player);
  assert.deepEqual(visible(), [2], 'fall animation survives the camera release');
  assert.equal(engine.onlineActorView.spectatorBody(2, 0), null);
  snapshot([ally]);
  draw([dead], [dead], 1.5);
  assert.deepEqual(visible(), []);
  assert.ok(controls().hidden);
  draw([ally], [dead]);
  assert.equal(radar().id, 2);
  snapshot([]);
  draw([]);
  assert.deepEqual(engine.onlineActorView.stats().actors, []);
  assert.ok(controls().hidden);
  dispose();
});

test('native defusal still watches teammates without resetting a hidden gait or resurrecting a casualty', async t => {
  const { engine, snapshot, draw, radar, player, controls, camera } = await fixture(t, false);
  const previous = engine.modeSpectate = () => {};
  const dispose = prepareTeamSpectator(engine);
  const ally = row(2, { pitch: -.7 }), enemy = row(3, { team: 1 });
  snapshot([enemy, ally]);
  engine.modeSpectate();
  assert.ok(controls().hidden, 'no pose until the first render');
  const rig = engine.remotes.get(2).rig;
  draw([enemy, ally]);
  draw([enemy, ally]);
  assert.equal(radar().id, 2);
  assert.equal(camera.rotation.x, -.7);
  assert.equal(camera.position.y, 1 + 1.62);
  assert.equal(rig.resets, 0);
  assert.ok(!rig.root.visible && engine.remotes.get(3).rig.root.visible);
  draw([enemy, ally], [enemy, { ...ally, team: 1 }]);
  assert.ok(controls().hidden && rig.root.visible, 'never follow a native interpolation from an enemy');
  draw([enemy, ally]);
  draw([enemy, { ...ally, alive: false }]);
  assert.equal(radar(), player);
  assert.equal(rig.root.visible, false);
  draw([enemy, ally]);
  assert.equal(rig.resets, 1);
  engine.phase = 'countdown';
  engine.modeSpectate();
  assert.ok(rig.root.visible && controls().hidden);
  engine.phase = 'live';
  draw([enemy, ally]);
  assert.equal(rig.root.visible, false);
  dispose();
  assert.ok(rig.root.visible);
  assert.equal(engine.modeSpectate, previous);
});
