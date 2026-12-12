// Landscape dressing for Nuketown: driveways and walkways, lawn and street surface detail,
// planting beds, desert relief with cacti and boulders, and the structures that stand beyond
// the fence. Visual only: nothing here emits a collider, glass pane, lamp or nav seed, so
// world.json and gameplay.json stay exactly as the layout writes them.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyBoxUV } from './nuketown-kit.mjs';
import { BOUNDARY, HOUSES, STREET, SHEDS, FENCES } from './nuketown-plan.mjs';
import { Soup, cutBox, detailTools, tris } from './nuketown-detail.mjs';
import { lathe, blob } from './nuketown-shapes.mjs';
import { NUKETOWN_ATMOSPHERE } from './nuketown-lighting.mjs';

const rng = seed => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const segDist = (x, z, ax, az, bx, bz) => {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
};
const inPoly = (x, z, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
const toLocal = (H, x, z) => { const cs = Math.cos(H.ry), sn = Math.sin(H.ry); return [(x - H.cx) * cs - (z - H.cz) * sn, (x - H.cx) * sn + (z - H.cz) * cs]; };
const toWorld = (H, lx, lz) => [H.cx + lx * Math.cos(H.ry) + lz * Math.sin(H.ry), H.cz - lx * Math.sin(H.ry) + lz * Math.cos(H.ry)];
const inRect = (lx, lz, r, m) => lx > r.x0 - m && lx < r.x1 + m && lz > r.z0 - m && lz < r.z1 + m;
// Everything a player can stand on or walk into: body, garage, deck, deck steps, stoops,
// planters and the porch.
const houseRects = H => {
  const b = H.body, d = H.deck;
  return [b, H.garage, d, ...H.stoops, ...H.extras,
    { x0: b.x1, x1: b.x1 + 1.25, z0: H.frontDoorZ - 1.15, z1: H.frontDoorZ + 1.15 },
    { x0: d.x0 + 0.5, x1: d.x1, z0: d.z1, z1: d.z1 + 0.7 }];
};
const inHouse = (H, x, z, margin = 0) => { const [lx, lz] = toLocal(H, x, z); return houseRects(H).some(r => inRect(lx, lz, r, margin)); };
const driveRect = H => H.garageDoor.face === 'x+'
  ? { x0: H.garage.x1, x1: H.garage.x1 + 4.6, z0: H.garageDoor.a0, z1: H.garageDoor.a1 }
  : { x0: H.garageDoor.a0, x1: H.garageDoor.a1, z0: H.garage.z1, z1: H.garage.z1 + 4.2 };

// ---- desert relief ---------------------------------------------------------
const LOT = { x0: -44, x1: 44, z0: -21.5, z1: 19.5 };
// The street that leaves the map, carried on to where the sand swallows it.
const ROAD = [[-5.15, 16.5], [12, 11.5], [19, 70], [17, 240], [-3, 240], [-9, 70]];
const BASE_Y = -0.03;                         // sand level right outside the lawn lot
const roadDist = (x, z) => inPoly(x, z, ROAD) ? 0
  : Math.min(...ROAD.map((p, i) => segDist(x, z, p[0], p[1], ROAD[(i + 1) % ROAD.length][0], ROAD[(i + 1) % ROAD.length][1])));
const ridge = u => 1 - Math.abs(Math.sin(u));
// Edges of the road that leaves the map: straight to z = 70, then narrowing, drifting
// east and fraying away as the sand eats into it.
const roadDrift = z => 5.5 * smooth(150, 236, z);
const roadBase = z => (z <= 70 ? [-5.15 - 0.072 * (z - 16.5), 12 + 0.1197 * (z - 11.5)]
  : [-9 + (z - 70) * (5 / 170) + roadDrift(z), 19 - (z - 70) * (5 / 170) + roadDrift(z)]);
const roadMid = z => (roadBase(z)[0] + roadBase(z)[1]) / 2;
const roadBite = (z, k) => 3.4 * smooth(104, 215, z) * (0.5 + 0.5 * Math.sin(z * 0.31 + k * 2.1) * Math.sin(z * 0.13 + k));
const roadEdge = (z, side) => {
  const [w, e] = roadBase(z);
  return (w + e) / 2 + side * Math.max(0.05, (e - w) / 2 * (1 - 0.97 * smooth(186, 238, z)) - roadBite(z, side));
};
const ROAD_Z = []; for (let z = 70; z < 238; z += 7) ROAD_Z.push(z);
const ROAD_QUADS = [[[-5.15, 16.5], [12, 11.5], [19, 70], [-9, 70]]].concat(ROAD_Z.slice(0, -1).map((a, i) => {
  const b = ROAD_Z[i + 1];
  return [[roadEdge(a, -1), a], [roadEdge(a, 1), a], [roadEdge(b, 1), b], [roadEdge(b, -1), b]];
}));
const LOT_POLY = [[LOT.x0, LOT.z0], [LOT.x1, LOT.z0], [LOT.x1, LOT.z1], [LOT.x0, LOT.z1]];
export const low = (x, z, r) => {
  let y = Infinity;
  for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) y = Math.min(y, terrainY(x + dx * r, z + dz * r));
  return y;
};

// Height of the dune field above BASE_Y at a grid vertex. Flat next to the lot and along
// the road; then long crests that run with the road, cross ripples, a rising swell and a
// talus slope that climbs into the mesas. Each term fades out where the grid gets too
// coarse to carry it.
function relief(x, z) {
  const dx = Math.max(0, Math.abs(x) - LOT.x1), dz = Math.max(0, Math.max(LOT.z0 - z, z - LOT.z1));
  const d = Math.hypot(dx, dz);
  if (d <= 6) return 0;
  const r = Math.hypot(x, z + 1);
  const margin = 4 + 14 * smooth(60, 140, r);
  const corridor = smooth(margin, margin + 10, roadDist(x, z));
  const f1 = 1 - smooth(120, 190, r), f2 = 1 - smooth(110, 160, r), f3 = 1 - smooth(50, 85, r);
  const crests = 4.6 * f1 * Math.pow(ridge(x * 0.071 + 1.1 * Math.sin(z * 0.027 + 0.7) + 0.4), 1.6)
    + 1.7 * f2 * Math.pow(ridge(x * 0.112 + z * 0.035 + 1.3 * Math.sin(z * 0.05) + 2.0), 1.4)
    + 0.4 * f3 * Math.sin(z * 0.35 + x * 0.12);
  const swell = 1.4 + 0.8 * Math.sin(x * 0.012 + z * 0.009 + 0.6)
    + 2.4 * smooth(75, 200, r) * (0.5 + 0.5 * Math.sin(x * 0.021 + z * 0.017 + 0.6) * Math.cos(z * 0.024 - x * 0.009 + 1.1));
  return (smooth(6, 34, d) * (crests + swell) + 6 * smooth(190, 325, r)) * corridor;
}
// Levelled ground under the structures out on the plain: [x, z, flat radius, blend radius].
// A pad sits at the mean height of the ground it replaces, so a building is cut into the
// slope on one side and filled on the other instead of being buried by a crest.
const PADS = [[-56, -74, 7, 14], [88, -56, 5, 13], [-62, -6, 9, 16], [-34, -80, 9, 16], [34, 58, 13, 24], [-14, 38, 4, 9], [-18, -50, 3, 9]]
  .map(([x, z, r0, r1]) => {
    let sum = 0;
    for (const rr of [r0 * 0.5, r0]) for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; sum += relief(x + Math.cos(a) * rr, z + Math.sin(a) * rr); }
    return [x, z, r0, r1, sum / 24];
  });
export function duneHeight(x, z) {
  let h = relief(x, z);
  for (const [px, pz, r0, r1, ph] of PADS) h = ph + (h - ph) * smooth(r0, r1, Math.hypot(x - px, z - pz));
  return h;
}
// 4 m cells around the map, growing towards the foot of the mesas (tensor grid: no
// T-junctions, and the edge always sits behind the first mesa ring).
const GRID = (() => {
  const inner = Array.from({ length: 20 }, (_, i) => (i + 1) * 4), outer = [87, 96, 107, 120, 135, 152, 171, 192, 215, 240, 267, 296, 330];
  const half = [...inner, ...outer];
  return [...half.map(v => -v).reverse(), 0, ...half];
})();
const cellOf = v => { let i = 0; while (i < GRID.length - 2 && GRID[i + 1] <= v) i++; return i; };
const HEIGHTS = GRID.map(z => GRID.map(x => BASE_Y + duneHeight(x, z)));
// Height of the rendered surface: the grid is split along the (i, j)-(i + 1, j + 1)
// diagonal, so this is exactly where a prop's foot or a shadow lands.
export function terrainY(x, z) {
  const i = cellOf(x), j = cellOf(z);
  const u = (x - GRID[i]) / (GRID[i + 1] - GRID[i]), v = (z - GRID[j]) / (GRID[j + 1] - GRID[j]);
  const h00 = HEIGHTS[j][i], h10 = HEIGHTS[j][i + 1], h01 = HEIGHTS[j + 1][i], h11 = HEIGHTS[j + 1][i + 1];
  return u >= v ? h00 + u * (h10 - h00) + v * (h11 - h10) : h00 + v * (h01 - h00) + u * (h11 - h01);
}

function dunes(kit) {
  const { materials: m, makePen } = kit, pen = makePen(0, 0, 0);
  const N = GRID.length, pos = [], idx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) pos.push(GRID[i], HEIGHTS[j][i], GRID[j]);
  const at = (i, j) => j * N + i;
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const xa = GRID[i], xb = GRID[i + 1], za = GRID[j], zb = GRID[j + 1];
    if (xa >= LOT.x0 && xb <= LOT.x1 && za >= LOT.z0 && zb <= LOT.z1) continue;   // under the lawn
    idx.push(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i + 1, j));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  applyBoxUV(g, 14);
  pen.geo(g, m.desert);
}

