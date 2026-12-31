import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCordonSupplies } from './modes/cordon-supplies.js';
import { drawCordonContacts } from './modes/cordon-radar.js';

test('sensor expiration follows game time and reveals only nearby infected by default', () => {
  const observer = { x: 5, z: 3 }, drone = { x: 14, z: 0 };
  const contacts = [{ x: 3, z: 4 }, { x: 2, z: 12 }];
  const state = { relay: { point: [5, 9, 3], status: '清除圈内感染者' },
    supplies: [{ pos: [3, 1, 0], kind: 'med' }], flight: {}, self: { scan: .8 } };
  function capture(age) {
    const marks = [];
    drawCordonContacts((...m) => marks.push(m), state, contacts, observer, drone, age);
    return marks;
  }
  const active = capture(.7);
  assert.equal(active.length, 5);
  assert.deepEqual(active[0], [5, 3, 3, '#ff6249', true]);
  assert.deepEqual(active[2], [14, 0, .58, '#93cbff']);
  assert.deepEqual(capture(.8), active.slice(0, 4));
});

test('co-op supply graphics run on injected time, reset on replay and release both scene layers', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), objects = new Set();
  const layers = { share: root => objects.add(root), forget: root => objects.delete(root) };
  const props = Object.fromEntries(['drone', 'med', 'ammo'].map(key => [key, { root: new THREE.Group() }]));
  const view = createCordonSupplies({ gfx: { scene, camera }, layers }, { THREE, props }, 'cordon-field');
  assert.equal(objects.size, 2);
  const state = { self: {}, flight: { job: 'med', age: 0, target: [2, 0, 4] },
    supplies: [{ pos: [8, 0, 5], kind: 'ammo' }] };
  view.update(state, .1, [], 2);
  const parked = view.drone.clone();
  view.update(state, 0, [], 2);
  assert.ok(view.drone.equals(parked));
  view.update(state, .1, [], 2.5);
  assert.ok(!view.drone.equals(parked));
  view.toggleTorch();
  assert.equal(view.torch, true);
  view.reset();
  assert.equal(view.torch, false);
  assert.equal(props.drone.root.visible, false);
  view.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(camera.children.length, 0);
  assert.equal(objects.size, 0);
});

function markerScene(t) {
  const camera = new THREE.PerspectiveCamera(67.5, 1152 / 648, .06, 2500);
  camera.position.y = 1.62;
  const scene = new THREE.Scene();
  const props = Object.fromEntries(['drone', 'med', 'ammo'].map(key => [key, { root: new THREE.Group() }]));
  const view = createCordonSupplies({ gfx: { scene, camera } }, { THREE, props }, 'cordon-field');
  t.after(() => view.dispose());
  return { camera, view, markers: scene.getObjectByProperty('isInstancedMesh', true) };
}

test('infected markers stay small at the spectator eye, when aimed and on portrait displays', t => {
  const { camera, view, markers } = markerScene(t);
  const point = new THREE.Vector3(), matrix = new THREE.Matrix4();
  const vertices = markers.geometry.getAttribute('position');
  for (const [width, height, fov, pitch, yaw] of [
    [1152, 648, 67.5, 0, 0], [1152, 648, 24, .57, 1.8], [390, 844, 80, .57, -2.4],
  ]) {
    camera.aspect = width / height;
    camera.fov = fov;
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const head = new THREE.Vector3(0, pitch ? 0 : .53, -.95).applyQuaternion(camera.quaternion).add(camera.position);
    view.update({}, .016, [{ x: head.x, y: head.y - 2.15, z: head.z }]);
    assert.equal(markers.count, 1);
    markers.getMatrixAt(0, matrix);
    const bounds = new THREE.Box2();
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(matrix).project(camera);
      bounds.expandByPoint(new THREE.Vector2(point.x * width / 2, point.y * height / 2));
    }
    const size = bounds.getSize(new THREE.Vector2());
    const span = Math.max(size.x, size.y) / Math.min(width, height);
    assert.ok(span > .02 && span < .031, 'projected marker fraction ' + span);
  }
});

test('distant infected keep their original size, scan range and single 22-instance batch', t => {
  const { camera, view, markers } = markerScene(t);
  const matrix = new THREE.Matrix4();
  const enemies = [.2, -camera.near / 2, -9, -15].map(z => ({ x: 0, y: 0, z }));
  const state = { self: { scan: 1 } };
  view.update(state, .016, enemies, 1);
  assert.equal(markers.count, 1);
  view.update(state, .016, enemies, .9);
  assert.equal(markers.count, 2);
  markers.getMatrixAt(1, matrix);
  assert.equal(matrix.getMaxScaleOnAxis(), 1);
  assert.equal(matrix.elements[14], -15);
  assert.equal(markers.geometry.parameters.radius, .17);
  assert.equal(markers.material.color.getHex(), 0xff633d);
  view.update(state, .016, Array(30).fill(enemies.at(-1)));
  assert.equal(markers.count, 22);
  view.reset();
  assert.equal(markers.count, 0);
});
