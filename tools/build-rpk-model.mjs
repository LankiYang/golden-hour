// High-detail mil-spec Soviet RPK-74M light machine gun & 11 sculpted tactical attachments.
// Features welded smooth-normal parametric lofted curves (arched ribbed dust cover, 2-piece Russian
// laminated wood handguard, ergonomic Bakelite pistol grip, lofted clubfoot buttstock, curved
// trapezoidal magazines), micro-grain parkerized steel / wood / stippled polymer normal maps,
// gleaming brushed-steel bolt carrier & upturned AK charging handle, stamped selector lever,
// laser-etched Cyrillic/serial markings, under-barrel cleaning rod, and 11 finely sculpted attachments.

import fs from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import {
  BufferGeometry, CanvasTexture, CircleGeometry, DataTexture, DoubleSide, ExtrudeGeometry,
  Float32BufferAttribute, Group, LatheGeometry, Matrix4, Mesh, MeshStandardMaterial, Path,
  PlaneGeometry, RepeatWrapping, RGBAFormat, Scene, Shape, SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { installCanvasEnvironment } from './map-source/canvas-env.mjs';

installCanvasEnvironment();

const root = new Group();
root.name = 'RPK_74';
const partNames = ['Receiver', 'Barrel', 'Handguard', 'GasSystem', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Bipod'];
const parts = Object.fromEntries(partNames.map(name => {
  const group = new Group(); group.name = name; root.add(group); return [name, group];
}));
const attachmentScene = new Scene();
attachmentScene.name = 'RPK attachments';
const batches = new Map([...Object.values(parts)].map(group => [group, new Map()]));
let part = parts.Receiver;

// =========================================================================
// 1. PROCEDURAL MICRO-SURFACE NORMAL MAPS, SOVIET AMBER LAMINATE WOOD & MARKINGS
// =========================================================================
let seed = 0x7474b7;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };

function buildNormalTexture(size, heightFn, strength = 0.35) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = heightFn(x, y, size);
  const px = new Uint8Array(size * size * 4);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const n = new Vector3(dx, dy, 1).normalize();
      const idx = (y * size + x) * 4;
      px[idx]     = Math.round(127.5 * (1 + n.x));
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

const metalNoise = Array.from({ length: 96 * 96 }, rnd);
const metalNormal = buildNormalTexture(96, (x, y, s) => {
  const fine = metalNoise[y * s + x];
  const brush = Math.sin(y * 1.9) * 0.12 + Math.sin(y * 4.5 + x * 0.08) * 0.07;
  return fine * 0.80 + brush;
}, 0.34);

const gripNormal = buildNormalTexture(64, (x, y) => {
  const u = (x + y) % 8, v = (x - y + 64) % 8;
  const pyramid = Math.min(u, 8 - u, v, 8 - v) / 4;
  return pyramid * 0.86 + rnd() * 0.14;
}, 1.25);

// Rich Warm Iconic Soviet Russian Shellac Amber-Chestnut Laminated Birch Plywood
const woodW = 512, woodH = 512;
const woodCanvas = createCanvas(woodW, woodH);
const wctx = woodCanvas.getContext('2d');
const wGrad = wctx.createLinearGradient(0, 0, 0, woodH);
wGrad.addColorStop(0.00, '#8d3e17');
wGrad.addColorStop(0.25, '#b25823');
wGrad.addColorStop(0.50, '#783111');
wGrad.addColorStop(0.75, '#a84f1e');
wGrad.addColorStop(1.00, '#8d3e17');
wctx.fillStyle = wGrad;
wctx.fillRect(0, 0, woodW, woodH);
// Signature Soviet laminated birch veneer strata (alternating golden honey & deep dark-russet glue plies)
for (let layer = 0; layer < 28; layer++) {
  const yBase = (layer / 28) * woodH;
  wctx.strokeStyle = layer % 3 === 0 ? 'rgba(46,14,4,0.56)' : 'rgba(226,136,56,0.34)';
  wctx.lineWidth = 3.0 + rnd() * 5.0;
  wctx.beginPath();
  wctx.moveTo(0, yBase);
  for (let x = 0; x <= woodW; x += 32) {
    wctx.lineTo(x, yBase + Math.sin(x * 0.022 + layer * 0.72) * 5.0 + (rnd() - 0.5) * 2.0);
  }
  wctx.stroke();
}
// Fine oiled wood pore grain lines
for (let i = 0; i < 1500; i++) {
  const y = rnd() * woodH;
  const darkFiber = rnd() > 0.44;
  wctx.strokeStyle = darkFiber
    ? `rgba(${54 + Math.floor(rnd() * 32)},${18 + Math.floor(rnd() * 14)},${5 + Math.floor(rnd() * 8)},${0.11 + rnd() * 0.18})`
    : `rgba(${222 + Math.floor(rnd() * 24)},${132 + Math.floor(rnd() * 34)},${52 + Math.floor(rnd() * 22)},${0.09 + rnd() * 0.17})`;
  wctx.lineWidth = 0.5 + rnd() * 1.4;
  wctx.beginPath();
  wctx.moveTo(0, y);
  wctx.bezierCurveTo(160, y + (rnd() - 0.5) * 8, 350, y + (rnd() - 0.5) * 8, woodW, y + (rnd() - 0.5) * 4);
  wctx.stroke();
}
const woodTexture = new CanvasTexture(woodCanvas);
woodTexture.colorSpace = SRGBColorSpace;
woodTexture.wrapS = woodTexture.wrapT = RepeatWrapping;
woodTexture.repeat.set(1.6, 1.4);

const woodNormal = buildNormalTexture(96, (x, y) => {
  return Math.sin(y * 0.45 + Math.sin(x * 0.12) * 1.6) * 0.42 + Math.sin(y * 2.3) * 0.24 + rnd() * 0.18;
}, 0.48);

// Authentic Soviet Tula / Izhmash Marbled Russet-Mahogany AG-4S Bakelite Resin Texture
const bakeW = 256, bakeH = 256;
const bakeCanvas = createCanvas(bakeW, bakeH);
const bctx = bakeCanvas.getContext('2d');
const bGrad = bctx.createLinearGradient(0, 0, bakeW, bakeH);
bGrad.addColorStop(0.0, '#6a2312');
bGrad.addColorStop(0.5, '#823017');
bGrad.addColorStop(1.0, '#5e1e0f');
bctx.fillStyle = bGrad;
bctx.fillRect(0, 0, bakeW, bakeH);
for (let i = 0; i < 42; i++) {
  const y0 = rnd() * bakeH;
  bctx.strokeStyle = i % 3 === 0 ? 'rgba(34, 9, 4, 0.46)' : 'rgba(176, 78, 34, 0.26)';
  bctx.lineWidth = 2.0 + rnd() * 6.0;
  bctx.beginPath();
  bctx.moveTo(-20, y0);
  bctx.bezierCurveTo(70, y0 + (rnd() - 0.5) * 54, 180, y0 + (rnd() - 0.5) * 54, bakeW + 20, y0 + (rnd() - 0.5) * 32);
  bctx.stroke();
}
for (let i = 0; i < 600; i++) {
  bctx.fillStyle = rnd() > 0.5 ? 'rgba(32, 9, 4, 0.22)' : 'rgba(198, 96, 44, 0.16)';
  bctx.fillRect(rnd() * bakeW, rnd() * bakeH, 1 + rnd() * 3, 1 + rnd() * 1.5);
}
const bakeliteTexture = new CanvasTexture(bakeCanvas);
bakeliteTexture.colorSpace = SRGBColorSpace;
bakeliteTexture.wrapS = bakeliteTexture.wrapT = RepeatWrapping;
bakeliteTexture.repeat.set(1.4, 1.4);

const bakeliteNormal = buildNormalTexture(64, (x, y) => {
  return Math.sin(x * 0.28 + Math.sin(y * 0.24) * 1.8) * 0.30 + rnd() * 0.32;
}, 0.26);

function makeMarkingsTex(sideType) {
  const isSel = sideType === 'selector';
  const c = createCanvas(isSel ? 128 : 512, 96);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  if (sideType === 'left') {
    ctx.strokeStyle = 'rgba(222, 215, 198, 0.90)';
    ctx.fillStyle = 'rgba(222, 215, 198, 0.92)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(18, 14); ctx.lineTo(58, 14); ctx.lineTo(58, 54); ctx.lineTo(38, 78); ctx.lineTo(18, 54);
    ctx.closePath(); ctx.stroke();
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('★', 23, 54);
    ctx.font = 'bold 42px monospace';
    ctx.fillText('RPK-74M', 76, 46);
    ctx.font = 'bold 25px monospace';
    ctx.fillStyle = 'rgba(232, 190, 112, 0.92)';
    ctx.fillText('5.45×39 · SN 79-0627', 76, 82);
  } else if (sideType === 'right') {
    ctx.fillStyle = 'rgba(226, 218, 200, 0.90)';
    ctx.font = 'bold 34px monospace';
    ctx.fillText('MOLOT · RPK-74', 24, 42);
    ctx.font = 'bold 24px monospace';
    ctx.fillStyle = 'rgba(232, 190, 112, 0.88)';
    ctx.fillText('5.45×39 · 1979', 24, 78);
  } else {
    ctx.fillStyle = 'rgba(228, 222, 206, 0.94)';
    ctx.font = 'bold 36px monospace';
    ctx.fillText('АВ', 24, 36);
    ctx.fillText('ОД', 24, 84);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function makeSightLadderTex() {
  const c = createCanvas(128, 256);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1d2024';
  ctx.fillRect(0, 0, 128, 256);
  ctx.fillStyle = '#ded5be';
  ctx.font = 'bold 18px monospace';
  for (let i = 1; i <= 10; i++) {
    const y = 240 - i * 21;
    ctx.fillRect(28, y - 5, 72, 2);
    if (i % 2 === 0) ctx.fillText(String(i), 8, y);
    else ctx.fillText(String(i), 104, y);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

// =========================================================================
// 2. AAA MIL-SPEC WEAPON MATERIALS
// =========================================================================
const parkerized = new MeshStandardMaterial({
  name: 'Parkerized steel', color: 0x2d3237, metalness: 0.74, roughness: 0.40,
  normalMap: metalNormal, normalScale: new Vector2(0.28, 0.28), vertexColors: true,
});
const receiverMetal = new MeshStandardMaterial({
  name: 'Stamped receiver', color: 0x3b4046, metalness: 0.68, roughness: 0.44,
  normalMap: metalNormal, normalScale: new Vector2(0.24, 0.24), vertexColors: true,
});
const edgeMetal = new MeshStandardMaterial({
  name: 'Brushed bolt steel', color: 0xa4acb3, metalness: 0.88, roughness: 0.26,
  normalMap: metalNormal, normalScale: new Vector2(0.16, 0.16), vertexColors: true,
});
const dark = new MeshStandardMaterial({
  name: 'Recessed parts', color: 0x121518, metalness: 0.22, roughness: 0.76, vertexColors: true,
});
const wood = new MeshStandardMaterial({
  name: 'Oiled Russian laminate wood', color: 0xffffff, map: woodTexture,
  normalMap: woodNormal, normalScale: new Vector2(0.42, 0.42),
  roughness: 0.38, metalness: 0.05, vertexColors: true,
});
const bakelite = new MeshStandardMaterial({
  name: 'Soviet Bakelite', color: 0xffffff, map: bakeliteTexture,
  normalMap: bakeliteNormal, normalScale: new Vector2(0.28, 0.28),
  metalness: 0.06, roughness: 0.36, vertexColors: true,
});
const polymer = new MeshStandardMaterial({
  name: 'Stippled tactical polymer', color: 0x23272c, metalness: 0.06, roughness: 0.74,
  normalMap: gripNormal, normalScale: new Vector2(0.62, 0.62), vertexColors: true,
});
const brassAccent = new MeshStandardMaterial({
  name: 'Machined brass accents', color: 0xd0a24e, metalness: 0.80, roughness: 0.30, vertexColors: true,
});
const markingLeftMat = new MeshStandardMaterial({
  name: 'Receiver markings L', map: makeMarkingsTex('left'), transparent: true, alphaTest: 0.05,
  roughness: 0.42, metalness: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
});
const markingRightMat = new MeshStandardMaterial({
  name: 'Receiver markings R', map: makeMarkingsTex('right'), transparent: true, alphaTest: 0.05,
  roughness: 0.42, metalness: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
});
const markingSelMat = new MeshStandardMaterial({
  name: 'Selector markings', map: makeMarkingsTex('selector'), transparent: true, alphaTest: 0.05,
  roughness: 0.42, metalness: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
});
const sightLadderMat = new MeshStandardMaterial({
  name: 'Tangent sight ladder', map: makeSightLadderTex(), roughness: 0.42, metalness: 0.55,
});
const glass = new MeshStandardMaterial({
  name: 'Optic glass', color: 0x1a4842, metalness: 0.14, roughness: 0.06,
  transparent: true, opacity: 0.10, depthWrite: false, side: DoubleSide,
});
const reticleMat = new MeshStandardMaterial({
  name: 'Optic reticle', color: 0xff6229, emissive: 0xff4c18, emissiveIntensity: 3.8,
  roughness: 0.2, side: DoubleSide,
});

// =========================================================================
// 3. GEOMETRY & SMOOTH-NORMAL PARAMETRIC LOFT PRIMITIVES
// =========================================================================
function add(geometry, material, { preserveUV = false, noWear = false } = {}) {
  if (geometry.index) {
    const indices = geometry.index.array, position = geometry.attributes.position;
    const valid = [], a = new Vector3(), b = new Vector3(), c = new Vector3();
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
  const position = mesh.attributes.position, normal = mesh.attributes.normal;
  let uv = mesh.attributes.uv;
  if (!uv) {
    uv = new Float32BufferAttribute(new Float32Array(position.count * 2), 2);
    mesh.setAttribute('uv', uv);
  }
  if (material.vertexColors) {
    const colors = new Float32Array(position.count * 3);
    const isMetal = material === receiverMetal || material === parkerized || material === edgeMetal;
    const isWood = material === wood;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      const nx = Math.abs(normal.getX(i)), ny = Math.abs(normal.getY(i)), nz = Math.abs(normal.getZ(i));
      const face = Math.max(nx, ny, nz);
      if (!preserveUV) {
        const sc = isWood ? 4.2 : material === bakelite ? 7.5 : material === polymer ? 28 : 38;
        uv.setXY(i, (face === nz ? x : z) * sc, (face === ny ? x : y) * sc);
      }
      const edgeWear = isMetal && !noWear ? (1 - face) * 0.24 : 0;
      const ao = isWood
        ? 0.96 + 0.08 * Math.max(-0.4, Math.min(1, normal.getY(i) * 0.5 + 0.5))
        : 0.89 + 0.09 * Math.max(-0.5, Math.min(1, normal.getY(i) * 0.6 + 0.4));
      const grain = 0.97 + 0.03 * Math.sin(z * 115 + y * 77 + x * 63);
      const v = Math.min(1.22, (ao + edgeWear) * grain);
      colors.set([v, v, v], i * 3);
    }
    mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
  }
  const groups = batches.get(part);
  if (!groups.has(material)) groups.set(material, []);
  groups.get(material).push(mesh);
}

// Smooth-Normal Indexed Multi-Station Cross-Section Loft!
// Welds shared ring vertices BEFORE computing vertex normals so curved dust covers,
// wood handguards, grips, stocks & magazines render silky-smooth (zero polygon facets!).
function loftRings(stations, material, { capStart = true, capEnd = true, smoothSides = true } = {}) {
  const nRings = stations.length;
  const nPts = stations[0].length;
  const zFirst = stations[0][0][2], zLast = stations[nRings - 1][0][2];
  const rings = zLast < zFirst ? [...stations].reverse() : stations;

  // Build indexed side shell so computeVertexNormals averages smoothly across shared vertices!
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

  // Crisp flat end caps (kept separate from side vertices so end edges stay sharp & clean!)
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

function ovalRing(z, cy, rx, ry, segs = 24, { topFlat = 0, botFlat = 0, pinchTop = 1, pinchBot = 1, xOff = 0 } = {}) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const xScale = sa > 0 ? (1 - (1 - pinchTop) * sa) : (1 - (1 - pinchBot) * (-sa));
    let x = xOff + ca * rx * xScale;
    let y = cy + sa * ry;
    if (topFlat > 0 && sa > 0) y = cy + Math.min(sa * ry, ry * (1 - topFlat));
    if (botFlat > 0 && sa < 0) y = cy + Math.max(sa * ry, -ry * (1 - botFlat));
    pts.push([x, y, z]);
  }
  return pts;
}

function outline(points, Type = Shape) {
  const shape = new Type(); shape.moveTo(...points[0]);
  for (const point of points.slice(1)) shape.lineTo(...point);
  shape.closePath(); return shape;
}
function side(points, width, material, x = 0, holes = [], bevel = 0.0011, segments = 2, matrix = null) {
  const shape = outline(points);
  shape.holes.push(...holes.map(hole => outline(hole, Path)));
  const b = Math.min(bevel, Math.max(0, width * 0.42));
  const geometry = new ExtrudeGeometry(shape, {
    depth: Math.max(0.0002, width - 2 * b), bevelEnabled: b > 0,
    bevelThickness: b, bevelSize: b, bevelSegments: segments,
  });
  geometry.rotateY(-Math.PI / 2).translate(x + width / 2 - b, 0, 0);
  if (matrix) geometry.applyMatrix4(matrix);
  add(geometry, material);
}
function box(z, y, length, height, width, material, x = 0, bevel = 0.0009) {
  side([[z - length / 2, y - height / 2], [z + length / 2, y - height / 2],
    [z + length / 2, y + height / 2], [z - length / 2, y + height / 2]], width, material, x, [], bevel, 2);
}
function rotatedBox(z, y, x, length, height, width, rotX, material, bevel = 0.0007) {
  const m = new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationX(rotX));
  side([[-length / 2, -height / 2], [length / 2, -height / 2], [length / 2, height / 2], [-length / 2, height / 2]],
    width, material, 0, [], bevel, 2, m);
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
function sleeve(z0, z1, y, radius, material, segments = 32, detail = 0.08) {
  tube([[0, 0], [0, radius * 0.86], [detail, radius], [1 - detail, radius], [1, radius * 0.88], [1, 0]], [0, y, z0], [0, y, z1], material, segments);
}
function hollowTube(z0, z1, y, rIn, rOut, material, segments = 40) {
  tube([[0, rIn], [0, rOut], [0.05, rOut], [0.95, rOut], [1, rOut], [1, rIn], [0, rIn]], [0, y, z0], [0, y, z1], material, segments);
}
function lens(z, y, radius, material, segments = 36) {
  const geometry = new CircleGeometry(radius, segments);
  geometry.translate(0, y, z);
  add(geometry, material, { preserveUV: true });
}
function rod(a, b, radius, material, segments = 18) {
  tube([[0, 0], [0, radius * 0.84], [0.08, radius], [0.92, radius], [1, radius * 0.86], [1, 0]], a, b, material, segments);
}
function rivet(x, y, z, sign, radius = 0.0029, mat = parkerized) {
  tube([[0, radius * 0.92], [0.45, radius], [0.82, radius * 0.72], [1, 0]], [x, y, z], [x + sign * 0.0020, y, z], mat, 12);
}
function hexScrew(x, y, z, sign, radius = 0.0034) {
  tube([[0, radius * 0.85], [0.25, radius], [0.80, radius], [1, radius * 0.75], [1, 0]], [x, y, z], [x + sign * 0.0018, y, z], edgeMetal, 10);
  tube([[0, radius * 0.48], [1, radius * 0.48]], [x + sign * 0.0017, y, z], [x + sign * 0.00195, y, z], dark, 6);
}
function decalPlane(x, y, z, length, height, sign, mat) {
  const g = new PlaneGeometry(length, height);
  g.rotateY(sign > 0 ? Math.PI / 2 : -Math.PI / 2);
  g.translate(x, y, z);
  add(g, mat, { preserveUV: true });
}
function group(name) {
  const value = new Group(); value.name = name; attachmentScene.add(value); batches.set(value, new Map()); return value;
}

// =========================================================================
// 4. RPK-74M RECEIVER: TRUE 36mm STAMPED STEEL + SILKY SMOOTH ARCHED RIBBED
//    DUST COVER + BRUSHED BOLT CARRIER & HOOK CHARGING HANDLE + AK SELECTOR!
// =========================================================================
part = parts.Receiver;

// Lower stamped-steel AK/RPK receiver shell (true realistic 36mm width!)
side([[-.140, .058], [-.136, .016], [-.112, .009], [.126, .009], [.144, .018], [.146, .058]], 0.037, receiverMetal, 0, [], 0.0020, 3);
// Sculpted Beveled RPK Bulged Front Trunnion (43mm forged swell blending smoothly into receiver!)
side([[-.144, .058], [-.142, .015], [-.090, .014], [-.084, .022], [-.084, .058]], 0.043, parkerized, 0, [], 0.0028, 4);

// Silky-Smooth Welded-Normal Arched Stamped-Steel RPK Dust Cover (26 arch segs — zero facets!)
{
  const coverZ = [-.118, -.092, -.058, -.018, .024, .066, .106, .130, .145];
  const makeCoverRing = (z, ribBoost = 0) => {
    const tEnd = Math.max(0, (z - 0.118) / 0.028);
    const rx = (0.0188 + ribBoost) * (1 - tEnd * 0.06);
    const yBase = 0.056;
    const crownH = (0.035 + ribBoost * 1.3) * (1 - tEnd * 0.10);
    const pts = [];
    const archSegs = 26;
    for (let i = 0; i <= archSegs; i++) {
      const a = (i / archSegs) * Math.PI;
      pts.push([Math.cos(a) * rx, yBase + Math.sin(a) * crownH, z]);
    }
    pts.push([-rx * 0.88, yBase - 0.002, z], [rx * 0.88, yBase - 0.002, z]);
    return pts;
  };
  loftRings(coverZ.map(z => makeCoverRing(z, 0)), receiverMetal);

  // 3 Smoothly Sculpted Transverse Stamped Rib Rings on the arched RPK dust cover!
  for (const rz of [-.044, .008, .060]) {
    loftRings([
      makeCoverRing(rz - 0.008, 0.0001),
      makeCoverRing(rz - 0.0035, 0.0014),
      makeCoverRing(rz + 0.0035, 0.0014),
      makeCoverRing(rz + 0.008, 0.0001),
    ], receiverMetal, { capStart: false, capEnd: false });
  }
  // Rear recoil-spring dust cover release button protruding cleanly out of rear tang
  box(0.148, 0.067, 0.010, 0.012, 0.013, edgeMetal, 0, 0.0014);
}

// Recessed Right-Side Ejection Port + Gleaming Brushed-Steel Bolt Carrier + Upturned AK Charging Handle!
side(roundedRect(-.032, .056, .110, .020, .005), 0.003, dark, 0.0182, [], 0.0005, 1);
side(roundedRect(-.036, .057, .090, .0145, .004), 0.0034, edgeMetal, 0.0192, [], 0.0008, 2);
box(-.044, .057, .054, .0034, .0016, dark, 0.0210, 0.0003);
// Upturned Hook AK Charging Handle (tapered organic sweep!)
rod([0.017, 0.056, -0.067], [0.035, 0.057, -0.064], 0.0042, edgeMetal, 16);
rod([0.035, 0.057, -0.064], [0.045, 0.063, -0.058], 0.0048, edgeMetal, 16);
tube([[0, 0.0048], [0.55, 0.0058], [1, 0.0034], [1, 0]], [0.042, 0.061, -0.060], [0.048, 0.068, -0.054], edgeMetal, 16);

// Iconic Stamped AK Safety / Fire-Selector Lever on Right Receiver Side!
rivet(0.0186, 0.038, 0.098, 1, 0.0048, parkerized);
side([[.102, .033], [.102, .043], [-.022, .048], [-.032, .043], [-.028, .037], [.092, .033]], 0.0030, parkerized, 0.0200, [], 0.0007, 1);
box(-.024, .040, .014, .0036, .0075, receiverMetal, 0.0232, 0.0008);
box(-.024, .0422, .012, .0010, .0065, edgeMetal, 0.0235, 0.0002);
for (const dy of [0.048, 0.031]) box(-.026, dy, .008, .0022, .0015, dark, 0.0188, 0.0002);

// Authentic Stamped RPK Receiver Rivets, Axis Pins, Magwell Dimples & Left Side Dovetail Optic Rail!
for (const s of [-1, 1]) {
  const rx = s * 0.0184;
  const tx = s * 0.0214;
  for (const [z, y] of [[-.126, .047], [-.126, .024], [-.098, .024]]) rivet(tx, y, z, s, 0.0030, edgeMetal);
  for (const [z, y] of [[.024, .031], [.054, .027], [.118, .044], [.134, .025]]) rivet(rx, y, z, s, 0.0028, edgeMetal);
  side(roundedRect(-.056, .027, .042, .010, .004), 0.0020, dark, s * 0.0184, [], 0.0005, 1);
}
// Left-side authentic Soviet dovetail side-optic mount rail plate
side([[-.045, .022], [.088, .022], [.096, .034], [.088, .045], [-.045, .045], [-.052, .034]], 0.0052, parkerized, -0.0208, [], 0.0010, 2);
side(roundedRect(.020, .0335, .088, .009, .003), 0.0018, dark, -0.0230, [], 0.0004, 1);
for (const rz of [-.034, .022, .076]) rivet(-0.0235, 0.0335, rz, -1, 0.0024, edgeMetal);

// Cleanly Visible Laser-Etched / Stamped Receiver Markings ABOVE left rail & beside right selector!
decalPlane(-0.0191, 0.0512, 0.014, 0.094, 0.012, -1, markingLeftMat);
decalPlane(0.0191, 0.0185, 0.072, 0.072, 0.0105, 1, markingRightMat);
decalPlane(0.0191, 0.0390, -0.046, 0.018, 0.013, 1, markingSelMat);

// Continuous Sleek True 21mm MIL-STD-1913 Top Picatinny Rail spanning z=-0.132..+0.120 (chamfered rear tail!)
side([[-.136, .086], [.124, .086], [.118, .097], [-.134, .097]], 0.021, parkerized, 0, [], 0.0010, 2);
for (let i = 0; i < 22; i++) {
  box(-.128 + i * 0.0112, .100, 0.0050, 0.0044, 0.0225, receiverMetal, 0, 0.0005);
}

// Forward Magazine Well Collar, Paddle Release Latch, Open Trigger Guard & Curved Machined Trigger
side([[-.112, .012], [-.106, -.016], [-.094, -.022], [-.020, -.022], [-.012, -.010], [-.008, .012]], 0.038, parkerized, 0, [], 0.0018, 2);
side([[-.012, .009], [.008, .009], [.010, -.018], [-.004, -.028], [-.011, -.022]], 0.011, parkerized, 0, [], 0.0010, 2);
box(-.002, -.018, .007, .018, .016, edgeMetal, 0, 0.0008);
side([[.012, .010], [.084, .010], [.092, -.022], [.082, -.054], [.068, -.062], [.018, -.062], [.008, -.048], [.010, -.018]],
  0.0095, parkerized, 0, [[[0.018, -.016], [0.018, -.052], [0.068, -.053], [0.080, -.044], [0.080, -.016]]], 0.0011, 2);
side([[.042, -.014], [.050, -.014], [.054, -.034], [.061, -.049], [.055, -.052], [.045, -.038], [.041, -.024]], 0.0052, edgeMetal, 0, [], 0.0006, 2);

// Silky-Smooth Contoured Ergonomic Soviet Bakelite Pistol Grip (sleek flush receiver ferrule, zero overhanging block!)
{
  const gripStations = [
    { z: 0.109, y: 0.008,  rx: 0.0140, ry: 0.020 }, // seats cleanly INSIDE receiver bottom!
    { z: 0.112, y: -0.006, rx: 0.0145, ry: 0.021 },
    { z: 0.116, y: -0.024, rx: 0.0138, ry: 0.0195 }, // ergonomic thumb web
    { z: 0.125, y: -0.052, rx: 0.0168, ry: 0.0225 }, // contoured palm swell
    { z: 0.134, y: -0.078, rx: 0.0160, ry: 0.0215 },
    { z: 0.141, y: -0.098, rx: 0.0156, ry: 0.0230 }, // flared base heel
  ];
  const makeGripRing = st => {
    const pts = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const gx = Math.cos(a) * st.rx;
      const gz = Math.sin(a) * st.ry;
      pts.push([gx, st.y + gz * 0.30, st.z + gz * 0.95]);
    }
    return pts;
  };
  // Slim flush stamped steel ferrule collar hugging top of grip
  loftRings([makeGripRing(gripStations[0]), makeGripRing(gripStations[1])], parkerized);
  // Smooth ergonomic Bakelite grip body
  loftRings(gripStations.slice(1).map(makeGripRing), bakelite);
  // Clean angled steel grip base cap
  rotatedBox(0.142, -0.100, 0, 0.028, 0.0045, 0.024, -0.28, parkerized, 0.0008);
}

// =========================================================================
// 5. HEAVY STEPPED RPK BARREL + UNDER-BARREL CLEANING ROD + FRONT SIGHT TOWER
// =========================================================================
part = parts.Barrel;
tube([
  [0.00, 0.021], [0.06, 0.020], [0.22, 0.018], [0.26, 0.0160], [0.30, 0.0146],
  [0.86, 0.0134], [0.92, 0.0142], [0.97, 0.0128], [1.00, 0.0122],
], [0, 0.041, -0.115], [0, 0.041, -0.905], parkerized, 32);
for (const [z0, z1, r] of [[-.352, -.376, .0180], [-.520, -.548, .0170], [-.785, -.832, .0174], [-.874, -.898, .0156]]) {
  sleeve(z0, z1, 0.041, r, receiverMetal, 28, 0.12);
}
// Iconic Steel AK/RPK Under-Barrel Cleaning Rod
rod([0, 0.017, -0.352], [0, 0.021, -0.808], 0.0029, edgeMetal, 12);
sleeve(-0.798, -0.816, 0.021, 0.0050, edgeMetal, 14, 0.2);
box(-0.792, 0.026, 0.022, 0.016, 0.010, parkerized, 0, 0.0010);

// Swept AK/RPK Front Sight Tower (lightening pocket, windage drum, protective ears, crisp post at y = 0.135!)
side([[-.828, .044], [-.822, .072], [-.816, .112], [-.792, .112], [-.786, .072], [-.784, .044]],
  0.0145, parkerized, 0, [[[-.813, .068], [-.810, .098], [-.797, .098], [-.794, .068]]], 0.0012, 2);
tube([[0, 0], [0, 0.0050], [0.15, 0.0060], [0.85, 0.0060], [1, 0.0050], [1, 0]],
  [-0.0115, 0.113, -0.804], [0.0115, 0.113, -0.804], edgeMetal, 18);
for (const s of [-1, 1]) {
  side([[-.814, .108], [-.812, .139], [-.797, .139], [-.795, .108]], 0.0023, parkerized, s * 0.0075, [], 0.0005, 1);
}
rod([0, 0.113, -0.804], [0, 0.135, -0.804], 0.0012, edgeMetal, 10);

// =========================================================================
// 6. GAS SYSTEM: 45-DEGREE RPK GAS BLOCK + VENTED GAS TUBE + REAR SIGHT BLOCK
// =========================================================================
part = parts.GasSystem;
side([[-.186, .054], [-.186, .090], [-.116, .096], [-.116, .054]], 0.035, parkerized, 0, [], 0.0018, 3);
sleeve(-0.172, -0.528, 0.078, 0.0100, parkerized, 26, 0.06);
for (const s of [-1, 1]) {
  for (let i = 0; i < 4; i++) {
    box(-0.378 - i * 0.032, 0.078, 0.014, 0.0034, 0.0024, dark, s * 0.0100, 0.0004);
  }
}
side([[-.552, .042], [-.552, .062], [-.534, .090], [-.508, .090], [-.504, .064], [-.512, .042]], 0.021, parkerized, 0, [], 0.0016, 2);
sleeve(-0.506, -0.542, 0.078, 0.0128, receiverMetal, 24, 0.12);
for (const s of [-1, 1]) rivet(s * 0.0108, 0.046, -0.530, s, 0.0024, edgeMetal);
box(-0.528, 0.044, 0.014, 0.012, 0.008, parkerized, -0.0135, 0.0010);
rod([-0.0175, 0.044, -0.534], [-0.0175, 0.032, -0.522], 0.0018, edgeMetal, 10);

// =========================================================================
// 7. SILKY-SMOOTH TWO-PIECE RUSSIAN AMBER LAMINATED WOOD HANDGUARD!
// =========================================================================
part = parts.Handguard;
{
  const lowerStations = [
    { z: -0.145, cy: 0.038, rx: 0.0210, ry: 0.0235 },
    { z: -0.175, cy: 0.035, rx: 0.0248, ry: 0.0275 },
    { z: -0.240, cy: 0.034, rx: 0.0252, ry: 0.0275 },
    { z: -0.310, cy: 0.036, rx: 0.0232, ry: 0.0255 },
    { z: -0.356, cy: 0.039, rx: 0.0198, ry: 0.0215 },
  ];
  loftRings(lowerStations.map(st => ovalRing(st.z, st.cy, st.rx, st.ry, 24, { topFlat: 0.18, pinchBot: 0.84 })), wood);
  for (const s of [-1, 1]) {
    side(roundedRect(-0.245, 0.045, 0.152, 0.0075, 0.003), 0.0028, dark, s * 0.0238, [], 0.0005, 1);
    for (let i = 0; i < 6; i++) {
      box(-0.182 - i * 0.024, 0.026, 0.011, 0.0038, 0.0020, dark, s * 0.0228, 0.0004);
    }
  }
  box(-0.362, 0.042, 0.016, 0.043, 0.040, parkerized, 0, 0.0018);
  box(-0.354, 0.056, 0.014, 0.007, 0.0045, edgeMetal, 0.0215, 0.0006);
}
{
  const upperStations = [
    { z: -0.182, cy: 0.076, rx: 0.0172, ry: 0.0155 },
    { z: -0.210, cy: 0.078, rx: 0.0208, ry: 0.0182 },
    { z: -0.320, cy: 0.078, rx: 0.0208, ry: 0.0182 },
    { z: -0.352, cy: 0.076, rx: 0.0172, ry: 0.0155 },
  ];
  loftRings(upperStations.map(st => ovalRing(st.z, st.cy, st.rx, st.ry, 22, { botFlat: 0.35 })), wood);
  sleeve(-0.175, -0.188, 0.078, 0.0178, parkerized, 24, 0.15);
  sleeve(-0.348, -0.362, 0.078, 0.0178, parkerized, 24, 0.15);
}

// =========================================================================
// 8. AUTHENTIC RPK STAMPED STEEL FOLDING BIPOD
// =========================================================================
function bipodMesh() {
  sleeve(-0.495, -0.532, 0.041, 0.0190, receiverMetal, 26, 0.12);
  box(-0.514, 0.018, 0.034, 0.022, 0.042, parkerized, 0, 0.0018);
  for (const s of [-1, 1]) {
    const x0 = s * 0.021;
    hexScrew(s * 0.022, 0.016, -0.514, s, 0.0040);
    rod([x0, 0.016, -0.514], [s * 0.034, -0.004, -0.525], 0.0066, parkerized, 14);
    rod([s * 0.034, -0.004, -0.525], [s * 0.088, -0.142, -0.556], 0.0070, receiverMetal, 16);
    rod([s * 0.088, -0.142, -0.556], [s * 0.098, -0.182, -0.562], 0.0082, polymer, 16);
    box(-0.562, -0.184, 0.021, 0.0065, 0.017, parkerized, s * 0.099, 0.0010);
    rod([s * 0.014, 0.006, -0.506], [s * 0.056, -0.068, -0.538], 0.0025, edgeMetal, 10);
  }
}
part = parts.Bipod;
bipodMesh();

// =========================================================================
// 9. SCULPTED CURVED RPK MAGAZINES (40rd Steel / 75rd Molot Drum / 45rd Fast)
// =========================================================================
function curvedMagazine(depth, width, material, { drum = false, fast = false } = {}) {
  if (drum) {
    // Sleek Authentic Russian Molot 75-Round RPK Drum Magazine!
    // Tapered feed tower blending cleanly from magwell into drum shell
    side([[-.102, -.012], [-.104, -.064], [-.022, -.064], [-.020, -.012]], 0.036, parkerized, 0, [], 0.0020, 3);
    const dz0 = -0.030, dz1 = -0.114, dy = -0.132, dr = 0.088;
    // Smooth stepped steel drum housing with rolled perimeter weld seam!
    tube([
      [0.00, 0.00], [0.00, dr * 0.88], [0.06, dr * 0.98], [0.16, dr], [0.46, dr],
      [0.50, dr * 1.028], [0.54, dr], [0.84, dr], [0.94, dr * 0.98], [1.00, dr * 0.88], [1.00, 0.00],
    ], [0, dy, dz0], [0, dy, dz1], material, 48);
    // Concentric embossed reinforcing rings & radial stiffening ribs on front & rear faces
    for (const [faceZ, sign] of [[dz0 + 0.001, 1], [dz1 - 0.001, -1]]) {
      for (const rr of [0.072, 0.050, 0.026]) {
        tube([[0, rr - 0.003], [0.5, rr], [1, rr + 0.003]], [0, dy, faceZ], [0, dy, faceZ + sign * 0.0035], receiverMetal, 36);
      }
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        rod([Math.cos(a) * 0.028, dy + Math.sin(a) * 0.028, faceZ + sign * 0.002],
          [Math.cos(a) * 0.070, dy + Math.sin(a) * 0.070, faceZ + sign * 0.002], 0.0022, receiverMetal, 8);
      }
    }
    // Signature Soviet Molot front-face spring winding key lever + hub!
    sleeve(dz1 - 0.001, dz1 - 0.013, dy, 0.017, parkerized, 22, 0.15);
    box(dz1 - 0.010, dy, 0.0055, 0.010, 0.074, receiverMetal, 0, 0.0012);
    // Subtle dark parkerized curved perimeter lock clasps (NO white Lego cubes!)
    for (const a of [0.35, Math.PI - 0.35, Math.PI + 0.55, -0.55]) {
      const cx = Math.cos(a) * (dr + 0.001), cy = dy + Math.sin(a) * (dr + 0.001);
      box((dz0 + dz1) * 0.5, cy, 0.018, 0.0085, 0.0065, parkerized, cx, 0.0010);
      rivet(cx + Math.cos(a) * 0.002, cy, (dz0 + dz1) * 0.5, Math.sign(Math.cos(a)) || 1, 0.0020, edgeMetal);
    }
    return;
  }

  // Smooth Curved Trapezoidal Lofted AK/RPK Magazine with tangent-aligned ribs & angled floorplate!
  const segs = 16;
  const magRings = [];
  const curveAt = t => {
    const angle = t * 0.56;
    const y = -0.014 - Math.sin(angle) * (depth * 1.48) * 0.72 - t * depth * 0.25;
    const zBack = -0.018 - (1 - Math.cos(angle)) * (depth * 1.55);
    const chord = 0.082 - t * 0.005;
    const zFront = zBack - chord * Math.cos(angle * 0.85);
    const yFront = y + chord * Math.sin(angle * 0.85) * 0.42;
    return { angle, y, zBack, chord, zFront, yFront, zMid: (zBack + zFront) * 0.5, yMid: (y + yFront) * 0.5 };
  };
  for (let i = 0; i <= segs; i++) {
    const c = curveAt(i / segs);
    const hwRear = width * 0.50, hwFront = width * 0.38;
    magRings.push([
      [ hwFront * 0.72, c.yFront, c.zFront],
      [ hwFront,        c.yFront - 0.002, c.zFront + c.chord * 0.14],
      [ hwRear,         c.yMid,   c.zMid],
      [ hwRear,         c.y + 0.002, c.zBack - c.chord * 0.10],
      [ hwRear * 0.75,  c.y,      c.zBack],
      [-hwRear * 0.75,  c.y,      c.zBack],
      [-hwRear,         c.y + 0.002, c.zBack - c.chord * 0.10],
      [-hwRear,         c.yMid,   c.zMid],
      [-hwFront,        c.yFront - 0.002, c.zFront + c.chord * 0.14],
      [-hwFront * 0.72, c.yFront, c.zFront],
    ]);
  }
  loftRings(magRings, material);

  const chordTilt = c => Math.atan2(c.yFront - c.y, c.zBack - c.zFront);
  const spineTilt = t => {
    const a = curveAt(Math.max(0, t - 0.02)), b = curveAt(Math.min(1, t + 0.02));
    return Math.atan2(-(b.zMid - a.zMid), -(b.yMid - a.yMid));
  };

  // Tangent-aligned stamped side stiffening ribs (steel mag only — real Bakelite 45rd mags have sleek smooth marbled walls!)
  for (const s of [-1, 1]) {
    if (!fast) {
      for (let i = 1; i <= 7; i++) {
        const c = curveAt(i / 8.5);
        rotatedBox(c.zMid + 0.002, c.yMid, s * (width * 0.46), 0.044, 0.0036, 0.0024, chordTilt(c), receiverMetal, 0.0005);
      }
    }
    // Front & rear steel locking lip collar
    box(-0.060, -0.023, 0.070, 0.0040, 0.0026, edgeMetal, s * (width * 0.47), 0.0004);
  }

  // Tangent-Aligned Floorplate + Fast-Mag Brass Cartridge Witness Window & Pull Loop!
  const end = curveAt(1.0);
  const floorRot = chordTilt(end);
  const outNy = -Math.cos(floorRot), outNz = -Math.sin(floorRot);
  if (fast) {
    // Spine-aligned witness window revealing glowing brass 5.45×39 cartridges inside!
    const wc = curveAt(0.62);
    const wRot = spineTilt(0.62);
    for (const s of [-1, 1]) {
      rotatedBox(wc.zMid + 0.005, wc.yMid, s * (width * 0.465), 0.011, 0.074, 0.0024, wRot, dark, 0.0003);
      for (let r = 0; r < 5; r++) {
        const rc = curveAt(0.46 + r * 0.075);
        rotatedBox(rc.zMid + 0.005, rc.yMid, s * (width * 0.472), 0.0072, 0.0042, 0.0026, chordTilt(rc), brassAccent, 0.0002);
      }
    }
    // Flush angled rubberized tactical bumper pad + pull loop!
    rotatedBox(end.zMid + outNz * 0.006, end.yMid + outNy * 0.006, 0, 0.086, 0.016, width + 0.007, floorRot, polymer, 0.0020);
    const loopMat = new Matrix4().makeTranslation(0, end.yMid + outNy * 0.012, end.zMid + outNz * 0.012).multiply(new Matrix4().makeRotationX(floorRot));
    side([[-0.023, 0], [0.023, 0], [0.027, -0.030], [-0.027, -0.030]],
      0.018, polymer, 0, [[[-0.015, -0.007], [0.015, -0.007], [0.017, -0.022], [-0.017, -0.022]]], 0.0018, 2, loopMat);
  } else {
    rotatedBox(end.zMid + outNz * 0.004, end.yMid + outNy * 0.004, 0, 0.083, 0.010, width + 0.004, floorRot, parkerized, 0.0014);
  }
}
part = parts.Magazine;
curvedMagazine(0.225, 0.036, parkerized);

// =========================================================================
// 10. SILKY-SMOOTH LOFTED RUSSIAN AMBER LAMINATED WOOD CLUBFOOT STOCK
// =========================================================================
function woodStock() {
  const stockStations = [
    { z: 0.142, cy: 0.044, rx: 0.0172, ry: 0.025, topFlat: 0.08 },
    { z: 0.168, cy: 0.048, rx: 0.0168, ry: 0.028, topFlat: 0.05 },
    { z: 0.212, cy: 0.052, rx: 0.0192, ry: 0.035, topFlat: 0.02 },
    { z: 0.265, cy: 0.042, rx: 0.0218, ry: 0.052, pinchTop: 0.78 },
    { z: 0.320, cy: 0.026, rx: 0.0235, ry: 0.072, pinchTop: 0.74 },
    { z: 0.372, cy: 0.014, rx: 0.0244, ry: 0.081, pinchTop: 0.76 },
    { z: 0.412, cy: 0.008, rx: 0.0242, ry: 0.078, pinchTop: 0.80 },
  ];
  loftRings(stockStations.map(st => ovalRing(st.z, st.cy, st.rx, st.ry, 24, st)), wood);

  for (const s of [-1, 1]) {
    side([[.248, .022], [.348, .016], [.362, -.042], [.330, -.052], [.256, -.018]], 0.0028, dark, s * 0.0220, [], 0.0012, 2);
    side([[.262, .018], [.340, .014], [.350, -.034], [.326, -.042], [.266, -.014]], 0.0020, wood, s * 0.0230, [], 0.0008, 2);
    rivet(s * 0.0205, 0.044, 0.160, s, 0.0032, edgeMetal);
  }
  box(0.365, -0.026, 0.018, 0.025, 0.005, parkerized, -0.0252, 0.0010);
  rod([-0.028, -0.018, 0.365], [-0.028, -0.036, 0.365], 0.0022, edgeMetal, 10);

  loftRings([
    ovalRing(0.410, 0.008, 0.0248, 0.079, 24, { pinchTop: 0.80 }),
    ovalRing(0.426, 0.008, 0.0238, 0.077, 24, { pinchTop: 0.80 }),
  ], parkerized);
  for (let i = 0; i < 8; i++) box(0.427, -0.054 + i * 0.0155, 0.004, 0.0042, 0.035, edgeMetal, 0, 0.0006);
  sleeve(0.425, 0.429, 0.008, 0.010, edgeMetal, 18, 0.2);
}
part = parts.Stock;
woodStock();

// =========================================================================
// 11. SLEEK LOW-PROFILE RPK REAR TANGENT IRON SIGHT (Sculpted ADS Picture!)
// =========================================================================
part = parts.Optic;
// Low Picatinny rail clamp base seated flush at y = 0.095..0.109 (no tall blocky slab in ADS!)
side([[.090, .095], [.121, .095], [.117, .109], [.093, .109]], 0.023, parkerized, 0, [], 0.0012, 2);
hexScrew(0.0120, 0.102, 0.105, 1, 0.0026);
// Sculpted narrow tapered rear sight bridge (sleek 14.5mm silhouette framing the U-notch!)
side([[.095, .108], [.115, .108], [.111, .125], [.098, .125]], 0.0145, receiverMetal, 0, [], 0.0012, 2);
// Crisp open U-notch rear sight ears with chamfered outer shoulders centered at y = 0.135!
for (const s of [-1, 1]) {
  side([[.100, .122], [.101, .1370], [.108, .1370], [.109, .122]], 0.0034, parkerized, s * 0.0052, [], 0.0005, 1);
  box(0.1092, 0.1332, 0.0012, 0.0020, 0.0020, brassAccent, s * 0.0052, 0.0002);
}
box(0.105, 0.1258, 0.0065, 0.0055, 0.0072, parkerized, 0, 0.0004);
// Compact RPK Windage Adjustment Drum tucked neatly on right side of sight bridge
tube([[0, 0], [0, 0.0034], [0.2, 0.0044], [0.8, 0.0044], [1, 0.0034], [1, 0]],
  [0.007, 0.118, 0.105], [0.0142, 0.118, 0.105], edgeMetal, 16);
{
  const g = new PlaneGeometry(0.013, 0.044);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0.097, -0.150);
  add(g, sightLadderMat, { preserveUV: true });
}

// =========================================================================
// 12. FACTORY RPK SLANT MUZZLE COMPENSATOR (Tip at z = -0.977!)
// =========================================================================
part = parts.Muzzle;
sleeve(-0.892, -0.922, 0.041, 0.0164, parkerized, 28, 0.10);
tube([
  [0.00, 0.0142], [0.08, 0.0158], [0.85, 0.0158], [1.00, 0.0148], [1.00, 0.0076], [0.00, 0.0076],
], [0, 0.041, -0.916], [0, 0.041, -0.977], receiverMetal, 28);
for (const s of [-1, 1]) box(-0.932, 0.041, 0.016, 0.015, 0.0038, edgeMetal, s * 0.0152, 0.0005);

// =========================================================================
// 13. ALL 11 INDEPENDENT SCULPTED TACTICAL RPK ATTACHMENTS ('RPK_attachments')
// =========================================================================

// --- A. OPTIC 1: rpkprism (林隙棱镜 · Sculpted ACOG / PK-AS Tactical Prism at [0, .148, -.012]) ---
part = group('rpkprism');
const prismY = 0.148;
// Sleek QD rail clamp base seated flush on Picatinny rail + throw lever + Torx bolts
box(-0.012, 0.105, 0.062, 0.013, 0.028, parkerized, 0, 0.0014);
box(-0.012, 0.105, 0.028, 0.0085, 0.0055, edgeMetal, -0.0175, 0.0008);
for (const z of [-0.032, 0.008]) hexScrew(0.0145, 0.105, z, 1, 0.0034);
// Sculpted skeletonized forged riser stem cradling circular prism barrel (NO ugly square side patch!)
side([[-.038, .110], [.014, .110], [.016, .127], [-.040, .127]], 0.024, receiverMetal, 0,
  [[[-.024, .115], [.002, .115], [.004, .122], [-.026, .122]]], 0.0014, 2);
// Multi-stepped lathe-turned circular ACOG prism housing (clean round contours!)
hollowTube(0.024, -0.050, prismY, 0.0218, 0.0246, dark, 44);
hollowTube(0.026, 0.010, prismY, 0.0248, 0.0276, parkerized, 44);      // ocular diopter ring
hollowTube(0.002, -0.024, prismY, 0.0248, 0.0282, receiverMetal, 44);  // center forged saddle
hollowTube(-0.028, -0.052, prismY, 0.0248, 0.0294, parkerized, 44);    // flared objective sunshade
hollowTube(-0.049, -0.052, prismY, 0.0250, 0.0298, brassAccent, 40);   // subtle bronze front trim ring
// Top glowing fiber-optic ACOG light collector bar + knurled brass-slotted turrets!
box(-0.024, prismY + 0.029, 0.036, 0.0055, 0.008, parkerized, 0, 0.0008);
rod([0, prismY + 0.032, -0.008], [0, prismY + 0.032, -0.038], 0.0022, reticleMat, 10);
tube([[0, 0.0068], [0.8, 0.0074], [1, 0.0055], [1, 0]], [0, prismY + 0.026, 0.002], [0, prismY + 0.037, 0.002], edgeMetal, 20);
tube([[0, 0.0065], [0.8, 0.0070], [1, 0.0052], [1, 0]], [0.026, prismY, -0.012], [0.036, prismY, -0.012], edgeMetal, 20);
box(0.002, prismY + 0.0372, 0.007, 0.0012, 0.002, brassAccent, 0, 0.0002);
// AR-coated objective glass (opacity 0.10) + illuminated chevron reticle at [0, .148, -.012]
lens(-0.047, prismY, 0.0215, glass, 36);
box(-0.012, prismY + 0.0004, 0.0009, 0.0013, 0.0013, reticleMat, 0, 0.0001);
for (const s of [-1, 1]) rod([s * 0.0009, prismY - 0.0006, -0.012], [s * 0.0044, prismY - 0.0046, -0.012], 0.00055, reticleMat, 8);

// --- B. OPTIC 2: rpkscope (中距瞄准镜 · Cantilevered LPVO Variable Scope at [0, .156, -.022]) ---
part = group('rpkscope');
const scopeY = 0.156;
side([[-.074, .100], [.024, .100], [.026, .113], [-.076, .113]], 0.028, parkerized, 0, [], 0.0014, 2);
for (const z of [0.008, -0.056]) {
  side([[z - 0.011, 0.111], [z + 0.011, 0.111], [z + 0.009, 0.132], [z - 0.009, 0.132]], 0.024, receiverMetal, 0, [], 0.0012, 2);
  hollowTube(z - 0.009, z + 0.009, scopeY, 0.0268, 0.0308, parkerized, 40);
  for (const s of [-1, 1]) {
    box(z, scopeY, 0.016, 0.0085, 0.0065, receiverMetal, s * 0.031, 0.0008);
    hexScrew(s * 0.015, 0.106, z, s, 0.0032);
    hexScrew(s * 0.0335, scopeY + 0.003, z, s, 0.0025);
  }
}
hollowTube(0.044, -0.072, scopeY, 0.0235, 0.0266, dark, 44);
hollowTube(0.046, 0.022, scopeY, 0.0268, 0.0296, parkerized, 44);
hollowTube(0.022, 0.012, scopeY, 0.0268, 0.0306, edgeMetal, 40);
rod([0.024, scopeY + 0.016, 0.017], [0.038, scopeY + 0.026, 0.017], 0.0030, edgeMetal, 12);
hollowTube(-0.014, -0.038, scopeY, 0.0268, 0.0288, receiverMetal, 40);
hollowTube(-0.070, -0.108, scopeY, 0.0262, 0.0322, parkerized, 44);
hollowTube(-0.104, -0.108, scopeY, 0.0265, 0.0326, brassAccent, 40);
tube([[0, 0.0085], [0.2, 0.0102], [0.85, 0.0102], [1, 0.0082], [1, 0]], [0, scopeY + 0.026, -0.026], [0, scopeY + 0.044, -0.026], edgeMetal, 24);
tube([[0, 0.0080], [0.2, 0.0096], [0.85, 0.0096], [1, 0.0078], [1, 0]], [0.026, scopeY, -0.026], [0.043, scopeY, -0.026], edgeMetal, 24);
tube([[0, 0.0075], [0.2, 0.0090], [0.85, 0.0090], [1, 0.0074], [1, 0]], [-0.026, scopeY, -0.026], [-0.041, scopeY, -0.026], parkerized, 22);
lens(-0.104, scopeY, 0.0258, glass, 36);
box(-0.022, scopeY, 0.0008, 0.0014, 0.0014, reticleMat, 0, 0.0001);
box(-0.022, scopeY, 0.0008, 0.025, 0.0005, reticleMat, 0, 0.0001);
box(-0.022, scopeY, 0.0008, 0.0005, 0.025, reticleMat, 0, 0.0001);

// --- C. MUZZLES: rpkbrake & rpkquiet ---
part = group('rpkbrake');
sleeve(-0.888, -0.908, 0.041, 0.0190, edgeMetal, 28, 0.12);
side([[-.902, .016], [-.948, .014], [-.950, .022], [-.950, .060], [-.944, .068], [-.902, .066]], 0.046, parkerized, 0, [], 0.0022, 3);
for (const s of [-1, 1]) {
  for (const z of [-0.912, -0.927, -0.941]) {
    side(roundedRect(z, 0.041, 0.009, 0.032, 0.0025), 0.0026, dark, s * 0.023, [], 0.0004, 1);
    box(z + 0.0045, 0.041, 0.0022, 0.030, 0.0024, edgeMetal, s * 0.0238, 0.0004);
  }
}
for (const z of [-0.918, -0.934]) box(z, 0.067, 0.006, 0.002, 0.016, dark, 0, 0.0003);
sleeve(-0.947, -0.950, 0.041, 0.009, dark, 22, 0.1);

part = group('rpkquiet');
tube([
  [0.00, 0.017], [0.05, 0.022], [0.14, 0.022], [0.18, 0.0275], [0.58, 0.0275],
  [0.64, 0.0245], [0.96, 0.0245], [1.00, 0.0205], [1.00, 0.008], [0.94, 0.008],
], [0, 0.041, -0.884], [0, 0.041, -1.073], parkerized, 40);
for (const [z0, z1, r] of [[-.892, -.910, .025], [-.990, -1.002, .0292], [-1.055, -1.066, .0265]]) {
  sleeve(z0, z1, 0.041, r, receiverMetal, 36, 0.14);
}
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2;
  const rx = Math.cos(a) * 0.0278, ry = 0.041 + Math.sin(a) * 0.0278;
  rod([rx, ry, -0.922], [rx, ry, -0.984], 0.0018, edgeMetal, 8);
}

