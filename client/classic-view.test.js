import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFile } from 'node:fs/promises';
import { usesTrainingEngine } from './hosted-training.js';
import { loadTrainingCatalog } from './maps/training-catalog.js';
import { trainingAdapter } from './training-modes.js';
import { createClassicView } from './modes/classic-view.js';

test('only the independent host can route an explicitly released classic map to the solo extension', async () => {
  const json = async path => JSON.parse(await readFile(new URL('../assets/' + path, import.meta.url)));
  const { profiles } = await json('training/catalog.json');
  const registry = await json('maps/catalog.json');
  registry.training = { team: profiles.team, standard: profiles.standard, arena: profiles.arena };
  const { maps } = await loadTrainingCatalog(async url => url.pathname.endsWith('/catalog.json')
    ? Response.json(registry) : new Response(await readFile(url)));
  const mode = { id: 'classic' };
  assert.equal(trainingAdapter(mode.id), undefined);
  const classic = maps.filter(map => usesTrainingEngine({ independent: true, mode, map }));
  assert.deepEqual(classic.map(m => m.id).sort(), ['hotel', 'nuketown', 'shipment', 'sublevel-07', 'terminal']);
  for (const map of maps) {
    assert.equal(usesTrainingEngine({ preview: true, renderer: 'standalone', mode, map }), false);
    for (const ordinary of map.training.modes)
      assert.ok(usesTrainingEngine({ independent: true, mode: ordinary, map }));
  }
  const adapter = trainingAdapter(mode.id, classic[0].training);
  assert.equal(await adapter.view(), createClassicView);
  assert.equal(adapter.workerMode, 'tdm');
});

function fixture() {
  function element() {
    return {
      children: [], style: { setProperty(key, value) { this[key] = value; } }, classList: { toggle(key, value) { this[key] = value; } },
      setAttribute(name, value) { this[name] = value; },
      append(...nodes) { this.children.push(...nodes); },
      remove() { this.removed = true; },
    };
  }
  const keys = { '[data-key=k9]': element(), '[data-key=dive]': element() };
  const root = Object.assign(element(), { ownerDocument: { createElement: element, createElementNS: element },
    querySelector: selector => keys[selector] });
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 1.6, .05, 80);
  camera.position.y = 1.62;
  const view = createClassicView({ THREE, gfx: { camera, scene }, root, device: () => 'keyboard', bindingLabel: () => 'P' });
  const me = { team: 1, alive: true, x: 0, y: 0, z: 0, yaw: 0 };
  const classic = { k9: [], stance: 'stand', k9Charge: 1 };
  const frame = snapshots => {
    camera.rotation.set(0, me.yaw, 0, 'YXZ');
    view.update(1 / 60, { me, classic, phase: 'live', snapshots });
  };
  return { view, me, scene, camera, frame, classic, layer: root.children[0], keys };
}

test('classic low cover hint follows the local pose and yields to a nearby enemy', () => {
  const { view, me, classic, frame, layer } = fixture();
  const prompt = layer.children[1];
  Object.assign(classic, { stance: 'prone', riseBlocked: true });
  frame();
  assert.equal(prompt.hidden, false);
  assert.match(prompt.children[1].textContent, /爬出后起身/);
  classic.k9 = [{ owner: 2, team: 0, x: 0, y: 0, z: -6, hp: 100, battery: 1, yaw: 0 }];
  frame();
  assert.match(prompt.children[1].textContent, /敌方 K9/);
  classic.k9 = [];
  me.alive = false;
  frame();
  assert.ok(prompt.hidden);
  me.alive = true;
  delete classic.riseBlocked;
  frame();
  assert.ok(prompt.hidden);
  view.dispose();
});

test('classic HUD tracks battery, low stance, enemy bearing and marker occlusion across replay', () => {
  const { view, me, classic, camera, scene, frame, layer, keys } = fixture();
  const [panel, alert, ally, enemy, edge] = layer.children;
  const [ourDog, theirDog] = scene.children[0].children;
  frame();
  assert.ok(panel.classList.ready);
  assert.equal(panel.children[1].textContent, 'P');
  assert.equal(keys['[data-key=k9]'].textContent, '呼叫');
  assert.equal(view.stats().k9Actors, 0);
  const dog = { owner: 1, x: 2, y: 0, z: -6, yaw: .2, battery: .75, hp: 50, team: 1, moving: true, attacking: false };
  const foe = { ...dog, owner: 2, team: 0, x: -2, attacking: true };
  classic.k9 = [foe, dog];
  classic.stance = 'dive';
  frame();
  assert.ok(camera.rotation.z < 0 && alert.classList.danger);
  assert.equal(edge.style['--y'], '0.0%');
  assert.match(alert.children[1].textContent, /敌方 K9/);
  assert.equal(view.stats().k9Actors, 2);
  assert.equal(panel.children[2].textContent, 'K9 电量 75%');
  assert.equal(ally.children[1].style.transform, 'scaleX(0.5)');
  assert.ok(!ally.hidden && !enemy.hidden);
  assert.equal(ourDog.position.x, dog.x);
  assert.equal(theirDog.position.x, foe.x);
  const matrices = ourDog.children[0].instanceMatrix;
  const first = matrices.array.slice();
  classic.stance = 'prone';
  view.prepare({ raycast: () => ({ distance: 2 }) });
  frame({ a: { classic: { k9: [{ ...foe, x: -3, yaw: 3.1 }] } },
    b: { classic: { k9: [{ ...foe, x: -2, yaw: -3.1 }] } }, t: .5 });
  assert.ok(enemy.hidden && !ally.hidden);
  assert.equal(theirDog.position.x, -2.5);
  assert.equal(theirDog.rotation.y, Math.PI);
  assert.equal(keys['[data-key=dive]'].textContent, '起身');
  assert.ok(matrices.array.every(Number.isFinite));
  assert.notDeepEqual(matrices.array, first);
  const contacts = [];
  view.radar({ classic }, (...args) => contacts.push(args), me);
  assert.equal(contacts.length, 2);
  classic.k9 = [];
  view.event({ type: 'k9', team: foe.team, action: 'destroyed' }, me);
  frame();
  assert.match(alert.children[1].textContent, /击毁/);
  assert.ok(edge.hidden);
  assert.ok(!ourDog.visible && !theirDog.visible);
  view.reset();
  frame();
  assert.ok(alert.hidden);
  assert.equal(camera.rotation.z, 0);
  let releases = 0;
  ourDog.children[0].geometry.addEventListener('dispose', () => releases++);
  view.dispose();
  view.dispose();
  assert.equal(releases, 1);
  assert.ok(layer.removed && !scene.children.length);
});

test('a K9 next to the player stays in the scene without covering the health display', () => {
  const { view, classic, frame, layer } = fixture();
  const ally = layer.children[2];
  classic.k9 = [{ owner: 1, team: 1, x: -1, y: 0, z: -1.04, yaw: 0, hp: 100, battery: 1 }];
  frame();
  assert.ok(ally.hidden);
  assert.equal(view.stats().k9Actors, 1);
  classic.k9[0].z = -4;
  frame();
  assert.equal(ally.hidden, false);
  view.dispose();
});
