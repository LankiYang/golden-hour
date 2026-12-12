// Nuketown layout: ground, cul-de-sac street, boundary, the two mirrored houses
// (original interior design on the measured footprints) and the navigation graph.
// Structure/footprints come from tools/map-source/nuketown-plan.mjs (measurements);
// every wall, prop and interior is generated here with the offline bake pipeline.

import * as THREE from 'three';
import { NUKETOWN_BOUNDS, BOUNDARY, HOUSES, STREET } from './nuketown-plan.mjs';
import { createKit, applyBoxUV, T, F0, H1, TOP } from './nuketown-kit.mjs';
import { buildNuketownProps } from './nuketown-props.mjs';
import { buildNuketownInteriors } from './nuketown-interior.mjs';
import { buildNuketownFurniture } from './nuketown-furniture.mjs';
import { dressHouse } from './nuketown-house-detail.mjs';
import { dressInterior } from './nuketown-interior-detail.mjs';
import { sidewalkRing, streetDetails, fenceRun, exitBlock, desertScatter, utilityPoles, mesaRing } from './nuketown-env-detail.mjs';
import { buildLandscape } from './nuketown-landscape-detail.mjs';

const PI = 0.1; // interior partition thickness

function pointInPolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// True when a world point falls inside a house footprint (body, garage, deck, porch).
export function insideHouse(H, x, z, margin = 0) {
  const cs = Math.cos(H.ry), sn = Math.sin(H.ry);
  const rx = x - H.cx, rz = z - H.cz;
  const lx = rx * cs - rz * sn, lz = rx * sn + rz * cs;
  const b = H.body, g = H.garage, d = H.deck;
  const rects = [
    [b.x0, b.z0, b.x1, b.z1],
    [g.x0, g.z0, g.x1, g.z1],
    [d.x0, d.z0, d.x1, d.z1],
    [b.x1, H.frontDoorZ - 1.15, b.x1 + 1.25, H.frontDoorZ + 1.15],
  ];
  return rects.some(([x0, z0, x1, z1]) => lx > x0 - margin && lx < x1 + margin && lz > z0 - margin && lz < z1 + margin);
}