// --- D. UNDERBARREL: rpkbipod & rpkfold ---
part = group('rpkbipod');
bipodMesh();

part = group('rpkfold');
box(-0.270, 0.009, 0.095, 0.0085, 0.021, parkerized, 0, 0.0010);
for (let i = 0; i < 7; i++) box(-0.308 + i * 0.0125, 0.004, 0.0048, 0.0038, 0.023, edgeMetal, 0, 0.0004);
side([[-.232, .006], [-.242, -.022], [-.276, -.042], [-.316, -.040], [-.324, -.026], [-.304, .006]], 0.029, polymer, 0, [], 0.0034, 3);
side([[-.304, -.004], [-.324, -.028], [-.316, -.050], [-.300, -.046], [-.296, -.018]], 0.023, polymer, 0, [], 0.0022, 2);
for (const s of [-1, 1]) for (const z of [-0.252, -0.296]) hexScrew(s * 0.015, -0.012, z, s, 0.0030);

// --- E. MAGAZINES: rpk40 / rpk75 / rpkfast ---
part = group('rpk40');
curvedMagazine(0.225, 0.036, parkerized);
part = group('rpk75');
curvedMagazine(0.225, 0.036, parkerized, { drum: true });
part = group('rpkfast');
curvedMagazine(0.225, 0.036, bakelite, { fast: true });

