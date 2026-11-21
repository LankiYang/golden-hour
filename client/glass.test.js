import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { OnlineGlass, glassCollider, validGlass } from './glass.js';
import { World } from './simulation.js';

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
