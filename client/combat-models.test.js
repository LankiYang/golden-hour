import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as THREE from 'three';
import { bindThree } from './three-runtime.js';
import { Box3, Group, Vector3 } from 'three';
import { afterLobbyPaint, installCombatModels, preloadDefaultWeapon, m200FactorySight, m200ScopeState, m200Sights } from './combat-models.js';
import { MODEL_WEAPONS } from './weapon-catalog.js';
import { Engine } from './engine.js';
import { mountNativeRoom } from './native-room.js';
import { bindNativeModels } from './native-runtime.js';
import { weaponRig } from './weapon-rigs.js';

bindThree(THREE);

function customAsset(rootName, attachName) {
  const scene = new Group(), factory = new Group(); factory.name = rootName; scene.add(factory);
  for (const name of ['Receiver', 'Barrel', 'Handguard', 'GasSystem', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Bipod', 'Underbarrel']) {
    const component = new Group(); component.name = name; factory.add(component);
  }
  const attachments = new Group(); attachments.name = attachName; scene.add(attachments);
  return { scene, scenes: [scene, attachments] };
}

function catalogAsset(weapon) {
  if (!weapon.model.shell) return { scene: { getObjectByName: () => ({}) } };
  const spec = weaponRig(weapon);
  return customAsset(spec.rootName, spec.variantScenes[0]);
}

test('lobby warmup allows a paint and clears the watchdog even when frames stall', async () => {
  for (const hidden of [false, true]) {
    const frames = new Set(), timers = new Set();
    const win = {
      requestAnimationFrame(fn) { frames.add(fn); return fn; },
      cancelAnimationFrame(fn) { frames.delete(fn); },
      setTimeout(fn) { timers.add(fn); return fn; },
      clearTimeout(fn) { timers.delete(fn); },
    };
    const nextFrame = () => {
      const [fn] = frames;
      frames.delete(fn);
      fn();
    };
    let open = false;
    const ready = afterLobbyPaint(win).then(() => { open = true; });
    if (hidden) [...timers][0]();
    else {
      nextFrame();
      await Promise.resolve();
      assert.equal(open, false);
      nextFrame();
    }
    await ready;
    assert.equal(frames.size, 0);
    assert.equal(timers.size, 0);
  }
});

const tick = () => new Promise(resolve => setImmediate(resolve));
function lobbyFixture(primary) {
  const menus = { page: 'main', gs: {} };
  const ctx = { settings: { primary }, hud: { menus } };
  const GH = { G: { state: 'menu' }, debug: { ctx, vm: { ctx: { buildGun: id => ({ id }) }, guns: {} } } };
  const models = bindNativeModels(GH);
  return { GH, models, menus };
}

for (const mobile of [false, true]) test('lobby prioritizes the primary and rechecks selection at each free slot on ' +
  (mobile ? 'mobile' : 'desktop'), async () => {
  const { GH, models, menus } = lobbyFixture('vector');
  const active = new Map(), requests = [];
  const load = preloadDefaultWeapon(file => new Promise(resolve => {
    const weapon = MODEL_WEAPONS.find(w => w.model.file === file);
    requests.push(weapon.id);
    active.set(weapon.id, () => {
      active.delete(weapon.id);
      resolve(catalogAsset(weapon));
    });
  }));
  let reveal;
  const afterLobby = new Promise(resolve => { reveal = resolve; });
  const frames = [];
  const selected = installCombatModels(models, { load, mobile, afterLobby, schedule: fn => frames.push(fn) });
  assert.equal(installCombatModels(models), selected);
  assert.deepEqual(requests, ['ar', 'vector']);
  active.get('vector')();
  assert.deepEqual(await selected, ['vector', true]);
  assert.ok(GH.readyWorldModels.has('vector'));
  active.get('ar')();
  await tick();
  assert.deepEqual(requests, ['ar', 'vector'], 'no optional weapon can compete with the first paint');
  assert.equal(frames.length, 0, 'native weapon warmup must wait too');
  reveal();
  await tick();
  assert.equal(frames.length, 1);
  const limit = mobile ? 1 : 2;
  assert.deepEqual([...active.keys()], mobile ? ['m200'] : ['m200', 'rpk']);
  menus.page = 'gunsmith';
  menus.gs.w = 'mk14';
  active.get('m200')();
  await tick();
  assert.equal(requests.at(-1), 'mk14');
  assert.equal(active.size, limit);
  menus.page = 'pause';
  models.ctx.settings.primary = 'acr';
  GH.G.state = 'playing';
  models.vm.id = 'scar';
  active.get('mk14')();
  await tick();
  assert.equal(requests.at(-1), 'scar');
  active.get('scar')();
  await tick();
  assert.equal(requests.at(-1), 'acr');
  while (active.size) {
    assert.ok(active.size <= limit);
    active.values().next().value();
    await tick();
  }
  assert.equal(requests.length, MODEL_WEAPONS.length);
  assert.equal(new Set(requests).size, requests.length);
  assert.ok(Object.values(await GH.combatModels).every(Boolean));
  frames.shift()();
  assert.equal(frames.length, 0, 'fast deployment stops any pending world mesh warmup');
});

test('a low-data native primary needs no model and a failed lobby cancels unstarted jobs', async () => {
  for (const afterLobby of [Promise.resolve(false), Promise.reject(Error('menu failed'))]) {
    const { GH, models } = lobbyFixture('smg');
    let requested = 0;
    const selected = installCombatModels(models, { afterLobby, load() { requested++; } });
    assert.equal(selected, undefined);
    const result = await GH.combatModels;
    assert.ok(result.operator);
    for (const weapon of MODEL_WEAPONS) assert.equal(result[weapon.model.key ?? weapon.id], false);
    assert.equal(requested, 0);
  }
});

test('deploying before lobby paint skips prewarming but keeps native and imported world guns available', async () => {
  const { GH, models } = lobbyFixture('smg');
  const frames = [], built = [];
  models.ctx.botCtx = {
    worldGun(id) {
      built.push(id);
      return { id, root: new Group(), anchors: { muzzle: new Vector3(), sight: new Vector3() } };
    },
  };
  let reveal;
  const afterLobby = new Promise(resolve => { reveal = resolve; });
  installCombatModels(models, {
    afterLobby, mobile: true, schedule: fn => frames.push(fn),
    load: file => catalogAsset(MODEL_WEAPONS.find(w => w.model.file === file)),
  });
  GH.G.state = 'loading';
  reveal();
  assert.ok((await GH.combatModels).rpk);
  assert.equal(frames.length, 0);
  assert.deepEqual(built, []);
  const native = ['ar', 'smg', 'shotgun', 'pistol'];
  for (const id of native) assert.equal(models.ctx.botCtx.worldGun(id).id, id);
  assert.equal(models.ctx.botCtx.worldGun('rpk').id, 'rpk');
  assert.deepEqual(built, [...native, 'ar']);
});

test('a stalled primary releases the mobile slot and a late decoder cannot overwrite native art', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const warning = t.mock.method(console, 'warn', () => {});
  const { GH, models } = lobbyFixture('scar');
  const requests = [];
  let late, signal, disposed = 0;
  const selected = installCombatModels(models, {
    mobile: true, afterLobby: Promise.resolve(),
    load(file, cancel) {
      const weapon = MODEL_WEAPONS.find(w => w.model.file === file);
      requests.push(weapon.id);
      if (weapon.id === 'scar') {
        signal = cancel;
        return new Promise(resolve => {
          late = () => {
            const asset = catalogAsset(weapon);
            asset.scene.geometry = { dispose() { disposed++; } };
            resolve(asset);
          };
        });
      }
      if (weapon.id === 'rpk') throw Error('missing GLB');
      return catalogAsset(weapon);
    },
  });
  await tick();
  assert.deepEqual(requests, ['scar']);
  t.mock.timers.tick(15000);
  assert.deepEqual(await selected, ['scar', false]);
  assert.equal(signal.aborted, true);
  assert.deepEqual(await GH.combatModels, {
    operator: true, carbine: true, m200: true, rpk: false, acr: true, vector: true, scar: false, mk14: true,
  });
  late();
  await tick();
  assert.equal(disposed, 1);
  assert.equal(warning.mock.callCount(), 2);
  assert.equal(requests.length, MODEL_WEAPONS.length);
  assert.equal(GH.readyWorldModels.has('scar'), false);
  assert.deepEqual(models.vm.ctx.buildGun('scar'), { id: 'scar' });
});

