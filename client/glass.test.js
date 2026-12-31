import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as glassState from './glass-state.js';
import * as legacy from './glass.js';
import { World } from './simulation.js';

const { OnlineGlass, attachRotatedTrainingGlass, glassCollider, mountMapGlass, validGlass } = legacy;

const def = { id: 0, axis: 2, pos: -2, a0: -2, a1: 2, y0: 0, y1: 3, nx: 20, ny: 15, support: 'frame' };
const room = (round = 1, panes = [], revision = 0) => ({ type: 'room', room: 'test', mapId: 'hotel', mapVersion: '1', round, glass: { revision, panes } });
function fixture() {
  const calls = [], pane = { ...def, w: 4, h: 3, total: 300, col: {} };
  const native = { panes: [pane], intact: { visible: true, instanceMatrix: {}, setMatrixAt() {} }, shards: { visible: true },
    scene: { remove() {} }, time: 1, _lastCrack: 0,
    hooks: { audio: { glassCrack: () => calls.push('crack') }, fx: { chips: () => calls.push('chips'), glassBurst: () => calls.push('burst') } },
    reset() { pane.alive = null; pane.mesh = null; pane.count = 300; pane.gone = false; pane.cascade = null; pane.col.off = false; },
    _ensure(p) { if (!p.alive) { p.alive = new Uint8Array(300).fill(1); p.crack = new Float32Array(300); p.mesh = { geometry: { attributes: { position: { array: new Float32Array(5400) } }, dispose() {} } }; } },
    _breakCell(p, i) { calls.push('shard'); p.alive[i] = 0; p.count--; }, _commit() {},
    hit() { calls.push('local hit'); }, shatter(p) { calls.push('shatter'); p.col.off = true; p.cascade = {}; }, bodyHit() {}, blast() {},
  };
  const original = native.hit, sync = new OnlineGlass(native, THREE);
  const boxes = [glassCollider(def)], mask = Buffer.alloc(38); mask[0] = 1;
  const state = { id: 0, broken: false, mask: mask.toString('base64') };
  return { sync, native, pane, boxes, state, calls, original };
}
test('legacy glass exports share the renderer-independent state and mask decoder', () => {
  for (const key of ['GlassState', 'decodeGlassMask', 'glassCollider', 'paneRotated', 'validGlass'])
    assert.equal(legacy[key], glassState[key], key);
  const state = new glassState.GlassState();
  const pane = { id: 0, broken: false, mask: Buffer.alloc(38, 1).toString('base64') };
  state.receive(room(1, [pane], 4));
  assert.equal(glassState.decodeGlassMask(def, state.states.get(0)).length, 38);
  assert.equal(glassState.decodeGlassMask(def, { mask: 'AA==' }), null);
  state.receive({ type: 'glass', round: 1, revision: 3, pane: { id: 0, broken: true } });
  assert.equal(state.states.get(0), pane);
  state.receive({ ...room(), room: 'next' });
  assert.equal(state.states.size, 0);
});

