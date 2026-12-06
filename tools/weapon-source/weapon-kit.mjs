// Shared AAA mil-spec hard-surface weapon sculpting, PBR surface texture & Meshopt GLB export toolkit.
// Provides pure geometry & material primitives ONLY — every weapon and every attachment is sculpted
// independently with its own real-steel silhouette, mounting hardware, controls, and reticle!
// Coordinate convention: Barrel along -Z, Up along +Y, Right along +X, right grip anchored near [0.014, -0.044, 0.125].

import fs from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import {
  BufferGeometry, CanvasTexture, CircleGeometry, DataTexture, DoubleSide, ExtrudeGeometry,
  Float32BufferAttribute, Group, LatheGeometry, Matrix4, Mesh, MeshStandardMaterial, Path,
  PlaneGeometry, RepeatWrapping, RGBAFormat, Scene, Shape, SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { installCanvasEnvironment } from '../map-source/canvas-env.mjs';
import { compressGlb } from '../map-source/compress-glb.mjs';

installCanvasEnvironment();

export function makeRng(initialSeed = 0x51a7f3) {
  let seed = initialSeed >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

export function buildNormalTexture(size, heightFn, strength = 0.35) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) h[y * size + x] = heightFn(x, y, size);
  }
  const px = new Uint8Array(size * size * 4);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const n = new Vector3(dx, dy, 1).normalize();
      const idx = (y * size + x) * 4;
      px[idx] = Math.round(127.5 * (1 + n.x));
      px[idx + 1] = Math.round(127.5 * (1 + n.y));
      px[idx + 2] = Math.round(127.5 * (1 + n.z));
      px[idx + 3] = 255;
    }
  }
  const tex = new DataTexture(px, size, size, RGBAFormat);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createSurfaceTextures(seed = 0x71c49d) {
  const rnd = makeRng(seed);
  const metalNoise = Array.from({ length: 96 * 96 }, rnd);
  const metalNormal = buildNormalTexture(96, (x, y, s) => {
    const fine = metalNoise[y * s + x];
    const brush = Math.sin(y * 1.9) * 0.11 + Math.sin(y * 4.7 + x * 0.09) * 0.06;
    return fine * 0.82 + brush;
  }, 0.34);

  const beadNoise = Array.from({ length: 96 * 96 }, rnd);
  const anodizedNormal = buildNormalTexture(96, (x, y, s) => {
    return beadNoise[y * s + x] * 0.72 + Math.sin(x * 0.85) * 0.05;
  }, 0.24);

  const gripNormal = buildNormalTexture(64, (x, y) => {
    const u = (x + y) % 8, v = (x - y + 64) % 8;
    const pyramid = Math.min(u, 8 - u, v, 8 - v) / 4;
    return pyramid * 0.88 + rnd() * 0.12;
  }, 1.32);

  const polyNoise = Array.from({ length: 64 * 64 }, rnd);
  const polymerNormal = buildNormalTexture(64, (x, y, s) => {
    return polyNoise[y * s + x] * 0.86 + Math.sin(x * 0.5 + y * 0.5) * 0.10;
  }, 0.36);

  return { metalNormal, anodizedNormal, gripNormal, polymerNormal };
}

export function createMarkingTexture(width, height, drawFn) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  drawFn(ctx, width, height);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

