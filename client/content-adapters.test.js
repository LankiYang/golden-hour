import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  filterClientCatalog,
  mapSceneAdapter,
  modeAdapter,
  registerMapScene,
  registerModeAdapter,
} from "./content-adapters.js";
import { prepareGltfSceneWith, limitSceneTextures, prepareMapLighting, createSceneDisposer } from "./maps/gltf-scene.js";
import { prepareClassicTraining } from "./classic-training.js";

test("menu and independent entry points defer scene, mode and classic training modules until selection", () => {
  // Bootstrap always imports these three entry modules alongside the native
  // bundle. Follow static imports and re-exports, excluding dynamic import().
  const entries = ["bootstrap", "telemetry", "pvp", "native-runtime", "renderer", "training",
    "hosted-training-game", "online-game", "online-actor-view", "online-viewmodel"];
  const url = name => new URL("./" + name + ".js", import.meta.url).href;
  const startup = new Set(entries.map(url));
  for (const file of startup) {
    const source = readFileSync(new URL(file), "utf8");
    for (const [, path] of source.matchAll(/\b(?:import|from)\s*["'](\.[^"']+\.js)["']/g))
      startup.add(new URL(path, file).href);
  }
  for (const name of ["maps/gltf-scene", "maps/map-scene", "maps/map-hud", "maps/static-batch",
    "maps/training-world", "modes/hardpoint", "modes/hardpoint-view", "modes/defusal", "modes/defusal-view",
    "modes/team-spectator", "modes/zombies", "modes/infected-view", "modes/cordon-supplies", "modes/cordon-hud"])
    assert.ok(!startup.has(url(name)), name + " is loaded before a map or mode is chosen");
});

test("lazy adapters provide synchronous lobby metadata and respect cancellation during import", async () => {
  const scene = mapSceneAdapter("gltf"), mode = modeAdapter("zombies");
  assert.equal(typeof scene.prepareTrainingWorld, "function");
  assert.equal(scene.sharedActorLayer, true);
  assert.ok(mode.cooperative && mode.independentActors && mode.switchMap);
  assert.deepEqual(mode.actions, ["interact"]);
  for (const modeId of ["cordon", "cordon-relay", "zombie-coop"]) {
    const name = modeId === "zombie-coop" ? "灰港行动小队" : "抗感染小队";
    assert.deepEqual(mode.lobby({ modeAdapter: "zombies", modeId }), [{ id: 0, name, capacity: 4 }]);
  }
  const hardpoint = modeAdapter("hardpoint"), defusal = modeAdapter("defusal");
  assert.equal(hardpoint.independentActors, true);
  assert.deepEqual(hardpoint.lobby({ capacity: 8 }), modeAdapter("teams").lobby({ capacity: 8 }));
  assert.deepEqual(defusal.actions, ["interact"]);
  for (const teamSize of [undefined, 4]) {
    assert.deepEqual(defusal.lobby({ teamSize }), [
      { id: 0, name: "进攻方", capacity: teamSize ?? 5 },
      { id: 1, name: "防守方", capacity: teamSize ?? 5 },
    ]);
  }
  for (const cancelled of [false, true]) {
    const controller = new AbortController();
    if (cancelled) controller.abort();
    const jobs = [scene, mode, hardpoint, defusal].map(adapter => adapter.prepare({ signal: controller.signal }));
    jobs.push(scene.prepareTrainingWorld(null, null, controller.signal));
    controller.abort();
    await Promise.all(jobs.map(job => assert.rejects(job, { name: "AbortError" })));
  }
});