// --- F. STOCKS: rpkwood & rpkfoldstock ---
part = group('rpkwood');
woodStock();

part = group('rpkfoldstock');
box(0.148, 0.044, 0.024, 0.064, 0.038, parkerized, 0, 0.0020);
rod([-0.021, 0.014, 0.150], [-0.021, 0.074, 0.150], 0.0044, edgeMetal, 14);
for (const s of [-1, 1]) rivet(s * 0.0195, 0.056, 0.144, s, 0.0032, edgeMetal);
for (const s of [-1, 1]) {
  rod([s * 0.013, 0.060, 0.156], [s * 0.013, 0.062, 0.368], 0.0076, parkerized, 20);
  rod([s * 0.013, 0.014, 0.156], [s * 0.013, -0.044, 0.362], 0.0072, receiverMetal, 20);
}
side([[.156, .066], [.366, .068], [.368, -.050], [.336, -.056], [.156, .012]], 0.018, parkerized, 0,
  [[[.186, .052], [.340, .054], [.342, -.034], [.186, .012]]], 0.0018, 2);
box(0.320, -0.016, 0.014, 0.025, 0.005, edgeMetal, -0.016, 0.0008);
loftRings([
  ovalRing(0.360, 0.006, 0.021, 0.068, 20, { pinchTop: 0.85 }),
  ovalRing(0.390, 0.006, 0.020, 0.066, 20, { pinchTop: 0.85 }),
], polymer);
for (let i = 0; i < 7; i++) box(0.391, -0.044 + i * 0.015, 0.004, 0.0040, 0.032, edgeMetal, 0, 0.0006);

