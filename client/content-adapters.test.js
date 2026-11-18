import { test } from "node:test";
import assert from "node:assert/strict";
import {
  filterClientCatalog,
  mapSceneAdapter,
  modeAdapter,
  registerMapScene,
  registerModeAdapter,
} from "./content-adapters.js";
import { prepareGltfSceneWith, limitSceneTextures } from "./maps/gltf-scene.js";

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
  finish({ traverse(fn) { fn({ geometry: { dispose() { disposed++; } } }); } });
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