test('the lobby fetches and decodes all shipped GLBs once through abortable requests', async t => {
  const { self, createImageBitmap, fetch } = globalThis;
  t.after(() => Object.assign(globalThis, { self, createImageBitmap }));
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  const files = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input.url ?? input);
    if (url.protocol === 'blob:') return fetch(input, options);
    assert.equal(url.protocol, 'file:');
    assert.equal(options.signal.aborted, false);
    files.push(url.pathname.split('/').at(-1));
    return new Response(await fs.readFile(url));
  });
  const { models, GH } = lobbyFixture('ar');
  let reveal;
  const afterLobby = new Promise(resolve => { reveal = resolve; });
  const selected = installCombatModels(models, { load: preloadDefaultWeapon(), mobile: true, afterLobby });
  assert.deepEqual(await selected, ['carbine', true]);
  assert.deepEqual(files, ['hotel-carbine.glb']);
  reveal();
  assert.ok(Object.values(await GH.combatModels).every(Boolean));
  assert.deepEqual(files, MODEL_WEAPONS.map(weapon => weapon.model.file));
  assert.equal(GH.readyWorldModels.size, MODEL_WEAPONS.length - 1);
});

test('combat art loads the optional carbine, M200, RPK and Arsenal v2 weapon models', async () => {
  const requested = [];
  const part = { clone: () => ({ clone: part.clone }) };
  const GH = { debug: { vm: { ctx: { buildGun: () => ({ id: 'smg' }) }, guns: {} } } };
  const byFile = {
    'rpk.glb': () => customAsset('RPK_74', 'RPK attachments'),
    'acr.glb': () => customAsset('ACR_68', 'ACR attachments'),
    'vector.glb': () => customAsset('KRISS_Vector', 'Vector attachments'),
    'scar.glb': () => customAsset('SCAR_H', 'SCAR-H attachments'),
    'mk14.glb': () => customAsset('MK14_EBR', 'Mk14 EBR attachments'),
  };
  GH.debug.ctx = { settings: { primary: 'ar' } };
  let resume;
  const otherModels = new Promise(resolve => { resume = resolve; });
  const load = preloadDefaultWeapon(async name => {
    requested.push(name);
    if (name !== 'hotel-carbine.glb') await otherModels;
    return byFile[name] ? byFile[name]() : { scene: { getObjectByName: () => part } };
  });
  assert.deepEqual(requested, ['hotel-carbine.glb']);
  const selected = installCombatModels(bindNativeModels(GH), { load });
  // The selected primary is available without waiting for the other six.
  assert.deepEqual(await selected, ['carbine', true]);
  assert.ok(GH.lobbyCarbine);
  assert.equal(GH.readyWorldModels.size, 0);
  resume();
  assert.deepEqual(await GH.combatModels, {
    operator: true, carbine: true, m200: true, rpk: true, acr: true, vector: true, scar: true, mk14: true,
  });
  assert.deepEqual(requested, ['hotel-carbine.glb', 'm200.glb', 'rpk.glb', 'acr.glb', 'vector.glb', 'scar.glb', 'mk14.glb']);
});

