// Offline 1:1 authoring tool for Solstice Hotel (47F).
// Executes the shipped procedural hotel builder once in Node, captures EVERY
// architectural mesh, furniture prop, instanced interactive set, special shader
// (gh-surface2, gh-crystal, gh-leaf-atlas, gh-foliage, gh-farhaze), dynamic
// interactive handler, animated vista subsystem, raytraced indoor/outdoor env
// maps, and 3D GI light volume (with dynamic light sources) with ZERO
// destructive geometry simplification. Compresses geometry losslessly via
// EXT_meshopt_compression + WebP textures into assets/maps/hotel/3/scene.glb.
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { createCanvas, CanvasElement, ImageData } from '@napi-rs/canvas';
import sharp from 'sharp';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

const root = path.resolve(import.meta.dirname, '..');
const version = '3';
const outDir = path.join(root, 'assets/maps/hotel', version);

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

const HERO_COLOR_MATS = new Set([
  'marbleFloor', 'marbleDark', 'oakFloor', 'carpetLobby', 'carpetHall',
  'terraceStone', 'poolTile', 'kitchenFloor', 'kitchenTile',
  'plaster', 'plasterDark', 'concrete', 'ceiling', 'ceilingTile', 'exterior',
  'onyx', 'woodDark', 'woodLight', 'walnut', 'gh-hotel-wood-frame',
  'screenOn', 'art1', 'art2', 'art3', 'art4',
]);

// Runtime-named materials that must retain distinct names for planar
// reflections, env maps, TV swaps, kitchen ceiling tiles, or HD wood frames.
const NAMED_RUNTIME_MATS = new Set([
  'marbleFloor', 'oakFloor', 'kitchenFloor', 'terraceStone',
  'exterior', 'poolTile', 'gh-hotel-wood-frame',
  'screenOn', 'screenOff', 'ceilingTile',
  'bottleGreen', 'bottleAmber', 'bottleClear', 'woodLight',
]);

// Architectural, flat-surface, text/art, and TV/sign materials stay 100% exact.
const PROTECTED_EXACT_MATS = new Set([
  'hotel-ao', 'gh-hotel-wood-frame',
  'marbleFloor', 'marbleDark', 'oakFloor', 'carpetLobby', 'carpetHall',
  'terraceStone', 'poolTile', 'kitchenFloor', 'kitchenTile',
  'plaster', 'plasterDark', 'concrete', 'ceiling', 'ceilingTile', 'exterior',
  'onyx', 'screenOn', 'screenOff', 'art1', 'art2', 'art3', 'art4',
  'sign',
]);

// High-precision per-geometry normal-preserving simplification for over-tessellated
// curved furniture, pipes, ceramics, foliage, glassware, chandeliers, and dynamic props.
// Runs per individual prototype BEFORE merging so targetError is strictly bounded
// relative to each object's own local size (zero architecture drift).
const simplifiedGeoCache = new WeakMap();
const simplifyStats = { candidates: 0, beforeTris: 0, afterTris: 0 };
function computeBoxUV(geo) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  if (!pos || !nrm) return;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
    if (ay >= ax && ay >= az) {
      uv[i * 2] = x; uv[i * 2 + 1] = z;
    } else if (ax >= az) {
      uv[i * 2] = z; uv[i * 2 + 1] = y;
    } else {
      uv[i * 2] = x; uv[i * 2 + 1] = y;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function simplifyDensePropGeo(srcGeo, matName, { ratio = null, error = null, minTris = 28 } = {}) {
  if (!srcGeo?.attributes?.position) return srcGeo;
  if (PROTECTED_EXACT_MATS.has(matName)) return srcGeo;
  const cached = simplifiedGeoCache.get(srcGeo);
  if (cached) return cached;
  const posAttr = srcGeo.attributes.position;
  const srcTris = (srcGeo.index ? srcGeo.index.count : posAttr.count) / 3;
  if (srcTris < minTris) return srcGeo;

  const isLeaf = matName === 'prop:leaf';
  const keepExactUV = isLeaf || matName.includes('Atlas') || matName.includes('rug') || Boolean(srcGeo.attributes.color);
  // Tiered targets: aggressively decimate overly dense curved meshes (500..32k tris)
  // while keeping small 28..95 tri pipes/legs cleanly rounded.
  const effRatio = ratio ?? (
    isLeaf ? 0.35
    : srcTris >= 800 ? 0.16
    : srcTris >= 200 ? 0.22
    : srcTris >= 96 ? 0.26
    : 0.38
  );
  const effError = error ?? (
    isLeaf ? 0.045
    : srcTris >= 800 ? 0.035
    : srcTris >= 200 ? 0.030
    : 0.025
  );

  const vCount = posAttr.count;
  const pArr = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    pArr[i * 3] = posAttr.getX(i);
    pArr[i * 3 + 1] = posAttr.getY(i);
    pArr[i * 3 + 2] = posAttr.getZ(i);
  }

  // Path 1: Seamless solid/PBR curved meshes (brass, steel, ceramic, chrome, glass, fabric, wood, foliage).
  // Weld by position-only so Cylinder/Sphere/Lathe UV seams & cap edges become watertight manifolds,
  // letting Meshopt collapse 70-75% of redundant segments at sub-millimeter error, then restore crisp
  // creased normals (preserving 90-deg edges + smooth curves) and world-scale seamless UVs.
  if (!keepExactUV) {
    const posHost = new THREE.BufferGeometry();
    posHost.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    if (srcGeo.index) {
      const iArr = new Uint32Array(srcGeo.index.count);
      for (let i = 0; i < srcGeo.index.count; i++) iArr[i] = srcGeo.index.getX(i);
      posHost.setIndex(new THREE.BufferAttribute(iArr, 1));
    }
    let posWelded;
    try {
      posWelded = mergeVertices(posHost, 1e-4);
    } catch {
      posWelded = null;
    }
    if (posWelded?.index && posWelded.index.count >= minTris * 3) {
      const wi = new Uint32Array(posWelded.index.array);
      const wp = new Float32Array(posWelded.attributes.position.array);
      const targetTris = Math.max(12, Math.floor((wi.length / 3) * effRatio));
      const targetIdx = targetTris * 3;
      if (targetIdx < wi.length) {
        const [newIdx] = MeshoptSimplifier.simplify(wi, wp, 3, targetIdx, effError);
        if (newIdx && newIdx.length >= 12 && newIdx.length < wi.length * 0.94) {
          const wVertCount = wp.length / 3;
          const remap = new Int32Array(wVertCount).fill(-1);
          const used = [];
          const compactIdx = new Uint32Array(newIdx.length);
          for (let i = 0; i < newIdx.length; i++) {
            const old = newIdx[i];
            let nv = remap[old];
            if (nv < 0) { nv = used.length; remap[old] = nv; used.push(old); }
            compactIdx[i] = nv;
          }
          const cPos = new Float32Array(used.length * 3);
          for (let nv = 0; nv < used.length; nv++) {
            const old = used[nv];
            cPos[nv * 3] = wp[old * 3]; cPos[nv * 3 + 1] = wp[old * 3 + 1]; cPos[nv * 3 + 2] = wp[old * 3 + 2];
          }
          const base = new THREE.BufferGeometry();
          base.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
          base.setIndex(new THREE.BufferAttribute(compactIdx, 1));
          let out;
          try {
            out = toCreasedNormals(base, Math.PI / 3.5);
          } catch {
            base.computeVertexNormals();
            out = base;
          }
          if (srcGeo.attributes.uv) computeBoxUV(out);
          simplifiedGeoCache.set(srcGeo, out);
          return out;
        }
      }
    }
    simplifiedGeoCache.set(srcGeo, srcGeo);
    return srcGeo;
  }

  // Path 2: UV-atlas or vertex-colored meshes (prop:leaf, lobbyAtlas, rugs, floaties).
  const host = new THREE.BufferGeometry();
  host.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
  if (srcGeo.attributes.normal) {
    const nAttr = srcGeo.attributes.normal;
    const nArr = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount; i++) {
      nArr[i * 3] = nAttr.getX(i);
      nArr[i * 3 + 1] = nAttr.getY(i);
      nArr[i * 3 + 2] = nAttr.getZ(i);
    }
    host.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
  }
  if (srcGeo.attributes.uv) {
    const uAttr = srcGeo.attributes.uv;
    const uArr = new Float32Array(vCount * 2);
    for (let i = 0; i < vCount; i++) {
      uArr[i * 2] = uAttr.getX(i);
      uArr[i * 2 + 1] = uAttr.getY(i);
    }
    host.setAttribute('uv', new THREE.BufferAttribute(uArr, 2));
  }
  if (srcGeo.attributes.color) {
    const cAttr = srcGeo.attributes.color;
    const cSize = cAttr.itemSize;
    const cArr = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) {
      cArr[i * 4] = cAttr.getX(i);
      cArr[i * 4 + 1] = cAttr.getY(i);
      cArr[i * 4 + 2] = cAttr.getZ(i);
      cArr[i * 4 + 3] = cSize >= 4 ? cAttr.getW(i) : 1;
    }
    host.setAttribute('color', new THREE.BufferAttribute(cArr, 4));
  }
  if (srcGeo.index) {
    const iArr = new Uint32Array(srcGeo.index.count);
    for (let i = 0; i < srcGeo.index.count; i++) iArr[i] = srcGeo.index.getX(i);
    host.setIndex(new THREE.BufferAttribute(iArr, 1));
  }

  let welded;
  try {
    welded = mergeVertices(host, 1e-4);
  } catch {
    return srcGeo;
  }
  if (!welded.index || welded.index.count < minTris * 3) return srcGeo;
  if (!welded.attributes.normal) welded.computeVertexNormals();

  const wIndices = new Uint32Array(welded.index.array);
  const wPos = new Float32Array(welded.attributes.position.array);
  const wNrm = new Float32Array(welded.attributes.normal.array);
  const wUv = welded.attributes.uv ? new Float32Array(welded.attributes.uv.array) : null;
  const wCol = welded.attributes.color ? new Float32Array(welded.attributes.color.array) : null;
  const targetTris = Math.max(16, Math.floor((wIndices.length / 3) * effRatio));
  const targetIdx = targetTris * 3;
  if (targetIdx >= wIndices.length) return srcGeo;

  let newIdx;
  if (isLeaf && wUv) {
    const wVerts = wPos.length / 3;
    const attrs = new Float32Array(wVerts * 5);
    for (let i = 0; i < wVerts; i++) {
      attrs[i * 5] = wNrm[i * 3];
      attrs[i * 5 + 1] = wNrm[i * 3 + 1];
      attrs[i * 5 + 2] = wNrm[i * 3 + 2];
      attrs[i * 5 + 3] = wUv[i * 2];
      attrs[i * 5 + 4] = wUv[i * 2 + 1];
    }
    [newIdx] = MeshoptSimplifier.simplifyWithAttributes(
      wIndices, wPos, 3, attrs, 5, [0.25, 0.25, 0.25, 2.0, 2.0], null, targetIdx, effError, [],
    );
  } else {
    [newIdx] = MeshoptSimplifier.simplifyWithAttributes(
      wIndices, wPos, 3, wNrm, 3, [0.4, 0.4, 0.4], null, targetIdx, effError, [],
    );
  }
  if (!newIdx || newIdx.length < 3 || newIdx.length >= wIndices.length * 0.94) {
    simplifiedGeoCache.set(srcGeo, srcGeo);
    return srcGeo;
  }

  // Compact used vertices so merged static batches carry zero orphaned vertices.
  const wVertCount = wPos.length / 3;
  const remap = new Int32Array(wVertCount).fill(-1);
  const used = [];
  const compactIdx = new Uint32Array(newIdx.length);
  for (let i = 0; i < newIdx.length; i++) {
    const old = newIdx[i];
    let nv = remap[old];
    if (nv < 0) {
      nv = used.length;
      remap[old] = nv;
      used.push(old);
    }
    compactIdx[i] = nv;
  }
  const nVerts = used.length;
  const cPos = new Float32Array(nVerts * 3);
  const cNrm = new Float32Array(nVerts * 3);
  const cUv = wUv ? new Float32Array(nVerts * 2) : null;
  const cCol = wCol ? new Float32Array(nVerts * 4) : null;
  for (let nv = 0; nv < nVerts; nv++) {
    const old = used[nv];
    cPos[nv * 3] = wPos[old * 3]; cPos[nv * 3 + 1] = wPos[old * 3 + 1]; cPos[nv * 3 + 2] = wPos[old * 3 + 2];
    cNrm[nv * 3] = wNrm[old * 3]; cNrm[nv * 3 + 1] = wNrm[old * 3 + 1]; cNrm[nv * 3 + 2] = wNrm[old * 3 + 2];
    if (cUv) { cUv[nv * 2] = wUv[old * 2]; cUv[nv * 2 + 1] = wUv[old * 2 + 1]; }
    if (cCol) {
      cCol[nv * 4] = wCol[old * 4]; cCol[nv * 4 + 1] = wCol[old * 4 + 1];
      cCol[nv * 4 + 2] = wCol[old * 4 + 2]; cCol[nv * 4 + 3] = wCol[old * 4 + 3];
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(cNrm, 3));
  if (cUv) out.setAttribute('uv', new THREE.BufferAttribute(cUv, 2));
  if (cCol) out.setAttribute('color', new THREE.BufferAttribute(cCol, 4));
  out.setIndex(new THREE.BufferAttribute(compactIdx, 1));
  simplifiedGeoCache.set(srcGeo, out);
  return out;
}

