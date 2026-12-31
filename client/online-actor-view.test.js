import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createOnlineActorView } from './online-actor-view.js';
import { applyCombatFeedback } from './online-feedback.js';
import { SceneLayers } from './scene-layers.js';
import { SnapshotStream } from './snapshot-stream.js';
import { loadStandaloneThree } from './three-runtime.js';

const THREE = await loadStandaloneThree();
const player = (id, weapon = 'ar', changes) => ({
  id, weapon, team: id % 2, x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, deaths: 0,
  alive: true, connected: true, ground: true, reload: 0, ...changes,
});

function sample(players, previous = players) {
  const stream = new SnapshotStream(50);
  stream.push({ time: 100, players: previous }, 100);
  stream.push({ time: 200, players }, 200);
  return stream.sample(200);
}

// Exercise the same GLBs, motion clips and model lifetimes as the browser.
// Only the browser's bitmap decoder is replaced, tracking each image lease.
function fixture(t) {
  const { self, createImageBitmap } = globalThis;
  const images = [], requests = [];
  const controller = new AbortController();
  const gfx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() };
  const map = new THREE.Group();
  gfx.scene.add(map);
  const layers = new SceneLayers(gfx.scene).captureMap();
  const env = { images, requests, controller, layers, map, gfx };
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => {
    const image = { width: 1, height: 1, closed: 0, close() { this.closed++; } };
    images.push(image);
    env.onBitmap?.();
    return image;
  };
  env.open = (policy, cooperative) => createOnlineActorView({ THREE, gfx, layers, policy, cooperative, signal: controller.signal,
    fetcher: async (url, { signal }) => {
      assert.equal(url.protocol, 'file:');
      const name = url.pathname.split('/').pop();
      requests.push(name);
      const response = await env.onRequest?.(name, signal);
      return response ?? new Response(await readFile(url));
    } });
  env.checkReleased = () => {
    assert.deepEqual(gfx.scene.children, [map]);
    assert.deepEqual([...layers.owners], [[map, 'map']]);
    assert.ok(images.length && images.every(image => image.closed === 1));
  };
  t.after(() => {
    controller.abort();
    Object.assign(globalThis, { self, createImageBitmap });
  });
  return env;
}

const drain = (t, view) => t.waitFor(() => assert.deepEqual(view.stats().pending, []), { timeout: 10000 });
const equipped = root => root.getObjectByName('aim').children.find(child => child.isMesh);

test('one shared group consumes the interpolated host frame and follows seats across rounds', async t => {
  const env = fixture(t), { layers, gfx, map } = env;
  const view = await env.open();
  assert.deepEqual(env.requests, ['hotel-carbine.glb', 'rpk.glb', 'hotel-operator.glb']);
  assert.deepEqual(view.stats().models, ['ar', 'rpk', 'smg', 'shotgun']);
  const group = gfx.scene.getObjectByName('online-actors');
  assert.equal(layers.owners.get(group), 'shared');
  const squad = Array.from({ length: 10 }, (_, i) =>
    player(i + 1, ['ar', 'rpk', 'smg', 'shotgun'][i % 4], { x: i, bot: i !== 0 }));
  const frame = sample(squad, squad.map(p => ({ ...p, x: p.x - 2 })));
  view.update(.02, null, 1, 1);
  view.update(.02, frame, '1', 1);
  const { actors, frames } = view.stats();
  assert.equal(frames, 1);
  assert.deepEqual(actors.map(p => p.id), squad.slice(1).map(p => p.id));
  assert.ok(actors.every(p => p.x === p.id - 2 && p.weapon === p.requestedWeapon));
  assert.deepEqual(actors.slice(0, 2).map(p => p.palette), [1, 0]);
  assert.equal(group.children.filter(o => o.getObjectByName('body')).length, 9);
  assert.equal(group.children.find(o => o.isInstancedMesh).count, 9);
  assert.equal(gfx.scene.children.length, 2);
  const hidden = layers.captureMap().hideMap();
  assert.ok(group.visible && !map.visible && !gfx.scene.ghHiddenMapRoots.has(group));
  hidden.restore();
  const first = group.children[0], skin = first.getObjectByName('body');
  const initial = skin.material;
  view.update(.02, frame, 1, 0);
  assert.notEqual(skin.material, initial);
  const replacement = sample([player(1), player(12, 'smg'), player(3, 'rpk', { connected: false })]);
  view.update(.02, replacement, 1, 0);
  assert.equal(first.parent, null);
  assert.deepEqual(view.stats().actors.map(p => p.id), [12]);
  assert.equal(layers.owners.size, 2);
  view.reset();
  assert.equal(group.children.length, 0);
  view.update(.02, frame, 1, 1);
  assert.equal(group.children[0].getObjectByName('body').geometry, skin.geometry);
  assert.equal(env.requests.length, 3);
  view.dispose();
  view.dispose();
  env.checkReleased();
});

