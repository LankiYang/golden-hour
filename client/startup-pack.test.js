import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { parseStartupPackHeader, decodeStartupPack, buildBufferGeometry } from "./startup-pack.js";
import { hydrateGrips } from "./startup-geometry.js";
import { adaptStartupPack, marker } from "../tools/adapt-startup-pack.mjs";

test("shipped startup-pack.bin matches dist/game.js and decodes all pre-baked subsystems", async () => {
  const gameSource = fs.readFileSync(new URL("../dist/game.js", import.meta.url), "utf8");
  assert.ok(gameSource.includes(marker), "dist/game.js includes startup-pack hook marker");
  assert.equal(adaptStartupPack(gameSource), gameSource, "adaptStartupPack is idempotent");

  const bundleHash = createHash("sha256").update(gameSource).digest("hex");
  const bytes = fs.readFileSync(new URL("../assets/startup-pack.bin", import.meta.url));
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { header } = parseStartupPackHeader(ab, bundleHash);
  assert.equal(header.schema, 1);
  assert.equal(header.source, bundleHash);

  const pack = await decodeStartupPack(ab, bundleHash);
  const partial = await decodeStartupPack(ab, bundleHash, { armsOnly: true });
  assert.deepEqual(partial.arms, pack.arms);
  const noise = partial.arms.sleeve.noise.data;
  assert.ok(pack.arms.sleeve.noise.data.buffer === ab, "full pack keeps its shared raw storage");
  assert.equal(noise.buffer.byteLength, noise.byteLength, "the sleeve texture owns only its 16 KiB chunk");
  for (const ref of [...Object.values(partial.arms.atlas), partial.arms.sleeve.weave]) {
    if (ref.image._rawWebp)
      assert.equal(ref.image.bytes.buffer.byteLength, ref.image.bytes.byteLength, "fallback retains only this WebP");
  }
  for (const key of ["operators", "actorTextures", "weaponMats", "camos", "fx", "k9", "arGeo", "minimap"])
    assert.equal(partial[key], null, key);
  assert.equal(pack.operators.length, 2);
  for (const op of pack.operators) {
    assert.ok(op.attributes.position.data.length > 80000);
    assert.equal(op.drawRange.count, 95922);
    assert.equal(op.fp.length, 28468);
  }
  assert.ok(pack.actorTextures.normal && pack.actorTextures.camo0 && pack.actorTextures.camo1);
  assert.ok(pack.arms?.geometry?.attributes?.position?.data?.length > 30000);
  assert.ok(pack.arms?.atlas?.albedo && pack.arms?.atlas?.data && pack.arms?.atlas?.mask && pack.arms?.atlas?.detail);
  assert.equal(pack.arms.atlas.albedo.width, pack.arms.info.layout.SZ, "arms albedo matches atlas layout SZ");
  assert.equal(pack.arms.atlas.data.width, pack.arms.info.layout.SZ, "arms height/roughness data matches ghTexel 1/SZ");
  assert.ok(pack.arms?.sleeve?.noise?.data?.length === 64 * 64 * 4 && pack.arms?.sleeve?.weave);

  // WebGL2 ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap sources, so every baked
  // WebP texture record in startup-pack.bin must store flipY === false (WebGL
  // textures are pre-flipped at bake time; 2D-canvas minimaps remain top-down).
  const badFlipY = [];
  (function checkFlipY(obj, path = "") {
    if (!obj || typeof obj !== "object") return;
    if ("chunk" in obj && "width" in obj && "height" in obj) {
      if (obj.flipY !== false) badFlipY.push(path);
      return;
    }
    for (const [k, v] of Object.entries(obj)) checkFlipY(v, path ? `${path}.${k}` : k);
  })(header);
  assert.deepEqual(badFlipY, [], "no startup-pack WebP texture should rely on WebGL flipY=true");
  assert.ok(pack.weaponMats?.ao?.pairs?.i?.n && pack.weaponMats?.ao?.wood && pack.weaponMats?.ao?.mark);
  assert.ok(pack.weaponMats?.p4?.wear && pack.weaponMats?.p4?.mark && pack.weaponMats?.bk?.wear);
  for (const camo of ["dune", "timberline", "fracture", "tigerstripe"]) {
    assert.ok(pack.camos?.packs?.[camo]?.map && pack.camos.packs[camo].normalMap && pack.camos.packs[camo].orm);
  }
  assert.equal(pack.fx?.noise3d?.data?.length, 64 * 64 * 64 * 4);
  assert.ok(pack.fx?.sprites && pack.fx?.decals?.map && pack.fx?.decals?.normalMap);
  assert.ok(pack.k9?.detail && pack.k9?.mask && pack.k9?.marks && pack.k9?.eb?.geometry);
  assert.ok(pack.arGeo?.["1|std|0"]?.metal && pack.arGeo?.["1|std|1"]?.metal);
  assert.ok(pack.minimap?.floor0 && pack.minimap?.floor1 && pack.minimap.width > 100);

  const geo = buildBufferGeometry(
    pack.operators[0],
    () => ({
      attributes: {}, userData: {},
      setAttribute(name, attr) { this.attributes[name] = attr; },
      setIndex(idx) { this.index = idx; },
      setDrawRange(s, c) { this.drawRange = { start: s, count: c }; },
      computeBoundingBox() { this.hasBox = true; },
      computeBoundingSphere() { this.hasSphere = true; },
    }),
    (data, itemSize, normalized) => ({ array: data, itemSize, normalized }),
  );
  assert.ok(geo.hasBox && geo.hasSphere && geo.index.array.length >= 95922);
});