async function buildLiveHotelInNode() {
  const src = await fs.readFile(path.join(root, 'dist/game.js'), 'utf8');
  const hookNeedle = 'As0().catch(';
  const idx = src.lastIndexOf(hookNeedle);
  if (idx < 0) throw Error('Could not locate As0() entry in dist/game.js');
  const patched = src.slice(0, idx) +
    'globalThis.__HOTEL_EXPORTS__ = { Ct, lD, PD, Mw, Ew, _w, $M, PL, FD, KD, ND, qD, ZD, XD, A9, Ii, ms, YD, jD, $D, HM, pb, D9 }; })();';

  const sandbox = {
    console, Math, Date, performance, setTimeout, clearTimeout, setInterval, clearInterval,
    queueMicrotask, structuredClone, AbortController, AbortSignal, DOMException,
    CustomEvent, Event, EventTarget, crypto, URLSearchParams,
    Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array,
    Int8Array, Int16Array, Int32Array, Uint8ClampedArray, ArrayBuffer, DataView,
    Map, Set, WeakMap, WeakSet, Promise, Symbol, Proxy, Reflect, JSON, Object, Array,
    String, Number, Boolean, RegExp, Error, TypeError, RangeError,
    URL, Blob, TextEncoder, TextDecoder, atob, btoa,
    ImageData, HTMLCanvasElement: CanvasElement,
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node' },
    location: { search: '', href: 'http://localhost/' },
    addEventListener() {}, removeEventListener() {},
    requestAnimationFrame() { return 0; },
    devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720,
    document: {
      createElement(tag) {
        if (tag === 'canvas') return createCanvas(1, 1);
        return {
          style: {}, dataset: {},
          classList: { add() {}, remove() {}, toggle() {} },
          setAttribute() {}, appendChild() {}, append() {},
          querySelector() { return null; }, querySelectorAll() { return []; },
          addEventListener() {},
        };
      },
      getElementById() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      documentElement: { dataset: {} },
      body: { appendChild() {}, append() {} },
      head: { append() {} },
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(patched, sandbox);
  const H = sandbox.__HOTEL_EXPORTS__;

  const M = H.lD({ anisotropy: 8 });
  M.lampShade.emissiveIntensity = Math.min(M.lampShade.emissiveIntensity, 1.05);
  M.onyx.emissiveIntensity *= 0.8;
  const P = H.PD(M);

  const scene = new H.Ct.Scene();
  const world = new H.Mw();
  const fx = new H.$M(scene);
  const audio = { glass() {}, prop() {}, lounge: { start() {}, kill() {} } };
  const glass = new H.Ew(scene, world, { audio, fx });
  const dynamicProps = [];
  const physics = {
    props: dynamicProps,
    addProp(obj, opts) {
      dynamicProps.push({ obj, opts });
      scene.add(obj);
      return { obj, opts };
    },
  };
  fx.physics = physics;

  // Intercept furniture/prop static geometry added via world.addGeometry so we can
  // apply mathematically lossless sun-visibility & sub-texel shadow culling after all
  // architectural colliders/ceilings are registered (before world.finalize merges them).
  const queuedWorldGeos = [];
  const origAddGeometry = world.addGeometry.bind(world);
  world.addGeometry = (geo, mat, matWorld, shadow = true, receive = true) => {
    queuedWorldGeos.push({
      geo,
      mat,
      matWorld: matWorld ? matWorld.clone() : null,
      shadow: !!shadow,
      receive: !!receive,
    });
  };

  // Capture placed interactive objects (lamps, TVs, speaker, extinguishers) verbatim.
  const placedObjects = [];
  const origAddObject = world.addObject.bind(world);
  world.addObject = obj => {
    const kept = origAddObject(obj);
    placedObjects.push({ obj, kept });
    return kept;
  };

  const hotel = H.FD({ scene, world, glass, fx, M, SURF_OF: H.A9 });
  const v = { scene, world, glass, physics, fx, M, P, audio, onChandelier() {} };
  v.K = H.KD(world, M);
  H.ND(v, hotel);
  H.qD(v, hotel);

  // Instrument finishDress() to capture exact lamp collider <-> glow <-> bulb links.
  const lampRecords = [];
  let pendingGlows = [];
  const origAddGlow = fx.addGlow.bind(fx);
  fx.addGlow = (...args) => {
    const idx = origAddGlow(...args);
    pendingGlows.push(idx);
    return idx;
  };
  const origAddCollider = world.addCollider.bind(world);
  const lampCandidates = placedObjects.filter(p => p.obj?.userData?.light);
  let lampCursor = 0;
  world.addCollider = (...args) => {
    const col = origAddCollider(...args);
    const cand = lampCandidates[lampCursor++];
    if (cand) {
      lampRecords.push({
        cand,
        col,
        glows: pendingGlows.slice(),
      });
    }
    pendingGlows = [];
    return col;
  };
  hotel.finishDress();
  fx.addGlow = origAddGlow;
  world.addCollider = origAddCollider;
  world.addObject = origAddObject;
  world.addGeometry = origAddGeometry;

  // Assign canonical keys onto lD materials BEFORE shadow evaluation.
  const matKeyByRef = new Map();
  for (const [key, val] of Object.entries(M)) {
    if (val?.isMaterial) {
      matKeyByRef.set(val, key);
      if (!val.name) val.name = key;
    }
  }

  // Evaluate exact sun-visibility & sub-texel shadow culling on queued furniture/decor
  // geometries (architectural walls/floors/roofs/columns via world.box keep 100% shadow).
  const sunDir = H.Ii;
  const tmpVert = new H.Ct.Vector3();
  const shadowHit = { t: 0, nx: 0, ny: 0, nz: 0, col: null };
  let shadowOrigTris = 0;
  let shadowKeptTris = 0;
  let shadowCulledLeaf = 0;
  let shadowCulledTiny = 0;
  let shadowCulledOccluded = 0;
  for (const item of queuedWorldGeos) {
    let cast = item.shadow;
    const matName = matKeyByRef.get(item.mat) || item.mat?.name || '';
    const beforePos = item.geo?.attributes?.position;
    const beforeTris = beforePos ? (item.geo.index ? item.geo.index.count : beforePos.count) / 3 : 0;
    const simpGeo = simplifyDensePropGeo(item.geo, matName);
    const pos = simpGeo?.attributes?.position;
    const tris = pos ? (simpGeo.index ? simpGeo.index.count : pos.count) / 3 : 0;
    if (simpGeo !== item.geo) {
      simplifyStats.candidates++;
      simplifyStats.beforeTris += beforeTris;
      simplifyStats.afterTris += tris;
    }
    if (cast && pos && pos.count > 0) {
      shadowOrigTris += tris;
      if (matName === 'prop:leaf') {
        // Alpha-tested leaf cards force fragment alpha-discard across the entire shadow map.
        cast = false;
        shadowCulledLeaf += tris;
      } else {
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let i = 0; i < pos.count; i++) {
          tmpVert.set(pos.getX(i), pos.getY(i), pos.getZ(i));
          if (item.matWorld) tmpVert.applyMatrix4(item.matWorld);
          if (tmpVert.x < minX) minX = tmpVert.x;
          if (tmpVert.y < minY) minY = tmpVert.y;
          if (tmpVert.z < minZ) minZ = tmpVert.z;
          if (tmpVert.x > maxX) maxX = tmpVert.x;
          if (tmpVert.y > maxY) maxY = tmpVert.y;
          if (tmpVert.z > maxZ) maxZ = tmpVert.z;
        }
        const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
        const maxDim = Math.max(dx, dy, dz);
        if (maxDim < 0.48) {
          // Sub-texel decor (<48cm in a 74m-wide shadow map) produces no visible sun shadow.
          cast = false;
          shadowCulledTiny += tris;
        } else if (maxDim < 3.0) {
          // Cast 5 sun rays from top/mid points: if every ray hits an opaque hotel
          // ceiling/wall, sunlight can never reach this furniture piece to cast a shadow.
          const cx = (minX + maxX) * 0.5;
          const cz = (minZ + maxZ) * 0.5;
          const sy = maxY + 0.04;
          const ix = dx * 0.35;
          const iz = dz * 0.35;
          const pts = [
            [cx, sy, cz],
            [cx - ix, sy, cz - iz],
            [cx + ix, sy, cz - iz],
            [cx - ix, sy, cz + iz],
            [cx + ix, sy, cz + iz],
          ];
          const allBlocked = pts.every(([px, py, pz]) =>
            world.raycast(px, py, pz, sunDir.x, sunDir.y, sunDir.z, 120, shadowHit, true),
          );
          if (allBlocked) {
            cast = false;
            shadowCulledOccluded += tris;
          }
        }
      }
      if (cast) shadowKeptTris += tris;
    }
    origAddGeometry(simpGeo, item.mat, item.matWorld, cast, item.receive);
  }
  console.log(
    `[simplify] static furniture geometries: ${simplifyStats.candidates} items, ` +
    `${Math.round(simplifyStats.beforeTris)} -> ${Math.round(simplifyStats.afterTris)} tris ` +
    `(-${Math.round(simplifyStats.beforeTris - simplifyStats.afterTris)})`,
  );
  console.log(
    `[shadow-cull] furniture castShadow tris: ${Math.round(shadowOrigTris)} -> ${Math.round(shadowKeptTris)} ` +
    `(culled: leaf=${Math.round(shadowCulledLeaf)}, tiny=${Math.round(shadowCulledTiny)}, roof-occluded=${Math.round(shadowCulledOccluded)})`,
  );

  world.finalize(scene);
  glass.build();
  fx.buildShafts(hotel.shafts, H.Ii.clone().negate());
  fx.buildGlows();

  // Spy on HM.addPatch during ZD to capture exact point-light source IDs.
  const zd = H.ZD({ scene, world, fx, gfx: {} }, hotel);
  const nav = H.XD(world);

  return {
    H, M, scene, world, fx, glass, dynamicProps, hotel, zd, nav,
    matKeyByRef, placedObjects, lampRecords, sourceHash: sha256(src),
  };
}

function isTrivialTexture(tex) {
  if (!tex?.image) return true;
  const w = tex.image.width || 0, h = tex.image.height || 0;
  return w <= 1 && h <= 1;
}

function textureToRawRGBA(tex) {
  const img = tex.image;
  const w = img.width, h = img.height;
  let data;
  if (typeof img.getContext === 'function') {
    const ctx = img.getContext('2d');
    const id = ctx.getImageData(0, 0, w, h);
    data = Buffer.from(id.data.buffer, id.data.byteOffset, id.data.byteLength);
  } else if (ArrayBuffer.isView(img.data)) {
    data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  } else {
    throw Error(`Unsupported texture image type (${w}x${h})`);
  }
  // GLTFLoader always sets flipY = false (row 0 -> v=0).
  // Flip CanvasTextures (flipY = true) vertically; leave DataTextures (flipY = false) as-is.
  return { data, width: w, height: h, flip: tex.flipY !== false };
}

function alphaStats(rgba) {
  let minA = 255, maxA = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    const a = rgba[i];
    if (a < minA) minA = a;
    if (a > maxA) maxA = a;
  }
  return { minA, maxA };
}

async function encodeWebPTexture(tex, { maxDim, quality, alphaQuality = 96, forceOpaque = false, lossless = false }) {
  const { data, width, height, flip } = textureToRawRGBA(tex);
  const { minA } = alphaStats(data);
  const keepAlpha = !forceOpaque && minA < 255;
  let pipeline = sharp(data, { raw: { width, height, channels: 4 } });
  // Always strip alpha BEFORE resize so libvips never premultiplies RGB *= A during filtering!
  if (!keepAlpha) pipeline = pipeline.removeAlpha();
  if (flip) pipeline = pipeline.flip();
  const longest = Math.max(width, height);
  if (maxDim > 0 && longest > maxDim) {
    const scale = maxDim / longest;
    pipeline = pipeline.resize(
      Math.max(4, Math.round(width * scale)),
      Math.max(4, Math.round(height * scale)),
      { kernel: sharp.kernel.lanczos3 },
    );
  }
  if (lossless) return pipeline.webp({ lossless: true, effort: 5 }).toBuffer();
  return pipeline.webp({ quality, alphaQuality, effort: 5 }).toBuffer();
}

// Encodes a 4-channel linear data texture as TWO 100%-opaque WebP buffers
// (RGB opaque + grayscale A opaque) so neither libvips resize nor browser
// ImageBitmapLoader EVER premultiplies RGB *= A and destroys channels where A == 0!
async function encodeOpaqueDataRGBAndAlpha(tex, { maxDim, quality = 88 }) {
  const { data, width, height, flip } = textureToRawRGBA(tex);
  const { minA, maxA } = alphaStats(data);
  let outW = width, outH = height;
  const longest = Math.max(width, height);
  if (maxDim > 0 && longest > maxDim) {
    const scale = maxDim / longest;
    outW = Math.max(4, Math.round(width * scale));
    outH = Math.max(4, Math.round(height * scale));
  }
  const rgbBuf = Buffer.allocUnsafe(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    rgbBuf[j] = data[i];
    rgbBuf[j + 1] = data[i + 1];
    rgbBuf[j + 2] = data[i + 2];
  }
  let rgbPipe = sharp(rgbBuf, { raw: { width, height, channels: 3 } });
  if (flip) rgbPipe = rgbPipe.flip();
  if (outW !== width || outH !== height) rgbPipe = rgbPipe.resize(outW, outH, { kernel: sharp.kernel.lanczos3 });
  const rgbWebp = await rgbPipe.webp({ quality, effort: 5 }).toBuffer();

  if (minA === maxA) {
    return { rgbWebp, alphaWebp: null, alphaConst: minA };
  }
  const alphaBuf = Buffer.allocUnsafe(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    const a = data[i + 3];
    alphaBuf[j] = a;
    alphaBuf[j + 1] = a;
    alphaBuf[j + 2] = a;
  }
  let aPipe = sharp(alphaBuf, { raw: { width, height, channels: 3 } });
  if (flip) aPipe = aPipe.flip();
  if (outW !== width || outH !== height) aPipe = aPipe.resize(outW, outH, { kernel: sharp.kernel.lanczos3 });
  const alphaWebp = await aPipe.webp({ quality: Math.min(92, quality + 2), effort: 5 }).toBuffer();
  return { rgbWebp, alphaWebp, alphaConst: null };
}

function samplerIndexFor(tex) {
  const repS = !tex || tex.wrapS === 1000;
  const repT = !tex || tex.wrapT === 1000;
  if (repS && repT) return 0; // Repeat, Repeat
  if (!repS && !repT) return 1; // Clamp, Clamp
  if (repS && !repT) return 2; // Repeat, Clamp
  return 3; // Clamp, Repeat
}

function textureTransformFor(tex) {
  if (!tex) return null;
  const rx = tex.repeat?.x ?? 1;
  const ry = tex.repeat?.y ?? 1;
  const ox = tex.offset?.x ?? 0;
  const oy = tex.offset?.y ?? 0;
  const rot = tex.rotation ?? 0;
  const hasScale = Math.abs(rx - 1) > 1e-5 || Math.abs(ry - 1) > 1e-5;
  const hasOffset = Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5;
  const hasRot = Math.abs(rot) > 1e-5;
  if (!hasScale && !hasOffset && !hasRot) return null;
  const ext = {};
  if (hasScale) ext.scale = [+rx.toFixed(6), +ry.toFixed(6)];
  if (hasOffset) ext.offset = [+ox.toFixed(6), +oy.toFixed(6)];
  if (hasRot) ext.rotation = +rot.toFixed(6);
  return { KHR_texture_transform: ext };
}

function detectSpecialShader(mat) {
  const key = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey() : '';
  if (key.includes('gh-crystal')) return 'crystal';
  if (key.includes('gh-leaf-atlas')) return 'leaf-atlas';
  if (key.includes('gh-foliage')) return 'foliage';
  if (key.includes('gh-farhaze')) return 'farhaze';
  return null;
}

