// Nuketown soft dressing: rugs, pleated curtains, framed art, table lamps, kitchenware,
// plants and stair dressing.
//
// Everything here is decoration only: no colliders are emitted, so navigation, spawns,
// hardpoints and world.json stay exactly as the architectural shell defines them.
// Items stand on existing solid furniture or hang on walls, never on walkable floor.

import * as THREE from 'three';
import { T, F0, H1, applyBoxUV } from './nuketown-kit.mjs';
import { chamferBox, lathe, pleatedPanel, blob } from './nuketown-shapes.mjs';

// Quadrants of the shared art atlas (u0, v0), bottom-left origin.
const ART_QUADRANTS = [[0, 0.5], [0.5, 0.5], [0, 0], [0.5, 0]];

export function buildNuketownInteriors(kit, c) {
  const { materials: m, halos, lamps } = kit;
  const { pen } = c;
  const put = (g, mat, x, y, z) => { g.translate(x, y, z); pen.geo(g, mat); };
  const deco = (x0, y0, z0, x1, y1, z1, mat, opts = {}) =>
    pen.box(x0, y0, z0, x1, y1, z1, mat, { solid: false, ...opts });
  const cbox = (x0, y0, z0, x1, y1, z1, mat, k = 0.012) =>
    put(chamferBox(x1 - x0, y1 - y0, z1 - z0, k), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const cylY = (x, y0, y1, z, r, mat, segs = 10, rTop = r) => {
    const g = new THREE.CylinderGeometry(rTop, r, y1 - y0, segs);
    applyBoxUV(g, 2);
    put(g, mat, x, (y0 + y1) / 2, z);
  };
  const cylX = (x0, x1, y, z, r, mat, segs = 10, open = false) => {
    const g = new THREE.CylinderGeometry(r, r, x1 - x0, segs, 1, open).rotateZ(Math.PI / 2);
    applyBoxUV(g, 2);
    put(g, mat, (x0 + x1) / 2, y, z);
  };
  const cylZ = (x, y, z0, z1, r, mat, segs = 10, open = false) => {
    const g = new THREE.CylinderGeometry(r, r, z1 - z0, segs, 1, open).rotateX(Math.PI / 2);
    applyBoxUV(g, 2);
    put(g, mat, x, y, (z0 + z1) / 2);
  };
  const turned = (pts, x, y, z, mat, segs = 12) => put(lathe(pts, segs), mat, x, y, z);

  // --- rugs (1.4 cm pile, laid on the finished floor) ----------------------
  const rug = (x0, z0, x1, z1, y, mat = m.carpet) => deco(x0, y, z0, x1, y + 0.014, z1, mat);
  rug(c.px + 2.1, c.zin0 + 1.0, c.px + 4.9, c.zin0 + 3.0, F0);        // living room, under the coffee table
  rug(c.sx1 + 0.65, -1.3, c.px - 0.15, 1.3, F0);                      // back hall runner
  rug(c.px + 0.3, c.zin0 + 1.2, c.px + 2.6, c.zin0 + 3.2, H1);        // upstairs lounge
  rug(c.fx + 0.8, c.zin0 + 2.1, c.xin1 - 0.4, c.zin0 + 3.3, H1);     // front bedroom

  // --- pleated curtains on brass rods at every interior window ------------
  for (const w of c.windows) {
    const inner = w.out > 0 ? w.coord - T : w.coord + T;
    const depth = w.out > 0 ? inner - 0.07 : inner + 0.07;
    const rod = w.out > 0 ? inner - 0.13 : inner + 0.13;
    const y0 = w.y0 - 0.05, y1 = w.y1 + 0.12;
    for (const [s0, s1] of [[w.a0 - 0.2, w.a0 + 0.24], [w.a1 - 0.24, w.a1 + 0.2]]) {
      const g = pleatedPanel(s1 - s0, y1 - y0, 4, 0.028);
      if (w.axis === 'z') g.rotateY(Math.PI / 2);
      put(g, m.curtain, w.axis === 'x' ? (s0 + s1) / 2 : depth, (y0 + y1) / 2, w.axis === 'x' ? depth : (s0 + s1) / 2);
    }
    if (w.axis === 'x') cylX(w.a0 - 0.32, w.a1 + 0.32, w.y1 + 0.17, rod, 0.013, m.brass, 6, true);
    else cylZ(rod, w.y1 + 0.17, w.a0 - 0.32, w.a1 + 0.32, 0.013, m.brass, 6, true);
  }

  // --- framed art: canvas plane inside four moulded frame bars ------------
  const picture = (lx, y, lz, w, h, facing, quadrant) => {
    const g = new THREE.PlaneGeometry(w, h);
    const [u0, v0] = ART_QUADRANTS[quadrant % 4];
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * 0.5, v0 + uv.getY(i) * 0.5);
    g.rotateY(facing);
    const nx = Math.sin(facing), nz = Math.cos(facing);
    const ux = Math.cos(facing), uz = -Math.sin(facing);
    g.translate(lx + nx * 0.004, y, lz + nz * 0.004);
    pen.geo(g, m.art);
    const fw = 0.05, ft = 0.03, alongX = Math.abs(ux) > 0.5;
    const bar = (u0b, v0b, u1b, v1b) => {
      const uc = (u0b + u1b) / 2, vc = (v0b + v1b) / 2, du = u1b - u0b, dv = v1b - v0b;
      const b = chamferBox(alongX ? du : ft, dv, alongX ? ft : du, 0.008, 2);
      put(b, m.woodDark, lx + ux * uc + nx * (ft / 2), y + vc, lz + uz * uc + nz * (ft / 2));
    };
    const hw = w / 2, hh = h / 2;
    bar(-hw - fw, -hh - fw, hw + fw, -hh);
    bar(-hw - fw, hh, hw + fw, hh + fw);
    bar(-hw - fw, -hh, -hw, hh);
    bar(hw, -hh, hw + fw, hh);
  };
  picture(c.px + 1.0, F0 + 1.55, c.zin0 + 0.004, 0.8, 0.6, 0, 0);                 // living room, north wall
  picture(c.px + 3.9, F0 + 1.55, c.pz2 - 0.054, 1.0, 0.7, Math.PI, 1);          // living room, kitchen partition
  picture(c.px + 4.25, H1 + 1.55, c.zin0 + 0.004, 0.9, 0.65, 0, 2);              // front bedroom
  picture(c.fx - 0.054, H1 + 1.55, 0.25, 1.0, 0.7, -Math.PI / 2, 3);             // upstairs lounge

  // --- wall-mounted television --------------------------------------------
  cbox(c.px + 0.05, F0 + 1.0, -0.4, c.px + 0.11, F0 + 1.72, 0.8, m.darkMetal, 0.012);
  cbox(c.px + 0.11, F0 + 1.06, -0.34, c.px + 0.118, F0 + 1.66, 0.74, m.vehicleGlass, 0.004);
  cbox(c.px + 0.05, F0 + 0.86, -0.3, c.px + 0.2, F0 + 0.9, 0.7, m.woodDark, 0.008);

  // --- table lamps (turned base, emissive shade, halo and baked warm pool) -
  const tableLamp = (x, y, z, { radius = 3.4, gain = 0.55 } = {}) => {
    turned([[0, 0], [0.075, 0], [0.07, 0.03], [0.03, 0.07], [0.018, 0.26], [0, 0.26]], x, y, z, m.brass, 10);
    turned([[0, 0.24], [0.16, 0.24], [0.11, 0.45], [0, 0.45]], x, y, z, m.bulbWarm, 12);
    const [wx, wz] = pen.toWorld(x, z);
    halos.push({ pos: [wx, y + 0.36, wz], radius: 0.5, color: [1.0, 0.85, 0.6] });
    lamps.push({ pos: [wx, y + 0.36, wz], rgb: [0.42, 0.31, 0.18], radius, bakeGain: gain });
  };
  tableLamp(c.kx + 1.0, F0 + 0.76, c.zin1 - 0.5);            // foyer console
  tableLamp(c.px - 0.29, H1 + 0.85, c.zin1 - 1.0);          // upstairs dresser

  // --- kitchenware on the worktop -----------------------------------------
  const cy = F0 + 0.94, cz = c.zin1 - 0.34, counterStart = c.px + 2.2;
  turned([[0, 0], [0.12, 0], [0.13, 0.02], [0.13, 0.12], [0.12, 0.13], [0, 0.13]], counterStart + 0.47, cy, cz, m.steel, 14);   // stock pot
  turned([[0, 0.13], [0.135, 0.13], [0.12, 0.15], [0.03, 0.16], [0, 0.16]], counterStart + 0.47, cy, cz, m.darkMetal, 14);      // lid
  cylY(counterStart + 0.76, cy, cy + 0.035, cz + 0.04, 0.11, m.ceramic, 14);                                                   // plate stack
  turned([[0, 0], [0.075, 0], [0.085, 0.05], [0.06, 0.16], [0.03, 0.19], [0, 0.19]], counterStart + 0.16, cy, cz - 0.02, m.steel, 12); // kettle
  cbox(counterStart + 0.9, cy, cz - 0.26, counterStart + 1.23, cy + 0.02, cz + 0.02, m.woodCrate, 0.006);                             // chopping board
  turned([[0, 0], [0.06, 0], [0.1, 0.06], [0.105, 0.08], [0.09, 0.08], [0, 0.03]], counterStart + 1.09, cy + 0.02, cz - 0.1, m.ceramic, 12); // bowl
  put(blob(0.045, 1), m.foliage, counterStart + 1.07, cy + 0.11, cz - 0.11);
  put(blob(0.04, 1), m.curtain, counterStart + 1.13, cy + 0.1, cz - 0.08);

  // --- potted plants standing on furniture --------------------------------
  const plant = (x, y, z) => {
    turned([[0, 0], [0.085, 0], [0.11, 0.18], [0.095, 0.18], [0, 0.18]], x, y, z, m.ceramic, 12);
    put(blob(0.16, 1, 1.15), m.foliage, x, y + 0.36, z);
    put(blob(0.11, 1), m.foliage, x + 0.07, y + 0.55, z - 0.04);
    put(blob(0.09, 1), m.foliage, x - 0.06, y + 0.6, z + 0.05);
  };
  plant(c.kx + 1.85, F0 + 0.76, c.zin1 - 0.5);              // foyer console
  plant(c.px + 0.29, F0 + 0.62, -0.1);                      // living room side cabinet

  // --- stair dressing: carpet runner on every tread and riser + handrail ---
  for (let k = 0; k < 16; k++) {
    const z1 = c.zb - k * c.RUN, z0 = z1 - c.RUN, top = F0 + (k + 1) * c.RISER;
    deco(c.sx0 + 0.2, top, z0 + 0.02, c.sx1 - 0.2, top + 0.012, z1 - 0.02, m.carpet);   // tread
    deco(c.sx0 + 0.2, top - c.RISER, z1, c.sx1 - 0.2, top, z1 + 0.012, m.carpet);        // riser
  }
  const railLen = Math.hypot(16 * c.RUN, 16 * c.RISER) + 0.3;
  const rail = new THREE.BoxGeometry(0.05, 0.05, railLen).rotateX(Math.atan2(c.RISER, c.RUN));
  applyBoxUV(rail, 1.6);
  rail.translate(c.sx0 + 0.07, F0 + 8 * c.RISER + 0.95, (c.zb + c.zt) / 2);
  pen.geo(rail, m.woodDark);
  for (const k of [1, 8, 15]) {
    const z = c.zb - (k + 0.5) * c.RUN, y = F0 + (k + 1) * c.RISER + 0.93;
    deco(c.sx0, y - 0.02, z - 0.02, c.sx0 + 0.07, y + 0.02, z + 0.02, m.brass);
  }
}
