// High-detail environment dressing for Nuketown: kerbed sidewalk with joints, street
// furniture, planked boundary fence, road block, desert scatter, utility poles and the
// layered mesa backdrop. Visual only: the layout keeps emitting every collider.
import * as THREE from 'three';
import { applyBoxUV } from './nuketown-kit.mjs';
import { Soup, cutBox, cbox } from './nuketown-detail.mjs';
import { lathe, blob } from './nuketown-shapes.mjs';
import { terrainY, low, wire, inShadowMap, castShadow, contact, ring, geoPts } from './nuketown-landscape-detail.mjs';

const rng = seed => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

// Sidewalk ring: bullnose kerb, slab with expansion joints (dark filler in the gaps),
// open ends capped. segs are the [a0, a1] angle ranges the layout kept.
export function sidewalkRing(kit, b, segs) {
  const { materials: m, makePen } = kit;
  const W = makePen(0, 0, 0);
  const r0 = b.r, r1 = b.r + 1.3, top = 0.14, cw = 0.16, g = 0.006;
  const P = (a, r, y) => [b.x + Math.cos(a) * r, y, b.z + Math.sin(a) * r];
  const curb = new Soup(), walk = new Soup(), joint = new Soup();
  for (const [a0, a1] of segs) {
    const da = g / r1, lo = a0 + da, hi = a1 - da, am = (a0 + a1) / 2;
    const inw = [-Math.cos(am), 0, -Math.sin(am)], outw = [-inw[0], 0, -inw[2]], up = [0, 1, 0];
    curb.quad([P(lo, r0, 0.02), P(hi, r0, 0.02), P(hi, r0, top - 0.035), P(lo, r0, top - 0.035)], inw);
    curb.quad([P(lo, r0, top - 0.035), P(hi, r0, top - 0.035), P(hi, r0 + 0.012, top - 0.01), P(lo, r0 + 0.012, top - 0.01)], [inw[0], 1, inw[2]]);
    curb.quad([P(lo, r0 + 0.012, top - 0.01), P(hi, r0 + 0.012, top - 0.01), P(hi, r0 + 0.035, top), P(lo, r0 + 0.035, top)], [inw[0] * 0.3, 1, inw[2] * 0.3]);
    curb.quad([P(lo, r0 + 0.035, top), P(hi, r0 + 0.035, top), P(hi, r0 + cw, top), P(lo, r0 + cw, top)], up);
    walk.quad([P(lo, r0 + cw, top), P(hi, r0 + cw, top), P(hi, r1, top), P(lo, r1, top)], up);
    walk.quad([P(lo, r1, 0.02), P(hi, r1, 0.02), P(hi, r1, top), P(lo, r1, top)], outw);
    for (const [a, d] of [[lo, -1], [hi, 1]]) {
      const n = [-Math.sin(a) * d, 0, Math.cos(a) * d];
      walk.quad([P(a, r0 + cw, 0.02), P(a, r1, 0.02), P(a, r1, top), P(a, r0 + cw, top)], n);
      curb.quad([P(a, r0, 0.02), P(a, r0 + cw, 0.02), P(a, r0 + cw, top), P(a, r0, top)], n);
    }
    joint.quad([P(a1 - da, r0, top - 0.012), P(a1 + da, r0, top - 0.012), P(a1 + da, r1, top - 0.012), P(a1 - da, r1, top - 0.012)], up);
  }
  W.geo(curb.geo(m.concrete.userData.tile || 3), m.concrete);
  W.geo(walk.geo(m.sidewalk.userData.tile || 3), m.sidewalk);
  W.geo(joint.geo(2), m.tire);
}

// Manhole cover on the cul-de-sac, a storm drain by the kerb and stop bars at the exit.
export function streetDetails(kit, b) {
  const { materials: m, makePen } = kit;
  const W = makePen(0, 0, 0);
  const cover = lathe([[0.4, 0.026], [0.4, 0.037], [0.36, 0.039], [0.335, 0.035], [0, 0.035]], 20, 2);
  cover.translate(b.x, 0, b.z);
  W.geo(cover, m.darkMetal);
  for (let i = 0; i < 6; i++) {   // raised tread bars
    const a = (i / 6) * Math.PI;
    W.box(b.x - Math.cos(a) * 0.27, 0.035, b.z - Math.sin(a) * 0.27, b.x + Math.cos(a) * 0.27, 0.041, b.z + Math.sin(a) * 0.27, m.steel, { solid: false });
  }
  const a = (250 * Math.PI) / 180, dx = b.x + Math.cos(a) * (b.r - 0.22), dz = b.z + Math.sin(a) * (b.r - 0.22);
  const yaw = Math.atan2(-Math.cos(a), -Math.sin(a));
  const drain = makePen(dx, dz, yaw);
  drain.box(-0.36, 0.028, -0.2, 0.36, 0.04, 0.2, m.darkMetal, { solid: false });
  for (let i = -3; i <= 3; i++) drain.box(i * 0.095 - 0.018, 0.04, -0.17, i * 0.095 + 0.018, 0.046, 0.17, m.steel, { solid: false });
  for (const [x0, x1] of [[-5.0, 2.9], [3.7, 12.0]]) W.box(x0, 0.03, 8.3, x1, 0.04, 8.65, m.trim, { solid: false });
}