test("a hardpoint room can mount and release the normal HUD after a cancelled import", async () => {
  const mode = modeAdapter("hardpoint"), room = { modeId: "hardpoint", scoreLimit: 150 };
  const start = () => {}, frame = () => {};
  const hud = { matchStart: start, board() {} };
  const engine = { ctx: { hud }, modeFrame: frame };
  const controller = new AbortController();
  const cancelled = mode.prepare({ engine, room, signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled.then(release => release()), { name: "AbortError" });
  assert.equal(engine.modeFrame, frame);
  assert.equal(hud.matchStart, start);
  const release = await mode.prepare({ engine, room });
  try {
    assert.notEqual(engine.modeFrame, frame);
    assert.notEqual(hud.matchStart, start);
  } finally { release(); }
  assert.equal(engine.modeFrame, frame);
  assert.equal(hud.matchStart, start);
});

test("selecting defusal mounts the bomb and spectator controls, then restores the previous HUD", async t => {
  const three = await import("three");
  const { document, window } = globalThis;
  t.after(() => Object.assign(globalThis, { document, window }));
  const element = () => Object.assign(new EventTarget(), {
    children: [new EventTarget(), {}, new EventTarget()],
    append() {}, after() {}, remove() {}, querySelector: () => ({ append() {} }),
  });
  const score = { textContent: "原规则" }, names = [{ textContent: "先锋" }, { textContent: "余烬" }];
  const body = { dataset: { modeId: "teams" } };
  globalThis.window = new EventTarget();
  globalThis.document = {
    body, createElement: element, querySelector: name => name === "#slim" ? score : element(),
    querySelectorAll: () => names,
  };
  const scene = new three.Scene(), update = () => {}, frame = () => {};
  const hud = { matchStart() {}, board() {}, map: { root: element(), update } };
  const engine = { three, ctx: { gfx: { scene }, hud }, modeFrame: frame };
  const room = { modeId: "defusal", scoreLimit: 5 };
  const release = await modeAdapter("defusal").prepare({ engine, room, signal: new AbortController().signal });
  try {
    assert.equal(body.dataset.modeId, "defusal");
    assert.equal(score.textContent, "先赢 5 回合");
    assert.deepEqual(names.map(node => node.textContent), ["进攻", "防守"]);
    assert.equal(scene.children.length, 1);
    assert.equal(typeof engine.modeSpectate, "function");
  } finally { release(); }
  assert.equal(scene.children.length, 0);
  assert.equal(hud.map.update, update);
  assert.equal(engine.modeFrame, frame);
  assert.equal(engine.modeSpectate, undefined);
  assert.equal(body.dataset.modeId, "teams");
  assert.equal(score.textContent, "原规则");
  assert.deepEqual(names.map(node => node.textContent), ["先锋", "余烬"]);
});

test("classic training unwinds a cancelled or failed mount and can retry the same map", async t => {
  const scene = mapSceneAdapter("hotel"), map = scene.trainingMap;
  const launch = () => {}, step = () => {}, start = () => {};
  const physics = { throwGrenade: launch, _step: step };
  const hud = { matchStart: start, board() {} };
  const engine = { training: { physics }, ctx: { hud, match: {} } };
  let releases = 0;
  t.mock.method(scene, "prepare", async () => () => { releases++; });
  const enter = (controller, update = () => {}) =>
    prepareClassicTraining({ engine, map, signal: controller.signal, loading: { update } });
  const controller = new AbortController();
  await assert.rejects(enter(controller, () => queueMicrotask(() => controller.abort())), { name: "AbortError" });
  assert.equal(releases, 1);
  assert.equal(physics.throwGrenade, launch);
  scene.prepareTrainingWorld = async () => { throw Error("bad world"); };
  try { await assert.rejects(enter(new AbortController()), /bad world/); }
  finally { delete scene.prepareTrainingWorld; }
  assert.equal(releases, 2);
  const session = await enter(new AbortController());
  assert.notEqual(physics.throwGrenade, launch);
  assert.notEqual(physics._step, step);
  assert.notEqual(hud.matchStart, start);
  session.dispose();
  session.dispose();
  assert.equal(releases, 3);
  assert.equal(physics.throwGrenade, launch);
  assert.equal(physics._step, step);
  assert.equal(hud.matchStart, start);
});

test("client catalog exposes only maps and modes with registered adapters", () => {
  const catalog = {
    defaultMap: "hotel",
    defaultMode: "tdm",
    maps: [
      { id: "hotel", name: "Hotel", version: "1", clientScene: "hotel", modes: ["tdm", "unsupported"] },
      { id: "sublevel-07", name: "SUBLEVEL 07", version: "2", clientScene: "gltf", modes: ["tdm"] },
      { id: "future", name: "Future", version: "1", clientScene: "future_scene", modes: ["tdm"] },
    ],
    modes: [
      { id: "tdm", name: "TDM", clientAdapter: "teams" },
      { id: "unsupported", name: "Unsupported", clientAdapter: "future_mode" },
    ],
  };
  const filtered = filterClientCatalog(catalog);
  assert.deepEqual(filtered.maps.map((map) => map.id), ["hotel", "sublevel-07"]);
  assert.deepEqual(filtered.maps[0].modes, ["tdm"]);
  assert.deepEqual(filtered.modes.map((mode) => mode.id), ["tdm"]);
  assert.throws(() => filterClientCatalog({ ...catalog, defaultMap: "future" }), /不支持/);
});

test("registered adapters can prepare room-specific content and optional cleanup", async () => {
  const context = { room: { room: "abc" } };
  let prepared;
  const cleanup = () => {};
  registerMapScene("test_scene", { async prepare(value) { prepared = value; return cleanup; } });
  registerModeAdapter("test_mode", { async prepare(value) { assert.equal(value, context); } });
  assert.equal(await mapSceneAdapter("test_scene").prepare(context), cleanup);
  await modeAdapter("test_mode").prepare(context);
  assert.equal(prepared, context);
  assert.equal(mapSceneAdapter("missing"), null);
  assert.equal(modeAdapter("missing"), null);
});

test("GLB scene replaces hotel meshes and lights and restores them on cleanup", async () => {
  const camera = { visible: true, isCamera: true, children: [] };
  const light = { isLight: true, visible: true };
  const nativeMap = { isMesh: true, visible: true };
  const nestedGroup = { visible: true, children: [] };
  const nestedMap = { isMesh: true, visible: true, parent: nestedGroup };
  nestedGroup.children.push(nestedMap);
  let disposed = 0;
  const mapObject = { isMesh: true, visible: true, geometry: { dispose() { disposed++; } },
    traverse(callback) { callback(this); } };
  const scene = {
    children: [camera, light, nativeMap, nestedGroup],
    background: "hotel-background",
    fog: "hotel-fog",
    add(object) { this.children.push(object); object.parent = this; },
    remove(object) { this.children = this.children.filter((entry) => entry !== object); object.parent = null; },
    traverse(callback) {
      const visit = (object) => { callback(object); for (const child of object.children || []) visit(child); };
      for (const object of this.children) visit(object);
    },
  };
  camera.parent = scene;
  let clearColor = 'hotel-clear', clearAlpha = .5;
  const preRender = () => {}, onQuality = () => { light.visible = true; };
  const renderer = { getClearColor() { return { clone() { return clearColor; } }; }, getClearAlpha() { return clearAlpha; },
    setClearColor(color, alpha) { clearColor = color; clearAlpha = alpha; } };
  const engine = { ctx: { gfx: { camera, renderer, preRender, onQuality }, botCtx: { scene } } };
  const cleanup = await prepareGltfSceneWith({ engine, mapData: { environment: { background: 'sublevel-background', fogColor: 'sublevel-fog' } } }, async () => mapObject,
    { background: value => value, fog: value => value });
  assert.equal(nativeMap.visible, false);
  assert.equal(nestedGroup.visible, false);
  assert.equal(nestedMap.visible, true, 'map ownership hides roots without corrupting child visibility');
  assert.equal(light.visible, false);
  assert.equal(camera.visible, true);
  assert.equal(mapObject.visible, true);
  assert.equal(scene.background, null, 'later effect passes must not clear the world');
  assert.equal(clearColor, 'sublevel-background');
  assert.equal(engine.ctx.gfx.preRender, null);
  engine.ctx.gfx.onQuality();
  assert.equal(light.visible, false, 'changing quality must not restore hotel lights');
  cleanup();
  assert.equal(nativeMap.visible, true);
  assert.equal(nestedMap.visible, true);
  assert.equal(disposed, 1);
  assert.equal(light.visible, true);
  assert.equal(scene.background, "hotel-background");
  assert.equal(scene.fog, "hotel-fog");
  assert.equal(clearColor, 'hotel-clear');
  assert.equal(clearAlpha, .5);
  assert.equal(engine.ctx.gfx.preRender, preRender);
  assert.equal(engine.ctx.gfx.onQuality, onQuality);
  assert.equal(scene.children.length, 4);
  cleanup();
  assert.equal(scene.children.length, 4);
  assert.equal(disposed, 1);
});

test('a failed scene load leaves the active map visible', async () => {
  const scene = { add() {}, remove() {}, traverse() { throw Error('must not change scene before successful load'); } };
  const engine = { ctx: { gfx: { camera: {} }, botCtx: { scene } } };
  await assert.rejects(prepareGltfSceneWith({ engine }, async () => { throw Error('download failed'); }), /download failed/);
});

test('a scene finishing after leave is disposed without mounting', async () => {
  const controller = new AbortController();
  let finish, disposed = 0, mounted = 0;
  const scene = { add() { mounted++; }, remove() {}, traverse() { throw Error('must not touch hotel'); } };
  const request = prepareGltfSceneWith({ engine: { ctx: { gfx: { camera: {} }, botCtx: { scene } } }, signal: controller.signal },
    () => new Promise(resolve => { finish = resolve; }));
  controller.abort();
  const geometry = { dispose() { disposed++; } };
  finish({ traverse(fn) { fn({ geometry }); } });
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(mounted, 0);
  assert.equal(disposed, 1);
});

test('mobile scene textures resize shared sources once before upload and close originals', async () => {
  let closed = 0, resized = 0;
  const source = { data: { width: 2048, height: 1024, close() { closed++; } } };
  const small = { data: { width: 64, height: 64 } };
  const root = { traverse(fn) { fn({ material: { map: { isTexture: true, source }, roughnessMap: { isTexture: true, source }, normalMap: { isTexture: true, source: small } } }); } };
  await limitSceneTextures(root, 512, async (_image, options) => {
    resized++;
    assert.equal(options.resizeWidth, 512); assert.equal(options.resizeHeight, 256);
    return { width: 512, height: 256 };
  });
  assert.equal(resized, 1); assert.equal(closed, 1);
  assert.equal(source.data.width, 512); assert.equal(source.needsUpdate, true);
});

test('map atmosphere owns both render environments, survives recovery, and releases its PMREM on leave', async () => {
  const targets = [];
  let skyUpdates = 0;
  const sky = { position: { equals(p) { return this.value === p; }, copy(p) { this.value = p; } },
    updateMatrixWorld() { skyUpdates++; }, material: { map: { clone() { return { dispose() {} }; } } } };
  const sun = {isDirectionalLight:true,castShadow:true,shadow:{mapSize:{width:512,set(x){this.width=x;}},map:null}};
  const root = {userData:{ghLighting:{sky:'sky',sun:'sun',environmentIntensity:.85,viewIntensity:1.05,filteredShadows:true}},
    getObjectByName(name){return name==='sky'?sky:sun;},traverse(fn){fn(sun);}};
  const gfx = {quality:'low',scene:{environment:'hotel',environmentIntensity:.24},vmScene:{environment:'hotel-view',environmentIntensity:.3},camera:{position:{}},
    renderer:{shadowMap:{type:0}}};
  const THREE = {PCFShadowMap:1,EquirectangularReflectionMapping:303,PMREMGenerator:class {
    fromEquirectangular(){const target={texture:{name:'pmrem'+targets.length},disposed:0,dispose(){this.disposed++;}};targets.push(target);return target;}
    dispose(){}
  }};
  const lighting=prepareMapLighting(root,{ctx:{gfx}},THREE);
  lighting.quality();lighting.beforeRender();
  assert.equal(gfx.scene.environment,targets[0].texture);
  assert.equal(gfx.vmScene.environment,targets[0].texture);
  assert.equal(gfx.scene.environmentIntensity,.85);
  assert.equal(gfx.vmScene.environmentIntensity,1.05);
  assert.equal(gfx.renderer.shadowMap.type,1);
  assert.equal(gfx.rayK,0);
  assert.equal(sky.position.value,gfx.camera.position);
  lighting.beforeRender();
  assert.equal(skyUpdates, 1);
  gfx.quality='medium';lighting.quality();assert.equal(sun.shadow.mapSize.width,1024);
  gfx.scene.environment='restored-hotel';gfx.scene.environmentIntensity=.24;
  gfx.vmScene.environment='restored-view';gfx.vmScene.environmentIntensity=.3;
  lighting.recover();
  assert.equal(targets[0].disposed,1);
  assert.equal(gfx.scene.environment,targets[1].texture);
  lighting.dispose();lighting.dispose();
  assert.equal(targets[1].disposed,1);
  assert.equal(gfx.scene.environmentIntensity,.24);
  assert.equal(gfx.vmScene.environment,'restored-view');
  assert.equal(gfx.renderer.shadowMap.type,0);
});

test('environment recovery captures the native map and cannot remount a map left during capture', async () => {
  for (const leaveDuringCapture of [false, true]) {
    let finishCapture, recovered = 0, currentEnvironment = 'map-environment';
    const captured = new Promise(resolve => { finishCapture = resolve; });
    const nativeMap = { visible: true }, camera = { visible: true };
    const root = { visible: true, traverse(fn) { fn(this); } };
    const nativeBefore = () => {
      assert.equal(nativeMap.visible, true);assert.equal(root.visible, false);
    };
    const scene = { children: [nativeMap, camera], environment: 'hotel-environment', background: 'hotel-background', fog: 'hotel-fog',
      onBeforeRender: nativeBefore, traverse() {},
      add(object) { this.children.push(object); object.parent = this; },
      remove(object) { this.children = this.children.filter(entry => entry !== object); object.parent = null; } };
    camera.parent = scene;
    const nativeRestore = async () => {
      scene.onBeforeRender();
      assert.equal(scene.background, 'hotel-background');assert.equal(scene.fog, 'hotel-fog');
      await captured;scene.environment = 'recovered-hotel-environment';
    };
    const gfx = { scene, camera, restoreEnvironment: nativeRestore };
    const cleanup = await prepareGltfSceneWith({engine:{ctx:{gfx,botCtx:{scene}}},mapData:{environment:{background:'map-background',fogColor:'map-fog'}}},
      async () => root, {
        get environment() { return currentEnvironment; }, background: value => value, fog: value => value,
        recover() {
          assert.equal(scene.environment, 'recovered-hotel-environment');
          currentEnvironment = 'recovered-map-environment';recovered++;
        },
      });
    const recovery = gfx.restoreEnvironment();
    if (leaveDuringCapture) cleanup();
    finishCapture();await recovery;
    if (leaveDuringCapture) {
      assert.equal(recovered, 0);assert.equal(root.parent, null);
    } else {
      assert.equal(recovered, 1);assert.equal(nativeMap.visible, false);assert.equal(root.visible, true);
      assert.equal(scene.background, 'map-background');assert.equal(scene.fog, 'map-fog');
      assert.equal(scene.environment, 'recovered-map-environment');
      cleanup();
    }
    assert.equal(scene.environment, 'recovered-hotel-environment');
    assert.equal(nativeMap.visible, true);assert.equal(scene.onBeforeRender, nativeBefore);
    assert.equal(gfx.restoreEnvironment, nativeRestore);
  }
});

test('map asset ownership releases replaced materials, alternate scenes and shared resources once', () => {
  const counts = {};
  const resource = key => ({ dispose() { counts[key] = (counts[key] || 0) + 1; } });
  const originalImage = { close() { assert.fail('mobile resize already closed original image'); } };
  const resizedImage = { close() { counts.image = (counts.image || 0) + 1; } };
  const texture = { ...resource('texture'), isTexture: true, source: { data: originalImage } };
  const material = { ...resource('oldMaterial'), map: texture };
  const geometry = resource('geometry'), skeleton = resource('skeleton'), shadow = resource('shadow');
  const object = { material, geometry, skeleton, shadow };
  const root = { traverse(fn) { fn(object); } };
  const alternate = { traverse(fn) { fn({ geometry, material, skeleton }); } };
  const dispose = createSceneDisposer({ scene: root, scenes: [root, alternate] });
  texture.source.data = resizedImage;
  object.material = { ...resource('newMaterial'), uniforms: { maps: { value: [texture, texture] } } };
  dispose(); dispose();
  assert.deepEqual(counts, { shadow: 1, skeleton: 1, texture: 1, oldMaterial: 1, newMaterial: 1, geometry: 1, image: 1 });
});

test('map release continues after a resource throws and remains idempotent', () => {
  let geometryDisposed = 0, imageClosed = 0;
  const object = { material: { map: { isTexture: true, source: { data: { close() { imageClosed++; } } },
    dispose() { throw Error('texture listener failed'); } }, dispose() {} }, geometry: { dispose() { geometryDisposed++; } } };
  const dispose = createSceneDisposer({ traverse(fn) { fn(object); } });
  assert.throws(dispose, AggregateError);
  dispose();
  assert.equal(geometryDisposed, 1); assert.equal(imageClosed, 1);
});

test('an invalid primary scene still releases parsed alternate scenes', async () => {
  let released = 0;
  const geometry = { dispose() { released++; } };
  const alternate = { traverse(fn) { fn({ geometry }); } };
  const engine = { ctx: { gfx: { camera: {} }, botCtx: { scene: { traverse() {}, add() {}, remove() {} } } } };
  await assert.rejects(prepareGltfSceneWith({ engine }, async () => ({ scenes: [alternate] })), /没有可显示/);
  assert.equal(released, 1);
});

test('map initialization and cleanup errors release assets and restore native rendering', async () => {
  for (const failureStage of ['clearColor', 'quality', 'dispose']) {
    let released = 0, environmentReleased = 0;
    const nativeMap = { visible: true }, camera = { visible: true };
    const root = { visible: true, geometry: { dispose() { released++; } }, traverse(fn) { fn(this); } };
    const scene = { children: [nativeMap, camera], background: 'hotel', fog: 'hotel-fog', environment: 'hotel-env',
      traverse() {}, add(object) { this.children.push(object); }, remove(object) { this.children = this.children.filter(entry => entry !== object); } };
    camera.parent = scene;
    const before = () => {}, quality = () => {};
    const gfx = { camera, preRender: before, onQuality: quality, renderer: { getClearColor() { throw Error('clearColor failed'); } } };
    const factory = {
      quality() { if (failureStage === 'quality') throw Error('quality failed'); },
      dispose() { environmentReleased++; if (failureStage === 'dispose') throw Error('dispose failed'); },
    };
    if (failureStage === 'clearColor') factory.background = value => value;
    const prepare = prepareGltfSceneWith({ engine: { ctx: { gfx, botCtx: { scene } } } }, async () => root, factory);
    if (failureStage === 'dispose') {
      const cleanup = await prepare;
      assert.throws(cleanup, /dispose failed/); cleanup();
    } else await assert.rejects(prepare, new RegExp(failureStage + ' failed'));
    assert.equal(nativeMap.visible, true);
    assert.equal(scene.children.length, 2);
    assert.equal(scene.background, 'hotel'); assert.equal(scene.environment, 'hotel-env');
    assert.equal(gfx.preRender, before); assert.equal(gfx.onQuality, quality);
    assert.equal(released, 1); assert.equal(environmentReleased, 1);
  }
});

test("round HUD uses mode capabilities and the player's actual keyboard mapping", async () => {
  const { introHint, roundRules } = await import("./round-hud.js");
  const keys = { label: id => ({ forward: "Z", left: "Q", score: "P", interact: "F", reload: "U" })[id] };
  const hint = id => introHint(roundRules({}, modeAdapter(id)), keys);
  assert.match(hint("teams"), /ZQSD.*U.*P/);
  assert.match(hint("defusal"), /<kbd>F<\/kbd> 互动/);
  assert.match(hint("zombies"), /<kbd>F<\/kbd> 互动/);
  assert.equal(roundRules({}, modeAdapter("zombies")).finalKill, false);
  assert.equal(roundRules({}, modeAdapter("defusal")).matchFinished({ modeState: { matchFinished: false } }), false);
});

test("duplicate adapters cannot replace a live mode or map", () => {
  const replacement = { async prepare() {} };
  const scene = mapSceneAdapter("hotel"), mode = modeAdapter("teams");
  assert.throws(() => registerMapScene("hotel", replacement), /重复/);
  assert.throws(() => registerModeAdapter("teams", replacement), /重复/);
  assert.equal(mapSceneAdapter("hotel"), scene);
  assert.equal(modeAdapter("teams"), mode);
});
