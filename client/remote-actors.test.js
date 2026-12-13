import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3, Mesh } from 'three';
import { createRemote, renderRemoteFrame } from './remote-actors.js';

test('streamed remote art replaces only the visible matching placeholder, once', () => {
  const built = [], ready = new Set();
  const ctx = {
    scene: new Group(),
    createCharacter: ({gunFactory}) => ({
      root: new Group(), update() {},
      setWeapon(id) { this.gun = gunFactory(id); this.root.clear().add(this.gun.root); },
    }),
    worldGun(id) { built.push(id); const root = new Mesh(); root.castShadow = true; return { root }; },
  };
  const p = { id: 7, team: 1, weapon: 'vector', alive: true, connected: true, x: 1, y: 0, z: 1, vx: 0, vz: 0, yaw: 0, pitch: 0 };
  const remote = createRemote(p, { pos: new Vector3(), team: 0 }, ctx, null, null, ready);
  const remotes = new Map([[7, remote]]);
  const frame = () => renderRemoteFrame(remotes, { a: { byId: new Map() }, b: { players: [p] }, t: 1 }, .016);
  ready.add('acr');
  frame();
  p.alive = false;
  ready.add('vector');
  frame();
  assert.deepEqual(built, ['vector']);
  p.alive = true;
  frame();
  frame();
  assert.deepEqual(built, ['vector', 'vector']);
  assert.equal(remote.rig.gun.root.castShadow, false);
  p.weapon = 'acr';
  frame();
  frame();
  assert.deepEqual(built, ['vector', 'vector', 'acr']);
});

test('late art does not rebuild the entire roster in one frame or delay a real switch', () => {
  const calls = [], ready = new Set();
  const players = [1,2,3].map(id => ({ id, team: 1, weapon: 'vector', alive: true, connected: true,
    x: id, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0 }));
  const ctx = { scene: new Group(), createCharacter: () => ({
    root: new Group(), update() {}, setWeapon(id) { calls.push(id); },
  }) };
  const remotes = new Map(players.map(p => [p.id, createRemote(p, { pos: new Vector3(), team: 0 }, ctx, null, null, ready)]));
  calls.length = 0;
  ready.add('vector'); ready.add('acr');
  players[2].weapon = 'acr';
  const frame = () => renderRemoteFrame(remotes, { a: { byId: new Map() }, b: { players }, t: 1 }, .016);
  frame();
  assert.deepEqual(calls, ['vector', 'acr']);
  assert.equal(remotes.get(2).actor.pos.x, 2);
  frame(); frame();
  assert.deepEqual(calls, ['vector', 'acr', 'vector']);
});