// ---- baked sun shadows for whatever stands outside the runtime shadow map ----
const SUN = new THREE.Vector3(...NUKETOWN_ATMOSPHERE.sun).normalize();
const LIGHT = (() => {
  const s = new THREE.Vector3(...NUKETOWN_ATMOSPHERE.sun), f = new THREE.Vector3(0, 0, -1).sub(s).normalize();
  const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
  return { s, f, r, u: new THREE.Vector3().crossVectors(r, f) };
})();
// Footprint of the sun's shadow camera (52 x 40 m around the map) on the ground.
export const inShadowMap = (x, z) => {
  const v = new THREE.Vector3(x, 0, z).sub(LIGHT.s);
  return Math.abs(v.dot(LIGHT.r)) < 51 && Math.abs(v.dot(LIGHT.u)) < 39;
};
const convexHull = pts => {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
};
// Convex polygon clipping (Sutherland-Hodgman). Inside is "left of every edge", so the
// clip polygon is turned counter-clockwise first.
const halfClip = (poly, a, b, keepLeft) => {
  const out = [], k = keepLeft ? 1 : -1;
  const side = p => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) * k;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
};
const ccw = poly => {
  const area = poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  return area < 0 ? poly.slice().reverse() : poly;
};
const inside = (poly, convex) => {
  const c = ccw(convex);
  let out = poly;
  for (let i = 0; i < c.length && out.length; i++) out = halfClip(out, c[i], c[(i + 1) % c.length], true);
  return out;
};
// The part outside a convex polygon, as a handful of convex pieces.
const outside = (poly, convex) => {
  const c = ccw(convex), out = [];
  let rest = poly;
  for (let i = 0; i < c.length && rest.length; i++) {
    out.push(halfClip(rest, c[i], c[(i + 1) % c.length], false));
    rest = halfClip(rest, c[i], c[(i + 1) % c.length], true);
  }
  return out.filter(p => p.length >= 3);
};
export const clipPoly = inside;
// Throw the outline of a part (world points) along the sun onto the dune field. The
// outline is cut against every terrain triangle it touches, so the patch lies exactly
// on the surface however the ground folds under it; where it reaches the road it
// darkens the asphalt instead, and it never spills onto the lawn.
export function castShadow(pen, m, pts) {
  const base = Math.min(...pts.map(p => p[1]));
  const hull = convexHull(pts.map(([x, y, z]) => { const h = (y - base) / SUN.y; return [x - SUN.x * h, z - SUN.z * h]; }));
  if (hull.length < 3) return;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of hull) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const quads = ROAD_QUADS.filter(q => q.some(p => p[0] > x0 - 1 && p[0] < x1 + 1 && p[1] > z0 - 1 && p[1] < z1 + 1));
  const sand = new Soup(), road = new Soup();
  const emit = (soup, poly, floor) => {
    const top = poly.map(p => [p[0], Math.max(terrainY(p[0], p[1]), floor) + 0.04 + 0.0004 * Math.hypot(p[0], p[1]), p[1]]);
    for (let k = 1; k + 1 < top.length; k++) soup.pos.push(...tris([top[0], top[k], top[k + 1]], [0, 1, 0]));
  };
  const i0 = cellOf(x0), i1 = cellOf(x1), j0 = cellOf(z0), j1 = cellOf(z1);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const xa = GRID[i], xb = GRID[i + 1], za = GRID[j], zb = GRID[j + 1];
    for (const t of [[[xa, za], [xa, zb], [xb, zb]], [[xa, za], [xb, zb], [xb, za]]]) {
      const poly = inside(hull, t);
      if (poly.length < 3) continue;
      for (const q of quads) { const rp = inside(poly, q); if (rp.length >= 3) emit(road, rp, 0.02); }
      let rest = outside(poly, LOT_POLY);
      for (const q of quads) rest = rest.flatMap(p => outside(p, q));
      for (const p of rest) emit(sand, p, -1);
    }
  }
  if (sand.pos.length) pen.geo(sand.geo(14), m.shade);
  if (road.pos.length) pen.geo(road.geo(4), m.shadeRoad);
}
// Shaded sand round the foot of a boulder. The baked shadow falls on the far side; this
// is the contact darkening that seats the stone in the ground from every side.
export function contact(pen, m, g, grow) {
  const a = g.attributes.position.array, pts = [];
  let lo = Infinity;
  for (let i = 1; i < a.length; i += 3) lo = Math.min(lo, a[i]);
  for (let i = 0; i < a.length; i += 3) if (a[i + 1] <= lo + 1e-3) pts.push([a[i], a[i + 2]]);
  const hull = convexHull(pts);
  if (hull.length < 3) return;
  const cx = hull.reduce((s, p) => s + p[0], 0) / hull.length, cz = hull.reduce((s, p) => s + p[1], 0) / hull.length;
  castShadow(pen, m, hull.map(([x, z]) => { const d = Math.hypot(x - cx, z - cz) || 1, k = (d + grow) / d, px = cx + (x - cx) * k, pz = cz + (z - cz) * k; return [px, terrainY(px, pz), pz]; }));
}
export const ring = (x, z, r, y0, y1, n = 8) => [y0, y1].flatMap(y => Array.from({ length: n }, (_, i) => [x + Math.cos(i / n * 6.2832) * r, y, z + Math.sin(i / n * 6.2832) * r]));
const boxPts = (x0, y0, z0, x1, y1, z1) => [[x0, y0, z0], [x1, y0, z0], [x0, y0, z1], [x1, y0, z1], [x0, y1, z0], [x1, y1, z0], [x0, y1, z1], [x1, y1, z1]].map(([x, y, z]) => [x, y, z]);
export const geoPts = g => { const a = g.attributes.position.array, out = []; for (let i = 0; i < a.length; i += 3) out.push([a[i], a[i + 1], a[i + 2]]); return out; };
const shadowOf = (pen, m, x, z, parts) => { if (!inShadowMap(x, z)) for (const pts of parts) castShadow(pen, m, pts); };

// ---- small reusable pieces -------------------------------------------------
function tuft(pen, m, x, y, z, rnd, s = 1) {
  const pos = [];
  for (let b = 0; b < 5; b++) {
    const a = rnd() * Math.PI * 2, lean = (0.25 + rnd() * 0.5) * s, h = (0.12 + rnd() * 0.16) * s, w = (0.018 + rnd() * 0.014) * Math.sqrt(s);
    const dx = Math.cos(a), dz = Math.sin(a), bx = x + dx * 0.03 * s, bz = z + dz * 0.03 * s;
    const p0 = [bx - dz * w, y, bz + dx * w], p1 = [bx + dz * w, y, bz - dx * w], tip = [bx + dx * lean * h, y + h, bz + dz * lean * h];
    pos.push(...p0, ...p1, ...tip, ...p1, ...p0, ...tip);   // both windings: the material is single sided
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  pen.geo(g, m);
}

// Weathered rock: a displaced icosphere with smooth normals and a flat underside.
function boulder(rnd, r, detail = 2) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  const sx = 0.8 + rnd() * 0.6, sy = 0.5 + rnd() * 0.35, sz = 0.8 + rnd() * 0.6, ph = rnd() * 6.28;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.18 * Math.sin(x * 4.7 + ph) * Math.cos(y * 3.9 + ph * 1.7) + 0.1 * Math.sin(z * 6.3 + ph * 0.6) + 0.05 * Math.sin(x * 11 + y * 9 + ph);
    const fl = y < 0 ? Math.max(Math.sqrt(1 - y * y), 1 + 0.12 * y) / Math.max(1e-6, Math.sqrt(1 - y * y)) : 1;   // no undercut: the foot stays as wide as the belly
    p.setXYZ(i, x * k * fl * sx * r, Math.max(-0.35 * r, y * k * sy * r), z * k * fl * sz * r);
  }
  g.rotateY(rnd() * 6.28);
  g.computeVertexNormals();
  applyBoxUV(g, 2);
  return g;
}

// Irregular flat patch (stain, sand drift, stepping stone) as a thin prism.
function patch(pen, mat, pts, y0, y1, tile) {
  const soup = new Soup();
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (y1 > y0) soup.quad([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], [(a[0] + b[0]) / 2 - cx, 0, (a[1] + b[1]) / 2 - cz]);
    soup.pos.push(...tris([[cx, y1, cz], [a[0], y1, a[1]], [b[0], y1, b[1]]], [0, 1, 0]));
  }
  pen.geo(soup.geo(tile || mat.userData.tile || 2), mat);
}
const blobPts = (rnd, x, z, rx, rz, n = 11, jitter = 0.28) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2, k = 1 + (rnd() - 0.5) * 2 * jitter;
  return [x + Math.cos(a) * rx * k, z + Math.sin(a) * rz * k];
});

function strip(soup, pts, w, y) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len * w / 2, nz = dx / len * w / 2;
    soup.quad([[ax + nx, y, az + nz], [bx + nx, y, bz + nz], [bx - nx, y, bz - nz], [ax - nx, y, az - nz]], [0, 1, 0]);
  }
}

function beam(pen, mat, a, b, t) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz);
  const g = new THREE.BoxGeometry(t, len, t);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / len, dy / len, dz / len)));
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  applyBoxUV(g, 2);
  pen.geo(g, mat);
}

