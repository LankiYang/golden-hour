// Offline pre-baker for 38% / 47% / 80% startup assets.
// Runs the shipped dist/game.js builders in Node (via @napi-rs/canvas + sharp)
// and emits:
//   - assets/startup-pack.bin  (GHSP v1: WebP textures + deflate-raw geometries)
//   - assets/grips.json        (adds pistol grips alongside ar/smg/shotgun)
//   - assets/armoury.json      (ensures m200 & rpk keys exist so 47% never stalls)
//
// Usage: node tools/bake-startup-pack.mjs
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";
import { captureGrips } from "../client/startup-geometry.js";
import { decodeStartupPack } from "../client/startup-pack.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const GAME_JS = path.join(ROOT, "dist/game.js");
const OUT_PACK = path.join(ROOT, "assets/startup-pack.bin");
const GRIPS_JSON = path.join(ROOT, "assets/grips.json");
const ARMOURY_JSON = path.join(ROOT, "assets/armoury.json");
const HOTEL_WORLD_JSON = path.join(ROOT, "assets/maps/hotel/3/world.json");
const HOTEL_SCENE_GLB = path.join(ROOT, "assets/maps/hotel/3/scene.glb");

const align8 = n => Math.ceil(n / 8) * 8;
const sha256 = buf => createHash("sha256").update(buf).digest("hex");

function extractPixels(texOrCanvas) {
  const img = texOrCanvas?.isTexture ? texOrCanvas.image : texOrCanvas;
  if (!img) throw Error("Missing texture image");
  if (typeof img.getContext === "function") {
    const w = img.width, h = img.height;
    const data = img.getContext("2d").getImageData(0, 0, w, h).data;
    return { data: Buffer.from(data.buffer, data.byteOffset, data.byteLength), width: w, height: h, flipY: texOrCanvas?.isTexture ? !!texOrCanvas.flipY : true };
  }
  if (ArrayBuffer.isView(img.data)) {
    const w = img.width, h = img.height;
    const data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
    return { data, width: w, height: h, flipY: texOrCanvas?.isTexture ? !!texOrCanvas.flipY : false };
  }
  throw Error("Unsupported image source");
}

async function encodeWebP(texOrCanvas, { lossless = false, quality = 88, opaque = false, maxDim = 0, flipForWebGL = true } = {}) {
  const { data, width, height, flipY } = extractPixels(texOrCanvas);
  let outW = width, outH = height;
  let pipe = sharp(data, { raw: { width, height, channels: 4 } });
  // WebGL2 ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap uploads. Pre-flip WebGL
  // textures whose source CanvasTexture used flipY=true so GPU texture memory
  // matches CanvasTexture upload bit-for-bit across all browsers.
  if (flipForWebGL && flipY) {
    pipe = pipe.flip();
  }
  if (maxDim > 0 && Math.max(width, height) > maxDim) {
    const scale = maxDim / Math.max(width, height);
    outW = Math.max(1, Math.round(width * scale));
    outH = Math.max(1, Math.round(height * scale));
    pipe = pipe.resize(outW, outH, { kernel: sharp.kernel.lanczos3 });
  }
  if (opaque && !lossless) pipe = pipe.removeAlpha();
  const webp = await (lossless
    ? pipe.webp({ lossless: true, effort: 5 }).toBuffer()
    : pipe.webp({ quality, alphaQuality: 94, effort: 5 }).toBuffer());
  return { webp, width: outW, height: outH, flipY: false };
}