function buildGround(kit) {
  const { materials: m, makePen } = kit;
  const W = makePen(0, 0, 0);
  // Safety net only: the dune field covers the sand out to the foot of the mesas.
  W.box(-360, -1.2, -360, 360, -0.4, 360, m.desert, { solid: false, tile: 14 });
  W.box(-44, -1, -21.5, 44, 0, 19.5, m.grass, { surf: 'dirt' });

  // Wind-blown sand creeping in over the lawn edge: a continuous band whose inner edge
  // wanders, with the odd deep drift, so the lot never ends on a ruler line.
  const lot = [[-44, -21.5], [44, -21.5], [44, 19.5], [-44, 19.5]];
  let seed = 7;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const PERIM = 258;
  const tongues = Array.from({ length: 12 }, () => [rnd() * PERIM, 1.0 + rnd() * 1.8, 1.0 + rnd() * 1.4]);   // [where, extra reach, half length]
  // Smooth random noise at four scales: no two stretches of the edge look alike.
  const noise = len => {
    const v = Array.from({ length: Math.ceil(PERIM / len) + 2 }, () => rnd());
    return s => { const u = s / len, i = Math.floor(u), f = u - i, k = f * f * (3 - 2 * f); return v[i] + (v[i + 1] - v[i]) * k; };
  };
  const nA = noise(9), nB = noise(3.4), nC = noise(1.3), nD = noise(0.6);
  const reach = s => {
    let w = 0.3 + 1.2 * nA(s) + 0.6 * nB(s) + 0.3 * nC(s) + 0.14 * nD(s);
    for (const [s0, d, l] of tongues) { const u = Math.min(Math.abs(s - s0), PERIM - Math.abs(s - s0)); w += d * Math.exp(-(u * u) / (l * l)); }
    return Math.max(0.45, w);
  };
  const pos = [];
  const tri = (a, b, c) => {   // [x, y, z] corners, wound to face up
    const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0;
    for (const p of up ? [a, b, c] : [a, c, b]) pos.push(p[0], p[1], p[2]);
  };
  for (let e = 0, s0 = 0; e < 4; e++) {
    const A = lot[e], B = lot[(e + 1) % 4], L = Math.hypot(B[0] - A[0], B[1] - A[1]), n = Math.round(L / 0.3);
    const ux = (B[0] - A[0]) / L, uz = (B[1] - A[1]) / L, nx = -uz, nz = ux;   // (nx, nz) points into the lot
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const x = A[0] + ux * L * i / n, z = A[1] + uz * L * i / n, w = reach(s0 + L * i / n);
      const cur = [[x - nx * 0.05, -0.05, z - nz * 0.05], [x, 0.012, z], [x + nx * w, 0.012, z + nz * w]];   // skirt, edge, inner line
      if (prev) for (let k = 0; k < 2; k++) { tri(prev[k], cur[k], cur[k + 1]); tri(prev[k], cur[k + 1], prev[k + 1]); }
      prev = cur;
    }
    s0 += L;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  applyBoxUV(g, 14);
  W.geo(g, m.desert);

  // Layered mesa rings for depth beyond the fence (pre-lit vertex colours, no bake),
  // boulders and brush on the sand, utility poles along the north side.
  mesaRing(kit, 300, 26, 30, 0.6, [1.0, 0.93, 0.82], [0.94, 0.87, 0.78], 270, 10, 0.1);
  mesaRing(kit, 430, 50, 52, 2.4, [0.95, 0.91, 0.86], [0.90, 0.89, 0.88], 270, 10, 0.38);
  mesaRing(kit, 600, 95, 75, 4.1, [0.90, 0.92, 0.95], [0.86, 0.90, 0.95], 200, 6, 0.62);
  desertScatter(kit);
  utilityPoles(kit);
}
function buildStreet(kit) {
  const { materials: m, makePen } = kit;
  const W = makePen(0, 0, 0);
  const b = STREET.bulb;
  const circle = new THREE.CircleGeometry(b.r, 72).rotateX(-Math.PI / 2).translate(b.x, 0.03, b.z);
  applyBoxUV(circle, 4);
  W.geo(circle, m.asphalt);
  // Exit road: overlaps the bulb, runs to the map edge and continues outside.
  W.flat([[-9, 3], [10.5, 3], [12.25, 8], [12, 11.5], [-5.15, 16.5], [-5.25, 10.5], [-11, 8]], 0.025, m.asphalt);
  W.flat([[-5.15, 16.5], [12, 11.5], [19, 70], [-9, 70]], 0.02, m.asphalt);
  // Faded centre dashes on the exit road.
  for (let i = 0; i < 4; i++) {
    const z = 9.2 + i * 2.1;
    W.box(3.2 + i * 0.25 - 0.07, 0.03, z, 3.2 + i * 0.25 + 0.07, 0.04, z + 1.1, m.trim, { solid: false });
  }

  // Sidewalk ring with curb, open toward the exit road. Only the colliders are emitted
  // here; the kerb, slab and joints come from the environment detail pass.
  const r0 = b.r, r1 = b.r + 1.3, N = 56, top = 0.14, segs = [];
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2, am = (a0 + a1) / 2;
    const deg = (Math.atan2(Math.sin(am), Math.cos(am)) * 180) / Math.PI;
    if (deg > 35 && deg < 145) continue; // open toward the exit road
    const rm = (r0 + r1) / 2;
    if (insideHouse(HOUSES.west, b.x + Math.cos(am) * rm, b.z + Math.sin(am) * rm, 0.1) ||
      insideHouse(HOUSES.east, b.x + Math.cos(am) * rm, b.z + Math.sin(am) * rm, 0.1)) continue; // never under a house
    const pen = makePen(b.x + Math.cos(am) * rm, b.z + Math.sin(am) * rm, Math.atan2(-Math.cos(am), -Math.sin(am)));
    const hl = r1 * Math.tan(Math.PI / N) + 0.03, hw = (r1 - r0) / 2;
    pen.blocker(-hl, 0, -hw, hl, top, hw, { surf: 'concrete' });
    segs.push([a0, a1]);
  }
  sidewalkRing(kit, b, segs);
  streetDetails(kit, b);
}

function buildBoundary(kit) {
  const { materials: m, makePen } = kit;
  const n = BOUNDARY.length;
  for (let i = 0; i < n; i++) {
    const A = BOUNDARY[i], B = BOUNDARY[(i + 1) % n];
    const dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz);
    const mx = (A[0] + B[0]) / 2, mz = (A[1] + B[1]) / 2;
    const pen = makePen(mx, mz, Math.atan2(-dz, dx));
    // local +z is the left normal (-dz, dx)/L; pick the outward side.
    const nx = -dz / L, nz = dx / L;
    const s = pointInPolygon(mx + nx * 0.6, mz + nz * 0.6, BOUNDARY) ? -1 : 1;
    const z0 = s > 0 ? 0.05 : -0.13, z1 = s > 0 ? 0.13 : -0.05;
    const isExit = A[0] === 12 && A[1] === 11.5;
    if (isExit) {
      // Roadblock instead of a plank fence where the street leaves the map.
      const count = Math.round(L / 3.4);
      for (let k = 0; k < count; k++) {
        const c = -L / 2 + (k + 0.5) * (L / count);
        pen.blocker(c - 1.45, 0, z0 - 0.14, c + 1.45, 0.42, z1 + 0.14);
        pen.blocker(c - 1.45, 0.42, z0 - 0.02, c + 1.45, 0.9, z1 + 0.02);
        exitBlock(pen, m, c, z0, z1);
      }
    } else {
      pen.box(-L / 2, 0, z0, L / 2, 2.3, z1, m.woodFence, { solid: false, surf: 'wood' });
      pen.box(-L / 2, 2.3, z0 - 0.02, L / 2, 2.38, z1 + 0.02, m.woodDark, { solid: false });
      const posts = Math.max(1, Math.round(L / 2.4)), postXs = [];
      for (let k = 0; k <= posts; k++) {
        const c = -L / 2 + (k * L) / posts;
        postXs.push(c);
        pen.box(c - 0.07, 0, z0 - 0.05, c + 0.07, 2.5, z1 + 0.05, m.woodDark, { solid: false });
      }
      fenceRun(pen, m, L, s, i, postXs);
      pen.blocker(-L / 2, 0, z0, L / 2, 2.38, z1, { surf: 'wood' });
    }
    // Invisible containment wall (bullets and the bake ignore it).
    pen.blocker(-L / 2 - 0.4, 0, s > 0 ? 0 : -0.7, L / 2 + 0.4, 16, s > 0 ? 0.7 : 0, { noRay: true });
  }
}