// Swept round limb (cactus arms, dead branches) with an explicit segment budget.
function limb(pen, mat, r, pts, tubular = 4, radial = 5) {
  const path = new THREE.CatmullRomCurve3(pts.map(v => new THREE.Vector3(...v)));
  pen.geo(new THREE.TubeGeometry(path, tubular, r, radial), mat);
}
// Sagging wire between two points.
export function wire(pen, mat, a, b, sag, r = 0.014) {
  limb(pen, mat, r, [0, 0.25, 0.5, 0.75, 1].map(t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t]), 8, 3);
}

// ---- house hardscape: driveway panels, joints, beds, roof extras -----------
function houseHardscape(kit, H, cfg) {
  const { materials: m, makePen } = kit, pen = makePen(H.cx, H.cz, H.ry), rnd = rng(cfg.seed);
  const g = H.garage, gd = H.garageDoor, b = H.body;
  const along = gd.face === 'x+';                 // driveway runs along local x (west) or z (east)
  const s0 = along ? g.x1 : g.z1, s1 = along ? g.x1 + 4.6 : g.z1 + 4.2;
  const a0 = gd.a0, a1 = gd.a1, TOPY = 0.075;
  const box = (sA, sB, tA, tB, y0, y1, skip) => {
    const soup = new Soup();
    if (along) cutBox(soup, sA, y0, tA, sB, y1, tB, skip); else cutBox(soup, tA, y0, sA, tB, y1, sB, skip);
    pen.geo(soup.geo(m.concrete.userData.tile || 3), m.concrete);
  };
  const filler = (sA, sB, tA, tB, y) => {
    const soup = new Soup(), pts = along ? [[sA, tA], [sB, tA], [sB, tB], [sA, tB]] : [[tA, sA], [tB, sA], [tB, sB], [tA, sB]];
    soup.quad(pts.map(([s, t]) => [s, y, t]), [0, 1, 0]);
    pen.geo(soup.geo(2), m.tire);
  };
  // Panels on top of the slab with a dark filler showing through the joints.
  const nS = 3, nT = 2, gap = 0.014;
  for (let i = 0; i < nS; i++) for (let j = 0; j < nT; j++) {
    const sA = s0 + (s1 - s0) * i / nS + gap / 2, sB = s0 + (s1 - s0) * (i + 1) / nS - gap / 2;
    const tA = a0 + (a1 - a0) * j / nT + gap / 2, tB = a0 + (a1 - a0) * (j + 1) / nT - gap / 2;
    box(sA, sB, tA, tB, 0.06, TOPY, '-y');
  }
  filler(s0, s1, a0, a1, TOPY - 0.004);
  // East house: the slab stops in the lawn, so carry a flush drive up to the boundary fence.
  let drive = along ? { x0: s0, x1: s1, z0: a0, z1: a1 } : { x0: a0, x1: a1, z0: s0, z1: s1 };
  if (!along) {
    const xc = (a0 + a1) / 2;
    let zEnd = s1 + 2.6;
    for (let i = 0; i < BOUNDARY.length; i++) {
      const A = toLocal(H, ...BOUNDARY[i]), B = toLocal(H, ...BOUNDARY[(i + 1) % BOUNDARY.length]);
      if ((A[0] - xc) * (B[0] - xc) > 0 || Math.abs(A[0] - B[0]) < 1e-6) continue;
      const t = (xc - A[0]) / (B[0] - A[0]), z = A[1] + (B[1] - A[1]) * t;
      if (z > s1 && z < zEnd + 3) zEnd = z;
    }
    zEnd -= 0.16;
    const n = Math.max(1, Math.round((zEnd - s1) / 1.3));
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
      const zA = s1 + (zEnd - s1) * i / n + gap / 2, zB = s1 + (zEnd - s1) * (i + 1) / n - gap / 2;
      const xA = a0 + (a1 - a0) * j / 2 + gap / 2, xB = a0 + (a1 - a0) * (j + 1) / 2 - gap / 2;
      box(zA, zB, xA, xB, 0, 0.025, '-y');
    }
    filler(s1, zEnd, a0, a1, 0.021);
    drive = { x0: a0, x1: a1, z0: s0, z1: zEnd };
  }
  // Oil under the parked car and a couple of drips along the drive.
  for (const [s, t, r] of [[(s0 + s1) / 2 + 0.3, (a0 + a1) / 2, 0.2], [(s0 + s1) / 2 - 0.9, (a0 + a1) / 2 + 0.4, 0.11], [s1 - 0.7, a0 + 0.5, 0.14]]) {
    const p = along ? [s, t] : [t, s];
    patch(pen, m.asphalt, blobPts(rnd, p[0], p[1], r, r * 0.7, 9), TOPY, TOPY + 0.004, 4);
  }
  // Planting beds along the front wall, clear of the stoop and the planter box.
  const front = b.x1 + 0.05, bedD = 0.44, e = 0.07, bh = 0.08;
  const st = H.stoops.find(s => s.side === 'E');
  const beds = [[b.z0 + 0.3, st.z0 - 0.2], [st.z1 + 0.2, b.z1 - 0.3]]
    .filter(([z0, z1]) => z1 - z0 > 0.5 && !H.extras.some(x => x.x0 < front + bedD && x.x1 > front && x.z0 < z1 && x.z1 > z0))
    .map(([z0, z1]) => ({ x0: front, x1: front + bedD, z0, z1 }));
  for (const { x0, x1, z0, z1 } of beds) {
    const soup = new Soup();
    cutBox(soup, x0, 0, z0, x1, bh, z0 + e, '-y');
    cutBox(soup, x0, 0, z1 - e, x1, bh, z1, '-y');
    cutBox(soup, x1 - e, 0, z0 + e, x1, bh, z1 - e, '-y');
    pen.geo(soup.geo(m.brick.userData.tile || 1.2), m.brick);
    pen.box(x0, 0, z0 + e, x1 - e, 0.06, z1 - e, m.woodDark, { solid: false });
    const len = z1 - z0 - 2 * e, n = Math.max(2, Math.round(len / 0.55));
    const flowerMats = [m.curtain, m.bedding, m.busYellow];
    for (let i = 0; i < n; i++) {
      const z = z0 + e + len * (i + 0.5) / n, r = 0.13 + rnd() * 0.07;
      pen.geo(blob(r, 1, 0.85).translate(x0 + 0.17 + rnd() * 0.08, 0.06 + r * 0.62, z), m.foliage);
      for (let k = 0; k < 2; k++) {
        const fr = blob(0.035 + rnd() * 0.02, 0, 1).translate(x0 + 0.1 + rnd() * 0.2, 0.06 + r * 1.2 + rnd() * 0.05, z + (rnd() - 0.5) * 0.3);
        pen.geo(fr, flowerMats[(i + k) % 3]);
      }
    }
  }
  // Roof extras: antenna, dish and the mast that takes the service drop.
  const ridgeY = 6.32 + 0.12 + 1.75;
  const mastX = cfg.mastX;
  pen.cyl(mastX, ridgeY + 0.6, 0, 0.03, 1.3, 'y', m.darkMetal, 8);
  pen.box(mastX - 0.03, ridgeY + 1.12, -0.42, mastX + 0.03, ridgeY + 1.18, 0.42, m.darkMetal, { solid: false });
  if (cfg.dish) {
    const dz = 1.5, dy = ridgeY - 1.75 * dz / b.z1 + 0.06, dx = -mastX * 0.6;
    pen.cyl(dx, dy + 0.2, dz, 0.03, 0.45, 'y', m.darkMetal, 8);
    const dish = lathe([[0, 0], [0.2, 0.015], [0.38, 0.06], [0.5, 0.13], [0.52, 0.13], [0.5, 0.15], [0.38, 0.085], [0.2, 0.04], [0, 0.025]], 14, 2);
    dish.rotateX(-0.95).translate(dx, dy + 0.46, dz);
    pen.geo(dish, m.ceramic);
    limb(pen, m.darkMetal, 0.012, [[dx, dy + 0.46, dz], [dx, dy + 0.64, dz - 0.25]], 1, 5);
  } else {
    const ax = mastX + 2.4, az = 0.02;
    pen.cyl(ax, ridgeY + 0.8, az, 0.022, 1.6, 'y', m.darkMetal, 6);
    for (let k = 0; k < 4; k++) pen.box(ax - 0.012, ridgeY + 1.0 + k * 0.16, az - 0.45 + k * 0.07, ax + 0.012, ridgeY + 1.02 + k * 0.16, az + 0.45 - k * 0.07, m.darkMetal, { solid: false });
  }
  // Electric meter and its conduit on the side wall (clear of the door and both windows).
  const mz = b.z0;
  pen.box(cfg.meterX - 0.15, 1.15, mz - 0.13, cfg.meterX + 0.15, 1.6, mz, m.darkMetal, { solid: false });
  pen.cyl(cfg.meterX, 1.38, mz - 0.14, 0.09, 0.04, 'z', m.steel, 10);
  pen.box(cfg.meterX - 0.02, 1.6, mz - 0.05, cfg.meterX + 0.02, 6.3, mz - 0.01, m.steel, { solid: false });
  const [mx, mz2] = toWorld(H, mastX, 0);
  return { mast: { x: mx, y: ridgeY + 1.15, z: mz2 }, beds, drive };
}