test('glass validation and movement geometry have a bounded map-authored schema', () => {
  assert.ok(validGlass([def]));
  assert.equal(validGlass([{ ...def, nx: 1e8 }]), false);
  assert.equal(validGlass([{ ...def, pos: NaN }]), false);
  assert.equal(validGlass([{ ...def, id: 3 }]), false);
  const world = new World([glassCollider(def)]);
  assert.ok(world.blockedAt(0, 0, -2, 1.8));
  assert.equal(world.raycast({ x: 0, y: 1.62, z: 0 }, { x: 0, y: 0, z: -1 }), null, 'native bullets penetrate transparent panes');
});
test('late join buffers authoritative holes during loading and reconstructs silently', () => {
  const { sync, pane, boxes, state, calls } = fixture();
  sync.receive(room());
  sync.receive({ type: 'glass', round: 1, revision: 1, pane: state });
  sync.attach(room(), [def], boxes);
  assert.equal(pane.count, 299); assert.equal(pane.alive[0], 0); assert.deepEqual(calls, []);
  assert.equal(sync.revision, 1, 'an older roster cannot overwrite events received during loading');
  assert.equal(boxes[0].noMove, false, 'bullet holes alone do not remove body collision');
});
test('confirmed glass effects play once, reset next round, and restore singleplayer methods', () => {
  const { sync, native, pane, boxes, state, calls, original } = fixture();
  sync.attach(room(), [def], boxes);
  const hit = { type: 'glass', round: 1, revision: 1, pane: state, a: 0, y: 1.62, dir: [0, 0, -1], radius: .2 };
  sync.receive(hit, true); sync.receive(hit, true);
  assert.deepEqual(calls, ['shard', 'crack', 'chips', 'burst']);
  native.hit(); assert.equal(calls.includes('local hit'), false, 'client physics cannot invent permanent holes');
  sync.receive({ ...hit, revision: 2, pane: { id: 0, broken: true } }, true);
  assert.equal(boxes[0].noMove, true); assert.ok(pane.cascade);
  sync.receive({ type: 'round-start', round: 2 });
  assert.equal(pane.count, 300); assert.equal(boxes[0].noMove, false);
  sync.receive({ ...hit, revision: 99 }, true);
  assert.equal(pane.count, 300, 'old round events cannot break the next round');
  sync.dispose(); assert.equal(native.hit, original); assert.equal(sync.states.size, 0);
});
test('fully destroyed late-join panes produce no historical debris; other maps have no hotel glass', () => {
  const { sync, native, pane, boxes, calls } = fixture();
  sync.attach(room(1, [{ id: 0, broken: true }], 1), [def], boxes);
  assert.ok(pane.gone); assert.equal(boxes[0].noMove, true); assert.deepEqual(calls, []);
  sync.attach({ ...room(), room: 'other', mapId: 'sublevel' }, [], []);
  assert.equal(native.intact.visible, false); assert.equal(native.shards.visible, false);
  assert.equal(sync.states.size, 0);
});
test('non-hotel maps with mounted authored glass sync destruction and cleanly restore hotel glass on leave', () => {
  const { sync, native, boxes, state, calls } = fixture();
  const termDef = { id: 0, axis: 2, pos: -8.5, a0: -12, a1: -8, y0: 4.05, y1: 6.85, nx: 12, ny: 8, support: 'frame' };
  const hotelPanes = native.panes, hotelIntact = native.intact;
  const hotelEnv = { tag: 'hotel' }, termEnv = { tag: 'terminal' };
  const removed = [];
  const scene = { remove(obj) { removed.push(obj); } };
  let addedToHotelWorld = 0;
  native.world = { addCollider() { addedToHotelWorld++; return { off: false }; }, groundAt() { return 0; } };
  native.material = { envMap: hotelEnv, envMapIntensity: 1.25, needsUpdate: false };
  native.addPane = ({ axis, pos, a0, a1, y0, y1, support, cell }) => {
    const p = { id: native.panes.length, axis: axis === 'x' ? 0 : 2, pos, a0, a1, y0, y1,
      w: a1 - a0, h: y1 - y0, nx: Math.round((a1 - a0) / cell), ny: Math.round((y1 - y0) / cell),
      support, count: 96, total: 96, col: native.world.addCollider() };
    native.panes.push(p);
    return p;
  };
  let disposedIntact = 0;
  native.build = () => {
    native.intact = {
      visible: true, layers: { set() {} }, instanceMatrix: {}, setMatrixAt() {},
      geometry: { dispose() { disposedIntact++; } }, dispose() { disposedIntact++; },
    };
  };
  native.shards.layers = { set() {} };
  const mounted = mountMapGlass(native, scene, [termDef], {
    envMap: termEnv,
    colliders: [{ min: [-20, 2.85, -16], max: [0, 3.2, -8], noMove: false }],
  });
  assert.equal(addedToHotelWorld, 0, 'mounting GLTF glass must never pollute native hotel world colliders');
  assert.equal(native.panes.length, 1);
  assert.equal(native.material.envMap, termEnv);
  assert.equal(native.world.groundAt(-10, -10, 5.0), 3.2, 'shard floor height resolves against mounted map colliders');
  assert.equal(hotelIntact.visible, false);

  const termRoom = { type: 'room', room: 'term-1', mapId: 'terminal', mapVersion: '4', round: 1, glass: { revision: 0, panes: [] } };
  const termBoxes = [glassCollider(termDef)];
  sync.attach(termRoom, [termDef], termBoxes);
  assert.equal(sync.renderable, true, 'mounted non-hotel glass renders in online matches');
  assert.equal(native.intact.visible, true);
  assert.equal(native.shards.visible, true);
  sync.receive({ type: 'glass', round: 1, revision: 1, pane: { id: 0, broken: true }, a: -10, y: 5, dir: [0, 0, 1], power: 1 }, true);
  assert.equal(termBoxes[0].noMove, true);
  assert.ok(calls.includes('shatter'));

  mounted.dispose();
  assert.equal(removed.length, 1);
  assert.equal(disposedIntact, 2);
  assert.equal(native.panes, hotelPanes);
  assert.equal(native.intact, hotelIntact);
  assert.equal(hotelIntact.visible, true);
  assert.equal(native.material.envMap, hotelEnv);
});