async function main() {
  const tStart = performance.now();
  const gameSource = fs.readFileSync(GAME_JS, "utf8");
  const bundleHash = sha256(gameSource);

  const iMain = gameSource.indexOf("As0().catch(");
  if (iMain < 0) throw Error("Cannot locate As0() entry in dist/game.js");
  // Load pure-CPU builders without triggering startup hooks (GHBoot = undefined).
  const libSrc = gameSource.slice(0, iMain) +
    "\nglobalThis.__GH_BAKE = { Ky, Nk, GT, ak, $R, jI, CQ, ZI, XI, aB, ft0, ut0, t4, ao, P4, TJ, _J, u00, bk, GJ, nJ, iJ, fT, zL, UY, qY, f7, EB, Zi, Vb, e5, Ol, jp, Mw, Ew };\n})();";

  const fakeDoc = {
    createElement(tag) {
      if (tag === "canvas") {
        const c = createCanvas(256, 256);
        c.style = {};
        return c;
      }
      return {
        style: {},
        classList: { add() {}, remove() {}, contains() { return false; } },
        append() {}, appendChild() {}, addEventListener() {}, setAttribute() {},
        querySelector() { return null; }, querySelectorAll() { return []; },
      };
    },
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    documentElement: { dataset: {} },
    head: { append() {} },
    body: { append() {}, appendChild() {} },
    addEventListener() {},
  };

  const ctx = vm.createContext({
    console, Math, Date, performance, setTimeout, clearTimeout, setInterval, clearInterval,
    Float32Array, Uint32Array, Uint16Array, Uint8Array, Uint8ClampedArray, Int32Array, Int16Array, Int8Array, ArrayBuffer, DataView,
    Map, Set, WeakMap, WeakSet, Promise, URL, URLSearchParams, TextEncoder, TextDecoder,
    AbortController, AbortSignal, Event, CustomEvent, structuredClone,
    document: fakeDoc,
    navigator: { userAgent: "node", maxTouchPoints: 0 },
    devicePixelRatio: 1,
    innerWidth: 1280, innerHeight: 720,
    addEventListener() {}, removeEventListener() {},
    requestAnimationFrame() { return 0; }, cancelAnimationFrame() {},
    localStorage: { getItem() { return null; }, setItem() {} },
    location: { search: "", href: "http://127.0.0.1:8080/", pathname: "/", origin: "http://127.0.0.1:8080" },
    Image: class {},
    Path2D: globalThis.Path2D,
    HTMLCanvasElement: createCanvas(1, 1).constructor,
  });
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.runInContext(libSrc, ctx);
  const E = ctx.__GH_BAKE;

  // Binary chunk registry with content deduplication.
  const chunks = [];
  const chunkPayloads = [];
  const chunkDedup = new Map();
  let totalPayloadOffset = 0;
  const statsByCategory = {};

  function addChunk(category, buf, encoding, extra = {}) {
    const key = `${encoding}:${extra.data ? 1 : 0}:${extra.keepFullRes ? 1 : 0}:${sha256(buf)}`;
    if (chunkDedup.has(key)) return chunkDedup.get(key);
    const id = chunks.length;
    const padded = align8(buf.length);
    chunks.push({ offset: totalPayloadOffset, byteLength: buf.length, encoding, ...extra });
    chunkPayloads.push(buf);
    totalPayloadOffset += padded;
    chunkDedup.set(key, id);
    statsByCategory[category] = (statsByCategory[category] || 0) + buf.length;
    return id;
  }

  function addTypedArray(category, arr) {
    const raw = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length + 16 < raw.length;
    const chunk = addChunk(category, useDeflate ? deflated : raw, useDeflate ? "deflate-raw" : "raw");
    return { type: arr.constructor.name, chunk, byteOffset: 0, length: arr.length };
  }

  function packGeometry(category, geo) {
    const attributes = {};
    for (const [name, attr] of Object.entries(geo.attributes)) {
      attributes[name] = {
        ...addTypedArray(category, attr.array),
        itemSize: attr.itemSize,
        normalized: !!attr.normalized,
      };
    }
    return {
      attributes,
      index: geo.index ? addTypedArray(category, geo.index.array) : null,
      fp: geo.userData?.fp ? addTypedArray(category, geo.userData.fp) : null,
      drawRange: geo.drawRange && Number.isFinite(geo.drawRange.count) && geo.drawRange.count < Infinity
        ? { start: geo.drawRange.start, count: geo.drawRange.count }
        : null,
      triangles: geo.userData?.triangles || 0,
    };
  }

  async function addWebP(category, texOrCanvas, opts = {}) {
    const { webp, width, height, flipY } = await encodeWebP(texOrCanvas, opts);
    const chunk = addChunk(category, webp, "webp", {
      data: !!opts.data,
      keepFullRes: !!opts.keepFullRes,
    });
    return { chunk, width, height, flipY, srgb: !!opts.srgb, data: !!opts.data };
  }

  // 1. Operators (aB(0), aB(1)) + Actor Textures (ft0, ut0(0), ut0(1))
  console.log("[1/8] Baking operators & actor textures...");
  const operators = [packGeometry("operators", E.aB(0)), packGeometry("operators", E.aB(1))];
  const actorTextures = {
    normal: await addWebP("actorTextures", E.ft0(), { quality: 82, opaque: true, data: true }),
    camo0: await addWebP("actorTextures", E.ut0(0, E.t4[0]), { quality: 84, opaque: true, srgb: true }),
    camo1: await addWebP("actorTextures", E.ut0(1, E.t4[1]), { quality: 84, opaque: true, srgb: true }),
  };

  // 2. First-Person Hands & Arms ($R: jI(CQ), ZI, XI)
  console.log("[2/8] Baking first-person arms & glove/sleeve textures...");
  const handMesh = E.jI(E.CQ);
  const handAtlas = E.ZI(handMesh.geometry, handMesh.info);
  const handSleeve = E.XI();
  const arms = {
    geometry: packGeometry("armsGeo", handMesh.geometry),
    info: {
      layout: handMesh.info.layout,
      thumbRef: Array.from(handMesh.info.thumbRef),
      stats: handMesh.info.stats,
    },
    atlas: {
      albedo: await addWebP("armsTex", handAtlas.albedo, { quality: 86, opaque: true, srgb: true }),
      data: await addWebP("armsTex", handAtlas.data, { quality: 90, opaque: true, data: true, keepFullRes: true }),
      mask: await addWebP("armsTex", handAtlas.mask, { lossless: true, data: true, keepFullRes: true }),
      detail: await addWebP("armsTex", handAtlas.detail, { quality: 86, data: true, keepFullRes: true }),
    },
    sleeve: {
      noise: addTypedArray("armsTex", handSleeve.noise.image.data),
      weave: await addWebP("armsTex", handSleeve.weave, { quality: 86, data: true, keepFullRes: true }),
    },
  };

  // 3. Weapon Shared Material Banks (ao/tp, P4, bk)
  console.log("[3/8] Baking weapon shared material banks (ao/tp, P4, bk)...");
  const aoMats = E.ao();
  const aoPairDefs = [
    ["i", aoMats.alu],
    ["a", aoMats.steel],
    ["r", aoMats.poly],
    ["l", aoMats.grip],
    ["c", aoMats.glove],
    ["h", aoMats.sleeve],
  ];
  const aoPairs = {};
  for (const [key, mat] of aoPairDefs) {
    aoPairs[key] = {
      n: await addWebP("weaponMats", mat.normalMap, { quality: 84, opaque: true, data: true }),
      r: await addWebP("weaponMats", mat.roughnessMap, { quality: 84, opaque: true, data: true }),
    };
  }
  const p4Wear = E.TJ();
  const p4Mark = E._J();
  const bkWear = E.u00();
  const weaponMats = {
    ao: {
      pairs: aoPairs,
      wood: await addWebP("weaponMats", aoMats.wood.map, { quality: 84, opaque: true, srgb: true }),
      sleeve: await addWebP("weaponMats", aoMats.sleeve.map, { quality: 84, opaque: true, srgb: true }),
      mark: await addWebP("weaponMats", aoMats.mark.map, { lossless: true, srgb: true, keepFullRes: true }),
      markCells: aoMats.mark.userData.cells,
    },
    p4: {
      wear: await addWebP("weaponMats", p4Wear, { quality: 86, opaque: true, data: true, keepFullRes: true }),
      mark: await addWebP("weaponMats", p4Mark.map, { lossless: true, srgb: true, keepFullRes: true }),
      markCells: p4Mark.userData.cells,
    },
    bk: {
      wear: await addWebP("weaponMats", bkWear, { quality: 86, data: true, keepFullRes: true }),
    },
  };

  // 4. Bot Camo Textures (nJ for dune, timberline, fracture, tigerstripe) + detail maps (iJ)
  console.log("[4/8] Baking bot weapon camos & detail maps...");
  const camos = { packs: {}, details: {} };
  for (const id of ["dune", "timberline", "fracture", "tigerstripe"]) {
    const tex = E.nJ(id);
    const meta = E.fT.get(id);
    camos.packs[id] = {
      tile: meta?.tile ?? 1,
      map: await addWebP("camos", tex.map, { quality: 80, opaque: true, srgb: true, maxDim: 512 }),
      normalMap: await addWebP("camos", tex.normalMap, { quality: 82, opaque: true, data: true, maxDim: 512 }),
      orm: await addWebP("camos", tex.orm, { quality: 82, opaque: true, data: true, maxDim: 512 }),
    };
  }
  for (const detail of ["spray", "grain", "stipple", "hairline"]) {
    camos.details[detail] = await addWebP("camos", E.iJ(detail), { quality: 80, opaque: true, data: true, maxDim: 512 });
  }

  // 5. FX Atlases (zL(64) 3D noise, UY(1024) sprites, qY(2048) decals)
  console.log("[5/8] Baking FX 3D noise, sprites & decal atlases...");
  const noise3d = E.zL(64);
  const fxSprites = E.UY(1024);
  const fxDecals = E.qY(2048);
  const fx = {
    noise3d: { ...addTypedArray("fxNoise3D", noise3d.image.data), size: 64 },
    sprites: await addWebP("fxSprites", fxSprites, { lossless: true, data: true, keepFullRes: true }),
    decals: {
      map: await addWebP("fxDecals", fxDecals.map, { quality: 80, srgb: true, maxDim: 1024 }),
      normalMap: await addWebP("fxDecals", fxDecals.normalMap, { quality: 82, opaque: true, data: true, maxDim: 1024 }),
    },
  };

  // 6. K9 Dog (f7 textures + cells, EB geometry + rest + stats)
  console.log("[6/8] Baking K9 textures & geometry...");
  const k9Tex = E.f7();
  const k9Geo = E.EB(k9Tex.cells);
  const k9 = {
    detail: await addWebP("k9", k9Tex.detail, { quality: 86, data: true, keepFullRes: true }),
    mask: await addWebP("k9", k9Tex.mask, { lossless: true, data: true, keepFullRes: true }),
    marks: await addWebP("k9", k9Tex.marks, { lossless: true, srgb: true, keepFullRes: true }),
    cells: k9Tex.cells,
    eb: {
      geometry: packGeometry("k9Geo", k9Geo.geometry),
      rest: k9Geo.rest,
      stats: k9Geo.stats,
    },
  };

  // 7. Default AR Static Mesh (GJ) + Hotel HUD Minimap
  console.log("[7/8] Baking default AR geometry & Hotel HUD minimap...");
  const arGeo = {};
  for (const ironsUp of [false, true]) {
    const key = `1|std|${ironsUp ? 1 : 0}`;
    const gj = E.GJ({ muzzle: "none", stock: "std" }, ironsUp);
    arGeo[key] = {};
    for (const part of ["metal", "poly", "furn", "hard", "mark"]) {
      if (gj[part]) arGeo[key][part] = packGeometry("arGeo", gj[part]);
    }
  }

  // Render Hotel minimap floor 0 & floor 1 directly from hotel/3/world.json using exact game logic.
  let minimap = null;
  if (fs.existsSync(HOTEL_WORLD_JSON)) {
    const worldData = JSON.parse(fs.readFileSync(HOTEL_WORLD_JSON, "utf8"));
    const cols = (worldData.colliders || []).map(c => ({
      x0: c.min[0], y0: c.min[1], z0: c.min[2],
      x1: c.max[0], y1: c.max[1], z1: c.max[2],
      noMove: !!c.noMove, noRay: !!c.noRay, surf: c.surf || "marble",
    }));
    for (const g of worldData.glass || []) {
      const a0 = Math.min(g.a0, g.a1);
      const a1 = Math.max(g.a0, g.a1);
      if (g.axis === 2) {
        cols.push({ x0: a0, x1: a1, y0: g.y0, y1: g.y1, z0: g.pos - 0.04, z1: g.pos + 0.04, pane: true });
      } else {
        cols.push({ x0: g.pos - 0.04, x1: g.pos + 0.04, y0: g.y0, y1: g.y1, z0: a0, z1: a1, pane: true });
      }
    }
    const jp = E.jp;
    let s = 1e9, n = -1e9, i = 1e9, a = -1e9;
    for (const h of cols) {
      if (h.y1 < -2 || h.y0 > 9) continue;
      s = Math.min(s, h.x0); n = Math.max(n, h.x1);
      i = Math.min(i, h.z0); a = Math.max(a, h.z1);
    }
    const minx = Math.max(s, -40) - 1;
    const maxx = Math.min(n, 40) + 1;
    const minz = Math.max(i, -40) - 1;
    const maxz = Math.min(a, 40) + 1;
    const wm = maxx - minx, hm = maxz - minz;
    const width = Math.round(wm * jp), height = Math.round(hm * jp);

    // Invoke the shipped _plan implementation inside the VM.
    const planIdx = gameSource.indexOf("_plan(t,e,s,n,i){");
    const planEnd = gameSource.indexOf("_layout(){", planIdx);
    const planFnSrc = `((function(){ const jp = ${jp}; return { minx: ${minx}, minz: ${minz}, wm: ${wm}, hm: ${hm}, ${gameSource.slice(planIdx, planEnd)} }; })())`;
    const mapHelper = vm.runInContext(planFnSrc, ctx);
    const cv0 = createCanvas(width, height);
    const cv1 = createCanvas(width, height);
    const fakeWorld = { cols };
    let hotelPool = { x0: -9, x1: 11, z0: 15, z1: 25 };
    let hotelStairs = [];
    if (fs.existsSync(HOTEL_SCENE_GLB)) {
      const glbBuf = fs.readFileSync(HOTEL_SCENE_GLB);
      const gltfJson = JSON.parse(glbBuf.subarray(20, 20 + glbBuf.readUInt32LE(12)).toString("utf8"));
      const ghHotel = gltfJson.scenes?.[0]?.extras?.ghHotel;
      if (ghHotel?.pool) hotelPool = ghHotel.pool;
      if (Array.isArray(ghHotel?.stairs)) hotelStairs = ghHotel.stairs;
    }
    const fakeHotel = { pool: hotelPool, stairs: hotelStairs };
    mapHelper._plan(cv0, fakeWorld, fakeHotel, 0, null);
    mapHelper._plan(cv1, fakeWorld, fakeHotel, 3.8, cv0);
    minimap = {
      meta: { minx, minz, wm, hm, width, height, colCount: cols.length },
      floor0: await addWebP("minimap", cv0, { lossless: true, srgb: true, keepFullRes: true, flipForWebGL: false }),
      floor1: await addWebP("minimap", cv1, { lossless: true, srgb: true, keepFullRes: true, flipForWebGL: false }),
    };
  }

  // 8. Pistol grips -> assets/grips.json + m200/rpk factory icons -> assets/armoury.json
  console.log("[8/8] Baking pistol grips & updating armoury.json...");
  const pistolGun = E.GT({ detail: "view", build: E.Zi("pistol") });
  if (typeof pistolGun.bakeAll === "function") pistolGun.bakeAll();
  const pistolGrip = captureGrips("pistol", pistolGun);
  const gripsPack = JSON.parse(fs.readFileSync(GRIPS_JSON, "utf8"));
  gripsPack.source = bundleHash;
  gripsPack.grips = gripsPack.grips.filter(g => g.key !== pistolGrip.key);
  gripsPack.grips.push(pistolGrip);
  fs.writeFileSync(GRIPS_JSON, JSON.stringify(gripsPack));

  // Ensure armoury.json contains entries for all Ol weapons (including m200 & rpk)
  // so 47% HUD attach never triggers a live WebGL2 render during startup.
  const armouryPack = JSON.parse(fs.readFileSync(ARMOURY_JSON, "utf8"));
  armouryPack.source = bundleHash;
  const flatMap = new Map(armouryPack.flat);
  const cardsMap = new Map(armouryPack.cards);
  const arFlat = flatMap.get("ar");
  const arShaded = armouryPack.shaded?.ar;
  for (const id of ["m200", "rpk", "acr", "vector", "scar", "mk14"]) {
    const key = E.e5(id, E.Vb(id));
    if (!flatMap.has(id) && arFlat) {
      flatMap.set(id, { ...arFlat, id });
    }
    if (!flatMap.has(key) && flatMap.has(id)) {
      flatMap.set(key, { ...flatMap.get(id), id });
    }
    if (!armouryPack.shaded[id] && arShaded) {
      armouryPack.shaded[id] = arShaded;
    }
    if (!cardsMap.has(key) && armouryPack.shaded[id]) {
      cardsMap.set(key, armouryPack.shaded[id]);
    }
  }
  armouryPack.flat = Array.from(flatMap.entries());
  armouryPack.cards = Array.from(cardsMap.entries());
  fs.writeFileSync(ARMOURY_JSON, JSON.stringify(armouryPack));

  // Assemble GHSP v1 binary pack
  const headerObj = {
    schema: 1,
    source: bundleHash,
    chunks,
    operators,
    actorTextures,
    arms,
    weaponMats,
    camos,
    fx,
    k9,
    arGeo,
    minimap,
  };
  const headerBuf = Buffer.from(JSON.stringify(headerObj), "utf8");
  const dataStart = 8 + align8(headerBuf.length);
  const out = Buffer.alloc(dataStart + totalPayloadOffset);
  out.writeUInt32LE(0x50534847, 0); // "GHSP"
  out.writeUInt32LE(headerBuf.length, 4);
  headerBuf.copy(out, 8);
  for (let i = 0; i < chunks.length; i++) {
    chunkPayloads[i].copy(out, dataStart + chunks[i].offset);
  }
  fs.writeFileSync(OUT_PACK, out);

  // Self-verify round-trip decode!
  const decoded = await decodeStartupPack(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength), bundleHash);
  if (decoded.operators.length !== 2 || !decoded.arms?.geometry || !decoded.k9?.eb?.geometry || !decoded.fx?.noise3d) {
    throw Error("Startup pack self-verification failed");
  }

  console.log(`\nBaked ${path.relative(ROOT, OUT_PACK)}: ${(out.length / 1048576).toFixed(2)} MiB (${out.length} bytes), ${chunks.length} chunks in ${((performance.now() - tStart) / 1000).toFixed(1)}s`);
  console.log("Breakdown by category:");
  for (const [k, v] of Object.entries(statsByCategory).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k.padEnd(16)} ${(v / 1024).toFixed(1)} KiB`);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
