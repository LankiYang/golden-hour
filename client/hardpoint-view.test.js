import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHardpointView, describeHardpointState } from './modes/hardpoint-view.js';
import { prepareHardpointHud, describeHardpointState as onlineDescription } from './modes/hardpoint.js';

function matchState() {
  return {
    phase: 'live',
    me: { team: 1, x: 0, y: 0, z: 0 },
    room: { modeId: 'hardpoint', modeState: {
      hillIndex: 2, hillName: '客机机舱', hillPos: { X: -24, Y: 3.15, Z: 20 }, hillRadius: 5.5,
      nextIndex: 3, nextName: '汉堡快餐区', nextPos: { X: 8, Y: 0, Z: 10 }, nextRadius: 6.2,
      remaining: 12, contested: true, counts: [1, 2], owner: -1,
    } },
  };
}

test('the view allocates only for hardpoint and uses the local team and the reported capture radii', () => {
  const scene = new THREE.Scene();
  const view = createHardpointView({ THREE, gfx: { scene } });
  const match = matchState();
  view.update(0, { ...match, room: { ...match.room, modeId: 'tdm' } });
  view.update(0, { ...match, room: { modeId: 'hardpoint' } });
  assert.equal(scene.children.length, 0);
  const state = match.room.modeState;
  view.update(0, match);
  const hill = scene.getObjectByName('gh-hardpoint-hill'), next = scene.getObjectByName('gh-hardpoint-next');
  assert.deepEqual(hill.position.toArray(), [-24, 3.15, 20]);
  assert.deepEqual(hill.scale.toArray(), [5.5, 1, 5.5]);
  assert.equal(hill.children.length, 3);
  assert.equal(next.visible, false);
  assert.equal(describeHardpointState(state, 1).status, '争夺中 2v1');
  for (const owner of [1, 0, -1]) {
    match.room.modeState = { ...state, contested: false, owner, remaining: 9 };
    view.update(.01, match);
    const expected = describeHardpointState(match.room.modeState, 1);
    for (const child of hill.children) assert.equal(child.material.color.getHex(), expected.colorHex);
  }
  assert.equal(next.visible, true);
  assert.deepEqual(next.position.toArray(), [8, 0, 10]);
  assert.deepEqual(next.scale.toArray(), [6.2, 1, 6.2]);
  match.room.modeState = { ...state, hillPos: state.nextPos, hillRadius: state.nextRadius, remaining: 60 };
  view.update(.1, match);
  assert.equal(next.visible, false);
  assert.deepEqual(hill.position.toArray(), [8, 0, 10]);
  view.update(0, { ...match, phase: 'over' });
  assert.equal(hill.visible, false);
  view.dispose();
});

test('rotation and pulse freeze outside live play and survive a graphics reset without wall-clock timers', () => {
  const scene = new THREE.Scene(), match = matchState();
  const view = createHardpointView({ THREE, gfx: { scene } });
  const preview = () => scene.getObjectByName('gh-hardpoint-next').visible;
  const opacity = () => scene.getObjectByName('gh-hardpoint-hill').children[0].material.opacity;
  view.update(0, match);
  view.update(4, { ...match, phase: 'countdown' });
  view.update(1, match);
  assert.equal(preview(), false);
  const pulse = opacity();
  view.update(65, { ...match, paused: true });
  view.update(0, match);
  assert.equal(opacity(), pulse);
  assert.equal(preview(), false);
  let releases = 0;
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    for (const resource of [mesh.geometry, mesh.material])
      resource.addEventListener('dispose', () => releases++);
  });
  view.contextLost();
  view.contextLost();
  assert.equal(scene.children.length, 0);
  assert.equal(releases, 8);
  view.update(0, match);
  assert.equal(opacity(), pulse);
  view.update(1, match);
  assert.equal(preview(), true);
  view.reset();
  assert.equal(preview(), false);
  view.update(0, match);
  assert.equal(preview(), false);
  assert.equal(scene.children.length, 2);
  view.dispose();
  view.dispose();
  view.update(0, match);
  assert.equal(scene.children.length, 0);
});

test('the online adapter shares the view, supports older snapshots, and releases its own scene nodes', () => {
  assert.equal(onlineDescription, describeHardpointState);
  const scene = new THREE.Scene(), map = new THREE.Group();
  scene.add(map);
  const { room, me } = matchState();
  delete room.modeState.nextRadius;
  room.modeState.nextReady = true;
  const engine = {
    ctx: { gfx: { scene }, hud: { matchStart() {}, board() {} } },
    three: THREE, room, phase: 'live', game: { state: 'playing' }, player: { team: me.team, pos: me },
  };
  const close = prepareHardpointHud({ engine, room });
  try {
    engine.modeFrame(.1);
    const next = scene.getObjectByName('gh-hardpoint-next');
    assert.equal(next.visible, true);
    assert.equal(next.scale.x, 6);
    engine.game.state = 'menu';
    engine.modeFrame(.1);
    assert.equal(next.visible, false);
  } finally { close(); }
  assert.deepEqual(scene.children, [map]);
  assert.equal(engine.modeFrame, undefined);
});
