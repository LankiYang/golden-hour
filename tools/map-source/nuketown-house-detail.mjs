// High-detail exterior dressing for the two Nuketown houses: lap siding, corner
// boards, trim bands, window and door joinery, shingle courses, ridge caps, fascias,
// gutters, chimney and porch work. Visual only: nothing here emits a collider, a
// glass pane or a navigation seed; the porch lanterns add halo + baked pool only.
import * as THREE from 'three';
import { T, F0, H1, TOP, applyBoxUV } from './nuketown-kit.mjs';
import { chamferBox, lathe, blob } from './nuketown-shapes.mjs';
import { detailTools, Soup, cutBox, pieces, poly, cbox, sub, cross, dot } from './nuketown-detail.mjs';

const PITCH = 0.14;                          // lap siding course (10 boards per 1.4 m tile)
const BOARD_TOP = 0.010, BOARD_BOT = 0.022;  // how far a board stands off the wall face
const CASING = 0.085, CASING_D = 0.035, LINER = 0.024, LINER_OUT = 0.032;
const COURSE = 0.25;                         // shingle exposure (8 rows per 2 m tile)
const GH = 2.95, GT = 0.14;                  // garage wall height / thickness
// Wall-face frame: s runs along the wall, y is up, o is the offset out of the wall.
export function frame(pen, f) {
  const { axis, coord, out } = f;
  const P = (s, y, o) => axis === 'x' ? [s, y, coord + out * o] : [coord + out * o, y, s];
  const dir = axis === 'x' ? [0, 0, out] : [out, 0, 0];
  const box = (s0, y0, o0, s1, y1, o1, mat) => {
    const a = P(s0, y0, o0), b = P(s1, y1, o1);
    pen.box(a[0], a[1], a[2], b[0], b[1], b[2], mat, { solid: false });
  };
  const cbox = (s0, y0, o0, s1, y1, o1, mat, k = 0.008) => {
    const a = P(s0, y0, o0), b = P(s1, y1, o1);
    const g = chamferBox(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(b[2] - a[2]), k, mat.userData.tile || 2);
    g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    pen.geo(g, mat);
  };
  return { P, dir, box, cbox };
}

function cutSpans(a0, a1, holes) {
  let spans = [[a0, a1]];
  for (const h of holes) {
    spans = spans.flatMap(([s0, s1]) => {
      const res = [];
      if (h.a0 > s0) res.push([s0, Math.min(h.a0, s1)]);
      if (h.a1 < s1) res.push([Math.max(h.a1, s0), s1]);
      return res.filter(([p, q]) => q - p > 0.004);
    });
  }
  return spans;
}

// Lap siding: every course is a tilted board plus the shadow lip under its butt edge.
export function lapSiding(pen, f, mat, y0, y1, holes = []) {
  const { P, dir } = frame(pen, f);
  const soup = new Soup();
  for (let k = Math.floor(y0 / PITCH + 1e-6); k * PITCH < y1 - 1e-6; k++) {
    const yb = Math.max(k * PITCH, y0), yt = Math.min((k + 1) * PITCH, y1);
    const live = holes.filter(h => h.y0 < yt - 1e-6 && h.y1 > yb + 1e-6);
    for (const [s0, s1] of cutSpans(f.a0, f.a1, live)) {
      for (const [p0, p1] of pieces(s0, s1)) {
        soup.quad([P(p0, yb, BOARD_BOT), P(p1, yb, BOARD_BOT), P(p1, yt, BOARD_TOP), P(p0, yt, BOARD_TOP)], dir);
        soup.quad([P(p0, yb, 0), P(p1, yb, 0), P(p1, yb, BOARD_BOT), P(p0, yb, BOARD_BOT)], [0, -1, 0]);
      }
    }
  }
  if (soup.pos.length) pen.geo(soup.geo(mat.userData.tile || 1.4), mat);
}

