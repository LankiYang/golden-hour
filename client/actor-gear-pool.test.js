import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readActorGear } from './actor-gear.js';
import { createActorPool } from './actor-pool.js';
import { createCombatRigs } from './combat-rigs.js';
import { loadStandaloneThree } from './three-runtime.js';
import { loadWeaponModel } from './weapon-model.js';
import { standalonePreset } from './weapon-presets.js';

const player = (id, patch) => ({ id, weapon: 'ar', deaths: 0, alive: true, connected: true, ...patch });
const item = (optic, weapon = 'ar', deaths = 0) => Object.freeze({
  weapon, deaths, key: weapon + ':' + optic, build: Object.freeze({ optic }),
});
const a = item('holo'), b = item('prism'), c = item('irons');
const roster = entry => new Map([[2, entry]]);
function frame(...players) {
  const b = { players, byId: new Map(players.map(p => [p.id, p])) };
  return { a: b, b, t: 1 };
}
const one = frame(player(2));

// Control the end of every decode independently of rendering and messages.
function fixture(t, mobile = false) {
  const models = new Map([['ar', { id: 'ar' }], ['smg', { id: 'smg' }]]);
  const requests = [], registered = new Map();
  const view = {
    actors: new Map(),
    update(dt, frame, viewer, team, gear) { this.gear = gear; },
    addWeaponModel: () => true,
    addWeaponVariant(key, model) {
      if (this.refuse || registered.has(key)) return false;
      registered.set(key, model);
      return true;
    },
    removeWeaponVariant(key) {
      if (this.borrowed === key) return false;
      return registered.delete(key);
    },
    reset() { this.borrowed = null; },
    contextLost() {},
    dispose() { registered.clear(); },
  };
  const pool = createActorPool({ view, models, policy: { mobile }, loadModel(id, build) {
    const gate = Promise.withResolvers();
    const model = { id, build, releases: 0, losses: 0, dispose() { this.releases++; },
      mesh: { isBufferGeometry: true, dispatchEvent(e) { if (e.gpuOnly) model.losses++; } } };
    requests.push({ model, async finish() { gate.resolve(model); }, async fail() { gate.reject(Error('decode')); } });
    return gate.promise;
  } });
  t.after(() => pool.dispose());
  const tick = (sample = one) => pool.update(.016, sample, '1', 0);
  return { models, requests, registered, view, pool, tick };
}

test('only matching remote seats demand models and share one lease until the last borrower releases it', async t => {
  const { models, pool, tick, view, requests, registered } = fixture(t);
  const gear = new Map([[1, b], [2, a], [3, item('holo', 'ar', 1)], [4, b], [5, b], [6, b], [7, b], [8, b], [9, b]]);
  pool.setGear(gear);
  assert.equal(requests.length, 0);
  const sample = frame(player(1), player(2), player(3, { deaths: 1 }), player(4, { alive: false }),
    player(5, { connected: false }), player(6, { weapon: 'smg' }), player(7, { deaths: 1 }), player(8, { bot: true }));
  tick(sample);
  assert.equal(view.gear, gear);
  assert.deepEqual(pool.stats().pendingVariants, [a.key]);
  assert.equal(requests[0].model.build, a.build);
  await requests[0].finish();
  for (let i = 0; i < 10000; i++) tick(sample);
  assert.equal(requests.length, 1);
  assert.deepEqual(pool.stats().variants, [a.key]);
  assert.deepEqual([...models.keys()], ['ar', 'smg']);
  const model = registered.get(a.key);
  pool.contextLost();
  assert.equal(model.losses, 1);
  tick();
  view.borrowed = a.key;
  tick(frame(player(2, { alive: false, deaths: 1 })));
  assert.equal(model.releases, 0);
  view.borrowed = null;
  tick(frame());
  tick(frame());
  assert.equal(model.releases, 1);
  assert.equal(registered.size, 0);
  assert.deepEqual(pool.stats().variants, []);
});

for (const mobile of [true, false]) test('factory and variant requests share ' + (mobile ? 'one slot' : 'two slots'), async t => {
  const { pool, tick, requests } = fixture(t, mobile);
  pool.setGear(roster(a));
  const sample = frame(player(2), player(3, { weapon: 'scar' }), player(4, { weapon: 'pistol' }));
  tick(sample);
  assert.deepEqual(pool.stats().pending, mobile ? ['scar'] : ['scar', 'pistol']);
  assert.deepEqual(pool.stats().pendingVariants, []);
  await requests[0].finish();
  tick(sample);
  assert.deepEqual(pool.stats().pending, ['pistol']);
  assert.deepEqual(pool.stats().pendingVariants, mobile ? [] : [a.key]);
  await requests[1].finish();
  tick(sample);
  assert.deepEqual(requests.map(r => r.model.id), ['scar', 'pistol', 'ar']);
  assert.deepEqual(pool.stats().pendingVariants, [a.key]);
  tick(frame(player(2), player(5, { weapon: 'm200' }), player(6, { weapon: 'acr' })));
  assert.deepEqual(pool.stats().pending, mobile ? [] : ['m200']);
  await requests[2].finish();
  await requests[3]?.finish();
  assert.deepEqual(pool.stats().variants, [a.key]);
});

