import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { shotFeedback } from './online-feedback.js';
import { createTrainingFx } from './training-fx.js';
import { playerShotDistance, visitPellets } from './shot-pattern.js';

const patterns = JSON.parse(readFileSync(new URL('../internal/game/testdata/shot-pattern.json', import.meta.url)));
function recorder() {
  const rays = [];
  return {
    rays,
    raycast(origin, dir, range) {
      rays.push({ origin: origin.toArray(), dir: dir.toArray(), range });
      return null;
    },
  };
}
function checkPattern(world, sample, origin) {
  assert.equal(world.rays.length, sample.rays.length);
  world.rays.forEach(({ dir, range, origin: emitted }, i) => {
    assert.deepEqual(emitted, origin.toArray());
    assert.equal(range, sample.range);
    assert.ok(new THREE.Vector3(...dir).distanceTo(new THREE.Vector3(...sample.rays[i])) < 1e-12,
      'trace ' + i + ' must follow the Go firing plane');
  });
}
for (const sample of patterns) {
  const { yaw, pitch, spread, range, muzzle, underbarrel } = sample;
  test('local shotgun effects match Go, yaw ' + yaw + ', pitch ' + pitch + ' ' + muzzle + ' ' + underbarrel, () => {
    const origin = new THREE.Vector3(3, 1.62, 5);
    const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const initial = dir.clone();
    const me = { id: 1 };
    const weapon = { id: 'shotgun', pellets: 8 };
    const world = recorder();
    let tracers = 0;
    const ctx = { match: { actors: [] }, fx: { tracer: () => tracers++ } };
    const scene = { world, ctx, specs: [{ ...weapon, spread }] };
    // The original weapon callback uses degrees. Its independent bloom must
    // never override the actual weapon spec received from Go, in radians.
    shotFeedback(scene, me, origin, dir, origin, range, { weapon, spread: 15 });
    checkPattern(world, sample, origin);
    assert.equal(tracers, 3);
    assert.deepEqual(dir, initial);
    world.rays.length = 0;
    shotFeedback(scene, {}, origin, dir, origin, range, { weaponId: 'shotgun' });
    assert.equal(world.rays.length, 1, 'a remote shot has no known build');

    const gfx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() };
    let sounds = 0;
    const fx = createTrainingFx({ THREE, gfx, world, audio: { play: () => sounds++ } });
    const event = { type: 'shot', local: true, id: 1, weapon: 'shotgun',
      x: origin.x, y: origin.y, z: origin.z, dx: dir.x, dy: dir.y, dz: dir.z,
      spread, range, pellets: 8 };
    world.rays.length = 0;
    fx.event(event, me);
    checkPattern(world, sample, origin);
    assert.equal(sounds, 1, 'one trigger produces one gunshot');
    fx.dispose();
    assert.equal(gfx.scene.children.length, 0);
  });
}
test('single shots, unknown and malformed spread never multiply traces', () => {
  const dir = { x: 0, y: 0, z: -1 };
  for (const [count, spread] of [[1, .03], [undefined, undefined], [8, NaN], [8, 0], [8, Infinity], [1e8, .05]]) {
    const rays = [];
    visitPellets(dir, count, spread, (...row) => rays.push(row));
    assert.deepEqual(rays, [[0, 0, -1, 0]]);
  }
});