test('lazy factory models share real geometry and recover private materials through switches and context loss', async t => {
  const env = fixture(t), view = await env.open();
  const group = env.gfx.scene.getObjectByName('online-actors');
  const frame = sample([player(1, 'scar'), player(2, 'm200'), player(3, 'm200'), player(4, 'pistol'),
    player(5, 'vector', { connected: false }), player(6, 'mk14', { alive: false })]);
  view.update(.02, frame, 1, 0);
  assert.deepEqual(view.stats().pending, ['m200', 'pistol']);
  assert.deepEqual(view.stats().actors.map(p => [p.weapon, p.requestedWeapon]),
    [['ar', 'm200'], ['ar', 'm200'], ['ar', 'pistol']]);
  const [root, other] = group.children, gun = equipped(root);
  const skin = root.getObjectByName('body').skeleton;
  const carbine = gun.geometry;
  view.update(.02, frame, 1, 0);
  await drain(t, view);
  assert.equal(view.stats().frames, 2);
  assert.equal(gun.geometry, carbine);
  assert.equal(view.fire(2), false, 'the pending equip would clear a flash on the placeholder');
  view.update(.02, frame, 1, 0);
  assert.deepEqual(view.stats().actors.map(p => p.weapon), ['m200', 'm200', 'pistol']);
  assert.deepEqual(env.requests.slice(3), ['m200.glb']);
  const bolt = gun.material, near = gun.geometry;
  assert.notEqual(near, carbine);
  assert.equal(near, equipped(other).geometry);
  assert.notEqual(bolt, equipped(other).material);
  env.gfx.camera.position.z = 24;
  view.update(.02, frame, 1, 0);
  const far = gun.geometry;
  assert.equal(far, equipped(other).geometry);
  assert.ok(far.index.count < near.index.count);
  const switchTo = weapon => view.update(.02, sample([player(2, weapon)]), 1, 0);
  switchTo('pistol');
  const compact = gun.material;
  switchTo('rpk');
  const released = [];
  for (const resource of [bolt, compact, near, far, carbine])
    resource.addEventListener('dispose', () => released.push(resource));
  view.contextLost();
  assert.equal(new Set(released).size, 5);
  assert.ok(env.images.every(image => !image.closed));
  env.gfx.camera.position.z = 0;
  switchTo('m200');
  assert.equal(gun.geometry, near);
  assert.equal(gun.material, bolt);
  assert.equal(root.getObjectByName('body').skeleton, skin);
  released.length = 0;
  skin.computeBoneTexture();
  skin.boneTexture.addEventListener('dispose', () => released.push(skin));
  view.dispose();
  assert.equal(released.length, 6);
  assert.ok(released.indexOf(skin) < released.indexOf(near));
  env.checkReleased();
});