export function gableSiding(pen, f, mat, s0, s1, yBase, rise) {
  const { P, dir } = frame(pen, f);
  const mid = (s0 + s1) / 2, half = (s1 - s0) / 2;
  const hw = y => half * Math.max(0, 1 - (y - yBase) / rise);
  const soup = new Soup();
  for (let k = Math.floor(yBase / PITCH + 1e-6); k * PITCH < yBase + rise - 1e-6; k++) {
    const yb = Math.max(k * PITCH, yBase), yt = Math.min((k + 1) * PITCH, yBase + rise);
    const wb = hw(yb), wt = hw(yt);
    if (wb < 0.05) break;
    for (const [b0, b1] of pieces(mid - wb, mid + wb)) {
      const t0 = mid + (b0 - mid) * wt / wb, t1 = mid + (b1 - mid) * wt / wb;
      soup.quad([P(b0, yb, BOARD_BOT), P(b1, yb, BOARD_BOT), P(t1, yt, BOARD_TOP), P(t0, yt, BOARD_TOP)], dir);
      soup.quad([P(b0, yb, 0), P(b1, yb, 0), P(b1, yb, BOARD_BOT), P(b0, yb, BOARD_BOT)], [0, -1, 0]);
    }
  }
  pen.geo(soup.geo(mat.userData.tile || 1.4), mat);
}

// Horizontal trim band along a wall face, broken where a hole spans its full height.
export function band(pen, f, y0, y1, depth, mat, holes = [], split = false) {
  const { P, box } = frame(pen, f);
  for (const [s0, s1] of cutSpans(f.a0, f.a1, holes)) {
    if (!split) { box(s0, y0, 0, s1, y1, depth, mat); continue; }
    // Baked materials: pre-cut pieces with the hidden back and the joints left out.
    const soup = new Soup(), ps = pieces(s0, s1);
    const lo = f.axis === 'x' ? '-x' : '-z', hi = f.axis === 'x' ? '+x' : '+z';
    const back = f.axis === 'x' ? (f.out > 0 ? '-z' : '+z') : (f.out > 0 ? '-x' : '+x');
    ps.forEach(([p0, p1], i) => {
      const a = P(p0, y0, 0), b = P(p1, y1, depth), skip = [back];
      if (i > 0) skip.push(lo);
      if (i < ps.length - 1) skip.push(hi);
      soup.box(a[0], a[1], a[2], b[0], b[1], b[2], skip);
    });
    pen.geo(soup.geo(mat.userData.tile || 2), mat);
  }
}

function cornerBoard(pen, x, z, sx, sz, y0, y1, mat, w = 0.11, proud = 0.04) {
  cbox(pen, sx > 0 ? x - w : x - proud, y0, sz > 0 ? z - w : z - proud, sx > 0 ? x + proud : x + w, y1, sz > 0 ? z + proud : z + w, mat);
}