test("arms-only raw chunks preserve typed offsets when the source buffer is released", async () => {
  const header = new TextEncoder().encode(JSON.stringify({
    schema: 1,
    chunks: [{ encoding: "raw", offset: 0, byteLength: 8 }],
    arms: { geometry: {
      attributes: { joints: { chunk: 0, byteOffset: 1, type: "Uint16Array", length: 2, itemSize: 2 } },
      index: { chunk: 0, byteOffset: 4, type: "Uint32Array", length: 1 },
    } },
  }));
  const start = 8 + Math.ceil(header.length / 8) * 8;
  const buffer = new ArrayBuffer(start + 8);
  const view = new DataView(buffer);
  view.setUint32(0, 0x50534847, true);
  view.setUint32(4, header.length, true);
  new Uint8Array(buffer, 8).set(header);
  new Uint8Array(buffer, start).set([0, 1, 2, 3, 4, 5, 6, 7]);
  const { arms } = await decodeStartupPack(buffer, null, { armsOnly: true });
  structuredClone(buffer, { transfer: [buffer] });
  assert.deepEqual(arms.geometry.attributes.joints.data, new Uint16Array([0x0201, 0x0403]));
  assert.deepEqual(arms.geometry.index, new Uint32Array([0x07060504]));
});

test("grips.json includes complete pistol grips (including lazy grips + need()) and armoury.json includes m200 & rpk icons", () => {
  const grips = JSON.parse(fs.readFileSync(new URL("../assets/grips.json", import.meta.url), "utf8"));
  const pistolEntry = grips.grips.find(g => g.key.startsWith('["pistol",'));
  assert.ok(pistolEntry, "pistol grips baked into grips.json");
  for (const key of ["fire", "support", "mag", "rack", "frag"]) {
    assert.ok(pistolEntry.grips[key], `pistol grips includes ${key}`);
  }
  const gun = { build: { optic: "irons", muzzle: "none", underbarrel: "none", magazine: "std", camo: "factory" } };
  const vec = () => ({ isVector3: true, fromArray(a) { this.a = a; return this; } });
  const quat = () => ({ isQuaternion: true, fromArray(a) { this.a = a; return this; } });
  assert.equal(hydrateGrips("pistol", gun, grips.grips, vec, quat), true);
  assert.equal(typeof gun.need, "function", "hydrateGrips defines gun.need for pistol warm-up");
  assert.equal(typeof gun.bakeAll, "function", "hydrateGrips defines gun.bakeAll");
  assert.equal(gun.need("rack", "ctrl", "mag", "frag"), gun.grips);
  const armoury = JSON.parse(fs.readFileSync(new URL("../assets/armoury.json", import.meta.url), "utf8"));
  const flatKeys = new Set(armoury.flat.map(([k]) => k));
  assert.ok(flatKeys.has("m200") && flatKeys.has("rpk"), "m200 and rpk flat icons present in armoury.json");
  assert.ok(armoury.shaded.m200 && armoury.shaded.rpk, "m200 and rpk shaded cards present in armoury.json");
});