test('reliable feedback keeps one muzzle, audio, tracers and hit markers across death and respawn', async t => {
  const env = fixture(t), view = await env.open();
  const living = player(2, 'shotgun'), dead = { ...living, alive: false, deaths: 1 };
  const tick = (dt, p, prev) => view.update(dt, sample([p], prev && [prev]), 1, 0);
  const actor = () => view.stats().actors[0];
  const effects = [], seat = { actor: { pos: new THREE.Vector3() } };
  const host = {
    net: { id: 1 }, player: { pos: new THREE.Vector3() }, onlineActorView: view,
    remotes: new Map([[2, seat]]), actor: id => id === 2 ? seat.actor : host.player,
    shotFeedback: () => effects.push('tracer'),
    ctx: {
      time: () => 17, hud: { hit: () => effects.push('hit') },
      audio: { gunshot: () => effects.push('sound'), impact: () => effects.push('impact') },
      fx: { muzzle: () => effects.push('native flash'), bodyHit: () => effects.push('body') },
    },
  };
  const fire = () => applyCombatFeedback(host, { type: 'shot', id: '2', weapon: 'shotgun',
    x: 0, y: 1.5, z: 0, dx: 0, dy: 0, dz: -1 });
  fire(); // Reliable events can arrive before the first render.
  assert.deepEqual(effects.splice(0), ['sound', 'native flash', 'tracer']);
  tick(.02, living);
  assert.equal(view.fire(1), false);
  fire();
  tick(.02, living);
  assert.equal(seat.actor.lastShot, 17);
  assert.deepEqual(effects.splice(0), ['sound', 'tracer']);
  assert.ok(actor().muzzle && view.stats().shots === 1);
  tick(.02, { ...living, reload: 1500 });
  assert.ok(actor().reloading && !actor().muzzle);
  fire(); // The reliable lane is already firing but the delayed pose is still reloading.
  tick(.02, living);
  assert.deepEqual(effects.splice(0), ['sound', 'native flash', 'tracer']);
  assert.ok(!actor().muzzle);
  applyCombatFeedback(host, { type: 'damage', id: 2, attacker: 1, hp: 0 });
  assert.deepEqual(effects, ['hit', 'body', 'impact']);
  assert.equal(actor().alive, true, 'the render pose follows the sampled snapshot');
  tick(.3, dead, living);
  assert.ok(!actor().alive && !actor().muzzle && actor().visible);
  assert.equal(view.fire(2), false);
  tick(1.2, dead);
  assert.equal(actor().visible, false);
  tick(.02, { ...living, x: 30, deaths: 1 }, dead);
  assert.ok(actor().visible && actor().alive && !actor().muzzle);
  assert.equal(actor().x, 30);
  view.reset();
  assert.equal(view.fire(2), false);
  assert.deepEqual(view.stats().actors, []);
  env.controller.abort();
  tick(.02, living);
  view.contextLost();
  assert.ok(view.stats().disposed && !view.stats().models.length);
  env.checkReleased();
});

test('a reliable shot ahead of the weapon switch flashes at the event origin, never on the old gun', async t => {
  const env = fixture(t), view = await env.open();
  const tick = weapon => view.update(.016, sample([player(2, weapon)]), 1, 0);
  // The pistol is already cached. Only the interpolation clock lags behind.
  tick('pistol');
  await drain(t, view);
  tick('ar');
  const effects = [];
  const host = {
    net: { id: 1 }, player: { pos: new THREE.Vector3() }, onlineActorView: view,
    remotes: new Map([[2, { actor: {} }]]), shotFeedback: () => effects.push('trace'),
    ctx: {
      time: () => 1, audio: { gunshot: id => effects.push(id) },
      fx: { muzzle: pos => effects.push(pos.toArray()) },
    },
  };
  const shot = { type: 'shot', id: 2, weapon: 'pistol', x: 4, y: 1.5, z: 3, dx: 0, dy: 0, dz: -1 };
  applyCombatFeedback(host, shot);
  tick('ar');
  assert.deepEqual(effects.splice(0), ['pistol', [4, 1.5, 3], 'trace']);
  assert.equal(view.stats().shots, 0);
  assert.equal(view.stats().actors[0].muzzle, false);
  tick('pistol');
  assert.equal(view.stats().actors[0].muzzle, false);
  applyCombatFeedback(host, shot);
  tick('pistol');
  assert.deepEqual(effects, ['pistol', 'trace']);
  assert.equal(view.stats().shots, 1);
  assert.equal(view.stats().actors[0].muzzle, true);
  assert.equal(view.fire(2), true, 'older shot events may omit the weapon');
  view.dispose();
  env.checkReleased();
});