export function createCommonMaterials(tex) {
  const parkerized = new MeshStandardMaterial({
    name: 'Parkerized steel', color: 0x292e34, metalness: 0.78, roughness: 0.38,
    normalMap: tex.metalNormal, normalScale: new Vector2(0.28, 0.28), vertexColors: true,
  });
  const gunmetal = new MeshStandardMaterial({
    name: 'Gunmetal receiver', color: 0x3b424b, metalness: 0.72, roughness: 0.40,
    normalMap: tex.anodizedNormal, normalScale: new Vector2(0.22, 0.22), vertexColors: true,
  });
  const brushedSteel = new MeshStandardMaterial({
    name: 'Brushed bolt steel', color: 0xadb5bd, metalness: 0.90, roughness: 0.24,
    normalMap: tex.metalNormal, normalScale: new Vector2(0.16, 0.16), vertexColors: true,
  });
  const dark = new MeshStandardMaterial({
    name: 'Recessed dark', color: 0x111418, metalness: 0.22, roughness: 0.78, vertexColors: true,
  });
  const polymer = new MeshStandardMaterial({
    name: 'Tactical polymer', color: 0x22262c, metalness: 0.06, roughness: 0.70,
    normalMap: tex.polymerNormal, normalScale: new Vector2(0.32, 0.32), vertexColors: true,
  });
  const gripPolymer = new MeshStandardMaterial({
    name: 'Stippled grip polymer', color: 0x1c2026, metalness: 0.05, roughness: 0.76,
    normalMap: tex.gripNormal, normalScale: new Vector2(0.68, 0.68), vertexColors: true,
  });
  const rubber = new MeshStandardMaterial({
    name: 'Recoil rubber', color: 0x181b20, metalness: 0.02, roughness: 0.86,
    normalMap: tex.polymerNormal, normalScale: new Vector2(0.28, 0.28), vertexColors: true,
  });
  const brass = new MeshStandardMaterial({
    name: 'Cartridge brass', color: 0xd8a84c, metalness: 0.86, roughness: 0.26, vertexColors: true,
  });
  const goldAccent = new MeshStandardMaterial({
    name: 'Gold optic trim', color: 0xd9ad4e, metalness: 0.88, roughness: 0.24, vertexColors: true,
  });
  const bronzeAnodized = new MeshStandardMaterial({
    name: 'Anodized stealth bronze', color: 0x6f553c, metalness: 0.76, roughness: 0.30,
    normalMap: tex.anodizedNormal, normalScale: new Vector2(0.18, 0.18), vertexColors: true,
  });
  const oliveMount = new MeshStandardMaterial({
    name: 'Tactical OD anodized', color: 0x4f5642, metalness: 0.58, roughness: 0.42,
    normalMap: tex.anodizedNormal, normalScale: new Vector2(0.22, 0.22), vertexColors: true,
  });
  const glass = new MeshStandardMaterial({
    name: 'Optic glass', color: 0x184c45, metalness: 0.14, roughness: 0.06,
    transparent: true, opacity: 0.11, depthWrite: false, side: DoubleSide,
  });
  const smokedGlass = new MeshStandardMaterial({
    name: 'Smoked polymer window', color: 0x262420, metalness: 0.10, roughness: 0.22,
    transparent: true, opacity: 0.46, depthWrite: false,
  });
  const reticle = new MeshStandardMaterial({
    name: 'Optic reticle', color: 0xff5a24, emissive: 0xff4614, emissiveIntensity: 3.8,
    roughness: 0.2, side: DoubleSide,
  });
  const reticleGreen = new MeshStandardMaterial({
    name: 'Optic green reticle', color: 0x36ff6a, emissive: 0x18e048, emissiveIntensity: 3.4,
    roughness: 0.2, side: DoubleSide,
  });
  const sightWhite = new MeshStandardMaterial({
    name: 'Sight tritium dot', color: 0xf0f6ec, emissive: 0x86ffaa, emissiveIntensity: 0.95,
    roughness: 0.28,
  });
  return {
    parkerized, gunmetal, brushedSteel, dark, polymer, gripPolymer,
    rubber, brass, goldAccent, bronzeAnodized, oliveMount,
    glass, smokedGlass, reticle, reticleGreen, sightWhite,
  };
}

