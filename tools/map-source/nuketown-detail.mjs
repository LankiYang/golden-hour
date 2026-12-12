// Shared high-detail construction helpers for the Nuketown map source: swept
// sheets, turned parts, bevelled strips, tubes and pressed profiles. Visual only:
// every helper hands geometry to a pen and never emits a collider, so collision,
// glass and navigation stay with the layout and prop builders.
import * as T from 'three';
import { applyBoxUV } from './nuketown-kit.mjs';
import { chamferBox, roundBox, lathe } from './nuketown-shapes.mjs';

export const sides = [-1, 1], pi = Math.PI;
export const arc = (n, fn) => Array.from({ length: n + 1 }, (_, i) => fn(i * pi / n));
export const profile = pts => new T.Shape(pts.map(([x, y]) => new T.Vector2(x, y)));
export const V = (x, y, z) => new T.Vector3(x, y, z);

// One quad whose winding faces `dir` (glass, plates and panels seen from one side).
export function face(a, b, c, d, dir) {
  const n = V(0, 0, 0).subVectors(b, a).cross(V(0, 0, 0).subVectors(c, a));
  const order = n.dot(dir) >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(order.flatMap(q => [q.x, q.y, q.z]), 3));
  g.computeVertexNormals();
  applyBoxUV(g);
  return g;
}

// Smooth a sheet across adjacent stations but not across the cut ends.
export function sheet(rows, reverse = false) {
  const geom = new T.BufferGeometry(), indices = [], stride = rows[0].length;
  geom.setAttribute('position', new T.Float32BufferAttribute(rows.flat(2), 3));
  for (let i = 1; i < rows.length; i++) for (let j = 1; j < stride; j++) {
    const k = i * stride + j, u = k - stride;
    indices.push(u - 1, u, k, u - 1, k, k - 1);
  }
  geom.setIndex(reverse ? indices.reverse() : indices);
  geom.computeVertexNormals();
  applyBoxUV(geom);
  return geom;
}

// One satin-nickel material for every detailed vehicle, so the bake keeps a single bucket.
let nickel = null;

export function detailTools(pen, m) {
  const put = (g, mat, x, y, z) => {
    // UV seams on untextured turned parts prevent vertex sharing at bake time.
    if (!mat.map) g.deleteAttribute('uv');
    pen.geo(g.translate(x, y, z), mat);
  };
  const bevel = (mat, x, y, z, w, h, d, r = .012) => {
    // Thin inset strips have no visible return edge at this scale.
    const g = Math.min(w, h, d) <= .024 ? new T.BoxGeometry(w, h, d) : chamferBox(w, h, d, r);
    put(g, mat, x, y, z);
  };
  const soft = (mat, x, y, z, w, h, d, r) => put(roundBox(w, h, d, r), mat, x, y, z);
  const panel = (a, b, c, d, e, f, mat) => pen.box(a, b, c, d, e, f, mat, { solid: false });
  const tube = (mat, radius, points, segments = 6) => {
    const path = new T.CatmullRomCurve3(points.map(v => new T.Vector3(...v)));
    const g = new T.TubeGeometry(path, points.length === 2 ? 1 : points.length > 12 ? points.length - 1 : points.length * 2, radius, segments);
    applyBoxUV(g);
    pen.geo(g, mat);
  };
  const press = (mat, path, a, b) => {
    const g = new T.ExtrudeGeometry(profile(path), { depth: Math.abs(b - a), bevelEnabled: false });
    applyBoxUV(g);
    put(g, mat, 0, 0, Math.min(a, b));
  };
  const dome = (mat, x, y, z, rx, ry, rz) => put(new T.SphereGeometry(1, 12, 6).scale(rx, ry, rz), mat, x, y, z);
  nickel ??= new T.MeshStandardMaterial({ color: 0xd3d5ce, roughness: .27, metalness: .62, vertexColors: true });
  nickel.name = 'coach-satin-nickel';
  return { pen, m, put, bevel, soft, panel, tube, press, dome, bright: nickel };
}