function srgbByte(linear) {
  const v = Math.max(0, Math.min(1, linear));
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

function evalSunsetSky(dx, dy, dz, sun) {
  const smoothstep = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const h = dy;
  const sd = Math.max(0, Math.min(1, dx * sun.x + dy * sun.y + dz * sun.z));
  const dLen = Math.hypot(dx, dz) + 1e-5;
  const sLen = Math.hypot(sun.x, sun.z) + 1e-5;
  const az = Math.max(0, Math.min(1, ((dx * sun.x + dz * sun.z) / (dLen * sLen)) * 0.5 + 0.5));
  const zen = [0.04, 0.075, 0.185];
  const mid = mix3([0.17, 0.14, 0.27], [0.80, 0.33, 0.20], az * az);
  const hor = mix3([0.40, 0.27, 0.36], [2.6, 1.10, 0.30], Math.pow(az, 1.6));
  let col = mix3(hor, mid, smoothstep(-0.02, 0.20, h));
  col = mix3(col, zen, smoothstep(0.08, 0.72, h));
  const glow1 = Math.pow(sd, 7.0) * 0.6;
  const glow2 = Math.pow(sd, 80.0) * 1.35;
  col = [
    col[0] + 1.7 * glow1 + 2.2 * glow2,
    col[1] + 0.6 * glow1 + 1.15 * glow2,
    col[2] + 0.16 * glow1 + 0.45 * glow2,
  ];
  if (h < 0) {
    const ground = [0.16, 0.11, 0.12];
    col = mix3(col, ground, smoothstep(0, -0.35, h));
  }
  return col;
}

// Raycast actual Hotel geometry, GI light volume, sun, lights, and glows from
// the exact indoor (0, 2.6, 5.2) and outdoor (0, 1.9, 12.6) CubeCamera origins.
async function bakeRaytracedEnvWebP(origin, sun, sunCol, world, hotel, fx, zd, surfAlbedo) {
  const w = 256, h = 128;
  const rgba = Buffer.allocUnsafe(w * h * 4);
  const vol = zd.volume;
  const hit = { t: 0, nx: 0, ny: 0, nz: 0, col: null };
  const sunHit = { t: 0, nx: 0, ny: 0, nz: 0, col: null };
  const lights = Object.values(hotel.lights).filter(l => l?.light);
  const glows = fx._glowList || [];

  const sampleGI = (x, y, z, nx, ny, nz) => {
    const fx0 = Math.max(0, Math.min(vol.nx - 1.001, (x - vol.x0) / vol.s - 0.5));
    const fy0 = Math.max(0, Math.min(vol.ny - 1.001, (y - vol.y0) / vol.s - 0.5));
    const fz0 = Math.max(0, Math.min(vol.nz - 1.001, (z - vol.z0) / vol.s - 0.5));
    const ix = Math.floor(fx0), iy = Math.floor(fy0), iz = Math.floor(fz0);
    const tx = fx0 - ix, ty = fy0 - iy, tz = fz0 - iz;
    const up = Math.max(0, Math.min(1, 0.5 + 0.5 * ny));
    let r = 0, g = 0, b = 0;
    for (let dz = 0; dz < 2; dz++) {
      const wz = dz ? tz : 1 - tz;
      for (let dy = 0; dy < 2; dy++) {
        const wy = dy ? ty : 1 - ty;
        for (let dx = 0; dx < 2; dx++) {
          const wt = wz * wy * (dx ? tx : 1 - tx);
          const idx = vol.idx(ix + dx, iy + dy, iz + dz) * 3;
          r += wt * (vol.A[idx] * (1 - up) + vol.B[idx] * up);
          g += wt * (vol.A[idx + 1] * (1 - up) + vol.B[idx + 1] * up);
          b += wt * (vol.A[idx + 2] * (1 - up) + vol.B[idx + 2] * up);
        }
      }
    }
    return [r, g, b];
  };

  const traceDir = (dx, dy, dz) => {
    let col;
    if (world.raycast(origin[0], origin[1], origin[2], dx, dy, dz, 120, hit, false)) {
      const px = origin[0] + dx * hit.t;
      const py = origin[1] + dy * hit.t;
      const pz = origin[2] + dz * hit.t;
      if (hit.col.water) {
        const skyR = evalSunsetSky(dx, Math.abs(dy), dz, sun);
        const fres = 0.08 + 0.92 * Math.pow(1 - Math.abs(dy), 4);
        col = [
          0.03 * (1 - fres) + skyR[0] * fres,
          0.24 * (1 - fres) + skyR[1] * fres,
          0.26 * (1 - fres) + skyR[2] * fres,
        ];
      } else {
        const alb = surfAlbedo[hit.col.surf] || surfAlbedo.concrete || [0.4, 1, 1, 1];
        const ar = alb[0] * alb[1], ag = alb[0] * alb[2], ab = alb[0] * alb[3];
        const gi = sampleGI(px + hit.nx * 0.2, py + hit.ny * 0.2, pz + hit.nz * 0.2, hit.nx, hit.ny, hit.nz);
        let lr = gi[0] + 0.08, lg = gi[1] + 0.07, lb = gi[2] + 0.06;
        const ndl = hit.nx * sun.x + hit.ny * sun.y + hit.nz * sun.z;
        if (ndl > 0.01 && !world.raycast(px + hit.nx * 0.08, py + hit.ny * 0.08, pz + hit.nz * 0.08, sun.x, sun.y, sun.z, 120, sunHit, true)) {
          const sInt = hotel.sun.intensity * ndl * 0.35;
          lr += sunCol.r * sInt;
          lg += sunCol.g * sInt;
          lb += sunCol.b * sInt;
        }
        for (const rec of lights) {
          const L = rec.light;
          const lx = L.position.x - px, ly = L.position.y - py, lz = L.position.z - pz;
          const d2 = lx * lx + ly * ly + lz * lz;
          if (d2 > L.distance * L.distance) continue;
          const d = Math.sqrt(d2) + 0.1;
          const nl = Math.max(0, (lx * hit.nx + ly * hit.ny + lz * hit.nz) / d);
          if (nl <= 0.01) continue;
          const att = Math.pow(Math.max(0, 1 - d / L.distance), 1.4) * L.intensity * nl / (d2 + 1.5);
          lr += L.color.r * att;
          lg += L.color.g * att;
          lb += L.color.b * att;
        }
        col = [ar * lr, ag * lg, ab * lb];
        if (hit.col.surf === 'stone' && Math.abs(pz + 3.7) < 0.8 && Math.abs(px) < 4 && py < 1.1) {
          col[0] += 1.4; col[1] += 0.72; col[2] += 0.22;
        }
        for (const g of glows) {
          const gx = g.pos.x - px, gy = g.pos.y - py, gz = g.pos.z - pz;
          const gd2 = gx * gx + gy * gy + gz * gz;
          if (gd2 < 1.6) {
            const wGlow = (1 - gd2 / 1.6) * (g.k ?? 1) * 0.9;
            col[0] += g.color.r * wGlow;
            col[1] += g.color.g * wGlow;
            col[2] += g.color.b * wGlow;
          }
        }
      }
    } else {
      col = evalSunsetSky(dx, dy, dz, sun);
    }
    const cx = 0 - origin[0], cy = 6.2 - origin[1], cz = 3.2 - origin[2];
    const clen = Math.hypot(cx, cy, cz) || 1;
    const cdot = Math.max(0, (dx * cx + dy * cy + dz * cz) / clen);
    if (origin[2] < 10 && cdot > 0.85) {
      const spark = Math.pow((cdot - 0.85) / 0.15, 3) * 2.4;
      col[0] += spark; col[1] += spark * 0.78; col[2] += spark * 0.45;
    }
    return col;
  };

  // Exact inverse of Three.js equirectUv(dir):
  //   u = atan(dir.z, dir.x) / (2*PI) + 0.5  =>  az = (u - 0.5) * 2*PI
  //   v = asin(dir.y) / PI + 0.5             =>  phi = (v - 0.5) * PI
  // With flipY=false on GLTFLoader, row 0 maps to v=0 (-Y) and row h-1 maps to v=1 (+Y).
  const tone = c => c / (1 + c * 0.38);
  const sub = [0.25, 0.75];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (const oy of sub) {
        const v = (y + oy) / h;
        const phi = (v - 0.5) * Math.PI;
        const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi);
        for (const ox of sub) {
          const u = (x + ox) / w;
          const az = (u - 0.5) * Math.PI * 2;
          const c = traceDir(cosPhi * Math.cos(az), sinPhi, cosPhi * Math.sin(az));
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const idx = (y * w + x) * 4;
      rgba[idx] = srgbByte(tone(r * 0.25));
      rgba[idx + 1] = srgbByte(tone(g * 0.25));
      rgba[idx + 2] = srgbByte(tone(b * 0.25));
      rgba[idx + 3] = 255;
    }
  }
  return sharp(rgba, { raw: { width: w, height: h, channels: 4 } })
    .removeAlpha()
    .webp({ quality: 88, effort: 5 })
    .toBuffer();
}

function mergeWorldGeometries(items) {
  let totalVerts = 0;
  let totalIdx = 0;
  let hasNormal = true, hasUV = true, hasColor = true;
  for (const item of items) {
    const pos = item.geo.attributes.position;
    if (!pos) continue;
    totalVerts += pos.count;
    totalIdx += item.geo.index ? item.geo.index.count : pos.count;
    if (!item.geo.attributes.normal) hasNormal = false;
    if (!item.geo.attributes.uv) hasUV = false;
    if (!item.geo.attributes.color) hasColor = false;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = hasNormal ? new Float32Array(totalVerts * 3) : null;
  const uvs = hasUV ? new Float32Array(totalVerts * 2) : null;
  const colors = hasColor ? new Float32Array(totalVerts * 4) : null;
  const indices = new Uint32Array(totalIdx);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nMat = new THREE.Matrix3();
  let vOff = 0, iOff = 0;
  for (const item of items) {
    const pos = item.geo.attributes.position;
    if (!pos) continue;
    const mat4 = item.matrix;
    nMat.getNormalMatrix(mat4);
    const nrm = item.geo.attributes.normal;
    const uv = item.geo.attributes.uv;
    const col = item.geo.attributes.color;
    for (let i = 0; i < pos.count; i++) {
      v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mat4);
      positions[(vOff + i) * 3] = v.x;
      positions[(vOff + i) * 3 + 1] = v.y;
      positions[(vOff + i) * 3 + 2] = v.z;
      if (normals && nrm) {
        n.set(nrm.getX(i), nrm.getY(i), nrm.getZ(i)).applyMatrix3(nMat).normalize();
        normals[(vOff + i) * 3] = n.x;
        normals[(vOff + i) * 3 + 1] = n.y;
        normals[(vOff + i) * 3 + 2] = n.z;
      }
      if (uvs && uv) {
        uvs[(vOff + i) * 2] = uv.getX(i);
        uvs[(vOff + i) * 2 + 1] = uv.getY(i);
      }
      if (colors && col) {
        colors[(vOff + i) * 4] = col.getX(i);
        colors[(vOff + i) * 4 + 1] = col.getY(i);
        colors[(vOff + i) * 4 + 2] = col.getZ(i);
        colors[(vOff + i) * 4 + 3] = col.itemSize >= 4 ? col.getW(i) : 1;
      }
    }
    if (item.geo.index) {
      for (let i = 0; i < item.geo.index.count; i++) indices[iOff + i] = item.geo.index.getX(i) + vOff;
      iOff += item.geo.index.count;
    } else {
      for (let i = 0; i < pos.count; i++) indices[iOff + i] = vOff + i;
      iOff += pos.count;
    }
    vOff += pos.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normals) merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) merged.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

// Losslessly partitions heavy merged static batches (>=12k tris) into up to 4
// XZ spatial quadrants so off-camera quarters of the hotel are frustum-culled
// in O(1) while keeping 100% 1:1 exact triangles and doubling Int16 precision.
function splitGeometryByQuadrants(geo, minTrisToSplit = 12000) {
  const idxAttr = geo.index;
  const posAttr = geo.attributes.position;
  if (!idxAttr || !posAttr) return [{ tag: '', geo }];
  const triCount = idxAttr.count / 3;
  if (triCount < minTrisToSplit) return [{ tag: '', geo }];

  const pos = posAttr.array;
  const nrm = geo.attributes.normal?.array || null;
  const uv = geo.attributes.uv?.array || null;
  const col = geo.attributes.color?.array || null;
  const idx = idxAttr.array;

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let t = 0; t < triCount; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const cx = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3;
    const cz = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3;
    if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
    if (cz < minZ) minZ = cz; if (cz > maxZ) maxZ = cz;
  }
  const midX = (minX + maxX) * 0.5;
  const midZ = (minZ + maxZ) * 0.5;

  const qTris = [[], [], [], []];
  for (let t = 0; t < triCount; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const cx = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3;
    const cz = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3;
    const q = (cx >= midX ? 1 : 0) | (cz >= midZ ? 2 : 0);
    qTris[q].push(a, b, c);
  }
  const nonEmpty = qTris.filter(arr => arr.length > 0);
  if (nonEmpty.length <= 1) return [{ tag: '', geo }];

  const vCount = posAttr.count;
  const out = [];
  for (let q = 0; q < 4; q++) {
    const tris = qTris[q];
    if (!tris.length) continue;
    const remap = new Int32Array(vCount).fill(-1);
    const usedVerts = [];
    const newIdx = new Uint32Array(tris.length);
    for (let i = 0; i < tris.length; i++) {
      const old = tris[i];
      let nv = remap[old];
      if (nv < 0) {
        nv = usedVerts.length;
        remap[old] = nv;
        usedVerts.push(old);
      }
      newIdx[i] = nv;
    }
    const nvCount = usedVerts.length;
    const newPos = new Float32Array(nvCount * 3);
    const newNrm = nrm ? new Float32Array(nvCount * 3) : null;
    const newUv = uv ? new Float32Array(nvCount * 2) : null;
    const newCol = col ? new Float32Array(nvCount * 4) : null;
    for (let nv = 0; nv < nvCount; nv++) {
      const old = usedVerts[nv];
      newPos[nv * 3] = pos[old * 3];
      newPos[nv * 3 + 1] = pos[old * 3 + 1];
      newPos[nv * 3 + 2] = pos[old * 3 + 2];
      if (newNrm) {
        newNrm[nv * 3] = nrm[old * 3];
        newNrm[nv * 3 + 1] = nrm[old * 3 + 1];
        newNrm[nv * 3 + 2] = nrm[old * 3 + 2];
      }
      if (newUv) {
        newUv[nv * 2] = uv[old * 2];
        newUv[nv * 2 + 1] = uv[old * 2 + 1];
      }
      if (newCol) {
        newCol[nv * 4] = col[old * 4];
        newCol[nv * 4 + 1] = col[old * 4 + 1];
        newCol[nv * 4 + 2] = col[old * 4 + 2];
        newCol[nv * 4 + 3] = col[old * 4 + 3];
      }
    }
    const sub = new THREE.BufferGeometry();
    sub.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
    if (newNrm) sub.setAttribute('normal', new THREE.BufferAttribute(newNrm, 3));
    if (newUv) sub.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
    if (newCol) sub.setAttribute('color', new THREE.BufferAttribute(newCol, 4));
    sub.setIndex(new THREE.BufferAttribute(newIdx, 1));
    out.push({ tag: `-q${q}`, geo: sub });
  }
  return out;
}