// One boundary fence run: individual planks with gaps on the inside face, two rails and
// post caps. s > 0 means the outside of the map is at local +z.
export function fenceRun(pen, m, L, s, seed, postXs) {
  const zin = s > 0 ? 0.05 : -0.05, d = -s, front = zin + d * 0.024;
  const z0 = Math.min(zin, front), z1 = Math.max(zin, front), back = zin > front ? '+z' : '-z';
  const soup = new Soup(), rnd = rng(seed * 7919 + 13);
  for (let x = -L / 2; x < L / 2 - 0.02;) {
    const w = Math.min(0.26 + rnd() * 0.12, L / 2 - x), top = 2.3 + (rnd() - 0.5) * 0.05, ym = top / 2;
    soup.box(x + 0.003, 0, z0, x + w - 0.003, ym, z1, ['-y', '+y', back]);
    soup.box(x + 0.003, ym, z0, x + w - 0.003, top, z1, ['-y', '+y', back]);   // no top: the cap board covers it
    x += w;
  }
  pen.geo(soup.geo(m.woodFence.userData.tile || 1.44), m.woodFence);
  const r0 = Math.min(zin + d * 0.024, zin + d * 0.046), r1 = Math.max(zin + d * 0.024, zin + d * 0.046);
  for (const y of [0.3, 2.0]) pen.box(-L / 2, y, r0, L / 2, y + 0.1, r1, m.woodDark, { solid: false });
  const zc = (z0 + z1) / 2;
  for (const c of postXs) pen.box(c - 0.09, 2.5, zc - 0.09, c + 0.09, 2.55, zc + 0.09, m.woodDark, { solid: false });
}

// Concrete road block at the map exit (same stepped footprint as its two colliders).
export function exitBlock(pen, m, c, z0, z1) {
  cbox(pen, c - 1.45, 0, z0 - 0.14, c + 1.45, 0.42, z1 + 0.14, m.concrete, 0.02);
  cbox(pen, c - 1.45, 0.42, z0 - 0.02, c + 1.45, 0.9, z1 + 0.02, m.concrete, 0.015);
  pen.box(c - 1.44, 0.6, z0 - 0.027, c + 1.44, 0.74, z1 + 0.027, m.busYellow, { solid: false });
  const eye = new THREE.TorusGeometry(0.07, 0.016, 6, 10, Math.PI);
  eye.translate(c, 0.89, (z0 + z1) / 2);
  pen.geo(eye, m.steel);
}

function rockGeometry(rnd, r) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const sx = 0.8 + rnd() * 0.7, sy = 0.45 + rnd() * 0.4, sz = 0.8 + rnd() * 0.7, ph = rnd() * 6.28;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.16 * Math.sin(x * 5.1 + ph) * Math.cos(y * 4.3 + ph * 1.7) + 0.1 * Math.sin(z * 7.7 + ph * 0.6);
    p.setXYZ(i, x * k * sx * r, Math.max(-0.3 * r, y * k * sy * r), z * k * sz * r);
  }
  g.rotateY(rnd() * 6.28);
  g.computeVertexNormals();
  applyBoxUV(g, 2);
  return g;
}

// Boulders and dry brush on the sand beyond the lawn lot (outside every collider).
export function desertScatter(kit) {
  const { materials: m, makePen } = kit;
  const W = makePen(0, 0, 0), rnd = rng(91);
  let placed = 0;
  for (let tries = 0; placed < 42 && tries < 6000; tries++) {
    const x = -62 + rnd() * 124, z = -36 + rnd() * 70;
    if (Math.abs(x) < 45.5 && z > -23 && z < 21) continue;       // the lawn lot
    if (x > -13 && x < 23 && z > 15) continue;                    // the road beyond the exit
    placed++;
    if (placed % 7 < 4) {
      const r = 0.35 + rnd() * rnd() * 1.3, g = rockGeometry(rnd, r);
      g.translate(x, low(x, z, r * 0.7) + r * 0.18, z);
      W.geo(g, m.concrete);
      if (!inShadowMap(x, z)) { castShadow(W, m, geoPts(g)); if (r >= 1) contact(W, m, g, 0.2 + r * 0.08); }
    } else {
      for (let k = 0; k < 2; k++) {
        const r = 0.3 + rnd() * 0.35, bx = x + (rnd() - 0.5) * 0.6, bz = z + (rnd() - 0.5) * 0.6, bush = blob(r, 1, 0.7);
        bush.translate(bx, terrainY(bx, bz) + r * 0.45, bz);
        W.geo(bush, m.foliage);
        if (!inShadowMap(bx, bz)) castShadow(W, m, geoPts(bush));
      }
    }
  }
}