// ---- shared strip / box helpers (house, yard and interior detail passes) ----
export const MAXLEN = 1.7; // strips are pre-cut under the baker's 1.8 m subdivision edge

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Equal pieces no longer than MAXLEN along a strip.
export const pieces = (s0, s1) => {
  const n = Math.max(1, Math.ceil((s1 - s0) / MAXLEN - 1e-6));
  return Array.from({ length: n }, (_, i) => [s0 + (s1 - s0) * i / n, s0 + (s1 - s0) * (i + 1) / n]);
};

// Fan-triangulated polygon whose winding faces `want`.
export function tris(pts, want) {
  const fwd = dot(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])), want) >= 0;
  const out = [];
  for (let i = 1; i < pts.length - 1; i++) {
    for (const p of fwd ? [pts[0], pts[i], pts[i + 1]] : [pts[0], pts[i + 1], pts[i]]) out.push(p[0], p[1], p[2]);
  }
  return out;
}

// Flat-shaded triangle soup with box-projected UVs.
export class Soup {
  constructor() { this.pos = []; }
  quad(pts, want) { this.pos.push(...tris(pts, want)); }
  // skip: face name or list of faces to leave out (hidden backs, joints between pieces)
  box(x0, y0, z0, x1, y1, z1, skip = '') {
    const sk = new Set([].concat(skip));
    const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)], [c, d] = [Math.min(y0, y1), Math.max(y0, y1)], [e, f] = [Math.min(z0, z1), Math.max(z0, z1)];
    if (!sk.has('-y')) this.quad([[a, c, e], [b, c, e], [b, c, f], [a, c, f]], [0, -1, 0]);
    if (!sk.has('+y')) this.quad([[a, d, e], [b, d, e], [b, d, f], [a, d, f]], [0, 1, 0]);
    if (!sk.has('-x')) this.quad([[a, c, e], [a, d, e], [a, d, f], [a, c, f]], [-1, 0, 0]);
    if (!sk.has('+x')) this.quad([[b, c, e], [b, d, e], [b, d, f], [b, c, f]], [1, 0, 0]);
    if (!sk.has('-z')) this.quad([[a, c, e], [b, c, e], [b, d, e], [a, d, e]], [0, 0, -1]);
    if (!sk.has('+z')) this.quad([[a, c, f], [b, c, f], [b, d, f], [a, d, f]], [0, 0, 1]);
  }
  geo(tile = 2, swapUV = false) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
    g.computeVertexNormals();
    applyBoxUV(g, tile);
    if (swapUV) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i)); }
    return g;
  }
}

// Axis-aligned box cut into pieces no longer than MAXLEN on any edge. Faces named in
// `skip` are left out, and so are the joints between pieces.
export function cutBox(soup, x0, y0, z0, x1, y1, z1, skip = '') {
  const p0 = [x0, y0, z0], p1 = [x1, y1, z1];
  const lo = p0.map((v, i) => Math.min(v, p1[i])), hi = p0.map((v, i) => Math.max(v, p1[i]));
  const N = lo.map((v, i) => Math.max(1, Math.ceil((hi[i] - v) / MAXLEN - 1e-6)));
  for (let i = 0; i < N[0]; i++) for (let j = 0; j < N[1]; j++) for (let k = 0; k < N[2]; k++) {
    const a = [0, 1, 2].map(q => lo[q] + (hi[q] - lo[q]) * [i, j, k][q] / N[q]);
    const b = [0, 1, 2].map(q => lo[q] + (hi[q] - lo[q]) * ([i, j, k][q] + 1) / N[q]);
    const sk = [].concat(skip);
    if (i > 0) sk.push('-x'); if (i < N[0] - 1) sk.push('+x');
    if (j > 0) sk.push('-y'); if (j < N[1] - 1) sk.push('+y');
    if (k > 0) sk.push('-z'); if (k < N[2] - 1) sk.push('+z');
    soup.box(a[0], a[1], a[2], b[0], b[1], b[2], sk);
  }
}

export function poly(pts, want, tile = 2) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(tris(pts, want), 3));
  g.computeVertexNormals();
  applyBoxUV(g, tile);
  return g;
}

export function cbox(pen, x0, y0, z0, x1, y1, z1, mat, k = 0.01) {
  const g = chamferBox(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), k, mat.userData.tile || 2);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  pen.geo(g, mat);
}