// ---- ground cover: tufts, patches, cracks, stains, markings -----------------
function groundCover(kit, infos) {
  const { materials: m, makePen } = kit, pen = makePen(0, 0, 0), rnd = rng(4242);
  const bulb = STREET.bulb, R0 = bulb.r, R1 = bulb.r + 1.3;
  const street = [[-9, 3], [10.5, 3], [12.25, 8], [12, 11.5], [-5.15, 16.5], [-5.25, 10.5], [-11, 8]];
  const paved = (x, z, margin = 0) => Math.hypot(x - bulb.x, z - bulb.z) < R1 + margin || inPoly(x, z, street) || inPoly(x, z, ROAD);
  const blocked = (x, z, margin) => paved(x, z, margin)
    || infos.some(({ H, drive }) => { const [lx, lz] = toLocal(H, x, z); return inRect(lx, lz, drive, margin) || inHouse(H, x, z, margin); })
    || SHEDS.some(s => { const [lx, lz] = toLocal({ cx: s.x, cz: s.z, ry: s.ry }, x, z); return Math.abs(lx) < s.w / 2 + margin && Math.abs(lz) < s.d / 2 + margin; })
    || FENCES.some(([a, b]) => segDist(x, z, a[0], a[1], b[0], b[1]) < 0.1 + margin);

  // Grass tufts: inside the boundary fence, along the kerb, round the sheds and the houses.
  for (let i = 0; i < BOUNDARY.length; i++) {
    const A = BOUNDARY[i], B = BOUNDARY[(i + 1) % BOUNDARY.length];
    if (A[0] === 12 && A[1] === 11.5) continue;   // the exit is a concrete road block
    const dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz), nx = -dz / L, nz = dx / L;
    const s = inPoly((A[0] + B[0]) / 2 + nx * 0.6, (A[1] + B[1]) / 2 + nz * 0.6, BOUNDARY) ? 1 : -1;
    const n = Math.floor(L / 0.5);
    for (let k = 0; k < n; k++) {
      if (rnd() > 0.5) continue;
      const t = (k + rnd()) / n, off = 0.2 + rnd() * 0.4;
      const x = A[0] + dx * t + s * nx * off, z = A[1] + dz * t + s * nz * off;
      if (!blocked(x, z, 0.1)) tuft(pen, m.foliage, x, 0, z, rnd, 0.9 + rnd() * 0.5);
    }
  }
  for (let k = 0; k < 80; k++) {
    const a = rnd() * Math.PI * 2, r = R1 + 0.12 + rnd() * 0.3;
    const x = bulb.x + Math.cos(a) * r, z = bulb.z + Math.sin(a) * r;
    const deg = (Math.atan2(Math.sin(a), Math.cos(a)) * 180) / Math.PI;
    if (deg > 35 && deg < 145) continue;
    if (!blocked(x, z, 0.1)) tuft(pen, m.foliage, x, 0, z, rnd, 0.8 + rnd() * 0.4);
  }
  for (const s of SHEDS) {
    if (s.id.includes('crate') || s.id === 'bulb-low' || s.id === 'bulb-top' || s.id === 'exit-barrier') continue;
    const H = { cx: s.x, cz: s.z, ry: s.ry };
    for (let k = 0; k < 9; k++) {
      const side = Math.floor(rnd() * 4), t = rnd() - 0.5, off = 0.16 + rnd() * 0.3;
      const lx = side < 2 ? t * (s.w + 0.4) : (side === 2 ? -1 : 1) * (s.w / 2 + off);
      const lz = side < 2 ? (side === 0 ? -1 : 1) * (s.d / 2 + off) : t * (s.d + 0.4);
      const [x, z] = toWorld(H, lx, lz);
      if (inPoly(x, z, BOUNDARY) && !blocked(x, z, 0.05)) tuft(pen, m.foliage, x, 0, z, rnd);
    }
  }
  for (const { H, beds } of infos) {
    for (let k = 0; k < 10; k++) {
      const lx = H.body.x0 + 0.3 + rnd() * (H.body.x1 - H.body.x0 - 0.6), lz = H.body.z0 - 0.14 - rnd() * 0.12;
      const [x, z] = toWorld(H, lx, lz);
      if (!blocked(x, z, 0.02)) tuft(pen, m.foliage, x, 0, z, rnd, 0.8);
    }
    for (const b of beds) {
      const n = Math.max(2, Math.round((b.z1 - b.z0) / 0.7));
      for (let i = 0; i < n; i++) {
        const [x, z] = toWorld(H, b.x0 + 0.1 + rnd() * (b.x1 - b.x0 - 0.22), b.z0 + 0.14 + rnd() * (b.z1 - b.z0 - 0.28));
        tuft(pen, m.foliage, x, 0.06, z, rnd, 0.8);
      }
    }
  }
  // Clumps of grass and dry stems growing through the sand that creeps in over the lot
  // edge, so the lawn does not stop at a drawn line.
  for (const [ax, az, bx, bz] of [[LOT.x0, LOT.z0, LOT.x1, LOT.z0], [LOT.x1, LOT.z0, LOT.x1, LOT.z1], [LOT.x1, LOT.z1, LOT.x0, LOT.z1], [LOT.x0, LOT.z1, LOT.x0, LOT.z0]]) {
    const L = Math.hypot(bx - ax, bz - az), n = Math.round(L / 0.9);
    for (let i = 0; i < n; i++) {
      const t = (i + rnd()) / n, d = rnd() * 3.8, x = ax + (bx - ax) * t + (bz - az) / L * d, z = az + (bz - az) * t - (bx - ax) / L * d;
      if (!blocked(x, z, 0.1)) tuft(pen, rnd() < 0.45 ? m.straw : m.foliage, x, 0.006, z, rnd, 0.9 + rnd() * 0.9);
    }
  }
  // Scattered lawn tufts and pebbles so the big flat lawn is not one texture.
  for (let k = 0; k < 110; k++) {
    const x = LOT.x0 + 1 + rnd() * (LOT.x1 - LOT.x0 - 2), z = LOT.z0 + 1 + rnd() * (LOT.z1 - LOT.z0 - 2);
    if (!blocked(x, z, 0.4) && inPoly(x, z, BOUNDARY)) tuft(pen, m.foliage, x, 0, z, rnd, 0.7 + rnd() * 0.5);
  }
  for (let k = 0; k < 46; k++) {
    const x = LOT.x0 + 0.5 + rnd() * (LOT.x1 - LOT.x0 - 1), z = LOT.z0 + 0.5 + rnd() * (LOT.z1 - LOT.z0 - 1);
    if (blocked(x, z, 0.2)) continue;
    const r = 0.04 + rnd() * rnd() * 0.1;
    pen.geo(boulder(rnd, r, 0).translate(x, r * 0.25, z), m.concrete);
  }
  // Dry patches where the sand shows through the lawn.
  for (let placed = 0, tries = 0; placed < 14 && tries < 400; tries++) {
    const x = LOT.x0 + 6 + rnd() * (LOT.x1 - LOT.x0 - 12), z = LOT.z0 + 6 + rnd() * (LOT.z1 - LOT.z0 - 12);
    const rx = 0.8 + rnd() * 1.8, rz = 0.5 + rnd() * 1.1;
    if (blocked(x, z, Math.max(rx, rz) + 0.2) || !inPoly(x, z, BOUNDARY)) continue;
    patch(pen, m.desert, blobPts(rnd, x, z, rx, rz, 13, 0.3), 0.004, 0.014 + placed * 0.0006, 6);
    placed++;
  }
  // Asphalt: cracks, tyre marks, oil and sand drifts.
  const soup = new Soup();
  const crack = (x, z, a, len, w) => {
    const pts = [[x, z]];
    let ang = a;
    for (let s = 0; s < len; s++) { ang += (rnd() - 0.5) * 0.9; x += Math.cos(ang) * 0.42; z += Math.sin(ang) * 0.42; pts.push([x, z]); }
    strip(soup, pts, w, 0.036);
  };
  for (let k = 0; k < 9; k++) {
    const a = rnd() * Math.PI * 2, r = 1.5 + rnd() * (R0 - 3.5);
    crack(bulb.x + Math.cos(a) * r, bulb.z + Math.sin(a) * r, rnd() * Math.PI * 2, 5 + Math.floor(rnd() * 4), 0.014 + rnd() * 0.012);
  }
  for (const [x, z] of [[1.0, 9.6], [6.5, 10.4], [3.8, 13.2], [8.2, 14.0], [-1.5, 12.4]]) crack(x, z, Math.PI / 2 + (rnd() - 0.5), 5 + Math.floor(rnd() * 3), 0.016);
  const marks = (x0, z0, x1, z1, bow) => {
    for (const off of [-0.55, 0.55]) {
      const pts = [];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10, bx = x0 + (x1 - x0) * t, bz = z0 + (z1 - z0) * t;
        const nx = -(z1 - z0), nz = x1 - x0, nl = Math.hypot(nx, nz) || 1;
        const k = off + bow * Math.sin(t * Math.PI);
        pts.push([bx + nx / nl * k, bz + nz / nl * k]);
      }
      for (let i = 0; i < 10; i++) if ((i * 7 + Math.round(Math.abs(off) * 10)) % 4 !== 1) strip(soup, [pts[i], pts[i + 1]], 0.13, 0.036);
    }
  };
  marks(2.2, 6.6, 2.9, 1.8, 0.35);
  marks(4.6, -3.6, 4.9, -0.6, -0.3);
  marks(-1.2, 8.6, 3.6, 13.6, 0.5);
  pen.geo(soup.geo(2), m.tire);
  for (const [x, z, r] of [[2.5, 0.1, 0.3], [2.9, 3.4, 0.2], [-1.3, 6.1, 0.32], [-1.0, 3.2, 0.18], [3.3, 9.0, 0.22], [6.0, 12.0, 0.16]]) {
    patch(pen, m.tire, blobPts(rnd, x, z, r, r * 0.75, 10), 0.033, 0.038, 2);
  }
  for (let k = 0; k < 12; k++) {
    const a = (150 + rnd() * 235) * Math.PI / 180, r = R0 - 0.3 - rnd() * 0.5;
    const x = bulb.x + Math.cos(a) * r, z = bulb.z + Math.sin(a) * r;
    patch(pen, m.desert, blobPts(rnd, x, z, 0.35 + rnd() * 0.5, 0.25 + rnd() * 0.3, 11, 0.3), 0.03, 0.044 + k * 0.0008, 6);
  }
  // Painted lane arrows on the exit road.
  const arrow = (x, z, dir, len = 2.3) => {
    const s = new Soup(), w = 0.13, hw = 0.46, hl = 0.95;
    const P = (f, l) => [x + dir[0] * f - dir[1] * l, 0.042, z + dir[1] * f + dir[0] * l];
    s.quad([P(0, -w), P(len - hl, -w), P(len - hl, w), P(0, w)], [0, 1, 0]);
    s.pos.push(...tris([P(len - hl, -hw), P(len, 0), P(len - hl, hw)], [0, 1, 0]));
    pen.geo(s.geo(2), m.trim);
  };
  const rd = [0.118, 0.993];
  arrow(1.5, 10.6, rd);
  arrow(5.9, 13.4, [-rd[0], -rd[1]]);
}