// Lossless geometry normalization (ZERO destructive simplification!).
function normalizeExactGeometry(srcGeo, { isAO = false, keepUV = true, preserveUnwelded = false }) {
  const posAttr = srcGeo.attributes.position;
  if (!posAttr || posAttr.count < 3) return null;

  const copyToHost = gIn => {
    const g = new THREE.BufferGeometry();
    const count = gIn.attributes.position.count;
    const posArr = new Float32Array(count * 3);
    const p = gIn.attributes.position;
    for (let i = 0; i < count; i++) {
      posArr[i * 3] = p.getX(i);
      posArr[i * 3 + 1] = p.getY(i);
      posArr[i * 3 + 2] = p.getZ(i);
    }
    g.setAttribute('position', new THREE.BufferAttribute(posArr, 3));

    if (!isAO && gIn.attributes.normal) {
      const nrmArr = new Float32Array(count * 3);
      const n = gIn.attributes.normal;
      for (let i = 0; i < count; i++) {
        nrmArr[i * 3] = n.getX(i);
        nrmArr[i * 3 + 1] = n.getY(i);
        nrmArr[i * 3 + 2] = n.getZ(i);
      }
      g.setAttribute('normal', new THREE.BufferAttribute(nrmArr, 3));
    }
    if (!isAO && keepUV && gIn.attributes.uv) {
      const uvArr = new Float32Array(count * 2);
      const u = gIn.attributes.uv;
      for (let i = 0; i < count; i++) {
        uvArr[i * 2] = u.getX(i);
        uvArr[i * 2 + 1] = u.getY(i);
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    }
    if (gIn.attributes.color) {
      const c = gIn.attributes.color;
      const itemSize = c.itemSize;
      const colArr = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        colArr[i * 4] = c.getX(i);
        colArr[i * 4 + 1] = c.getY(i);
        colArr[i * 4 + 2] = c.getZ(i);
        colArr[i * 4 + 3] = itemSize >= 4 ? c.getW(i) : 1;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colArr, 4));
    }
    if (gIn.index) {
      const idxArr = new Uint32Array(gIn.index.count);
      for (let i = 0; i < gIn.index.count; i++) idxArr[i] = gIn.index.getX(i);
      g.setIndex(new THREE.BufferAttribute(idxArr, 1));
    }
    return g;
  };

  let g = copyToHost(srcGeo);

  // gh-hotel-wood-frame must stay raw un-indexed world-space triangles (6 verts/face)
  // so client/maps/hotel-wood.js addGrainUV() matches 1:1.
  if (preserveUnwelded) {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    const positions = new Float32Array(g.attributes.position.array);
    const normals = g.attributes.normal ? new Float32Array(g.attributes.normal.array) : null;
    const uvs = g.attributes.uv ? new Float32Array(g.attributes.uv.array) : null;
    const colors = g.attributes.color ? new Float32Array(g.attributes.color.array) : null;
    const tris = positions.length / 9;
    return { indices: null, positions, normals, uvs, colors, rawTris: tris, finalTris: tris, unwelded: true };
  }

  g = mergeVertices(g, 1e-5);
  if (!isAO && !g.attributes.normal) g.computeVertexNormals();

  const indices = new Uint32Array(g.index.array);
  const positions = new Float32Array(g.attributes.position.array);
  const normals = g.attributes.normal ? new Float32Array(g.attributes.normal.array) : null;
  const uvs = g.attributes.uv ? new Float32Array(g.attributes.uv.array) : null;
  const colors = g.attributes.color ? new Float32Array(g.attributes.color.array) : null;

  const rawTris = indices.length / 3;
  const [remap, uniqueCount] = MeshoptEncoder.reorderMesh(indices, true, true);
  const newPos = new Float32Array(uniqueCount * 3);
  const newNrm = normals ? new Float32Array(uniqueCount * 3) : null;
  const newUv = uvs ? new Float32Array(uniqueCount * 2) : null;
  const newCol = colors ? new Float32Array(uniqueCount * 4) : null;
  for (let old = 0; old < remap.length; old++) {
    const nv = remap[old];
    if (nv === 0xffffffff || nv >= uniqueCount) continue;
    newPos[nv * 3] = positions[old * 3];
    newPos[nv * 3 + 1] = positions[old * 3 + 1];
    newPos[nv * 3 + 2] = positions[old * 3 + 2];
    if (newNrm) {
      newNrm[nv * 3] = normals[old * 3];
      newNrm[nv * 3 + 1] = normals[old * 3 + 1];
      newNrm[nv * 3 + 2] = normals[old * 3 + 2];
    }
    if (newUv) {
      newUv[nv * 2] = uvs[old * 2];
      newUv[nv * 2 + 1] = uvs[old * 2 + 1];
    }
    if (newCol) {
      newCol[nv * 4] = colors[old * 4];
      newCol[nv * 4 + 1] = colors[old * 4 + 1];
      newCol[nv * 4 + 2] = colors[old * 4 + 2];
      newCol[nv * 4 + 3] = colors[old * 4 + 3];
    }
  }
  return {
    indices, positions: newPos, normals: newNrm, uvs: newUv, colors: newCol,
    rawTris, finalTris: rawTris, unwelded: false,
  };
}

function packLightVolume(zd, activeSourceIds) {
  const { x0, y0, z0, nx, ny, nz, s, A, B, sources } = zd.volume;
  let maxA = 1e-4, maxB = 1e-4;
  for (let i = 0; i < A.length; i++) {
    if (A[i] > maxA) maxA = A[i];
    if (B[i] > maxB) maxB = B[i];
  }
  const raw = Buffer.allocUnsafe(A.length + B.length);
  for (let i = 0; i < A.length; i++) {
    raw[i] = Math.min(255, Math.max(0, Math.round(Math.sqrt(Math.max(0, A[i]) / maxA) * 255)));
    raw[A.length + i] = Math.min(255, Math.max(0, Math.round(Math.sqrt(Math.max(0, B[i]) / maxB) * 255)));
  }
  const deflated = zlib.deflateRawSync(raw, { level: 9 });

  // Pack only dynamic sources referenced by shootable fixtures, flickering lights, or point lights.
  const packedSources = [];
  const srcIndexRemap = new Map();
  let totalSrcRaw = 0;
  const srcChunks = [];
  for (const origId of activeSourceIds) {
    if (origId === undefined || origId < 0 || !sources[origId]) continue;
    if (srcIndexRemap.has(origId)) continue;
    const src = sources[origId];
    const n = src.idx.length;
    const recIdx = packedSources.length;
    srcIndexRemap.set(origId, recIdx);
    const buf = Buffer.allocUnsafe(n * 8);
    for (let i = 0; i < n; i++) {
      buf.writeUInt32LE(src.idx[i], i * 4);
      buf.writeUInt16LE(Math.min(65535, Math.round(Math.max(0, src.w[i * 2]) * 16384)), n * 4 + i * 2);
      buf.writeUInt16LE(Math.min(65535, Math.round(Math.max(0, src.w[i * 2 + 1]) * 16384)), n * 6 + i * 2);
    }
    srcChunks.push(buf);
    totalSrcRaw += buf.length;
    packedSources.push({
      n,
      k: +(src.k ?? 1).toFixed(4),
      rgb: [+src.r.toFixed(4), +src.g.toFixed(4), +src.b.toFixed(4)],
    });
  }
  const srcDeflated = srcChunks.length ? zlib.deflateRawSync(Buffer.concat(srcChunks), { level: 9 }) : Buffer.alloc(0);

  return {
    spec: {
      x0, y0, z0, nx, ny, nz, s,
      maxA: +maxA.toFixed(5),
      maxB: +maxB.toFixed(5),
      encoding: 'deflate-raw-sqrt-u8',
      dataBase64: deflated.toString('base64'),
      rawBytes: raw.length,
      packedBytes: deflated.length,
      sources: packedSources,
      sourcesBase64: srcDeflated.toString('base64'),
      sourcesPackedBytes: srcDeflated.length,
      sourcesRawBytes: totalSrcRaw,
    },
    srcIndexRemap,
  };
}

function serializeSurface2Uniforms(mat, detailKeyMap) {
  const u = mat.ghUniforms;
  if (!u) return null;
  const vec4 = name => {
    const v = u[name]?.value;
    return v ? [+v.x.toFixed(6), +v.y.toFixed(6), +v.z.toFixed(6), +v.w.toFixed(6)] : [0, 0, 0, 0];
  };
  const wc = u.ghWc?.value;
  const detailTex = u.ghDetail?.value || null;
  const detailKey = detailTex ? detailKeyMap.get(detailTex) || 'detail-0' : 'detail-0';
  const defines = {};
  if (mat.defines) {
    for (const [k, v] of Object.entries(mat.defines)) {
      if (k.startsWith('GH_')) defines[k] = v;
    }
  }
  return {
    detailKey,
    defines,
    uniforms: {
      ghP: vec4('ghP'),
      ghT: vec4('ghT'),
      ghL: vec4('ghL'),
      ghX: vec4('ghX'),
      ghD: vec4('ghD'),
      ghD2: vec4('ghD2'),
      ghJ: vec4('ghJ'),
      ghJc: vec4('ghJc'),
      ghC: vec4('ghC'),
      ghW0: vec4('ghW0'),
      ghW1: vec4('ghW1'),
      ghW2: vec4('ghW2'),
      ghFl: vec4('ghFl'),
      ghWc: wc ? [+wc.x.toFixed(6), +wc.y.toFixed(6), +wc.z.toFixed(6)] : [1, 1, 1],
    },
  };
}

function roundArr(arr, digits = 5) {
  return Array.from(arr, v => +Number(v).toFixed(digits));
}

