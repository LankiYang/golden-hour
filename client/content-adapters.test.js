import { test } from "node:test";
import assert from "node:assert/strict";
import {
  filterClientCatalog,
  mapSceneAdapter,
  modeAdapter,
  registerMapScene,
  registerModeAdapter,
} from "./content-adapters.js";
import { prepareGltfSceneWith, limitSceneTextures, prepareMapLighting, createSceneDisposer } from "./maps/gltf-scene.js";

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