export function createWeaponBuilder({
  rootName,
  factorySceneName,
  attachmentSceneName,
  partNames,
  metalMaterials = [],
  polymerMaterials = [],
  uvScales = new Map(),
}) {
  const root = new Group();
  root.name = rootName;
  const parts = Object.fromEntries(partNames.map(name => {
    const grp = new Group();
    grp.name = name;
    root.add(grp);
    return [name, grp];
  }));
  const attachmentScene = new Scene();
  attachmentScene.name = attachmentSceneName;
  const batches = new Map([...Object.values(parts)].map(g => [g, new Map()]));
  let currentPart = parts[partNames[0]];

  const metalSet = new Set(metalMaterials);
  const polymerSet = new Set(polymerMaterials);

  function setPart(target) {
    currentPart = target;
  }

  function group(name) {
    const value = new Group();
    value.name = name;
    attachmentScene.add(value);
    batches.set(value, new Map());
    currentPart = value;
    return value;
  }

  function add(geometry, material, { preserveUV = false, noWear = false } = {}) {
    if (geometry.index) {
      const indices = geometry.index.array;
      const position = geometry.attributes.position;
      const valid = [];
      const a = new Vector3(), b = new Vector3(), c = new Vector3();
      for (let i = 0; i < indices.length; i += 3) {
        a.fromBufferAttribute(position, indices[i]);
        b.fromBufferAttribute(position, indices[i + 1]).sub(a);
        c.fromBufferAttribute(position, indices[i + 2]).sub(a);
        if (b.cross(c).lengthSq() > 1e-22) valid.push(indices[i], indices[i + 1], indices[i + 2]);
      }
      geometry.setIndex(valid);
    }
    const mesh = geometry.index ? geometry.toNonIndexed() : geometry;
    mesh.clearGroups();
    if (!mesh.attributes.normal) mesh.computeVertexNormals();
    const position = mesh.attributes.position;
    const normal = mesh.attributes.normal;
    let uv = mesh.attributes.uv;
    if (!uv) {
      uv = new Float32BufferAttribute(new Float32Array(position.count * 2), 2);
      mesh.setAttribute('uv', uv);
    }
    if (material.vertexColors) {
      const colors = new Float32Array(position.count * 3);
      const isMetal = metalSet.has(material) || material.metalness >= 0.52;
      const sc = uvScales.get(material) ?? (isMetal ? 36 : 26);
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
        const nx = Math.abs(normal.getX(i)), ny = Math.abs(normal.getY(i)), nz = Math.abs(normal.getZ(i));
        const face = Math.max(nx, ny, nz);
        if (!preserveUV) {
          uv.setXY(i, (face === nz ? x : z) * sc, (face === ny ? x : y) * sc);
        }
        const edgeWear = isMetal && !noWear ? (1 - face) * 0.24 : (1 - face) * 0.06;
        const ao = 0.88 + 0.11 * Math.max(-0.5, Math.min(1, normal.getY(i) * 0.6 + 0.4));
        const grain = 0.975 + 0.025 * Math.sin(z * 114 + y * 81 + x * 63);
        const v = Math.min(1.22, (ao + edgeWear) * grain);
        colors.set([v, v, v], i * 3);
      }
      mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
    }
    const groups = batches.get(currentPart);
    if (!groups.has(material)) groups.set(material, []);
    groups.get(material).push(mesh);
  }

  function loftRings(stations, material, { capStart = true, capEnd = true, smoothSides = true } = {}) {
    const nRings = stations.length;
    const nPts = stations[0].length;
    const zFirst = stations[0][0][2], zLast = stations[nRings - 1][0][2];
    const rings = zLast < zFirst ? [...stations].reverse() : stations;

    const sidePos = [];
    const sideIdx = [];
    for (let i = 0; i < nRings; i++) {
      for (let k = 0; k < nPts; k++) sidePos.push(...rings[i][k]);
    }
    for (let i = 0; i < nRings - 1; i++) {
      const base0 = i * nPts, base1 = (i + 1) * nPts;
      for (let k = 0; k < nPts; k++) {
        const k2 = (k + 1) % nPts;
        sideIdx.push(base0 + k, base0 + k2, base1 + k2);
        sideIdx.push(base0 + k, base1 + k2, base1 + k);
      }
    }
    let sideGeo = new BufferGeometry();
    sideGeo.setAttribute('position', new Float32BufferAttribute(sidePos, 3));
    sideGeo.setIndex(sideIdx);
    if (!smoothSides) sideGeo = sideGeo.toNonIndexed();
    sideGeo.computeVertexNormals();
    add(sideGeo, material);

    const emitCap = (ring, reverse) => {
      const c = [0, 0, 0];
      for (const p of ring) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
      c[0] /= ring.length; c[1] /= ring.length; c[2] /= ring.length;
      const capPos = [];
      for (let k = 0; k < ring.length; k++) {
        const p0 = ring[k], p1 = ring[(k + 1) % ring.length];
        if (reverse) capPos.push(...c, ...p1, ...p0);
        else capPos.push(...c, ...p0, ...p1);
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(capPos, 3));
      g.computeVertexNormals();
      add(g, material);
    };
    if (capStart) emitCap(rings[0], true);
    if (capEnd) emitCap(rings[nRings - 1], false);
  }

  // Loft an arbitrary open/closed sequence of cross-section rings along ANY axis (ideal for curved grips, stocks & mags!)
  function loftPath(rings, material, { capStart = true, capEnd = true, smoothSides = true, flipWinding = false } = {}) {
    const nR = rings.length, nP = rings[0].length;
    const pos = [], idx = [];
    for (let i = 0; i < nR; i++) for (let k = 0; k < nP; k++) pos.push(...rings[i][k]);
    for (let i = 0; i < nR - 1; i++) {
      const b0 = i * nP, b1 = (i + 1) * nP;
      for (let k = 0; k < nP; k++) {
        const k2 = (k + 1) % nP;
        if (flipWinding) {
          idx.push(b0 + k, b1 + k2, b0 + k2);
          idx.push(b0 + k, b1 + k, b1 + k2);
        } else {
          idx.push(b0 + k, b0 + k2, b1 + k2);
          idx.push(b0 + k, b1 + k2, b1 + k);
        }
      }
    }
    let g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    if (!smoothSides) g = g.toNonIndexed();
    g.computeVertexNormals();
    add(g, material);

    const emitCap = (ring, reverse) => {
      const c = [0, 0, 0];
      for (const p of ring) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
      c[0] /= ring.length; c[1] /= ring.length; c[2] /= ring.length;
      const capPos = [];
      for (let k = 0; k < ring.length; k++) {
        const p0 = ring[k], p1 = ring[(k + 1) % ring.length];
        if (reverse) capPos.push(...c, ...p1, ...p0);
        else capPos.push(...c, ...p0, ...p1);
      }
      const cg = new BufferGeometry();
      cg.setAttribute('position', new Float32BufferAttribute(capPos, 3));
      cg.computeVertexNormals();
      add(cg, material);
    };
    if (capStart) emitCap(rings[0], !flipWinding);
    if (capEnd) emitCap(rings[nR - 1], flipWinding);
  }

  function ovalRing(z, cy, rx, ry, segs = 24, { topFlat = 0, botFlat = 0, pinchTop = 1, pinchBot = 1, xOff = 0 } = {}) {
    const pts = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const xScale = sa > 0 ? (1 - (1 - pinchTop) * sa) : (1 - (1 - pinchBot) * (-sa));
      const x = xOff + ca * rx * xScale;
      let y = cy + sa * ry;
      if (topFlat > 0 && sa > 0) y = cy + Math.min(sa * ry, ry * (1 - topFlat));
      if (botFlat > 0 && sa < 0) y = cy + Math.max(sa * ry, -ry * (1 - botFlat));
      pts.push([x, y, z]);
    }
    return pts;
  }

  // Chamfered 8-point octagonal cross-section ring (CCW winding matching ovalRing for outward normals!)
  function chamferRing(z, yBot, yTop, halfWTop, halfWBot, chamfer = 0.004) {
    const c = Math.min(chamfer, Math.abs(yTop - yBot) * 0.32, Math.min(halfWTop, halfWBot) * 0.45);
    return [
      [-(halfWTop - c), yTop, z],
      [-halfWTop, yTop - c, z],
      [-halfWBot, yBot + c, z],
      [-(halfWBot - c), yBot, z],
      [halfWBot - c, yBot, z],
      [halfWBot, yBot + c, z],
      [halfWTop, yTop - c, z],
      [halfWTop - c, yTop, z],
    ];
  }

  function outline(points, Type = Shape) {
    const shape = new Type();
    shape.moveTo(...points[0]);
    for (const point of points.slice(1)) shape.lineTo(...point);
    shape.closePath();
    return shape;
  }

  function side(points, width, material, x = 0, holes = [], bevel = 0.0011, segments = 2, matrix = null) {
    const shape = outline(points);
    shape.holes.push(...holes.map(hole => outline(hole, Path)));
    const b = Math.min(bevel, Math.max(0, width * 0.42));
    const geometry = new ExtrudeGeometry(shape, {
      depth: Math.max(0.0002, width - 2 * b),
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b,
      bevelSegments: segments,
    });
    geometry.rotateY(-Math.PI / 2).translate(x + width / 2 - b, 0, 0);
    if (matrix) geometry.applyMatrix4(matrix);
    add(geometry, material);
  }

  function box(z, y, length, height, width, material, x = 0, bevel = 0.0009) {
    side([
      [z - length / 2, y - height / 2],
      [z + length / 2, y - height / 2],
      [z + length / 2, y + height / 2],
      [z - length / 2, y + height / 2],
    ], width, material, x, [], bevel, 2);
  }

  function rotatedBox(z, y, x, length, height, width, rotX, material, bevel = 0.0007) {
    const m = new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationX(rotX));
    side([
      [-length / 2, -height / 2],
      [length / 2, -height / 2],
      [length / 2, height / 2],
      [-length / 2, height / 2],
    ], width, material, 0, [], bevel, 2, m);
  }

  function roundedRect(z, y, width, height, radius, segments = 4) {
    const r = Math.min(radius, width * 0.45, height * 0.45);
    const shape = new Shape();
    shape.moveTo(z - width / 2 + r, y - height / 2);
    shape.lineTo(z + width / 2 - r, y - height / 2);
    shape.quadraticCurveTo(z + width / 2, y - height / 2, z + width / 2, y - height / 2 + r);
    shape.lineTo(z + width / 2, y + height / 2 - r);
    shape.quadraticCurveTo(z + width / 2, y + height / 2, z + width / 2 - r, y + height / 2);
    shape.lineTo(z - width / 2 + r, y + height / 2);
    shape.quadraticCurveTo(z - width / 2, y + height / 2, z - width / 2, y + height / 2 - r);
    shape.lineTo(z - width / 2, y - height / 2 + r);
    shape.quadraticCurveTo(z - width / 2, y - height / 2, z - width / 2 + r, y - height / 2);
    return shape.getPoints(segments).map(p => [p.x, p.y]);
  }

  function circlePoints(z, y, r, segs = 14) {
    const pts = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push([z + Math.cos(a) * r, y + Math.sin(a) * r]);
    }
    return pts;
  }

  function tube(profile, start, end, material, segments = 28) {
    const a = new Vector3(...start), b = new Vector3(...end), axis = b.clone().sub(a);
    const len = axis.length();
    if (len < 1e-6) return;
    const geometry = new LatheGeometry(profile.map(([offset, radius]) => new Vector2(radius, offset * len)), segments);
    const transform = new Mesh();
    transform.position.copy(a);
    transform.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize());
    transform.updateMatrix();
    geometry.applyMatrix4(transform.matrix);
    add(geometry, material);
  }

  function sleeve(z0, z1, y, radius, material, segments = 28, detail = 0.08, x = 0) {
    tube([[0, 0], [0, radius * 0.86], [detail, radius], [1 - detail, radius], [1, radius * 0.88], [1, 0]], [x, y, z0], [x, y, z1], material, segments);
  }

  function hollowTube(z0, z1, y, rIn, rOut, material, segments = 36, x = 0) {
    tube([[0, rIn], [0, rOut], [0.05, rOut], [0.95, rOut], [1, rOut], [1, rIn], [0, rIn]], [x, y, z0], [x, y, z1], material, segments);
  }

  // Knurled cylindrical collar / suppressor ratchet ring / turret cap
  function knurledCollar(start, end, radius, material, ridges = 14, ridgeRadius = 0.0012, { capped = true } = {}) {
    const a = new Vector3(...start), b = new Vector3(...end);
    const axis = b.clone().sub(a);
    const len = axis.length();
    if (len < 1e-6) return;
    const profile = capped
      ? [[0, 0], [0, radius * 0.88], [0.1, radius], [0.9, radius], [1, radius * 0.88], [1, 0]]
      : [[0, radius * 0.88], [0.1, radius], [0.9, radius], [1, radius * 0.88]];
    tube(profile, start, end, material, Math.max(16, ridges));
    const dir = axis.clone().normalize();
    const ref = Math.abs(dir.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const u = new Vector3().crossVectors(dir, ref).normalize();
    const v = new Vector3().crossVectors(dir, u).normalize();
    for (let i = 0; i < ridges; i++) {
      const ang = (i / ridges) * Math.PI * 2;
      const off = u.clone().multiplyScalar(Math.cos(ang) * radius).addScaledVector(v, Math.sin(ang) * radius);
      const p0 = a.clone().add(off).addScaledVector(dir, len * 0.08);
      const p1 = b.clone().add(off).addScaledVector(dir, -len * 0.08);
      rod([p0.x, p0.y, p0.z], [p1.x, p1.y, p1.z], ridgeRadius, material, 6);
    }
  }

  function lens(z, y, radius, material, segments = 32, x = 0) {
    const geometry = new CircleGeometry(radius, segments);
    geometry.translate(x, y, z);
    add(geometry, material, { preserveUV: true });
  }

  function lensPane(z, y, w, h, material, x = 0) {
    const g = new PlaneGeometry(w, h);
    g.translate(x, y, z);
    add(g, material, { preserveUV: true });
  }

  function rod(a, b, radius, material, segments = 16) {
    tube([[0, 0], [0, radius * 0.84], [0.08, radius], [0.92, radius], [1, radius * 0.86], [1, 0]], a, b, material, segments);
  }

  function rivet(x, y, z, sign, radius = 0.0029, mat) {
    tube([[0, radius * 0.92], [0.45, radius], [0.82, radius * 0.72], [1, 0]], [x, y, z], [x + sign * 0.0020, y, z], mat, 10);
  }

  function hexScrew(x, y, z, sign, radius = 0.0032, matHead, matRecess) {
    tube([[0, radius * 0.85], [0.25, radius], [0.80, radius], [1, radius * 0.75], [1, 0]], [x, y, z], [x + sign * 0.0018, y, z], matHead, 10);
    tube([[0, radius * 0.46], [1, radius * 0.46]], [x + sign * 0.0017, y, z], [x + sign * 0.00195, y, z], matRecess, 6);
  }

  function decalPlane(x, y, z, length, height, sign, mat) {
    const g = new PlaneGeometry(length, height);
    g.rotateY(sign > 0 ? Math.PI / 2 : -Math.PI / 2);
    g.translate(x, y, z);
    add(g, mat, { preserveUV: true });
  }

  // Authentic MIL-STD-1913 Picatinny rail along Z (orient: 'top' | 'bottom' | 'left' | 'right').
  function picatinnyRail({ zStart, zEnd, y, x = 0, orient = 'top', matBase, matTeeth, pitch = 0.0112, width = 0.0218, height = 0.0072 }) {
    const zMin = Math.min(zStart, zEnd), zMax = Math.max(zStart, zEnd);
    const len = zMax - zMin, zMid = (zMin + zMax) * 0.5;
    const count = Math.max(2, Math.floor(len / pitch));
    const step = len / count;
    const toothLen = step * 0.56;
    if (orient === 'top' || orient === 'bottom') {
      const dir = orient === 'top' ? 1 : -1;
      box(zMid, y + dir * height * 0.30, len, height * 0.62, width * 0.72, matBase, x, 0.0006);
      for (let i = 0; i < count; i++) {
        const zt = zMin + (i + 0.5) * step;
        box(zt, y + dir * height * 0.78, toothLen, height * 0.44, width, matTeeth, x, 0.0005);
      }
    } else {
      const dir = orient === 'right' ? 1 : -1;
      box(zMid, y, len, width * 0.72, height * 0.62, matBase, x + dir * height * 0.30, 0.0006);
      for (let i = 0; i < count; i++) {
        const zt = zMin + (i + 0.5) * step;
        box(zt, y, toothLen, width, height * 0.44, matTeeth, x + dir * height * 0.78, 0.0005);
      }
    }
  }

  // Silky-smooth contoured ergonomic pistol grip (optional A2 finger bump, beavertail backstrap, smooth palm swell — NO boxy side slab!)
  function sculptedGrip({
    zTop = 0.098, yTop = 0.006, angle = 0.33, len = 0.116,
    matGrip, matCap, matTrim = null, fingerNub = false, beavertail = true,
  }) {
    const stations = [];
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const swell = Math.sin(t * Math.PI);
      const backCurve = beavertail && t < 0.25 ? (0.25 - t) * 0.022 : 0;
      const cz = zTop + Math.sin(angle) * len * t + swell * 0.0045 + backCurve * 0.45;
      const cy = yTop - Math.cos(angle) * len * t;
      const rx = 0.0142 + swell * 0.0036 - t * 0.0008;
      const rzFront = 0.0215 + (fingerNub && t > 0.22 && t < 0.42 ? Math.sin((t - 0.22) / 0.20 * Math.PI) * 0.0055 : 0);
      const rzBack = 0.0220 + swell * 0.0042 + backCurve;
      const pts = [];
      const segs = 20;
      for (let k = 0; k < segs; k++) {
        const a = (k / segs) * Math.PI * 2;
        const x = Math.cos(a) * rx;
        const s = Math.sin(a);
        const dz = s >= 0 ? s * rzBack : s * rzFront;
        pts.push([x, cy + dz * Math.sin(angle), cz + dz * Math.cos(angle)]);
      }
      stations.push(pts);
    }
    loftPath(stations, matGrip, { capStart: true, capEnd: true, smoothSides: true, flipWinding: true });
    // Sculpted flared baseplate cap
    const endZ = zTop + Math.sin(angle) * len;
    const endY = yTop - Math.cos(angle) * len;
    rotatedBox(endZ, endY, 0, 0.048, 0.0085, 0.031, -angle, matCap, 0.0018);
    if (matTrim) {
      // Subtle molded grip serration ribs flush along front strap
      for (let i = 2; i <= 7; i++) {
        const t = i / 9.5;
        const cz = zTop + Math.sin(angle) * len * t - Math.cos(angle) * 0.0196;
        const cy = yTop - Math.cos(angle) * len * t - Math.sin(angle) * 0.0196;
        rotatedBox(cz, cy, 0, 0.0020, 0.0028, 0.019, -angle, matTrim, 0.0004);
      }
    }
  }

  // Crisp glowing laser-etched optic reticle primitives (dot, holo ring-dot, chevron, mil-dot crosshair)
  function reticleDot(z, y, mat, size = 0.0011) {
    box(z, y, 0.0005, size, size, mat, 0, 0.00008);
  }
  function reticleHoloRing(z, y, mat, r = 0.0044) {
    reticleDot(z, y, mat, 0.00095);
    for (let i = 0; i < 20; i++) {
      const a0 = (i / 20) * Math.PI * 2, a1 = ((i + 1) / 20) * Math.PI * 2;
      rod([Math.cos(a0) * r, y + Math.sin(a0) * r, z], [Math.cos(a1) * r, y + Math.sin(a1) * r, z], 0.00024, mat, 6);
    }
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      rod([dx * (r - 0.0003), y + dy * (r - 0.0003), z], [dx * (r + 0.0018), y + dy * (r + 0.0018), z], 0.00028, mat, 6);
    }
  }
  function reticleChevron(z, y, mat) {
    reticleDot(z, y + 0.0003, mat, 0.00085);
    for (const s of [-1, 1]) {
      rod([s * 0.0006, y - 0.0004, z], [s * 0.0038, y - 0.0036, z], 0.00034, mat, 6);
    }
    // Fine BDC drop stadia ticks below chevron
    rod([0, y - 0.0046, z], [0, y - 0.0138, z], 0.00022, mat, 6);
    for (const [dy, hw] of [[-0.0068, 0.0036], [-0.0098, 0.0028], [-0.0128, 0.0020]]) {
      box(z, y + dy, 0.0005, 0.00028, hw, mat, 0, 0.00005);
    }
  }
  function reticleMilDot(z, y, mat, span = 0.036) {
    reticleDot(z, y, mat, 0.00085);
    box(z, y, 0.0005, 0.00026, span, mat, 0, 0.00005);
    box(z, y, 0.0005, span, 0.00026, mat, 0, 0.00005);
    for (const d of [-0.012, -0.008, -0.004, 0.004, 0.008, 0.012]) {
      box(z, y, 0.0005, 0.00095, 0.00038, mat, d, 0.00005);
      box(z, y + d, 0.0005, 0.00038, 0.00095, mat, 0, 0.00005);
    }
  }

  async function exportGlb(outputUrl, { minTris = 5000, maxTris = 85000, compress = true } = {}) {
    let factoryTriangles = 0;
    let totalTriangles = 0;
    for (const [grp, materials] of batches) {
      let triangles = 0;
      for (const [material, pieces] of materials) {
        if (!pieces.length) continue;
        const merged = mergeGeometries(pieces, false);
        if (!merged) throw Error(`Unable to merge ${rootName} geometry: ${grp.name} / ${material.name}`);
        const mesh = new Mesh(mergeVertices(merged), material);
        mesh.name = `${grp.name} / ${material.name}`;
        if (metalSet.has(material)) mesh.userData.camoSurface = 'metal';
        else if (polymerSet.has(material)) mesh.userData.camoSurface = 'polymer';
        triangles += mesh.geometry.index.count / 3;
        grp.add(mesh);
      }
      if (grp.parent === root) factoryTriangles += triangles;
      totalTriangles += triangles;
    }
    if (factoryTriangles < minTris || factoryTriangles > maxTris) {
      throw Error(`${rootName} factory exterior triangle count out of range: ${factoryTriangles}`);
    }
    const factoryScene = new Scene();
    factoryScene.name = factorySceneName;
    factoryScene.add(root);
    const rawBytes = Buffer.from(await new GLTFExporter().parseAsync([factoryScene, attachmentScene], { binary: true }));
    const finalBytes = compress ? await compressGlb(rawBytes) : rawBytes;
    await fs.writeFile(outputUrl, finalBytes);
    console.log(
      `${rootName} GLB -> ${factoryTriangles} factory tris (${totalTriangles} total), ` +
      `${(rawBytes.length / 1024).toFixed(0)} KB raw -> ${(finalBytes.length / 1024).toFixed(0)} KB compressed.`
    );
    return { factoryTriangles, totalTriangles, bytes: finalBytes.length };
  }

  return {
    root, parts, attachmentScene, batches,
    setPart, group, add,
    loftRings, loftPath, ovalRing, chamferRing, outline, circlePoints,
    side, box, rotatedBox, roundedRect, tube, sleeve, hollowTube, knurledCollar,
    lens, lensPane, rod, rivet, hexScrew, decalPlane, picatinnyRail, sculptedGrip,
    reticleDot, reticleHoloRing, reticleChevron, reticleMilDot,
    exportGlb,
  };
}
