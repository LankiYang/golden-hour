// Solstice-Hotel-grade architectural layout & multi-level navigation for Terminal (国际航站楼).
// Preserves the approved 112m x 130m multi-level layout, colliders, 8 vertical connectors,
// and 2,559+ node navigation graph, elevated with architectural trim, brass ring chandeliers,
// lush multi-frond palms, backlit onyx pavilion, sculpted Flight 627 airliner, ground fleet,
// chain-link perimeter fencing, and volumetric golden-hour light shafts & lamp halos.

import * as THREE from 'three';
import { createPropBuilders } from './terminal-props.mjs';

export const TERMINAL_BOUNDS = {
  minX: -54,
  maxX: 58,
  minZ: -68,
  maxZ: 62,
};

export const Y0 = 0.0;
export const Y1 = 3.2;
export const YP = 3.15;
export const YR = 5.8;

function applyWorldBoxUV(geo, tileMeters = 4) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
    if (ay >= ax && ay >= az) {
      uv[i * 2] = x / tileMeters;
      uv[i * 2 + 1] = z / tileMeters;
    } else if (ax >= az) {
      uv[i * 2] = z / tileMeters;
      uv[i * 2 + 1] = y / tileMeters;
    } else {
      uv[i * 2] = x / tileMeters;
      uv[i * 2 + 1] = y / tileMeters;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export function buildTerminalGeometry(materials) {
  const colliders = [];
  const buckets = new Map();
  const zones = [];
  const halos = [];
  const shafts = [];
  const glassPanes = [];

  const addGeo = (geo, mat, { worldUV = true, tile = 4 } = {}) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (worldUV) applyWorldBoxUV(g, tile);
    for (const k of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    }
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat).push(g);
  };

  const addCollider = (min, max, opts = {}) => {
    if (max[0] <= min[0] + 1e-4 || max[1] <= min[1] + 1e-4 || max[2] <= min[2] + 1e-4) return;
    colliders.push({
      min: min.map(v => +v.toFixed(4)),
      max: max.map(v => +v.toFixed(4)),
      noMove: !!opts.noMove,
      noRay: !!opts.noRay,
      ...(opts.surf ? { surf: opts.surf } : {}),
    });
  };

  const box = (x0, y0, z0, x1, y1, z1, mat, opts = {}) => {
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
    const minZ = Math.min(z0, z1), maxZ = Math.max(z0, z1);
    const w = maxX - minX, h = maxY - minY, d = maxZ - minZ;
    if (w < 1e-4 || h < 1e-4 || d < 1e-4) return;
    const g = new THREE.BoxGeometry(w, h, d).translate((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    addGeo(g, mat, { worldUV: opts.worldUV !== false, tile: opts.tile || 4 });
    if (opts.solid !== false) addCollider([minX, minY, minZ], [maxX, maxY, maxZ], opts);
  };

  const signPanel = (x0, y0, z0, x1, y1, z1, mat) => {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), d = Math.abs(z1 - z0);
    const g = new THREE.BoxGeometry(w, h, d).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    addGeo(g, mat, { worldUV: false });
  };

  const cyl = (cx, cy, cz, rTop, rBot, len, axis, mat, segs = 14) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, len, segs);
    if (axis === 'x') g.rotateZ(Math.PI / 2);
    else if (axis === 'z') g.rotateX(Math.PI / 2);
    g.translate(cx, cy, cz);
    addGeo(g, mat, { worldUV: false });
  };

  const wallX = (x0, x1, zCenter, thickness, y0, y1, mat, openings = [], opts = {}) => {
    const z0 = zCenter - thickness / 2, z1 = zCenter + thickness / 2;
    const sorted = [...openings].sort((a, b) => a[0] - b[0]);
    let cur = x0;
    for (const [ox0, ox1, oy0 = y0, oy1 = y1] of sorted) {
      const a = Math.max(x0, ox0), b = Math.min(x1, ox1);
      if (a > cur + 0.01) box(cur, y0, z0, a, y1, z1, mat, opts);
      if (oy0 > y0 + 0.01) box(a, y0, z0, b, oy0, z1, mat, opts);
      if (oy1 < y1 - 0.01) box(a, oy1, z0, b, y1, z1, mat, opts);
      cur = Math.max(cur, b);
    }
    if (x1 > cur + 0.01) box(cur, y0, z0, x1, y1, z1, mat, opts);
  };

  const wallZ = (xCenter, thickness, z0, z1, y0, y1, mat, openings = [], opts = {}) => {
    const x0 = xCenter - thickness / 2, x1 = xCenter + thickness / 2;
    const sorted = [...openings].sort((a, b) => a[0] - b[0]);
    let cur = z0;
    for (const [oz0, oz1, oy0 = y0, oy1 = y1] of sorted) {
      const a = Math.max(z0, oz0), b = Math.min(z1, oz1);
      if (a > cur + 0.01) box(x0, y0, cur, x1, y1, a, mat, opts);
      if (oy0 > y0 + 0.01) box(x0, y0, a, x1, oy0, b, mat, opts);
      if (oy1 < y1 - 0.01) box(x0, oy1, a, x1, y1, b, mat, opts);
      cur = Math.max(cur, b);
    }
    if (z1 > cur + 0.01) box(x0, y0, cur, x1, y1, z1, mat, opts);
  };

  const stairs = ({ x0, x1, z0, z1, y0, y1, dir, steps = 16, mat = materials.stairs, rails = true, glassRail = false, airlineRail = false }) => {
    const rise = (y1 - y0) / steps;
    for (let i = 0; i < steps; i++) {
      const sy1 = y0 + (i + 1) * rise;
      const sy0 = Math.max(y0 - 0.25, sy1 - 0.55);
      if (dir === 'N') {
        const t0 = z1 - (i + 1) * (z1 - z0) / steps;
        const t1 = z1 - i * (z1 - z0) / steps;
        box(x0, sy0, t0, x1, sy1, t1, mat, { surf: 'metal', tile: 1.5 });
      } else if (dir === 'S') {
        const t0 = z0 + i * (z1 - z0) / steps;
        const t1 = z0 + (i + 1) * (z1 - z0) / steps;
        box(x0, sy0, t0, x1, sy1, t1, mat, { surf: 'metal', tile: 1.5 });
      }
    }
    if (rails) {
      const rw = 0.14;
      const rSteps = Math.max(6, Math.ceil(steps / 2));
      for (let i = 0; i < rSteps; i++) {
        const frac0 = i / rSteps, frac1 = (i + 1) / rSteps;
        const ry = y0 + (y1 - y0) * frac1;
        const za = dir === 'N' ? z1 - frac1 * (z1 - z0) : z0 + frac0 * (z1 - z0);
        const zb = dir === 'N' ? z1 - frac0 * (z1 - z0) : z0 + frac1 * (z1 - z0);
        if (airlineRail) {
          // Sleek white-and-cobalt mobile airport passenger airstair side skirts + yellow safety handrail!
          box(x0 - rw, ry - 0.35, za, x0, ry + 0.72, zb, materials.planeWhite, { surf: 'metal', worldUV: false });
          box(x1, ry - 0.35, za, x1 + rw, ry + 0.72, zb, materials.planeWhite, { surf: 'metal', worldUV: false });
          box(x0 - rw - 0.02, ry + 0.20, za, x0 - rw + 0.03, ry + 0.44, zb, materials.planeStripe, { solid: false });
          box(x1 + rw - 0.03, ry + 0.20, za, x1 + rw + 0.02, ry + 0.44, zb, materials.planeStripe, { solid: false });
          box(x0 - rw - 0.02, ry + 0.86, za, x0 + 0.02, ry + 0.96, zb, materials.tarmacMark, { solid: false });
          box(x1 - 0.02, ry + 0.86, za, x1 + rw + 0.02, ry + 0.96, zb, materials.tarmacMark, { solid: false });
        } else {
          box(x0 - rw, ry - 0.3, za, x0, ry + (glassRail ? 0.36 : 0.95), zb, materials.steel, { surf: 'metal' });
          box(x1, ry - 0.3, za, x1 + rw, ry + (glassRail ? 0.36 : 0.95), zb, materials.steel, { surf: 'metal' });
          if (glassRail) {
            box(x0 - 0.10, ry + 0.36, za, x0 - 0.02, ry + 0.92, zb, materials.glass, { solid: true, noRay: true, surf: 'glass', worldUV: false });
            box(x1 + 0.02, ry + 0.36, za, x1 + 0.10, ry + 0.92, zb, materials.glass, { solid: true, noRay: true, surf: 'glass', worldUV: false });
            box(x0 - rw, ry + 0.92, za, x0, ry + 1.0, zb, materials.brass, { solid: false });
            box(x1, ry + 0.92, za, x1 + rw, ry + 1.0, zb, materials.brass, { solid: false });
          }
        }
      }
    }
  };

  const glassPane = (x0, y0, z0, x1, y1, z1, { blockMove = true } = {}) => {
    box(x0, y0, z0, x1, y1, z1, materials.glass, { solid: blockMove, noRay: true, surf: 'glass', worldUV: false });
  };

  // Native Solstice-grade destructible glass pane (1 InstancedMesh draw call + live bullet/sprint shattering!)
  const addDestructiblePane = ({ axis, pos, a0, a1, y0, y1, support = 'frame', cell = 0.34 }) => {
    const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    const yLo = Math.min(y0, y1), yHi = Math.max(y0, y1);
    const w = hi - lo, h = yHi - yLo;
    if (w < 0.2 || h < 0.2) return;
    const nx = Math.max(2, Math.min(28, Math.round(w / cell)));
    const ny = Math.max(2, Math.min(28, Math.round(h / cell)));
    glassPanes.push({
      id: glassPanes.length,
      axis: axis === 'x' || axis === 0 ? 0 : 2,
      pos: +pos.toFixed(4),
      a0: +lo.toFixed(4),
      a1: +hi.toFixed(4),
      y0: +yLo.toFixed(4),
      y1: +yHi.toFixed(4),
      nx,
      ny,
      support,
    });
  };

  // Architectural curtain-wall window with crisp steel perimeter frame, transom bar, mullions & shatterable glass bays!
  const framedWindow = (axis, coord, a0, a1, y0, y1, mullionStep = 4.0, { breakable = true, cell = 0.36 } = {}) => {
    const midY = y0 + (y1 - y0) * 0.56;
    const stops = [a0];
    for (let m = a0 + mullionStep; m < a1 - 0.5; m += mullionStep) stops.push(m);
    stops.push(a1);
    if (axis === 'z') {
      if (breakable) {
        for (let i = 0; i < stops.length - 1; i++) {
          addDestructiblePane({ axis: 'z', pos: coord, a0: stops[i] + 0.08, a1: stops[i + 1] - 0.08, y0: y0 + 0.06, y1: y1 - 0.06, support: 'frame', cell });
        }
      } else {
        glassPane(a0, y0, coord - 0.06, a1, y1, coord + 0.06, { blockMove: true });
      }
      box(a0, y0 - 0.04, coord - 0.18, a1, y0 + 0.08, coord + 0.18, materials.brass, { solid: false });
      box(a0, y1 - 0.08, coord - 0.16, a1, y1 + 0.04, coord + 0.16, materials.darkMetal, { solid: false });
      box(a0, midY - 0.05, coord - 0.14, a1, midY + 0.05, coord + 0.14, materials.darkMetal, { solid: false });
      for (const mx of stops) {
        box(mx - 0.08, y0, coord - 0.16, mx + 0.08, y1, coord + 0.16, materials.darkMetal, { solid: false });
      }
    } else {
      if (breakable) {
        for (let i = 0; i < stops.length - 1; i++) {
          addDestructiblePane({ axis: 'x', pos: coord, a0: stops[i] + 0.08, a1: stops[i + 1] - 0.08, y0: y0 + 0.06, y1: y1 - 0.06, support: 'frame', cell });
        }
      } else {
        glassPane(coord - 0.06, y0, a0, coord + 0.06, y1, a1, { blockMove: true });
      }
      box(coord - 0.18, y0 - 0.04, a0, coord + 0.18, y0 + 0.08, a1, materials.brass, { solid: false });
      box(coord - 0.16, y1 - 0.08, a0, coord + 0.16, y1 + 0.04, a1, materials.darkMetal, { solid: false });
      box(coord - 0.14, midY - 0.05, a0, coord + 0.14, midY + 0.05, a1, materials.darkMetal, { solid: false });
      for (const mz of stops) {
        box(coord - 0.16, y0, mz - 0.08, coord + 0.16, y1, mz + 0.08, materials.darkMetal, { solid: false });
      }
    }
  };

  // Architectural walnut + brass doorway portal casing (eliminates raw cut-wall opening look!)
  const framePortal = (axis, coord, a0, a1, y0, y1, halfT = 0.30) => {
    if (axis === 'z') {
      box(a0 - 0.14, y0, coord - halfT, a0 + 0.06, y1, coord + halfT, materials.walnut, { solid: false });
      box(a1 - 0.06, y0, coord - halfT, a1 + 0.14, y1, coord + halfT, materials.walnut, { solid: false });
      box(a0 - 0.14, y1 - 0.14, coord - halfT, a1 + 0.14, y1 + 0.10, coord + halfT, materials.brass, { solid: false });
    } else {
      box(coord - halfT, y0, a0 - 0.14, coord + halfT, y1, a0 + 0.06, materials.walnut, { solid: false });
      box(coord - halfT, y0, a1 - 0.06, coord + halfT, y1, a1 + 0.14, materials.walnut, { solid: false });
      box(coord - halfT, y1 - 0.14, a0 - 0.14, coord + halfT, y1 + 0.10, a1 + 0.14, materials.brass, { solid: false });
    }
  };

  // Architectural clad column with fluted walnut plinth, limestone shaft, brass rings & warm dual wall sconces!
  const addCladColumn = (cx, y0, cz, y1, half = 0.52, withSconces = true) => {
    box(cx - half, y0, cz - half, cx + half, y1, cz + half, materials.wallInt);
    box(cx - half - 0.06, y0, cz - half - 0.06, cx + half + 0.06, y0 + 1.35, cz + half + 0.06, materials.wallWoodPanel, { solid: false });
    box(cx - half - 0.08, y0, cz - half - 0.08, cx + half + 0.08, y0 + 0.18, cz + half + 0.08, materials.brass, { solid: false });
    box(cx - half - 0.08, y0 + 1.32, cz - half - 0.08, cx + half + 0.08, y0 + 1.42, cz + half + 0.08, materials.brass, { solid: false });
    box(cx - half - 0.09, y1 - 0.35, cz - half - 0.09, cx + half + 0.09, y1, cz + half + 0.09, materials.steel, { solid: false });
    if (withSconces) {
      props.addWallSconce(cx, y0 + 2.55, cz + half, 'z', 1);
      props.addWallSconce(cx, y0 + 2.55, cz - half, 'z', -1);
    }
  };

  // Recessed ceiling light troffer + subtle warm downward halo
  const ceilingFixture = (x0, y, z0, x1, z1, withHalo = true) => {
    box(x0 - 0.06, y - 0.07, z0 - 0.06, x1 + 0.06, y - 0.01, z1 + 0.06, materials.brass, { solid: false, worldUV: false });
    box(x0, y - 0.09, z0, x1, y - 0.02, z1, materials.ceilingLight, { solid: false, worldUV: false });
    if (withHalo) halos.push({ pos: [(x0 + x1) / 2, y - 0.25, (z0 + z1) / 2], radius: 1.4, color: [1.0, 0.88, 0.65] });
  };

  // Sculpted hero prop library
  const props = createPropBuilders({ addGeo, box, cyl, signPanel, addCollider, materials, halos });

  // =========================================================================
  // 1. GROUND FLOORS & SOLID UNDER-BUILDING FOUNDATIONS (Y = 0.0)
  // =========================================================================
  addCollider([-56, -0.5, -10], [60, Y0, 64], { surf: 'concrete' });
  box(-56, -0.5, -10, 10, Y0, 64, materials.tarmac, { solid: false, tile: 8 });
  box(10, -0.5, -10, 38, Y0, 34, materials.lowerFloor, { solid: false, tile: 4 });
  box(10, -0.5, 34, 60, Y0, 64, materials.tarmac, { solid: false, tile: 8 });

  box(-56, -0.5, -70, 60, Y1 - 0.35, -16, materials.wallExt, { surf: 'concrete', tile: 5 });
  box(-54, -0.5, -16, 10, Y1 - 0.35, -10, materials.wallExt, { surf: 'concrete', tile: 5 });
  // Solid concrete foundation cleanly supporting the full Upper Escalator Overlook deck (Z = -16..-2.2)
  box(10, -0.5, -16, 38, Y1 - 0.35, -2.2, materials.wallExt, { surf: 'concrete', tile: 5 });
  box(38, -0.5, -26, 60, Y1 - 0.35, 34, materials.wallExt, { surf: 'concrete', tile: 5 });

  // Painted Airport Apron Taxiway Centerlines, Stop Bars & Crosswalks
  box(-24.22, 0.006, -4, -23.78, 0.016, 56, materials.tarmacMark, { solid: false });
  box(-28.5, 0.006, 3.2, -19.5, 0.016, 3.65, materials.tarmacMark, { solid: false });
  box(-45.5, 0.006, 48, 8.5, 0.016, 48.45, materials.tarmacMark, { solid: false });
  box(-45.5, 0.006, -2, -45.05, 0.016, 48, materials.tarmacMark, { solid: false });
  box(8.1, 0.006, -2, 8.55, 0.016, 48, materials.tarmacMark, { solid: false });
  for (let cz = 36; cz <= 46; cz += 2.2) box(10.4, 0.006, cz, 13.0, 0.015, cz + 0.9, materials.tarmacWhite, { solid: false });
  for (let cx = -34; cx <= -14; cx += 3.2) box(cx, 0.006, 56.5, cx + 1.8, 0.015, 58.2, materials.tarmacWhite, { solid: false });

  // =========================================================================
  // 2. UPPER CONCOURSE FLOOR SLABS (Y = 3.2 · Mirror-Polished Terrazzo + Brass Inlays)
  // =========================================================================
  box(-28, Y1 - 0.35, -68, 4, Y1, -50, materials.upperFloor, { surf: 'concrete', tile: 3.5 });
  box(-40, Y1 - 0.35, -58, -28, Y1, -50, materials.upperFloor, { surf: 'concrete', tile: 3.5 });
  // Main Atrium + West Lounge/Bookstore + Solid Core + Gift Shop + Burger Bay + Hall of Shops (Z = -50..-16)
  box(-52, Y1 - 0.35, -50, 38, Y1, -16, materials.upperFloor, { surf: 'concrete', tile: 3.5 });
  // Sleek authentic MW2 Glass Boarding Hallway (7.5m deep: Z = -16..-8.5!)
  box(-52, Y1 - 0.35, -16, 10, Y1, -8.5, materials.upperFloor, { surf: 'concrete', tile: 3.5 });
  // Full unbroken Upper Escalator Overlook Lobby (Z = -16..-2.2, matching original MW2 escalator landing at Z=-2.1!)
  box(10, Y1 - 0.35, -16, 38, Y1, -2.2, materials.upperFloor, { surf: 'concrete', tile: 3.5 });
  box(38, Y1 - 0.35, -26, 58, Y1, 34, materials.upperFloor, { surf: 'concrete', tile: 3.5 });

  // Luxury dark granite concourse runner strips bordered with thin brushed brass inlays!
  box(-48, Y1 + 0.004, -13.0, 12, Y1 + 0.011, -11.2, materials.floorGranite, { solid: false });
  box(-48, Y1 + 0.006, -13.08, 12, Y1 + 0.013, -12.98, materials.brass, { solid: false });
  box(-48, Y1 + 0.006, -11.22, 12, Y1 + 0.013, -11.12, materials.brass, { solid: false });
  box(-14.0, Y1 + 0.004, -50, -7.0, Y1 + 0.011, -16, materials.floorGranite, { solid: false });
  box(-14.1, Y1 + 0.006, -50, -13.98, Y1 + 0.013, -16, materials.brass, { solid: false });
  box(-7.02, Y1 + 0.006, -50, -6.90, Y1 + 0.013, -16, materials.brass, { solid: false });

  zones.push(
    { id: 'security', name: '安检大厅 (Security)', x0: -28, z0: -68, x1: 4, z1: -50, y: Y1 },
    { id: 'atrium', name: '中心候机厅 (Atrium)', x0: -32, z0: -50, x1: 14, z1: -30, y: Y1 },
    { id: 'bookstore', name: '书店与西休息室 (Bookstore)', x0: -52, z0: -50, x1: -32, z1: -16, y: Y1 },
    { id: 'gift-shop', name: '中心礼品店 (Gift Shop)', x0: -17, z0: -30, x1: -3, z1: -16, y: Y1 },
    { id: 'burger-town', name: '汉堡快餐与免税廊 (Burger / Shops)', x0: 14, z0: -50, x1: 38, z1: -16, y: Y1 },
    { id: 'glass-hallway', name: '玻璃登机长廊 (Glass Hall)', x0: -52, z0: -16, x1: 10, z1: -8.5, y: Y1 },
    { id: 'jetbridge', name: '玻璃廊桥 (Jetbridge)', x0: -36, z0: -8.5, x1: -26.4, z1: 7.5, y: Y1 },
    { id: 'plane', name: '停机坪客机 (Flight 627)', x0: -26.4, z0: 1.5, x1: -21.6, z1: 37.5, y: YP },
    { id: 'shed-roof', name: '维修棚屋顶 (Shed Roof)', x0: -2.5, z0: -4, x1: 9.5, z1: 6.5, y: YR },
    { id: 'tarmac', name: '停机坪 (Tarmac)', x0: -54, z0: -8.5, x1: 10, z1: 60, y: Y0 },
    { id: 'lower-checkin', name: '下层值机厅 (Lower Check-in)', x0: 10, z0: -2.2, x1: 38, z1: 34, y: Y0 },
    { id: 'east-wing', name: '东翼候机廊 (East Wing)', x0: 38, z0: -26, x1: 58, z1: 34, y: Y1 },
    { id: 'courtyard', name: '南侧出发广场 (Courtyard)', x0: 10, z0: 34, x1: 54, z1: 60, y: Y0 },
  );

  // =========================================================================
  // 3. OUTER PERIMETER WALLS, MILLWORK TRIM & CHAIN-LINK SECURITY FENCE
  // =========================================================================
  const H_UPPER = 8.6, H_ATRIUM = 11.4, H_HALL = 7.4, H_EAST = 9.2;

  wallX(-28, 4, -68, 0.6, Y1, H_UPPER, materials.wallExt, [[-22, -2, Y1 + 1.4, H_UPPER - 1.2]]);
  framedWindow('z', -68, -22, -2, Y1 + 1.4, H_UPPER - 1.2, 4.0);
  wallZ(-28, 0.6, -68, -58, Y1, H_UPPER, materials.wallExt);
  wallX(-40, -28, -58, 0.6, Y1, H_UPPER, materials.wallExt);
  wallZ(-40, 0.6, -58, -50, Y1, H_UPPER, materials.wallExt);
  wallZ(4, 0.6, -68, -50, Y1, H_UPPER, materials.wallExt);
  wallZ(-28, 0.4, -58, -50, Y1, H_UPPER, materials.wallInt, [[-56, -52, Y1, Y1 + 3.2]]);
  framePortal('x', -28, -56, -52, Y1, Y1 + 3.2, 0.25);

  wallX(-52, -40, -50, 0.6, Y1, H_UPPER, materials.wallExt);
  wallX(4, 38, -50, 0.6, Y1, H_UPPER, materials.wallExt);
  wallZ(-52, 0.6, -50, -16, Y1, H_UPPER, materials.wallExt);
  wallZ(-52, 0.6, -16, -8.5, Y1, H_HALL, materials.wallExt);
  wallZ(38, 0.6, -50, -26, Y1, H_UPPER, materials.wallExt);
  wallX(38, 58, -26, 0.6, Y1, H_EAST, materials.wallExt);
  wallZ(58, 0.6, -26, 34, Y1, H_EAST, materials.wallExt, [[-20, 28, Y1 + 1.4, H_EAST - 1.2]]);
  framedWindow('x', 58, -20, 28, Y1 + 1.4, H_EAST - 1.2, 6.0);
  // East Wing South Facade overlooking Courtyard: panoramic framed curtain wall (removes non-original SE outdoor mega-stairs!)
  wallX(38, 58, 34, 0.6, Y1, H_EAST, materials.wallExt, [[40.5, 55.5, Y1 + 1.0, H_EAST - 1.2]]);
  framedWindow('z', 34, 40.5, 55.5, Y1 + 1.0, H_EAST - 1.2, 3.75);

  // Tarmac & Courtyard Perimeter Concrete Blast Walls + Native Chain-Link Security Fence Top!
  wallZ(-54, 0.8, -10, 62, Y0, 3.0, materials.wallExt, [], { tile: 5 });
  wallX(-54, 56, 62, 0.8, Y0, 3.0, materials.wallExt, [], { tile: 5 });
  wallZ(56, 0.8, 34, 62, Y0, 3.0, materials.wallExt, [], { tile: 5 });
  // Invisible upper collision above 3.0..4.2 + crisp ghWireFence chain-link mesh + steel fence posts!
  addCollider([-54.4, 3.0, -10], [-53.6, 4.4, 62], { noRay: true });
  addCollider([-54, 3.0, 61.6], [56, 4.4, 62.4], { noRay: true });
  addCollider([55.6, 3.0, 34], [56.4, 4.4, 62], { noRay: true });
  const fencePanel = (x0, y0, z0, x1, y1, z1) => {
    const w = Math.hypot(x1 - x0, z1 - z0), h = y1 - y0;
    const g = new THREE.PlaneGeometry(w, h);
    if (Math.abs(x1 - x0) < 0.01) g.rotateY(Math.PI / 2);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    addGeo(g, materials.wireFence, { worldUV: false });
  };
  fencePanel(-54, 3.0, -10, -54, 4.4, 62);
  fencePanel(-54, 3.0, 62, 56, 4.4, 62);
  fencePanel(56, 3.0, 34, 56, 4.4, 62);
  for (let pz = -6; pz <= 60; pz += 6) cyl(-54, 3.7, pz, 0.06, 0.06, 1.5, 'y', materials.steel, 6);
  for (let px = -50; px <= 54; px += 6) cyl(px, 3.7, 62, 0.06, 0.06, 1.5, 'y', materials.steel, 6);
  for (let pz = 36; pz <= 60; pz += 6) cyl(56, 3.7, pz, 0.06, 0.06, 1.5, 'y', materials.steel, 6);
  box(-54.4, Y0, -10.5, -51.7, H_HALL, -8.3, materials.wallExt);
  box(55.6, Y0, 33.5, 58.4, H_EAST, 34.5, materials.wallExt);

  // =========================================================================
  // 4. AUTHENTIC MW2 INTERIOR ARCHITECTURE: OPEN SECURITY, OPEN BURGER BAY,
  //    SOLID CORE + CENTRAL GIFT SHOP + BOOKSTORE + SLEEK GLASS HALLWAY!
  // =========================================================================

  // --- A. OPEN-CONCOURSE SECURITY CHECKPOINT (No solid wall boxing Security off from Atrium!) ---
  // Overhead architectural transom header ONLY (Y1+3.6..H_UPPER) carrying the iconic GATES A1-A8 neon signage!
  box(-28.0, Y1 + 3.6, -50.45, 4.0, H_UPPER, -49.95, materials.wallInt);
  box(-28.0, Y1 + 3.52, -50.52, 4.0, Y1 + 3.66, -49.88, materials.brass, { solid: false });
  // Slim flanking architectural piers framing the open Metal Detector threshold
  addCladColumn(-27.6, Y1, -50.2, H_UPPER, 0.45, false);
  addCladColumn(3.6, Y1, -50.2, H_UPPER, 0.45, false);
  // NW Security Side Office south portal into West VIP Lounge ([-37.5, -32.6])
  wallX(-40, -28, -50.2, 0.45, Y1, H_UPPER, materials.wallInt, [[-37.5, -32.6, Y1, Y1 + 3.2]]);
  framePortal('z', -50.2, -37.5, -32.6, Y1, Y1 + 3.2, 0.28);
  signPanel(-17.5, Y1 + 3.7, -50.56, -5.5, Y1 + 4.85, -50.46, materials.signGates);
  signPanel(-17.5, Y1 + 3.7, -49.94, -5.5, Y1 + 4.85, -49.84, materials.signGates);
  props.addSecurityCheckpoint(Y1);
  props.addBrassChandelier(-12, H_UPPER, -59, { radius: 2.0, drop: 1.4, bulbs: 8 });
  ceilingFixture(-24, H_UPPER, -63, -2, -62.4, false);
  ceilingFixture(-24, H_UPPER, -55, -2, -54.4, false);
  // Security Hall Solstice dressing: twin trash bins, self-check-in kiosks, desk lamps, vases & carry-ons
  props.addTrashBin(-26.1, Y1, -51.4, { dual: true, axis: 'x' });
  props.addTrashBin(2.1, Y1, -51.4, { dual: true, axis: 'x' });
  props.addTrashBin(-29.2, Y1, -51.4, { dual: false });
  props.addSelfCheckinKiosk(-26.2, Y1, -66.6, 0);
  props.addSelfCheckinKiosk(2.2, Y1, -66.6, 0);
  props.addTableLamp(-14.6, Y1 + 1.16, -63.8);
  props.addTableLamp(-9.4, Y1 + 1.16, -63.8);
  props.addVase(-18.0, Y1 + 1.16, -63.8, { scale: 0.9, variant: 0 });
  props.addVase(-6.0, Y1 + 1.16, -63.8, { scale: 0.9, variant: 1 });
  props.addSuitcase(-17.6, Y1, -57.2, 0.35, 2);
  props.addSuitcase(-9.4, Y1, -57.8, -0.4, 0);

  // --- B. MAIN ATRIUM (Wide Open to Security North, West Lounge Left, and Burger Bay Right!) ---
  props.addAtriumPavilion(Y1);
  // Atrium Info Pavilion countertop props (dual POS info terminals, brass table lamps, porcelain vases & brochures)
  props.addPosRegister(-14.3, Y1 + 1.16, -35.5, -Math.PI / 2);
  props.addPosRegister(-8.7, Y1 + 1.16, -35.5, Math.PI / 2);
  props.addTableLamp(-14.8, Y1 + 1.16, -37.8);
  props.addTableLamp(-8.2, Y1 + 1.16, -33.2);
  props.addVase(-11.5, Y1 + 1.16, -37.8, { scale: 1.05, variant: 0 });
  props.addVase(-11.5, Y1 + 1.16, -33.2, { scale: 1.05, variant: 1 });
  props.addCoffeeTableCluster(-13.8, Y1 + 1.16, -33.2, 0.2);
  props.addCoffeeTableCluster(-9.2, Y1 + 1.16, -37.8, -0.2);
  for (const px of [-30, -16, -2, 12]) {
    for (const pz of [-46, -32]) addCladColumn(px, Y1, pz, H_ATRIUM, 0.50, true);
  }
  // Twin Signature Solstice 3-Tier Brass & Crystal Chandeliers hanging in the grand sunlit Atrium!
  props.addBrassChandelier(-18, H_ATRIUM, -38, { radius: 2.7, drop: 3.0, bulbs: 12 });
  props.addBrassChandelier(-4, H_ATRIUM, -38, { radius: 2.7, drop: 3.0, bulbs: 12 });
  // Linked airport bench seating over Solstice woven geometric accent rugs + warm floor lamps!
  box(-26.8, Y1 + 0.006, -44.2, -19.2, Y1 + 0.022, -39.8, materials.rugLuxury, { solid: false, worldUV: false });
  box(-2.3, Y1 + 0.006, -44.2, 6.3, Y1 + 0.022, -39.8, materials.rugLuxury, { solid: false, worldUV: false });
  props.addAirportBenchRow(-26, Y1, -42.8, -20, -41.3);
  props.addAirportBenchRow(-1.5, Y1, -42.8, 5.5, -41.3);
  props.addFloorLamp(-16.2, Y1, -38.0);
  props.addFloorLamp(-6.8, Y1, -38.0);
  props.addFloorLamp(-16.2, Y1, -33.0);
  props.addFloorLamp(-6.8, Y1, -33.0);
  // Atrium lived-in details: Solstice brass luggage carts, twin airport trash bins, suitcases & self-check-in kiosks!
  props.addLuggageCart(-27.8, Y1, -41.8, 0.28, { solid: true });
  props.addLuggageCart(11.3, Y1, -43.2, -0.35, { solid: true });
  props.addTrashBin(-29.2, Y1, -33.4, { dual: true, axis: 'z' });
  props.addTrashBin(11.2, Y1, -33.4, { dual: true, axis: 'z' });
  props.addTrashBin(-16.9, Y1, -46.0, { dual: false });
  props.addSelfCheckinKiosk(6.8, Y1, -49.1, 0);
  props.addSelfCheckinKiosk(8.0, Y1, -49.1, 0);
  props.addSuitcase(-19.2, Y1, -42.0, 0.22, 2);
  props.addSuitcase(6.3, Y1, -42.1, -0.3, 1);
  // Lush 24-Frond Palms framing the open Atrium corners!
  props.addPalmPlanter(-28.2, Y1, -47.2, { height: 3.4, roundPot: true });
  props.addPalmPlanter(9.5, Y1, -47.2, { height: 3.4, roundPot: true });

  // --- C. AUTHENTIC MW2 WEST VIP LOUNGE (Z=-50..-30) & BOOKSTORE ROOM (X=-52..-41, Z=-30..-16) ---
  // North half (Z=-50..-30) is WIDE OPEN to Main Atrium (matches original MW2 open west concourse!)
  // Fluted walnut architectural feature wall lining the West perimeter!
  box(-51.68, Y1, -49.5, -51.62, H_UPPER - 0.4, -16.5, materials.wallWoodPanel, { solid: false });
  // West VIP Lounge Seating Pod & North Bookcases (Z = -50..-30)
  box(-48.5, Y1, -46.5, -39.5, Y1 + 1.85, -45.5, materials.bookshelf, { tile: 2 });
  box(-48.56, Y1 + 1.85, -46.56, -39.44, Y1 + 1.94, -45.44, materials.walnut, { solid: false });
  props.addVase(-47.4, Y1 + 1.94, -46.0, { scale: 0.9, variant: 0 });
  props.addVase(-40.6, Y1 + 1.94, -46.0, { scale: 0.9, variant: 1 });
  props.addLoungeSofa(-46.5, Y1, -40.5, -39.5, -39.2, { faceSouth: true, withRug: true, withTable: true });
  props.addLoungeSofa(-46.5, Y1, -35.5, -39.5, -34.2, { faceSouth: false });
  props.addCoffeeTableCluster(-43.0, Y1 + 0.48, -38.05, 0.15);
  props.addTrashBin(-50.6, Y1, -44.0, { dual: true, axis: 'z' });
  props.addSuitcase(-38.5, Y1, -39.8, 0.45, 0);
  props.addFloorLamp(-47.3, Y1, -39.8);
  props.addFloorLamp(-38.7, Y1, -34.8);
  props.addPalmPlanter(-49.5, Y1, -37.5, { w: 1.5, d: 1.5, height: 2.9, roundPot: true });
  props.addBrassChandelier(-42.5, H_UPPER, -37.5, { radius: 1.8, drop: 1.6, bulbs: 8 });
  props.addFramedArt(-51.56, Y1 + 2.4, -37.5, 'x', 2, 2.2, 3.0);

  // Enclosed Iconic MW2 Bookstore Room (X = -52..-41, Z = -30..-12) extending neatly to the SW corner!
  wallX(-52, -41, -30.0, 0.40, Y1, H_UPPER, materials.wallInt, [[-49.2, -43.4, Y1, Y1 + 3.4]]);
  framePortal('z', -30.0, -49.2, -43.4, Y1, Y1 + 3.4, 0.24);
  signPanel(-49.5, Y1 + 3.55, -30.28, -43.1, Y1 + 4.65, -30.20, materials.signBooks);
  // East wall of Bookstore with doorway [-26.8..-21.2] + shatterable bookstore display window [-20.4..-16.8]!
  wallZ(-41.0, 0.40, -30.0, -16.0, Y1, H_UPPER, materials.wallInt, [
    [-26.8, -21.2, Y1, Y1 + 3.4],
    [-20.4, -16.8, Y1 + 0.90, Y1 + 3.20],
  ]);
  framePortal('x', -41.0, -26.8, -21.2, Y1, Y1 + 3.4, 0.24);
  framedWindow('x', -41.0, -20.4, -16.8, Y1 + 0.90, Y1 + 3.20, 1.8, { breakable: true, cell: 0.30 });
  // Partition wall closing off SW corner behind Bookstore so only a crisp doorway (-12..-8.8) opens into Jetbridge vestibule!
  wallZ(-41.0, 0.40, -16.0, -8.5, Y1, H_HALL, materials.wallInt, [[-12.2, -9.0, Y1, Y1 + 3.3]]);
  framePortal('x', -41.0, -12.2, -9.0, Y1, Y1 + 3.3, 0.24);
  wallX(-52, -41, -16.0, 0.45, Y1, H_HALL, materials.wallInt, [[-48.6, -43.4, Y1, Y1 + 3.4]]);
  framePortal('z', -16.0, -48.6, -43.4, Y1, Y1 + 3.4, 0.26);
  // Bookstore interior bookshelves, backlit cashier counter + Solstice tabletop storytelling!
  box(-50.4, Y1, -26.2, -46.2, Y1 + 1.55, -25.3, materials.bookshelf, { tile: 2 });
  box(-50.46, Y1 + 1.55, -26.26, -46.14, Y1 + 1.64, -25.24, materials.walnut, { solid: false });
  props.addVase(-49.6, Y1 + 1.64, -25.75, { scale: 0.8, variant: 0 });
  props.addGiftBoxes(-47.2, Y1 + 1.64, -25.75, 0.2);
  addCollider([-50.4, Y1, -21.2], [-46.2, Y1 + 1.12, -20.1], { surf: 'wood' });
  box(-50.4, Y1, -21.2, -46.2, Y1 + 0.14, -20.1, materials.brass, { solid: false });
  box(-50.4, Y1 + 0.14, -21.2, -46.2, Y1 + 1.00, -20.1, materials.onyxGlow, { solid: false });
  box(-50.46, Y1 + 1.00, -21.26, -46.14, Y1 + 1.14, -20.04, materials.walnut, { solid: false });
  props.addPosRegister(-49.2, Y1 + 1.14, -20.65, 0);
  props.addTableLamp(-46.8, Y1 + 1.14, -20.65);
  props.addCoffeeTableCluster(-47.9, Y1 + 1.14, -20.65, -0.15);
  props.addTrashBin(-42.0, Y1, -28.8, { dual: false });
  props.addTrashBin(-50.6, Y1, -14.8, { dual: false });
  ceilingFixture(-49, H_UPPER, -23.5, -43, -22.9, false);

  // Jetbridge Approach Corridor (X = -41..-29, Z = -30..-16) with iconic MW2 center Magazine/Kiosk Island!
  addCollider([-36.4, Y1, -25.0], [-33.2, Y1 + 1.25, -20.2], { surf: 'wood' });
  box(-36.4, Y1, -25.0, -33.2, Y1 + 0.14, -20.2, materials.brass, { solid: false });
  box(-36.4, Y1 + 0.14, -25.0, -33.2, Y1 + 1.12, -20.2, materials.onyxGlow, { solid: false });
  box(-36.46, Y1 + 1.12, -25.06, -33.14, Y1 + 1.26, -20.14, materials.walnut, { solid: false });
  props.addPosRegister(-34.8, Y1 + 1.26, -24.1, Math.PI);
  props.addTableLamp(-34.8, Y1 + 1.26, -21.0);
  props.addGiftBoxes(-35.6, Y1 + 1.26, -22.4, 0.4);
  props.addCoffeeTableCluster(-34.0, Y1 + 1.26, -22.5, -0.3);
  props.addVendingMachine(-29.7, Y1, -22.6, -Math.PI / 2, { solid: true });
  props.addTrashBin(-29.6, Y1, -20.8, { dual: false });
  // Overhead arch beam marking transition from Jetbridge Approach Corridor into Jetbridge Vestibule (Z = -16)
  box(-41.0, Y1 + 3.6, -16.22, -28.0, H_HALL, -15.78, materials.wallInt);
  framePortal('z', -16.0, -40.8, -28.2, Y1, Y1 + 3.6, 0.26);

  // --- C2. ICONIC MW2 SOLID WEST CORE BLOCK (X = -29..-17, Z = -28..-16) ---
  // Blocks cross-map Atrium->Jetbridge sniping & forms the enclosed NW back wall of the Glass Hallway Tube!
  box(-29.0, Y1, -28.0, -17.0, H_ATRIUM, -16.0, materials.wallInt);
  box(-28.6, Y1, -28.06, -17.4, Y1 + 4.2, -27.98, materials.wallWoodPanel, { solid: false });
  box(-29.06, Y1, -28.06, -16.94, Y1 + 0.22, -15.94, materials.brass, { solid: false });
  box(-29.06, Y1 + 4.16, -28.06, -16.94, Y1 + 4.28, -27.92, materials.brass, { solid: false });
  box(-27.7, Y1, -15.98, -17.3, Y1 + 3.55, -15.92, materials.wallWoodPanel, { solid: false });
  box(-27.75, Y1 + 3.52, -16.02, -17.25, Y1 + 3.62, -15.90, materials.brass, { solid: false });
  props.addFramedArt(-23.0, Y1 + 2.3, -28.10, 'z', 1, 2.8, 2.4);
  signPanel(-26.2, Y1 + 3.05, -15.94, -19.2, Y1 + 3.80, -15.86, materials.signGates);

  // --- C3. ICONIC MW2 CENTRAL DUTY-FREE / GIFT SHOP (X = -17..-3, Z = -30..-16) ---
  // ONLY north entrance into the enclosed Glass Hallway Tube! North door from Atrium, South door into Tube!
  // Includes flanking shatterable boutique storefront windows + rich Solstice duty-free interior shelves & vitrines!
  wallX(-17.0, -3.0, -30.0, 0.40, Y1, H_ATRIUM, materials.wallInt, [
    [-15.8, -14.5, Y1 + 0.90, Y1 + 3.25],
    [-14.2, -5.8, Y1, Y1 + 3.5],
    [-5.5, -4.2, Y1 + 0.90, Y1 + 3.25],
  ]);
  framePortal('z', -30.0, -14.2, -5.8, Y1, Y1 + 3.5, 0.24);
  framedWindow('z', -30.0, -15.8, -14.5, Y1 + 0.90, Y1 + 3.25, 1.5, { breakable: true, cell: 0.28 });
  framedWindow('z', -30.0, -5.5, -4.2, Y1 + 0.90, Y1 + 3.25, 1.5, { breakable: true, cell: 0.28 });
  // Enclosed south boutique wall with tight 4.4m doorway (ENTRANCE #1) + flanking breakable boutique glass windows!
  wallX(-17.0, -3.0, -16.0, 0.45, Y1, H_HALL, materials.wallInt, [
    [-15.8, -12.6, Y1 + 0.90, Y1 + 3.20],
    [-12.2, -7.8, Y1, Y1 + 3.4],
    [-7.4, -4.2, Y1 + 0.90, Y1 + 3.20],
  ]);
  framePortal('z', -16.0, -12.2, -7.8, Y1, Y1 + 3.4, 0.26);
  framedWindow('z', -16.0, -15.8, -12.6, Y1 + 0.90, Y1 + 3.20, 1.6, { breakable: true, cell: 0.30 });
  framedWindow('z', -16.0, -7.4, -4.2, Y1 + 0.90, Y1 + 3.20, 1.6, { breakable: true, cell: 0.30 });
  // Central backlit onyx cosmetics display counter inside Gift Shop
  addCollider([-13.2, Y1, -24.2], [-6.8, Y1 + 1.12, -22.2], { surf: 'wood' });
  box(-13.2, Y1, -24.2, -6.8, Y1 + 0.14, -22.2, materials.brass, { solid: false });
  box(-13.2, Y1 + 0.14, -24.2, -6.8, Y1 + 1.00, -22.2, materials.onyxGlow, { solid: false });
  box(-13.26, Y1 + 1.00, -24.26, -6.74, Y1 + 1.14, -22.14, materials.walnut, { solid: false });
  props.addBrassChandelier(-10.0, H_ATRIUM, -23.0, { radius: 1.9, drop: 2.8, bulbs: 8 });
  props.addGiftShopInterior(Y1, addDestructiblePane);

  // --- C4. ICONIC MW2 SOLID EAST CORE BLOCK (X = -3..+14, Z = -28.5..-16) ---
  // Seals the entire North-East flank of the Glass Hallway Tube (just like original MW2!) so the Tube is
  // truly enclosed, while leaving the Hall of Shops crossover doorway (X=14, Z=-34.2..-29.2) 100% wide open!
  box(-3.0, Y1, -28.5, 14.0, H_ATRIUM, -16.0, materials.wallInt);
  box(-2.6, Y1, -28.56, 13.6, Y1 + 4.2, -28.48, materials.wallWoodPanel, { solid: false });
  box(-3.06, Y1, -28.56, 14.06, Y1 + 0.22, -15.94, materials.brass, { solid: false });
  box(-3.06, Y1 + 4.16, -28.56, 14.06, Y1 + 4.28, -28.42, materials.brass, { solid: false });
  box(-2.6, Y1, -15.98, 9.6, Y1 + 3.55, -15.92, materials.wallWoodPanel, { solid: false });
  box(-2.65, Y1 + 3.52, -16.02, 9.65, Y1 + 3.62, -15.90, materials.brass, { solid: false });
  props.addFramedArt(5.5, Y1 + 2.3, -28.60, 'z', 2, 2.8, 2.4);
  props.addFramedArt(3.5, Y1 + 2.2, -15.88, 'z', 1, 2.6, 2.2);

  // --- D. OPEN NE BURGER BAY (Z=-50..-35) & ICONIC HALL OF SHOPS WITH CROSS COUNTER (Z=-35..-16) ---
  // North half (Z=-50..-35) is WIDE OPEN to Main Atrium — classic MW2 sightline from Security straight into Burger Bay!
  // South half (Z=-35..-16) has the Hall of Shops west partition wall with crossover doorway [-34.2, -29.2]!
  wallZ(14, 0.45, -35.0, -28.5, Y1, H_UPPER, materials.wallInt, [[-34.2, -29.2, Y1, Y1 + 3.4]]);
  framePortal('x', 14, -34.2, -29.2, Y1, Y1 + 3.4, 0.26);
  // Hall of Shops South Concourse Portal Wall (Z = -16) facing directly onto Upper Escalator Overlook!
  wallX(14, 38, -16.0, 0.45, Y1, H_UPPER, materials.wallInt, [
    [16.5, 24.5, Y1, Y1 + 3.8],
    [27.5, 35.5, Y1, Y1 + 3.8],
  ]);
  framePortal('z', -16.0, 16.5, 24.5, Y1, Y1 + 3.8, 0.28);
  framePortal('z', -16.0, 27.5, 35.5, Y1, Y1 + 3.8, 0.28);
  props.addBurgerBay(Y1, H_UPPER);
  // Extra Burger Bay counter register, condiment bottles & food-court trash bins
  props.addPosRegister(27.6, Y1 + 1.16, -45.95, 0);
  props.addTrashBin(36.5, Y1, -44.2, { dual: true, axis: 'z' });
  props.addTrashBin(15.2, Y1, -42.5, { dual: false });
  // Iconic MW2 Hall of Shops Cross-Shaped (+) Boutique Display Island (centered at X=26, Z=-26)!
  addCollider([23.0, Y1, -26.8], [29.0, Y1 + 1.16, -25.2], { surf: 'wood' });
  addCollider([25.2, Y1, -29.0], [26.8, Y1 + 1.16, -23.0], { surf: 'wood' });
  box(23.0, Y1, -26.8, 29.0, Y1 + 0.14, -25.2, materials.brass, { solid: false });
  box(23.0, Y1 + 0.14, -26.8, 29.0, Y1 + 1.02, -25.2, materials.onyxGlow, { solid: false });
  box(22.94, Y1 + 1.02, -26.86, 29.06, Y1 + 1.16, -25.14, materials.walnut, { solid: false });
  box(25.2, Y1, -29.0, 26.8, Y1 + 0.14, -23.0, materials.brass, { solid: false });
  box(25.2, Y1 + 0.14, -29.0, 26.8, Y1 + 1.02, -23.0, materials.onyxGlow, { solid: false });
  box(25.14, Y1 + 1.02, -29.06, 26.86, Y1 + 1.16, -22.94, materials.walnut, { solid: false });
  props.addHallOfShopsDressing(Y1);
  props.addPalmPlanter(35.8, Y1, -18.5, { w: 1.5, d: 1.5, height: 2.6 });
  ceilingFixture(18, H_UPPER, -42, 34, -41.4, false);
  ceilingFixture(18, H_UPPER, -26.3, 34, -25.7, false);

  // --- E. ENCLOSED AUTHENTIC MW2 GLASS HALLWAY TUBE ("THE TUBE": X=-28..+10, Z=-16..-8.5) ---
  // Strictly enclosed on ALL 4 SIDES with ONLY 3 iconic entrances:
  //   1) Gift Shop doorway (North, X=-12.2..-7.8, Z=-16.0)
  //   2) Jetbridge / Plane vestibule doorway (West bulkhead wall X=-28.0, Z=-14.0..-10.6)
  //   3) Escalator Overlook Hall doorway (East bulkhead wall X=+10.0, Z=-14.1..-10.5)
  wallZ(-28.0, 0.45, -16.0, -8.5, Y1, H_HALL, materials.wallInt, [[-14.0, -10.6, Y1, Y1 + 3.4]]);
  framePortal('x', -28.0, -14.0, -10.6, Y1, Y1 + 3.4, 0.28);
  wallZ(10.0, 0.45, -16.0, -8.5, Y1, H_HALL, materials.wallInt, [[-14.1, -10.5, Y1, Y1 + 3.4]]);
  framePortal('x', 10.0, -14.1, -10.5, Y1, Y1 + 3.4, 0.28);
  // Compact Gate A1 & A2 Backlit Boarding Podiums tucked neatly along North wall of the Tube
  for (const [gx0, gx1] of [[-25.5, -20.0], [1.0, 6.2]]) {
    addCollider([gx0, Y1, -15.5], [gx1, Y1 + 1.15, -14.3], { surf: 'metal' });
    box(gx0, Y1, -15.5, gx1, Y1 + 1.02, -14.3, materials.coverBlue, { solid: false });
    box(gx0 + 0.3, Y1 + 0.18, -14.32, gx1 - 0.3, Y1 + 0.88, -14.26, materials.onyxGlow, { solid: false });
    box(gx0 - 0.06, Y1 + 1.02, -15.56, gx1 + 0.06, Y1 + 1.16, -14.24, materials.walnut, { solid: false });
    props.addPosRegister((gx0 + gx1) / 2 - 0.7, Y1 + 1.16, -14.9, 0);
    props.addTableLamp(gx1 - 0.55, Y1 + 1.16, -14.9);
  }
  props.addAirportBenchRow(-48.5, Y1, -10.8, -43.5, -9.6);
  props.addAirportBenchRow(-22.5, Y1, -10.8, -16.5, -9.6);
  props.addAirportBenchRow(-1.5, Y1, -10.8, 4.5, -9.6);
  // Glass Hallway lived-in details: sleek airport trash bins & traveler suitcases tucked neatly by benches/podiums!
  props.addTrashBin(-26.5, Y1, -14.9, { dual: true, axis: 'x' });
  props.addTrashBin(-15.5, Y1, -10.1, { dual: false });
  props.addTrashBin(7.3, Y1, -14.9, { dual: true, axis: 'x' });
  props.addTrashBin(-37.2, Y1, -10.1, { dual: false });
  props.addSuitcase(-23.5, Y1, -10.2, 0.25, 2);
  props.addSuitcase(5.3, Y1, -10.2, -0.35, 0);
  props.addStanchionRun(-26.0, -13.9, -19.6, -13.9, Y1, 3);
  props.addStanchionRun(0.6, -13.9, 6.6, -13.9, Y1, 3);
  // Split ceiling light troffers cleanly on each side of the West Bulkhead (X=-28) so zero mesh clips the header
  ceilingFixture(-48, H_HALL, -12.6, -28.8, -12.0);
  ceilingFixture(-27.2, H_HALL, -12.6, 9.2, -12.0);
  for (let bx = -48; bx <= 6; bx += 6) {
    box(bx - 0.14, H_HALL - 0.28, -15.9, bx + 0.14, H_HALL, -8.55, materials.walnut, { solid: false });
    box(bx - 0.16, H_HALL - 0.32, -15.9, bx + 0.16, H_HALL - 0.27, -8.55, materials.brass, { solid: false });
  }
  // Structural concrete piers under the Glass Hallway south edge (Z = -8.8)
  for (const sx of [-48.5, -40.5, -28, -18, -9]) {
    box(sx - 0.45, Y0, -9.2, sx + 0.45, Y1 - 0.32, -8.3, materials.wallExt);
    box(sx - 0.50, Y0, -9.25, sx + 0.50, 0.35, -8.25, materials.darkMetal, { solid: false });
  }

  // 100% ENCLOSED Glass Hallway South Curtain Wall (Z = -8.5):
  // ONLY the Jetbridge Boarding Portal [-36..-31] breaks the south wall; from X=-27.6 all the way to X=+9.5
  // is ONE continuous unbroken panoramic glass curtain wall framed cleanly between the West (-28) & East (+10) bulkheads!
  wallX(-52, 10, -8.5, 0.35, Y1, H_HALL, materials.wallExt, [
    [-36, -31, Y1, Y1 + 3.3],
    [-50.5, -36, Y1 + 0.85, H_HALL - 0.55],
    [-30.8, -28.4, Y1 + 0.85, H_HALL - 0.55],
    [-27.6, 9.5, Y1 + 0.85, H_HALL - 0.55],
  ]);
  framePortal('z', -8.5, -36, -31, Y1, Y1 + 3.3, 0.24);
  for (const [gx0, gx1] of [[-50.5, -36], [-30.8, -28.4], [-27.6, 9.5]]) {
    framedWindow('z', -8.5, gx0, gx1, Y1 + 0.85, H_HALL - 0.55, 3.7);
    if (gx1 - gx0 > 30) {
      for (const sx of [-24, -14, -4, 4]) shafts.push({ pos: [sx, H_HALL - 1.0, -8.7], width: 5.2, length: 12, axis: 'x' });
    } else if (gx1 - gx0 > 8) {
      shafts.push({ pos: [gx0 + 4.5, H_HALL - 1.0, -8.7], width: 4.8, length: 12, axis: 'x' });
      shafts.push({ pos: [gx1 - 4.5, H_HALL - 1.0, -8.7], width: 4.8, length: 12, axis: 'x' });
    }
  }

  // --- F. L-SHAPED GLASS JETBRIDGE (Extends cleanly from Z=-8.5 across apron -> L-turn into Flight 627 L1 Door!) ---
  box(-36, Y1 - 0.3, -8.5, -31, Y1, 7.5, materials.lowerFloor, { surf: 'metal' });
  box(-31, Y1 - 0.3, 3.5, -26.2, Y1, 7.5, materials.lowerFloor, { surf: 'metal' });
  box(-36.2, Y1 + 3.1, -8.5, -30.8, Y1 + 3.4, 7.7, materials.corrugated, { surf: 'metal' });
  box(-31, Y1 + 3.1, 3.3, -26.2, Y1 + 3.4, 7.7, materials.corrugated, { surf: 'metal' });
  ceilingFixture(-33.8, Y1 + 3.1, -7.2, -33.2, 6.2);
  // Hydraulic Support Pier + Dual Tires
  box(-34.2, 0.9, 4.8, -32.8, Y1 - 0.3, 6.2, materials.steel);
  cyl(-34.3, 0.55, 5.5, 0.55, 0.55, 0.42, 'x', materials.tire);
  cyl(-32.7, 0.55, 5.5, 0.55, 0.55, 0.42, 'x', materials.tire);
  addCollider([-34.5, Y0, 4.8], [-32.5, 0.9, 6.2], { surf: 'metal' });
  // Hollow ribbed accordion rubber collar mated cleanly around Plane doorway
  box(-26.95, Y1 - 0.15, 3.55, -26.45, Y1 + 3.1, 4.02, materials.darkMetal, { solid: false });
  box(-26.95, Y1 - 0.15, 7.18, -26.45, Y1 + 3.1, 7.55, materials.darkMetal, { solid: false });
  box(-26.95, Y1 + 2.68, 3.55, -26.45, Y1 + 3.15, 7.55, materials.darkMetal, { solid: false });
  // West wall of Jetbridge split cleanly at Z = [0.8..3.4] for the iconic MW2 Side Stairway landing doorway!
  // All Jetbridge glass bays are shatterable Solstice-grade destructible glass framed between the steel ribs!
  box(-36.2, Y1, -8.5, -35.85, Y1 + 0.9, 0.8, materials.corrugated);
  for (const [za, zb] of [[-8.4, -6.1], [-5.9, -3.1], [-2.9, 0.7]]) {
    addDestructiblePane({ axis: 'x', pos: -36.02, a0: za, a1: zb, y0: Y1 + 0.92, y1: Y1 + 3.08, support: 'frame', cell: 0.34 });
  }
  framePortal('x', -36.0, 0.8, 3.4, Y1, Y1 + 3.05, 0.22);
  box(-36.2, Y1, 3.4, -35.85, Y1 + 0.9, 7.5, materials.corrugated);
  for (const [za, zb] of [[3.5, 5.9], [6.1, 7.4]]) {
    addDestructiblePane({ axis: 'x', pos: -36.02, a0: za, a1: zb, y0: Y1 + 0.92, y1: Y1 + 3.08, support: 'frame', cell: 0.34 });
  }
  box(-31.15, Y1, -8.5, -30.8, Y1 + 0.9, 3.5, materials.corrugated);
  for (const [za, zb] of [[-8.4, -6.1], [-5.9, -3.1], [-2.9, 0.7], [0.9, 3.4]]) {
    addDestructiblePane({ axis: 'x', pos: -30.98, a0: za, a1: zb, y0: Y1 + 0.92, y1: Y1 + 3.08, support: 'frame', cell: 0.34 });
  }
  box(-36.2, Y1, 7.35, -26.4, Y1 + 0.9, 7.7, materials.corrugated);
  for (const [xa, xb] of [[-35.85, -32.8], [-32.6, -29.6], [-29.4, -26.6]]) {
    addDestructiblePane({ axis: 'z', pos: 7.52, a0: xa, a1: xb, y0: Y1 + 0.92, y1: Y1 + 3.08, support: 'frame', cell: 0.34 });
  }
  box(-31, Y1, 3.3, -26.4, Y1 + 0.9, 3.65, materials.corrugated);
  for (const [xa, xb] of [[-30.85, -28.8], [-28.6, -26.6]]) {
    addDestructiblePane({ axis: 'z', pos: 3.48, a0: xa, a1: xb, y0: Y1 + 0.92, y1: Y1 + 3.08, support: 'frame', cell: 0.34 });
  }
  for (const rz of [-6, -3, 0.8, 3.4, 6]) {
    box(-36.26, Y1, rz - 0.1, -35.78, Y1 + 3.2, rz + 0.1, materials.steel, { solid: false });
    if (rz <= 3) box(-31.22, Y1, rz - 0.1, -30.74, Y1 + 3.2, rz + 0.1, materials.steel, { solid: false });
  }

  // --- G. MUSEUM-GRADE WALKABLE AIRLINER ("SOLSTICE AIR · FLIGHT 627") ---
  const PX = -24.0;
  props.addSculptedAirliner(PX, YP, Y0);

  // --- H. AUTHENTIC WALKABLE 2ND-FLOOR MAINTENANCE OFFICE, UPPER CATWALK & CLIMBABLE SHED ROOF ---
  // Ground-level concrete/steel piers keeping tarmac pass-through open beneath Shed
  box(-2.5, Y0, -4.0, -1.6, Y1, -2.2, materials.wallExt);
  box(-2.5, Y0, 4.8, -1.6, Y1, 6.5, materials.wallExt);
  box(8.6, Y0, -4.0, 9.5, Y1, -2.2, materials.wallExt);
  box(8.6, Y0, 4.8, 9.5, Y1, 6.5, materials.wallExt);
  // Continuous 2nd-floor slab (Y = 3.2) spanning Upper Catwalk (Z=-8.5..-3.8, linking Escalator Overlook side door -> Maintenance Office & Shed Roof stair!)
  box(-2.5, Y1 - 0.3, -8.5, 10.0, Y1, 6.5, materials.lowerFloor, { surf: 'concrete', tile: 3.5 });
  // Walkable 2nd-floor Maintenance Office enclosure (X=-2.5..6.3, Z=-3.8..6.5, interior height 2.35m!)
  wallZ(-2.5, 0.30, -3.8, 6.5, Y1, YR - 0.25, materials.corrugated, [
    [0.8, 3.4, Y1, YR - 0.30],
    [-3.1, -0.1, Y1 + 0.95, YR - 0.45],
  ]);
  framePortal('x', -2.5, 0.8, 3.4, Y1, YR - 0.30, 0.20);
  framedWindow('x', -2.5, -3.1, -0.1, Y1 + 0.95, YR - 0.45, 1.5);
  wallX(-2.5, 6.3, -3.8, 0.30, Y1, YR - 0.25, materials.corrugated, [[-1.2, 2.6, Y1, YR - 0.30]]);
  framePortal('z', -3.8, -1.2, 2.6, Y1, YR - 0.30, 0.20);
  wallX(-2.5, 6.3, 6.5, 0.30, Y1, YR - 0.25, materials.corrugated, [[-1.2, 4.8, Y1 + 0.95, YR - 0.45]]);
  framedWindow('z', 6.5, -1.2, 4.8, Y1 + 0.95, YR - 0.45, 2.0);
  wallZ(6.3, 0.30, -3.8, 6.5, Y1, YR - 0.25, materials.corrugated);
  wallZ(9.45, 0.28, 3.5, 6.5, Y1, YR - 0.25, materials.corrugated);
  wallX(6.3, 9.5, 6.5, 0.28, Y1, YR - 0.25, materials.corrugated);
  // Maintenance Office interior workbench, diagnostic monitor, coffee mug, lamp & trash bin
  box(4.3, Y1, 1.6, 6.0, Y1 + 1.05, 4.8, materials.steel);
  box(4.25, Y1 + 1.05, 1.55, 6.05, Y1 + 1.13, 4.85, materials.walnut, { solid: false });
  props.addPosRegister(5.1, Y1 + 1.13, 3.4, -Math.PI / 2);
  props.addTableLamp(5.1, Y1 + 1.13, 2.0);
  props.addTrashBin(5.4, Y1, 0.6, { dual: false });
  ceilingFixture(-1.0, YR - 0.25, -1.2, 4.2, -0.7);
  // Frameless shatterable Solstice glass guardrail along West edge of Upper Catwalk (X=-2.5, Z=-8.5..-3.8)
  box(-2.62, Y1, -8.5, -2.38, Y1 + 0.35, -3.8, materials.steel);
  addDestructiblePane({ axis: 'x', pos: -2.50, a0: -8.38, a1: -6.18, y0: Y1 + 0.35, y1: Y1 + 1.08, support: 'bottom', cell: 0.28 });
  addDestructiblePane({ axis: 'x', pos: -2.50, a0: -6.10, a1: -3.90, y0: Y1 + 0.35, y1: Y1 + 1.08, support: 'bottom', cell: 0.28 });
  box(-2.54, Y1 + 0.35, -6.17, -2.46, Y1 + 1.08, -6.11, materials.brass, { solid: false });
  // Climbable Shed Roof Slab (YR = 5.8) with open stair well X=[6.4..9.6], Z=[-3.8..+3.6] for Shed Roof stair headroom!
  box(-2.6, YR - 0.25, -4.0, 6.4, YR, 6.6, materials.lowerFloor, { surf: 'concrete' });
  box(6.4, YR - 0.25, 3.5, 9.6, YR, 6.6, materials.lowerFloor, { surf: 'concrete' });
  box(-2.6, YR, -4.0, 6.4, YR + 0.95, -3.7, materials.wallExt);
  box(6.18, YR, -4.0, 6.48, YR + 0.95, 3.6, materials.wallExt);
  box(-2.6, YR, 6.3, 9.6, YR + 0.95, 6.6, materials.wallExt);
  box(-2.6, YR, -4.0, -2.3, YR + 0.95, 6.6, materials.wallExt);
  box(9.3, YR, 3.5, 9.6, YR + 0.95, 6.6, materials.wallExt);
  // Roof HVAC Chiller Unit with spinning-style grille rings & copper vent pipe
  box(-0.8, YR, -0.5, 2.2, YR + 1.25, 2.5, materials.steel);
  cyl(0.0, YR + 1.32, 1.0, 0.56, 0.56, 0.16, 'y', materials.darkMetal, 14);
  cyl(1.4, YR + 1.32, 1.0, 0.56, 0.56, 0.16, 'y', materials.darkMetal, 14);
  cyl(2.6, YR + 0.65, 1.0, 0.22, 0.22, 1.2, 'x', materials.steel, 10);

  // --- I. LOWER CHECK-IN / BAGGAGE HALL & UPPER ESCALATOR OVERLOOK ---
  // Fully enclosed West Wall (X = 10) from Y0 to ceiling (9.5)
  wallZ(10, 0.45, 6.5, 34, Y0, 4.6, materials.wallExt, [
    [10, 19, Y0, Y0 + 3.6],
    [25, 33, Y0, Y0 + 3.6],
  ]);
  framePortal('x', 10, 10, 19, Y0, Y0 + 3.6, 0.28);
  framePortal('x', 10, 25, 33, Y0, Y0 + 3.6, 0.28);
  // Upper West Curtain Wall (X = 10, Z = 6.5..34, Y = 4.6..9.5) matching South facade!
  wallZ(10, 0.45, 6.5, 34, 4.6, 9.5, materials.wallExt, [[8.5, 32.0, 4.6, 8.6]]);
  framedWindow('x', 10, 8.5, 32.0, 4.6, 8.6, 4.5);
  // West Wall of Upper Escalator Overlook (X = 10, Z = -8.5..6.5):
  // Features the authentic MW2 exterior service doorway at Z=[-8.0..-4.8] out to Upper Catwalk -> Maintenance Office & Shed Roof!
  wallZ(10, 0.45, -8.5, 6.5, 6.5, 9.5, materials.wallExt, [[-1.5, 5.5, 6.5, 8.6]]);
  framedWindow('x', 10, -1.5, 5.5, 6.5, 8.6, 3.5);
  wallZ(10, 0.45, -2.2, 6.5, 3.2, 6.5, materials.wallExt);
  wallZ(10, 0.40, -8.5, -2.2, Y1, 6.5, materials.wallExt, [[-8.0, -4.8, Y1, Y1 + 3.2]]);
  framePortal('x', 10.0, -8.0, -4.8, Y1, Y1 + 3.2, 0.24);
  // Seal West Clerestory roof step between Glass Hallway (7.4) and Check-in Hall (9.5) at X = 10, Z = -16..-8.5!
  box(9.78, H_HALL, -16.2, 10.22, 9.5, -8.2, materials.wallExt);
  // South Facade of Lower Check-in Hall (Z = 34) with framed doorways + framed upper curtain wall!
  wallX(10, 38, 34, 0.5, Y0, 4.6, materials.wallExt, [
    [13, 21, Y0, 3.8],
    [26, 34, Y0, 3.8],
  ]);
  framePortal('z', 34, 13, 21, Y0, 3.8, 0.30);
  framePortal('z', 34, 26, 34, Y0, 3.8, 0.30);
  wallX(10, 38, 34, 0.5, 4.6, 9.5, materials.wallExt, [[12, 36, 4.6, 8.6]]);
  framedWindow('z', 34, 12, 36, 4.6, 8.6, 4.0);

  // Lower Check-in Backlit Onyx Counters + Baggage Carousel with suitcases + Clad Columns & Palms!
  addCollider([15.5, Y0, 11.5], [22.5, Y0 + 1.15, 14.0], { surf: 'wood' });
  box(15.5, Y0, 11.5, 22.5, Y0 + 0.14, 14.0, materials.brass, { solid: false });
  box(15.5, Y0 + 0.14, 11.5, 22.5, Y0 + 1.02, 14.0, materials.onyxGlow, { solid: false });
  box(15.44, Y0 + 1.02, 11.44, 22.56, Y0 + 1.16, 14.06, materials.walnut, { solid: false });
  props.addPosRegister(17.5, Y0 + 1.16, 12.75, 0);
  props.addPosRegister(20.6, Y0 + 1.16, 12.75, 0);
  props.addTableLamp(16.1, Y0 + 1.16, 12.75);
  props.addVase(19.0, Y0 + 1.16, 12.75, { scale: 0.95, variant: 0 });
  box(15.5, Y0, 21.0, 22.5, Y0 + 0.85, 24.5, materials.darkMetal);
  box(16.6, Y0 + 0.85, 21.8, 21.4, Y0 + 1.15, 23.7, materials.steel);
  // Colorful leather & hard-shell passenger suitcases riding the baggage carousel!
  props.addSuitcase(17.4, Y0 + 0.85, 21.45, 0.15, 0);
  props.addSuitcase(20.4, Y0 + 0.85, 24.05, -0.25, 1);
  props.addSuitcase(16.2, Y0 + 0.85, 23.95, 0.6, 2);
  props.addSuitcase(21.6, Y0 + 0.85, 21.45, -0.45, 0);
  addCollider([28.5, Y0, 14.0], [33.0, Y0 + 1.15, 22.0], { surf: 'wood' });
  box(28.5, Y0, 14.0, 33.0, Y0 + 0.14, 22.0, materials.brass, { solid: false });
  box(28.5, Y0 + 0.14, 14.0, 33.0, Y0 + 1.02, 22.0, materials.wallWoodPanel, { solid: false });
  box(28.44, Y0 + 1.02, 13.94, 33.06, Y0 + 1.16, 22.06, materials.burgerCream, { solid: false });
  props.addPosRegister(30.4, Y0 + 1.16, 16.0, -Math.PI / 2);
  props.addPosRegister(30.4, Y0 + 1.16, 19.8, -Math.PI / 2);
  props.addTableLamp(30.4, Y0 + 1.16, 17.9);
  props.addVase(31.8, Y0 + 1.16, 14.8, { scale: 0.9, variant: 1 });
  props.addStanchionRun(26.6, 14.5, 26.6, 21.5, Y0, 4);
  // Lower Check-in Hall Solstice dressing: brass luggage trolleys, self-check-in kiosks & twin trash bins!
  props.addLuggageCart(12.2, Y0, 17.4, 0.35, { solid: true });
  props.addLuggageCart(35.4, Y0, 11.8, -0.5, { solid: true });
  props.addSelfCheckinKiosk(12.2, Y0, 4.4, 0);
  props.addSelfCheckinKiosk(13.6, Y0, 4.4, 0);
  props.addSelfCheckinKiosk(15.0, Y0, 4.4, 0);
  props.addTrashBin(11.6, Y0, 8.8, { dual: true, axis: 'z' });
  props.addTrashBin(36.3, Y0, 29.8, { dual: true, axis: 'z' });
  props.addTrashBin(24.0, Y0, 32.8, { dual: true, axis: 'x' });
  // Columns spaced wide at X=14 & X=29.5 so Main Escalator plaza (X=17.6..25.8, Z=-2.2..5.8) is 100% unobstructed!
  for (const [cx, cz] of [[14, 7.5], [29.5, 7.5], [14, 28], [29.5, 28]]) addCladColumn(cx, Y0, cz, 9.4, 0.5, true);
  props.addPalmPlanter(12.2, Y0, 2.2, { w: 1.5, d: 1.5, height: 3.1, roundPot: true });
  props.addPalmPlanter(34.2, Y0, 27.5, { w: 1.5, d: 1.5, height: 3.1, roundPot: true });
  props.addFloorLamp(23.4, Y0, 12.8);
  signPanel(17.2, 5.6, -2.18, 26.2, 7.2, -2.08, materials.signFids);
  props.addBrassChandelier(21.5, 9.4, 16, { radius: 2.3, drop: 2.2, bulbs: 10 });

  // Upper Escalator Overlook Frameless Shatterable Solstice Glass Balustrades bordering Z = -2.24!
  box(10, Y1, -2.38, 17.45, Y1 + 0.3, -2.12, materials.steel);
  for (const [xa, xb] of [[10.12, 12.48], [12.56, 14.92], [15.00, 17.36]]) {
    addDestructiblePane({ axis: 'z', pos: -2.24, a0: xa, a1: xb, y0: Y1 + 0.30, y1: Y1 + 1.08, support: 'bottom', cell: 0.28 });
  }
  for (const px of [12.52, 14.96]) box(px - 0.03, Y1 + 0.30, -2.28, px + 0.03, Y1 + 1.08, -2.20, materials.brass, { solid: false });
  box(25.95, Y1, -2.38, 38.0, Y1 + 0.3, -2.12, materials.steel);
  for (let i = 0; i < 5; i++) {
    const xa = 26.05 + i * 2.38, xb = xa + 2.30;
    addDestructiblePane({ axis: 'z', pos: -2.24, a0: xa, a1: xb, y0: Y1 + 0.30, y1: Y1 + 1.08, support: 'bottom', cell: 0.28 });
    if (i < 4) box(xb + 0.01, Y1 + 0.30, -2.28, xb + 0.07, Y1 + 1.08, -2.20, materials.brass, { solid: false });
  }
  // Iconic MW2 Center Escalator-Overlook Service Kiosk (facing directly down the Twin Escalators!)
  addCollider([17.5, Y1, -10.5], [26.0, Y1 + 1.12, -8.3], { surf: 'wood' });
  box(17.5, Y1, -10.5, 26.0, Y1 + 0.14, -8.3, materials.brass, { solid: false });
  box(17.5, Y1 + 0.14, -10.5, 26.0, Y1 + 1.00, -8.3, materials.onyxGlow, { solid: false });
  box(17.44, Y1 + 1.00, -10.56, 26.06, Y1 + 1.14, -8.24, materials.walnut, { solid: false });
  props.addPosRegister(19.8, Y1 + 1.14, -9.4, 0);
  props.addPosRegister(23.5, Y1 + 1.14, -9.4, 0);
  props.addTableLamp(18.1, Y1 + 1.14, -9.4);
  props.addTableLamp(25.3, Y1 + 1.14, -9.4);
  props.addVase(21.65, Y1 + 1.14, -9.4, { scale: 1.0, variant: 0 });
  props.addTrashBin(11.3, Y1, -14.9, { dual: true, axis: 'x' });
  props.addTrashBin(36.4, Y1, -14.9, { dual: true, axis: 'x' });
  props.addSuitcase(16.6, Y1, -9.4, 0.25, 2);

  // --- J. EAST WING UPPER CONCOURSE ---
  // Concourse arch lintel between Upper Overlook and East Wing (X = 38, Z = -16..-2.2)
  box(37.78, Y1 + 3.8, -16, 38.22, 9.5, -2.2, materials.wallInt);
  framePortal('x', 38, -15.8, -2.4, Y1, Y1 + 3.8, 0.28);
  // Clean mezzanine overlooks from East Wing down into Lower Check-In (removed non-original floating check-in side stairs!)
  wallZ(38, 0.35, -2.2, 34, Y1, H_EAST, materials.wallInt, [
    [1, 14, Y1 + 1.05, H_EAST - 0.8],
    [18, 31, Y1 + 1.05, H_EAST - 0.8],
  ]);
  for (const [z0, z1] of [[1, 14], [18, 31]]) {
    box(37.76, Y1 + 1.00, z0, 38.24, Y1 + 1.10, z1, materials.brass, { solid: false });
    for (let mz = z0 + 3.25; mz < z1 - 0.5; mz += 3.25) {
      box(37.86, Y1 + 1.05, mz - 0.08, 38.14, H_EAST - 0.8, mz + 0.08, materials.walnut, { solid: false });
    }
  }
  for (const [idx, ez] of [-16, -4, 8, 20].entries()) {
    addCollider([46.5, Y1, ez - 2.2], [51.5, Y1 + 1.15, ez + 2.2], { surf: 'wood' });
    box(46.5, Y1, ez - 2.2, 51.5, Y1 + 1.02, ez + 2.2, ez % 8 === 0 ? materials.onyxGlow : materials.walnut, { solid: false });
    box(46.44, Y1 + 1.02, ez - 2.26, 51.56, Y1 + 1.16, ez + 2.26, materials.walnut, { solid: false });
    // Solstice departure lounge island dressing (lamps, espresso cups, magazines, vases & boarding monitors!)
    props.addTableLamp(47.3, Y1 + 1.16, ez - 1.3);
    props.addTableLamp(50.7, Y1 + 1.16, ez + 1.3);
    props.addVase(49.0, Y1 + 1.16, ez, { scale: 1.05, variant: idx % 3 });
    props.addCoffeeTableCluster(47.6, Y1 + 1.16, ez + 1.0, 0.25);
    if (idx % 2 === 0) props.addPosRegister(50.3, Y1 + 1.16, ez - 1.0, Math.PI);
    else props.addGiftBoxes(50.3, Y1 + 1.16, ez - 1.0, -0.3);
    addCladColumn(41.95, Y1, ez, H_EAST, 0.45);
    addCladColumn(54.95, Y1, ez, H_EAST, 0.45);
    ceilingFixture(43.5, H_EAST, ez - 3.5, 53.5, ez - 2.9);
  }
  props.addVendingMachine(39.0, Y1, 15.9, Math.PI / 2, { solid: true });
  props.addTrashBin(40.8, Y1, -23.0, { dual: true, axis: 'x' });
  props.addTrashBin(56.4, Y1, 2.0, { dual: true, axis: 'z' });
  props.addTrashBin(56.4, Y1, 26.0, { dual: true, axis: 'z' });
  props.addLuggageCart(42.8, Y1, 28.4, 0.42, { solid: true });
  props.addPalmPlanter(40.5, Y1, -21, { w: 1.6, d: 1.6, height: 2.9 });
  props.addPalmPlanter(55.0, Y1, 29, { w: 1.6, d: 1.6, height: 2.9 });
  props.addBrassChandelier(48, H_EAST, 2, { radius: 2.0, drop: 1.8, bulbs: 8 });
  props.addFramedArt(48, Y1 + 2.6, -25.6, 'z', 1, 2.4, 3.0);

  // =========================================================================
  // 5. AUTHENTIC MW2 TERMINAL VERTICAL CONNECTORS (EXACT ORIGINAL POSITIONS!)
  // =========================================================================
  // 1) Iconic Main Twin Escalators (Lower Check-in Z=+5.8 -> Upper Overlook Z=-2.2, facing Burger Bay!)
  stairs({ x0: 17.6, x1: 21.0, z0: -2.2, z1: 5.8, y0: Y0, y1: Y1, dir: 'N', steps: 16, glassRail: true });
  stairs({ x0: 22.4, x1: 25.8, z0: -2.2, z1: 5.8, y0: Y0, y1: Y1, dir: 'N', steps: 16, glassRail: true });
  for (let i = 0; i < 8; i++) {
    const f0 = i / 8, f1 = (i + 1) / 8;
    const dz0 = 5.8 - f1 * 8.0, dz1 = 5.8 - f0 * 8.0;
    const dyTop = Y0 + f1 * (Y1 - Y0) + 0.92;
    box(21.25, Y0, dz0, 22.15, dyTop, dz1, materials.steel);
    box(21.23, dyTop - 0.04, dz0, 22.17, dyTop + 0.05, dz1, materials.brass, { solid: false });
  }

  // 2) Authentic MW2 Jetbridge West Side Stairs (tucked flush along Jetbridge west wall Z=-7.0 -> +0.5 -> side portal!)
  stairs({ x0: -38.8, x1: -36.15, z0: -7.0, z1: 0.5, y0: Y0, y1: Y1, dir: 'S', steps: 16 });
  box(-39.0, Y1 - 0.28, 0.4, -36.0, Y1, 3.5, materials.steel, { surf: 'metal' });
  box(-39.05, Y1, 0.4, -38.88, Y1 + 1.0, 3.5, materials.steel);
  box(-39.05, Y1, 3.35, -36.0, Y1 + 1.0, 3.52, materials.steel);
  box(-38.95, Y0, 3.25, -38.70, Y1 - 0.25, 3.50, materials.darkMetal);
  box(-38.95, Y0, 0.45, -38.70, Y1 - 0.25, 0.70, materials.darkMetal);

  // 3) Authentic MW2 Maintenance Shed West Side Stairs (flush against Shed west wall Z=+11.5 -> +3.5 -> Office -> Glass Hallway!)
  stairs({ x0: -5.2, x1: -2.65, z0: 3.5, z1: 11.5, y0: Y0, y1: Y1, dir: 'N', steps: 16 });
  box(-5.4, Y1 - 0.28, 0.5, -2.5, Y1, 3.6, materials.steel, { surf: 'metal' });
  box(-5.42, Y1, 0.5, -5.25, Y1 + 1.0, 3.6, materials.steel);
  box(-5.42, Y1, 0.48, -2.5, Y1 + 1.0, 0.65, materials.steel);
  box(-5.35, Y0, 0.55, -5.10, Y1 - 0.25, 0.80, materials.darkMetal);
  box(-5.35, Y0, 3.35, -5.10, Y1 - 0.25, 3.60, materials.darkMetal);

  // 4) Flight 627 Rear Passenger Airstairs & Mid-Fuselage Wing Boarding Stairs
  stairs({ x0: PX - 1.8, x1: PX + 1.8, z0: 37.5, z1: 48.5, y0: Y0, y1: YP, dir: 'N', steps: 16, airlineRail: true });
  stairs({ x0: -12.0, x1: -9.0, z0: 25.5, z1: 34.5, y0: Y0, y1: 2.78, dir: 'N', steps: 14, airlineRail: true });

  // 5) Shed Roof Access Stair (climbs from Upper Catwalk Z=-3.8..+3.7 outside the enclosed Glass Hallway!)
  stairs({ x0: 6.5, x1: 9.4, z0: -3.8, z1: 3.7, y0: Y1, y1: YR, dir: 'S', steps: 13 });

  // =========================================================================
  // 6. TARMAC & SOUTH COURTYARD GROUND FLEET, ULD CARGO, PALMS & FLOODLIGHTS
  // =========================================================================
  props.addGroundFleet(Y0);

  // Air-Cargo ULD Aluminum Freight Containers & Pallets (stenciled aviation containers!)
  props.addUldCargo(-46.0, Y0, 38.0, -39.5, 2.6, 41.0, materials.cargoUld);
  props.addUldCargo(-42.0, Y0, 46.5, -35.0, 2.6, 49.5, materials.coverBlue);
  box(-13.5, Y0, 10.0, -9.5, 1.35, 13.0, materials.wood, { tile: 2 });
  props.addUldCargo(-13.5, Y0, 37.5, -8.5, 1.45, 41.5, materials.cargoUld);
  props.addUldCargo(-2.5, Y0, 15.0, 3.5, 1.5, 19.0, materials.cargoYellow);
  props.addUldCargo(-2.5, Y0, 44.5, 4.0, 2.4, 48.0, materials.cargoUld);
  box(-28.0, Y0, 53.5, -20.0, 1.65, 55.5, materials.wallExt);

  // Tall Apron Floodlight Towers with Warm Glowing Light Banks & Halos!
  for (const [lx, lz] of [[-52, 16], [-52, 46], [-10, 60], [36, 60]]) {
    props.addFloodlightTower(lx, lz, 15.5);
  }

  // South Courtyard Lush 24-Frond Palm Planters
  addCollider([15.0, Y0, 41.0], [21.0, Y0 + 1.15, 43.2], { surf: 'concrete' });
  box(15.0, Y0, 41.0, 21.0, Y0 + 1.05, 43.2, materials.wallInt, { solid: false });
  box(14.95, Y0 + 1.05, 40.95, 21.05, Y0 + 1.15, 43.25, materials.brass, { solid: false });
  props.addPalmPlanter(18.0, 0.38, 42.1, { w: 2.0, d: 1.8, height: 3.3, solid: false });

  addCollider([27.0, Y0, 41.0], [33.0, Y0 + 1.15, 43.2], { surf: 'concrete' });
  box(27.0, Y0, 41.0, 33.0, Y0 + 1.05, 43.2, materials.wallInt, { solid: false });
  box(26.95, Y0 + 1.05, 40.95, 33.05, Y0 + 1.15, 43.25, materials.brass, { solid: false });
  props.addPalmPlanter(30.0, 0.38, 42.1, { w: 2.0, d: 1.8, height: 3.3, solid: false });
  props.addUldCargo(32.0, Y0, 50.5, 38.5, 1.35, 53.2, materials.cargoUld);
  // South Courtyard curbside airport trash bins & bellhop luggage trolley!
  props.addTrashBin(11.8, Y0, 35.4, { dual: true, axis: 'x' });
  props.addTrashBin(35.4, Y0, 35.4, { dual: true, axis: 'x' });
  props.addLuggageCart(25.8, Y0, 46.8, -0.45, { solid: true });

  // =========================================================================
  // 7. ROOFS, ARCHITECTURAL GLASS SKYLIGHT MULLIONS & VOLUMETRIC GOD-RAYS!
  // =========================================================================
  // Split roof slabs cleanly: Solstice coffered ceiling on interior underside, clean architectural roof membrane & parapet outside!
  const roofSlab = (x0, y0, z0, x1, y1, z1) => {
    addCollider([x0, y0, z0], [x1, y1, z1], { surf: 'concrete' });
    box(x0 + 0.15, y0, z0 + 0.15, x1 - 0.15, y0 + 0.14, z1 - 0.15, materials.roof, { solid: false, tile: 4 });
    box(x0, y0 + 0.12, z0, x1, y1, z1, materials.roofTop, { solid: false, tile: 6 });
    // Sleek exterior coping fascia around perimeter edges
    box(x0 - 0.05, y1 - 0.14, z0 - 0.05, x1 + 0.05, y1 + 0.08, z0 + 0.25, materials.wallExt, { solid: false });
    box(x0 - 0.05, y1 - 0.14, z1 - 0.25, x1 + 0.05, y1 + 0.08, z1 + 0.05, materials.wallExt, { solid: false });
  };
  roofSlab(-28.3, H_UPPER, -68.3, 4.3, H_UPPER + 0.5, -50);
  roofSlab(-40.3, H_UPPER, -58.3, -28, H_UPPER + 0.5, -50);
  roofSlab(-52.3, H_UPPER, -50.3, -32, H_UPPER + 0.5, -16);
  roofSlab(14, H_UPPER, -50.3, 38.3, H_UPPER + 0.5, -16);
  // Main Atrium vaulted ceiling with grand sunlit glass skylight + warm walnut/brass truss rafters!
  roofSlab(-32, H_ATRIUM, -50.3, 14, H_ATRIUM + 0.6, -45);
  roofSlab(-32, H_ATRIUM, -24, 14, H_ATRIUM + 0.6, -16);
  roofSlab(-32, H_ATRIUM, -45, -24, H_ATRIUM + 0.6, -24);
  roofSlab(6, H_ATRIUM, -45, 14, H_ATRIUM + 0.6, -24);
  glassPane(-24, H_ATRIUM + 0.42, -45, 6, H_ATRIUM + 0.50, -24, { blockMove: false });
  for (let rz = -42; rz <= -27; rz += 5) {
    box(-24, H_ATRIUM - 0.18, rz - 0.22, 6, H_ATRIUM + 0.45, rz + 0.22, materials.walnut, { solid: false });
    box(-24, H_ATRIUM - 0.24, rz - 0.25, 6, H_ATRIUM - 0.17, rz + 0.25, materials.brass, { solid: false });
  }
  for (let rx = -19; rx <= 1; rx += 5) {
    box(rx - 0.10, H_ATRIUM + 0.25, -45, rx + 0.10, H_ATRIUM + 0.48, -24, materials.darkMetal, { solid: false });
  }
  // 6 dramatic volumetric golden sunbeams pouring diagonally down through the Main Atrium skylight!
  for (const sx of [-18, -10, -2]) {
    for (const sz of [-40, -30]) {
      shafts.push({ pos: [sx, H_ATRIUM - 0.3, sz], width: 5.8, length: 14.5, axis: 'x' });
    }
  }
  box(-32.2, H_UPPER, -50, -31.8, H_ATRIUM, -16, materials.wallExt);
  box(13.8, H_UPPER, -50, 14.2, H_ATRIUM, -16, materials.wallExt);
  box(-32, H_UPPER, -50.3, 14, H_ATRIUM, -49.8, materials.wallExt);
  box(-32, H_HALL, -16.25, 14, H_ATRIUM, -15.75, materials.wallExt);
  // Seal ALL remaining roof-height transition clerestory seams cleanly along Z=-16 so zero sky slits exist anywhere!
  box(-52.3, H_HALL, -16.25, -31.8, H_UPPER + 0.1, -15.75, materials.wallExt);   // Bookstore (8.6) vs Glass Hall (7.4)
  box(13.8, H_UPPER, -16.25, 38.3, 9.55, -15.75, materials.wallExt);             // Hall of Shops (8.6) vs Check-in (9.4)
  box(37.75, H_UPPER, -26.2, 38.25, H_EAST + 0.1, -15.75, materials.wallExt);    // Hall of Shops (8.6) vs East Wing (9.2)
  box(37.75, H_EAST - 0.05, -16.0, 38.25, 9.60, 34.3, materials.wallExt);        // East Wing (9.2) vs Check-in (9.4)

  // Continuous unbroken Glass Hallway roof slab (Z = -16..-8.2) — Shed Roof stair is cleanly outside!
  roofSlab(-52.3, H_HALL, -16, 10.3, H_HALL + 0.45, -8.2);

  // Lower Check-in Hall roof with 4 framed glass architectural skylights + 4 golden sunbeams!
  roofSlab(10, 9.4, -16, 38, 9.9, 4);
  roofSlab(10, 9.4, 28, 38, 9.9, 34.3);
  roofSlab(10, 9.4, 4, 15, 9.9, 28);
  roofSlab(22, 9.4, 4, 26, 9.9, 28);
  roofSlab(33, 9.4, 4, 38, 9.9, 28);
  roofSlab(10, 9.4, 15, 38, 9.9, 17);
  for (const [x0, x1] of [[15, 22], [26, 33]]) {
    for (const [z0, z1] of [[4, 15], [17, 28]]) {
      glassPane(x0, 9.72, z0, x1, 9.80, z1, { blockMove: false });
      box((x0 + x1) / 2 - 0.12, 9.48, z0, (x0 + x1) / 2 + 0.12, 9.78, z1, materials.walnut, { solid: false });
      for (let mz = z0 + 3.6; mz < z1 - 1; mz += 3.6) {
        box(x0, 9.52, mz - 0.10, x1, 9.78, mz + 0.10, materials.brass, { solid: false });
      }
    }
  }
  for (const sx of [18.5, 29.5]) {
    for (const sz of [10, 22]) shafts.push({ pos: [sx, 9.2, sz], width: 4.8, length: 13.5, axis: 'x' });
  }
  roofSlab(38, H_EAST, -26.3, 58.3, H_EAST + 0.5, 34.3);

  // =========================================================================
  // 8. EXPANSIVE GOLDEN-HOUR AIRPORT AIRFIELD, ATC TOWER, JETS & SMOOTH DUSK HILLS
  // =========================================================================
  box(-360, -0.65, -340, 360, -0.52, 360, materials.tarmac, { solid: false, tile: 24 });
  for (let rx = -220; rx <= 220; rx += 22) {
    box(rx, -0.50, 92, rx + 12, -0.46, 93.4, materials.tarmacWhite, { solid: false });
    if (rx % 44 === 0) {
      halos.push({ pos: [rx, 0.2, 76.5], radius: 1.4, color: [0.35, 0.72, 1.0] });
      halos.push({ pos: [rx, 0.2, 109.5], radius: 1.4, color: [1.0, 0.85, 0.50] });
    }
  }
  box(-240, -0.50, 76, 240, -0.47, 77.0, materials.tarmacMark, { solid: false });
  box(-240, -0.50, 109, 240, -0.47, 110.0, materials.tarmacMark, { solid: false });

  // Sculpted Distant ATC Control Tower + Glowing Red Aviation Obstruction Beacons!
  cyl(-94, 16.5, 98, 3.8, 5.2, 34, 'y', materials.wallExt, 14);
  cyl(-94, 36.8, 98, 8.2, 6.2, 6.4, 'y', materials.darkGlass, 14);
  cyl(-94, 40.6, 98, 8.8, 8.6, 1.4, 'y', materials.steel, 14);
  const radome = new THREE.SphereGeometry(2.6, 14, 10);
  radome.translate(-94, 43.2, 98);
  addGeo(radome, materials.planeWhite, { worldUV: false });
  halos.push({ pos: [-94, 46.2, 98], radius: 2.8, color: [1.0, 0.22, 0.18] });
  halos.push({ pos: [-94, 36.8, 98], radius: 7.5, color: [0.55, 0.92, 0.85] });

  // Distant Concourse B, Hangars with warm glowing clerestory strips & Sleek Sculpted Parked Airliners!
  box(-135, -0.5, 142, 75, 15, 162, materials.wallExt, { solid: false, tile: 10 });
  box(-133, 5.5, 141.6, 73, 11.5, 142.2, materials.onyxGlow, { solid: false });
  box(-150, -0.5, -25, -108, 17, 35, materials.corrugated, { solid: false, tile: 8 });
  box(108, -0.5, -55, 162, 16, 10, materials.corrugated, { solid: false, tile: 8 });
  box(107.6, 9.5, -50, 108.2, 12.8, 6, materials.onyxGlow, { solid: false });
  props.addDistantJet(-86, 36, 0.22);
  props.addDistantJet(96, 20, -0.35);

  // Smooth Continuous Triangulated Dusk Mountain Ridge Silhouette around Horizon (organic, zero cubes!)
  {
    const segs = 96;
    const rBase = 265, rPeak = 295;
    const ridgePos = [];
    const peakY = i => {
      const a = (i / segs) * Math.PI * 2;
      return 12 + Math.sin(a * 3.0 + 0.5) * 8 + Math.sin(a * 7.0 + 1.2) * 5 + Math.cos(a * 11.0) * 3.2;
    };
    const pushTri = (a, b, c) => { ridgePos.push(...a, ...b, ...c); };
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const y0 = peakY(i), y1 = peakY(i + 1);
      const b0 = [Math.cos(a0) * rBase, -1.0, Math.sin(a0) * rBase];
      const b1 = [Math.cos(a1) * rBase, -1.0, Math.sin(a1) * rBase];
      const p0 = [Math.cos(a0) * rPeak, y0, Math.sin(a0) * rPeak];
      const p1 = [Math.cos(a1) * rPeak, y1, Math.sin(a1) * rPeak];
      pushTri(b0, b1, p1);
      pushTri(b0, p1, p0);
      if (i % 8 === 0) {
        halos.push({ pos: [Math.cos(a0) * (rBase - 10), 2.5, Math.sin(a0) * (rBase - 10)], radius: 2.2, color: [1.0, 0.65, 0.32] });
      }
    }
    const ridgeGeo = new THREE.BufferGeometry();
    ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(ridgePos, 3));
    ridgeGeo.computeVertexNormals();
    addGeo(ridgeGeo, materials.backdrop, { worldUV: false });
  }

  return { colliders, buckets, zones, halos, shafts, glassPanes };
}