test('all 4 Arsenal v2 GLB models decode with Meshopt and expose factory, attachments and camo surfaces', async () => {
  const prevSelf = globalThis.self;
  globalThis.self = globalThis;
  try {
    const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
      import('./vendor/gltf-loader.js'),
      import('./vendor/meshopt-decoder.js'),
    ]);
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const specs = [
      ['acr.glb', 'ACR_68', 'ACR_attachments', ['acrreflex', 'acrholo', 'acrprism', 'acrbrake', 'acrquiet', 'acrvgrip', 'acrangled', 'acr30', 'acr45', 'acrfast', 'acrstd', 'acrlight']],
      ['vector.glb', 'KRISS_Vector', 'Vector_attachments', ['vecreflex', 'vecholo', 'veccomp', 'vecquiet', 'vecvgrip', 'vecangled', 'veclaser', 'vec25', 'vec40', 'vecfast', 'vecfold', 'vecstock']],
      ['scar.glb', 'SCAR_H', 'SCAR-H_attachments', ['scarholo', 'scarprism', 'scarscope', 'scarbrake', 'scarquiet', 'scarvgrip', 'scarbipod', 'scar20', 'scar30', 'scarfast', 'scarboot', 'scarlight']],
      ['mk14.glb', 'MK14_EBR', 'Mk14_EBR_attachments', ['mk14prism', 'mk14scope', 'mk14brake', 'mk14quiet', 'mk14bipod', 'mk14vgrip', 'mk14light', 'mk1420', 'mk1430', 'mk14fast', 'mk14ebr', 'mk14compact']],
    ];
    for (const [file, rootName, attachScene, expectedIds] of specs) {
      const buf = await fs.readFile(new URL(`../assets/models/${file}`, import.meta.url));
      const gltf = await new Promise((resolve, reject) => loader.parse(
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', resolve, reject,
      ));
      const factory = gltf.scene.getObjectByName(rootName);
      assert.ok(factory, `${file} missing root ${rootName}`);
      let camoMeshes = 0;
      factory.traverse(node => { if (node.isMesh && node.userData.camoSurface) camoMeshes++; });
      assert.ok(camoMeshes >= 3, `${file} must tag camo surfaces (found ${camoMeshes})`);
      const variants = gltf.scenes.find(s => s.name === attachScene);
      assert.ok(variants, `${file} missing attachment scene ${attachScene}`);
      for (const attId of expectedIds) {
        const obj = variants.getObjectByName(attId);
        assert.ok(obj, `${file} missing attachment variant ${attId}`);
      }
    }
  } finally {
    globalThis.self = prevSelf;
  }
});

