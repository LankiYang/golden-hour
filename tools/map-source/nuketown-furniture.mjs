// Nuketown furniture: multi-part, chamfered and upholstered pieces that replace the
// single-box placeholders. Every piece keeps the EXACT collider the shell defined
// (same box, same surface type, same emission order), so navigation, spawns, hardpoints
// and world.json are untouched; only the visual geometry changes.

import * as THREE from 'three';
import { T, F0, H1, applyBoxUV } from './nuketown-kit.mjs';
import { chamferBox, roundBox, lathe } from './nuketown-shapes.mjs';

const PANEL = 0.018; // door / drawer front thickness

export function buildNuketownFurniture(kit, c) {
  const { materials: m } = kit;
  const { pen } = c;
  const { px, xin1, zin0, zin1, kx, fx } = c;
  const basinZ = zin1 - 0.42;

  // ---- geometry helpers -------------------------------------------------
  const put = (g, mat, x, y, z) => { g.translate(x, y, z); pen.geo(g, mat); };
  const cbox = (x0, y0, z0, x1, y1, z1, mat, k = 0.015) =>
    put(chamferBox(x1 - x0, y1 - y0, z1 - z0, k, mat.userData.tile || 2), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const rbox = (x0, y0, z0, x1, y1, z1, mat, r = 0.05) =>
    put(roundBox(x1 - x0, y1 - y0, z1 - z0, r), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  // Small parts stay cheap: plain boxes for pulls and panels, open tubes for legs.
  const slab = (x0, y0, z0, x1, y1, z1, mat) => {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
    applyBoxUV(g, mat.userData.tile || 2);
    put(g, mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  };
  const cylY = (x, y0, y1, z, r, mat, segs = 8, rTop = r, open = false) => {
    const g = new THREE.CylinderGeometry(rTop, r, y1 - y0, segs, 1, open);
    applyBoxUV(g, 2);
    put(g, mat, x, (y0 + y1) / 2, z);
  };
  const cylZ = (x, y, z0, z1, r, mat, segs = 10) => {
    const g = new THREE.CylinderGeometry(r, r, z1 - z0, segs).rotateX(Math.PI / 2);
    applyBoxUV(g, 2);
    put(g, mat, x, y, (z0 + z1) / 2);
  };
  const cylX = (x0, x1, y, z, r, mat, segs = 10) => {
    const g = new THREE.CylinderGeometry(r, r, x1 - x0, segs).rotateZ(Math.PI / 2);
    applyBoxUV(g, 2);
    put(g, mat, (x0 + x1) / 2, y, z);
  };
  const turned = (pts, x, y, z, mat, segs = 12) => put(lathe(pts, segs), mat, x, y, z);

  const panel = (face, x0, z0, x1, z1, s0, s1, y0, y1, mat) => {
    if (face === '-z') slab(s0, y0, z0 - PANEL, s1, y1, z0, mat);
    else if (face === '+z') slab(s0, y0, z1, s1, y1, z1 + PANEL, mat);
    else if (face === '-x') slab(x0 - PANEL, y0, s0, x0, y1, s1, mat);
    else slab(x1, y0, s0, x1 + PANEL, y1, s1, mat);
  };
  const handle = (face, x0, z0, x1, z1, s, y, mat, horizontal = false) => {
    const off = 0.032, t = 0.008, half = horizontal ? 0.07 : 0.06;
    if (face === '-z' || face === '+z') {
      const z = face === '-z' ? z0 - off : z1 + off;
      if (horizontal) slab(s - half, y - t, z - t, s + half, y + t, z + t, mat);
      else slab(s - t, y - half, z - t, s + t, y + half, z + t, mat);
    } else {
      const x = face === '-x' ? x0 - off : x1 + off;
      if (horizontal) slab(x - t, y - t, s - half, x + t, y + t, s + half, mat);
      else slab(x - t, y - half, s - t, x + t, y + half, s + t, mat);
    }
  };

  // Carcass on legs with door or drawer fronts on one face and a brass pull each.
  const carcass = (x0, y0, z0, x1, y1, z1, mat, { face = '-z', cols = 2, rows = 1, legH = 0.08, crown = false, panelMat = mat } = {}) => {
    if (legH > 0) {
      for (const [lx, lz] of [[x0 + 0.06, z0 + 0.06], [x1 - 0.06, z0 + 0.06], [x0 + 0.06, z1 - 0.06], [x1 - 0.06, z1 - 0.06]])
        cylY(lx, y0, y0 + legH, lz, 0.02, m.brass, 8, 0.028, true);
    }
    const b0 = y0 + legH;
    cbox(x0, b0, z0, x1, y1, z1, mat, 0.012);
    if (crown) cbox(x0 - 0.02, y1, z0 - 0.02, x1 + 0.02, y1 + 0.05, z1 + 0.02, mat, 0.014);
    const alongX = face[1] === 'x';
    const a0 = alongX ? z0 : x0, a1 = alongX ? z1 : x1;
    const cw = (a1 - a0 - 0.03) / cols, ph = (y1 - b0 - 0.03) / rows;
    for (let i = 0; i < cols; i++) {
      const s0 = a0 + 0.015 + i * cw + 0.005, s1 = s0 + cw - 0.01;
      for (let r = 0; r < rows; r++) {
        const p0 = b0 + 0.015 + r * ph + 0.005, p1 = p0 + ph - 0.01;
        panel(face, x0, z0, x1, z1, s0, s1, p0, p1, panelMat);
        const hs = rows > 1 ? (s0 + s1) / 2 : (face[0] === '-' ? s1 - 0.07 : s0 + 0.07);
        handle(face, x0, z0, x1, z1, hs, (p0 + p1) / 2, m.brass, rows > 1);
      }
    }
  };

  // Upholstered sofa: brass legs, plinth, frame, rolled arm bolsters, three seat
  // cushions, three back cushions and two throw pillows.
  const sofa = (x0, x1, z0, z1, y, { arms = true } = {}) => {
    const armW = arms ? 0.22 : 0, backD = 0.26, armH = 0.68, backH = 0.92;
    const ix0 = x0 + armW, ix1 = x1 - armW;
    for (const [lx, lz] of [[x0 + 0.09, z0 + 0.09], [x1 - 0.09, z0 + 0.09], [x0 + 0.09, z1 - 0.09], [x1 - 0.09, z1 - 0.09]])
      cylY(lx, y, y + 0.1, lz, 0.022, m.brass, 8, 0.032, true);
    cbox(x0, y + 0.1, z0, x1, y + 0.16, z1, m.woodDark, 0.012);
    cbox(x0, y + 0.16, z0, x1, y + 0.38, z1, m.fabric, 0.03);
    cbox(x0, y + 0.38, z0, x1, y + backH, z0 + backD, m.fabric, 0.035);
    if (arms) {
      cbox(x0, y + 0.38, z0, ix0, y + armH, z1, m.fabric, 0.03);
      cbox(ix1, y + 0.38, z0, x1, y + armH, z1, m.fabric, 0.03);
      cylZ((x0 + ix0) / 2, y + armH, z0 + 0.03, z1 - 0.03, 0.11, m.fabric, 12);
      cylZ((ix1 + x1) / 2, y + armH, z0 + 0.03, z1 - 0.03, 0.11, m.fabric, 12);
    }
    const n = 3, cw = (ix1 - ix0) / n;
    for (let i = 0; i < n; i++) {
      const s0 = ix0 + i * cw;
      rbox(s0 + 0.012, y + 0.36, z0 + backD - 0.02, s0 + cw - 0.012, y + 0.5, z1 - 0.01, m.fabric, 0.055);
      rbox(s0 + 0.02, y + 0.46, z0 + backD - 0.04, s0 + cw - 0.02, y + backH + 0.03, z0 + backD + 0.13, m.fabric, 0.06);
    }
    rbox(ix0 + 0.06, y + 0.48, z0 + backD + 0.03, ix0 + 0.5, y + 0.86, z0 + backD + 0.18, m.curtain, 0.055);
    rbox(ix1 - 0.5, y + 0.48, z0 + backD + 0.03, ix1 - 0.06, y + 0.86, z0 + backD + 0.18, m.bedding, 0.055);
  };

  // Bed: legs, frame, low headboard, mattress, duvet and two pillows.
  const bed = (x0, x1, z0, z1, y, headLow) => {
    for (const [lx, lz] of [[x0 + 0.08, z0 + 0.08], [x1 - 0.08, z0 + 0.08], [x0 + 0.08, z1 - 0.08], [x1 - 0.08, z1 - 0.08]])
      cylY(lx, y, y + 0.1, lz, 0.028, m.woodDark, 8, 0.038, true);
    cbox(x0, y + 0.1, z0, x1, y + 0.3, z1, m.woodDark, 0.02);
    if (headLow) cbox(x0, y + 0.1, z0, x1, y + 0.66, z0 + 0.09, m.woodDark, 0.03);
    else cbox(x0, y + 0.1, z1 - 0.09, x1, y + 0.66, z1, m.woodDark, 0.03);
    rbox(x0 + 0.03, y + 0.28, z0 + 0.1, x1 - 0.03, y + 0.47, z1 - 0.03, m.bedding, 0.07);
    if (headLow) rbox(x0 + 0.01, y + 0.4, z0 + 0.95, x1 - 0.01, y + 0.56, z1 - 0.02, m.curtain, 0.07);
    else rbox(x0 + 0.01, y + 0.4, z0 + 0.02, x1 - 0.01, y + 0.56, z1 - 0.95, m.curtain, 0.07);
    const p0 = headLow ? z0 + 0.14 : z1 - 0.5, p1 = headLow ? z0 + 0.5 : z1 - 0.14;
    const pw = (x1 - x0 - 0.2) / 2;
    rbox(x0 + 0.08, y + 0.45, p0, x0 + 0.05 + pw, y + 0.62, p1, m.bedding, 0.06);
    rbox(x1 - 0.05 - pw, y + 0.45, p0, x1 - 0.08, y + 0.62, p1, m.bedding, 0.06);
  };

  // ---- furniture colliders ----------------------------------------------
  const blocker = (x0, z0, x1, z1, y0, y1, surf = 'wood') => pen.blocker(x0, y0, z0, x1, y1, z1, { surf });
  blocker(px + 2.4, zin0 + 0.08, px + 4.6, zin0 + 0.98, F0, F0 + 0.46, 'cloth');
  blocker(px + 2.4, zin0 + 0.08, px + 4.6, zin0 + 0.34, F0 + 0.46, F0 + 0.92, 'cloth');
  blocker(px + 2.4, zin0 + 0.08, px + 2.62, zin0 + 0.98, F0 + 0.46, F0 + 0.68, 'cloth');
  blocker(px + 4.38, zin0 + 0.08, px + 4.6, zin0 + 0.98, F0 + 0.46, F0 + 0.68, 'cloth');
  blocker(px + 2.9, zin0 + 1.5, px + 4.1, zin0 + 2.1, F0, F0 + 0.45);
  blocker(px + 0.08, -0.7, px + 0.5, 0.5, F0, F0 + 0.62);
  blocker(px + 2.2, zin1 - 0.62, kx - 0.95, zin1 - 0.03, F0, F0 + 0.92);
  blocker(px + 2.2, zin1 - 0.64, kx - 0.95, zin1 - 0.6, F0 + 0.92, F0 + 0.96);
  blocker(kx - 0.85, zin1 - 0.78, kx - 0.1, zin1 - 0.03, F0, F0 + 1.85, 'metal');
  blocker(kx + 0.7, zin1 - 0.95, kx + 2.1, zin1 - 0.08, F0, F0 + 0.76);
  blocker(px - 0.5, zin1 - 1.6, px - 0.08, zin1 - 0.4, H1, H1 + 0.85);
  blocker(px + 1.45, zin0 + 0.06, px + 3.45, zin0 + 0.96, H1, H1 + 0.46, 'cloth');
  blocker(px + 1.45, zin0 + 0.06, px + 3.45, zin0 + 0.32, H1 + 0.46, H1 + 0.92, 'cloth');
  blocker(px + 1.0, zin1 - 0.45, px + 2.8, zin1 - 0.05, H1, H1 + 1.6);
  blocker(xin1 - 2.05, zin0 + 0.3, xin1 - 0.05, zin0 + 1.9, H1, H1 + 0.5, 'cloth');
  blocker(fx + 0.08, -0.6, fx + 0.63, 0.6, H1, H1 + 1.9);
  blocker(fx + 0.7, zin1 - 0.8, fx + 2.4, zin1 - 0.05, H1, H1 + 0.55);
  blocker(fx + 0.08, basinZ - 0.3, fx + 0.53, basinZ + 0.3, H1, H1 + 0.85);

  // ---- living room ------------------------------------------------------
  sofa(px + 2.4, px + 4.6, zin0 + 0.08, zin0 + 0.98, F0);

  // Coffee table: chamfered top, tapered legs, lower shelf and a small still life.
  cbox(px + 2.9, F0 + 0.39, zin0 + 1.5, px + 4.1, F0 + 0.45, zin0 + 2.1, m.woodDark, 0.012);
  cbox(px + 2.98, F0 + 0.14, zin0 + 1.58, px + 4.02, F0 + 0.17, zin0 + 2.02, m.woodDark, 0.008);
  for (const [lx, lz] of [[px + 2.98, zin0 + 1.58], [px + 4.02, zin0 + 1.58], [px + 2.98, zin0 + 2.02], [px + 4.02, zin0 + 2.02]])
    cylY(lx, F0, F0 + 0.39, lz, 0.02, m.woodDark, 8, 0.03, true);
  turned([[0.0, 0], [0.07, 0], [0.085, 0.05], [0.05, 0.13], [0.035, 0.2], [0.05, 0.24], [0.0, 0.24]], px + 3.2, F0 + 0.45, zin0 + 1.8, m.ceramic, 12);
  cbox(px + 3.45, F0 + 0.45, zin0 + 1.66, px + 3.8, F0 + 0.48, zin0 + 1.92, m.curtain, 0.006);
  cbox(px + 3.5, F0 + 0.48, zin0 + 1.7, px + 3.78, F0 + 0.51, zin0 + 1.9, m.bedding, 0.006);

  // Side cabinet against the back partition, front toward the living room (+x).
  carcass(px + 0.08, F0, -0.7, px + 0.5, F0 + 0.62, 0.5, m.woodDark, { face: '+x', cols: 2, legH: 0.08 });

  // ---- kitchen ----------------------------------------------------------
  cbox(px + 2.24, F0, zin1 - 0.56, kx - 0.99, F0 + 0.1, zin1 - 0.05, m.darkMetal, 0.006);
  cbox(px + 2.2, F0 + 0.1, zin1 - 0.62, kx - 0.95, F0 + 0.88, zin1 - 0.03, m.woodDark, 0.01);
  const cabinetPanelWidth = (kx - 0.95 - (px + 2.2) - 0.03) / 4;
  for (let i = 0; i < 4; i++) {
    const s0 = px + 2.215 + i * cabinetPanelWidth, s1 = s0 + cabinetPanelWidth - 0.01;
    panel('-z', px + 2.2, zin1 - 0.62, kx - 0.95, zin1 - 0.03, s0, s1, F0 + 0.12, F0 + 0.87, m.woodDark);
    handle('-z', px + 2.2, zin1 - 0.62, kx - 0.95, zin1 - 0.03, s1 - 0.06, F0 + 0.72, m.brass);
  }
  cbox(px + 2.18, F0 + 0.88, zin1 - 0.66, kx - 0.93, F0 + 0.94, zin1 - 0.01, m.ceramic, 0.008);
  cbox(px + 2.45, F0 + 0.9, zin1 - 0.52, px + 3.05, F0 + 0.945, zin1 - 0.14, m.darkMetal, 0.01);
  cylY(px + 2.75, F0 + 0.94, F0 + 1.16, zin1 - 0.1, 0.014, m.steel, 8);
  cylZ(px + 2.75, F0 + 1.16, zin1 - 0.24, zin1 - 0.1, 0.012, m.steel, 8);

  // Fridge: body, freezer and fridge doors, brass pulls, feet.
  for (const [lx, lz] of [[kx - 0.79, zin1 - 0.72], [kx - 0.16, zin1 - 0.72], [kx - 0.79, zin1 - 0.09], [kx - 0.16, zin1 - 0.09]])
    cylY(lx, F0, F0 + 0.05, lz, 0.022, m.darkMetal, 8, 0.022, true);
  cbox(kx - 0.85, F0 + 0.05, zin1 - 0.76, kx - 0.1, F0 + 1.85, zin1 - 0.03, m.steel, 0.02);
  cbox(kx - 0.84, F0 + 1.22, zin1 - 0.79, kx - 0.11, F0 + 1.84, zin1 - 0.76, m.steel, 0.012);
  cbox(kx - 0.84, F0 + 0.06, zin1 - 0.79, kx - 0.11, F0 + 1.2, zin1 - 0.76, m.steel, 0.012);
  slab(kx - 0.792, F0 + 1.3, zin1 - 0.825, kx - 0.768, F0 + 1.7, zin1 - 0.805, m.brass);
  slab(kx - 0.792, F0 + 0.75, zin1 - 0.825, kx - 0.768, F0 + 1.15, zin1 - 0.805, m.brass);

  // Foyer console with two drawers.
  carcass(kx + 0.7, F0, zin1 - 0.95, kx + 2.1, F0 + 0.76, zin1 - 0.08, m.woodDark, { face: '-z', cols: 2, rows: 2, legH: 0.08 });

  // ---- upstairs ---------------------------------------------------------
  carcass(px - 0.5, H1, zin1 - 1.6, px - 0.08, H1 + 0.85, zin1 - 0.4, m.woodDark, { face: '-x', cols: 2, rows: 3, legH: 0.08 });
  // Upstairs loveseat: the shell never gave it arm colliders, so it stays armless.
  sofa(px + 1.45, px + 3.45, zin0 + 0.06, zin0 + 0.96, H1, { arms: false });
  carcass(px + 1.0, H1, zin1 - 0.45, px + 2.8, H1 + 1.6, zin1 - 0.05, m.woodDark, { face: '-z', cols: 3, legH: 0.06, crown: true });
  bed(xin1 - 2.05, xin1 - 0.05, zin0 + 0.3, zin0 + 1.9, H1, true);
  carcass(fx + 0.08, H1, -0.6, fx + 0.63, H1 + 1.9, 0.6, m.woodDark, { face: '+x', cols: 2, legH: 0.06, crown: true });

  // Bathtub: five shells leave a real basin, with a filler tap at the head end.
  cbox(fx + 0.7, H1, zin1 - 0.8, fx + 2.4, H1 + 0.18, zin1 - 0.05, m.ceramic, 0.03);
  cbox(fx + 0.7, H1 + 0.18, zin1 - 0.8, fx + 2.4, H1 + 0.55, zin1 - 0.72, m.ceramic, 0.03);
  cbox(fx + 0.7, H1 + 0.18, zin1 - 0.13, fx + 2.4, H1 + 0.55, zin1 - 0.05, m.ceramic, 0.03);
  cbox(fx + 0.7, H1 + 0.18, zin1 - 0.72, fx + 0.78, H1 + 0.55, zin1 - 0.13, m.ceramic, 0.03);
  cbox(fx + 2.32, H1 + 0.18, zin1 - 0.72, fx + 2.4, H1 + 0.55, zin1 - 0.13, m.ceramic, 0.03);
  cylY(fx + 2.24, H1 + 0.55, H1 + 0.7, zin1 - 0.42, 0.016, m.steel, 8);
  cylX(fx + 2.06, fx + 2.24, H1 + 0.7, zin1 - 0.42, 0.013, m.steel, 8);

  // Pedestal basin with a wall mirror above it.
  turned([[0.0, 0], [0.13, 0], [0.11, 0.06], [0.07, 0.3], [0.075, 0.56], [0.16, 0.62], [0.24, 0.72], [0.25, 0.8], [0.22, 0.85], [0.0, 0.85]], fx + 0.3, H1, basinZ, m.ceramic, 14);
  cylY(fx + 0.14, H1 + 0.85, H1 + 0.98, basinZ, 0.013, m.steel, 8);
  cylX(fx + 0.14, fx + 0.3, H1 + 0.98, basinZ, 0.011, m.steel, 8);
  cbox(fx + 0.06, H1 + 1.15, basinZ - 0.28, fx + 0.085, H1 + 1.85, basinZ + 0.28, m.woodDark, 0.008);
  cbox(fx + 0.085, H1 + 1.19, basinZ - 0.24, fx + 0.09, H1 + 1.81, basinZ + 0.24, m.steel, 0.004);
}
