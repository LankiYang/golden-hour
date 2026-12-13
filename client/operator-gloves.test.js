import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { BufferGeometry, BufferAttribute, Color, Matrix4, Vector3 } from "three";
import { decodeOperators, restoreOperator } from "./startup-geometry.js";
import { installOperatorGloves } from "./operator-gloves.js";

function fixture() {
  const source = createHash("sha256")
    .update(readFileSync(new URL("../dist/game.js", import.meta.url)))
    .digest("hex");
  const data = readFileSync(new URL("../assets/operators.bin", import.meta.url));
  const records = decodeOperators(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    source,
  );
  const bots = records.map((record) => {
    const geometry = restoreOperator(
      record,
      () => new BufferGeometry(),
      (...args) => new BufferAttribute(...args),
    );
    const skeleton = { boneInverses: Array.from({ length: 34 }, () => new Matrix4()) };
    return {
      char: { body: { geometry, skeleton, position: new Vector3(), material: { color: new Color() } } },
    };
  });
  const first = bots[0].char.body.geometry;
  const shadow = new BufferGeometry()
    .setAttribute("position", first.attributes.position)
    .setIndex(first.index.clone());
  return { match: { bots }, fpbody: { rest: { geometry: shadow } } };
}

test("both native palettes reuse the existing hand spans and keep the body, shadow and skinning valid", () => {
  const debug = fixture();
  const models = debug.match.bots.map((bot) => bot.char.body.geometry);
  const baseline = models.map((g) => g.clone());
  installOperatorGloves(debug);
  installOperatorGloves(debug);
  for (const [team, g] of models.entries()) {
    const old = baseline[team],
      skin = old.attributes.skinIndex;
    assert.equal(g.index.version, 1);
    assert.deepEqual(g.drawRange, old.drawRange);
    assert.equal(g.index.count, old.index.count);
    const hands = new Set();
    for (let i = 0; i < old.index.count; i++) {
      const prev = old.index.getX(i),
        next = g.index.getX(i);
      const bone = [skin.getX(prev), skin.getY(prev)].find((b) => b === 11 || b === 18);
      if (!bone) {
        if (prev !== next) assert.fail("a non-hand triangle was changed");
        continue;
      }
      const { position, normal, skinWeight, skinIndex } = g.attributes;
      hands.add(bone);
      assert.equal(skinIndex.getY(next), bone);
      assert.equal(skinIndex.getX(next), bone - 1);
      assert.ok(Math.abs(skinWeight.getX(next) + skinWeight.getY(next) - 1) < 1e-6);
      assert.ok(new Vector3().fromBufferAttribute(position, next).length() < 0.16);
      assert.ok(Math.abs(new Vector3().fromBufferAttribute(normal, next).length() - 1) < 1e-5);
    }
    assert.deepEqual([...hands], [11, 18]);
  }
  assert.deepEqual(debug.fpbody.rest.geometry.index.array, models[0].index.array);
});

test("an incompatible hand layout leaves both hands untouched", () => {
  const debug = fixture();
  debug.match.bots.length = 1;
  const g = debug.match.bots[0].char.body.geometry;
  g.attributes.skinIndex.setX(0, 18);
  installOperatorGloves(debug);
  assert.equal(g.index.version, 0);
  assert.equal(g.attributes.position.version, 0);
});
