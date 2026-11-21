import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { encodeOperators, decodeOperators, restoreOperator, captureGrips, hydrateGrips } from "./startup-geometry.js";

const sizes = { position: 3, normal: 3, uv: 2, color: 3, aux: 4, aux2: 3, skinIndex: 4, skinWeight: 4 };
function geometry() {
  return {
    attributes: Object.fromEntries(Object.entries(sizes).map(([name, itemSize]) => [name, {
      array: name === "skinIndex" ? new Uint16Array(12) : Float32Array.from({ length: 3 * itemSize }, (_, i) => i / 7),
      itemSize, normalized: false,
    }])),
    index: { array: new Uint16Array([0, 1, 2, 2, 1, 0]) },
    // The original model intentionally excludes some indices from world view.
    drawRange: { start: 0, count: 3 },
    userData: { fp: new Uint8Array([0, 1, 2]), triangles: 1 },
  };
}
test("operator pack preserves exact vertex bytes, skinning and first-person classification", () => {
  const original = geometry(), buffer = encodeOperators([original, original], "renderer-hash");
  const [record] = decodeOperators(buffer, "renderer-hash");
  for (const [name, attr] of Object.entries(original.attributes)) {
    assert.deepEqual(record.attributes[name].data, attr.array);
    assert.equal(record.attributes[name].data.buffer, buffer, "reuse downloaded buffer");
  }
  assert.deepEqual(record.index, original.index.array);
  assert.deepEqual(record.fp, original.userData.fp);
  assert.deepEqual(record.drawRange, original.drawRange);
  const result = restoreOperator(record, () => ({
    attributes: {}, userData: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    setIndex(value) { this.index = value; },
    setDrawRange(start, count) { this.drawRange = { start, count }; },
    computeBoundingBox() { this.box = true; },
    computeBoundingSphere() { this.sphere = true; },
  }), (array, itemSize, normalized) => ({ array, itemSize, normalized }));
  assert.deepEqual(result.attributes.skinWeight, original.attributes.skinWeight);
  assert.deepEqual(result.index.array, original.index.array);
  assert.deepEqual(result.userData, original.userData);
  assert.deepEqual(result.drawRange, original.drawRange);
  assert.ok(result.box && result.sphere);
  assert.equal(restoreOperator(null), null);
});
test("obsolete, truncated and invalid geometry uses the procedural fallback", () => {
  const original = geometry(), buffer = encodeOperators([original, original], "v1");
  assert.throws(() => decodeOperators(buffer, "v2"), /Obsolete/);
  assert.throws(() => decodeOperators(buffer.slice(0, 20), "v1"), /header/);
  assert.throws(() => decodeOperators(buffer.slice(0, -8), "v1"), /array/);
  original.index.array[0] = 3;
  assert.throws(() => decodeOperators(encodeOperators([original, original], "v1"), "v1"), /reference/);
  original.index.array[0] = 0;
  original.attributes.skinWeight.itemSize = 3;
  assert.throws(() => decodeOperators(encodeOperators([original, original], "v1"), "v1"), /attribute/);
});
test("shipped operator geometry is tied to the actual renderer and includes both complete teams", () => {
  const source = createHash("sha256").update(fs.readFileSync(new URL("../dist/game.js", import.meta.url))).digest("hex");
  const bytes = fs.readFileSync(new URL("../assets/operators.bin", import.meta.url));
  const teams = decodeOperators(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), source);
  for (const team of teams) {
    assert.ok(team.attributes.position.data.length > 80000);
    assert.equal(team.drawRange.count, 95922);
    assert.equal(team.fp.length, 28468);
  }
  assert.equal(teams.materials.textures.length, 3);
  assert.equal(teams.materials.bytes, 6 * 1024 * 1024);
  assert.ok(teams.grips.length >= 3);
});

test("pixel prediction round trips every channel including nonopaque alpha exactly", () => {
  const original = geometry();
  const pixels = Uint8Array.from({ length: 8 * 4 * 4 }, (_, i) => (i * 113 + (i % 4) * 9) % 256);
  const materials = { schema: 1, bytes: pixels.length, tree: { map: { texture: 0 } },
    textures: [{ data: pixels, width: 8, height: 4 }] };
  const buffer = encodeOperators([original, original], "v1", [], materials);
  const restored = decodeOperators(buffer, "v1").materials;
  assert.deepEqual(restored.textures[0].data, pixels);
});

function vector(type, values) {
  return { [type]: true, value: values, toArray() { return this.value; }, fromArray(array) { this.value = [...array]; return this; } };
}
test("baked grips retain animation transforms, isolate mutable poses and reject another build", () => {
  const build = { optic: "reflex", magazine: "std" };
  const grip = { side: "R", pos: vector("isVector3", [1, 2, 3]), quat: vector("isQuaternion", [0, 0, 0, 1]),
    pose: Float32Array.from({ length: 22 }, (_, i) => i / 3), sd() {} };
  const pack = captureGrips("ar", { build, grips: { fire: grip, support: { ...grip, side: "L" } } });
  const createVector = () => vector("isVector3", []), createQuaternion = () => vector("isQuaternion", []);
  const first = { build }, second = { build };
  assert.ok(hydrateGrips("ar", first, [pack], createVector, createQuaternion));
  assert.ok(hydrateGrips("ar", second, [pack], createVector, createQuaternion));
  assert.deepEqual(first.grips.fire.pose, grip.pose);
  assert.deepEqual(first.grips.fire.pos.toArray(), grip.pos.toArray());
  first.grips.fire.pose[0] = 99;
  assert.equal(second.grips.fire.pose[0], 0);
  assert.equal(hydrateGrips("ar", { build: { ...build, magazine: "ext" } }, [pack], createVector, createQuaternion), false);
});
