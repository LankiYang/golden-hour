import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineViewmodel, onlineWeaponPreset } from './online-viewmodel.js';
import { trainingBuildFields } from './training-loadouts.js';
import { standalonePreset } from './weapon-presets.js';
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';

test('online first person follows the approved server fields across every supported build, keeping only local paint', () => {
  let count = 0;
  for (const [id, options] of Object.entries(WEAPON_ATTACHMENT_CHOICES)) {
    const all = ATTACHMENT_SLOTS.reduce((rows, slot) => {
      const ids = options[slot].length ? options[slot] : [''];
      return rows.flatMap(row => ids.map(key => ({ ...row, [slot]: key })));
    }, [{}]);
    const slot = { def: { id, build: { ...standalonePreset(id).build, camo: 'carbon' } } };
    const ctx = { arsenal: { slots: [slot] } };
    for (const build of all) {
      const expected = standalonePreset(id, { ...build, camo: 'carbon' });
      const engine = { ctx, buildFields: trainingBuildFields(id, build), specs: [{ id, mag: expected.capacity }] };
      assert.equal(onlineWeaponPreset(engine, id), expected);
      assert.equal(slot.def.build.camo, 'carbon');
      count++;
    }
  }
  assert.equal(count, 1917);
});

const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(options = {}) {
  const controller = new AbortController();
  const main = { def: { id: 'smg', build: { magazine: 'std', optic: 'irons' } } };
  const pistol = { def: { id: 'pistol', build: {} } };
  const arsenal = { state: 'ready', slot: main, slots: [main, pistol] };
  const vm = { id: 'smg' };
  const initial = { scene: {}, camera: {}, enabled: true };
  const gfx = { vmPass: { ...initial }, vmBlurPass: { enabled: true }, renderer: { domElement: {} } };
  const engine = {
    primary: 'smg', game: { state: 'playing' }, runtime: {},
    player: { alive: true, adsK: 1, mode: 'normal', stance: 'stand' }, ctx: { arsenal, vm },
    buildFields: { weaponBuilds: { smg: { magazine: 'ext', optic: 'holo' }, pistol: { magazine: 'ext' } } },
    specs: [{ id: 'smg', mag: 48 }, { id: 'pistol', mag: 23 }],
  };
  const trace = [];
  const layer = { scene: {}, camera: {} };
  let loadouts;
  const kit = {
    async select(id, build, partner) {
      trace.push(['select', build.magazine]);
      await options.stage?.(build);
      loadouts = { [id]: build, [partner.weapon]: partner.build };
      this.activate(id);
    },
    activate(id) { this.model = { id, build: loadouts[id] }; },
    weapon: {
      poses: 0,
      update(_, state) {
        if (state.alive) this.poses++;
        this.pose = { ...state };
        if (!state.alive) this.flash = false;
      },
      preparePass() { return layer; },
      fire() { if (this.pose?.alive) { this.flash = true; trace.push('fire'); } },
    },
    dispose() { trace.push('kit:dispose'); }, contextLost() { trace.push('kit:lost'); },
  };
  const mark = { hide() { this.kind = null; }, update(kind) { this.kind = kind; },
    dispose() { trace.push('mark:dispose'); } };
  const open = () => createOnlineViewmodel({ engine, gfx, signal: controller.signal,
    createKit: async () => kit, createMark: options.createMark ?? (async () => mark) });
  return { open, controller, kit, engine, primary: main, pistol, vm, arsenal, gfx, initial, layer, trace, mark };
}