// ---- yard extras ------------------------------------------------------------
function yardExtras(kit) {
  const { materials: m, makePen } = kit, pen = makePen(0, 0, 0), rnd = rng(777);
  // Stepping stones from each deck step to the shed / box at the end of the yard.
  const stones = (pts, n) => {
    const segs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
    const total = segs.reduce((s, v) => s + v, 0);
    for (let i = 0; i < n; i++) {
      let d = total * (i + 0.5) / n, k = 0;
      while (k < segs.length - 1 && d > segs[k]) { d -= segs[k]; k++; }
      const a = pts[k], b = pts[k + 1], len = segs[k], t = d / len;
      const bow = Math.sin(((i + 0.5) / n) * Math.PI) * 0.35;
      const x = a[0] + (b[0] - a[0]) * t + (b[1] - a[1]) / len * bow, z = a[1] + (b[1] - a[1]) * t - (b[0] - a[0]) / len * bow;
      const r = 0.24 + rnd() * 0.07;
      patch(pen, m.sidewalk, blobPts(rnd, x, z, r, r * 0.8, 8, 0.16), 0, 0.026, 3);
    }
  };
  stones([[-22.6, -1.6], [-25.6, 2.9]], 8);
  stones([[21.6, -5.0], [24.6, -6.6], [30.3, -6.9]], 12);   // round the west end of the picket fence
  // Clothes line in the west back yard, hung above head height.
  const { tube } = detailTools(pen, m);
  const [ax, az, bx, bz] = [-28.2, -9.6, -24.2, -9.6];
  for (const [x, z] of [[ax, az], [bx, bz]]) {
    pen.cyl(x, 1.25, z, 0.035, 2.5, 'y', m.woodDark, 8);
    pen.box(x - 0.03, 2.44, z - 0.45, x + 0.03, 2.5, z + 0.45, m.woodDark, { solid: false });
  }
  for (const off of [-0.38, 0.38]) tube(m.trim, 0.006, [[ax, 2.46, az + off], [(ax + bx) / 2, 2.4, az + off], [bx, 2.46, bz + off]], 4);
  const cloths = [[0.5, 0.9, m.bedding], [1.6, 0.6, m.curtain], [2.5, 1.0, m.fabric], [3.4, 0.7, m.bedding]];
  for (const [t, w, mat] of cloths) {
    const x = ax + (bx - ax) * t, z = az;
    for (const dz of [-0.36, 0.36]) {
      const g = new THREE.PlaneGeometry(w, 0.42).rotateY(dz < 0 ? 0 : Math.PI).translate(x, 2.2, z + dz);
      pen.geo(g, mat);
    }
  }
  // A ball left on the lawn.
  pen.geo(new THREE.SphereGeometry(0.11, 12, 8).translate(-25.2, 0.11, 1.6), m.carRed);
}

// ---- the road beyond the exit ----------------------------------------------
function roadWorks(kit) {
  const { materials: m, makePen } = kit, pen = makePen(0, 0, 0), rnd = rng(31337);
  // The street carries on past the map edge. Out in the dunes the sand eats into both
  // edges and the last stretch frays away to nothing.
  for (let i = 0; i + 1 < ROAD_Z.length; i++) pen.flat(ROAD_QUADS[i + 1], 0.02, m.asphalt);
  for (let k = 0; k < 34; k++) {       // sand blowing in over the edges of the road
    const z = 21 + rnd() * 84, side = rnd() < 0.5 ? -1 : 1, x = roadEdge(z, side) + side * (rnd() * 1.2 - 0.5);
    patch(pen, m.desert, blobPts(rnd, x, z, 0.7 + rnd() * rnd() * 2.4, 0.5 + rnd() * 1.2, 10, 0.3), 0.021, 0.027, 14);
  }
  // Post-and-rail fences along both sides, from the map edge out to where the sand takes
  // the road.
  for (const side of [-1, 1]) {
    let prev = null;
    for (let z = 21; z <= 66.01; z += 3) {
      const x = roadEdge(z, side) + side * 1.7, y = low(x, z, 0.3), cur = [x, y, z];
      pen.box(x - 0.07, y - 0.3, z - 0.07, x + 0.07, y + 1.25, z + 0.07, m.woodFence, { solid: false });
      if (prev) for (const h of [0.52, 1.0]) beam(pen, m.woodFence, [prev[0], prev[1] + h, prev[2]], [cur[0], cur[1] + h, cur[2]], 0.08);
      shadowOf(pen, m, x, z, [ring(x, z, 0.07, y, y + 1.25, 4)]);
      prev = cur;
    }
  }
  // Gravel shoulders up to where the road starts to break up.
  const sh = new Soup(), wz = []; for (let z = 16.5; z <= 108; z += 6.5) wz.push(z);
  for (let i = 0; i + 1 < wz.length; i++) for (const side of [-1, 1]) {
    const a = wz[i], b = wz[i + 1];
    const xa = roadEdge(a, side), xb = roadEdge(b, side);
    sh.quad([[xa, -0.012, a], [xb, -0.012, b], [xb + side * 0.8, -0.012, b], [xa + side * 0.8, -0.012, a]], [0, 1, 0]);
  }
  pen.geo(sh.geo(3), m.sidewalk);
  const dash = (x, z, w, len) => pen.box(x - w / 2, 0.03, z, x + w / 2, 0.04, z + len, m.trim, { solid: false });
  for (let z = 18.6; z < 68; z += 4.2) dash(roadMid(z), z, 0.16, 1.6);
  for (let z = 74; z < 196; z += 8) dash(roadMid(z), z, 0.2 + (z - 70) * 0.0012, 2.2 + (z - 70) * 0.012);
  for (let k = 0; k < 16; k++) {
    const z = 118 + k * 7.4 + rnd() * 4, x = roadMid(z) + (rnd() - 0.5) * 14, s = 2 + k * 0.42 + rnd() * 2;
    patch(pen, m.desert, blobPts(rnd, x, z, s * 1.4, s, 13, 0.34), 0.02, 0.026, 14);
  }
}

