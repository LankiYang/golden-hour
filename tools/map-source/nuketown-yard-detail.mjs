// High-detail yard dressing for Nuketown: crates, the road barrier, the town sign,
// sheds, picket fences and street lamps. Visual only: each builder draws over (or in
// place of) a shell whose colliders the prop builder keeps emitting in the original order.
import * as THREE from 'three';
import { applyBoxUV } from './nuketown-kit.mjs';
import { Soup, cutBox, cbox, poly, sub, detailTools, MAXLEN } from './nuketown-detail.mjs';
import { lapSiding, gableSiding, roofDress, frame } from './nuketown-house-detail.mjs';
import { lathe, blob } from './nuketown-shapes.mjs';

const BW = 0.075, BT = 0.02;   // crate frame board width / thickness
const PI = Math.PI;

// Board lying in a wall face and rotated about the face normal. axis / sign / coord place
// the face, (sc, yc, oc) is the board centre in face coordinates (along, up, out).
function faceBoard(pen, mat, axis, sign, coord, len, wid, thick, angle, sc, yc, oc) {
  const g = new THREE.BoxGeometry(len, wid, thick);
  applyBoxUV(g, mat.userData.tile || 2);
  g.rotateZ(angle);
  g.translate(sc, yc, oc);
  g.rotateY(axis === 'x' ? sign * PI / 2 : (sign > 0 ? 0 : PI));
  if (axis === 'x') g.translate(sign * coord, 0, 0); else g.translate(0, 0, sign * coord);
  pen.geo(g, mat);
}

// Quad between two edges, cut into pieces no longer than MAXLEN.
function strip(soup, P0, P1, Q0, Q1, want) {
  const n = Math.max(1, Math.ceil(Math.max(Math.hypot(...sub(P1, P0)), Math.hypot(...sub(Q1, Q0))) / MAXLEN - 1e-6));
  const at = (A, B, t) => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
  for (let i = 0; i < n; i++) soup.quad([at(P0, P1, i / n), at(P0, P1, (i + 1) / n), at(Q0, Q1, (i + 1) / n), at(Q0, Q1, i / n)], want);
}

// Framed shipping crate: recessed plank panels, edge boards and a diagonal on every side.
export function crate(pen, m, hw, h, hd) {
  const mat = m.woodCrate, tile = mat.userData.tile || 1.2;
  const flat = new Soup(), upright = new Soup();   // upright boards get the grain along their length
  cutBox(flat, -hw + BT, 0, -hd + BT, hw - BT, h - BT, hd - BT, '-y');
  const side = (axis, sign) => {
    const S = axis === 'x' ? hd : hw, coord = (axis === 'x' ? hw : hd) - BT;
    const back = axis === 'x' ? (sign > 0 ? '-x' : '+x') : (sign > 0 ? '-z' : '+z');
    const inset = axis === 'x' ? 0 : BT;   // the z faces butt against the x-face boards
    const put = (soup, s0, y0, s1, y1) => {
      const [a, b] = axis === 'x'
        ? [[sign > 0 ? coord : -coord - BT, y0, s0], [sign > 0 ? coord + BT : -coord, y1, s1]]
        : [[s0, y0, sign > 0 ? coord : -coord - BT], [s1, y1, sign > 0 ? coord + BT : -coord]];
      soup.box(a[0], a[1], a[2], b[0], b[1], b[2], back);
    };
    put(upright, -S + inset, 0, -S + inset + BW, h);
    put(upright, S - inset - BW, 0, S - inset, h);
    put(flat, -S + inset + BW, 0, S - inset - BW, BW);
    put(flat, -S + inset + BW, h - BW, S - inset - BW, h);
    const run = 2 * (S - inset - BW), rise = h - 2 * BW;
    faceBoard(pen, mat, axis, sign, coord, Math.hypot(run, rise), BW * 0.9, BT * 0.8, Math.atan2(rise, run), 0, h / 2, BT * 0.4);
  };
  side('x', 1); side('x', -1); side('z', 1); side('z', -1);
  pen.geo(flat.geo(tile), mat);
  pen.geo(upright.geo(tile, true), mat);
}