function buildHouse(kit, H, siding, cfg) {
  const { materials: m, makePen, wall, gableRoof, lamp, sconce, navSeeds } = kit;
  const windows = []; // interior window faces, used for curtains
  const faces = [], rails = []; // exterior wall faces + openings, rail runs (for the detail pass)
  const parts = [], fixtures = [], passages = []; // interior partitions + openings, ceiling lights (for the interior detail pass)
  const ceil = (x, y, z, opts) => { fixtures.push([x, y, z, (opts && opts.size) || [0.55, 0.05, 0.55]]); lamp(pen, x, y, z, opts); };
  const pen = makePen(H.cx, H.cz, H.ry);
  const { x0: bx0, x1: bx1, z0: bz0, z1: bz1 } = H.body;
  const roomLine = bx0 + 0.27 * (bx1 - bx0);
  const px = roomLine + 0.55;                   // widened hall and upstairs landing
  const sx0 = bx0 + T, sx1 = sx0 + 1.7;         // clear stair flight along the back wall
  const xin0 = bx0 + T, xin1 = bx1 - T, zin0 = bz0 + T, zin1 = bz1 - T;
  const RISER = (H1 - F0) / 17, RUN = 0.25;
  const zb = zin1 - 1.68, zt = zb - 16 * RUN;    // full-depth turning space at each end
  // Rear balcony + exterior stairs on the spawn side (balcony door upstairs, stairs down to the deck).
  const DECK_Y = 0.45;
  const ERISE = (H1 - DECK_Y) / 17, ERUN = 0.25;
  const zBal = bz0 + 1.88;                       // enough flat balcony before the first tread
  const bDoorZ = bz0 + 0.99;
  const seed = (lx, lz) => navSeeds.push(pen.toWorld(lx, lz));
  const wp = (lx, y, lz) => { const [x, z] = pen.toWorld(lx, lz); return [x, y, z]; };
  const pz2 = bz1 - 2.85;                       // living | kitchen
  const kx = roomLine + 5.1;                    // kitchen | foyer
  const fx = roomLine + 4.9;                    // upstairs hall | front rooms
  const ufz = 1.2;                              // front bedroom | bathroom
  const fd = H.frontDoorZ;
  const G1 = H1 - 0.18;                         // ground-storey ceiling
  const wY = [F0 + 1.0, F0 + 2.3], uY = [H1 + 0.9, H1 + 2.3];
  const win = (a0, a1, y = wY) => ({ a0, a1, y0: y[0], y1: y[1] });
  const door = (center, y0 = F0, width = 1.5, h = 2.25) => ({
    a0: center - width / 2, a1: center + width / 2, y0, y1: y0 + h, door: true,
  });
  const stairHead = zt - 0.75, stairFoot = zb + 0.83;
  const deckDoorZ = Math.min(stairFoot, H.deck.z1 - 0.73);
  const valid = o => o.door || o.a1 - o.a0 >= 1.0;

  // --- slabs -------------------------------------------------------------
  // Inset by 3 cm so the slab never shares a plane with the siding (no z-fighting).
  pen.box(bx0 + 0.03, 0, bz0 + 0.03, bx1 - 0.03, F0, bz1 - 0.03, m.woodFloor, { surf: 'wood' });
  const slab = (x0, z0, x1, z1) => {
    pen.box(x0, G1, z0, x1, H1 - 0.02, z1, m.plaster);
    pen.box(x0, H1 - 0.02, z0, x1, H1, z1, m.woodFloor, { solid: false });
    pen.blocker(x0, H1 - 0.02, z0, x1, H1, z1, { surf: 'wood' });
  };
  slab(sx1, zin0, xin1, zin1);
  slab(sx0, zin0, sx1, zt);
  pen.box(bx0, TOP, bz0, bx1, TOP + 0.12, bz1, m.plaster);

  // --- exterior walls ----------------------------------------------------
  // Seed the navigation graph in the opening and on both approaches.
  const doorSeeds = (axis, coord, o) => {
    const am = (o.a0 + o.a1) / 2;
    passages.push({
      name: `${H.name} door ${axis}=${coord.toFixed(2)}, ${am.toFixed(2)} y=${o.y0}`,
      lane: offset => {
        const a = am + offset;
        return [-0.6, 0.6].map(off => axis === 'x' ? wp(a, o.y0, coord + off) : wp(coord + off, o.y0, a));
      },
    });
    for (const off of [-0.5, 0, 0.5]) {
      if (axis === 'x') navSeeds.push(pen.toWorld(am, coord + off));
      else navSeeds.push(pen.toWorld(coord + off, am));
    }
  };
  const ext = (axis, coord, out, a0, a1, gOps, uOps) => {
    const g = gOps.filter(valid), u = uOps.filter(valid);
    for (const o of [...g, ...u]) if (o.door) doorSeeds(axis, coord, o);
    const cap = axis === 'x', lap = axis === 'z'; // the side walls run the full length and own the corners
    wall(pen, axis, coord, a0, a1, 0, G1, { out, matOut: siding, matIn: m.plaster, openings: g, cap, lap });
    wall(pen, axis, coord, a0, a1, G1, TOP, { out, matOut: siding, matIn: m.plaster, openings: u, cap, lap });
    faces.push({ axis, coord, out, a0, a1, openings: [...g, ...u] });
    for (const o of [...g, ...u]) {
      if (!o.door) windows.push({ axis, coord, out, a0: o.a0, a1: o.a1, y0: o.y0, y1: o.y1 });
    }
  };
  const gar = H.garage;
  const clearOfGarage = o => o.a1 <= gar.x0 - 0.25 || o.a0 >= gar.x1 + 0.25;
  ext('z', bx1, 1, zin0, zin1,
    [door(fd, F0, 1.6), win(bz0 + 0.9, fd - 1.1), win(fd + 1.1, bz1 - 0.9)],
    [win(bz0 + 1.2, bz0 + 3.4, uY), win(bz1 - 3.4, bz1 - 1.2, uY)]);
  ext('z', bx0, -1, zin0, zin1,
    [door(deckDoorZ, F0, 1.5, 2.42), win(zin0 + 0.5, zt - 0.3)],
    [door(bDoorZ, H1, 1.46), win(bDoorZ + 1.02, bDoorZ + 2.82, uY)]);
  ext('x', bz0, -1, bx0, bx1,
    [door(cfg.sideDoorX), win(px + 2.2, px + 4.2)],
    [win(px + 1.0, px + 3.0, uY), win(fx + 0.6, fx + 2.4, uY)]);
  ext('x', bz1, 1, bx0, bx1,
    [door(cfg.garageDoorX), ...[win(px + 0.4, px + 1.8), win(kx + 0.5, kx + 1.9)].filter(clearOfGarage)],
    [win(px + 1.2, px + 3.0, uY), win(fx + 1.0, fx + 2.1, uY)]);

  // --- interior partitions ----------------------------------------------
  const part = (axis, coord, a0, a1, y0, y1, openings = []) => {
    parts.push({ axis, coord, a0, a1, y0, y1, openings });
    wall(pen, axis, coord, a0, a1, y0, y1, { out: 0, matOut: m.plaster, thick: PI, openings });
    for (const o of openings) if (o.door) doorSeeds(axis, coord, o);
  };
  part('z', px, zin0, zin1, F0, G1, [door(cfg.sideDoorZ), door(stairFoot - 0.2)]);
  part('z', sx1, zin0, zin1, F0, G1, [door(stairHead, F0, 1.4), door(stairFoot)]);
  part('x', pz2, px, kx, F0, G1, [door(px + 1.23)]);
  part('z', kx, pz2, zin1, F0, G1, [door(Math.max(fd, pz2 + 0.86))]);
  part('z', px, zin0, zin1, H1, TOP, [door(stairHead, H1, 1.4), door(pz2 - 0.65, H1)]);
  part('z', sx1, zt, zin1, H1, TOP);
  part('x', zt, sx1, px, H1, TOP);
  part('z', fx, zin0, zin1, H1, TOP, [door(-1.36, H1), door(Math.max(2.04, pz2 + 0.72), H1)]);
  part('x', ufz, fx, xin1, H1, TOP);
  part('x', pz2, px, fx, H1, TOP, [door(px + 1.7, H1)]);

  // --- stairs (16 treads, 17 risers) ------------------------------------
  for (let k = 0; k < 16; k++) {
    pen.box(sx0, F0, zb - (k + 1) * RUN, sx1, F0 + (k + 1) * RISER, zb - k * RUN, m.woodDark, { surf: 'wood' });
  }

  // --- main roof + chimney ----------------------------------------------
  gableRoof(pen, bx0, bx1, bz0, bz1, TOP + 0.12, 1.75, 'x', m.roof, { eave: 0.45, rake: 0.35, gableMat: siding });
  const zmid = (bz0 + bz1) / 2;
  pen.box(bx1 - 2.5, TOP + 0.9, zmid - 0.45, bx1 - 1.7, TOP + 2.8, zmid + 0.45, m.brick);

  // --- garage -----------------------------------------------------------
  const g = H.garage, GT = 0.14, GH = 2.95, gd = H.garageDoor;
  const gDoor = { a0: gd.a0, a1: gd.a1, y0: F0, y1: F0 + 2.4, door: true };
  const gWinX1 = gd.face === 'x+' ? [gDoor] : [win(g.z0 + 1.6, g.z0 + 3.4)];
  const gWinZ1 = gd.face === 'z+' ? [gDoor] : [win(g.x0 + 0.9, g.x1 - 0.9)];
  pen.box(g.x0, 0, g.z0, g.x1, F0, g.z1, m.concrete);
  wall(pen, 'z', g.x1, g.z0, g.z1, 0, GH, { out: 1, matOut: siding, matIn: m.plaster, thick: GT, cap: true, openings: gWinX1 });
  wall(pen, 'z', g.x0, g.z0, g.z1, 0, GH, { out: -1, matOut: siding, matIn: m.plaster, thick: GT, cap: true });
  wall(pen, 'x', g.z1, g.x0 + GT, g.x1 - GT, 0, GH, { out: 1, matOut: siding, matIn: m.plaster, thick: GT, lap: true, openings: gWinZ1 });
  if (gd.face === 'x+') doorSeeds('z', g.x1, gDoor);
  else doorSeeds('x', g.z1, gDoor);
  const garageFaces = [
    { axis: 'z', coord: g.x1, out: 1, a0: g.z0, a1: g.z1, openings: gWinX1 },
    { axis: 'z', coord: g.x0, out: -1, a0: g.z0, a1: g.z1, openings: [] },
    { axis: 'x', coord: g.z1, out: 1, a0: g.x0 + GT * 0.55, a1: g.x1 - GT * 0.55, openings: gWinZ1 },
  ];
  pen.box(g.x0, GH, g.z0, g.x1, GH + 0.14, g.z1, m.plaster);
  // The roof dies into the house wall on the side that touches it (no overhang indoors).
  gableRoof(pen, g.x0, g.x1, g.z0, g.z1, GH + 0.14, 0.95, gd.face === 'x+' ? 'x' : 'z', m.roof, { eave: 0.3, rake: 0.25, gableMat: siding, wallT: GT, steps: 6, ...(gd.face === 'x+' ? { eaveNeg: 0 } : { rakeA0: 0 }) });
  if (gd.face === 'x+') pen.box(g.x1, 0, gd.a0, g.x1 + 4.6, 0.06, gd.a1, m.concrete);
  else pen.box(gd.a0, 0, g.z1, gd.a1, 0.06, g.z1 + 4.2, m.concrete);

  // --- deck -------------------------------------------------------------
  const d = H.deck;
  pen.blocker(d.x0, 0, d.z0, d.x1, DECK_Y, d.z1, { surf: 'wood' }); // visual: deck boards + skirt in the detail pass
  const rail = (x0, z0, x1, z1, y0 = DECK_Y, mat = m.trim) => {
    rails.push([x0, z0, x1, z1, y0, mat]);
    pen.box(x0, y0 + 0.89, z0, x1, y0 + 0.95, z1, mat, { solid: false });
    pen.blocker(x0, y0, z0, x1, y0 + 0.95, z1, { surf: 'wood' });
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(2, Math.round(len / 0.24));
    for (let i = 0; i <= n; i++) {
      const t = i / n, rx = x0 + (x1 - x0) * t, rz = z0 + (z1 - z0) * t;
      pen.box(rx - 0.025, y0, rz - 0.025, rx + 0.025, y0 + 0.89, rz + 0.025, mat, { solid: false });
    }
  };
  rail(d.x0 - 0.03, d.z0, d.x0 + 0.03, d.z1);
  rail(d.x0, d.z0 - 0.03, d.x1, d.z0 + 0.03);
  rail(d.x0, d.z1 - 0.03, d.x0 + 0.5, d.z1 + 0.03);
  pen.box(d.x0 + 0.5, 0, d.z1, d.x1, 0.3, d.z1 + 0.35, m.woodDeck, { surf: 'wood' });
  pen.box(d.x0 + 0.5, 0, d.z1 + 0.35, d.x1, 0.15, d.z1 + 0.7, m.woodDeck, { surf: 'wood' });

  // --- rear balcony + exterior stairs (spawn side) -----------------------
  // Second-floor balcony behind the stair landing, with a covered roof and a
  // staircase running down along the back wall to the deck (16 treads, 17 risers).
  const bxOut = bx0 - 1.95, stx0 = bx0 - 1.7, zEnd = zBal + 16 * ERUN;
  pen.blocker(bxOut, H1 - 0.12, bz0, bx0, H1, zBal, { surf: 'wood' }); // visual: balcony boards in the detail pass
  rail(bxOut - 0.03, bz0, bxOut + 0.03, zBal, H1, m.woodDark);
  rail(bxOut, bz0 - 0.03, bx0, bz0 + 0.03, H1, m.woodDark);
  rail(bxOut, zBal - 0.03, stx0, zBal + 0.03, H1, m.woodDark);
  for (const pz of [bz0 + 0.08, zBal - 0.08]) {
    pen.box(bxOut + 0.02, 0, pz - 0.06, bxOut + 0.14, H1 - 0.12, pz + 0.06, m.woodDark);   // support posts
    pen.box(bxOut + 0.03, H1 + 0.95, pz - 0.04, bxOut + 0.11, H1 + 2.3, pz + 0.04, m.woodDark, { solid: false });
  }
  {
    const depth = bx0 - bxOut + 0.4, len = zBal - bz0 + 0.5, tilt = 0.14;
    const g = new THREE.BoxGeometry(depth, 0.07, len);
    applyBoxUV(g, 2);
    g.rotateZ(tilt); // outer edge lower
    g.translate(bx0 - (depth / 2) * Math.cos(tilt), H1 + 2.42, (bz0 + zBal) / 2);
    pen.geo(g, m.roof);
    pen.blocker(bxOut - 0.2, H1 + 2.2, bz0 - 0.25, bx0, H1 + 2.6, zBal + 0.25, { surf: 'wood' });
  }
  for (let k = 0; k < 16; k++) {
    pen.blocker(stx0, DECK_Y, zBal + k * ERUN, bx0, H1 - (k + 1) * ERISE, zBal + (k + 1) * ERUN, { surf: 'wood' });
  }
  // Outer handrail: posts, sloped top rail and a movement-only guard (bullets pass between the pickets).
  const slope = Math.atan2(16 * ERISE, 16 * ERUN);
  for (let k = 0; k <= 16; k += 4) {
    const pz = zBal + k * ERUN, py = H1 - k * ERISE;
    pen.box(stx0 - 0.03, py, pz - 0.03, stx0 + 0.03, py + 0.95, pz + 0.03, m.woodDark, { solid: false });
  }
  {
    const g = new THREE.BoxGeometry(0.06, 0.07, Math.hypot(16 * ERUN, 16 * ERISE));
    applyBoxUV(g, 2);
    g.rotateX(slope);
    g.translate(stx0, (H1 + DECK_Y) / 2 + 0.97, (zBal + zEnd) / 2);
    pen.geo(g, m.woodDark);
  }
  pen.blocker(stx0 - 0.05, DECK_Y, zBal, stx0, H1 + 0.95, zEnd, { surf: 'wood', noRay: true });

  // --- stoops, planters, porch ------------------------------------------
  for (const s of H.stoops) {
    if (s.z0 === g.z1) continue; // garage apron is covered by the driveway
    pen.blocker(s.x0, 0, s.z0, s.x1, F0, s.z1); // visual: chamfered slab in the detail pass
  }
  for (const e of H.extras) pen.blocker(e.x0, 0, e.z0, e.x1, e.h, e.z1); // visual: planter / step in the detail pass
  dressHouse(kit, { pen, H, siding, faces, garageFaces, DECK_Y, ERISE, ERUN, zBal, bxOut, stx0, zEnd, rails });
  pen.box(bx1, F0 + 2.35, fd - 1.15, bx1 + 1.25, F0 + 2.47, fd + 1.15, m.trim, { surf: 'wood' });
  for (const s of [-1, 1]) pen.box(bx1 + 1.08, 0, fd + s * 1.05 - 0.05, bx1 + 1.18, F0 + 2.35, fd + s * 1.05 + 0.05, m.trim);

  // --- furniture: multi-part pieces that keep the shell's original colliders ---
  buildNuketownFurniture(kit, { pen, px, xin1, zin0, zin1, kx, fx });

  // --- ceiling fixtures (baked GI + halo) --------------------------------
  ceil(px + 3.0, G1, (zin0 + pz2) / 2);
  ceil(px + 2.6, G1, (pz2 + zin1) / 2, { radius: 7.5, gain: 0.7 });
  ceil(kx + 1.4, G1, (pz2 + zin1) / 2, { radius: 7.5, gain: 0.7 });
  ceil((sx1 + px) / 2, G1, 0, { radius: 6.5, gain: 0.6 });
  ceil((sx0 + px) / 2, TOP, (zin0 + zt) / 2, { radius: 6.5, gain: 0.6 });
  ceil((sx1 + px) / 2, TOP, (zt + zin1) / 2, { radius: 7.5, gain: 0.65 });
  ceil((px + fx) / 2, TOP, (zin0 + pz2) / 2);
  ceil((px + fx) / 2, TOP, (pz2 + zin1) / 2);
  ceil((fx + xin1) / 2, TOP, (zin0 + ufz) / 2);
  ceil((fx + xin1) / 2, TOP, (ufz + zin1) / 2, { radius: 6.5, gain: 0.6 });
  ceil((g.x0 + g.x1) / 2, GH, (g.z0 + g.z1) / 2, { radius: 9, gain: 1.15 });

  // --- stairwell: the double-height void over the flight had no fixture at all ---
  ceil((sx0 + sx1) / 2, TOP, (zt + zin1) / 2, { radius: 8, gain: 0.9 });
  for (const k of [2, 7, 12]) sconce(pen, sx0 + 0.07, F0 + (k + 1) * RISER + 1.45, zb - (k + 0.5) * RUN);

  // --- soft furnishings (decoration only, no colliders) ---------------------
  buildNuketownInteriors(kit, { pen, windows, px, sx0, sx1, xin0, xin1, zin0, zin1, zb, zt, pz2, kx, fx, ufz, RISER, RUN });
  dressInterior(kit, { pen, faces, parts, fixtures, px, kx, sx0, sx1, zin0, zin1, pz2, G1, RISER, RUN, zb });

  // --- navigation seeds --------------------------------------------------
  for (let lx = bx0 + 0.55; lx <= bx1 - 0.5; lx += 0.95) {
    for (let lz = bz0 + 0.55; lz <= bz1 - 0.5; lz += 0.95) seed(lx, lz);
  }
  for (let lx = g.x0 + 0.6; lx <= g.x1 - 0.5; lx += 1.0) {
    for (let lz = g.z0 + 0.7; lz <= g.z1 - 0.5; lz += 1.0) seed(lx, lz);
  }
  for (let lx = d.x0 + 0.5; lx <= d.x1 - 0.3; lx += 1.0) {
    for (let lz = d.z0 + 0.5; lz <= d.z1 - 0.3; lz += 1.0) seed(lx, lz);
  }
  for (let lx = d.x0 + 0.7; lx <= d.x1 - 0.4; lx += 0.9) {
    seed(lx, d.z1 + 0.17);
    seed(lx, d.z1 + 0.52);
  }
  for (let lz = zt - 0.45; lz <= zb + 0.5; lz += 0.28) seed((sx0 + sx1) / 2, lz);
  // Balcony door, balcony floor and the exterior stairs.
  for (let lz = bz0 + 0.45; lz <= zBal - 0.2; lz += 0.7) seed((bx0 + bxOut) / 2, lz);
  for (let lz = zBal + 0.14; lz <= zEnd + 0.1; lz += 0.28) seed((stx0 + bx0) / 2, lz);

  passages.push(
    {
      name: `${H.name} indoor stairs`,
      lane: offset => {
        const x = (sx0 + sx1) / 2 + offset;
        return [wp(x, F0, zb + 0.73), wp(x, H1, zt - 0.73)];
      },
    },
    {
      name: `${H.name} outdoor stairs`,
      lane: offset => {
        const x = (stx0 + bx0) / 2 + offset;
        return [wp(x, DECK_Y, zEnd + 0.63), wp(x, H1, zBal - 0.63)];
      },
    },
  );
  return {
    passages,
    pen,
    living: wp(px + 3.0, F0, (zin0 + pz2) / 2),
    upstairs: wp((px + fx) / 2, H1, (zin0 + pz2) / 2),
    garage: wp((g.x0 + g.x1) / 2, F0, (g.z0 + g.z1) / 2),
    balcony: wp((bx0 + bxOut) / 2, H1, (bz0 + zBal) / 2),
  };
}

