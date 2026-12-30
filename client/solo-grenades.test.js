import test from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, PerspectiveCamera, Scene, Vector3 } from 'three';
import { SceneLayers } from './scene-layers.js';
import { createGrenadeView } from './solo-grenades.js';

function setup() {
  const scene = new Scene(), sceneLayers = new SceneLayers(scene);
  const camera = new PerspectiveCamera(60, 16 / 9, .01, 200);
  const model = new Mesh(), effects = [];
  const gfx = { scene, camera, renderer: { domElement: { height: 720 } } };
  const world = { groundAt: (x, z, y) => {
    effects.push(['floor', x, z, y]);
    return x < 10 ? -2 : -Infinity;
  } };
  const player = { eye: new Vector3(), addShake: amount => effects.push(['shake', amount]) };
  const ctx = {
    gfx, buildGrenade: () => model.clone(),
    fx: { explosion: (p, floor) => effects.push(['fx', ...p.toArray(), floor]) },
    audio: {
      explosion: p => effects.push(['boom', ...p.toArray()]),
      tinnitus: amount => effects.push(['ears', amount]),
      grenadeBounce: p => effects.push(['bounce', p]),
    },
  };
  const view = createGrenadeView({ ctx, player, world, sceneLayers });
  const send = (id, pos, flags) => view.event({ type: 'grenade', id, pos, ...flags });
  return { view, send, scene, sceneLayers, model, effects };
}

test('solo frag models follow independent worker tracks and meet the reported bounce', () => {
  const { view, send, scene, sceneLayers, effects } = setup();
  send(1, [0, 1, -1]);
  send(2, [0, 2, -40]);
  const [first, far] = scene.children;
  assert.equal(sceneLayers.owners.get(first), 'shared');
  assert.equal(first.scale.x, 1);
  assert.equal(far.scale.x, .05 / .031);
  send(1, [1, 2, -1]);
  view.update(1 / 60);
  assert.deepEqual(first.position.toArray(), [.5, 1.5, -1]);
  assert.deepEqual(far.position.toArray(), [0, 2, -40]);
  send(1, [1, 1, -1], { bounce: true });
  assert.deepEqual(first.position.toArray(), [1, 1, -1]);
  send(1, [2, 3, -1]);
  view.update(.1);
  assert.deepEqual(first.position.toArray(), [2, 3, -1]);
  assert.deepEqual(effects, [['bounce', new Vector3(1, 1, -1)]]);
  assert.equal(scene.children.length, 2);
});

test('explosion uses worker position and active floor, leaving damage to the simulation', () => {
  const { send, scene, sceneLayers, effects } = setup();
  send(1, [0, 1, -1]);
  send(2, [0, 2, -40]);
  const [first, second] = scene.children;
  send(1, [3, 0, 0], { explode: true });
  assert.equal(first.parent, null);
  assert.equal(sceneLayers.owners.has(first), false);
  assert.deepEqual(scene.children, [second]);
  assert.deepEqual(effects, [
    ['floor', 3, 0, .3], ['fx', 3, 0, 0, -2], ['boom', 3, 0, 0],
    ['shake', 1], ['ears', 1.1 - 3 / 6],
  ]);
  effects.length = 0;
  send(3, [30, 4, -1], { explode: true });
  assert.deepEqual(effects, [
    ['floor', 30, -1, 4.3], ['fx', 30, 4, -1, 4], ['boom', 30, 4, -1],
  ]);
  assert.deepEqual(scene.children, [second]);
});

test('leaving mid-flight forgets shared roots without disposing the native grenade cache', () => {
  const { view, send, scene, sceneLayers, model } = setup();
  model.geometry.addEventListener('dispose', () => assert.fail('shared geometry disposed'));
  model.material.addEventListener('dispose', () => assert.fail('shared material disposed'));
  view.event({ type: 'shot', id: 2, pos: [1, 2, 3] });
  send(1, [NaN, 2, 3]);
  assert.equal(scene.children.length, 0);
  send(1, [0, 1, -1]);
  send(2, [0, 2, -4]);
  view.reset();
  view.reset();
  assert.equal(scene.children.length, 0);
  assert.equal(sceneLayers.owners.size, 0);
  send(1, [1, 2, 3]);
  assert.deepEqual(scene.children[0].position.toArray(), [1, 2, 3]);
});

test('nearby warning follows the rendered grenade without adding it to the native solver', () => {
  const { view, send } = setup();
  const prop = { type: 'box' };
  const physics = Object.freeze({ bodies: [prop], world: {}, isActive() { return true; } });
  const state = Object.freeze({ physics, player: {}, match: {} });
  assert.equal(view.hudState(state), state);
  send(1, [0, 1, -1]);
  send(1, [2, 3, -1]);
  view.update(1 / 60);
  const hud = view.hudState(state);
  assert.deepEqual(hud.physics.bodies, [{ type: 'nade', x: [1, 2, -1] }, prop]);
  assert.equal(hud.physics.world, physics.world);
  assert.equal(hud.physics.isActive(), true);
  assert.equal(hud.player, state.player);
  assert.deepEqual(physics.bodies, [prop]);
  physics.bodies.pop();
  send(2, [1, 3, -2]);
  view.update(1 / 60);
  const next = view.hudState(state);
  assert.equal(next.physics.bodies, hud.physics.bodies);
  assert.deepEqual(next.physics.bodies.map(body => body.x), [[2, 3, -1], [1, 3, -2]]);
  send(2, [1, 3, -2], { explode: true });
  assert.equal(view.hudState(state).physics.bodies.length, 1);
  view.reset();
  assert.equal(view.hudState(state), state);
  assert.deepEqual(physics.bodies, []);
});