// Concrete road barrier: Jersey profile with drainage slots and lifting eyes.
export function barrier(pen, m, hw, h, hd) {
  const prof = [[-hd, 0], [hd, 0], [hd, 0.12], [0.3, 0.45], [0.3, h], [-0.3, h], [-0.3, 0.45], [-hd, 0.12]];
  const soup = new Soup();
  for (let i = 0; i < prof.length; i++) {
    const a = prof[i], b = prof[(i + 1) % prof.length];
    strip(soup, [-hw, a[1], a[0]], [hw, a[1], a[0]], [-hw, b[1], b[0]], [hw, b[1], b[0]], [0, -(b[0] - a[0]), b[1] - a[1]]);
  }
  soup.quad(prof.map(p => [hw, p[1], p[0]]), [1, 0, 0]);
  soup.quad(prof.map(p => [-hw, p[1], p[0]]), [-1, 0, 0]);
  pen.geo(soup.geo(m.concrete.userData.tile || 3), m.concrete);
  for (const x of [-hw * 0.5, hw * 0.5]) pen.box(x - 0.22, 0, -hd - 0.004, x + 0.22, 0.07, hd + 0.004, m.darkMetal, { solid: false });
  for (const x of [-hw * 0.55, hw * 0.55]) {
    const eye = new THREE.TorusGeometry(0.06, 0.014, 6, 10, PI);
    eye.translate(x, h - 0.012, 0);
    pen.geo(eye, m.steel);
  }
}

// Brick planter, framed two-sided town sign, post caps and planting.
export function townSign(kit, pen, m, s) {
  const hw = s.w / 2, hd = s.d / 2, h = s.h, fw = 0.1, fz = 0.085;
  cbox(pen, -hw, h, -hd, hw, h + 0.06, hd, m.concrete, 0.012);
  pen.box(-hw + 0.1, h + 0.06, -hd + 0.1, hw - 0.1, h + 0.068, hd - 0.1, m.tire, { solid: false });
  for (const [x, r] of [[-0.75, 0.3], [0.05, 0.34], [0.8, 0.28]]) {
    const bush = blob(r, 1, 0.8);
    bush.translate(x, h + 0.06 + r * 0.6, 0);
    pen.geo(bush, m.foliage);
  }
  for (const sx of [-1.2, 1.2]) {
    cbox(pen, sx - 0.1, h + 0.06, -0.1, sx + 0.1, h + 0.1, 0.1, m.woodDark, 0.008);
    cbox(pen, sx - 0.1, 4.3, -0.1, sx + 0.1, 4.36, 0.1, m.woodDark, 0.01);
  }
  cbox(pen, -1.9, 4.25 - fw, -fz, 1.9, 4.25, fz, m.woodDark, 0.01);
  cbox(pen, -1.9, 2.45, -fz, 1.9, 2.45 + fw, fz, m.woodDark, 0.01);
  cbox(pen, -1.9, 2.45 + fw, -fz, -1.9 + fw, 4.25 - fw, fz, m.woodDark, 0.01);
  cbox(pen, 1.9 - fw, 2.45 + fw, -fz, 1.9, 4.25 - fw, fz, m.woodDark, 0.01);
  // The lettering sits on both faces of the board (the posts stay behind it).
  for (const rz of [0, PI]) pen.geo(new THREE.PlaneGeometry(3.6, 1.6).rotateY(rz).translate(0, 3.35, rz ? -0.074 : 0.074), m.sign);
}