export function buildNuketownGeometry(materials) {
  const kit = createKit(materials);
  buildGround(kit);
  buildBoundary(kit);
  buildStreet(kit);
  const west = buildHouse(kit, HOUSES.west, materials.sidingGreen, {
    sideDoorX: -2.89, sideDoorZ: -2.2, garageDoorX: -1.05,
  });
  const east = buildHouse(kit, HOUSES.east, materials.sidingYellow, {
    sideDoorX: -0.57, sideDoorZ: -2.4, garageDoorX: -3.02,
  });
  const props = buildNuketownProps(kit, { west, east });
  buildLandscape(kit);

  const anchors = {
    'hp-1': [[0.8, 0, 3.2]],
    'hp-2': [west.living],
    'hp-3': [east.living],
    'hp-4': [west.upstairs],
    'hp-5': [[3.5, 0, 12.6]],
    'west-upstairs': [west.upstairs],
    'east-upstairs': [east.upstairs],
    'west-balcony': [west.balcony],
    'east-balcony': [east.balcony],
    'bus-inside': [props.busInside],
    'truck-inside': [props.truckInside],
  };
  // Spawn hints inside the two back yards (final points are snapped to nav nodes).
  const spawnTargets = {
    0: [[-33, -2], [-36, 1], [-30, 3], [-35, -4], [-31, -1], [-38, 0], [-29, -4], [-32, 2]],
    1: [[33, -2], [36, 1.5], [30, 3.5], [35, -4], [31, 0], [38, 1], [29, -3], [34, 2.5]],
  };
  return {
    colliders: kit.colliders,
    buckets: kit.buckets,
    halos: kit.halos,
    lamps: kit.lamps,
    navSeeds: kit.navSeeds,
    glassPanes: kit.glassPanes,
    passages: [...west.passages, ...east.passages],
    anchors,
    spawnTargets,
    runtimeLamps: props.runtimeLamps,
    zones: [],
  };
}

