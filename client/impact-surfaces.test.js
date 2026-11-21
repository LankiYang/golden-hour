import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ImpactSurfaces, effectWorld, wallImpact } from './impact-surfaces.js';
import { World } from './simulation.js';

const point = (x = 0, y = 1, z = -5) => new THREE.Vector3(x, y, z);
const normal = new THREE.Vector3(0, 0, 1);
function wall(x = 0, width = 4) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, 3, .2), new THREE.MeshBasicMaterial());
  mesh.position.set(x, 1.5, -5.1);
  return mesh;
}

test('decals project onto real map faces and reject an empty collision proxy', () => {
  const mesh = wall(), surfaces = new ImpactSurfaces([mesh], THREE);
  const fit = surfaces.fit(point(0, 1, -4.88), normal, .1, .4);
  assert.ok(fit);
  assert.ok(Math.abs(fit.point.z + 5) < 1e-6);
  assert.ok(fit.normal.distanceTo(normal) < 1e-6);
  assert.equal(surfaces.fit(point(0, 1, -4), normal, .1), null, 'no surface near the collision point');
  assert.equal(surfaces.fit(point(2.5), normal, .1), null, 'AABB corner with no visible support');
  assert.equal(surfaces.fit(point(1.98), normal, .2, 0), null, 'all corners must fit on the surface');
  mesh.visible = false;
  assert.equal(surfaces.fit(point(), normal, .1), null);
  surfaces.dispose();
  assert.equal(surfaces.geometry.size + surfaces.grid.size + surfaces.large.length, 0);
});

test('surface index supports instances, neighbouring cells and both wall orientations', () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 3, .2), new THREE.MeshBasicMaterial(), 2);
  mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(4, 1.5, -5.1));
  mesh.setMatrixAt(1, new THREE.Matrix4().makeTranslation(-4, 1.5, -9.1));
  const surfaces = new ImpactSurfaces([mesh], THREE);
  assert.ok(surfaces.fit(point(4), normal, .1));
  assert.ok(surfaces.fit(point(-4, 1, -9), normal, .1));
  assert.ok(surfaces.fit(point(-4, 1, -9.2), normal.clone().negate(), .1));
  const boundary = wall(); boundary.position.z = -8.2; // Visible face is in the next grid cell.
  const cells = new ImpactSurfaces([boundary], THREE);
  assert.ok(cells.fit(point(0, 1, -7.99), normal, .1));
  mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(10, 1.5, -5.1));
  assert.equal(surfaces.fit(point(4), normal, .1), null, 'moved objects cannot use old cached bounds');
});

test('transparent sheets, cutout foliage and curved proxy corners cannot receive wall marks', () => {
  const glass = wall(); glass.material.transparent = true;
  const leaf = wall(6); leaf.material.alphaTest = .5;
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial());
  sphere.position.set(10, 1, -6);
  const surfaces = new ImpactSurfaces([glass, leaf, sphere], THREE);
  for (const x of [0, 6, 10.6]) assert.equal(surfaces.fit(point(x), normal, .1), null);
});

test('moving props are excluded before their first impact and the skyline is not indexed', () => {
  const group = new THREE.Group(), prop = wall(); group.add(prop);
  const backdrop = wall(1000), staticWall = wall(6);
  const surfaces = new ImpactSurfaces([group, backdrop, staticWall], THREE,
    { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }, [group]);
  assert.equal(surfaces.fit(point(), normal, .1), null);
  assert.equal(surfaces.geometry.has(backdrop.geometry), false);
  assert.equal(surfaces.geometry.has(prop.geometry), false);
  assert.ok(surfaces.fit(point(6), normal, .1));
  assert.ok(surfaces.grid.size < 20);
});

test('effect fitting uses the active collision map; marks expire and effect hooks are restored', () => {
  const world = new World([{min: [-2, 0, -5.2], max: [2, 3, -4.88]}]);
  const active = effectWorld(world), hit = {};
  assert.equal(active.raycast(0, 1, 0, 0, 0, -1, 10, hit), true);
  assert.equal(hit.t, 4.88); assert.equal(hit.col.z1, -4.88);
  assert.equal(active.raycast(0, 1, -5, 0, 0, -1, 10, hit), false, 'a ray inside a proxy has no impact face');
  const surfaces = new ImpactSurfaces([wall()], THREE), added = [], native = {};
  const add = function(...args) { added.push(args); return 4; };
  const fx = { world: native, decals: { add }, impact(_surface, center, n) {
    assert.equal(this.world, active);
    this.decals.add('metal', center, n, .1, null, 0, 150);
  } };
  wallImpact(fx, 'metal', point(0, 1, -4.88), normal, 0, active, surfaces);
  assert.equal(added.length, 1);
  assert.ok(Math.abs(added[0][1].z+5)<1e-6);
  assert.equal(added[0][6], 20);
  assert.equal(fx.world, native); assert.equal(fx.decals.add, add);
  wallImpact(fx, 'metal', point(3), normal, 0, active, surfaces);
  assert.equal(added.length, 1, 'transient impact still runs without creating a floating mark');
  fx.impact = () => { throw Error('effect failed'); };
  assert.throws(() => wallImpact(fx, 'metal', point(), normal, 0, active, surfaces), /effect failed/);
  assert.equal(fx.world, native); assert.equal(fx.decals.add, add);
});