test('slide, aim, burst and melee share the same view until an unrecognised action or pause', async () => {
  const { open, kit, engine, arsenal, gfx, initial, layer, mark } = fixture();
  const view = await open();
  engine.player.mode = 'slide';
  for (let i = 0; i < 3; i++) {
    view.fire('smg');
    view.update(.016);
    assert.equal(view.stats().shots, i + 1);
    assert.ok(kit.weapon.pose.slide && kit.weapon.pose.fired);
    assert.equal(mark.kind, 'ring');
    view.update(.016);
    assert.equal(kit.weapon.pose.fired, false);
  }
  Object.assign(arsenal, { state: 'melee', clipName: 'melee', clipDur: .45, clipT: 0 });
  view.update(.016);
  assert.equal(view.stats().reticle, null);
  assert.equal(gfx.vmPass.scene, layer.scene);
  engine.player.adsK = 0;
  arsenal.clipT = .185;
  view.update(.016);
  assert.ok(kit.weapon.pose.slide && !kit.weapon.pose.fired);
  assert.equal(kit.weapon.pose.melee, .185 / .45);
  assert.equal(view.stats().shots, 3);
  assert.equal(gfx.vmPass.scene, layer.scene);
  arsenal.clipName = 'inspect';
  view.update(.016);
  assert.deepEqual(gfx.vmPass, initial);
  assert.equal(kit.weapon.flash, false);
  arsenal.state = 'ready';
  engine.player.mode = 'normal';
  view.fire('smg');
  view.update(.016);
  assert.ok(kit.weapon.flash && !kit.weapon.pose.slide && !kit.weapon.pose.melee);
  view.fire('smg');
  engine.game.state = 'paused';
  view.update(.016);
  assert.deepEqual(gfx.vmPass, initial);
  assert.equal(kit.weapon.flash, false);
  engine.game.state = 'playing';
  view.update(.016);
  assert.equal(gfx.vmPass.scene, layer.scene);
  assert.equal(view.stats().shots, 4);
  assert.equal(kit.weapon.flash, false);
  view.dispose();
});

test('a shot on a disabled first frame never flashes when the pass becomes available', async () => {
  const { open, kit, gfx } = fixture();
  const view = await open();
  gfx.vmPass.enabled = false;
  view.fire('smg');
  view.update(.016);
  assert.equal(view.stats().active, false);
  assert.equal(kit.weapon.flash, false);
  gfx.vmPass.enabled = true;
  view.update(.016);
  assert.equal(view.stats().active, true);
  assert.equal(kit.weapon.flash, false);
  view.dispose();
});

test('a replacement slot with the same gun starts without the previous flash or queued shot', async () => {
  const { open, kit, primary, arsenal, trace } = fixture();
  const view = await open();
  view.fire('smg');
  view.update(.016);
  assert.ok(kit.weapon.flash);
  view.fire('smg');
  arsenal.slot = arsenal.slots[0] = { def: { ...primary.def } };
  view.update(.016);
  assert.equal(kit.weapon.flash, false);
  assert.equal(view.stats().shots, 1);
  assert.equal(view.stats().active, true);
  assert.deepEqual(trace, [['select', 'ext'], 'fire']);
  view.fire('smg');
  view.update(.016);
  assert.ok(kit.weapon.flash);
  assert.equal(view.stats().shots, 2);
  view.dispose();
});

test('an awake rig solves one pose per shot and can fire immediately after being restored', async () => {
  const { open, kit, trace } = fixture();
  const view = await open();
  view.update(.016);
  for (let i = 0; i < 6; i++) {
    view.fire('smg');
    view.update(.016);
  }
  assert.equal(kit.weapon.poses, 7);
  view.reset();
  assert.equal(kit.weapon.flash, false);
  view.fire('smg');
  view.update(.016);
  assert.equal(kit.weapon.flash, true);
  assert.equal(trace.filter(entry => entry === 'fire').length, 7);
  view.dispose();
});

test('holstering hides the old optic while aim is still easing out', async () => {
  const { open, arsenal, mark, gfx, layer } = fixture();
  const view = await open();
  view.update(.016);
  assert.equal(mark.kind, 'ring');
  Object.assign(arsenal, { state: 'holster', clipName: 'holster', clipT: .016, clipDur: .22 });
  view.update(.016);
  assert.equal(view.stats().reticle, null);
  assert.ok(!mark.kind);
  assert.equal(gfx.vmPass.scene, layer.scene);
  view.dispose();
});

test('switching, unsupported actions, death, restoring the context and leaving return the original pass', async () => {
  const { open, kit, engine, pistol, vm, arsenal, gfx, initial, layer, trace, mark, controller } = fixture();
  const view = await open();
  view.update(.016);
  assert.equal(gfx.vmPass.scene, layer.scene);
  assert.equal(gfx.vmBlurPass.enabled, false);
  assert.equal(mark.kind, 'ring');
  assert.equal(view.stats().build.magazine, 'ext');
  view.fire('smg');
  view.update(.016);
  view.update(.016);
  assert.equal(view.stats().shots, 1);
  assert.ok(kit.weapon.flash);
  arsenal.state = 'inspect';
  view.update(.016);
  assert.deepEqual(gfx.vmPass, initial);
  assert.equal(gfx.vmBlurPass.enabled, true);
  assert.equal(mark.kind, null);
  assert.equal(kit.weapon.flash, false);
  arsenal.state = 'ready';
  arsenal.slot = pistol;
  vm.id = 'pistol';
  view.update(.016);
  assert.equal(view.stats().id, 'pistol');
  assert.equal(view.stats().build.magazine, 'ext');
  assert.equal(view.stats().reticle, null);
  engine.player.alive = false;
  view.update(.016);
  assert.equal(view.stats().active, false);
  assert.deepEqual(gfx.vmPass, initial);
  engine.player.alive = true;
  view.update(.016);
  view.contextLost();
  assert.deepEqual(gfx.vmPass, initial);
  view.update(.016);
  assert.equal(gfx.vmPass.camera, layer.camera);
  controller.abort();
  view.dispose();
  assert.deepEqual(gfx.vmPass, initial);
  assert.equal(gfx.vmBlurPass.enabled, true);
  assert.deepEqual(trace, [['select', 'ext'], 'fire', 'kit:lost', 'mark:dispose', 'kit:dispose']);
});