// Multi-surface navigation graph (ground, both storeys, stairs, decks, garages)
// with yaw-aware support / clearance / walkability tests against the OBB colliders.
export function buildNuketownNavigation(colliders, bounds, { colliderOverlaps, colliderBoundsXZ }, seeds, { step = 1.7, maxLink = 3.9, keepAll = false } = {}) {
  const solids = colliders.filter(c => !c.noMove);
  const CELL = 4, grid = new Map();
  const key = (gx, gz) => `${gx},${gz}`;
  for (const c of solids) {
    const [x0, x1, z0, z1] = colliderBoundsXZ(c);
    for (let gx = Math.floor((x0 - 0.5) / CELL); gx <= Math.floor((x1 + 0.5) / CELL); gx++) {
      for (let gz = Math.floor((z0 - 0.5) / CELL); gz <= Math.floor((z1 + 0.5) / CELL); gz++) {
        const k = key(gx, gz);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(c);
      }
    }
  }
  let stamp = 0;
  const near = (x, z) => {
    stamp++;
    const out = [];
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iz = gz - 1; iz <= gz + 1; iz++) {
        for (const c of grid.get(key(ix, iz)) || []) {
          if (c._stamp !== stamp) { c._stamp = stamp; out.push(c); }
        }
      }
    }
    return out;
  };
  const supports = (x, z) => {
    const ys = [];
    for (const c of near(x, z)) if (c.max[1] < 3.6 && colliderOverlaps(c, x, z, 0.05)) ys.push(c.max[1]);
    return ys;
  };
  const blocked = (x, y, z, r) => {
    for (const c of near(x, z)) {
      if (c.max[1] > y + 0.24 && c.min[1] < y + 1.58 && colliderOverlaps(c, x, z, r)) return true;
    }
    return false;
  };
  const surfaces = (x, z) => {
    const ys = supports(x, z).sort((a, b) => a - b);
    const out = [];
    for (const y of ys) {
      if (out.length && y - out[out.length - 1] < 0.03) continue;
      if (blocked(x, y, z, 0.36)) continue;
      if (out.length && y - out[out.length - 1] <= 0.24) out[out.length - 1] = y;
      else out.push(y);
    }
    return out;
  };
  const walk = (a, b) => {
    const dx = b[0] - a[0], dz = b[2] - a[2], dist = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(dist / 0.2));
    let y = a[1];
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = a[0] + dx * t, z = a[2] + dz * t;
      let best = null;
      for (const s of supports(x, z)) {
        if (s < y - 0.45 || s > y + 0.42) continue;
        if (best === null || s > best) best = s;
      }
      if (best === null || blocked(x, best, z, 0.31)) return false;
      y = best;
    }
    return Math.abs(y - b[1]) < 0.05;
  };

  // Seeds: outdoor grid inside the boundary + explicit interior/stair seeds.
  const all = [...seeds];
  for (let x = bounds.minX + 0.8; x <= bounds.maxX - 0.6; x += step) {
    for (let z = bounds.minZ + 0.8; z <= bounds.maxZ - 0.6; z += step) {
      if (pointInPolygon(x, z, BOUNDARY)) all.push([x, z]);
    }
  }
  const raw = [];
  for (const [x, z] of all) for (const y of surfaces(x, z)) raw.push({ pos: [x, y, z], links: [] });
  const B = Math.ceil(maxLink / CELL) + 1;
  const buckets = new Map();
  raw.forEach((n, i) => {
    const k = key(Math.floor(n.pos[0] / CELL), Math.floor(n.pos[2] / CELL));
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(i);
  });
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    const gx = Math.floor(a.pos[0] / CELL), gz = Math.floor(a.pos[2] / CELL);
    for (let ix = gx - B; ix <= gx + B; ix++) {
      for (let iz = gz - B; iz <= gz + B; iz++) {
        for (const j of buckets.get(key(ix, iz)) || []) {
          if (j <= i) continue;
          const b = raw[j];
          if (Math.abs(a.pos[1] - b.pos[1]) > 0.45) continue;
          const d = Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]);
          if (d > maxLink || d < 0.05) continue;
          if (walk(a.pos, b.pos) && walk(b.pos, a.pos)) { a.links.push(j); b.links.push(i); }
        }
      }
    }
  }
  // Keep the largest connected component.
  const comp = new Int32Array(raw.length).fill(-1);
  let best = -1, bestSize = 0, components = 0;
  const sizes = [];
  for (let i = 0; i < raw.length; i++) {
    if (comp[i] !== -1) continue;
    const id = components++;
    let size = 0;
    const stack = [i];
    comp[i] = id;
    while (stack.length) {
      const u = stack.pop();
      size++;
      for (const v of raw[u].links) if (comp[v] === -1) { comp[v] = id; stack.push(v); }
    }
    sizes.push(size);
    if (size > bestSize) { bestSize = size; best = id; }
  }
  sizes.sort((a, b) => b - a);
  const remap = new Map();
  const nodes = [];
  raw.forEach((n, i) => {
    if (!keepAll && comp[i] !== best) return;
    remap.set(i, nodes.length);
    nodes.push({ pos: n.pos.map(v => Math.round(v * 1e4) / 1e4), links: [], comp: comp[i] });
  });
  raw.forEach((n, i) => {
    if (!remap.has(i)) return;
    nodes[remap.get(i)].links = n.links.filter(j => remap.has(j)).map(j => remap.get(j));
  });
  return { nodes, discarded: raw.length - nodes.length, components, sizes: sizes.slice(0, 8) };
}
