import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installNativeRaycast } from "./native-raycast.js";

// Use the shipped prototype's actual collider storage and full scan as the
// oracle. The guarded render edits leave this class intact.
const bundle = readFileSync(new URL("../dist/game.js", import.meta.url), "utf8");
const native = /,Mw=class\{(.*?)query\(t,e,s,n,i=this\._q\).*?\}raycast\((.*?)\}clear\(t,e\)/s.exec(bundle);
assert.ok(native, "native raycast and collider builder must be available");
const World = new Function(`const Gd=4; return class {${native[1]}raycast(${native[2]}}}`)();
const raycast = World.prototype.raycast;

function worldFor(colliders) {
  const world = new World();
  for (const { min, max, ...flags } of colliders)
    world.addCollider(...min, ...max, flags.surf, flags);
  return world;
}

function compare(world, params, skipWater) {
  const expected = {}, actual = {};
  const found = raycast.call(world, ...params, expected, skipWater);
  assert.equal(world.raycast(...params, actual, skipWater), found, params.join(","));
  assert.equal(actual.col, expected.col);
  assert.deepEqual(actual, expected);
}

test("indexed native rays preserve the nearest hit, normals and flags on all three maps", () => {
  let seed = 19374188;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (const map of ["hotel/2", "sublevel-07/4", "shipment/2"]) {
    const data = JSON.parse(readFileSync(new URL(`../assets/maps/${map}/world.json`, import.meta.url), "utf8"));
    const world = worldFor(data.colliders);
    installNativeRaycast(world);
    const minX = Math.min(...data.colliders.map(box => box.min[0]));
    const minZ = Math.min(...data.colliders.map(box => box.min[2]));
    const maxX = Math.max(...data.colliders.map(box => box.max[0]));
    const maxZ = Math.max(...data.colliders.map(box => box.max[2]));
    for (let i = 0; i < 4000; i++) {
      let x = minX - 8 + rnd() * (maxX - minX + 16);
      let z = minZ - 8 + rnd() * (maxZ - minZ + 16);
      if (i % 4 === 0) { x = Math.round(x / 4) * 4; z = Math.round(z / 4) * 4; }
      const dx = i % 5 === 0 ? 0 : rnd() * 2 - 1;
      const dz = i % 7 === 0 ? dx : rnd() * 2 - 1;
      compare(world, [x, rnd() * 15 - 4, z, dx, rnd() * 2 - 1, dz, 1 + rnd() * 300], i % 2 === 0);
    }
  }
});

test("indexed native rays retain insertion order at a tie and follow a training map swap", () => {
  const colliders = [
    { min: [4, 0, 0], max: [6, 2, 4], surf: "water", water: true },
    { min: [4, 0, 4], max: [6, 2, 6], surf: "metal" },
    { min: [2, 0, 2], max: [3, 2, 3], pane: true },
    { min: [1, 0, 1], max: [2, 2, 2], noRay: true },
    { min: [0, 0, 0], max: [1, 2, 1], off: true },
  ];
  const a = worldFor(colliders), b = worldFor([...colliders].reverse());
  const params = [0, 1, 0, 1, 0, 1, 15];
  installNativeRaycast(a);
  for (const world of [a, b, a]) {
    const { cols, grid, _stamp } = world;
    const old = { cols: a.cols, grid: a.grid, _stamp: a._stamp };
    Object.assign(a, { cols, grid, _stamp });
    for (const skipWater of [true, false]) {
      compare(a, params, skipWater);
      compare(a, [0, 1, 0, 1, 0, 1, 4], skipWater);
      compare(a, [6, 1, 6, -1, 0, -1, 15], skipWater);
    }
    if (world !== a) Object.assign(a, old);
  }
});