// ---- desert: boulders, cacti, snags, scrub ---------------------------------
function desertLife(kit) {
  const { materials: m, makePen } = kit, pen = makePen(0, 0, 0), rnd = rng(9001);
  const open = (x, z, pad) => (Math.abs(x) > LOT.x1 + pad || z < LOT.z0 - pad || z > LOT.z1 + pad) && roadDist(x, z) > 6 + pad;
  const rock = (x, z, r, detail) => {
    const g = boulder(rnd, r, detail).translate(x, low(x, z, r * 0.8) + r * 0.22, z);   // bedded in: no gap on the downhill side
    pen.geo(g, m.concrete);
    if (!inShadowMap(x, z)) { castShadow(pen, m, geoPts(g)); if (r >= 1.2) contact(pen, m, g, 0.25 + r * 0.08); }
  };
  for (const [x, z, r] of [[-52, -31, 2.4], [-47, 9, 1.9], [49, -34, 2.1], [51, 14, 1.8], [-46, 28, 2.0], [33, -43, 2.4], [-20, -40, 1.7],
    [62, -10, 2.2], [-66, -14, 2.0], [42, 36, 1.7], [-30, -36, 1.4], [14, -41, 1.5], [-72, 30, 2.8], [70, -44, 3.0], [-58, -52, 3.4], [58, 48, 2.6]]) {
    rock(x, z, r, r > 2 ? 2 : 1);
    for (let k = 0, n = 3 + Math.floor(rnd() * 3); k < n; k++) {      // a scatter of smaller stones round each
      const a = rnd() * Math.PI * 2, d = r * (1.1 + rnd() * 1.3);
      rock(x + Math.cos(a) * d, z + Math.sin(a) * d, 0.22 + rnd() * 0.4, 0);
    }
  }
  // Rock outcrops at the foot of the mesas give the far field something to read against.
  for (const [x, z, r] of [[-130, -150, 9], [150, -120, 8], [-170, 60, 10], [120, 160, 9], [20, -210, 11], [-90, 190, 8]]) {
    rock(x, z, r, 1);
    for (let k = 0; k < 9; k++) { const a = rnd() * Math.PI * 2, d = r * (0.95 + rnd() * 0.45); rock(x + Math.cos(a) * d, z + Math.sin(a) * d, 0.6 + rnd() * 1.3, 0); }   // talus at the foot
  }
  const saguaro = (x, z, h) => {
    const y = terrainY(x, z) - 0.08, r = 0.17 + h * 0.022;
    pen.geo(lathe([[0, 0], [r * 0.9, 0], [r, 0.3], [r, h - 0.4], [r * 0.93, h - 0.12], [r * 0.6, h], [0, h + 0.04]], 8, 2).translate(x, y, z), m.foliage);
    const parts = [ring(x, z, r, y, y + h, 8)], arms = 1 + Math.floor(rnd() * 2.6);
    for (let i = 0; i < arms; i++) {
      const a = rnd() * Math.PI * 2, ay = h * (0.28 + rnd() * 0.34), out = 0.45 + rnd() * 0.3, up = 0.8 + rnd() * 1.0, ar = r * 0.62;
      const ex = x + Math.cos(a) * (r + out), ez = z + Math.sin(a) * (r + out);
      limb(pen, m.foliage, ar, [[x + Math.cos(a) * r * 0.5, y + ay, z + Math.sin(a) * r * 0.5], [ex, y + ay + 0.05, ez], [ex, y + ay + up * 0.6, ez], [ex, y + ay + up, ez]], 5, 5);
      pen.geo(lathe([[ar, 0], [ar * 0.8, 0.08], [0, 0.13]], 5, 2).translate(ex, y + ay + up - 0.01, ez), m.foliage);
      parts.push(ring(x, z, ar, y + ay, y + ay + 0.1, 6), ring(ex, ez, ar, y + ay, y + ay + up, 6));
    }
    shadowOf(pen, m, x, z, parts);
  };
  for (const [x, z, h] of [[-51, -26, 4.2], [-40, -33, 3.6], [-26, -30, 4.6], [-12, -35, 3.8], [4, -31, 4.4], [18, -34, 3.4], [31, -29, 4.8], [45, -37, 4.0],
    [58, -30, 3.6], [-53, -8, 4.4], [-56, 8, 3.8], [-49, 20, 4.2], [52, -14, 4.0], [55, 3, 4.6], [50, 18, 3.6], [-31, 27, 4.0], [-17, 32, 3.6],
    [29, 27, 4.4], [41, 31, 3.8], [-66, -40, 5.2], [68, 38, 5.0]]) saguaro(x, z, h);
  // Barrel cactus, prickly pear, ocotillo, yucca and sage scrub: the smaller stuff.
  const barrel = (x, z, s) => {
    const y = terrainY(x, z) - 0.03;
    pen.geo(lathe([[0, 0], [0.2 * s, 0], [0.28 * s, 0.13 * s], [0.26 * s, 0.32 * s], [0.15 * s, 0.43 * s], [0, 0.46 * s]], 8, 2).translate(x, y, z), m.foliage);
    shadowOf(pen, m, x, z, [ring(x, z, 0.27 * s, y, y + 0.4 * s, 6)]);
  };
  const pear = (x, z, s) => {
    const y = terrainY(x, z) - 0.03, pads = [];
    for (let i = 0, n = 3 + Math.floor(rnd() * 3); i < n; i++) {
      const a = rnd() * Math.PI * 2, d = i ? 0.22 * s + rnd() * 0.25 * s : 0, r = (0.2 + rnd() * 0.12) * s, py = y + r * 1.1 + (i > 1 ? 0.25 * s : 0);
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      pen.geo(blob(r, 0, 1).scale(1, 1.25, 0.3).rotateY(rnd() * 3.14).translate(px, py, pz), m.foliage);
      pads.push(ring(px, pz, r, py - r, py + r, 6));
    }
    shadowOf(pen, m, x, z, pads);
  };
  const ocotillo = (x, z, h) => {
    const y = terrainY(x, z) - 0.05, tips = [[x, y, z]];
    for (let i = 0, n = 7 + Math.floor(rnd() * 5); i < n; i++) {
      const a = rnd() * Math.PI * 2, lean = 0.25 + rnd() * 0.5, len = h * (0.7 + rnd() * 0.5);
      const tip = [x + Math.cos(a) * len * lean, y + len * 0.95, z + Math.sin(a) * len * lean];
      limb(pen, m.sage, 0.024, [[x, y, z], [x + Math.cos(a) * len * lean * 0.45, y + len * 0.55, z + Math.sin(a) * len * lean * 0.45], tip], 2, 3);
      tips.push(tip);
    }
    shadowOf(pen, m, x, z, [tips]);
  };
  const yucca = (x, z, s) => {
    const y = terrainY(x, z) - 0.02, pos = [], tips = [];
    for (let i = 0, n = 11; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * 0.4, tilt = 0.35 + rnd() * 0.75, len = s * (0.45 + rnd() * 0.35), w = 0.05 * s;
      const dx = Math.cos(a), dz = Math.sin(a), tip = [x + dx * len * tilt, y + len * (1 - tilt * 0.45), z + dz * len * tilt];
      const p0 = [x - dz * w, y, z + dx * w], p1 = [x + dz * w, y, z - dx * w];
      pos.push(...p0, ...p1, ...tip, ...p1, ...p0, ...tip);
      tips.push(tip);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    pen.geo(g, m.sage);
    shadowOf(pen, m, x, z, [[...tips, [x, y, z]]]);
  };
  const sage = (x, z, s) => {
    const y = terrainY(x, z), parts = [];
    for (let i = 0; i < 2; i++) {
      const a = rnd() * Math.PI * 2, d = i ? 0.45 * s : 0, r = (i ? 0.32 : 0.5) * s * (0.85 + rnd() * 0.3);
      const g = blob(r, i ? 0 : 1, 0.8).translate(x + Math.cos(a) * d, y + r * 0.5, z + Math.sin(a) * d);
      pen.geo(g, m.sage);
      parts.push(geoPts(g));
    }
    shadowOf(pen, m, x, z, parts);
  };
  // A point d metres out from the lawn edge (dense near the lot, thinning with distance).
  const around = (d0, d1, pow) => {
    const W = LOT.x1 - LOT.x0, D = LOT.z1 - LOT.z0, s = rnd() * 2 * (W + D), d = d0 + Math.pow(rnd(), pow) * (d1 - d0), j = (rnd() - 0.5) * d;
    if (s < W) return [LOT.x0 + s - j, LOT.z0 - d];
    if (s < W + D) return [LOT.x1 + d, LOT.z0 + (s - W) + j];
    if (s < 2 * W + D) return [LOT.x1 - (s - W - D) + j, LOT.z1 + d];
    return [LOT.x0 - d, LOT.z1 - (s - 2 * W - D) - j];
  };
  const scatter = (n, where, pad, make) => {
    for (let placed = 0, tries = 0; placed < n && tries < 900; tries++) {
      const [x, z] = where();
      if (!open(x, z, pad)) continue;
      make(x, z);
      placed++;
    }
  };
  scatter(16, () => around(3, 46, 1.2), 2.5, (x, z) => barrel(x, z, 0.8 + rnd() * 0.7));
  scatter(10, () => around(4, 50, 1.2), 2.5, (x, z) => pear(x, z, 0.9 + rnd() * 0.6));
  scatter(8, () => around(6, 56, 1.1), 3, (x, z) => ocotillo(x, z, 2.2 + rnd() * 1.4));
  scatter(18, () => around(1.5, 52, 1.3), 1.5, (x, z) => yucca(x, z, 0.8 + rnd() * 0.7));
  scatter(18, () => around(1.5, 62, 1.4), 1.5, (x, z) => sage(x, z, 0.8 + rnd() * 0.6));
  const snag = (x, z, h) => {
    const y = terrainY(x, z) - 0.15, lean = (rnd() - 0.5) * 0.9, la = rnd() * 6.28;
    const at = t => [x + Math.cos(la) * lean * t * t, y + h * t, z + Math.sin(la) * lean * t * t];
    limb(pen, m.woodDark, 0.13, [at(0), at(0.35), at(0.7), at(1)], 6, 6);
    const parts = [ring(...at(0).reduce((p, v, i) => (i === 1 ? p : [...p, v]), []), 0.13, y, y + h * 0.2, 6), ring(...at(1).reduce((p, v, i) => (i === 1 ? p : [...p, v]), []), 0.1, y + h * 0.8, y + h, 6)];
    for (let b = 0; b < 4; b++) {
      const p = at(0.4 + b * 0.14), a = rnd() * Math.PI * 2, len = 0.8 + rnd() * 0.9, up = 0.3 + rnd() * 0.5;
      const q = [p[0] + Math.cos(a) * len * 0.55, p[1] + len * up * 0.5, p[2] + Math.sin(a) * len * 0.55], e = [p[0] + Math.cos(a) * len, p[1] + len * up, p[2] + Math.sin(a) * len];
      limb(pen, m.woodDark, 0.045, [p, q, e], 3, 5);
      parts.push([p, q, e, [q[0] + 0.04, q[1], q[2]], [q[0], q[1] + 0.04, q[2]]]);
    }
    shadowOf(pen, m, x, z, parts);
  };
  for (const [x, z, h] of [[-58, -24, 4.0], [44, -41, 3.4], [-33, 35, 3.8], [61, 7, 3.2], [12, -39, 4.2], [-64, 20, 4.4], [36, 44, 3.6]]) snag(x, z, h);
  // Plant communities: one tall plant with scrub, small cacti, stones and bunch grass round it.
  const community = (cx, cz, s) => {
    const pick = rnd();
    if (pick < 0.45) saguaro(cx, cz, 3 + rnd() * 2.6); else if (pick < 0.72) ocotillo(cx, cz, 2.4 + rnd() * 1.6); else snag(cx, cz, 3 + rnd() * 1.6);
    for (let i = 0, n = 2 + Math.floor(rnd() * 3); i < n; i++) {
      const a = rnd() * 6.2832, d = 1.2 + rnd() * 3.2 * s, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d, k = rnd();
      if (!open(x, z, 0.5)) continue;
      if (k < 0.35) sage(x, z, 0.8 + rnd() * 0.5); else if (k < 0.55) barrel(x, z, 0.8 + rnd() * 0.6);
      else if (k < 0.75) yucca(x, z, 0.8 + rnd() * 0.6); else rock(x, z, 0.3 + rnd() * 0.5, 0);
    }
    for (let i = 0; i < 4; i++) {
      const a = rnd() * 6.2832, d = 0.8 + rnd() * 4 * s, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      if (open(x, z, 0.3)) tuft(pen, m.straw, x, terrainY(x, z) - 0.01, z, rnd, 1.5 + rnd() * 1.2);
    }
  };
  scatter(24, () => around(5, 64, 1.25), 4, (x, z) => community(x, z, 0.8 + rnd() * 0.6));
  scatter(12, () => around(3, 46, 1.0), 2, (x, z) => {
    const r = 0.32 + rnd() * 0.25, g = blob(r, 1, 0.9).translate(x, terrainY(x, z) + r * 0.85, z);
    pen.geo(g, m.desert);
    shadowOf(pen, m, x, z, [geoPts(g)]);
  });
  // Rock fields: tight clusters that read as one outcrop breaking up, not as loose stones.
  scatter(26, () => around(1.5, 30, 1.3), 1.5, (cx, cz) => {
    const n = 6 + Math.floor(rnd() * 9), spread = 1.2 + rnd() * 2.4;
    rock(cx, cz, 0.45 + rnd() * 0.5, 1);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * spread, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      if (open(x, z, 0.4)) rock(x, z, 0.1 + rnd() * rnd() * 0.42, 0);
    }
  });
  // Oil drums where the road and the outbuildings are: upright in twos and threes, the
  // odd one on its side.
  const drum = (x, z, mat, tipped) => {
    const y = low(x, z, 0.5) - 0.03;
    const g = lathe([[0, 0], [0.285, 0], [0.295, 0.02], [0.295, 0.28], [0.305, 0.3], [0.295, 0.32], [0.295, 0.56], [0.305, 0.58], [0.295, 0.6], [0.295, 0.86], [0.28, 0.88], [0.27, 0.855], [0, 0.855]], 10, 2);
    if (tipped) { g.rotateZ(Math.PI / 2).translate(x + 0.3, y + 0.27, z); shadowOf(pen, m, x, z, [ring(x, z, 0.3, y, y + 0.58, 6)]); }
    else { g.translate(x, y, z); shadowOf(pen, m, x, z, [ring(x, z, 0.3, y, y + 0.88, 6)]); }
    pen.geo(g, mat);
  };
  const drums = (x, z, n, mats) => {
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.2832, d = i ? 0.68 + rnd() * 0.45 : 0;
      drum(x + Math.cos(a) * d, z + Math.sin(a) * d, mats[i % mats.length], i === n - 1 && n > 2 && rnd() < 0.6);
    }
  };
  drums(28.2, 63.2, 4, [m.darkMetal, m.carRed, m.darkMetal, m.truckBlue]);   // behind the roadside garage
  drums(-57, -1, 3, [m.darkMetal, m.truckBlue, m.darkMetal]);                 // by the west cabin
  drums(16.6, 22.6, 3, [m.carRed, m.darkMetal, m.darkMetal]);                 // just outside the exit, east of the road
  drums(-9.5, 25, 2, [m.darkMetal, m.darkMetal]);                              // west of the road
  drums(-27.5, -79, 3, [m.truckBlue, m.darkMetal, m.carRed]);                  // by the north cabin
  // Dry bunch grass: thick near the lawn, thinning out into the dunes.
  for (let placed = 0, tries = 0; placed < 240 && tries < 4000; tries++) {
    const [x, z] = around(0.3, 44, 1.8);
    if (!open(x, z, 0.3)) continue;
    tuft(pen, m.straw, x, terrainY(x, z) - 0.01, z, rnd, 1.5 + rnd() * 1.2);
    placed++;
  }
}

