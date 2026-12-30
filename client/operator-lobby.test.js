import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { frameOperator, lobbyLoadout } from './maps/operator-lobby.js';

test('operator replaces placeholder and follows the saved build on return without rebuilding every frame', () => {
  const readyWorldModels = new Set();
  const menus = { _refreshMain() { return this; } };
  const settings = { primary: 'vector' };
  const created = [];
  const botCtx = { worldGun(id, build) {
    created.push([id, readyWorldModels.has(id), build.magazine]);
    return { root: {} };
  }};
  const rig = { root: {}, setWeapon(id) {
    this.gun = this.gunFactory(id);
    this.gun.root.parent = this.root;
  }};
  let magazine = 'vec25', reads = 0;
  const sync = lobbyLoadout({ readyWorldModels, debug: { ctx: { settings, hud: { menus }, botCtx } } }, rig,
    () => { reads++; return { magazine }; });
  sync(true);
  readyWorldModels.add('acr');
  sync(true);
  assert.equal(reads, 1);
  sync(false);
  readyWorldModels.add('vector');
  sync(true);
  sync(false);
  magazine = 'vec40';
  sync(true);
  assert.equal(menus._refreshMain(), menus);
  sync(true);
  sync(true);
  assert.deepEqual(created, [['vector', false, 'vec25'], ['vector', true, 'vec25'], ['vector', true, 'vec40']]);
  magazine = 'vecfast';
  menus._refreshMain();
  sync(true);
  assert.deepEqual(created.at(-1), ['vector', true, 'vecfast']);
  rig.gun.root.parent = null;
  sync(false);
  sync(true);
  assert.equal(created.length, 5);
});

test('the lobby clones the detailed factory carbine while retaining grips and custom builds', () => {
  const stock = { camo: 'factory', stock: 'std', optic: 'reflex', muzzle: 'none', magazine: 'std', underbarrel: 'none' };
  const menus = { _refreshMain() {} };
  const botCtx = { worldGun(id, build) {
    const root = new T.Group(), world = new T.Group(), grip = new T.Group();
    world.name = 'world';
    grip.name = 'grip';
    root.add(world, grip);
    return { root, build };
  }};
  const gh = { debug: { ctx: { settings: { primary: 'ar' }, hud: { menus }, botCtx } } };
  const rig = { root: new T.Group(), setWeapon(id) {
    this.gun = this.gunFactory(id);
    this.root.add(this.gun.root);
  }};
  const sync = lobbyLoadout(gh, rig, () => stock);
  sync(true);
  assert.ok(rig.gun.root.getObjectByName('world'));
  gh.lobbyCarbine = new T.Group();
  gh.lobbyCarbine.name = 'detail';
  sync(true);
  assert.ok(rig.gun.root.getObjectByName('grip'));
  assert.ok(rig.gun.root.getObjectByName('detail'));
  assert.equal(gh.lobbyCarbine.parent, null);
  assert.equal(rig.gun.root.getObjectByName('world'), undefined);
  stock.underbarrel = 'vgrip';
  menus._refreshMain();
  sync(true);
  assert.ok(rig.gun.root.getObjectByName('world'));
  assert.equal(rig.gun.root.getObjectByName('detail'), undefined);
});

test('landscape frames the entire operator and portrait keeps the visor and rifle between panels', () => {
  const camera = new T.PerspectiveCamera(31, 1, .05, 24);
  const project = (x, y, z) => new T.Vector3(x, y, z).project(camera);
  for (const [mode, aspect] of [['desktop', 16/9], ['wide', 844/390], ['wide', 4/3]]) {
    frameOperator(camera, aspect, mode);
    camera.updateMatrixWorld();
    assert.ok(project(0, 1.82, .12).y < .8);
    for (const foot of [-.235, .235]) {
      const heel = project(foot, 0, .2);
      assert.ok(heel.y > -.91 && heel.y < -.75);
      assert.ok(heel.x > -.16 && heel.x < .33);
    }
  }
  frameOperator(camera, 390/844, 'portrait');
  camera.updateMatrixWorld();
  assert.ok(project(0, 1.82, .12).y < .4);
  assert.ok(project(.43, 1.06, .35).y > -.36);
  assert.ok(project(-.48, 1.25, .3).x > -.9);
});