// ===========================================================================
// MULTI-LEVEL NAVIGATION GRAPH BUILDER (Preserved 100% from approved layout)
// ===========================================================================
export function buildMultiLevelNavigation(colliders, bounds, World) {
  const world = new World(colliders, bounds);
  const nodes = [];
  const buckets = new Map();

  const surfacesAt = (x, z) => {
    const ys = [];
    for (const c of world.nearby(x, z)) {
      if (c.noMove) continue;
      if (x >= c.min[0] && x <= c.max[0] && z >= c.min[2] && z <= c.max[2]) {
        const y = c.max[1];
        if (y < -0.05 || y > 6.5) continue;
        ys.push(y);
      }
    }
    ys.sort((a, b) => a - b);
    const valid = [];
    for (const y of ys) {
      if (valid.some(v => Math.abs(v - y) < 0.45)) continue;
      if (!world.blockedAt(x, y + 0.24, z, 1.58)) {
        const support = world.groundAt(x, z, y + 0.04, 0.06);
        if (Math.abs(support - y) < 0.08) valid.push(+y.toFixed(3));
      }
    }
    return valid;
  };

  const addNode = (x, y, z) => {
    const cx = Math.floor(x / 3), cz = Math.floor(z / 3);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const idx of buckets.get(`${cx + dx},${cz + dz}`) || []) {
          const p = nodes[idx].pos;
          if (Math.hypot(p[0] - x, p[2] - z) < 0.75 && Math.abs(p[1] - y) < 0.45) return idx;
        }
      }
    }
    const idx = nodes.length;
    nodes.push({ pos: [+x.toFixed(3), +y.toFixed(3), +z.toFixed(3)], links: [] });
    const key = `${cx},${cz}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(idx);
    return idx;
  };

  const STEP = 2.5;
  for (let z = bounds.minZ + 1.5; z <= bounds.maxZ - 1.5; z += STEP) {
    for (let x = bounds.minX + 1.5; x <= bounds.maxX - 1.5; x += STEP) {
      for (const y of surfacesAt(x, z)) addNode(x, y, z);
    }
  }

  const denseZones = [
    // Main Twin Escalators (Z = -2.2..5.8)
    { x0: 18.0, x1: 20.6, z0: -3.5, z1: 7.2, step: 1.0 },
    { x0: 22.8, x1: 25.4, z0: -3.5, z1: 7.2, step: 1.0 },
    // Jetbridge West Side Stairs + Landing + Side Portal into Jetbridge
    { x0: -38.4, x1: -34.0, z0: -8.5, z1: 3.8, step: 1.0 },
    // Maintenance Shed West Stairs + Landing + Walkable 2nd-Floor Office + Upper Catwalk <-> Escalator Overlook Side Door!
    { x0: -4.8, x1: 11.5, z0: -8.2, z1: 12.8, step: 1.0 },
    // Flight 627 Cabin + Tail Airstairs
    { x0: -25.2, x1: -22.8, z0: 2.5, z1: 50.0, step: 1.1 },
    // L-Shaped Jetbridge Corridor
    { x0: -35.0, x1: -25.5, z0: -10.5, z1: 6.5, step: 1.2 },
    // Mid-Fuselage Wing Stairs & Wings
    { x0: -11.4, x1: -9.6, z0: 23.0, z1: 36.0, step: 1.1 },
    { x0: -40.0, x1: -9.0, z0: 20.5, z1: 24.5, step: 1.5 },
    // Shed Roof Access Stairs (Z = -3.8..+3.7)
    { x0: 7.0, x1: 9.0, z0: -6.5, z1: 5.5, step: 0.85 },
    // Enclosed Glass Hallway Tube doorways (West X=-28, Gift Shop Z=-16, East X=+10)
    { x0: -30.0, x1: -26.0, z0: -14.5, z1: -10.0, step: 1.0 },
    { x0: 8.0, x1: 12.0, z0: -14.5, z1: -10.0, step: 1.0 },
    // Bookstore & Gift Shop doorways
    { x0: -49.5, x1: -40.0, z0: -31.5, z1: -8.8, step: 1.2 },
    { x0: -15.5, x1: -4.5, z0: -31.5, z1: -14.5, step: 1.2 },
    // Security Metal Detector Portals
    { x0: -25.0, x1: 2.0, z0: -55.0, z1: -48.5, step: 1.3 },
  ];
  for (const dz of denseZones) {
    for (let z = dz.z0; z <= dz.z1; z += dz.step) {
      for (let x = dz.x0; x <= dz.x1; x += dz.step) {
        for (const y of surfacesAt(x, z)) addNode(x, y, z);
      }
    }
  }

  const walkOneWay = (from, to) => {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
    const hDist = Math.hypot(dx, dz);
    if (hDist < 0.05 || hDist > 3.7) return false;
    if (Math.abs(dy) > 0.75) return false;
    const samples = Math.max(10, Math.ceil(hDist / 0.18));
    let curY = from[1];
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      const x = from[0] + dx * t, z = from[2] + dz * t;
      let nextY = -Infinity;
      for (const c of world.nearby(x, z)) {
        if (c.noMove) continue;
        if (x + 0.31 > c.min[0] && x - 0.31 < c.max[0] && z + 0.31 > c.min[2] && z - 0.31 < c.max[2]) {
          if (c.max[1] <= curY + 0.41 && c.max[1] > nextY) nextY = c.max[1];
        }
      }
      if (!Number.isFinite(nextY)) return false;
      if (nextY - curY > 0.41) return false;
      if (curY - nextY > 0.85) return false;
      if (world.blockedAt(x, nextY + 0.24, z, 1.58)) return false;
      curY = nextY;
    }
    return Math.abs(curY - to[1]) <= 0.48;
  };
  const linkClear = (a, b) => walkOneWay(a, b) && walkOneWay(b, a);

  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i].pos;
    const cx = Math.floor(a[0] / 3), cz = Math.floor(a[2] / 3);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        for (const j of buckets.get(`${cx + ox},${cz + oz}`) || []) {
          if (j <= i) continue;
          const b = nodes[j].pos;
          if (linkClear(a, b)) {
            nodes[i].links.push(j);
            nodes[j].links.push(i);
          }
        }
      }
    }
  }

  const visited = new Set();
  const components = [];
  for (let i = 0; i < nodes.length; i++) {
    if (visited.has(i)) continue;
    const comp = [i];
    visited.add(i);
    for (let q = 0; q < comp.length; q++) {
      for (const next of nodes[comp[q]].links) {
        if (!visited.has(next)) { visited.add(next); comp.push(next); }
      }
    }
    components.push(comp);
  }
  components.sort((a, b) => b.length - a.length);
  const largest = components[0] || [];
  const remap = new Map(largest.map((oldIdx, newIdx) => [oldIdx, newIdx]));
  const finalNodes = largest.map(oldIdx => ({
    pos: nodes[oldIdx].pos,
    links: nodes[oldIdx].links.filter(k => remap.has(k)).map(k => remap.get(k)),
  }));

  return {
    nodes: finalNodes,
    discarded: nodes.length - finalNodes.length,
    components: components.length,
  };
}
