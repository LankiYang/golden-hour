import test from 'node:test';
import assert from 'node:assert/strict';
import { lobbyLoadout } from './maps/operator-lobby.js';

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