test('mobile limits concurrent decodes and a late model never overwrites the current weapon', async t => {
  const env = fixture(t), view = await env.open({ mobile: true });
  const download = Promise.withResolvers();
  let missing = true;
  env.onRequest = name => {
    if (name === 'scar.glb') return download.promise;
    if (name === 'acr.glb' && missing) return new Response(null, { status: 404 });
  };
  const tick = id => view.update(.02, sample([player(2, id), player(3, 'acr')]), 1, 0);
  tick('scar');
  tick('shotgun');
  assert.deepEqual(view.stats().pending, ['scar']);
  download.resolve();
  await drain(t, view);
  tick('shotgun');
  await drain(t, view);
  for (let i = 0; i < 20; i++) tick('shotgun');
  assert.deepEqual(view.stats().actors.map(p => p.weapon), ['shotgun', 'ar']);
  assert.deepEqual(view.stats().failed, ['acr']);
  assert.deepEqual(env.requests.slice(3), ['scar.glb', 'acr.glb']);
  missing = false;
  view.reset();
  tick('scar');
  await drain(t, view);
  tick('scar');
  assert.deepEqual(view.stats().actors.map(p => p.weapon), ['scar', 'acr']);
  assert.deepEqual(env.requests.slice(3), ['scar.glb', 'acr.glb', 'acr.glb']);
  view.dispose();
  env.checkReleased();
});

test('an optional download failing after reset cannot suppress the new round’s retry', async t => {
  const env = fixture(t), view = await env.open({ mobile: true });
  const first = Promise.withResolvers();
  let loads = 0;
  env.onRequest = name => {
    if (name === 'scar.glb' && ++loads === 1) return first.promise;
  };
  const frame = sample([player(2, 'scar')]);
  const tick = () => view.update(.02, frame, 1, 0);
  tick();
  view.reset();
  tick();
  assert.deepEqual(view.stats().pending, ['scar']);
  first.resolve(new Response(null, { status: 503 }));
  await drain(t, view);
  assert.deepEqual(view.stats().failed, []);
  tick();
  await drain(t, view);
  tick();
  assert.equal(loads, 2);
  assert.equal(view.stats().actors[0].weapon, 'scar');
  view.dispose();
  env.checkReleased();
});

test('failed bot preload or cancellation during operator decode leaves the host scene untouched', async t => {
  const env = fixture(t);
  env.onRequest = name => name === 'rpk.glb' ? new Response(null, { status: 503 }) : undefined;
  await assert.rejects(env.open(), /503/);
  env.checkReleased();
  env.onRequest = name => {
    if (name === 'hotel-operator.glb') env.onBitmap = () => env.controller.abort();
  };
  await assert.rejects(env.open(), { name: 'AbortError' });
  env.checkReleased();
  const count = env.requests.length;
  await assert.rejects(env.open(), { name: 'AbortError' });
  assert.equal(env.requests.length, count);
});

test('leaving during an optional GLB decode drains late images without reattaching a group', async t => {
  const env = fixture(t), view = await env.open();
  const before = env.images.length;
  let request;
  env.onRequest = (_, signal) => { request = signal; };
  env.onBitmap = () => view.dispose();
  view.update(.02, sample([player(2, 'vector')]), 1, 0);
  await t.waitFor(() => assert.ok(view.stats().disposed && env.images.every(image => image.closed)), { timeout: 10000 });
  assert.ok(request.aborted && !env.controller.signal.aborted && env.images.length > before);
  assert.deepEqual(view.stats().models, []);
  assert.deepEqual(view.stats().failed, []);
  env.checkReleased();
});

test('cooperative rooms defer team bot weapons and load a teammate’s actual rifle on demand', async t => {
  const env = fixture(t);
  const view = await env.open({ mobile: true }, true);
  assert.deepEqual(env.requests, ['hotel-carbine.glb', 'hotel-operator.glb']);
  assert.deepEqual(view.stats().models, ['ar']);
  const frame = sample([player(2), player(4, 'rpk')]);
  view.update(.016, frame, 2, 0);
  assert.equal(view.stats().actors[0].palette, 0);
  assert.deepEqual(view.stats().pending, ['rpk']);
  view.dispose();
});