// Joinery for one opening: liner, casing, sill or threshold, sash and glazing bars.
function dressOpening(pen, f, o, m, wallT, garage = false) {
  const { box, cbox } = frame(pen, f);
  const W = garage ? 0.12 : CASING, t = LINER, P0 = LINER_OUT;
  const cap = w => cbox(o.a0 - w - 0.02, o.y1 + w, 0, o.a1 + w + 0.02, o.y1 + w + 0.035, 0.05, m.trim);
  if (o.door) {
    box(o.a0, o.y0, -wallT, o.a0 + t, o.y1, P0, m.trim);
    box(o.a1 - t, o.y0, -wallT, o.a1, o.y1, P0, m.trim);
    box(o.a0 + t, o.y1 - t, -wallT, o.a1 - t, o.y1, P0, m.trim);
    cbox(o.a0 - W, o.y0, 0, o.a0, o.y1 + W, CASING_D, m.trim);
    cbox(o.a1, o.y0, 0, o.a1 + W, o.y1 + W, CASING_D, m.trim);
    cbox(o.a0, o.y1, 0, o.a1, o.y1 + W, CASING_D, m.trim);
    cap(W);
    if (garage) box(o.a0, 0, 0, o.a1, o.y0, 0.06, m.concrete);
    else box(o.a0, o.y0 - 0.004, -wallT - 0.01, o.a1, o.y0 + 0.012, 0.05, m.steel);
    return;
  }
  box(o.a0, o.y0 + t, -wallT, o.a0 + t, o.y1, P0, m.trim);          // jambs
  box(o.a1 - t, o.y0 + t, -wallT, o.a1, o.y1, P0, m.trim);
  box(o.a0 + t, o.y1 - t, -wallT, o.a1 - t, o.y1, P0, m.trim);      // head
  box(o.a0, o.y0, -wallT, o.a1, o.y0 + t, 0.075, m.trim);           // stool
  box(o.a0 - W - 0.03, o.y0 - 0.045, 0, o.a0, o.y0 + t, 0.075, m.trim);   // sill horns
  box(o.a1, o.y0 - 0.045, 0, o.a1 + W + 0.03, o.y0 + t, 0.075, m.trim);
  box(o.a0, o.y0 - 0.045, 0, o.a1, o.y0, 0.075, m.trim);
  cbox(o.a0 - W, o.y0 - 0.115, 0, o.a1 + W, o.y0 - 0.045, 0.03, m.trim);   // apron
  cbox(o.a0 - W, o.y0 + t, 0, o.a0, o.y1 + W, CASING_D, m.trim);    // casing
  cbox(o.a1, o.y0 + t, 0, o.a1 + W, o.y1 + W, CASING_D, m.trim);
  cbox(o.a0, o.y1, 0, o.a1, o.y1 + W, CASING_D, m.trim);
  cap(W);
  const s0 = o.a0 + t, s1 = o.a1 - t, y0 = o.y0 + t, y1 = o.y1 - t, ym = (y0 + y1) / 2;
  const o0 = -0.075, o1 = -0.035, sw = 0.045;
  box(s0, y0, o0, s1, y0 + sw, o1, m.trim);                         // sash rails
  box(s0, y1 - sw, o0, s1, y1, o1, m.trim);
  box(s0, y0 + sw, o0, s0 + sw, y1 - sw, o1, m.trim);               // stiles
  box(s1 - sw, y0 + sw, o0, s1, y1 - sw, o1, m.trim);
  box(s0 + sw, ym - 0.022, o0 - 0.006, s1 - sw, ym + 0.022, o1 + 0.006, m.trim);   // meeting rail
  const n = Math.max(2, Math.round((o.a1 - o.a0) / 0.8));
  for (let i = 1; i < n; i++) {
    const a = o.a0 + (o.a1 - o.a0) * i / n;
    box(a - 0.011, y0 + sw, o0 + 0.01, a + 0.011, y1 - sw, o1 - 0.01, m.trim);
  }
  for (const yh of [(y0 + ym) / 2, (ym + y1) / 2]) box(s0 + sw, yh - 0.011, o0 + 0.014, s1 - sw, yh + 0.011, o1 - 0.014, m.trim);
}

// Free wall beside a door for its lantern.
function pickSide(f, o, W, y) {
  const others = f.openings.filter(q => q !== o && q.y0 < y + 0.25 && q.y1 > y - 0.25);
  const clear = s => Math.min(s - f.a0, f.a1 - s, ...others.map(q => Math.max(q.a0 - s, s - q.a1)));
  const a = o.a0 - W - 0.16, b = o.a1 + W + 0.16;
  return clear(a) >= clear(b) ? a : b;
}

function lantern(kit, pen, f, s, y) {
  const { materials: m } = kit;
  const { box, cbox, P } = frame(pen, f);
  cbox(s - 0.07, y - 0.17, 0, s + 0.07, y + 0.17, 0.02, m.darkMetal, 0.006);
  box(s - 0.085, y + 0.1, 0.02, s + 0.085, y + 0.135, 0.17, m.darkMetal);
  box(s - 0.085, y - 0.135, 0.02, s + 0.085, y - 0.1, 0.17, m.darkMetal);
  for (const d of [-0.075, 0.075]) box(s + d - 0.008, y - 0.1, 0.15, s + d + 0.008, y + 0.1, 0.166, m.darkMetal);
  const [x, yy, z] = P(s, y, 0.095);
  kit.sconce(pen, x, yy, z, { radius: 4.5, gain: 0.6, halo: 0.45 });
}

