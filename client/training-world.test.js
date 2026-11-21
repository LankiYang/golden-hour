import { test } from 'node:test';
import assert from 'node:assert/strict';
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