// A pane authored in a rotated local frame (the school bus is parked at an angle).
// Axis 0 with yaw = 90 deg lands in the world plane z = oz, spanning x in [ox-1, ox+1].
const rotated = { id: 0, axis: 0, pos: 0, a0: -1, a1: 1, y0: 0, y1: 2, nx: 4, ny: 4, support: 'frame', yaw: Math.PI / 2, ox: 3, oz: 5 };

test('rotated panes validate, collide in their own frame and never reach the native renderer', () => {
  assert.ok(validGlass([rotated]));
  assert.equal(validGlass([{ ...rotated, yaw: NaN }]), false);
  assert.equal(validGlass([{ ...rotated, oz: Infinity }]), false);
  const box = glassCollider(rotated);
  assert.ok(Math.abs(box.yaw - Math.PI / 2) < 1e-12);
  assert.ok(Math.abs((box.min[0] + box.max[0]) / 2 - 3) < 1e-9 && Math.abs((box.min[2] + box.max[2]) / 2 - 5) < 1e-9);
  const world = new World([box]);
  assert.ok(world.blockedAt(3, 0, 5, 1.8), 'the rotated pane blocks movement');
  assert.equal(world.blockedAt(5.5, 0, 5, 1.8), false, 'past the end of the rotated pane');
  assert.equal(world.raycast({ x: 3, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }), null, 'bullets penetrate transparent panes');
  // Axis-aligned panes keep their exact previous collider shape.
  assert.deepEqual(glassCollider(def), { min: [-2, 0, -2.035], max: [2, 3, -1.965], noMove: false, noRay: true, surf: 'glass', paneId: 0 });
  const native = { panes: [], intact: { visible: true }, shards: { visible: true }, reset() {},
    addPane(p) { this.panes.push({ ...p }); return this.panes[this.panes.length - 1]; }, build() {} };
  const mounted = mountMapGlass(native, { add() {}, remove() {} }, [rotated], { THREE });
  assert.equal(native.panes.length, 0, 'rotated panes must not be mounted as axis-aligned native panes');
  mounted.dispose();
});