// Stepped shingle courses over one rectangular slope, with UVs that put the
// texture's shadow line on the butt edge of every course.
export function shingles(pen, mat, R, U, D, N, W, L) {
  const pos = [], uv = [];
  const Pt = (u, t, h) => [
    R[0] + U[0] * u + D[0] * t + N[0] * h, R[1] + U[1] * u + D[1] * t + N[1] * h, R[2] + U[2] * u + D[2] * t + N[2] * h];
  const push = (pts, uvs, want) => {
    const fwd = dot(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])), want) >= 0;
    for (const i of fwd ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) { pos.push(...pts[i]); uv.push(...uvs[i]); }
  };
  for (let i = 0; i * COURSE < L - 1e-6; i++) {
    const t0 = i * COURSE, t1 = Math.min((i + 1) * COURSE, L), v0 = -t0 / 2, v1 = -t1 / 2, vd = v1 + 0.004;
    for (const [p0, p1] of pieces(0, W)) {
      const u0 = p0 / 2, u1 = p1 / 2;
      push([Pt(p0, t0, 0.010), Pt(p1, t0, 0.010), Pt(p1, t1, 0.024), Pt(p0, t1, 0.024)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], N);
      push([Pt(p0, t1, 0.024), Pt(p1, t1, 0.024), Pt(p1, t1, 0.004), Pt(p0, t1, 0.004)], [[u0, vd], [u1, vd], [u1, vd], [u0, vd]], D);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  pen.geo(g, mat);
}

// Shingles, ridge cap, fascia, rake boards, gutters and downpipes for a gable roof.
export function roofDress(pen, m, x0, x1, z0, z1, yBase, rise, axis, { eave = 0.4, rake = 0.3, thick = 0.14, eaveNeg = eave, eavePos = eave, rakeA0 = rake, rakeA1 = rake, gutter = false, pipes = [] } = {}) {
  const a0 = axis === 'x' ? x0 : z0, a1 = axis === 'x' ? x1 : z1;
  const s0 = axis === 'x' ? z0 : x0, s1 = axis === 'x' ? z1 : x1;
  const mid = (s0 + s1) / 2, half = (s1 - s0) / 2;
  const p = Math.atan2(rise, half), sp = Math.sin(p), cp = Math.cos(p);
  const al0 = a0 - rakeA0, al1 = a1 + rakeA1, W = al1 - al0, ridgeY = yBase + rise + thick / 2;
  const V = (al, y, ac) => axis === 'x' ? [al, y, ac] : [ac, y, al];
  const { tube } = detailTools(pen, m);
  for (const sign of [-1, 1]) {
    const ev = sign < 0 ? eaveNeg : eavePos, len = Math.hypot(rise, half) + ev / cp;
    const D = V(0, -sp, sign * cp), N = V(0, cp, sign * sp);
    shingles(pen, m.roof, V(al0, ridgeY + (thick / 2) * cp, mid + sign * (thick / 2) * sp), V(1, 0, 0), D, N, W, len);
    const e = mid + sign * (half + ev), em = ridgeY - len * sp;
    if (ev > 0) {
      const A = V(al0, em - 0.115, e), B = V(al1, em + 0.095, e + sign * 0.022);
      pen.box(A[0], A[1], A[2], B[0], B[1], B[2], m.trim, { solid: false });
    }
    for (const [al, dir] of [[al0, -1], [al1, 1]]) {
      if ((dir < 0 ? rakeA0 : rakeA1) <= 0) continue;
      const g = axis === 'x' ? new THREE.BoxGeometry(0.022, 0.2, len) : new THREE.BoxGeometry(len, 0.2, 0.022);
      applyBoxUV(g, 2);
      if (axis === 'x') { g.rotateX(sign * p); g.translate(al + dir * 0.011, ridgeY - (len / 2) * sp, mid + sign * (len / 2) * cp); }
      else { g.rotateZ(-sign * p); g.translate(mid + sign * (len / 2) * cp, ridgeY - (len / 2) * sp, al + dir * 0.011); }
      pen.geo(g, m.trim);
    }
    if (gutter && ev > 0) {
      const A = V(al0, em - 0.125, e + sign * 0.022), B = V(al1, em - 0.035, e + sign * 0.135);
      cbox(pen, A[0], A[1], A[2], B[0], B[1], B[2], m.darkMetal, 0.012);
    }
    for (const at of sign < 0 ? pipes[0] || [] : pipes[1] || []) {
      const gut = e + sign * 0.08, wall = mid + sign * (half + 0.075);
      tube(m.darkMetal, 0.035, [V(at, em - 0.11, gut), V(at, em - 0.4, wall), V(at, 0.2, wall), V(at, 0.05, wall + sign * 0.11)], 6);
    }
  }
  const soup = new Soup(), ps = pieces(al0 - 0.02, al1 + 0.02);
  ps.forEach(([p0, p1], i) => {
    const a = axis === 'x' ? [p0, -0.08, -0.08] : [-0.08, -0.08, p0], b = axis === 'x' ? [p1, 0.08, 0.08] : [0.08, 0.08, p1];
    const skip = [];
    if (i > 0) skip.push(axis === 'x' ? '-x' : '-z');
    if (i < ps.length - 1) skip.push(axis === 'x' ? '+x' : '+z');
    soup.box(a[0], a[1], a[2], b[0], b[1], b[2], skip);
  });
  const cap = soup.geo(2);
  if (axis === 'x') cap.rotateX(Math.PI / 4); else cap.rotateZ(Math.PI / 4);
  const c = V((al0 + al1) / 2, ridgeY + (thick / 2) * cp - 0.01, mid);
  cap.translate(c[0], c[1], c[2]);
  pen.geo(cap, m.roof);
}

export function dressHouse(kit, c) {
  const { materials: m } = kit;
  const { pen, H, siding, faces, garageFaces, DECK_Y, ERISE, ERUN, zBal, bxOut, stx0, zEnd, rails } = c;
  const { x0: bx0, x1: bx1, z0: bz0, z1: bz1 } = H.body;
  const g = H.garage, fd = H.frontDoorZ, zmid = (bz0 + bz1) / 2;
  const gAxis = H.garageDoor.face === 'x+' ? 'x' : 'z';

  // ---- walls: lap siding, trim bands, joinery, lanterns -----------------
  for (const f of faces) {
    const span = f.axis === 'z' ? { ...f, a0: f.a0 - T * 0.45, a1: f.a1 + T * 0.45 } : f;
    const behind = f.axis === 'x' && f.out > 0;
    const holes = f.openings.map(o => ({ a0: o.a0, a1: o.a1, y0: o.y0, y1: o.y1 }));
    const cuts = f.openings.filter(o => o.door && o.y0 < 0.3).map(o => ({ a0: o.a0 - CASING, a1: o.a1 + CASING }));
    if (behind) { holes.push({ a0: g.x0, a1: g.x1, y0: 0, y1: GH + 0.14 }); cuts.push({ a0: g.x0, a1: g.x1 }); }
    lapSiding(pen, span, siding, 0, TOP, holes);
    for (const o of f.openings) dressOpening(pen, f, o, m, T, false);
    band(pen, span, 0, 0.26, 0.05, m.concrete, cuts, true);
    band(pen, span, 0.26, 0.34, 0.06, m.trim, cuts);
    band(pen, span, TOP - 0.14, TOP + 0.12, 0.045, m.trim, []);
    for (const o of f.openings) if (o.door) lantern(kit, pen, f, pickSide(span, o, CASING, o.y0 + 1.95), o.y0 + 1.95);
  }
  for (const [x, z, sx, sz] of [[bx0, bz0, -1, -1], [bx1, bz0, 1, -1], [bx0, bz1, -1, 1], [bx1, bz1, 1, 1]]) {
    cornerBoard(pen, x, z, sx, sz, 0, TOP, m.trim);
  }
  for (const f of garageFaces) {
    const cuts = f.openings.filter(o => o.door).map(o => ({ a0: o.a0 - 0.12, a1: o.a1 + 0.12 }));
    lapSiding(pen, f, siding, 0, GH, f.openings);
    for (const o of f.openings) dressOpening(pen, f, o, m, GT, o.door);
    band(pen, f, 0, 0.26, 0.05, m.concrete, cuts, true);
    band(pen, f, 0.26, 0.34, 0.06, m.trim, cuts);
    band(pen, f, GH - 0.12, GH + 0.14, 0.045, m.trim, []);
  }
  cornerBoard(pen, g.x0, g.z1, -1, 1, 0, GH, m.trim);
  cornerBoard(pen, g.x1, g.z1, 1, 1, 0, GH, m.trim);
  gableSiding(pen, { axis: 'z', coord: bx0, out: -1 }, siding, bz0, bz1, TOP + 0.12, 1.75);
  gableSiding(pen, { axis: 'z', coord: bx1, out: 1 }, siding, bz0, bz1, TOP + 0.12, 1.75);
  if (gAxis === 'x') {
    gableSiding(pen, { axis: 'z', coord: g.x0, out: -1 }, siding, g.z0, g.z1, GH + 0.14, 0.95);
    gableSiding(pen, { axis: 'z', coord: g.x1, out: 1 }, siding, g.z0, g.z1, GH + 0.14, 0.95);
  } else gableSiding(pen, { axis: 'x', coord: g.z1, out: 1 }, siding, g.x0, g.x1, GH + 0.14, 0.95);

  // ---- roofs -------------------------------------------------------------
  roofDress(pen, m, bx0, bx1, bz0, bz1, TOP + 0.12, 1.75, 'x', { eave: 0.45, rake: 0.35, gutter: true, pipes: [[bx0 + 0.35], [bx1 - 0.35]] });
  roofDress(pen, m, g.x0, g.x1, g.z0, g.z1, GH + 0.14, 0.95, gAxis, gAxis === 'x' ? { eave: 0.3, rake: 0.25, eaveNeg: 0 } : { eave: 0.3, rake: 0.25, rakeA0: 0 });
  {
    const half = (bz1 - bz0) / 2, p = Math.atan2(1.75, half), sp = Math.sin(p), cp = Math.cos(p), ridgeY = TOP + 0.12 + 1.75 + 0.07;
    for (const x of [bx0 + 2.9, bx0 + 7.4]) {          // plumbing vents on the back slope
      const t = 1.7, vent = lathe([[0, 0], [0.055, 0], [0.055, 0.34], [0.095, 0.34], [0, 0.41]], 8, 2);
      vent.translate(x, ridgeY + 0.07 * cp - t * sp - 0.1, zmid - (t * cp + 0.07 * sp));
      pen.geo(vent, m.darkMetal);
    }
    // chimney: corbel band, crown, two flue pots and a flashing collar
    const x0 = bx1 - 2.5, x1 = bx1 - 1.7, z0 = zmid - 0.45, z1 = zmid + 0.45, y1 = TOP + 2.8;
    cbox(pen, x0 - 0.04, y1 - 0.17, z0 - 0.04, x1 + 0.04, y1 - 0.03, z1 + 0.04, m.brick, 0.012);
    cbox(pen, x0 - 0.075, y1 - 0.03, z0 - 0.075, x1 + 0.075, y1 + 0.05, z1 + 0.075, m.concrete, 0.014);
    for (const dx of [-0.2, 0.2]) {
      const pot = lathe([[0, 0], [0.12, 0], [0.105, 0.24], [0.085, 0.24], [0.085, 0.06], [0, 0.06]], 10, 1.2);
      pot.translate((x0 + x1) / 2 + dx, y1 + 0.05, zmid);
      pen.geo(pot, m.brick);
    }
    cbox(pen, x0 - 0.03, TOP + 1.74, z0 - 0.03, x1 + 0.03, TOP + 1.9, z1 + 0.03, m.darkMetal, 0.006);
  }

  // ---- porch: shingled lean-to, fascia, beam, post bases -----------------
  {
    const py = F0 + 2.47, L = Math.hypot(1.3, 0.22);
    shingles(pen, m.roof, [bx1, py + 0.26, fd - 1.2], [0, 0, 1], [1.3 / L, -0.22 / L, 0], [0.22 / L, 1.3 / L, 0], 2.4, L);
    for (const z of [fd - 1.2, fd + 1.2]) pen.geo(poly([[bx1, py, z], [bx1 + 1.3, py, z], [bx1, py + 0.26, z]], [0, 0, z < fd ? -1 : 1]), m.trim);
    pen.box(bx1 + 1.3, py - 0.05, fd - 1.22, bx1 + 1.325, py + 0.07, fd + 1.22, m.trim, { solid: false });
    pen.box(bx1 + 1.05, F0 + 2.2, fd - 1.15, bx1 + 1.21, F0 + 2.35, fd + 1.15, m.trim, { solid: false });
    for (const s of [-1, 1]) cbox(pen, bx1 + 1.04, 0, fd + s * 1.05 - 0.09, bx1 + 1.22, 0.14, fd + s * 1.05 + 0.09, m.trim, 0.012);
  }

  // ---- deck, balcony and exterior stairs (timber) ------------------------
  const d = H.deck, plank = 0.18, soup = new Soup();
  const longBox = (x0, y0, z0, x1, y1, z1, skip = '') => cutBox(soup, x0, y0, z0, x1, y1, z1, skip);
  const boards = (x0, x1, z0, z1, top) => {
    for (let z = Math.ceil(z0 / plank - 1e-6) * plank; z < z1 - 1e-6; z += plank) {
      longBox(x0, top - 0.03, Math.max(z0, z) + 0.003, x1, top, Math.min(z1, z + plank) - 0.003, '-y');
    }
  };
  boards(d.x0, d.x1, d.z0, d.z1, DECK_Y);
  longBox(d.x0, 0, d.z0, d.x1, DECK_Y - 0.03, d.z0 + 0.03, '+z');
  longBox(d.x0, 0, d.z1 - 0.03, d.x1, DECK_Y - 0.03, d.z1, '-z');
  longBox(d.x0, 0, d.z0 + 0.03, d.x0 + 0.03, DECK_Y - 0.03, d.z1 - 0.03, '+x');
  boards(bxOut, bx0, bz0, zBal, H1);
  longBox(bxOut, H1 - 0.14, bz0, bx0, H1 - 0.03, bz0 + 0.04, '+z');
  longBox(bxOut, H1 - 0.14, zBal - 0.04, bx0, H1 - 0.03, zBal, '-z');
  longBox(bxOut, H1 - 0.14, bz0 + 0.04, bxOut + 0.04, H1 - 0.03, zBal - 0.04, '+x');
  longBox(bxOut + 0.04, H1 - 0.12, bz0 + 0.04, bx0, H1 - 0.1, zBal - 0.04, '+y');       // soffit
  longBox(stx0, DECK_Y, zBal, bx0, H1 - ERISE - 0.035, zBal + 0.03, '-z');               // stair back
  for (let k = 0; k < 16; k++) {
    const z0 = zBal + k * ERUN, z1 = z0 + ERUN, top = H1 - (k + 1) * ERISE;
    longBox(stx0 - 0.02, top - 0.035, z0, bx0, top, z1 + 0.02, '-y');                     // tread with nosing
    longBox(stx0, top - ERISE, z1 - 0.02, bx0, top - 0.035, z1, '+z');                   // riser
    longBox(stx0, DECK_Y, z0, stx0 + 0.03, top - 0.035, z1, '+x');                       // side
  }
  pen.geo(soup.geo(m.woodDeck.userData.tile || 1.44), m.woodDeck);
  // balcony roof shingles
  {
    const tilt = 0.14, depth = 1.9, ct = Math.cos(tilt), st = Math.sin(tilt);
    shingles(pen, m.roof, [bx0 - 0.035 * st, H1 + 2.42 + (depth / 2) * st + 0.035 * ct, bz0 - 0.25], [0, 0, 1], [-ct, -st, 0], [-st, ct, 0], zBal - bz0 + 0.5, depth);
  }
  // rails: bottom rail, posts with caps; stair handrail: bottom rail and balusters
  const seen = new Set();
  for (const [x0, z0, x1, z1, y0, mat] of rails) {
    if (Math.abs(x1 - x0) > Math.abs(z1 - z0)) pen.box(x0, y0 + 0.07, z0 + 0.012, x1, y0 + 0.12, z1 - 0.012, mat, { solid: false });
    else pen.box(x0 + 0.012, y0 + 0.07, z0, x1 - 0.012, y0 + 0.12, z1, mat, { solid: false });
    for (const [px, pz] of [[x0, z0], [x1, z1]]) {
      const key = [px, pz, y0].map(v => v.toFixed(3)).join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      cbox(pen, px - 0.05, y0, pz - 0.05, px + 0.05, y0 + 1.0, pz + 0.05, mat, 0.008);
      pen.box(px - 0.065, y0 + 1.0, pz - 0.065, px + 0.065, y0 + 1.03, pz + 0.065, mat, { solid: false });
    }
  }
  {
    const slope = Math.atan2(16 * ERISE, 16 * ERUN);
    const low = new THREE.BoxGeometry(0.04, 0.05, Math.hypot(16 * ERUN, 16 * ERISE));
    applyBoxUV(low, 2);
    low.rotateX(slope);
    low.translate(stx0, (H1 + DECK_Y) / 2 + 0.1, (zBal + zEnd) / 2);
    pen.geo(low, m.woodDark);
    for (let k = 0; k < 16; k++) {
      const zc = zBal + (k + 0.5) * ERUN, top = H1 + 0.97 - (k + 0.5) * ERISE - 0.035;
      pen.box(stx0 - 0.015, H1 - (k + 1) * ERISE, zc - 0.015, stx0 + 0.015, top, zc + 0.015, m.woodDark, { solid: false });
    }
  }

  // ---- stoops and planters ----------------------------------------------
  for (const s of H.stoops) {
    if (s.z0 === g.z1) continue;
    cbox(pen, s.x0, 0, s.z0, s.x1, F0, s.z1, m.concrete, 0.012);
  }
  for (const e of H.extras) {
    if (e.h <= 0.4) { cbox(pen, e.x0, 0, e.z0, e.x1, e.h, e.z1, m.concrete, 0.012); continue; }
    cbox(pen, e.x0, 0, e.z0, e.x1, e.h, e.z1, m.brick, 0.012);                           // brick body
    cbox(pen, e.x0, e.h, e.z0, e.x1, e.h + 0.05, e.z1, m.concrete, 0.012);                 // stone cap
    pen.box(e.x0 + 0.1, e.h + 0.05, e.z0 + 0.1, e.x1 - 0.1, e.h + 0.058, e.z1 - 0.1, m.tire, { solid: false });
    const long = e.x1 - e.x0 > e.z1 - e.z0, n = Math.max(2, Math.round(Math.max(e.x1 - e.x0, e.z1 - e.z0) / 0.6));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, r = 0.26 + ((i * 7) % 3) * 0.035;
      const x = long ? e.x0 + 0.2 + (e.x1 - e.x0 - 0.4) * t : (e.x0 + e.x1) / 2;
      const z = long ? (e.z0 + e.z1) / 2 : e.z0 + 0.2 + (e.z1 - e.z0 - 0.4) * t;
      const bush = blob(r, 1, 0.85);
      bush.translate(x, e.h + 0.05 + r * 0.62, z);
      pen.geo(bush, m.foliage);
    }
  }
}
