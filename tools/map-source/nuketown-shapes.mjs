// Geometry helpers for Nuketown furniture and dressing: chamfered carcasses,
// rounded upholstery, lathe-turned parts and pleated fabric. Every helper returns
// a non-indexed BufferGeometry with normals and box-projected UVs so it merges
// with the kit buckets exactly like the plain boxes do.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { applyBoxUV } from './nuketown-kit.mjs';

// Box with a 45-degree chamfer on every edge (6 faces + 12 edge strips + 8 corner
// triangles = 44 triangles). Reads as a machined or upholstered edge that catches
// light, at roughly a third of the cost of a tessellated rounded box.
export function chamferBox(w, h, d, c = 0.015, tile = 2) {
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const k = Math.max(0.001, Math.min(c, hx * 0.49, hy * 0.49, hz * 0.49));
  const v = (sx, sy, sz, axis) => axis === 0
    ? [sx * hx, sy * (hy - k), sz * (hz - k)]
    : axis === 1 ? [sx * (hx - k), sy * hy, sz * (hz - k)] : [sx * (hx - k), sy * (hy - k), sz * hz];
  const tris = [];
  const quad = (a, b, cc, dd) => tris.push([a, b, cc], [a, cc, dd]);
  for (const s of [-1, 1]) {
    quad(v(s, -1, -1, 0), v(s, 1, -1, 0), v(s, 1, 1, 0), v(s, -1, 1, 0));
    quad(v(-1, s, -1, 1), v(1, s, -1, 1), v(1, s, 1, 1), v(-1, s, 1, 1));
    quad(v(-1, -1, s, 2), v(1, -1, s, 2), v(1, 1, s, 2), v(-1, 1, s, 2));
  }
  for (const sa of [-1, 1]) for (const sb of [-1, 1]) {
    quad(v(sa, sb, -1, 0), v(sa, sb, 1, 0), v(sa, sb, 1, 1), v(sa, sb, -1, 1));
    quad(v(sa, -1, sb, 0), v(sa, 1, sb, 0), v(sa, 1, sb, 2), v(sa, -1, sb, 2));
    quad(v(-1, sa, sb, 1), v(1, sa, sb, 1), v(1, sa, sb, 2), v(-1, sa, sb, 2));
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) tris.push([v(sx, sy, sz, 0), v(sx, sy, sz, 1), v(sx, sy, sz, 2)]);
  // The solid is convex and centred on the origin, so the centroid test orients every face outward.
  const pos = [];
  for (const [a, b, cc] of tris) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = cc[0] - a[0], vy = cc[1] - a[1], vz = cc[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mx = (a[0] + b[0] + cc[0]) / 3, my = (a[1] + b[1] + cc[1]) / 3, mz = (a[2] + b[2] + cc[2]) / 3;
    const order = nx * mx + ny * my + nz * mz >= 0 ? [a, b, cc] : [a, cc, b];
    for (const p of order) pos.push(p[0], p[1], p[2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  applyBoxUV(g, tile);
  return g;
}

// Soft upholstery block: a rounded box whose edges roll off like a cushion.
export function roundBox(w, h, d, r = 0.05, tile = 2) {
  const g = new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2, h / 2, d / 2));
  applyBoxUV(g, tile);
  return g;
}

// Lathe-turned part from [radius, height] pairs (vases, lamp bases, bowls, pedestals).
export function lathe(points, segs = 12, tile = 2) {
  const g = new THREE.LatheGeometry(points.map(p => new THREE.Vector2(p[0], p[1])), segs);
  applyBoxUV(g, tile);
  return g;
}

// Curtain panel with sinusoidal pleats; the material must be double sided.
export function pleatedPanel(w, h, waves = 4, amp = 0.03, tile = 2) {
  const g = new THREE.PlaneGeometry(w, h, Math.max(8, waves * 4), 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) / w + 0.5;
    const v = pos.getY(i) / h + 0.5;
    pos.setZ(i, Math.sin(u * waves * Math.PI * 2) * amp * (0.55 + 0.45 * v));
  }
  g.computeVertexNormals();
  applyBoxUV(g, tile);
  return g;
}

// Faceted foliage clump.
export function blob(r, detail = 1, squash = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  if (squash !== 1) g.scale(1, squash, 1);
  g.computeVertexNormals();
  return g;
}
