import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareTrainingWorld, trainingRoutes } from './maps/training-world.js';

test('K9 handles stale goals without displacing valid shortest paths', () => {
  const routes = trainingRoutes([
    { i: 0, links: [{ to: 1, c: 2 }, { to: 2, c: 8 }] },
    { i: 1, links: [{ to: 2, c: 3 }] },
    { i: 2, links: [] },
  ]);
  const goal = routes.row(2);
  assert.deepEqual([...goal.distance], [5, 3, 0]);
  assert.deepEqual([...goal.next], [1, 2, 2]);

  const missing = routes.row(2813);
  assert.deepEqual([...missing.distance], [1e9, 1e9, 1e9]);
  assert.deepEqual([...missing.next], [-1, -1, -1]);
  for (const bad of [-1, 0.5, 3, NaN, Infinity, undefined, '2']) {
    assert.equal(routes.row(bad), missing);
  }
  assert.equal(routes.row(2), goal);
  assert.deepEqual([...routes.row(0).next], [0, -1, -1]);
});

test('entering and leaving authored maps invalidates cached nodes on reused actors', () => {
  class Nav {
    nodes = [];
    add(x, y, z) { this.nodes.push({ i: this.nodes.length, x, y, z, links: [] }); }
  }
  class World { addCollider() {} }
  const nav = new Nav();
  nav.add(5, 0, 0);
  const hotelNodes = nav.nodes;
  const player = { e: {}, _k9n: 0 };
  const bot = { e: {}, corpses: [], _k9n: 0 };
  const k9 = { nn: 1, navDistance() {} };
  const match = { actors: [player, bot], bots: [bot], k9 };
  const engine = {
    ctx: {},
    debug: {
      player, match, nav, world: new World(), physics: { reset() {} },
      glass: { panes: [], reset() {} }, hotel: { inPool() {} }, fx: {},
    },
  };
  const restore = prepareTrainingWorld(engine, {
    colliders: [], spawns: [],
    nodes: [{ pos: [0, 0, 0], links: [1] }, { pos: [2, 0, 0], links: [] }],
  });
  assert.deepEqual(match.actors.map(actor => actor._k9n), [-1, -1]);
  assert.equal(k9.ghRoutes.row(1).next[0], 1);
  player._k9n = 0;
  bot._k9n = 1;

  restore();
  assert.equal(nav.nodes, hotelNodes);
  assert.equal(k9.ghRoutes, undefined);
  assert.deepEqual(match.actors.map(actor => actor._k9n), [-1, -1]);
});


test('training queries stop at the real face of a rotated wall and restore the native world', () => {
  const bundle = readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
  const code = /,Mw=(class\{.*?\});var ww=/s.exec(bundle)?.[1];
  assert.ok(code, 'native world must be available');
  const NativeWorld = new Function('const Gd=4,Nr=0.0001,Tg=0.001; return ' + code)();
  const world = new NativeWorld(), hotelRay = world.raycast;
  const nav = { constructor: class { nodes = []; add() {} }, add() {} };
  const engine = {
    ctx: {},
    debug: {
      player: { e: {} }, match: { actors: [], bots: [], k9: { navDistance() {} } },
      nav, world, physics: { reset() {} }, glass: { panes: [], reset() {} },
      hotel: { inPool() {} }, fx: {},
    },
  };
  const theta = Math.PI / 4, c = Math.cos(theta), s = Math.sin(theta);
  const wall = { min: [-4, 0, -.1], max: [4, 3, .1], yaw: theta };
  const floor = { min: [-6, -.4, -6], max: [6, 0, 6] };
  const step = { min: [1, 0, 2], max: [2.2, .2, 4], yaw: theta };
  const dispose = prepareTrainingWorld(engine, { colliders: [wall, floor, step], spawns: [], nodes: [] });
  try {
    const hit = {};
    assert.ok(world.raycast(2 * s, 1, 2 * c, -s, 0, -c, 10, hit));
    assert.ok(Math.abs(hit.t - 1.9) < 1e-8);
    assert.ok(Math.abs(hit.nx - s) < 1e-8 && Math.abs(hit.nz - c) < 1e-8);
    assert.equal(world.overlap(2.3, .4, 2.3, 2.5, 1, 2.5), null, 'empty corner inside the broad phase box');
    const actor = { x: 2 * s, y: .001, z: 2 * c, r: .32, h: 1.8, onGround: true };
    for (let i = 0; i < 30; i++) world.move(actor, -.1 * s, -.05, -.1 * c, { step: .42, snap: true });
    assert.ok(actor.x * s + actor.z * c > .418, 'movement cannot cross the wall');
    assert.ok(actor.hitWall);
    assert.equal(world.groundAt(1.6, 3, .22), .2);
    const walker = { x: .3, y: .001, z: 3, r: .32, h: 1.8, onGround: true };
    for (let i = 0; i < 9; i++) world.move(walker, .1, -.045, 0, { step: .42, snap: true });
    assert.ok(walker.y > .19 && walker.onGround, 'native step logic climbs the rotated tread');
  } finally {
    dispose();
  }
  assert.equal(world.raycast, hotelRay);
  assert.equal(world.cols.length, 0);
});