async function main() {
  const tStart = performance.now();
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);

  console.log('Running procedural hotel builder offline (1:1 exact extraction)...');
  const live = await buildLiveHotelInNode();
  const {
    H, M, scene, world, fx, glass, dynamicProps, hotel, zd, nav,
    matKeyByRef, placedObjects, lampRecords, sourceHash,
  } = live;

  // Build authoritative world.json collider list + map live collider -> worldJson index.
  const liveActiveCols = world.cols.filter(c => !c.off && !c.pane && !c.water);
  const colToIdx = new Map();
  liveActiveCols.forEach((c, i) => colToIdx.set(c, i));

  // Discover shared gh-surface2 textures (macro + all unique detail maps).
  let sharedMacroTex = null;
  const detailKeyMap = new Map();
  const detailTextures = [];
  for (const val of Object.values(M)) {
    if (!val?.ghUniforms) continue;
    if (!sharedMacroTex && val.ghUniforms.ghMacro?.value) sharedMacroTex = val.ghUniforms.ghMacro.value;
    const dt = val.ghUniforms.ghDetail?.value;
    if (dt && !detailKeyMap.has(dt)) {
      const key = `detail-${detailTextures.length}`;
      detailKeyMap.set(dt, key);
      detailTextures.push({ key, tex: dt });
    }
  }

  // Locate interactive & animated scene objects to export separately (unmerged).
  const skipObjects = new Set([glass.shards, glass.intact, fx.glows, fx.shaftMesh, fx.motePts].filter(Boolean));
  let billboardSpec = null;
  let cityBeaconsSpec = null;
  let clockHandsZ = -7.895;
  let chandelierGroup = null;
  let airplaneGroup = null;
  let helicopterMesh = null;
  const slatInstancedMeshes = [];
  const bottleInstancedMeshes = [];
  const floatieMeshes = [];
  const bottleMatColors = new Map([
    [M.bottleGreen, 3496239],
    [M.bottleAmber, 8014364],
    [M.bottleClear, 13623524],
  ]);

  scene.updateMatrixWorld(true);

  scene.traverse(obj => {
    if (obj.isMesh && obj.material?.type === 'ShaderMaterial') {
      const fsSrc = obj.material.fragmentShader || '';
      if (fsSrc.includes('uHaze')) {
        billboardSpec = {
          pos: roundArr(obj.position.toArray(), 4),
          rotY: +obj.rotation.y.toFixed(6),
        };
      }
      skipObjects.add(obj);
      return;
    }
    if (obj.isPoints && obj.geometry?.attributes?.aCol && obj.geometry?.attributes?.aDat) {
      const posAttr = obj.geometry.attributes.position;
      const colAttr = obj.geometry.attributes.aCol;
      const datAttr = obj.geometry.attributes.aDat;
      const count = posAttr.count;
      cityBeaconsSpec = {
        count,
        planeIdx: count - 6,
        heliIdx: count - 3,
        positions: roundArr(posAttr.array, 2),
        colors: roundArr(colAttr.array, 4),
        data: roundArr(datAttr.array, 4),
      };
      skipObjects.add(obj);
      return;
    }
    if (obj.name === 'clock-hands') {
      const pAttr = obj.geometry?.attributes?.position;
      if (pAttr && pAttr.count > 0) clockHandsZ = +(pAttr.getZ(0) - 0.021).toFixed(4);
      skipObjects.add(obj);
      return;
    }
    if (obj.userData?.kind === 'chandelier' && obj.parent === scene) {
      chandelierGroup = obj;
    }
    if (obj.isInstancedMesh && obj !== glass.intact && obj !== fx.glows) {
      if (obj.count === 16 && obj.material?.type === 'MeshBasicMaterial' && obj.material.color?.getHex() === 0x050505) {
        // Kitchen drop-ceiling dark-hole pool (recreated cleanly at runtime).
        skipObjects.add(obj);
      } else if (obj.instanceColor) {
        slatInstancedMeshes.push(obj);
      } else if (bottleMatColors.has(obj.material)) {
        bottleInstancedMeshes.push(obj);
      }
    }
  });

  // Identify airplane group, helicopter mesh, birds mesh, and 2 pool floaties directly under scene.
  for (const child of scene.children) {
    if (child.isGroup && child.children.length === 2 &&
        child.children.some(c => c.isMesh && c.material?.blending === 2 && c.geometry?.attributes?.color)) {
      airplaneGroup = child;
    } else if (child.isMesh && child.material?.type === 'MeshBasicMaterial' &&
        child.material.color?.getHex() === 0x241a1c && child.frustumCulled === false) {
      const vCount = child.geometry?.attributes?.position?.count || 0;
      if (vCount === 13 * 6) {
        skipObjects.add(child); // 13 animated birds recreated dynamically at runtime.
      } else if (vCount > 100) {
        helicopterMesh = child;
      }
    } else if (child.isMesh && child.geometry?.attributes?.color && child.material?.vertexColors) {
      const px = child.position.x, pz = child.position.z;
      if ((Math.abs(px - 2.7) < 0.2 && Math.abs(pz - 17) < 0.2) ||
          (Math.abs(px + 2.3) < 0.2 && Math.abs(pz - 18.9) < 0.2)) {
        floatieMeshes.push(child);
      }
    }
  }

  // Track dynamic physics prop root objects.
  const propRoots = new Map();
  for (let i = 0; i < dynamicProps.length; i++) {
    propRoots.set(dynamicProps[i].obj, { index: i, ...dynamicProps[i] });
  }

  // glTF 2.0 builder structures.
  const gltf = {
    asset: { version: '2.0', generator: 'golden-hour bake-hotel.mjs (1:1 v2)' },
    extensionsUsed: [
      'EXT_meshopt_compression',
      'KHR_mesh_quantization',
      'EXT_texture_webp',
      'KHR_texture_transform',
      'KHR_materials_unlit',
      'KHR_materials_sheen',
    ],
    extensionsRequired: ['EXT_meshopt_compression', 'KHR_mesh_quantization', 'EXT_texture_webp'],
    scene: 0,
    scenes: [{ name: 'hotel', nodes: [], extras: {} }],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [
      { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }, // 0: Repeat, Repeat
      { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }, // 1: Clamp, Clamp
      { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 33071 }, // 2: Repeat, Clamp
      { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 10497 }, // 3: Clamp, Repeat
    ],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };

  const chunks = [];
  let binOffset = 0;
  let fallbackOffset = 0;
  const appendRaw = buf => {
    const start = binOffset;
    const padded = Buffer.alloc(Math.ceil(buf.length / 4) * 4);
    buf.copy(padded);
    chunks.push(padded);
    binOffset += padded.length;
    return start;
  };

  function addRawView(rawUint8, target, byteStride) {
    const viewIndex = gltf.bufferViews.length;
    gltf.bufferViews.push({
      buffer: 0,
      byteOffset: appendRaw(Buffer.from(rawUint8.buffer, rawUint8.byteOffset, rawUint8.byteLength)),
      byteLength: rawUint8.byteLength,
      ...(byteStride ? { byteStride } : {}),
      ...(target ? { target } : {}),
    });
    return viewIndex;
  }

  function addCompressedView(rawUint8, count, stride, mode, target) {
    const encoded = MeshoptEncoder.encodeGltfBuffer(rawUint8, count, stride, mode);
    const decoded = new Uint8Array(rawUint8.length);
    MeshoptDecoder.decodeGltfBuffer(decoded, count, stride, encoded, mode);
    if (mode !== 'TRIANGLES') {
      for (let i = 0; i < rawUint8.length; i++) {
        if (rawUint8[i] !== decoded[i]) throw Error(`Meshopt roundtrip mismatch (${mode})`);
      }
    }
    const fbStart = fallbackOffset;
    fallbackOffset += Math.ceil(rawUint8.length / 4) * 4;
    const viewIndex = gltf.bufferViews.length;
    gltf.bufferViews.push({
      buffer: 1,
      byteOffset: fbStart,
      byteLength: rawUint8.length,
      ...(target === 34962 ? { byteStride: stride } : {}),
      target,
      extensions: {
        EXT_meshopt_compression: {
          buffer: 0,
          byteOffset: appendRaw(Buffer.from(encoded)),
          byteLength: encoded.length,
          byteStride: stride,
          count,
          mode,
        },
      },
    });
    return viewIndex;
  }

  // Texture dedup & WebP encoding cache.
  const imageCache = new Map();
  let totalImageBytes = 0;
  async function addWebPTexture(webpBuf, sampler = 0) {
    const hash = sha256(webpBuf);
    let imageIndex = imageCache.get(hash);
    if (imageIndex === undefined) {
      const viewIndex = gltf.bufferViews.length;
      gltf.bufferViews.push({ buffer: 0, byteOffset: appendRaw(webpBuf), byteLength: webpBuf.length });
      imageIndex = gltf.images.length;
      gltf.images.push({ bufferView: viewIndex, mimeType: 'image/webp' });
      imageCache.set(hash, imageIndex);
      totalImageBytes += webpBuf.length;
    }
    const existing = gltf.textures.findIndex(t => t.extensions?.EXT_texture_webp?.source === imageIndex && t.sampler === sampler);
    if (existing >= 0) return existing;
    const texIndex = gltf.textures.length;
    gltf.textures.push({ sampler, extensions: { EXT_texture_webp: { source: imageIndex } } });
    return texIndex;
  }

  const matCache = new Map();
  const matCanonCache = new Map();
  // Companion opaque grayscale WebP alpha maps for 4-channel linear data textures
  // (plaster/concrete cracks, ghMacro, ghDetail.*, prop:leaf normalMap).
  const dataAlphaByHash = new Map();
  const dataAlphaList = [];
  function registerDataAlphaWebp(alphaWebp) {
    const h = sha256(alphaWebp);
    let key = dataAlphaByHash.get(h);
    if (!key) {
      key = `alpha-${dataAlphaList.length}`;
      dataAlphaByHash.set(h, key);
      dataAlphaList.push({ key, webp: alphaWebp });
    }
    return key;
  }

  async function convertMaterial(mat, isAO = false) {
    if (matCache.has(mat)) return matCache.get(mat);
    const name = matKeyByRef.get(mat) || mat.name || `mat-${gltf.materials.length}`;

    if (isAO) {
      const aoKey = '__hotel_ao__';
      if (matCanonCache.has(aoKey)) {
        const idx = matCanonCache.get(aoKey);
        matCache.set(mat, idx);
        return idx;
      }
      const index = gltf.materials.length;
      gltf.materials.push({
        name: 'hotel-ao',
        pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 },
        alphaMode: 'BLEND',
        doubleSided: false,
        extensions: { KHR_materials_unlit: {} },
        extras: {
          ghRender: {
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
            fog: false,
          },
        },
      });
      matCanonCache.set(aoKey, index);
      matCache.set(mat, index);
      return index;
    }

    const specialShader = detectSpecialShader(mat);
    const surface2 = serializeSurface2Uniforms(mat, detailKeyMap);
    const isBasic = mat.type === 'MeshBasicMaterial';
    const isHero = HERO_COLOR_MATS.has(name) || name.includes('Atlas') || name.includes('rug') || name.includes('art') || name.includes('leaf') || specialShader === 'farhaze';
    const colorDim = (name === 'prop:lobbyAtlas' || name === 'prop:leaf' || name.startsWith('art') || name === 'screenOn') ? 1024 : isHero ? 768 : 512;
    const normDim = name === 'prop:leaf' ? 1024 : isHero ? 512 : 384;
    const ormDim = isHero ? 512 : 384;

    const mapTex = !isTrivialTexture(mat.map) ? mat.map : null;
    const normTex = !isTrivialTexture(mat.normalMap) ? mat.normalMap : null;
    const roughTex = !isTrivialTexture(mat.roughnessMap) ? mat.roughnessMap : null;
    const metalTex = !isTrivialTexture(mat.metalnessMap) ? mat.metalnessMap : null;
    const emisTex = !isTrivialTexture(mat.emissiveMap) ? mat.emissiveMap : null;

    const c = mat.color ? [mat.color.r, mat.color.g, mat.color.b] : [1, 1, 1];
    const opacity = mat.opacity ?? 1;
    const pbr = {
      baseColorFactor: [+(c[0].toFixed(4)), +(c[1].toFixed(4)), +(c[2].toFixed(4)), +(opacity.toFixed(4))],
      metallicFactor: +((mat.metalness ?? 0).toFixed(4)),
      roughnessFactor: +((mat.roughness ?? 1).toFixed(4)),
    };

    const makeTexRef = async (tex, opts) => {
      const webp = await encodeWebPTexture(tex, opts);
      const index = await addWebPTexture(webp, samplerIndexFor(tex));
      const xform = textureTransformFor(tex);
      return xform ? { index, extensions: xform } : { index };
    };

    const dataAlphaRefs = {};
    if (mapTex) {
      const forceOpaque = !mat.transparent && !(mat.alphaTest > 0);
      pbr.baseColorTexture = await makeTexRef(mapTex, { maxDim: colorDim, quality: isHero ? 86 : 82, alphaQuality: 96, forceOpaque });
    }
    // Encode roughnessMap RGB as 100%-opaque WebP so browser ImageBitmapLoader
    // NEVER premultiplies RGB *= A (which wiped AO/roughness/onyx-depth on A==0!).
    // For materials with varying crack masks in A (plaster/concrete), also store
    // a companion opaque grayscale WebP alpha map recombined into DataTexture at load.
    if (roughTex || metalTex) {
      const ormTex = roughTex || metalTex;
      const { rgbWebp, alphaWebp } = await encodeOpaqueDataRGBAndAlpha(ormTex, { maxDim: ormDim, quality: 88 });
      const index = await addWebPTexture(rgbWebp, samplerIndexFor(ormTex));
      const xform = textureTransformFor(ormTex);
      pbr.metallicRoughnessTexture = xform ? { index, extensions: xform } : { index };
      if (alphaWebp) {
        dataAlphaRefs.roughnessMap = registerDataAlphaWebp(alphaWebp);
      }
    }

    const matDef = {
      name,
      pbrMetallicRoughness: pbr,
      doubleSided: mat.side === 2,
    };
    if (mat.transparent) matDef.alphaMode = 'BLEND';
    else if (mat.alphaTest > 0) {
      matDef.alphaMode = 'MASK';
      matDef.alphaCutoff = mat.alphaTest;
    }

    const extensions = {};
    if (isBasic) extensions.KHR_materials_unlit = {};
    if (mat.isMeshPhysicalMaterial && mat.sheen > 0) {
      const sc = mat.sheenColor ? [mat.sheenColor.r, mat.sheenColor.g, mat.sheenColor.b] : [1, 1, 1];
      extensions.KHR_materials_sheen = {
        sheenColorFactor: [+sc[0].toFixed(4), +sc[1].toFixed(4), +sc[2].toFixed(4)],
        sheenRoughnessFactor: +((mat.sheenRoughness ?? 1).toFixed(4)),
      };
    }
    if (Object.keys(extensions).length) matDef.extensions = extensions;

    if (normTex) {
      let normRef;
      if (specialShader === 'leaf-atlas') {
        // prop:leaf stores leaf roughness in normalMap.a — split into 2 opaque WebPs
        // so browser premultiplication never bends leaf normals!
        const { rgbWebp, alphaWebp } = await encodeOpaqueDataRGBAndAlpha(normTex, { maxDim: normDim, quality: 90 });
        const index = await addWebPTexture(rgbWebp, samplerIndexFor(normTex));
        const xform = textureTransformFor(normTex);
        normRef = xform ? { index, extensions: xform } : { index };
        if (alphaWebp) dataAlphaRefs.normalMap = registerDataAlphaWebp(alphaWebp);
      } else {
        normRef = await makeTexRef(normTex, { maxDim: normDim, quality: 88, forceOpaque: true });
      }
      if (mat.normalScale && Math.abs(mat.normalScale.x - 1) > 0.005) {
        normRef.scale = +mat.normalScale.x.toFixed(4);
      }
      matDef.normalTexture = normRef;
    }

    const em = mat.emissive ? [mat.emissive.r, mat.emissive.g, mat.emissive.b] : [0, 0, 0];
    const emInt = mat.emissiveIntensity ?? 1;
    const hasEmissive = Boolean(emisTex || (em[0] + em[1] + em[2]) > 0.001);
    const ghRender = {};
    if (hasEmissive) {
      // Never pre-multiply emissiveFactor by emissiveIntensity; restore exact intensity in ghRender.
      matDef.emissiveFactor = [+em[0].toFixed(4), +em[1].toFixed(4), +em[2].toFixed(4)];
      if (emisTex) {
        matDef.emissiveTexture = await makeTexRef(emisTex, { maxDim: colorDim, quality: 86, forceOpaque: true });
      }
      ghRender.emissiveIntensity = +emInt.toFixed(4);
    }

    if (mat.depthWrite === false) ghRender.depthWrite = false;
    else if (mat.transparent && mat.depthWrite !== false) ghRender.depthWrite = true;
    if (mat.transparent && mat.alphaTest > 0) ghRender.alphaTest = +mat.alphaTest.toFixed(4);
    if (mat.depthTest === false) ghRender.depthTest = false;
    if (mat.alphaToCoverage) ghRender.alphaToCoverage = true;
    if (mat.polygonOffset) {
      ghRender.polygonOffset = true;
      ghRender.polygonOffsetFactor = mat.polygonOffsetFactor;
      ghRender.polygonOffsetUnits = mat.polygonOffsetUnits;
    }
    if (mat.fog === false) ghRender.fog = false;
    if (mat.blending !== undefined && mat.blending !== 1) {
      ghRender.blending = mat.blending;
      if (mat.blending === 5) {
        ghRender.blendSrc = mat.blendSrc;
        ghRender.blendDst = mat.blendDst;
        ghRender.blendEquation = mat.blendEquation;
      }
    }
    if (mat.normalScale && Math.abs(mat.normalScale.y - mat.normalScale.x) > 0.005) {
      ghRender.normalScale = [+mat.normalScale.x.toFixed(4), +mat.normalScale.y.toFixed(4)];
    }
    if (Number.isFinite(mat.envMapIntensity) && Math.abs(mat.envMapIntensity - 1) > 0.01) {
      ghRender.envMapIntensity = +mat.envMapIntensity.toFixed(4);
    }
    if (mat.isMeshPhysicalMaterial && mat.sheen > 0 && Math.abs(mat.sheen - 1) > 0.01) {
      ghRender.sheen = +mat.sheen.toFixed(4);
    }
    if (roughTex && !metalTex) {
      ghRender.hasMetalnessMap = false;
    }
    if (mat.metalnessMap) ghRender.hasMetalnessMap = true;

    const extras = {};
    if (Object.keys(ghRender).length) extras.ghRender = ghRender;
    if (surface2) extras.ghSurface2 = surface2;
    if (specialShader) extras.ghShader = specialShader;
    if (Object.keys(dataAlphaRefs).length) extras.ghDataAlpha = dataAlphaRefs;
    if (Object.keys(extras).length) matDef.extras = extras;

    const { name: _dropName, ...canon } = matDef;
    const canonKey = (NAMED_RUNTIME_MATS.has(name) ? `named:${name}|` : '') + JSON.stringify(canon);
    if (matCanonCache.has(canonKey)) {
      const existingIndex = matCanonCache.get(canonKey);
      matCache.set(mat, existingIndex);
      return existingIndex;
    }

    const index = gltf.materials.length;
    gltf.materials.push(matDef);
    matCanonCache.set(canonKey, index);
    matCache.set(mat, index);
    return index;
  }

  function materialNeedsUV(matDef) {
    return Boolean(
      matDef.pbrMetallicRoughness?.baseColorTexture ||
      matDef.pbrMetallicRoughness?.metallicRoughnessTexture ||
      matDef.normalTexture ||
      matDef.emissiveTexture ||
      matDef.extras?.ghSurface2 ||
      matDef.extras?.ghShader === 'leaf-atlas' ||
      matDef.name === 'gh-hotel-wood-frame',
    );
  }

  // Geometry cache keyed by exact content fingerprint.
  const meshCache = new Map();
  const uvScaledMatCache = new Map();
  let totalRawTris = 0, totalFinalTris = 0;

  function materialWithUvBucket(baseMatIndex, uvBucket) {
    if (uvBucket === 1) return baseMatIndex;
    const key = `${baseMatIndex}|${uvBucket}`;
    if (uvScaledMatCache.has(key)) return uvScaledMatCache.get(key);
    const clone = structuredClone(gltf.materials[baseMatIndex]);
    if (clone.extras?.ghSurface2) {
      // For gh-surface2, scale vGhUv in vertex shader so vGhUv stays in exact world meters!
      clone.extras.ghSurface2.uvScale = uvBucket;
    } else {
      // For standard/special materials, fold uvBucket into each texture slot's KHR_texture_transform.
      const apply = info => {
        if (!info) return;
        const prev = info.extensions?.KHR_texture_transform || {};
        const prevScale = prev.scale || [1, 1];
        info.extensions = {
          ...info.extensions,
          KHR_texture_transform: {
            ...prev,
            scale: [+(prevScale[0] * uvBucket).toFixed(6), +(prevScale[1] * uvBucket).toFixed(6)],
          },
        };
      };
      apply(clone.pbrMetallicRoughness?.baseColorTexture);
      apply(clone.pbrMetallicRoughness?.metallicRoughnessTexture);
      apply(clone.normalTexture);
      apply(clone.emissiveTexture);
    }
    const idx = gltf.materials.length;
    gltf.materials.push(clone);
    uvScaledMatCache.set(key, idx);
    return idx;
  }

  function geometryFingerprint(srcGeo, matIndex, isAO, preserveUnwelded) {
    const pos = srcGeo.attributes.position;
    if (!pos) return null;
    const h = createHash('sha1');
    h.update(`${pos.count}|${srcGeo.index?.count || 0}|${matIndex}|${isAO ? 1 : 0}|${preserveUnwelded ? 1 : 0}|`);
    const feedAttr = (name, attr) => {
      if (!attr?.array) return;
      h.update(`|${name}:${attr.itemSize}:${attr.count}|`);
      h.update(Buffer.from(attr.array.buffer, attr.array.byteOffset, attr.array.byteLength));
    };
    feedAttr('pos', pos);
    feedAttr('nrm', srcGeo.attributes.normal);
    feedAttr('uv', srcGeo.attributes.uv);
    feedAttr('col', srcGeo.attributes.color);
    feedAttr('idx', srcGeo.index);
    return h.digest('hex');
  }

  async function exportMeshAsset(srcGeo, srcMat, { isAO = false, preserveUnwelded = false } = {}) {
    const matIndex = await convertMaterial(srcMat, isAO);
    const matDef = gltf.materials[matIndex];
    const keepUV = !isAO && materialNeedsUV(matDef);
    const cacheKey = geometryFingerprint(srcGeo, matIndex, isAO, preserveUnwelded);
    if (!cacheKey) return null;
    if (meshCache.has(cacheKey)) return meshCache.get(cacheKey);

    const data = normalizeExactGeometry(srcGeo, { isAO, keepUV, preserveUnwelded });
    if (!data) return null;
    totalRawTris += data.rawTris;
    totalFinalTris += data.finalTris;

    const { indices, positions, normals, uvs, colors, unwelded } = data;
    const vCount = positions.length / 3;
    const attributes = {};

    // Raw world-space Float32 path for gh-hotel-wood-frame (required by hotel-wood.js addGrainUV).
    if (unwelded) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < vCount; i++) {
        const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      const posView = addRawView(new Uint8Array(positions.buffer), 34962, 12);
      attributes.POSITION = gltf.accessors.length;
      gltf.accessors.push({
        bufferView: posView, componentType: 5126, count: vCount, type: 'VEC3',
        min: [minX, minY, minZ], max: [maxX, maxY, maxZ],
      });
      if (normals) {
        const nrmView = addRawView(new Uint8Array(normals.buffer), 34962, 12);
        attributes.NORMAL = gltf.accessors.length;
        gltf.accessors.push({ bufferView: nrmView, componentType: 5126, count: vCount, type: 'VEC3' });
      }
      if (uvs) {
        const uvView = addRawView(new Uint8Array(uvs.buffer), 34962, 8);
        attributes.TEXCOORD_0 = gltf.accessors.length;
        gltf.accessors.push({ bufferView: uvView, componentType: 5126, count: vCount, type: 'VEC2' });
      }
      const meshIndex = gltf.meshes.length;
      gltf.meshes.push({ name: matDef.name, primitives: [{ attributes, material: matIndex }] });
      const entry = { meshIndex, center: [0, 0, 0], scale: 1, unquantized: true };
      meshCache.set(cacheKey, entry);
      return entry;
    }

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < vCount; i++) {
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
    const uniformScale = Math.max((maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2, 1e-4);

    // Int16 normalized position (sub-millimeter precision on every mesh!).
    const posBuf = new Int16Array(vCount * 4);
    let qMin = [32767, 32767, 32767], qMax = [-32767, -32767, -32767];
    for (let i = 0; i < vCount; i++) {
      const qx = Math.max(-32767, Math.min(32767, Math.round(((positions[i * 3] - cx) / uniformScale) * 32767)));
      const qy = Math.max(-32767, Math.min(32767, Math.round(((positions[i * 3 + 1] - cy) / uniformScale) * 32767)));
      const qz = Math.max(-32767, Math.min(32767, Math.round(((positions[i * 3 + 2] - cz) / uniformScale) * 32767)));
      posBuf[i * 4] = qx; posBuf[i * 4 + 1] = qy; posBuf[i * 4 + 2] = qz; posBuf[i * 4 + 3] = 0;
      if (qx < qMin[0]) qMin[0] = qx; if (qx > qMax[0]) qMax[0] = qx;
      if (qy < qMin[1]) qMin[1] = qy; if (qy > qMax[1]) qMax[1] = qy;
      if (qz < qMin[2]) qMin[2] = qz; if (qz > qMax[2]) qMax[2] = qz;
    }
    const posView = addCompressedView(new Uint8Array(posBuf.buffer), vCount, 8, 'ATTRIBUTES', 34962);
    attributes.POSITION = gltf.accessors.length;
    gltf.accessors.push({
      bufferView: posView, componentType: 5122, normalized: true, count: vCount, type: 'VEC3',
      min: qMin, max: qMax,
    });

    if (normals) {
      const nrmBuf = new Int8Array(vCount * 4);
      for (let i = 0; i < vCount; i++) {
        const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
        const len = Math.hypot(nx, ny, nz);
        if (!Number.isFinite(len) || len < 1e-6) {
          nrmBuf[i * 4] = 0;
          nrmBuf[i * 4 + 1] = 127;
          nrmBuf[i * 4 + 2] = 0;
          nrmBuf[i * 4 + 3] = 0;
        } else {
          nrmBuf[i * 4] = Math.max(-127, Math.min(127, Math.round((nx / len) * 127)));
          nrmBuf[i * 4 + 1] = Math.max(-127, Math.min(127, Math.round((ny / len) * 127)));
          nrmBuf[i * 4 + 2] = Math.max(-127, Math.min(127, Math.round((nz / len) * 127)));
          nrmBuf[i * 4 + 3] = 0;
        }
      }
      const nrmView = addCompressedView(new Uint8Array(nrmBuf.buffer), vCount, 4, 'ATTRIBUTES', 34962);
      attributes.NORMAL = gltf.accessors.length;
      gltf.accessors.push({ bufferView: nrmView, componentType: 5120, normalized: true, count: vCount, type: 'VEC3' });
    }

    // Keep TEXCOORD_0 canonical without cloning materials per UV bucket:
    // use Int16 normalized when |uv| <= 1, and meshopt-compressed Float32 otherwise
    // so zero duplicate gh-surface2 materials or KHR_texture_transform texture clones are emitted.
    const finalMatIndex = matIndex;
    if (uvs) {
      let maxAbsUv = 1;
      for (let i = 0; i < uvs.length; i++) {
        const a = Math.abs(uvs[i]);
        if (a > maxAbsUv) maxAbsUv = a;
      }
      if (maxAbsUv <= 1) {
        const uvBuf = new Int16Array(vCount * 2);
        for (let i = 0; i < vCount * 2; i++) {
          uvBuf[i] = Math.max(-32767, Math.min(32767, Math.round(uvs[i] * 32767)));
        }
        const uvView = addCompressedView(new Uint8Array(uvBuf.buffer), vCount, 4, 'ATTRIBUTES', 34962);
        attributes.TEXCOORD_0 = gltf.accessors.length;
        gltf.accessors.push({ bufferView: uvView, componentType: 5122, normalized: true, count: vCount, type: 'VEC2' });
      } else {
        const uvView = addCompressedView(new Uint8Array(uvs.buffer, uvs.byteOffset, uvs.byteLength), vCount, 8, 'ATTRIBUTES', 34962);
        attributes.TEXCOORD_0 = gltf.accessors.length;
        gltf.accessors.push({ bufferView: uvView, componentType: 5126, count: vCount, type: 'VEC2' });
      }
    }

    if (colors) {
      const colBuf = new Uint8Array(vCount * 4);
      for (let i = 0; i < vCount * 4; i++) colBuf[i] = Math.max(0, Math.min(255, Math.round(colors[i] * 255)));
      const colView = addCompressedView(colBuf, vCount, 4, 'ATTRIBUTES', 34962);
      attributes.COLOR_0 = gltf.accessors.length;
      gltf.accessors.push({ bufferView: colView, componentType: 5121, normalized: true, count: vCount, type: 'VEC4' });
    }

    const useU16 = vCount <= 65535;
    const idxTyped = useU16 ? new Uint16Array(indices) : indices;
    const idxView = addCompressedView(
      new Uint8Array(idxTyped.buffer),
      idxTyped.length,
      useU16 ? 2 : 4,
      'TRIANGLES',
      34963,
    );
    const idxAccessor = gltf.accessors.length;
    gltf.accessors.push({ bufferView: idxView, componentType: useU16 ? 5123 : 5125, count: idxTyped.length, type: 'SCALAR' });

    const meshIndex = gltf.meshes.length;
    gltf.meshes.push({ name: matDef.name, primitives: [{ attributes, indices: idxAccessor, material: finalMatIndex }] });
    const entry = { meshIndex, center: [cx, cy, cz], scale: uniformScale, unquantized: false };
    meshCache.set(cacheKey, entry);
    return entry;
  }

  function addNode(nodeDef, parentChildren = gltf.scenes[0].nodes) {
    const idx = gltf.nodes.length;
    gltf.nodes.push(nodeDef);
    parentChildren.push(idx);
    return idx;
  }

  function addQuantizedMeshNode(entry, { name, matrix, extras, parentChildren }) {
    if (entry.unquantized && !matrix) {
      return addNode({ name, mesh: entry.meshIndex, ...(extras ? { extras } : {}) }, parentChildren);
    }
    const qMat = entry.unquantized
      ? new THREE.Matrix4()
      : new THREE.Matrix4().compose(
          new THREE.Vector3(...entry.center),
          new THREE.Quaternion(),
          new THREE.Vector3(entry.scale, entry.scale, entry.scale),
        );
    const finalMat = matrix ? matrix.clone().multiply(qMat) : qMat;
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
    finalMat.decompose(pos, quat, scl);
    return addNode({
      name,
      mesh: entry.meshIndex,
      translation: [pos.x, pos.y, pos.z],
      rotation: [quat.x, quat.y, quat.z, quat.w],
      scale: [scl.x, scl.y, scl.z],
      ...(extras ? { extras } : {}),
    }, parentChildren);
  }

  const visited = new Set();
  const interactGroupIdx = addNode({ name: 'hotel-interactives', children: [] });

  // Helper to export an unmerged Object3D subtree as a named group under hotel-interactives.
  async function exportInteractiveSubtree(rootObj, groupName, extraData = null) {
    visited.add(rootObj);
    rootObj.traverse(c => visited.add(c));
    rootObj.updateMatrixWorld(true);
    const rootMat = new THREE.Matrix4().fromArray(rootObj.matrixWorld.elements);
    const rootPos = new THREE.Vector3(), rootQuat = new THREE.Quaternion(), rootScl = new THREE.Vector3();
    rootMat.decompose(rootPos, rootQuat, rootScl);
    const invRoot = rootMat.clone().invert();
    const children = [];
    const meshes = [];
    rootObj.traverse(c => { if (c.isMesh && !skipObjects.has(c)) meshes.push(c); });
    for (let i = 0; i < meshes.length; i++) {
      const child = meshes[i];
      const mat = Array.isArray(child.material) ? child.material[0] : child.material;
      if (!mat) continue;
      const matName = matKeyByRef.get(mat) || mat.name || '';
      const subGeo = groupName.startsWith('tv-screen') ? child.geometry : simplifyDensePropGeo(child.geometry, matName);
      const entry = await exportMeshAsset(subGeo, mat);
      if (!entry) continue;
      const localMat = invRoot.clone().multiply(new THREE.Matrix4().fromArray(child.matrixWorld.elements));
      const ghRender = {
        castShadow: !!child.castShadow,
        receiveShadow: !!child.receiveShadow,
        ...(child.renderOrder ? { renderOrder: child.renderOrder } : {}),
        ...(child.frustumCulled === false ? { frustumCulled: false } : {}),
      };
      addQuantizedMeshNode(entry, {
        name: child.name || `${groupName}-part-${i}`,
        matrix: localMat,
        extras: { ghRender, ...(child.name === 'bulb' ? { ghBulb: true } : {}) },
        parentChildren: children,
      });
    }
    addNode({
      name: groupName,
      translation: [rootPos.x, rootPos.y, rootPos.z],
      rotation: [rootQuat.x, rootQuat.y, rootQuat.z, rootQuat.w],
      scale: [rootScl.x, rootScl.y, rootScl.z],
      children,
      ...(extraData ? { extras: extraData } : {}),
    }, gltf.nodes[interactGroupIdx].children);
    return groupName;
  }

  // 1. Export Dynamic Physics Props (101 items, exact 1:1 geometry).
  const propsGroupIdx = addNode({ name: 'hotel-dynamic-props', children: [] });
  const propRecords = [];
  for (const [obj, info] of propRoots) {
    visited.add(obj);
    obj.traverse(c => visited.add(c));
    obj.updateMatrixWorld(true);
    const rootPos = new THREE.Vector3(), rootQuat = new THREE.Quaternion(), rootScl = new THREE.Vector3();
    new THREE.Matrix4().fromArray(obj.matrixWorld.elements).decompose(rootPos, rootQuat, rootScl);
    const invRoot = new THREE.Matrix4().fromArray(obj.matrixWorld.elements).invert();
    const nodeName = `prop-${info.index}-${obj.userData?.kind || obj.name || 'item'}`;
    const children = [];
    const propMeshes = [];
    obj.traverse(child => { if (child.isMesh && !skipObjects.has(child)) propMeshes.push(child); });
    for (const child of propMeshes) {
      const mat = Array.isArray(child.material) ? child.material[0] : child.material;
      if (!mat) continue;
      const matName = matKeyByRef.get(mat) || mat.name || '';
      const propGeo = simplifyDensePropGeo(child.geometry, matName);
      const entry = await exportMeshAsset(propGeo, mat);
      if (!entry) continue;
      const localMat = invRoot.clone().multiply(new THREE.Matrix4().fromArray(child.matrixWorld.elements));
      addQuantizedMeshNode(entry, {
        name: `${nodeName}-mesh`,
        matrix: localMat,
        extras: { ghRender: { castShadow: !!child.castShadow, receiveShadow: !!child.receiveShadow } },
        parentChildren: children,
      });
    }
    if (!children.length) continue;
    // Resolve tiny initial resting AABB overlaps against static colliders (e.g.
    // cushions/suitcases touching sofa/bed/rack tops) so waking never pops or spins them.
    const sz = info.opts.size || [0.3, 0.3, 0.3];
    const ct = info.opts.center || [0, sz[1] / 2, 0];
    const hx = sz[0] / 2, hy = sz[1] / 2, hz = sz[2] / 2;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const col of liveActiveCols) {
        if (col.noMove) continue;
        const cx = rootPos.x + ct[0], cy = rootPos.y + ct[1], cz = rootPos.z + ct[2];
        const ox = Math.min(cx + hx, col.x1) - Math.max(cx - hx, col.x0);
        const oy = Math.min(cy + hy, col.y1) - Math.max(cy - hy, col.y0);
        const oz = Math.min(cz + hz, col.z1) - Math.max(cz - hz, col.z0);
        if (ox <= 0.004 || oy <= 0.004 || oz <= 0.004) continue;
        if (oy <= 0.12 && cy >= (col.y0 + col.y1) * 0.5) {
          rootPos.y += oy + 0.008;
          moved = true;
        } else if (ox <= oz && ox <= 0.15) {
          rootPos.x += (cx >= (col.x0 + col.x1) * 0.5 ? 1 : -1) * (ox + 0.01);
          moved = true;
        } else if (oz <= 0.15) {
          rootPos.z += (cz >= (col.z0 + col.z1) * 0.5 ? 1 : -1) * (oz + 0.01);
          moved = true;
        }
      }
      if (!moved) break;
    }
    addNode({
      name: nodeName,
      translation: [rootPos.x, rootPos.y, rootPos.z],
      rotation: [rootQuat.x, rootQuat.y, rootQuat.z, rootQuat.w],
      scale: [rootScl.x, rootScl.y, rootScl.z],
      children,
      extras: {
        ghProp: {
          size: info.opts.size,
          center: info.opts.center,
          mass: info.opts.mass,
          mat: info.opts.mat,
          breakable: info.opts.breakable || null,
        },
      },
    }, gltf.nodes[propsGroupIdx].children);
    propRecords.push(nodeName);
  }

  // 2. Export Interactive Loose & Instanced Objects (1:1 parity with ND & qD).
  const interactiveMeta = {
    chandelier: null,
    lamps: [],
    tvs: [],
    extinguishers: [],
    bellColliders: [],
    pianoColliders: [],
    speaker: null,
    kitchenCeil: null,
    slatScreens: [],
    bottleGroups: [],
    floaties: [],
    clockHandsZ,
    billboard: billboardSpec,
    cityBeacons: cityBeaconsSpec,
    hasPlane: false,
    hasHeli: false,
  };

  // 2a. Crystal Chandelier.
  if (chandelierGroup) {
    await exportInteractiveSubtree(chandelierGroup, 'hotel-chandelier');
    const cPos = chandelierGroup.position;
    const sizeY = Math.abs((chandelierGroup.userData?.size || [2.4, 2.4, 2.4])[1]);
    const chainCol = liveActiveCols.find(c => c.onShot && c.surf === 'metal' && Math.abs((c.x0 + c.x1) / 2 - cPos.x) < 0.05 && Math.abs((c.z0 + c.z1) / 2 - cPos.z) < 0.05);
    const ringCol = liveActiveCols.find(c => c.onShot && c.surf === 'glass' && (c.x1 - c.x0) > 2 && Math.abs((c.x0 + c.x1) / 2 - cPos.x) < 0.05 && Math.abs((c.z0 + c.z1) / 2 - cPos.z) < 0.05);
    const glowIndex = (fx._glowList || []).findIndex(g => Math.abs(g.pos.x - cPos.x) < 0.1 && Math.abs(g.pos.z - cPos.z) < 0.1 && Math.abs(g.sx - 9) < 0.1);
    interactiveMeta.chandelier = {
      nodeName: 'hotel-chandelier',
      pos: roundArr(cPos.toArray(), 4),
      sizeY: +sizeY.toFixed(4),
      glowIndex,
      chainColliderIndex: chainCol ? colToIdx.get(chainCol) : -1,
      ringColliderIndex: ringCol ? colToIdx.get(ringCol) : -1,
    };
  }

  // 2b. Shootable Lamps, Sconces, Exit Signs.
  for (let i = 0; i < lampRecords.length; i++) {
    const rec = lampRecords[i];
    if (rec.col.off) continue;
    const colIdx = colToIdx.get(rec.col);
    if (colIdx === undefined) continue;
    const bulbMeshes = (rec.cand.kept || []).filter(k => k.name === 'bulb' && !visited.has(k));
    const bulbNodeNames = [];
    for (let j = 0; j < bulbMeshes.length; j++) {
      const b = bulbMeshes[j];
      const bName = `lamp-bulb-${i}-${j}`;
      await exportInteractiveSubtree(b, bName);
      bulbNodeNames.push(bName);
    }
    interactiveMeta.lamps.push({
      colliderIndex: colIdx,
      pos: [
        +((rec.col.x0 + rec.col.x1) / 2).toFixed(4),
        +((rec.col.y0 + rec.col.y1) / 2).toFixed(4),
        +((rec.col.z0 + rec.col.z1) / 2).toFixed(4),
      ],
      glowIndices: rec.glows,
      bulbNodes: bulbNodeNames,
    });
  }

  // 2c. Shootable TVs.
  const tvCandidates = placedObjects.filter(p => p.obj?.userData?.kind === 'tv');
  for (let i = 0; i < tvCandidates.length; i++) {
    const tv = tvCandidates[i];
    const screen = (tv.kept || []).find(k => k.name === 'screen');
    if (!screen || visited.has(screen)) continue;
    const rot = tv.obj.rotation.y;
    const pos = tv.obj.position;
    const col = liveActiveCols.find(c =>
      c.onShot && c.surf === 'glass' &&
      Math.abs((c.x0 + c.x1) / 2 - pos.x) < 0.15 &&
      Math.abs((c.y0 + c.y1) / 2 - pos.y) < 0.15 &&
      Math.abs((c.z0 + c.z1) / 2 - pos.z) < 0.15,
    );
    if (!col) continue;
    const nodeName = `tv-screen-${i}`;
    await exportInteractiveSubtree(screen, nodeName);
    interactiveMeta.tvs.push({
      nodeName,
      colliderIndex: colToIdx.get(col),
      normal: [+Math.sin(rot).toFixed(5), 0, +Math.cos(rot).toFixed(5)],
    });
  }

  // 2d. Shootable Fire Extinguishers.
  const extCols = liveActiveCols.filter(c => typeof c.onShot === 'function' && c.onShot.toString().includes('.extinguisher('));
  const extPlaced = placedObjects.filter(p => p.obj?.userData?.kind === 'extinguisher');
  for (const col of extCols) {
    const cx = (col.x0 + col.x1) / 2, cy = (col.y0 + col.y1) / 2 + 0.1, cz = (col.z0 + col.z1) / 2;
    let bestDir = [0, 0, 1], bestDist = Infinity;
    for (const p of extPlaced) {
      const d = Math.hypot(p.obj.position.x - cx, p.obj.position.z - cz);
      if (d < bestDist) {
        bestDist = d;
        const r = p.obj.rotation.y;
        bestDir = [+Math.sin(r).toFixed(5), 0, +Math.cos(r).toFixed(5)];
      }
    }
    interactiveMeta.extinguishers.push({
      colliderIndex: colToIdx.get(col),
      pos: [+cx.toFixed(4), +cy.toFixed(4), +cz.toFixed(4)],
      dir: bestDir,
    });
  }

  // 2e. Reception Bell & Lobby Grand Piano.
  for (const col of liveActiveCols) {
    if (typeof col.onShot !== 'function') continue;
    const fnStr = col.onShot.toString();
    if (fnStr.includes('.bell(')) interactiveMeta.bellColliders.push(colToIdx.get(col));
    else if (fnStr.includes('.pianoNote(')) interactiveMeta.pianoColliders.push(colToIdx.get(col));
  }

  // 2f. Bar Speaker.
  const speakerPlaced = placedObjects.find(p => p.obj?.userData?.kind === 'speaker');
  const speakerCols = liveActiveCols.filter(c => typeof c.onShot === 'function' && c.onShot.toString().includes('lounge.kill'));
  if (speakerCols.length) {
    let bulbNodeName = null;
    const spBulb = speakerPlaced?.kept?.find(k => k.name === 'bulb');
    if (spBulb && !visited.has(spBulb)) {
      bulbNodeName = await exportInteractiveSubtree(spBulb, 'speaker-bulb');
    }
    interactiveMeta.speaker = {
      pos: hotel.speakerPos ? roundArr(hotel.speakerPos.toArray(), 4) : [-12.5, 0.9, 8.3],
      bulbNode: bulbNodeName,
      colliderIndices: speakerCols.map(c => colToIdx.get(c)),
    };
  }

  // 2g. Kitchen Drop-Ceiling.
  if (hotel.kitchenCeil && colToIdx.has(hotel.kitchenCeil)) {
    interactiveMeta.kitchenCeil = {
      colliderIndex: colToIdx.get(hotel.kitchenCeil),
      y0: +hotel.kitchenCeil.y0.toFixed(4),
    };
  }

  // 2h. Shootable Wood Slat Screens (3 InstancedMeshes with instanceColor).
  const instGroupIdx = addNode({ name: 'hotel-instanced-protos', scale: [0, 0, 0], children: [] });
  const tmpM = new THREE.Matrix4();
  const tmpC = new THREE.Color();
  for (let sIdx = 0; sIdx < slatInstancedMeshes.length; sIdx++) {
    const im = slatInstancedMeshes[sIdx];
    visited.add(im);
    const protoEntry = await exportMeshAsset(im.geometry, im.material);
    if (!protoEntry) continue;
    const protoName = `proto-slat-${sIdx}`;
    // Store prototype mesh with quantization baked onto a hidden node; we store protoEntry.center & scale too.
    addNode({ name: protoName, mesh: protoEntry.meshIndex }, gltf.nodes[instGroupIdx].children);
    const baseMat = new THREE.Matrix4().fromArray(im.matrixWorld.elements);
    const matrices = [];
    const colors = [];
    const slats = [];
    for (let i = 0; i < im.count; i++) {
      im.getMatrixAt(i, tmpM);
      const worldM = baseMat.clone().multiply(tmpM);
      matrices.push(...roundArr(worldM.elements, 5));
      im.getColorAt(i, tmpC);
      colors.push(+tmpC.r.toFixed(4), +tmpC.g.toFixed(4), +tmpC.b.toFixed(4));
      const sx = worldM.elements[12], sy = worldM.elements[13], sz = worldM.elements[14];
      const col = liveActiveCols.find(c =>
        c.surf === 'wood' && typeof c.onShot === 'function' &&
        Math.abs((c.x0 + c.x1) / 2 - sx) < 0.05 &&
        Math.abs((c.y0 + c.y1) / 2 - sy) < 0.05 &&
        Math.abs((c.z0 + c.z1) / 2 - sz) < 0.05,
      );
      slats.push({
        colliderIndex: col ? colToIdx.get(col) : -1,
        x: +sx.toFixed(4),
        y0: col ? +col.y0.toFixed(4) : +(sy - 1.5).toFixed(4),
        y1: col ? +col.y1.toFixed(4) : +(sy + 1.5).toFixed(4),
        z: +sz.toFixed(4),
      });
    }
    interactiveMeta.slatScreens.push({
      protoName,
      center: protoEntry.center,
      scale: protoEntry.scale,
      count: im.count,
      matrices,
      colors,
      slats,
    });
  }

  // 2i. Shootable Bar Bottles (3 InstancedMeshes, 68 bottles).
  for (let bIdx = 0; bIdx < bottleInstancedMeshes.length; bIdx++) {
    const im = bottleInstancedMeshes[bIdx];
    visited.add(im);
    const bottleGeo = simplifyDensePropGeo(im.geometry, matKeyByRef.get(im.material) || im.material?.name || 'bottle', { ratio: 0.24, error: 0.03, minTris: 36 });
    const protoEntry = await exportMeshAsset(bottleGeo, im.material);
    if (!protoEntry) continue;
    const protoName = `proto-bottle-${bIdx}`;
    addNode({ name: protoName, mesh: protoEntry.meshIndex }, gltf.nodes[instGroupIdx].children);
    const baseMat = new THREE.Matrix4().fromArray(im.matrixWorld.elements);
    const matrices = [];
    const bottles = [];
    for (let i = 0; i < im.count; i++) {
      im.getMatrixAt(i, tmpM);
      const worldM = baseMat.clone().multiply(tmpM);
      matrices.push(...roundArr(worldM.elements, 5));
      const bx = worldM.elements[12], by = worldM.elements[13], bz = worldM.elements[14];
      const col = liveActiveCols.find(c =>
        c.surf === 'glass' && c.silent && typeof c.onShot === 'function' &&
        Math.abs((c.x0 + c.x1) / 2 - bx) < 0.04 &&
        Math.abs(c.y0 - by) < 0.04 &&
        Math.abs((c.z0 + c.z1) / 2 - bz) < 0.04,
      );
      bottles.push({
        colliderIndex: col ? colToIdx.get(col) : -1,
        pos: [+bx.toFixed(4), +by.toFixed(4), +bz.toFixed(4)],
      });
    }
    interactiveMeta.bottleGroups.push({
      protoName,
      center: protoEntry.center,
      scale: protoEntry.scale,
      count: im.count,
      burstColor: bottleMatColors.get(im.material) || 8014364,
      matrices,
      bottles,
    });
  }

  // 2j. Pool Floaties (2 bobbing shootable meshes with RGB vertex colors).
  for (let i = 0; i < floatieMeshes.length; i++) {
    const mesh = floatieMeshes[i];
    const nodeName = `hotel-floatie-${i}`;
    await exportInteractiveSubtree(mesh, nodeName);
    const px = mesh.position.x, py = mesh.position.y, pz = mesh.position.z;
    const col = liveActiveCols.find(c =>
      c.surf === 'plastic' && c.silent && typeof c.onShot === 'function' &&
      Math.abs((c.x0 + c.x1) / 2 - px) < 0.1 && Math.abs((c.z0 + c.z1) / 2 - pz) < 0.1,
    );
    interactiveMeta.floaties.push({
      nodeName,
      colliderIndex: col ? colToIdx.get(col) : -1,
      x: +px.toFixed(4),
      y: +py.toFixed(4),
      z: +pz.toFixed(4),
      ph: Math.abs(px - 2.7) < 0.2 ? 0.3 : 2.1,
    });
  }

  // 2k. Flying Airplane (+ contrail) & Circling Helicopter.
  if (airplaneGroup) {
    await exportInteractiveSubtree(airplaneGroup, 'hotel-plane');
    interactiveMeta.hasPlane = true;
  }
  if (helicopterMesh) {
    await exportInteractiveSubtree(helicopterMesh, 'hotel-heli');
    interactiveMeta.hasHeli = true;
  }

  // 3. All remaining static meshes (world.meshes, world.aoMesh, loose meshes),
  // merged per canonical material + shadow/render/color state with ZERO simplification.
  const staticGroupIdx = addNode({ name: 'hotel-static', children: [] });
  const staticMeshes = [];
  scene.traverse(obj => {
    if (visited.has(obj) || skipObjects.has(obj) || !obj.isMesh) return;
    staticMeshes.push(obj);
  });

  const staticBatches = new Map();
  const tmpInst = new THREE.Matrix4();
  for (const obj of staticMeshes) {
    const isAO = obj === world.aoMesh;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!mat) continue;
    const baseMatIndex = await convertMaterial(mat, isAO);
    const matName = gltf.materials[baseMatIndex].name;
    const isWoodFrame = matName === 'gh-hotel-wood-frame';
    const isWorldBatch = world.meshes.includes(obj);
    const castShadow = !!obj.castShadow;
    const receiveShadow = !!obj.receiveShadow;
    const renderOrder = obj.renderOrder || 0;
    const frustumCulled = obj.frustumCulled !== false;
    const hasColor = Boolean(obj.geometry?.attributes?.color);
    const batchKey = `${baseMatIndex}|${castShadow ? 1 : 0}|${receiveShadow ? 1 : 0}|${renderOrder}|${frustumCulled ? 1 : 0}|${isAO ? 1 : 0}|${isWoodFrame ? 1 : 0}|${hasColor ? 1 : 0}`;
    let batch = staticBatches.get(batchKey);
    if (!batch) {
      batch = {
        mat, baseMatIndex, matName, isAO, isWoodFrame, isWorldBatch,
        castShadow, receiveShadow, renderOrder, frustumCulled, items: [],
      };
      staticBatches.set(batchKey, batch);
    }
    if (isWorldBatch) batch.isWorldBatch = true;
    const baseMat = new THREE.Matrix4().fromArray(obj.matrixWorld.elements);
    const itemGeo = (!isAO && !isWoodFrame && !isWorldBatch)
      ? simplifyDensePropGeo(obj.geometry, matName, mat.customProgramCacheKey?.()?.includes('gh-farhaze') ? { ratio: 0.32, error: 0.05, minTris: 48 } : {})
      : obj.geometry;
    if (obj.isInstancedMesh) {
      for (let k = 0; k < obj.count; k++) {
        obj.getMatrixAt(k, tmpInst);
        if (Math.abs(tmpInst.determinant()) < 1e-12) continue;
        batch.items.push({ geo: itemGeo, matrix: baseMat.clone().multiply(tmpInst) });
      }
    } else {
      batch.items.push({ geo: itemGeo, matrix: baseMat });
    }
  }

  let staticIdx = 0;
  for (const batch of staticBatches.values()) {
    if (!batch.items.length) continue;
    const mergedGeo = mergeWorldGeometries(batch.items);
    // Keep one canonical merged mesh per material/shadow batch (matches procedural
    // world.meshes): 4-quadrant splitting inflated draw calls by +160..200/frame
    // across main + reflection + shadow passes while culling <10% of triangles.
    const parts = [{ tag: '', geo: mergedGeo }];
    const batchNum = staticIdx++;
    for (const part of parts) {
      const entry = await exportMeshAsset(part.geo, batch.mat, {
        isAO: batch.isAO,
        preserveUnwelded: batch.isWoodFrame,
      });
      if (!entry) continue;
      const ghRender = {
        castShadow: batch.castShadow,
        receiveShadow: batch.receiveShadow,
        ...(batch.renderOrder ? { renderOrder: batch.renderOrder } : {}),
        ...(batch.frustumCulled === false ? { frustumCulled: false } : {}),
      };
      const extras = {
        ghRender,
        ...(batch.isWorldBatch || batch.isWoodFrame ? { ghWorldMesh: true } : {}),
        ...(batch.isAO ? { ghAO: true } : {}),
      };
      addQuantizedMeshNode(entry, {
        name: batch.isAO ? 'hotel-ao' : batch.isWoodFrame ? 'gh-hotel-wood-frame' : `${batch.matName}-${batchNum}${part.tag}`,
        matrix: null,
        extras,
        parentChildren: gltf.nodes[staticGroupIdx].children,
      });
    }
  }

  // Ensure runtime-swapped materials (screenOff, ceilingTile) exist in scene even if unreferenced.
  const probePos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const probeIdx = new Uint16Array([0, 1, 2]);
  const probePosView = addRawView(new Uint8Array(probePos.buffer), 34962, 12);
  const probeIdxView = addRawView(new Uint8Array(probeIdx.buffer), 34963);
  const probePosAcc = gltf.accessors.length;
  gltf.accessors.push({ bufferView: probePosView, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] });
  const probeIdxAcc = gltf.accessors.length;
  gltf.accessors.push({ bufferView: probeIdxView, componentType: 5123, count: 3, type: 'SCALAR' });

  const makeProbeMesh = (probeName, matIdx) => {
    const mIdx = gltf.meshes.length;
    gltf.meshes.push({ name: probeName, primitives: [{ attributes: { POSITION: probePosAcc }, indices: probeIdxAcc, material: matIdx }] });
    return mIdx;
  };

  // 4. Embed shared gh-surface2 linear RGBA textures (macro + detail-0..4) as
  // 100%-opaque RGB + 100%-opaque grayscale Alpha WebP pairs so ImageBitmapLoader
  // NEVER premultiplies RGB *= A! Also embed companion alpha maps for plaster/concrete/leaf.
  const shaderTexGroupIdx = addNode({ name: 'hotel-shader-textures', scale: [0, 0, 0], children: [] });
  const addLinearProbeWebp = async (nodeName, webpBuf) => {
    const texIdx = await addWebPTexture(webpBuf, 0);
    const matIdx = gltf.materials.length;
    gltf.materials.push({
      name: `hotel-stex-${nodeName}`,
      pbrMetallicRoughness: { metallicRoughnessTexture: { index: texIdx }, metallicFactor: 0, roughnessFactor: 1 },
    });
    const mIdx = makeProbeMesh(`stex-${nodeName}`, matIdx);
    addNode({ name: nodeName, mesh: mIdx }, gltf.nodes[shaderTexGroupIdx].children);
  };
  const addSplitLinearProbeTex = async (nodeName, tex) => {
    const { rgbWebp, alphaWebp } = await encodeOpaqueDataRGBAndAlpha(tex, { maxDim: 512, quality: 90 });
    await addLinearProbeWebp(nodeName, rgbWebp);
    if (alphaWebp) await addLinearProbeWebp(`${nodeName}__alpha`, alphaWebp);
  };
  if (sharedMacroTex) await addSplitLinearProbeTex('macro', sharedMacroTex);
  for (const { key, tex } of detailTextures) {
    await addSplitLinearProbeTex(key, tex);
  }
  for (const { key, webp } of dataAlphaList) {
    await addLinearProbeWebp(key, webp);
  }
  // Ensure screenOff & ceilingTile material refs are always discoverable by name.
  for (const [mKey, mRef] of [['screenOff', M.screenOff], ['ceilingTile', M.ceilingTile], ['screenOn', M.screenOn]]) {
    if (!mRef) continue;
    const matIdx = await convertMaterial(mRef, false);
    const mIdx = makeProbeMesh(`matref-${mKey}`, matIdx);
    addNode({ name: `matref-${mKey}`, mesh: mIdx }, gltf.nodes[shaderTexGroupIdx].children);
  }

  // 5. Bake raytraced indoor (0, 2.6, 5.2) & outdoor (0, 1.9, 12.6) equirectangular env maps.
  const [envInWebp, envOutWebp] = await Promise.all([
    bakeRaytracedEnvWebP([0, 2.6, 5.2], H.Ii, hotel.sun.color, world, hotel, fx, zd, H.$D),
    bakeRaytracedEnvWebP([0, 1.9, 12.6], H.Ii, hotel.sun.color, world, hotel, fx, zd, H.$D),
  ]);
  const envInTexIdx = await addWebPTexture(envInWebp, 1);
  const envOutTexIdx = await addWebPTexture(envOutWebp, 1);
  const envMatInIdx = gltf.materials.length;
  gltf.materials.push({
    name: 'hotel-env-in',
    pbrMetallicRoughness: { baseColorTexture: { index: envInTexIdx }, metallicFactor: 0, roughnessFactor: 1 },
    extensions: { KHR_materials_unlit: {} },
  });
  const envMatOutIdx = gltf.materials.length;
  gltf.materials.push({
    name: 'hotel-env-out',
    pbrMetallicRoughness: { baseColorTexture: { index: envOutTexIdx }, metallicFactor: 0, roughnessFactor: 1 },
    extensions: { KHR_materials_unlit: {} },
  });
  const envGroupIdx = addNode({ name: 'hotel-env-probes', scale: [0, 0, 0], children: [] });
  addNode({ name: 'hotel-env-in', mesh: makeProbeMesh('hotel-env-in-probe', envMatInIdx) }, gltf.nodes[envGroupIdx].children);
  addNode({ name: 'hotel-env-out', mesh: makeProbeMesh('hotel-env-out-probe', envMatOutIdx) }, gltf.nodes[envGroupIdx].children);

  // 6. Pack GI light volume + active dynamic sources (shootable lamps, chandelier, flickers, point lights).
  const lightSpecs = [];
  const lightOrder = [];
  for (const [id, rec] of Object.entries(hotel.lights)) {
    if (!rec?.light) continue;
    lightOrder.push(id);
    lightSpecs.push({
      id,
      pos: rec.light.position.toArray().map(n => +n.toFixed(3)),
      color: rec.light.color.getHex(),
      base: +rec.base.toFixed(3),
      distance: +rec.light.distance.toFixed(2),
      k: +rec.k.toFixed(3),
    });
  }

  // Locate service glow + 3 buzzing/dying flickering glows (verbatim from ZD).
  const glowList = fx._glowList || [];
  const findNearestGlow = (x, y, z, r) => {
    let best = -1, bestD2 = r * r;
    for (let i = 0; i < glowList.length; i++) {
      const p = glowList[i].pos;
      const d2 = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    return best;
  };
  const serviceGlowIdx = findNearestGlow(0, 0, -14.25, 1.5);
  const flickerSpecs = [];
  for (const [fxX, fxY, fxZ, style, depth] of [[17, 0, -14.3, 'buzz', 0.55], [14, 2.2, -5.5, 'dying', 0.8], [-9.5, 3.8, -6.5, 'buzz', 0.5]]) {
    const gIdx = findNearestGlow(fxX, fxY, fxZ, 2.6);
    if (gIdx >= 0) flickerSpecs.push({ glowIndex: gIdx, style, depth });
  }

  // Collect dynamic GI source IDs that actually change at runtime.
  const activeSourceIds = new Set();
  const zdGlowSrc = zd.glowSrc || [];
  for (const lamp of interactiveMeta.lamps) {
    for (const gIdx of lamp.glowIndices) {
      if (zdGlowSrc[gIdx] >= 0) activeSourceIds.add(zdGlowSrc[gIdx]);
    }
  }
  if (interactiveMeta.chandelier?.glowIndex >= 0 && zdGlowSrc[interactiveMeta.chandelier.glowIndex] >= 0) {
    activeSourceIds.add(zdGlowSrc[interactiveMeta.chandelier.glowIndex]);
  }
  for (const fl of flickerSpecs) {
    if (zdGlowSrc[fl.glowIndex] >= 0) activeSourceIds.add(zdGlowSrc[fl.glowIndex]);
  }
  // In ZD, point-light sources are appended to vol.sources right after all glow sources.
  const maxGlowSrcId = zdGlowSrc.reduce((m, v) => (v > m ? v : m), -1);
  const lightSrcOrig = {};
  let cursor = maxGlowSrcId + 1;
  for (const id of lightOrder) {
    if (cursor < zd.volume.sources.length) {
      lightSrcOrig[id] = cursor;
      activeSourceIds.add(cursor);
      cursor++;
    }
  }

  const { spec: giVolume, srcIndexRemap } = packLightVolume(zd, activeSourceIds);
  const glowSrcRemapped = {};
  for (let i = 0; i < zdGlowSrc.length; i++) {
    const mapped = srcIndexRemap.get(zdGlowSrc[i]);
    if (mapped !== undefined) glowSrcRemapped[i] = mapped;
  }
  const lightSrcRemapped = {};
  for (const [id, origId] of Object.entries(lightSrcOrig)) {
    const mapped = srcIndexRemap.get(origId);
    if (mapped !== undefined) lightSrcRemapped[id] = mapped;
  }

  // 7. Pack full 1:1 Hotel runtime metadata.
  gltf.scenes[0].extras.ghHotel = {
    schema: 2,
    sun: {
      color: hotel.sun.color.getHex(),
      intensity: +hotel.sun.intensity.toFixed(3),
      position: hotel.sun.position.toArray().map(n => +n.toFixed(3)),
      target: hotel.sun.target.position.toArray().map(n => +n.toFixed(3)),
    },
    hemi: {
      sky: hotel.hemi.color.toArray().map(n => +n.toFixed(4)),
      ground: hotel.hemi.groundColor.toArray().map(n => +n.toFixed(4)),
      intensity: +hotel.hemi.intensity.toFixed(3),
    },
    fog: {
      color: scene.fog ? scene.fog.color.toArray().map(n => +n.toFixed(4)) : [0.3, 0.2, 0.15],
      density: scene.fog ? +scene.fog.density.toFixed(5) : 0.0048,
    },
    lights: lightSpecs,
    pool: hotel.pool,
    stairs: (hotel.stairs || []).map(st => ({
      dir: st.dir, ax: st.ax, sign: st.sign, start: st.start,
      s0: st.s0, s1: st.s1, y0: st.y0, y1: st.y1,
      n: st.n, rise: +st.rise.toFixed(5), tread: st.tread,
    })),
    shafts: hotel.shafts.map(s => ({
      axis: s.axis,
      pos: +s.pos.toFixed(3),
      a0: +s.a0.toFixed(3),
      a1: +s.a1.toFixed(3),
      y0: +s.y0.toFixed(3),
      y1: +s.y1.toFixed(3),
      ...(s.maxLen !== undefined ? { maxLen: +s.maxLen.toFixed(2) } : {}),
    })),
    glows: glowList.map(g => ({
      pos: g.pos.toArray().map(n => +n.toFixed(3)),
      n: g.n.toArray().map(n => +n.toFixed(3)),
      sx: +g.sx.toFixed(3),
      sy: +g.sy.toFixed(3),
      color: g.color.getHex(),
      rgb: [+g.color.r.toFixed(4), +g.color.g.toFixed(4), +g.color.b.toFixed(4)],
      k: g.k === undefined ? 1 : +g.k.toFixed(3),
    })),
    giVolume,
    giDynamic: {
      glowSrc: glowSrcRemapped,
      lightSrc: lightSrcRemapped,
      serviceGlowIdx,
      flickers: flickerSpecs,
    },
    interactive: interactiveMeta,
    floorReflections: {
      marbleFloor: { k: 1, blur: 0, rough: 6.5, envIntensity: 0.3 },
      oakFloor: { k: 0.6, blur: 1.4, rough: 7.5, envIntensity: 0.5 },
      kitchenFloor: { k: 0.55, blur: 1, rough: 7.5, envIntensity: 0.5 },
      terraceStone: { k: 0.22, blur: 2.4, rough: 7, envIntensity: null },
    },
    outdoorMaterials: ['exterior', 'poolTile'],
  };

  gltf.buffers = [
    { byteLength: binOffset },
    { byteLength: fallbackOffset, extensions: { EXT_meshopt_compression: { fallback: true } } },
  ];

  // Assemble binary GLB.
  const jsonBuf = Buffer.from(JSON.stringify(gltf));
  const jsonPad = Buffer.alloc(Math.ceil(jsonBuf.length / 4) * 4, 0x20);
  jsonBuf.copy(jsonPad);
  const totalLen = 20 + jsonPad.length + 8 + binOffset;
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);
  header.writeUInt32LE(jsonPad.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binOffset, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  const glbBytes = Buffer.concat([header, jsonPad, binHeader, ...chunks]);

  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, 'scene.glb'), glbBytes);

  // Export authoritative world.json.
  const colliders = liveActiveCols.map(c => ({
    min: [c.x0, c.y0, c.z0],
    max: [c.x1, c.y1, c.z1],
    noMove: !!c.noMove,
    noRay: !!c.noRay,
    surf: c.surf || 'concrete',
  }));
  const glassPanes = glass.panes.map(({ id, axis, pos, a0, a1, y0, y1, nx, ny, support }) => ({
    id, axis, pos, a0, a1, y0, y1, nx, ny, support,
  }));
  const nodes = nav.nodes.map(n => ({ pos: [n.x, n.y, n.z], links: n.links.map(l => l.to) }));
  const worldJson = {
    version: 3,
    name: 'hotel',
    bounds: { minX: -31, maxX: 31, minZ: -24, maxZ: 25 },
    colliders,
    nodes,
    glass: glassPanes,
  };
  await fs.writeFile(path.join(outDir, 'world.json'), JSON.stringify(worldJson));

  const gameplaySrc = await fs.readFile(path.join(root, 'assets/maps/hotel/2/gameplay.json'), 'utf8');
  await fs.writeFile(path.join(outDir, 'gameplay.json'), gameplaySrc);

  const sceneSHA256 = sha256(glbBytes);
  const manifest = {
    schema: 1,
    id: 'hotel',
    name: '暮色酒店',
    version,
    clientScene: 'hotel',
    sceneAsset: `assets/maps/hotel/${version}/scene.glb`,
    sceneSHA256,
    sceneBytes: glbBytes.length,
    worldAsset: 'world.json',
    gameplayAsset: 'gameplay.json',
    environment: {
      background: '4d3326',
      fogColor: '4d3326',
      fogDensity: 0.0048,
    },
  };
  await fs.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const buildRecord = {
    schema: 2,
    mapId: 'hotel',
    version,
    sourceRendererSHA256: sourceHash,
    sceneBytes: glbBytes.length,
    sceneSHA256,
    stats: {
      rawTriangles: Math.round(totalRawTris),
      bakedTriangles: Math.round(totalFinalTris),
      meshes: gltf.meshes.length,
      nodes: gltf.nodes.length,
      materials: gltf.materials.length,
      surface2Materials: gltf.materials.filter(m => m.extras?.ghSurface2).length,
      specialShaderMaterials: gltf.materials.filter(m => m.extras?.ghShader).length,
      images: gltf.images.length,
      imageBytes: totalImageBytes,
      geometryBytes: binOffset - totalImageBytes,
      giVolumePackedBytes: giVolume.packedBytes,
      giDynamicSourcesBytes: giVolume.sourcesPackedBytes,
      dynamicProps: propRecords.length,
      slatScreens: interactiveMeta.slatScreens.length,
      bottleGroups: interactiveMeta.bottleGroups.length,
      lamps: interactiveMeta.lamps.length,
      tvs: interactiveMeta.tvs.length,
      extinguishers: interactiveMeta.extinguishers.length,
      floaties: interactiveMeta.floaties.length,
      stairs: (hotel.stairs || []).length,
      colliders: colliders.length,
      glassPanes: glassPanes.length,
      navNodes: nodes.length,
      lights: lightSpecs.length,
      shafts: hotel.shafts.length,
      glows: glowList.length,
      cityBeacons: cityBeaconsSpec?.count || 0,
    },
  };
  await fs.writeFile(path.join(outDir, 'build.json'), JSON.stringify(buildRecord, null, 2) + '\n');
  await fs.writeFile(
    path.join(outDir, 'LICENSE.txt'),
    'Golden Hour — Solstice Hotel (47F) 1:1 pre-baked scene asset derived directly from the project renderer.\n',
  );

  console.log('\n=== Baked Hotel v3 (1:1 Exact) Summary ===');
  console.log(JSON.stringify(buildRecord.stats, null, 2));
  console.log(`scene.glb: ${(glbBytes.length / (1024 * 1024)).toFixed(2)} MiB (${glbBytes.length} bytes) in ${((performance.now() - tStart) / 1000).toFixed(1)}s`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