// =========================================================================
// 14. MERGE BY MATERIAL, TAG CAMO SURFACES, VALIDATE & EXPORT rpk.glb
// =========================================================================
let factoryTriangles = 0;
for (const [grp, materials] of batches) {
  let triangles = 0;
  for (const [material, pieces] of materials) {
    const merged = mergeGeometries(pieces, false);
    if (!merged) throw Error('Unable to merge RPK geometry: ' + grp.name + ' / ' + material.name);
    const mesh = new Mesh(mergeVertices(merged), material);
    mesh.name = grp.name + ' / ' + material.name;
    if (material === parkerized || material === receiverMetal || material === edgeMetal) mesh.userData.camoSurface = 'metal';
    if (material === polymer) mesh.userData.camoSurface = 'polymer';
    triangles += mesh.geometry.index.count / 3;
    grp.add(mesh);
  }
  if (grp.parent === root) factoryTriangles += triangles;
  if (triangles) console.log(grp.name, triangles, 'triangles');
}
if (factoryTriangles < 4_000 || factoryTriangles > 65_000) {
  throw Error('RPK factory exterior has an unexpected triangle count: ' + factoryTriangles);
}
const factoryScene = new Scene(); factoryScene.name = 'RPK factory'; factoryScene.add(root);
const bytes = await new GLTFExporter().parseAsync([factoryScene, attachmentScene], { binary: true });
await fs.writeFile(new URL('../assets/models/rpk.glb', import.meta.url), Buffer.from(bytes));
console.log('RPK GLB:', factoryTriangles, 'factory triangles,', Buffer.byteLength(bytes), 'bytes.');