// Utility poles with sagging wires: one line along the north side (running out to the
// horizon in both directions) and one that follows the exit road south. Every pole stands
// on the dune field, so the line rises and falls with the ground.
const POLE_LINE = [[-112, -28], [-90, -27], [-68, -25.5], [-46, -24], [-24, -26.5], [-2, -25], [20, -27], [44, -25], [66, -26.5], [88, -28], [110, -27]];
const ROAD_POLES = Array.from({ length: 10 }, (_, i) => {
  const z = 26 + i * 22, x = z <= 70 ? 12 + 0.1197 * (z - 11.5) : 19 - (z - 70) * (5 / 170);
  return [x + 3.5, z];
});
export function utilityPoles(kit) {
  const { materials: m, makePen } = kit;
  const W = makePen(0, 0, 0);
  const pole = (x, z, alongX, far) => {
    const y = terrainY(x, z) - 0.03;
    const shaft = lathe([[0, 0], [0.16, 0], [0.15, 0.4], [0.11, 7.2], [0.1, 8.2], [0, 8.2]], far ? 6 : 8, 2);
    shaft.translate(x, y, z);
    W.geo(shaft, m.woodDark);
    if (alongX) W.box(x - 0.9, y + 7.3, z - 0.05, x + 0.9, y + 7.42, z + 0.05, m.woodDark, { solid: false });
    else W.box(x - 0.05, y + 7.3, z - 0.9, x + 0.05, y + 7.42, z + 0.9, m.woodDark, { solid: false });
    for (const d of [-0.75, 0, 0.75]) {
      if (alongX) W.cyl(x + d, y + 7.5, z, 0.035, 0.14, 'y', m.ceramic, far ? 5 : 6);
      else W.cyl(x, y + 7.5, z + d, 0.035, 0.14, 'y', m.ceramic, far ? 5 : 6);
    }
    if (!inShadowMap(x, z)) {
      castShadow(W, m, ring(x, z, 0.16, y, y + 8.2, 6));
      const hx = alongX ? 0.9 : 0.05, hz = alongX ? 0.05 : 0.9;
      castShadow(W, m, ring(x, z, 0.9, y + 7.3, y + 7.42, 8).map(p => [x + (p[0] - x) * hx / 0.9, p[1], z + (p[2] - z) * hz / 0.9]));
    }
    return [x, y + 7.58, z];
  };
  const run = (pts, alongX) => {
    const tops = pts.map(([x, z]) => pole(x, z, alongX, Math.abs(x) > 50 || z > 75));
    for (let i = 0; i + 1 < tops.length; i++) {
      const a = tops[i], b = tops[i + 1], sag = 0.034 * Math.hypot(b[0] - a[0], b[2] - a[2]);
      for (const d of [-0.75, 0, 0.75]) {
        const ox = alongX ? d : 0, oz = alongX ? 0.14 * Math.sign(d) : d;   // outer wires pass beside the shaft
        wire(W, m.darkMetal, [a[0] + ox, a[1], a[2] + oz], [b[0] + ox, b[1], b[2] + oz], sag, 0.013);
      }
    }
  };
  run(POLE_LINE, true);
  run(ROAD_POLES, false);
}