// Shed over the plain body box: pad, corner posts, trim, battens or lap siding, a
// braced door, windows and a roof (low shingled gable for the big garage, otherwise a
// steel-sheet lean-to that falls toward the door).
export function shedDetail(kit, pen, m, s, door) {
  const hw = s.w / 2, hd = s.d / 2, h = s.h, big = s.id === 'nw-garage';
  const wallMat = big ? m.sidingWhite : m.woodFence;
  const face = (axis, sign) => ({ axis, sign, out: sign, coord: sign * (axis === 'x' ? hw : hd), S: axis === 'x' ? hd : hw });
  const F = [face('x', 1), face('x', -1), face('z', 1), face('z', -1)];
  cbox(pen, -hw - 0.06, 0, -hd - 0.06, hw + 0.06, 0.07, hd + 0.06, m.concrete, 0.012);
  const trim = new Soup();
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    cutBox(trim, sx > 0 ? hw - 0.08 : -hw - 0.02, 0.07, sz > 0 ? hd - 0.08 : -hd - 0.02, sx > 0 ? hw + 0.02 : -hw + 0.08, h + 0.04, sz > 0 ? hd + 0.02 : -hd + 0.08);
  }
  for (const [y0, y1, pr] of [[0.07, 0.2, 0.022], [h - 0.12, h + 0.04, 0.03]]) {
    cutBox(trim, -hw + 0.08, y0, -hd - pr, hw - 0.08, y1, -hd);
    cutBox(trim, -hw + 0.08, y0, hd, hw - 0.08, y1, hd + pr);
    cutBox(trim, -hw - pr, y0, -hd + 0.08, -hw, y1, hd - 0.08);
    cutBox(trim, hw, y0, -hd + 0.08, hw + pr, y1, hd - 0.08);
  }
  pen.geo(trim.geo(2), m.woodDark);

  // windows (never on the door face; the knee-high boundary box gets none)
  const small = h < 1.8;
  const ww = big ? 0.9 : 0.6, wh = big ? 0.7 : 0.5, wy = h - (big ? 1.3 : 1.0);
  const windows = [];
  const addWin = (axis, sign, sc) => windows.push({ ...face(axis, sign), sc });
  if (big) for (const sign of [1, -1]) for (const sc of [-hw * 0.5, hw * 0.5]) addWin('z', sign, sc);
  else if (!small) addWin('z', door.axis === 'z' ? -door.sign : 1, 0);
  for (const w of windows) {
    const W = frame(pen, w), a = w.sc - ww / 2, b = w.sc + ww / 2, y0 = wy - wh / 2, y1 = wy + wh / 2;
    W.box(a, y0, 0, b, y1, 0.012, m.vehicleGlass);
    W.box(a - 0.05, y0 - 0.05, 0, b + 0.05, y0, 0.035, m.trim);
    W.box(a - 0.05, y1, 0, b + 0.05, y1 + 0.05, 0.035, m.trim);
    W.box(a - 0.05, y0, 0, a, y1, 0.035, m.trim);
    W.box(b, y0, 0, b + 0.05, y1, 0.035, m.trim);
    W.box(w.sc - 0.012, y0, 0.012, w.sc + 0.012, y1, 0.026, m.trim);
    W.box(a, wy - 0.012, 0.012, b, wy + 0.012, 0.028, m.trim);
  }

  // door
  const dF = face(door.axis, door.sign);
  const dw = big ? Math.min(3.4, 2 * dF.S - 1.2) : Math.min(1.0, 2 * dF.S - 0.4), dh = big ? 2.25 : Math.min(1.95, h - 0.3);
  const D = frame(pen, dF), leaf = big ? m.woodFence : wallMat;
  const leaves = small ? [] : big ? [[-dw / 2, -0.006], [0.006, dw / 2]] : [[-dw / 2, dw / 2]];
  for (const [a0, a1] of leaves) {
    D.box(a0, 0.07, 0, a1, dh, 0.03, leaf);
    for (const y of [0.2, dh - 0.2]) D.box(a0 + 0.04, y - 0.045, 0.03, a1 - 0.04, y + 0.045, 0.045, m.woodDark);
    const run = a1 - a0 - 0.08, rise = dh - 0.49;
    faceBoard(pen, m.woodDark, dF.axis, dF.sign, dF.coord, Math.hypot(run, rise), 0.08, 0.015, Math.atan2(rise, run), (a0 + a1) / 2, dh / 2, 0.0375);
    for (const y of [0.35, dh - 0.35]) D.box(a0 - 0.02, y - 0.05, 0.03, a0 + 0.14, y + 0.05, 0.05, m.darkMetal);
  }
  if (!small) {
    D.box(-dw / 2 - 0.07, 0.07, 0, -dw / 2, dh + 0.07, 0.05, m.woodDark);
    D.box(dw / 2, 0.07, 0, dw / 2 + 0.07, dh + 0.07, 0.05, m.woodDark);
    D.box(-dw / 2, dh, 0, dw / 2, dh + 0.07, 0.05, m.woodDark);
    if (big) for (const sx of [-1, 1]) D.box(sx * 0.035 - 0.015, dh / 2 - 0.09, 0.045, sx * 0.035 + 0.015, dh / 2 + 0.09, 0.08, m.brass);
    else D.box(dw / 2 - 0.16, dh / 2 - 0.08, 0.045, dw / 2 - 0.12, dh / 2 + 0.08, 0.08, m.brass);
  }

  // wall surface: lap siding on the big garage, battens over the planks on the small sheds
  const clear = f => [
    ...(f.axis === dF.axis && f.sign === dF.sign ? [[-dw / 2 - 0.1, dw / 2 + 0.1]] : []),
    ...windows.filter(w => w.axis === f.axis && w.sign === f.sign).map(w => [w.sc - ww / 2 - 0.08, w.sc + ww / 2 + 0.08]),
  ];
  if (big) {
    for (const f of F) lapSiding(pen, { ...f, a0: -f.S + 0.08, a1: f.S - 0.08 }, wallMat, 0.2, h - 0.12, clear(f).map(([a0, a1]) => ({ a0, a1, y0: -1, y1: h + 1 })));
  } else {
    const bat = new Soup();
    for (const f of F) {
      const n = Math.max(2, Math.round(2 * f.S / 0.5)), c = clear(f);
      for (let i = 1; i < n; i++) {
        const p = -f.S + 2 * f.S * i / n;
        if (c.some(([a0, a1]) => p > a0 - 0.03 && p < a1 + 0.03)) continue;
        if (f.axis === 'x') cutBox(bat, f.sign > 0 ? f.coord : f.coord - 0.018, 0.2, p - 0.022, f.sign > 0 ? f.coord + 0.018 : f.coord, h - 0.12, p + 0.022, f.sign > 0 ? '-x' : '+x');
        else cutBox(bat, p - 0.022, 0.2, f.sign > 0 ? f.coord : f.coord - 0.018, p + 0.022, h - 0.12, f.sign > 0 ? f.coord + 0.018 : f.coord, f.sign > 0 ? '-z' : '+z');
      }
    }
    pen.geo(bat.geo(wallMat.userData.tile || 1.44), wallMat);
  }

  // roof
  if (small) {
    // knee-high box: flat lid with the same footprint as the roof collider
    cbox(pen, -hw - 0.15, h, -hd - 0.15, hw + 0.15, h + 0.1, hd + 0.15, m.woodDark, 0.015);
    for (const c of [-0.5, 0.5]) pen.box(-hw + 0.1, h + 0.1, c * hd - 0.04, hw - 0.1, h + 0.125, c * hd + 0.04, m.woodDark, { solid: false });
    return;
  }
  if (big) {
    const yB = h + 0.04, rise = 0.32;
    roofDress(pen, m, -hw, hw, -hd, hd, yB, rise, 'x', { eave: 0.15, rake: 0.15, thick: 0.06 });
    pen.box(-hw - 0.15, yB, -hd - 0.15, hw + 0.15, yB + 0.03, hd + 0.15, m.trim, { solid: false });
    for (const sx of [-1, 1]) {
      pen.geo(poly([[sx * hw, yB, -hd], [sx * hw, yB, hd], [sx * hw, yB + rise, 0]], [sx, 0, 0], 1.4), wallMat);
      gableSiding(pen, { axis: 'z', coord: sx * hw, out: sx }, wallMat, -hd, hd, yB, rise);
    }
    return;
  }
  const ov = 0.15, e = 0.05, y0 = h, A = door.axis, half = A === 'x' ? hw : hd, halfC = A === 'x' ? hd : hw;
  const lo = door.sign * (half + ov), hi = -door.sign * (half + ov), c0 = -(halfC + ov), c1 = -c0;
  const run = Math.abs(hi - lo), rise = run * Math.tan(7 * PI / 180), top = y0 + e + rise;
  const V = (a, y, c) => A === 'x' ? [a, y, c] : [c, y, a];
  const nLo = A === 'x' ? [door.sign, 0, 0] : [0, 0, door.sign], nC0 = A === 'x' ? [0, 0, -1] : [-1, 0, 0];
  const neg = v => v.map(q => -q), down = [0, -1, 0];
  const body = new Soup(), sheet = new Soup();
  strip(body, V(lo, y0, c0), V(lo, y0, c1), V(lo, y0 + e, c0), V(lo, y0 + e, c1), nLo);
  strip(body, V(hi, y0, c0), V(hi, y0, c1), V(hi, top, c0), V(hi, top, c1), neg(nLo));
  strip(body, V(lo, y0, c0), V(hi, y0, c0), V(lo, y0 + e, c0), V(hi, top, c0), nC0);
  strip(body, V(lo, y0, c1), V(hi, y0, c1), V(lo, y0 + e, c1), V(hi, top, c1), neg(nC0));
  // underside of the overhang (the part that is not sitting on the walls)
  strip(body, V(-half, y0, -halfC), V(half, y0, -halfC), V(lo, y0, c0), V(hi, y0, c0), down);
  strip(body, V(-half, y0, halfC), V(half, y0, halfC), V(lo, y0, c1), V(hi, y0, c1), down);
  strip(body, V(-half, y0, -halfC), V(-half, y0, halfC), V(hi, y0, c0), V(hi, y0, c1), down);
  strip(body, V(half, y0, -halfC), V(half, y0, halfC), V(lo, y0, c0), V(lo, y0, c1), down);
  pen.geo(body.geo(wallMat.userData.tile || 1.44), wallMat);
  strip(sheet, V(lo, y0 + e, c0), V(lo, y0 + e, c1), V(hi, top, c0), V(hi, top, c1), [0, 1, 0]);
  pen.geo(sheet.geo(2), m.steel);
  const lenS = Math.hypot(run, rise), ang = Math.atan2(rise, hi - lo);
  for (let c = c0 + 0.125; c < c1 - 0.05; c += 0.25) {
    const g = new THREE.BoxGeometry(lenS, 0.02, 0.045);
    applyBoxUV(g, 2);
    g.rotateZ(ang);
    g.translate((lo + hi) / 2, y0 + e + rise / 2 + 0.012, c);
    if (A === 'z') g.rotateY(-PI / 2);
    pen.geo(g, m.steel);
  }
  for (const [a, d] of [[lo, door.sign], [hi, -door.sign]]) {   // fascia boards on both eaves
    const p = V(a, y0 - 0.03, c0 - 0.01), q = V(a + d * 0.022, (a === lo ? y0 + e : top) + 0.012, c1 + 0.01);
    pen.box(p[0], p[1], p[2], q[0], q[1], q[2], m.woodDark, { solid: false });
  }
}