test('replacements coalesce, and abandoned decodes neither register nor create a backlog', async t => {
  const { pool, requests, registered, tick } = fixture(t, true);
  pool.setGear(roster(a));
  tick();
  const second = roster(b), third = roster(c);
  for (let i = 0; i < 1000; i++) {
    pool.setGear(i % 2 ? second : third);
    tick();
  }
  assert.equal(requests.length, 1);
  await requests[0].finish();
  assert.equal(requests[0].model.releases, 1);
  tick();
  assert.equal(requests[1].model.build, b.build);
  pool.setGear(third); // Reliable replacement precedes the next render.
  await requests[1].finish();
  assert.equal(requests[1].model.releases, 1);
  assert.equal(registered.size, 0);
  tick();
  tick(frame(player(2, { weapon: 'smg' })));
  await requests[2].finish();
  assert.equal(requests[2].model.releases, 1);
  assert.equal(registered.size, 0);
  tick();
  await requests[3].finish();
  assert.deepEqual([...registered.keys()], [c.key]);
  pool.setGear(new Map());
  tick();
  assert.equal(requests[3].model.releases, 1);
  assert.deepEqual(pool.stats().variants, []);
});

test('failed builds fall back without retrying each frame and retry on a new round', async t => {
  const { pool, tick, view, requests, registered } = fixture(t);
  const gear = roster(a);
  pool.setGear(gear);
  tick();
  await requests[0].fail();
  for (let i = 0; i < 100; i++) tick();
  assert.equal(requests.length, 1);
  assert.deepEqual(pool.stats().failedVariants, [a.key]);
  assert.deepEqual(pool.stats().failed, []);
  pool.reset();
  tick();
  assert.equal(requests.length, 1, 'a new round needs fresh gear');
  assert.deepEqual(pool.stats().failedVariants, []);
  pool.setGear(gear);
  tick();
  view.refuse = true;
  await requests[1].finish();
  assert.equal(requests[1].model.releases, 1);
  assert.deepEqual(pool.stats().failedVariants, [a.key]);
  pool.reset();
  pool.setGear(gear);
  view.refuse = false;
  tick();
  await requests[2].finish();
  view.borrowed = a.key;
  pool.reset();
  assert.equal(registered.size, 0);
  assert.equal(requests[2].model.releases, 1);
});

test('late success, failure and exit cannot revive or poison an identical build in another round', async t => {
  const { pool, requests, registered, tick } = fixture(t);
  const restart = () => { pool.reset(); pool.setGear(roster(a)); tick(); };
  restart();
  restart();
  assert.equal(requests.length, 1);
  await requests[0].finish();
  assert.equal(requests[0].model.releases, 1);
  assert.equal(registered.size, 0);
  tick();
  restart();
  await requests[1].fail();
  assert.deepEqual(pool.stats().failedVariants, []);
  tick();
  await requests[2].finish();
  pool.setGear(new Map([[2, a], [3, b]]));
  tick(frame(player(2), player(3)));
  pool.dispose();
  pool.dispose();
  await requests[3].finish();
  assert.equal(requests[2].model.releases, 1);
  assert.equal(requests[3].model.releases, 1);
  assert.equal(registered.size, 0);
  assert.deepEqual(pool.stats().pendingVariants, []);
  assert.deepEqual(pool.stats().variants, []);
});

test('local, factory and remote SCAR builds share one GLB while retaining independent rigs', async t => {
  const THREE = await loadStandaloneThree();
  const { self, createImageBitmap, fetch } = globalThis;
  const downloads = [], calls = [];
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  globalThis.fetch = async (url, options) => {
    if (new URL(url.url ?? url).protocol === 'blob:') return fetch(url, options);
    assert.equal(url.protocol, 'file:');
    downloads.push(url.pathname.split('/').pop());
    return new Response(await readFile(url));
  };
  t.after(() => Object.assign(globalThis, { self, createImageBitmap, fetch }));
  const kit = await createCombatRigs({ THREE, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
    renderer: {}, networked: true, teamActors: false, policy: { textureLimit: 512 },
    signal: new AbortController().signal, loadModel(options) {
      if (options.id === 'scar') calls.push(options);
      return loadWeaponModel(options);
    } });
  t.after(() => kit.dispose());
  await kit.select('scar', { optic: 'scarholo' });
  const { model, weapon, actors } = kit;
  const gear = readActorGear({ type: 'actor-gear', room: 'room', round: 1, actors: [
    { id: 2, weapon: 'scar', deaths: 0, build: { magazine: 'scar30', muzzle: 'scarquiet' } },
  ] }, 'room', 1);
  const sample = frame(player(2, { team: 1, weapon: 'scar', ground: true, x: 1, y: 0, z: 0,
    yaw: 0, pitch: 0, vx: 0, vz: 0, reload: 0 }));
  const tick = () => actors.update(.016, sample, 1, 0);
  const remote = () => actors.stats().actors[0];
  actors.setGear(gear);
  tick();
  assert.deepEqual(actors.stats().pending, ['scar']);
  assert.deepEqual(actors.stats().pendingVariants, []);
  await t.waitFor(() => assert.deepEqual(actors.stats().pending, []));
  tick();
  assert.equal(remote().build, standalonePreset('scar').build);
  assert.deepEqual(actors.stats().pendingVariants, [gear.get(2).key]);
  await t.waitFor(() => assert.deepEqual(actors.stats().pendingVariants, []));
  assert.equal(remote().variant, null);
  assert.ok(actors.fire(2, 'scar'));
  tick();
  assert.ok(remote().muzzle);
  assert.equal(remote().variant, gear.get(2).key);
  assert.equal(remote().build, gear.get(2).build);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(o => o.signal === calls[0].signal && o.fetcher === calls[0].fetcher));
  assert.equal(downloads.filter(name => name === 'scar.glb').length, 1);
  kit.contextLost();
  actors.setGear(new Map());
  tick();
  assert.equal(remote().variant, null);
  assert.equal(remote().build, standalonePreset('scar').build);
  assert.equal(kit.model, model);
  assert.equal(kit.weapon, weapon);
  assert.equal(kit.model.build.optic, 'scarholo');
});