test('RPK uses its own model parts while retaining the native arms, magazines and animation shell', async () => {
  const root = new Group(), nativeArm = new Group(); nativeArm.name = 'armR'; root.add(nativeArm);
  const vm = {
    id: 'ar', guns: {},
    ctx: { buildGun(id, options) {
      const gunRoot = root.clone();
      return { id, root: gunRoot, build: options?.build ?? { camo: 'factory' }, parts: { mag: new Group() }, anchors: { muzzle: new Vector3(), sight: new Vector3(), gripR: new Group(), gripL: new Group() }, hip: { pos: new Vector3() } };
    } },
  };
  const scene = new Group(), factory = new Group(); factory.name = 'RPK_74'; scene.add(factory);
  for (const name of ['Receiver', 'Barrel', 'Handguard', 'GasSystem', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Bipod']) {
    const part = new Group(); part.name = name;
    const marker = new Group(); marker.name = 'factory-' + name; part.add(marker); factory.add(part);
  }
  const attachments = new Group(); attachments.name = 'RPK_attachments'; scene.add(attachments);
  for (const name of ['rpk75', 'rpkquiet', 'rpkscope', 'rpkfold', 'rpkfoldstock']) {
    const part = new Group(); part.name = name;
    const marker = new Group(); marker.name = 'variant-' + name; part.add(marker); attachments.add(part);
  }
  const GH = { debug: { vm, rpkArt: { build: () => ({ optic: 'rpkscope', muzzle: 'rpkquiet', underbarrel: 'rpkfold', magazine: 'rpk75', stock: 'rpkfoldstock' }) } } };
  const carbine = new Group();
  for (const name of ['Frame', 'Magazine', 'Stock', 'Muzzle']) { const part = new Group(); part.name = name; carbine.add(part); }
  installCombatModels(bindNativeModels(GH), { load: async name => name === 'rpk.glb' ? { scene, scenes: [scene, attachments] } : ({ scene: name === 'm200.glb' ? new Group() : carbine }) });
  await GH.combatModels;
  const gun = vm.ctx.buildGun('rpk');
  assert.equal(gun.id, 'rpk');
  assert.equal(gun.root.name, 'RPK');
  assert.equal(gun.root.getObjectByName('armR') !== null, true);
  assert.ok(gun.parts.mag.getObjectByName('variant-rpk75'));
  assert.ok(gun.root.getObjectByName('variant-rpkquiet'));
  assert.ok(gun.root.getObjectByName('variant-rpkscope'));
  assert.ok(gun.root.getObjectByName('variant-rpkfold'));
  assert.ok(gun.root.getObjectByName('variant-rpkfoldstock'));
  assert.deepEqual(gun.anchors.muzzle.toArray(), [0, .041, -1.073]);
});

test('real rpk.glb provides all 11 independent attachments and mounts visibly for Gunsmith & ADS', async () => {
  const prevSelf = globalThis.self;
  globalThis.self = globalThis;
  try {
    const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
      import('./vendor/gltf-loader.js'),
      import('./vendor/meshopt-decoder.js'),
    ]);
    const buf = await fs.readFile(new URL('../assets/models/rpk.glb', import.meta.url));
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const gltf = await new Promise((resolve, reject) => loader.parse(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      '',
      resolve,
      reject,
    ));

    const factory = gltf.scene.getObjectByName('RPK_74');
    assert.ok(factory, 'rpk.glb factory root RPK_74 must exist');
    const variants = gltf.scenes.find(candidate => candidate.name === 'RPK_attachments');
    assert.ok(variants, 'GLTFLoader must expose sanitized RPK_attachments scene');

    for (const id of ['rpkprism', 'rpkscope', 'rpkbrake', 'rpkquiet', 'rpkbipod', 'rpkfold', 'rpk40', 'rpk75', 'rpkfast', 'rpkwood', 'rpkfoldstock']) {
      const part = variants.getObjectByName(id);
      assert.ok(part, `RPK attachment ${id} must exist in RPK_attachments`);
      const bounds = new Box3().setFromObject(part);
      assert.ok(!bounds.isEmpty(), `RPK attachment ${id} must contain geometry`);
    }

    const foldStockBounds = new Box3().setFromObject(variants.getObjectByName('rpkfoldstock'));
    assert.ok(foldStockBounds.min.x >= -.04 && foldStockBounds.max.x <= .04, 'rpkfoldstock must stay centered along the receiver axis');
    assert.ok(foldStockBounds.max.z >= .35, 'rpkfoldstock must extend rearwards along +Z');

    for (const opticId of ['rpkprism', 'rpkscope']) {
      const materials = [];
      variants.getObjectByName(opticId).traverse(node => { if (node.isMesh) materials.push(node.material); });
      assert.ok(materials.some(m => m.transparent && m.opacity <= .15), `${opticId} needs translucent objective glass`);
      assert.ok(materials.some(m => m.emissive && m.emissive.getHex() !== 0), `${opticId} needs illuminated reticle`);
    }

    const vm = {
      id: 'ar', guns: {},
      ctx: {
        buildGun(id, options) {
          const root = new Group();
          const armR = new Group(); armR.name = 'armR'; root.add(armR);
          const mounts = { optic: new Group(), muzzle: new Group(), underbarrel: new Group() };
          for (const mount of Object.values(mounts)) {
            mount.visible = false;
            mount.position.set(0, .1, -.45);
            root.add(mount);
          }
          return {
            id, root, build: options?.build ?? { camo: 'factory' },
            parts: { mag: new Group() }, mounts,
            anchors: { muzzle: new Vector3(), sight: new Vector3(), eye: new Vector3(), gripR: new Group(), gripL: new Group() },
            hip: { pos: new Vector3() },
          };
        },
      },
    };
    const carbine = new Group();
    for (const name of ['Frame', 'Magazine', 'Stock', 'Muzzle']) { const p = new Group(); p.name = name; carbine.add(p); }
    const GH = {
      three: THREE,
      debug: { vm, rpkArt: { build: () => ({ optic: 'rpkscope', muzzle: 'rpkquiet', underbarrel: 'rpkfold', magazine: 'rpk75', stock: 'rpkfoldstock', camo: 'factory' }) } },
    };
    installCombatModels(bindNativeModels(GH), { load: async name => name === 'rpk.glb' ? gltf : ({ scene: name === 'm200.glb' ? new Group() : carbine }) });
    await GH.combatModels;

    const gun = vm.ctx.buildGun('rpk');
    assert.equal(gun.mounts.optic.visible, true);
    assert.equal(gun.mounts.muzzle.visible, true);
    assert.equal(gun.mounts.underbarrel.visible, true);
    assert.equal(gun.mounts.optic.getObjectByName('Optic')?.userData.attachment, 'rpkscope');
    assert.equal(gun.mounts.muzzle.getObjectByName('Muzzle')?.userData.attachment, 'rpkquiet');
    assert.equal(gun.mounts.underbarrel.getObjectByName('Bipod')?.userData.attachment, 'rpkfold');
    assert.ok(gun.parts.mag.getObjectByName('Magazine')?.children.some(child => child.name.startsWith('rpk75')));
    assert.ok(gun.root.getObjectByName('Stock')?.children.some(child => child.name.startsWith('rpkfoldstock')));
    assert.deepEqual(gun.anchors.sight.toArray(), [0, .156, -.022]);
    assert.equal(gun.adsDist, .21);
  } finally {
    globalThis.self = prevSelf;
  }
});