// ---- beyond the fence: water tower, mast, buildings, billboard, service drops -
function distantSet(kit, masts) {
  const { materials: m, makePen } = kit, pen = makePen(0, 0, 0);
  const local = (p, pts) => pts.map(([x, y, z]) => { const [wx, wz] = p.toWorld(x, z); return [wx, y, wz]; });
  // Water tower: steel legs and bracing, white tank.
  {
    const x = -56, z = -74, R = 3.4, TH = 4.6, legH = 12, y0 = low(x, z, 3) - 0.4, parts = [];
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const lx = x + sx * 2.3, lz = z + sz * 2.3, by = low(lx, lz, 0.5) - 0.6;
      pen.box(lx - 0.19, by, lz - 0.19, lx + 0.19, y0 + legH, lz + 0.19, m.steel, { solid: false });
      parts.push(ring(lx, lz, 0.25, by, y0 + legH, 6));
    }
    for (const yy of [3.8, 7.8]) for (let k = 0; k < 4; k++) {
      const a = [[-1, -1], [1, -1], [1, 1], [-1, 1]], p = a[k], q = a[(k + 1) % 4];
      beam(pen, m.steel, [x + p[0] * 2.3, y0 + yy, z + p[1] * 2.3], [x + q[0] * 2.3, y0 + yy, z + q[1] * 2.3], 0.16);
      beam(pen, m.steel, [x + p[0] * 2.3, y0 + yy, z + p[1] * 2.3], [x + q[0] * 2.3, y0 + yy + 3.8, z + q[1] * 2.3], 0.1);
    }
    pen.geo(lathe([[0, 0], [R * 0.5, 0.2], [R, 0.9], [R, TH - 0.6], [R * 0.6, TH], [0, TH + 0.5]], 16, 2).translate(x, y0 + legH, z), m.trim);
    pen.geo(lathe([[R + 0.04, 0], [R + 0.04, 0.22], [R - 0.1, 0.22]], 16, 2).translate(x, y0 + legH + 2.2, z), m.carRed);
    pen.cyl(x, y0 + legH / 2, z, 0.26, legH, 'y', m.steel, 10);
    parts.push(ring(x, z, R, y0 + legH, y0 + legH + TH, 10));
    shadowOf(pen, m, x, z, parts);
  }
  // Lattice radio mast with red and white bands and a beacon.
  {
    const x = 88, z = -56, y0 = low(x, z, 2) - 0.5, H = 26, levels = 7, w0 = 1.1, w1 = 0.32;
    const corner = (k, t) => { const a = k * Math.PI * 2 / 3 + 0.4, w = w0 + (w1 - w0) * t; return [x + Math.cos(a) * w, y0 + H * t, z + Math.sin(a) * w]; };
    for (let l = 0; l < levels; l++) {
      const t0 = l / levels, t1 = (l + 1) / levels, mat = l % 2 ? m.trim : m.carRed;
      for (let k = 0; k < 3; k++) {
        beam(pen, mat, corner(k, t0), corner(k, t1), 0.2);
        beam(pen, mat, corner(k, t1), corner((k + 1) % 3, t1), 0.13);
        beam(pen, mat, corner(k, t0), corner((k + 1) % 3, t1), 0.1);
      }
    }
    pen.geo(new THREE.SphereGeometry(0.28, 8, 6).translate(x, y0 + H + 0.3, z), m.taillight);
    shadowOf(pen, m, x, z, [[corner(0, 0), corner(1, 0), corner(2, 0), corner(0, 1), corner(1, 1), corner(2, 1)]]);
  }
  // A few buildings out on the plain.
  const building = (x, z, ry, w, d, h, rise, wall, roofMat) => {
    const p = makePen(x, z, ry), y0 = low(x, z, Math.hypot(w, d) / 2) - 0.3, y1 = terrainY(x, z) + h;
    p.box(-w / 2, y0, -d / 2, w / 2, y1, d / 2, wall, { solid: false });
    const soup = new Soup(), o = 0.35;
    soup.quad([[-w / 2 - o, y1, -d / 2 - o], [0, y1 + rise, -d / 2 - o], [0, y1 + rise, d / 2 + o], [-w / 2 - o, y1, d / 2 + o]], [-rise, w / 2, 0]);
    soup.quad([[w / 2 + o, y1, -d / 2 - o], [0, y1 + rise, -d / 2 - o], [0, y1 + rise, d / 2 + o], [w / 2 + o, y1, d / 2 + o]], [rise, w / 2, 0]);
    soup.pos.push(...tris([[-w / 2, y1, -d / 2], [w / 2, y1, -d / 2], [0, y1 + rise, -d / 2]], [0, 0, -1]));
    soup.pos.push(...tris([[-w / 2, y1, d / 2], [w / 2, y1, d / 2], [0, y1 + rise, d / 2]], [0, 0, 1]));
    p.geo(soup.geo(2), roofMat);
    shadowOf(pen, m, x, z, [local(p, boxPts(-w / 2 - o, y0, -d / 2 - o, w / 2 + o, y1, d / 2 + o)).concat(local(p, [[0, y1 + rise, -d / 2 - o], [0, y1 + rise, d / 2 + o]]))]);
    return { p, y: terrainY(x, z) };
  };
  {
    const { p, y } = building(-62, -6, 0.5 + Math.PI, 9, 6.5, 4.4, 2.4, m.woodFence, m.roof);   // door towards the town
    p.box(-1.6, y - 0.4, -3.32, 1.6, y + 3.0, -3.26, m.woodDark, { solid: false });
    p.box(-1.75, y + 3.0, -3.34, 1.75, y + 3.14, -3.24, m.trim, { solid: false });
    for (const lx of [-3.3, 3.3]) p.box(lx - 0.5, y + 2.2, -3.32, lx + 0.5, y + 3.0, -3.27, m.vehicleGlass, { solid: false });
  }
  {
    const { p, y } = building(-34, -80, -0.2 + Math.PI, 10, 7, 4.0, 2.1, m.sidingYellow, m.roof);
    p.box(-0.55, y - 0.3, -3.56, 0.55, y + 2.2, -3.5, m.woodDark, { solid: false });
    for (const lx of [-3.3, 3.3]) {
      p.box(lx - 0.75, y + 1.1, -3.53, lx + 0.75, y + 2.4, -3.5, m.vehicleGlass, { solid: false });
      p.box(lx - 0.85, y + 1.0, -3.56, lx + 0.85, y + 1.1, -3.48, m.trim, { solid: false });
    }
    p.box(-5.4, y + 2.5, -4.6, 5.4, y + 2.66, -3.5, m.roof, { solid: false });
    for (const lx of [-5.1, 5.1]) p.box(lx - 0.09, y - 0.3, -4.5, lx + 0.09, y + 2.5, -4.32, m.trim, { solid: false });
  }
  {
    // Roadside garage with a pump canopy, east of the exit road.
    const x = 34, z = 58, p = makePen(x, z, 0.1), y0 = low(x, z, 8) - 0.4, y = terrainY(x, z), parts = [];
    const put = (x0, yy0, z0, x1, yy1, z1, mat) => { p.box(x0, yy0, z0, x1, yy1, z1, mat, { solid: false }); parts.push(local(p, boxPts(x0, yy0, z0, x1, yy1, z1))); };
    put(-6, y0, -3.5, 6, y + 3.7, 3.5, m.trim);
    put(-6.06, y + 3.35, -3.56, 6.06, y + 3.7, 3.56, m.carRed);
    put(-6.06, y + 0.0, -3.56, 6.06, y + 0.35, 3.56, m.concrete);
    for (const lx of [-4.5, 4.5]) for (const lz of [-6.4, -4.8]) put(lx - 0.16, y0, lz - 0.16, lx + 0.16, y + 4.3, lz + 0.16, m.steel);
    put(-5.5, y + 4.3, -6.8, 5.5, y + 4.6, -4.4, m.carRed);
    put(-5.56, y + 4.18, -6.86, 5.56, y + 4.3, -4.34, m.trim);
    for (const lx of [-2.4, 2.4]) {
      put(lx - 0.38, y0, -5.9, lx + 0.38, y + 1.5, -5.3, m.steel);
      put(lx - 0.4, y + 0.95, -5.92, lx + 0.4, y + 1.25, -5.28, m.carRed);
    }
    p.box(-0.5, y - 0.3, -3.57, 0.5, y + 2.15, -3.5, m.woodDark, { solid: false });
    for (const lx of [-3.6, 3.6]) {
      p.box(lx - 1.3, y + 0.9, -3.55, lx + 1.3, y + 2.6, -3.5, m.vehicleGlass, { solid: false });
      p.box(lx - 1.4, y + 0.8, -3.58, lx + 1.4, y + 0.9, -3.48, m.trim, { solid: false });
    }
    // Back of the shop: a service door, two windows, a condenser and a roof unit.
    p.box(-0.55, y - 0.3, 3.5, 0.55, y + 2.1, 3.56, m.woodDark, { solid: false });
    p.box(-0.66, y + 2.1, 3.5, 0.66, y + 2.2, 3.6, m.trim, { solid: false });
    for (const lx of [-3.6, 3.6]) {
      p.box(lx - 1.2, y + 1.0, 3.5, lx + 1.2, y + 2.4, 3.55, m.vehicleGlass, { solid: false });
      p.box(lx - 1.3, y + 0.9, 3.5, lx + 1.3, y + 1.0, 3.6, m.trim, { solid: false });
    }
    p.box(4.6, y + 0.15, 3.5, 5.8, y + 0.85, 3.95, m.steel, { solid: false });
    p.box(4.66, y + 0.25, 3.95, 5.74, y + 0.75, 3.97, m.darkMetal, { solid: false });
    p.box(1.9, y + 3.7, 0.3, 3.1, y + 4.3, 1.2, m.steel, { solid: false });
    put(-9.2, y0, -2.2, -8.9, y + 6.4, -1.9, m.steel);
    put(-10.1, y + 5.2, -2.3, -8.0, y + 6.6, -1.8, m.carRed);
    shadowOf(pen, m, x, z, parts);
  }
  // Billboard on the west side of the exit road, facing the town.
  {
    const x = -14, z = 38, y0 = low(x, z, 4) - 0.5, p = makePen(x, z, Math.atan2(x, z)), parts = [];
    for (const lx of [-2.5, 2.5]) {
      p.box(lx - 0.19, y0, -0.19, lx + 0.19, y0 + 7.6, 0.19, m.darkMetal, { solid: false });
      parts.push(local(p, boxPts(lx - 0.19, y0, -0.19, lx + 0.19, y0 + 7.6, 0.19)));
    }
    p.box(-3.3, y0 + 3.9, -0.16, 3.3, y0 + 7.0, 0.06, m.woodDark, { solid: false });
    p.geo(new THREE.PlaneGeometry(6.2, 2.9).rotateY(Math.PI).translate(0, y0 + 5.45, -0.17), m.billboard || m.sign);
    for (const yy of [4.5, 5.45, 6.4]) p.box(-3.2, y0 + yy - 0.07, 0.06, 3.2, y0 + yy + 0.07, 0.16, m.darkMetal, { solid: false });
    parts.push(local(p, boxPts(-3.3, y0 + 3.9, -0.16, 3.3, y0 + 7.0, 0.06)));
    shadowOf(pen, m, x, z, parts);
  }
  // Wind pump north of the lot: lattice tower, multi-blade wheel and tail vane, the wheel
  // turned towards the town.
  {
    const x = -18, z = -50, y0 = low(x, z, 2) - 0.3, H = 8.6, p = makePen(x, z, 0.5), parts = [];
    const leg = (k, t) => { const s = 1.0 - 0.78 * t, a = k * Math.PI / 2 + Math.PI / 4; return [Math.cos(a) * s * 1.3, y0 + H * t, Math.sin(a) * s * 1.3]; };
    for (let k = 0; k < 4; k++) {
      beam(p, m.steel, leg(k, 0), leg(k, 1), 0.09);
      for (const t of [0.25, 0.5, 0.75]) {
        beam(p, m.steel, leg(k, t), leg((k + 1) % 4, t), 0.05);
        beam(p, m.steel, leg(k, t - 0.25), leg((k + 1) % 4, t), 0.04);
      }
    }
    const yc = y0 + H + 0.3, zw = 0.6, R = 1.75, pos = [], fan = (pts, mat) => {
      const q = [];
      for (const v of [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]) q.push(...pts[v]);   // both windings: the material is single sided
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(q, 3));
      g.computeVertexNormals();
      p.geo(g, mat);
    };
    for (let i = 0; i < 14; i++) {
      const a = i * Math.PI * 2 / 14, c = Math.cos(a), s = Math.sin(a);
      fan([[c * 0.45 - s * 0.07, yc + s * 0.45 + c * 0.07, zw], [c * R - s * 0.3, yc + s * R + c * 0.3, zw + 0.1], [c * R + s * 0.3, yc + s * R - c * 0.3, zw + 0.1], [c * 0.45 + s * 0.07, yc + s * 0.45 - c * 0.07, zw]], m.darkMetal);
    }
    for (const r of [R, 0.95]) p.geo(new THREE.TorusGeometry(r, 0.025, 4, 14).translate(0, yc, zw + 0.05), m.steel);
    p.geo(lathe([[0, -0.22], [0.17, -0.22], [0.17, 0.22], [0, 0.22]], 8, 2).rotateX(Math.PI / 2).translate(0, yc, zw - 0.1), m.steel);
    beam(p, m.steel, [0, yc, zw - 0.2], [0, yc, -2.0], 0.06);
    fan([[0, yc - 0.5, -2.6], [0, yc + 0.5, -2.6], [0, yc + 0.28, -1.5], [0, yc - 0.28, -1.5]], m.carRed);
    p.box(-0.32, y0 + H - 0.06, -0.5, 0.32, y0 + H, zw + 0.2, m.woodDark, { solid: false });
    parts.push(local(p, [leg(0, 0), leg(1, 0), leg(2, 0), leg(3, 0), leg(0, 1), leg(1, 1), leg(2, 1), leg(3, 1)]));
    parts.push(local(p, Array.from({ length: 10 }, (_, i) => [Math.cos(i * 0.6283) * R, yc + Math.sin(i * 0.6283) * R, zw])));
    shadowOf(p, m, x, z, parts);
  }
  // Service drops from the nearest utility pole to each house mast.
  const poles = [[-46, -24], [-24, -26.5], [-2, -25], [20, -27], [44, -25]];
  for (const mast of masts) {
    const pole = poles.reduce((best, p) => (Math.hypot(p[0] - mast.x, p[1] - mast.z) < Math.hypot(best[0] - mast.x, best[1] - mast.z) ? p : best));
    for (const off of [-0.75, 0, 0.75]) {
      wire(pen, m.darkMetal, [pole[0] + off, 7.55, pole[1] + 0.14 * Math.sign(off)], [mast.x + off * 0.5, mast.y, mast.z], 0.85, 0.009);
    }
  }
}

export function buildLandscape(kit) {
  const west = houseHardscape(kit, HOUSES.west, { seed: 11, mastX: -1.6, dish: false, meterX: -2.4 });
  const east = houseHardscape(kit, HOUSES.east, { seed: 23, mastX: 1.4, dish: true, meterX: -2.2 });
  groundCover(kit, [{ H: HOUSES.west, ...west }, { H: HOUSES.east, ...east }]);
  yardExtras(kit);
  roadWorks(kit);
  dunes(kit);
  desertLife(kit);
  distantSet(kit, [west.mast, east.mast]);
}