// Pointed pickets and post caps for a white picket fence run of length L.
export function pickets(pen, m, L, posts) {
  const soup = new Soup(), n = Math.max(2, Math.round(L / 0.16)), z0 = 0.018, z1 = 0.04;
  const side = [[0, -1, 0], [1, 0, 0], [1, 1, 0], [-1, 1, 0], [-1, 0, 0]];
  for (let k = 0; k < n; k++) {
    const c = -L / 2 + (k + 0.5) * (L / n), a = c - 0.045, b = c + 0.045;
    const prof = [[a, 0.06], [b, 0.06], [b, 0.97], [c, 1.06], [a, 0.97]];
    soup.quad(prof.map(p => [p[0], p[1], z1]), [0, 0, 1]);
    soup.quad(prof.map(p => [p[0], p[1], z0]), [0, 0, -1]);
    for (let i = 0; i < 5; i++) {
      const p = prof[i], q = prof[(i + 1) % 5];
      soup.quad([[p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]], side[i]);
    }
  }
  pen.geo(soup.geo(2), m.trim);
  for (const c of posts) pen.box(c - 0.065, 1.14, -0.065, c + 0.065, 1.175, 0.065, m.trim, { solid: false });
}

// Street lamp: turned base and tapered pole, swan-neck arm with a brace, lamp housing.
export function lampPostDetail(kit, pen, m, x, z, ax, az) {
  const { tube } = detailTools(pen, m);
  const place = (g, y) => { g.translate(x, y, z); pen.geo(g, m.darkMetal); };
  place(lathe([[0, 0], [0.21, 0], [0.21, 0.07], [0.15, 0.12], [0.12, 0.55], [0.1, 0.6], [0, 0.6]], 12, 2), 0);
  place(lathe([[0.1, 0.58], [0.078, 2.3], [0.058, 4.26], [0, 4.26]], 12, 2), 0);
  place(lathe([[0.07, 0], [0.105, 0.02], [0.105, 0.07], [0.07, 0.09]], 12, 2), 2.28);
  const len = Math.hypot(ax - x, az - z), ux = (ax - x) / len, uz = (az - z) / len;
  tube(m.darkMetal, 0.032, [[x, 4.18, z], [x + ux * 0.28, 4.44, z + uz * 0.28], [x + ux * 0.7, 4.42, z + uz * 0.7], [ax, 4.31, az]], 6);
  tube(m.darkMetal, 0.02, [[x, 3.72, z], [x + ux * 0.5, 4.4, z + uz * 0.5]], 6);
  cbox(pen, ax - 0.3, 4.22, az - 0.24, ax + 0.3, 4.31, az + 0.24, m.darkMetal, 0.02);
  pen.box(ax - 0.1, 4.31, az - 0.08, ax + 0.1, 4.36, az + 0.08, m.darkMetal, { solid: false });
  pen.box(ax - 0.26, 4.12, az - 0.2, ax + 0.26, 4.22, az + 0.2, m.lampGlow, { solid: false });
}