test('M12 glancing pellets miss the head, and only closer props can interrupt a body trace', () => {
  const me = { team: 1 }, weapon = { id: 'shotgun', pellets: 8, spread: .045 };
  const enemy = { alive: true, team: 0, pos: new THREE.Vector3(.34, 0, -4) };
  const ally = { ...enemy, team: 1, pos: new THREE.Vector3(0, 0, -1) };
  const origin = new THREE.Vector3(0, 1.62, 0), dir = new THREE.Vector3(0, 0, -1);
  const ends = [], triggers = [];
  const scene = {
    specs: [weapon], world: recorder(), _propHit: {},
    ctx: { match: { actors: [me, ally, enemy] }, fx: { tracer: (_, end) => ends.push(end.distanceTo(origin)) } },
  };
  shotFeedback(scene, me, origin, dir, origin, 45, { weapon });
  assert.ok(Math.abs(ends[0] - 45) < 1e-9, 'first pellet passes .276 m from the head center');
  enemy.pos.x = 0;
  origin.y = 1;
  let propDistance = 3.9;
  scene.mapRuntime = { physics: {
    raycastProps(x, y, z, dx, dy, dz, limit, out) {
      if (propDistance >= limit) return false;
      Object.assign(out, { t: propDistance, body: {}, nx: 0, ny: 0, nz: 1 });
      return true;
    },
    impulse() { triggers.push(propDistance); },
  } };
  shotFeedback(scene, me, origin, dir, origin, 45, { weapon });
  assert.equal(triggers.length, 0, 'a prop behind the body receives no impulse');
  propDistance = 2;
  shotFeedback(scene, me, origin, dir, origin, 45, { weapon });
  assert.equal(triggers.length, 8, 'a friendly in front leaves the nearer prop exposed');
  assert.equal(playerShotDistance(origin, dir, 3, enemy.pos, 1.8), 3);
  assert.equal(playerShotDistance(origin, dir, 45, enemy.pos, .95), 45);
  assert.equal(playerShotDistance(origin, dir, 45, { x: 0, y: 0, z: -.1 }, 1.8), 0);
});

test('remote traces use the shooter’s team, including when the local viewer is spectating', () => {
  const origin = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(0, 0, -1);
  const row = { id: 1, protected: true };
  const player = { team: 1, alive: true, pos: new THREE.Vector3(0, 0, -1) };
  const shooter = { team: 0, alive: true, pos: new THREE.Vector3() };
  const ally = { ...shooter, pos: new THREE.Vector3(0, 0, -2) };
  const target = { ...player, pos: new THREE.Vector3(0, 0, -4) };
  const ends = [];
  const scene = { net: { id: 1 }, player, world: recorder(), lastSnapshot: { players: [row] },
    ctx: { match: { actors: [player, shooter, ally, target] }, fx: { tracer: (_, end) => ends.push(end.z) } } };
  function fire() { shotFeedback(scene, shooter, origin, dir, origin, 45, { weaponId: 'shotgun' }); }
  fire();
  row.protected = false;
  fire();
  player.alive = false;
  fire();
  scene.room = { modeAdapter: 'zombies' };
  fire();
  assert.deepEqual(ends, [-3.7, -.7, -3.7, -45]);
});

test('training only sparks for pellets reaching the wall through the sampled poses', () => {
  const gfx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() };
  const world = { raycast: () => ({ distance: 12, normal: { x: 0, y: 0, z: 1 } }) };
  const fx = createTrainingFx({ THREE, gfx, world, audio: { play() {} } });
  const lines = gfx.scene.children.find(child => child.isLineSegments);
  const me = { id: 1, team: 1, alive: true, connected: true, x: 0, y: 0, z: 0 };
  const enemy = { ...me, id: 2, team: 0, x: 1, z: -2, deaths: 0 };
  const shot = { type: 'shot', local: true, id: 1, weapon: 'shotgun', x: 0, y: 1.62, z: 0,
    dx: 0, dy: 0, dz: -1, range: 45, spread: .045, pellets: 8 };
  const frame = p => ({ players: [me, p], byId: new Map([[1, me], [2, p]]) });
  function sparks(patch, coop = false) {
    const a = frame({ ...enemy, x: -1 }), b = frame({ ...enemy, ...patch });
    const state = { snapshots: { a, b, t: .5 } };
    if (coop) state.zombies = [];
    fx.event(shot, me, null, state);
    fx.update(0, me, 0, false, state);
    const count = lines.visible ? lines.geometry.drawRange.count / 2 : 0;
    fx.update(1, me, 0, false, state);
    return count;
  }
  assert.equal(sparks({}), 0, 'the drawn head between snapshots blocks all eight pellets');
  for (const patch of [{ team: 1 }, { protected: true }, { alive: false }, { connected: false },
    { sliding: true }, { crouch: true }, { deaths: 1 }, { z: -26 }]) {
    assert.equal(sparks(patch), 16, JSON.stringify(patch));
  }
  assert.equal(sparks({}, true), 16, 'co-op players never absorb one another’s pellets');
  const partial = sparks({ x: 1.4 });
  assert.ok(partial > 0 && partial < 16, 'intersect each pellet independently');
  fx.dispose();
});
