import test from "node:test";
import assert from "node:assert/strict";
import { Group, Scene, Mesh, MeshBasicMaterial, BoxGeometry, Texture } from "three";
import { Engine } from "./engine.js";
import { nativeScene } from "./content-adapters.js";
import { nativeSceneLayers } from "./scene-layers.js";
import { prepareGltfSceneWith } from "./maps/gltf-scene.js";

test("scene capabilities follow the adapter, never the map ID or the last room", () => {
  const engine = new Engine({}, { nativeScene });
  const col = { x0: -1, y0: 0, z0: -1, x1: 1, y1: 2, z1: 1, surf: "metal" };
  engine.debug = { world: { cols: [col, { ...col, pane: true }] } };
  engine.ctx = { physics: {}, hotel: { inPool: x => x > 0, pool: { water: 1 } } };
  const box = Object.freeze({ min: [-1, 0, -1], max: [1, 2, 1] });
  function mount(mapId, adapter) {
    engine.setRoom({ mapId, mapVersion: "1", phase: "lobby" }, { mapId, version: "1", colliders: [box] }, {}, adapter);
  }
  mount("custom", nativeScene);
  assert.equal(engine.mapRuntime.physics, engine.ctx.physics);
  assert.equal(engine.mapRuntime.inWater({ x: 1, y: 0, z: 0 }), true);
  assert.equal(engine.mapRuntime.inWater({ x: 1, y: 1, z: 0 }), false);
  assert.equal(engine.world.colliders[0].nativeCol, col);
  assert.equal(engine.world.colliders[0].surf, "metal");
  mount("hotel", {});
  assert.equal(engine.mapRuntime, null);
  assert.equal(engine.world.colliders[0].nativeCol, undefined);
  assert.equal(box.nativeCol, undefined);
});

function fixture() {
  const scene = new Scene(), vmScene = new Scene(), camera = new Group(), staticRoot = new Group();
  const geometry = new BoxGeometry(), sharedGeometry = new BoxGeometry();
  const image = { close() { assert.fail("CPU image needed on restore"); } };
  const map = new Texture(image), sharedMap = new Texture(image);
  const owned = new Mesh(geometry, new MeshBasicMaterial({ map }));
  const shared = new Mesh(sharedGeometry, new MeshBasicMaterial({ map: sharedMap }));
  staticRoot.add(owned, owned.clone(), shared);
  scene.add(camera, staticRoot);
  vmScene.add(shared.clone());
  const events = [];
  for (const item of [geometry, map, sharedGeometry, sharedMap]) item.addEventListener("dispose", () => events.push(item));
  const hotel = { staticRoot, pool: { water: 0 }, update: [() => {}], inPool: () => true, indoor: () => 1 };
  const physics = { bodies: [{}], props: [{}], _cands: [] };
  const gfx = { scene, camera, vmScene };
  const debug = { hotel, physics, gfx, match: { bots: [] } };
  const layers = nativeSceneLayers(debug, nativeScene);
  return { layers, gfx, hotel, physics, events, geometry, map, staticRoot };
}

test("hiding the home map drops only its GPU uploads and restores native state once", () => {
  const { layers, hotel, physics, events, geometry, map, staticRoot } = fixture();
  const saved = { ...hotel }, bodies = physics.bodies;
  const hidden = layers.hideMap();
  assert.deepEqual(events, [geometry, map]);
  assert.equal(hotel.update.length, 0);
  assert.equal(hotel.inPool(2, 3), false);
  assert.equal(physics.bodies.length, 0);
  hidden.show();
  hidden.afterCapture();
  assert.equal(staticRoot.visible, false);
  assert.deepEqual(events, [geometry, map, geometry, map]);
  hidden.restore();
  hidden.restore();
  hidden.afterCapture();
  assert.equal(events.length, 4);
  assert.equal(physics.bodies, bodies);
  assert.equal(hotel.pool, saved.pool);
  assert.equal(hotel.update, saved.update);
  assert.equal(hotel.inPool, saved.inPool);
  assert.equal(staticRoot.visible, true);
});

test("scene mount failure resumes the original animation and physics lists", async () => {
  const { layers, gfx, hotel, physics, staticRoot } = fixture();
  const engine = { ctx: { gfx, botCtx: { scene: gfx.scene } }, sceneLayers: layers };
  const root = new Group(), updates = hotel.update, bodies = physics.bodies;
  await assert.rejects(prepareGltfSceneWith({ engine }, async () => root, {
    quality() { throw Error("bad scene"); },
  }), /bad scene/);
  assert.equal(physics.bodies, bodies);
  assert.equal(hotel.update, updates);
  assert.equal(staticRoot.visible, true);
  assert.equal(root.parent, null);
});

test("normal startup leaves the native world empty without downloading a hotel", async () => {
  const { hotelScene } = await import("./maps/hotel-scene.js?cold");
  const boot = {}, world = { cols: [] };
  assert.ok(hotelScene.preload(boot, new URL("https://example.invalid/"), new URLSearchParams()));
  const shell = await boot.loadBakedHotel({
    world, glass: { build() {} }, NavCtor: class {}, THREE: { DirectionalLight: class {} },
  });
  await hotelScene.install({});
  assert.equal(boot.loadBakedHotel, undefined);
  assert.deepEqual(world.cols, []);
  assert.deepEqual(shell.nav.islands, []);
  assert.deepEqual(shell.hotel.update, []);
  assert.equal(shell.hotel.inPool(0, 0), false);
  assert.equal(shell.hotel.staticRoot, undefined);
  assert.equal(shell.planar.render(), undefined);
  assert.equal(await shell.restoreEnvironment(), undefined);
});