// Layered mesa ring with uneven strata, soft contacts, warped bedding, erosion gullies and
// smooth normals (pre-lit vertex colours; `haze` washes a ring towards the fog colour with
// distance).
export function mesaRing(kit, R, base, amp, phase, near, far, N, BANDS, haze = 0) {
  const { materials: m, makePen } = kit;
  const W = makePen(0, 0, 0);
  const strata = [[0.86, 0.78, 0.66], [0.62, 0.50, 0.40], [0.80, 0.66, 0.52], [0.58, 0.46, 0.37], [0.88, 0.76, 0.62], [0.66, 0.54, 0.43], [0.90, 0.80, 0.66], [0.70, 0.58, 0.46], [0.84, 0.70, 0.56], [0.60, 0.48, 0.38]];
  // Keep the beds apart but not garish: pull every colour part of the way to the mean.
  { const mean = [0, 1, 2].map(q => strata.reduce((s, c) => s + c[q], 0) / strata.length); for (const s of strata) for (let q = 0; q < 3; q++) s[q] = mean[q] + (s[q] - mean[q]) * 0.55; }
  // Bed thickness is uneven, like a real section, and a hard bed leaves a ledge over the
  // softer one under it.
  const thick = [0.17, 0.06, 0.12, 0.05, 0.15, 0.08, 0.06, 0.11, 0.12, 0.08];
  const ledge = [0, 0.07, -0.02, 0.11, 0, 0.05, -0.03, 0.08, 0.02, 0.04];
  const bed = [0];
  for (let k = 0; k < BANDS; k++) bed.push(bed[k] + thick[k % thick.length]);
  for (let k = 0; k <= BANDS; k++) bed[k] /= bed[BANDS];
  // Rows: the foot, two rows for the core of every bed, then the cap. The colour changes
  // across the contact between two beds and holds through the bed itself.
  const rows = [{ k: 0, f: 0 }];
  for (let k = 0; k < BANDS; k++) rows.push({ k, f: 0.24 }, { k, f: 0.76 });
  rows.push({ k: BANDS - 1, f: 1 });
  const LAST = rows.length - 1;
  const height = a => base + amp * (0.55 * Math.sin(a * 3.0 + phase) + 0.3 * Math.sin(a * 7.0 + 2.1 + phase) + 0.15 * Math.sin(a * 17.0 + phase)
    + 0.045 * Math.sin(a * 41.0 + 1.3 + phase) + 0.012 * Math.sin(a * 83.0 + 0.7));
  const gully = a => 0.03 * Math.sin(a * 23 + phase * 3) + 0.018 * Math.sin(a * 41 + 1.1 + phase);
  // Vertical flutes: erosion buttresses that break the beds up from top to bottom.
  const fl = Math.min(67, N * 0.25);
  const flute = a => 0.022 * Math.sin(a * fl + 1.9 + phase * 2) + 0.014 * Math.sin(a * fl * 0.5 + 0.6 + phase);
  // Every contact wanders on its own, so the beds thicken and thin along the ring.
  const warp = (a, k) => (k <= 0 || k >= BANDS ? 0
    : 0.02 * Math.sin(a * 5 + phase) + 0.012 * Math.sin(a * 13 + 2.7) + 0.016 * Math.sin(a * 9 + k * 2.3 + phase));
  const tOf = (a, r) => {
    const { k, f } = rows[r];
    return Math.min(1, Math.max(0, bed[k] + f * (bed[k + 1] - bed[k]) + warp(a, k) * (1 - f) + warp(a, k + 1) * f));
  };
  const pt = (a, r) => {
    const t = tOf(a, r);
    const rad = R + (1 - t) * amp * 0.9 + ledge[rows[r].k % ledge.length] * amp * 0.22 * (1 - t * 0.5) + gully(a) * amp * (1 - t) + flute(a) * amp * (1 - t * 0.7);
    return [Math.cos(a) * rad, -1 + (height(a) + 1) * t, Math.sin(a) * rad];
  };
  const normal = (a, r) => {
    const e = 0.004, da = pt(a + e, r).map((v, i) => v - pt(a - e, r)[i]);
    const dk = pt(a, Math.min(LAST, r + 1)).map((v, i) => v - pt(a, Math.max(0, r - 1))[i]);
    const n = [dk[1] * da[2] - dk[2] * da[1], dk[2] * da[0] - dk[0] * da[2], dk[0] * da[1] - dk[1] * da[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const HAZE = [0.578, 0.672, 0.761];   // fog colour, linear
  // A bed's own colour, fading into the bed above it along parts of the ring so the
  // layers pinch out instead of running round as ruled lines.
  const color = (a, r) => {
    const { k, f } = rows[r], t = tOf(a, r), s = strata[k % strata.length], up = strata[(k + 1) % strata.length];
    const pinch = 0.75 * Math.max(0, Math.sin(a * 4 + k * 2.7 + phase) - 0.35) / 0.65;
    const tone = (1 + 0.05 * Math.sin(a * 29 + k * 1.7 + f * 2) - 0.1 * Math.max(0, -gully(a) / 0.055)) * (1 + 0.07 * Math.sin(a * 6 + phase * 1.3)), hz = haze * (0.55 + 0.45 * t);
    return [0, 1, 2].map(q => {
      const g = (near[q] + (far[q] - near[q]) * t) * (s[q] + (up[q] - s[q]) * pinch) * tone;
      return g + (HAZE[q] - g) * hz;
    });
  };
  const pos = [], col = [], nrm = [];
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
    for (let r = 0; r < LAST; r++) {
      const q = [pt(a0, r), pt(a1, r), pt(a1, r + 1), pt(a0, r + 1)], c = [color(a0, r), color(a1, r), color(a1, r + 1), color(a0, r + 1)];
      const n = [normal(a0, r), normal(a1, r), normal(a1, r + 1), normal(a0, r + 1)];
      for (const v of [0, 2, 1, 0, 3, 2]) { pos.push(...q[v]); col.push(...c[v]); nrm.push(...n[v]); }   // faces outward
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  applyBoxUV(g, 30);
  W.geo(g, m.backdrop);
}