test('M200 model uses native firing behavior with its own mesh and sight line', async () => {
  const vmRoot = new Group();
  const nativeMesh = new Group();
  vmRoot.add(nativeMesh);
  const vm = {
    guns: {},
    ctx: {
      buildGun(id) {
        return {
          id,
          root: vmRoot,
          build: { camo: 'field', stock: 'std' },
          parts: { mag: new Group() },
          anchors: { muzzle: new Vector3(), sight: new Vector3(), eject: new Vector3() },
          hip: { pos: new Vector3() },
        };
      },
    },
  };
  const GH = { debug: { vm } };
  const m200Scene = new Group();
  m200Scene.name = 'M200 scene';
  const carbineScene = new Group();
  for (const name of ['Frame', 'Magazine', 'Stock', 'Muzzle']) {
    const part = new Group();
    part.name = name;
    carbineScene.add(part);
  }
  const builtWith = [];
  const originalBuild = vm.ctx.buildGun;
  vm.ctx.buildGun = function (id, options) {
    builtWith.push(id);
    return originalBuild.call(this, id, options);
  };
  installCombatModels(bindNativeModels(GH), {
    load: async name => name === 'rpk.glb' ? catalogAsset(MODEL_WEAPONS.find(w => w.id === 'rpk')) : ({ scene: name === 'm200.glb' ? m200Scene : carbineScene }),
  });
  await GH.combatModels;

  const gun = vm.ctx.buildGun('m200', { detail: 'view' });
  assert.deepEqual(builtWith, ['ar']);
  assert.equal(gun.id, 'm200');
  assert.equal(nativeMesh.visible, false);
  assert.equal(gun.root.children.at(-1).name, 'M200 scene');
  assert.deepEqual(gun.anchors.muzzle.toArray(), [0, 0.04, -0.84]);
  assert.deepEqual(gun.anchors.sight.toArray(), [0, 0.1113, -0.13]);
});

test('a late M200 model preserves the bolt and queued reload across two room re-entries', async () => {
  const player = { alive: true }, cues = [], sent = [];
  const arsenal = {
    reset(id) {
      this.def = { id, mag: 5, adsTime: .4 };
      this.slot = { def: this.def, ammo: 5, reserve: 20 };
      this.state = 'ready';
      this.ads = 0;
    },
    _fire() { this.sinceFire = 0; this.slot.ammo--; this._eject(); },
    _eject() { cues.push('eject'); },
    update(dt) { this.sinceFire += dt; },
    startReload() { this.state = 'reload'; },
  };
  const ctx = {
    arsenal, player, settings: { primary: 'ar' }, audio: { reload(_id, cue) { cues.push(cue); } },
    match: { bots: [], k9: { clear() {} } }, hud: { show() {}, menus: { go() {} } }, combat: {},
  };
  const host = { debug: { ctx, arsenal, vm: { guns: {}, ctx: {} } } };
  const models = bindNativeModels(host);
  let finishM200;
  await installCombatModels(models, { load(file) {
    const weapon = MODEL_WEAPONS.find(w => w.model.file === file);
    if (weapon.id === 'm200') return new Promise(resolve => { finishM200 = () => resolve(catalogAsset(weapon)); });
    return catalogAsset(weapon);
  } });
  const runtime = { ctx, player, game: {}, input: { el: new EventTarget(), unlock() {} } };
  const engine = new Engine({ writer: true, async send(command) { sent.push(command); } }, { runtime });
  engine.phase = 'live';
  for (let room = 1; room <= 3; room++) {
    engine.nativeRoom = mountNativeRoom(engine, 'm200', 'online');
    try {
      if (room === 1) {
        finishM200();
        assert.equal((await host.combatModels).m200, true);
      }
      cues.length = sent.length = 0;
      arsenal._fire(arsenal.slot, arsenal.def, 0);
      arsenal.update(.3);
      arsenal.startReload();
      assert.equal(arsenal.state, 'ready', 'bolt still locked in room ' + room);
      assert.equal(sent.length, 0);
      arsenal.update(.94);
      assert.deepEqual(cues, ['eject', 'pump_back', 'pump_fwd']);
      assert.equal(sent.length, 0);
      arsenal.update(.02);
      assert.equal(arsenal.state, 'reload');
      assert.deepEqual(sent, [{ type: 'reload', weapon: 'm200', nonce: room }]);
      assert.equal(arsenal.slot.ammo, 4);
    } finally {
      engine.nativeRoom.dispose();
      engine.reloadRequest = null;
    }
  }
});

