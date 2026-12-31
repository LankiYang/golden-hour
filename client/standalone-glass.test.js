import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PaneCollisions } from './glass-state.js';
import { World } from './simulation.js';
import { createStandaloneGlass } from './standalone-glass.js';

const room = (round, revision = 0, panes = []) => ({ type: 'room', room: 'solo', round, glass: { revision, panes } });

test('a single glass draw serves real aligned and rotated maps, with no conflicting UV cells', () => {
  for (const map of ['hotel/3', 'terminal/4', 'nuketown/3']) {
    const defs = JSON.parse(readFileSync(new URL(`../assets/maps/${map}/world.json`, import.meta.url))).glass;
    const scene = new THREE.Scene();
    const view = createStandaloneGlass({ THREE, scene, defs });
    assert.equal(scene.children.length, 1);
    const { geometry, material } = scene.children[0];
    assert.equal(geometry.index.count, defs.length * 6);
    assert.equal(material.forceSinglePass, true);
    const texels = material.alphaMap.image.data;
    view.event(room(1, 4, defs.map(({ id }) => ({ id, broken: true }))));
    assert.equal(texels.filter(x => x === 0).length, defs.reduce((n, d) => n + d.nx * d.ny, 0));
    view.dispose();
    assert.equal(scene.children.length, 0);
  }
});

test('authoritative holes, old events and new rounds are isolated per scene', () => {
  const scene = new THREE.Scene();
  const defs = [{ id: 0, axis: 0, pos: 0, a0: -1, a1: 1, y0: 0, y1: 2, ox: 3, oz: 7,
    nx: 4, ny: 4, yaw: Math.PI / 2, support: 'frame' }];
  const view = createStandaloneGlass({ THREE, scene, defs });
  const { geometry, material } = scene.children[0];
  assert.deepEqual([...geometry.attributes.position.array.slice(0, 3)], [2, 0, 7]);
  const { data, width } = material.alphaMap.image;
  const hit = { type: 'glass', round: 2, revision: 3, pane: { id: 0, broken: true } };
  view.event(room(2, 1, [{ id: 0, broken: false, mask: btoa('\x02\x04') }]));
  assert.equal(data[3], 0);
  assert.equal(data[(2 * width + 2) * 2 + 1], 0);
  view.event({ ...hit, revision: 1 });
  view.event({ ...hit, revision: 2, pane: { id: 0, broken: false, mask: '@' } });
  assert.equal(data.filter(v => v === 0).length, 2);
  view.event(hit);
  assert.equal(data.filter(v => v === 0).length, 16);
  view.event({ type: 'round-start', round: 3 });
  view.event(hit);
  assert.ok(data.every(v => v === 255));
  let released = 0;
  for (const res of [geometry, material, material.alphaMap]) res.addEventListener('dispose', () => released++);
  view.dispose();
  view.dispose();
  view.event(room(4, 1, [hit.pane]));
  assert.equal(released, 3);
  assert.ok(data.every(v => v === 255));
});

test('maps with no panes allocate no scene resources', () => {
  const scene = new THREE.Scene();
  const view = createStandaloneGlass({ THREE, scene });
  view.event(room(1));
  view.dispose();
  assert.equal(scene.children.length, 0);
});

test('real terminal and bus windows open their collision at the rendered pane on confirmed shatter', () => {
  for (const map of ['terminal/4', 'nuketown/3']) {
    const data = JSON.parse(readFileSync(new URL(`../assets/maps/${map}/world.json`, import.meta.url)));
    const scene = new THREE.Scene();
    const view = createStandaloneGlass({ THREE, scene, defs: data.glass });
    const panes = new PaneCollisions(data.glass);
    const world = new World([...data.colliders, ...panes.boxes], data.bounds, data.requireSupport);
    // Pane zero is the bus windscreen in Nuketown. Probe with the sliding
    // height (0.95 m) to fit between its sill and roof, not through either.
    const mesh = scene.children[0], vertices = mesh.geometry.attributes.position;
    const x = (vertices.getX(0) + vertices.getX(2)) / 2;
    const z = (vertices.getZ(0) + vertices.getZ(2)) / 2;
    const blocker = () => world.blockerAt(x, vertices.getY(0) + .01, z, .95);
    const holes = () => mesh.material.alphaMap.image.data.filter(v => !v).length;
    function deliver(e) { panes.receive(e); view.event(e); }
    const { nx, ny } = data.glass[0];
    const mask = Buffer.alloc(Math.ceil(nx * ny / 8));
    mask[0] = 1;
    deliver(room(4, 1, [{ id: 0, broken: false, mask: mask.toString('base64') }]));
    assert.equal(holes(), 1);
    assert.equal(blocker(), panes.boxes[0]);
    const hit = { type: 'glass', round: 4, revision: 2, pane: { id: 0, broken: true } };
    deliver(hit);
    assert.equal(holes(), nx * ny);
    assert.equal(blocker(), null);
    deliver({ type: 'round-start', round: 5 });
    deliver(hit);
    assert.equal(holes(), 0);
    assert.equal(blocker(), panes.boxes[0]);
    view.dispose();
  }
});