test('rotated panes render from the server mask, break, reset and dispose', () => {
  const calls = [], meshes = [];
  const scene = { add(m) { m.parent = this; meshes.push(m); }, remove(m) { const i = meshes.indexOf(m); if (i >= 0) meshes.splice(i, 1); m.parent = null; } };
  const native = { panes: [], intact: { visible: true }, shards: { visible: true }, scene, time: 1, _lastCrack: 0,
    hooks: { audio: { glassCrack: () => calls.push('crack') }, fx: { chips: () => calls.push('chips'), glassBurst: () => calls.push('burst') } },
    reset() {}, hit() {}, shatter() {}, bodyHit() {}, blast() {} };
  const sync = new OnlineGlass(native, THREE);
  const boxes = [glassCollider(rotated)];
  const room = { type: 'room', room: 'bus', mapId: 'nuketown', mapVersion: '1', round: 1, glass: { revision: 0, panes: [] } };
  sync.attach(room, [rotated], boxes);
  assert.equal(meshes.length, 1);
  assert.equal(native.intact.visible, false, 'no axis-aligned panes, so the native mesh stays hidden');
  const mesh = meshes[0];
  assert.ok(Math.abs(mesh.rotation.y - Math.PI / 2) < 1e-12 && mesh.position.x === 3 && mesh.position.z === 5);
  const arr = mesh.geometry.attributes.position.array;
  assert.equal(arr.length, 16 * 18);
  const mask = Buffer.alloc(Math.ceil(16 / 8)); mask[0] = 1;
  sync.receive({ type: 'glass', round: 1, revision: 1, pane: { id: 0, broken: false, mask: mask.toString('base64') }, a: -0.75, y: 0.25, dir: [0, 0, 1], radius: 0.2 }, true);
  assert.ok(arr.slice(0, 18).every(v => v === 0), 'the shot cell is gone');
  assert.ok(arr.slice(18, 36).some(v => v !== 0), 'neighbouring cells stay');
  assert.equal(boxes[0].noMove, false, 'bullet holes alone do not remove body collision');
  assert.deepEqual(calls, ['crack', 'chips', 'burst']);
  sync.receive({ type: 'glass', round: 1, revision: 2, pane: { id: 0, broken: true } }, true);
  assert.ok(arr.every(v => v === 0), 'a broken pane leaves no geometry');
  assert.equal(boxes[0].noMove, true);
  sync.receive({ type: 'round-start', round: 2 });
  assert.ok(arr.some(v => v !== 0), 'the next round restores the pane');
  assert.equal(boxes[0].noMove, false);
  sync.dispose();
  assert.equal(meshes.length, 0, 'rotated meshes are removed with the session');
});


test('rotated training panes take shots, block walking and release collision on shatter', () => {
  const scene = new THREE.Scene();
  const originalRay = () => false;
  const native = {
    panes: [], intact: { visible: true }, shards: { visible: true },
    raycast: originalRay, reset() {}, bodyHit() { return false; }, hit() {}, blast() {},
    addPane() {}, build() {},
  };
  const mounted = mountMapGlass(native, scene, [rotated], { THREE });
  const collider = { off: false };
  const dispose = attachRotatedTrainingGlass(native, [rotated], () => collider);
  try {
    const hit = {};
    assert.equal(native.raycast(2.7, .7, 2, 0, 0, 1, 10, hit), true);
    assert.equal(hit.t, 3);
    assert.equal(native.raycast(2.7, .7, 2, 0, 0, 1, 2, {}), false, 'a nearer wall wins');
    native.hit(hit.pane, hit.a, hit.y, new THREE.Vector3(0, 0, 1));
    assert.equal(native.raycast(2.7, .7, 2, 0, 0, 1, 10, {}), false, 'shot opened a hole');
    assert.equal(collider.off, false, 'the rest of the pane still blocks the body');
    assert.equal(native.bodyHit(hit.pane, 3, 1, 5, 0, 0, 2, false), false);
    assert.equal(native.bodyHit(hit.pane, 3, 1, 5, 0, 0, 6, false), true);
    assert.equal(collider.off, true);
    native.reset();
    assert.equal(collider.off, false);
    assert.equal(native.raycast(2.7, .7, 2, 0, 0, 1, 10, {}), true);
  } finally {
    dispose();
    mounted.dispose();
  }
  assert.equal(native.raycast, originalRay);
  assert.equal(scene.children.length, 0);
});