test('a saved M200 primary is rebuilt with both arms after optional art loads', async () => {
  const clip = new Group();
  const saved = { id: 'm200', root: new Group(), build: { camo: 'factory' } };
  clip.add(saved.root);
  const requested = [];
  const vm = {
    id: 'm200', gun: saved, guns: { saved }, clip,
    ctx: {
      buildGun(id) {
        requested.push(id);
        const root = new Group();
        for (const name of ['armR', 'armL']) { const arm = new Group(); arm.name = name; root.add(arm); }
        return { id, root, build: {}, parts: { mag: new Group() }, anchors: { muzzle: new Vector3(), sight: new Vector3() }, hip: { pos: new Vector3() }, arms: { right: true, left: true } };
      },
    },
    build(ids, builds) { for (const id of ids) { const gun = this.ctx.buildGun(id, { build: builds[id] }); this.guns[id] = gun; clip.add(gun.root); } },
    show(id) { this.gun = this.guns[id]; },
  };
  const carbine = new Group();
  for (const name of ['Frame', 'Magazine', 'Stock', 'Muzzle']) { const part = new Group(); part.name = name; carbine.add(part); }
  const GH = { debug: { vm } };
  installCombatModels(bindNativeModels(GH), { load: async name => name === 'rpk.glb' ? catalogAsset(MODEL_WEAPONS.find(w => w.id === 'rpk')) : ({ scene: name === 'm200.glb' ? new Group() : carbine }) });
  await GH.combatModels;
  assert.deepEqual(requested, ['ar']);
  assert.notEqual(vm.gun, saved);
  assert.deepEqual(vm.gun.arms, { right: true, left: true });
  assert.ok(vm.gun.root.getObjectByName('armR'));
  assert.ok(vm.gun.root.getObjectByName('armL'));
  assert.equal(saved.root.parent, null);
});

