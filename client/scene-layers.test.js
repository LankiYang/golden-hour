import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneLayers, nativeSceneLayers } from './scene-layers.js';

test('map replacement preserves actor meshes, weapons and effects across quality changes and restoration', () => {
  const map = { visible: true }, hiddenMap = { visible: false };
  const scene = { children: [map, hiddenMap] };
  const actor = { parent: scene, visible: true }, weapon = { parent: actor, visible: false };
  const effect = { parent: scene, visible: true };
  scene.children.push(actor, effect);
  const layers = new SceneLayers(scene).share(weapon, effect).captureMap();
  const active = layers.hideMap();
  assert.deepEqual([...scene.ghHiddenMapRoots], [map, hiddenMap]);
  assert.equal(map.visible, false); assert.equal(actor.visible, true); assert.equal(effect.visible, true);
  weapon.visible = true;
  map.visible = true;
  active.enforce();
  assert.equal(map.visible, false); assert.equal(weapon.visible, true);
  const joined = { parent: scene, visible: true };
  scene.children.push(joined); layers.share(joined);
  active.restore(); active.restore();
  assert.equal(scene.ghHiddenMapRoots, undefined);
  assert.equal(map.visible, true); assert.equal(hiddenMap.visible, false);
  assert.equal(weapon.visible, true); assert.equal(joined.visible, true);
  layers.forget(joined);
  assert.equal(layers.owners.has(joined), false);
});

test('native resource ownership retains pooled battle lights and the weapon laser', () => {
  const scene = { children: [] };
  const root = () => { const o = { parent: scene, visible: true }; scene.children.push(o); return o; };
  const map = root(), body = root(), light = root(), laser = root(), effect = root();
  const training = { gfx: { scene }, fx: { lights: [{ l: light }], p: { mesh: effect } }, match: { bots: [] } };
  const layers = nativeSceneLayers(training, null, { fpbody: { op: { root: body } }, vm: { laserDot: laser } });
  const active = layers.hideMap();
  assert.equal(map.visible, false);
  for (const shared of [body, light, laser, effect]) assert.equal(shared.visible, true);
  active.restore();
  assert.equal(map.visible, true);
});
