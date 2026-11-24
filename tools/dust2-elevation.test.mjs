import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dust2Layout } from './map-source/dust2-layout.mjs';
import { World, motion } from '../client/simulation.js';

const registry = JSON.parse(fs.readFileSync(new URL('../assets/maps/catalog.json', import.meta.url)));
const version = registry.maps.find(map => map.id === 'dust2').version;
const world = JSON.parse(fs.readFileSync(new URL(`../assets/maps/dust2/${version}/world.json`, import.meta.url)));
const gameplay = JSON.parse(fs.readFileSync(new URL(`../assets/maps/dust2/${version}/gameplay.json`, import.meta.url)));
const collisionWorld = new World(world.colliders, world.bounds);

function nearest(point) {
  let best = { i: -1, d: Infinity };
  world.nodes.forEach((node, i) => {
    const d = node.pos.reduce((sum, value, axis) => sum + (value - point[axis]) ** 2, 0);
    if (d < best.d) best = { i, d };
  });
  return best;
}

function distances(start) {
  const d = new Int32Array(world.nodes.length).fill(-1), queue = [start];
  d[start] = 0;
  for (let at = 0; at < queue.length; at++) {
    const i = queue[at];
    for (const next of world.nodes[i].links) if (d[next] < 0) {
      d[next] = d[i] + 1;
      queue.push(next);
    }
  }
  return d;
}

test('Dust II elevation landmarks produce continuous, traversable routes', () => {
  const room = id => dust2Layout.rooms.find(item => item.id === id);
  assert.equal(room('a_site').y, 0);
  assert.equal(room('pit').y, -2.4);
  assert.equal(room('short_ledge').y, 2.5);
  assert.equal(room('ct_spawn').y, -3.5);

  let maxRise = 0;
  for (let i = 0; i < world.nodes.length; i++) for (const j of world.nodes[i].links)
    maxRise = Math.max(maxRise, Math.abs(world.nodes[i].pos[1] - world.nodes[j].pos[1]));
  assert.ok(maxRise <= 0.43, `largest connected ground step is ${maxRise.toFixed(3)} m`);

  const spawnNodes = gameplay.spawns.map(spawn => nearest(spawn.pos).i);
  const anchors = Object.values(gameplay.anchors).flat().map(point => nearest(point).i);
  for (const spawn of spawnNodes) {
    const reachable = distances(spawn);
    for (const anchor of anchors) assert.ok(reachable[anchor] >= 0, 'every spawn must reach both bombsites');
  }
  for (const spawn of gameplay.spawns) {
    const [x, y, z] = spawn.pos;
    const blocked = world.colliders.some(c =>
      x + .32 > c.min[0] + .001 && x - .32 < c.max[0] - .001 &&
      z + .32 > c.min[2] + .001 && z - .32 < c.max[2] - .001 &&
      y + 1.8 > c.min[1] + .002 && y < c.max[1] - .002);
    assert.equal(blocked, false, `spawn at ${spawn.pos.join(',')} overlaps a wall or prop`);
  }
});

test('Dust II navigation clears real walls and cover and obeys the movement step limit', () => {
  for (const node of world.nodes) {
    const [x, y, z] = node.pos;
    assert.equal(collisionWorld.blockedAt(x, y, z, 1.8), false, `blocked navigation node ${node.pos}`);
    for (const next of node.links) {
      const end = world.nodes[next].pos;
      assert.ok(end[1] - y <= .42, `unclimbable link from ${node.pos} to ${end}`);
      for (const t of [.25, .5, .75])
        assert.equal(collisionWorld.blockedAt(x + (end[0] - x) * t, Math.max(y, end[1]), z + (end[2] - z) * t, 1.8),
          false, `navigation crosses an obstacle from ${node.pos} to ${end}`);
    }
  }
});

test('Dust II key elevation routes can be walked in both directions without jumping', () => {
  const routes = [
    ['catwalk rise', [[-9, 0, -5], [-18, 2.5, -5]]],
    ['short descent', [[-33, 2.5, -12], [-39, 1.25, -12], [-39, 1.25, -26], [-46, 0, -26]]],
    ['pit to A ramp', [[-48.25, -2.4, -14], [-48.25, 0, -23]]],
    ['CT mid', [[0, -3.5, -40], [0, 0, -16]]],
    ['CT to A', [[0, -3.5, -40], [0, -3.4, -35.5], [-14, -3.44, -35.5], [-18, -2.95, -34.2], [-44, 0, -34.2]]],
    ['lower tunnel stairs', [[7, 0, -2], [19, -1.5, -2]]],
    ['lower tunnel rise', [[19, -1.5, 4], [19, -1.125, 9.5], [20.5, 0, 16]]],
  ];
  for (const [name, route] of routes) for (const points of [route, [...route].reverse()]) {
    const [x, y, z] = points[0], player = motion({ x, y, z });
    for (const target of points.slice(1)) {
      let reached = false;
      for (let tick = 0; tick < 1200; tick++) {
        const dx = target[0] - player.x, dz = target[2] - player.z;
        if (Math.hypot(dx, dz) < .12) { reached = true; break; }
        collisionWorld.move(player, { forward: 1, right: 0, yaw: Math.atan2(-dx, -dz), buttons: 0 });
        assert.ok(Number.isFinite(player.y) && player.y > -4, `${name}: fell through the ground`);
      }
      assert.ok(reached, `${name}: stuck at ${[player.x, player.y, player.z]} heading to ${target}`);
    }
    assert.ok(Math.abs(player.y - points.at(-1)[1]) < .22, `${name}: wrong final ground height`);
  }
});