test('M200 optics maintain camera near-plane eye relief and crossfade ocular portal smoothly into scope overlay', async () => {
  for (const [id, spec] of [['m200scope', m200FactorySight], ...Object.entries(m200Sights)]) {
    const smooth = x => x * x * (3 - 2 * x);
    for (let step = 0; step <= 100; step++) {
      const c = smooth(step / 100);
      const H = smooth(c) * .6 + c * .4;
      const gunZ = -.32 * (1 - H) + (-spec.line[2] - spec.adsDist) * H;
      const rearCameraZ = gunZ + spec.rearZ;
      assert.ok(rearCameraZ <= -.05, `${id} rear ocular must stay well in front of vmCamera near plane (-0.01m), got ${rearCameraZ}`);
    }
  }

  let prevBlend = 0;
  for (let i = 0; i <= 100; i++) {
    const k = i / 100;
    const state = m200ScopeState(k, true);
    assert.ok(state.scopeBlend >= prevBlend - 1e-9, 'scopeBlend must increase monotonically');
    prevBlend = state.scopeBlend;
  }
  assert.equal(m200ScopeState(.5, true).hideRig, false);
  assert.equal(m200ScopeState(1, true).hideRig, true);
  assert.equal(m200ScopeState(1, false).scopeBlend, 0);

  const m200Scene = new Group();
  const factory = new Group();
  factory.name = 'M200_Intervention';
  const optic = new Group();
  optic.name = 'Optic';
  const lensMat = new THREE.MeshStandardMaterial({ name: 'Blue-green optical coating' });
  const lensMesh = new THREE.Mesh(new THREE.PlaneGeometry(.02, .02), lensMat);
  lensMesh.name = 'Optic / Blue-green optical coating';
  optic.add(lensMesh);
  factory.add(optic);
  m200Scene.add(factory);

  const carbine = new Group();
  for (const name of ['Frame', 'Magazine', 'Stock', 'Muzzle']) { const p = new Group(); p.name = name; carbine.add(p); }

  const scopeEl = {
    id: '', hidden: false, dataset: {},
    style: { opacity: '', vars: {}, setProperty(k, v) { this.vars[k] = v; } },
    setAttribute() {},
  };
  const prevDoc = globalThis.document;
  globalThis.document = {
    getElementById: id => id === 'hud' ? { prepend() {} } : null,
    createElement: () => scopeEl,
  };
  try {
    const pose = new Group();
    pose.position.set(.08, -.15, -.28);
    const rig = new Group();
    rig.add(pose);
    const vm = {
      id: 'm200', guns: {}, gun: null, rig, pose, adsPrev: 0, adsArc: .4,
      ctx: {
        buildGun(id, options) {
          return {
            id, root: new Group(), build: options?.build ?? {},
            parts: { mag: new Group() },
            anchors: { muzzle: new Vector3(), sight: new Vector3(), eject: new Vector3() },
            hip: { pos: new Vector3() },
            update() {},
          };
        },
      },
      update(_dt, player) { this.rig.visible = player.alive; },
    };
    const GH = { G: { state: 'playing' }, three: THREE, debug: { vm } };
    installCombatModels(bindNativeModels(GH), { load: async name => name === 'rpk.glb' ? catalogAsset(MODEL_WEAPONS.find(w => w.id === 'rpk')) : ({ scene: name === 'm200.glb' ? m200Scene : carbine }) });
    await GH.combatModels;

    const gun = vm.ctx.buildGun('m200', { detail: 'view', build: { optic: 'm200scope' } });
    vm.gun = gun;
    assert.ok(gun.m200Portal?.apertureMask, 'viewmodel M200 attaches ocular depth mask');
    assert.ok(gun.m200Portal?.lensVeil, 'viewmodel M200 attaches ocular veil');
    assert.equal(gun.m200Portal.apertureMask.material[0].transparent, true, 'vmBlur filter skips aperture mask');
    assert.equal(gun.m200Portal.apertureMask.material[1].depthWrite, true, 'aperture mask punches depth in vmPass');

    vm.update(.016, { alive: true, adsK: .4 }, {});
    assert.equal(gun.m200Portal.apertureMask.visible, true);
    assert.equal(scopeEl.hidden, true);
    assert.equal(vm.rig.visible, true);

    vm.update(.016, { alive: true, adsK: .82 }, {});
    assert.equal(scopeEl.hidden, false);
    const midOpacity = Number(scopeEl.style.opacity);
    assert.ok(midOpacity > .15 && midOpacity < .85, `expected smooth mid-transition opacity, got ${midOpacity}`);
    assert.equal(vm.rig.visible, true, '3D rifle stays visible while crossfading into scope');

    gun.update(.016, { ads: .85, sprint: 0 });
    assert.ok(Math.abs(pose.position.x) < .03, 'cheek-weld alignment centers X toward optical axis');

    vm.update(.016, { alive: true, adsK: 1 }, {});
    assert.equal(scopeEl.style.opacity, '1.000');
    assert.equal(vm.rig.visible, false);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('one model failure does not shift or cancel other installation results', async t => {
  const GH = { debug: { vm: { ctx: { buildGun: () => ({ id: 'smg' }) }, guns: {} } } };
  const part = { clone: () => ({ clone: part.clone }) };
  const warn = t.mock.method(console, 'warn', () => {});
  installCombatModels(bindNativeModels(GH), { load(name) {
    if (name === 'acr.glb') throw Error('missing optional art');
    if (name === 'vector.glb') return Promise.reject(Error('offline'));
    if (name === 'rpk.glb') return customAsset('RPK_74', 'RPK attachments');
    if (name === 'scar.glb') return customAsset('SCAR_H', 'SCAR-H attachments');
    if (name === 'mk14.glb') return customAsset('MK14_EBR', 'Mk14 EBR attachments');
    return { scene: { getObjectByName: () => part } };
  } });
  assert.deepEqual(await GH.combatModels, {
    operator: true, carbine: true, m200: true, rpk: true, acr: false, vector: false, scar: true, mk14: true,
  });
  assert.equal(warn.mock.callCount(), 2);
});

test('one dispatcher per builder survives repeated installs, reverse completion and malformed models', async t => {
  const pending = new Map(), calls = [];
  const load = name => new Promise(resolve => {
    assert.ok(!pending.has(name), 'duplicate load: ' + name);
    pending.set(name, resolve);
  });
  function native(id, options) {
    calls.push({ owner: this, id, options });
    return { id, root: new Group(), anchors: { muzzle: new Vector3(), sight: new Vector3() } };
  }
  const vm = { ctx: { buildGun: native }, guns: {} };
  const botCtx = { worldGun: native };
  const studio = { buildGun: native, items: new Map(), cards: new Map(), flat: new Map(), shaded: {} };
  const ctx = { settings: { primary: 'mk14' }, botCtx, hud: { menus: { studio } } };
  const GH = { debug: { vm, ctx } };
  const warning = t.mock.method(console, 'warn', () => {});
  const models = bindNativeModels(GH);
  const selected = installCombatModels(models, { load });
  const all = GH.combatModels;
  const entries = [vm.ctx.buildGun, botCtx.worldGun, studio.buildGun];
  assert.equal(installCombatModels(models, { load }), selected);
  assert.equal(GH.combatModels, all);
  assert.equal(pending.size, MODEL_WEAPONS.length);
  vm.ctx.buildGun('mk14');
  assert.equal(calls.pop().id, 'mk14', 'native placeholder while loading');
  for (const weapon of [...MODEL_WEAPONS].reverse()) {
    const { model, id } = weapon;
    pending.get(model.file)(id === 'acr' ? { scene: new Group() } : catalogAsset(weapon));
    ctx.settings.primary = id;
    const result = await installCombatModels(models, { load });
    assert.deepEqual(result, [model.key ?? id, id !== 'acr']);
  }
  await all;
  assert.equal(warning.mock.callCount(), 1);
  assert.deepEqual([vm.ctx.buildGun, botCtx.worldGun, studio.buildGun], entries);
  assert.ok(!GH.readyWorldModels.has('acr'));
  const loadout = { optic: 'irons', muzzle: 'mk14quiet' };
  for (const [index, owner] of [vm.ctx, botCtx, studio].entries()) {
    const options = owner === botCtx ? loadout : { build: loadout, detail: 'view' };
    const gun = entries[index]('mk14', options);
    assert.equal(gun.id, 'mk14');
    assert.equal(gun.build, loadout);
    assert.equal(gun.anchors.muzzle.z, -.928);
    const call = calls.pop();
    assert.equal(call.owner, owner);
    assert.equal(call.id, 'ar');
    assert.equal(!!call.options.configureGrip, owner === vm.ctx);
    for (const id of ['acr', 'pistol']) {
      entries[index](id, options);
      assert.deepEqual(calls.pop(), { owner, id, options });
    }
  }
  assert.equal(calls.length, 0);
});

test('a failed late rebuild restores all cached variants and keeps the active gun attached', async t => {
  const clip = new Group();
  const saved = optic => ({ id: 'acr', build: { optic }, root: new Group() });
  const a = saved('irons'), b = saved('acrprism');
  clip.add(a.root, b.root);
  const vm = {
    id: 'acr', gun: a, guns: { a, b }, ctx: { buildGun: id => ({ id }) },
    build(ids, builds) {
      if (builds.acr.optic === 'acrprism') throw Error('cannot compile optic');
      const gun = this.guns.a = saved('irons');
      clip.add(gun.root);
    },
    show() { assert.fail('must not display a partial build'); },
  };
  const GH = { debug: { vm } };
  const warning = t.mock.method(console, 'warn', () => {});
  installCombatModels(bindNativeModels(GH), { load: file => catalogAsset(MODEL_WEAPONS.find(w => w.model.file === file)) });
  assert.equal((await GH.combatModels).acr, false);
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(vm.gun, a);
  assert.deepEqual(vm.guns, { a, b });
  assert.deepEqual(clip.children, [a.root, b.root]);
  assert.equal(vm.ctx.buildGun('acr').id, 'acr');
});

test('late M200 replaces prebaked cards without visiting the studio and keeps the HUD fallback', async () => {
  const fallback = { line: 'old' }, next = { line: 'new' };
  const studio = {
    items: new Map(), cards: new Map([['m200|saved', 1], ['ar|saved', 2]]),
    flat: new Map([['m200', fallback], ['m200|saved', fallback]]), shaded: { m200: 1 },
    buildGun() {}, icons() { return next; },
  };
  const menus = { studio, page: 'end', _refreshMain() {} };
  const GH = { debug: { ctx: { hud: { menus }, settings: { primary: 'm200' } },
    vm: { guns: {}, ctx: { buildGun() {} } } } };
  const part = { clone() { return this; } };
  installCombatModels(bindNativeModels(GH), { load: async name => ({
    scene: name === 'm200.glb' ? new Group() : { getObjectByName: () => part },
  }) });
  await GH.combatModels;
  assert.equal(studio.cards.has('m200|saved'), false);
  assert.equal(studio.cards.get('ar|saved'), 2);
  assert.equal(studio.flat.has('m200|saved'), false);
  assert.equal(studio.flat.get('m200'), fallback);
  assert.equal(studio.shaded.m200, 1, 'card() still has a fallback if the new shaded bake fails');
  menus.page = 'main';
  menus._refreshMain();
  assert.equal(studio.flat.get('m200'), next);
});

test('a failed tab icon bake retries on the next menu refresh and stops after success', async () => {
  const old = { line: 'old' }, fresh = { line: 'fresh' }, tab = { src: old.line };
  let attempts = 0;
  const studio = {
    items: new Map(), cards: new Map(), flat: new Map([['m200', old]]), shaded: {},
    icons(id) {
      if (id !== 'm200') return { line: id };
      // The native studio returns the factory fallback when baking fails.
      return ++attempts === 1 ? this.flat.get(id) : fresh;
    },
  };
  const menus = {
    studio, page: 'gunsmith', gs: { w: 'm200' }, _gsRender() {}, _refreshMain() {},
    pages: { gunsmith: { querySelector: selector => selector === '[data-w="m200"] img' ? tab : null } },
  };
  const GH = { debug: { ctx: { hud: { menus }, settings: { primary: 'm200' } },
    vm: { guns: {}, ctx: { buildGun() {} } } } };
  installCombatModels(bindNativeModels(GH), { load: file => catalogAsset(MODEL_WEAPONS.find(w => w.model.file === file)) });
  await GH.combatModels;
  assert.equal(attempts, 1);
  assert.equal(studio.flat.get('m200'), old);
  assert.equal(tab.src, old.line);
  menus.page = 'main';
  menus._refreshMain();
  assert.equal(studio.flat.get('m200'), fresh);
  assert.equal(tab.src, fresh.line);
  menus._refreshMain();
  menus.page = 'gunsmith';
  menus._gsRender(true);
  assert.equal(attempts, 2);
});

test('world model warmup runs once per menu frame and drops pending jobs outside the menu', async () => {
  const { scheduleWorldModels } = await import('./combat-models.js');
  const frames = [], built = [];
  const gh = { G: { state: 'menu' }, debug: { ctx: { botCtx: { worldGun: id => built.push(id) } } } };
  const enqueue = scheduleWorldModels(bindNativeModels(gh), cb => frames.push(cb));
  while (frames.length) {
    const count = built.length;
    assert.equal(frames.length, 1);
    frames.shift()();
    assert.equal(built.length, count + 1);
  }
  assert.ok(built.includes('smg'));
  assert.ok(!built.includes('m200'));
  for (const state of ['loading', 'playing', 'paused', 'over']) {
    gh.G.state = 'menu';
    enqueue('m200'); enqueue('m200'); enqueue('rpk');
    frames.shift()();
    assert.equal(built.at(-1), 'm200');
    gh.G.state = state;
    frames.shift()();
    enqueue('acr');
    assert.equal(frames.length, 0, state);
    assert.ok(!built.includes('rpk'), state);
  }
});