test('loadout bursts serialize, never expose an intermediate build and recover after a capacity mismatch', async () => {
  let release;
  const { open, engine, gfx, initial, trace } = fixture({ stage(build) {
    if (build.magazine === 'fast') return new Promise(resolve => { release = resolve; });
  } });
  const view = await open();
  view.update(.016);
  function swap(magazine, mag) {
    engine.buildFields = { weaponBuilds: { ...engine.buildFields.weaponBuilds, smg: { magazine } } };
    engine.specs[0].mag = mag;
    view.update(.016);
  }
  swap('fast', standalonePreset('smg', { magazine: 'fast' }).capacity);
  swap('std', 32);
  assert.equal(view.stats().pending, true);
  assert.deepEqual(gfx.vmPass, initial);
  release();
  await tick();
  view.update(.016);
  assert.equal(view.stats().build.magazine, 'std');
  assert.equal(view.stats().active, true);
  swap('ext', 32);
  assert.equal(view.stats().failed, true);
  assert.deepEqual(gfx.vmPass, initial);
  swap('ext', 48);
  await tick();
  view.update(.016);
  assert.equal(view.stats().active, true);
  assert.equal(view.stats().build.magazine, 'ext');
  assert.deepEqual(trace.map(e => e[1]), ['ext', 'fast', 'std', 'ext']);
  view.dispose();
});

test('leaving while optics finish loading releases the late HUD and staged weapon once', async () => {
  let finish;
  const f = fixture({ createMark: () => new Promise(resolve => { finish = resolve; }) });
  const opening = f.open();
  await tick();
  f.controller.abort();
  finish(f.mark);
  await assert.rejects(opening, { name: 'AbortError' });
  assert.deepEqual(f.trace, ['kit:dispose', 'mark:dispose']);
});

test('leaving during a pending optic stylesheet load clears both callbacks and releases the kit', async () => {
  const { gfx, engine, controller, kit, trace } = fixture();
  let sheet, removed = 0;
  gfx.renderer.domElement.ownerDocument = {
    getElementById: () => ({ append: assert.fail }),
    createElement: () => ({ setAttribute() {}, remove() { removed++; } }),
    head: { append(node) { sheet = node; } },
  };
  const opening = createOnlineViewmodel({ gfx, engine, signal: controller.signal, createKit: async () => kit });
  await tick();
  assert.ok(sheet.onload && sheet.onerror);
  controller.abort();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(sheet.onload, null);
  assert.equal(sheet.onerror, null);
  assert.equal(removed, 1);
  assert.deepEqual(trace, ['kit:dispose']);
});

test('the next primary chosen while paused cannot replace a living player’s equipped slot', async () => {
  const { open, primary, engine, trace, vm } = fixture();
  const view = await open();
  view.update(.016);
  engine.primary = 'shotgun';
  engine.buildFields = { weaponBuilds: { ...engine.buildFields.weaponBuilds, shotgun: { magazine: 'ext' } } };
  for (let i = 0; i < 30; i++) view.update(.016);
  assert.equal(view.stats().frames, 31);
  assert.equal(view.stats().id, 'smg');
  assert.equal(trace.length, 1);
  primary.def = { id: 'shotgun', build: {} };
  vm.id = 'shotgun';
  view.update(.016);
  await tick();
  view.update(.016);
  assert.equal(view.stats().id, 'shotgun');
  assert.equal(view.stats().build.magazine, 'ext');
  assert.equal(view.stats().active, true);
  assert.equal(trace.length, 2);
  view.dispose();
});
