import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeOperators, restoreOperator } from './startup-geometry.js';
import { dressOperator } from './maps/lobby-operator.js';
import { frameOperator, lobbyLoadout, renderLobbyStage } from './maps/operator-lobby.js';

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
  const sync = lobbyLoadout({ readyWorldModels, ctx: { settings, hud: { menus }, botCtx } }, rig,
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
  // Losing the attachment while the lobby is visible must also recover.
  rig.gun.root.parent = null;
  sync(true);
  assert.equal(rig.gun.root.parent, rig.root);
  const restoredReads = reads;
  sync(true);
  assert.equal(created.length, 6);
  assert.equal(reads, restoredReads);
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
  const models = { ctx: { settings: { primary: 'ar' }, hud: { menus }, botCtx } };
  const rig = { root: new T.Group(), setWeapon(id) {
    this.gun = this.gunFactory(id);
    this.root.add(this.gun.root);
  }};
  const sync = lobbyLoadout(models, rig, () => stock);
  sync(true);
  assert.ok(rig.gun.root.getObjectByName('world'));
  models.lobbyCarbine = new T.Group();
  models.lobbyCarbine.name = 'detail';
  const original = new T.MeshStandardMaterial({color: 0x9b988e, roughness: .27});
  models.lobbyCarbine.add(new T.Mesh(new T.BoxGeometry(), original));
  sync(true);
  assert.ok(rig.gun.root.getObjectByName('grip'));
  assert.ok(rig.gun.root.getObjectByName('detail'));
  assert.equal(models.lobbyCarbine.parent, null);
  const rifle = rig.gun.root.getObjectByName('detail').children[0];
  assert.notEqual(rifle.material, original);
  assert.equal(original.roughness, .27);
  assert.equal(original.color.getHex(), 0x9b988e);
  assert.ok(rifle.castShadow && rifle.receiveShadow);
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

test('lobby shadows restore the renderer even if the frame is interrupted', () => {
  const settings = {enabled: false, type: T.BasicShadowMap, autoUpdate: false, needsUpdate: true};
  const renderer = {
    shadowMap: {...settings},
    render() {
      assert.equal(this.shadowMap.enabled, true);
      assert.equal(this.shadowMap.type, T.PCFShadowMap);
      this.shadowMap.needsUpdate = false;
      throw new Error('interrupted');
    },
  };
  assert.throws(() => renderLobbyStage(renderer, {}, {}, true, T), /interrupted/);
  assert.deepEqual(renderer.shadowMap, settings);
  renderer.render = () => assert.deepEqual(renderer.shadowMap, settings);
  renderLobbyStage(renderer, {}, {}, false, T);
});

test('display tailoring is a single skinned mesh and leaves the downloaded team buffers intact', () => {
  const hash = data => createHash('sha256').update(data).digest('hex');
  const bytes = readFileSync(new URL('../assets/operators.bin', import.meta.url));
  const source = hash(readFileSync(new URL('../dist/game.js', import.meta.url)));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const teams = decodeOperators(buffer, source);
  for (const team of teams) {
    const geometry = restoreOperator(team, () => new T.BufferGeometry(), (...args) => new T.BufferAttribute(...args));
    const skeleton = {bones: Array(34)};
    const material = new T.MeshStandardMaterial();
    const body = {geometry, material, skeleton};
    dressOperator({body}, T);
    assert.notEqual(body.geometry, geometry);
    assert.notEqual(body.material, material);
    assert.equal(body.skeleton, skeleton);
    assert.equal(body.geometry.groups.length, 0);
    const {position, aux, skinIndex, skinWeight} = body.geometry.attributes;
    assert.ok(body.geometry.index.array instanceof Uint16Array);
    assert.ok(body.geometry.index.array.every(i => i < position.count));
    for (const attribute of Object.values(body.geometry.attributes)) {
      assert.equal(attribute.count, position.count);
      assert.ok(attribute.array.every(Number.isFinite));
    }
    const lenses = new Set();
    for (let i = geometry.attributes.position.count; i < position.count; i++) {
      assert.ok(skinIndex.getX(i) < skeleton.bones.length);
      assert.equal(skinWeight.getX(i), 1);
      if (aux.getX(i) > 1) {
        assert.equal(skinIndex.getX(i), 4);
        lenses.add(Math.sign(position.getX(i)));
      }
    }
    assert.ok(lenses.has(-1) && lenses.has(1));
  }
  assert.equal(hash(new Uint8Array(buffer)), hash(bytes));
});
