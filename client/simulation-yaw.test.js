import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, motion, colliderOverlaps } from './simulation.js';

// A 20-degree wall along its local x axis, a 35-degree low slab, and ground.
const colliders = [
  { min: [-20, -0.5, -20], max: [20, 0, 20] },
  { min: [-4, 0, -0.1], max: [4, 3, 0.1], yaw: -20 * Math.PI / 180 },
  { min: [6, 0, -2], max: [9, 0.18, 2], yaw: 35 * Math.PI / 180 },   // centred at (7.5, 0)
];
const bounds = { minX: -30, maxX: 30, minZ: -30, maxZ: 30 };
const at = (lx, lz, ry) => ({ x: lx * Math.cos(ry) + lz * Math.sin(ry), z: -lx * Math.sin(ry) + lz * Math.cos(ry) });

test('rotated wall blocks head-on and slides at axis-aligned speed', () => {
  const w = new World(colliders, bounds);
  const ry = -20 * Math.PI / 180;
  const normal = { x: Math.sin(ry), z: Math.cos(ry) }, along = { x: Math.cos(ry), z: -Math.sin(ry) };
  let m = motion({ ...at(-3, 1.2, ry), y: 0, ground: true });
  for (let i = 0; i < 120; i++) w.move(m, { forward: 1, right: 0, yaw: Math.atan2(normal.x, normal.z), buttons: 0 });
  const d = m.x * normal.x + m.z * normal.z;
  assert.ok(d > 0.419 && d < 0.43, `stopped ${d} m from the rotated wall`);
  m = motion({ ...at(-3, 0.43, ry), y: 0, ground: true });
  for (let i = 0; i < 60; i++) w.move(m, { forward: 1, right: 0, yaw: Math.atan2(-along.x, -along.z), buttons: 0 });
  const flat = new World([colliders[0], { min: [-4, 0, -0.1], max: [4, 3, 0.1] }], bounds);
  const ref = motion({ x: -3, y: 0, z: 0.43, ground: true });
  for (let i = 0; i < 60; i++) flat.move(ref, { forward: 1, right: 0, yaw: Math.atan2(-1, 0), buttons: 0 });
  const progress = m.x * along.x + m.z * along.z;
  assert.ok(progress > ref.x - 0.15, `slid ${progress + 3} m, axis-aligned gives ${ref.x + 3}`);
});

test('rotated slab supports the player, steps up and raycasts with a world normal', () => {
  const w = new World(colliders, bounds);
  const ry = 35 * Math.PI / 180;
  const dir = { x: Math.cos(ry), z: -Math.sin(ry) };
  const m = motion({ x: 7.5 - 2.5 * dir.x - 0.6 * Math.sin(ry), y: 0, z: -2.5 * dir.z - 0.6 * Math.cos(ry), ground: true });
  for (let i = 0; i < 45; i++) w.move(m, { forward: 1, right: 0, yaw: Math.atan2(-dir.x, -dir.z), buttons: 0 });
  assert.ok(Math.abs(m.y - 0.18) < 1e-9 && m.ground, `y=${m.y} ground=${m.ground}`);
  const hit = w.raycast({ x: 8, y: 2, z: 0 }, { x: 0, y: -1, z: 0 }, 10);
  assert.ok(hit && Math.abs(hit.distance - 1.82) < 1e-9 && hit.normal.y === 1, 'downward ray misses the slab top');
  const side = w.raycast({ x: 7.5 - 6 * dir.x, y: 0.09, z: -6 * dir.z }, { x: dir.x, y: 0, z: dir.z }, 20);
  assert.ok(side && Math.abs(side.distance - 4.5) < 1e-9, 'side ray distance');
  assert.ok(Math.abs(side.normal.x + dir.x) < 1e-9 && Math.abs(side.normal.z + dir.z) < 1e-9, 'normal must be rotated back to world space');
  assert.ok(colliderOverlaps(colliders[1], ...Object.values(at(0, 0.4, -20 * Math.PI / 180)), 0.32));
});
