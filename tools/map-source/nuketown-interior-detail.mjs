// Interior architecture detail for the two Nuketown houses: baseboards, door casings
// with switch plates, ceiling fixture frames, kitchen wall cabinet and range hood, wall
// clock, smoke detector and bathroom towel rail. Visual only: no colliders, no seeds.
import { F0, H1, T, TOP } from './nuketown-kit.mjs';
import { cbox } from './nuketown-detail.mjs';
import { lathe } from './nuketown-shapes.mjs';

const PI = 0.1;   // interior partition thickness (nuketown-layout.mjs)

// Flat board on a wall face: coord is the wall plane, dir = +-1 points out of the wall.
function board(pen, axis, coord, dir, s0, s1, y0, y1, depth, mat) {
  if (s1 - s0 < 0.02) return;
  if (axis === 'x') pen.box(s0, y0, coord, s1, y1, coord + dir * depth, mat, { solid: false });
  else pen.box(coord, y0, s0, coord + dir * depth, y1, s1, mat, { solid: false });
}

function spans(a0, a1, cuts) {
  let out = [[a0, a1]];
  for (const [c0, c1] of cuts) {
    out = out.flatMap(([s0, s1]) => {
      const res = [];
      if (c0 > s0) res.push([s0, Math.min(c0, s1)]);
      if (c1 < s1) res.push([Math.max(c1, s0), s1]);
      return res.filter(([p, q]) => q - p > 0.02);
    });
  }
  return out;
}

export function dressInterior(kit, c) {
  const { materials: m } = kit;
  const { pen, faces, parts, fixtures, px, kx, sx0, sx1, zin0, zin1, pz2, G1, RISER, RUN, zb } = c;
  const floors = [F0, H1];

  // ---- baseboards: both faces of every partition, inner face of every exterior wall
  const skirt = (axis, coord, dir, a0, a1, y, cuts) => {
    for (const [s0, s1] of spans(a0, a1, cuts)) board(pen, axis, coord, dir, s0, s1, y, y + 0.09, 0.015, m.trim);
  };
  for (const p of parts) {
    for (const y of floors) {
      if (y < p.y0 - 0.01 || y + 0.09 > p.y1) continue;
      const cuts = p.openings.filter(o => o.y0 < y + 0.09 && o.y1 > y).map(o => [o.a0, o.a1]);
      for (const dir of [-1, 1]) skirt(p.axis, p.coord + dir * PI / 2, dir, p.a0, p.a1, y, cuts);
    }
  }
  for (const f of faces) {
    const a0 = f.axis === 'x' ? f.a0 + T : f.a0, a1 = f.axis === 'x' ? f.a1 - T : f.a1;
    for (const y of floors) {
      const cuts = f.openings.filter(o => o.y0 < y + 0.09 && o.y1 > y).map(o => [o.a0, o.a1]);
      skirt(f.axis, f.coord - f.out * T, -f.out, a0, a1, y, cuts);
    }
  }

  // ---- door casings and switch plates on both faces of every cased opening
  for (const p of parts) {
    for (const o of p.openings) {
      if (o.y0 > p.y0 + 0.05) continue;
      const w = 0.06, d = 0.014;
      for (const dir of [-1, 1]) {
        const face = p.coord + dir * PI / 2;
        board(pen, p.axis, face, dir, o.a0 - w, o.a0, o.y0, o.y1 + w, d, m.trim);
        board(pen, p.axis, face, dir, o.a1, o.a1 + w, o.y0, o.y1 + w, d, m.trim);
        board(pen, p.axis, face, dir, o.a0, o.a1, o.y1, o.y1 + w, d, m.trim);
        board(pen, p.axis, face, dir, o.a1 + 0.12, o.a1 + 0.19, o.y0 + 1.15, o.y0 + 1.27, 0.008, m.trim);
        board(pen, p.axis, face, dir, o.a1 + 0.145, o.a1 + 0.165, o.y0 + 1.18, o.y0 + 1.24, 0.014, m.brass);
      }
    }
  }

  // ---- brass frames around the ceiling light panels, back plates behind the stair sconces
  for (const [x, y, z, size] of fixtures) {
    const hx = size[0] / 2 + 0.025, hz = size[2] / 2 + 0.025, t = 0.03, h = size[1] + 0.02;
    pen.box(x - hx, y - h, z - hz, x + hx, y, z - hz + t, m.brass, { solid: false });
    pen.box(x - hx, y - h, z + hz - t, x + hx, y, z + hz, m.brass, { solid: false });
    pen.box(x - hx, y - h, z - hz + t, x - hx + t, y, z + hz - t, m.brass, { solid: false });
    pen.box(x + hx - t, y - h, z - hz + t, x + hx, y, z + hz - t, m.brass, { solid: false });
  }
  for (const k of [2, 7, 12]) {
    const y = F0 + (k + 1) * RISER + 1.45, z = zb - (k + 0.5) * RUN;
    pen.box(sx0, y - 0.15, z - 0.055, sx0 + 0.012, y + 0.15, z + 0.055, m.brass, { solid: false });
  }

  // ---- kitchen: wall cabinet over the worktop, range hood with duct
  const x0 = px + 3.2, x1 = kx - 0.95, y0 = F0 + 1.45, y1 = F0 + 2.15, z0 = zin1 - 0.36, z1 = zin1 - 0.03;
  cbox(pen, x0, y0, z0, x1, y1, z1, m.woodDark, 0.012);
  const cw = (x1 - x0 - 0.02) / 2;
  for (let i = 0; i < 2; i++) {
    const a = x0 + 0.01 + i * cw, hx = i ? a + 0.06 : a + cw - 0.06;
    pen.box(a + 0.004, y0 + 0.01, z0 - 0.018, a + cw - 0.004, y1 - 0.01, z0, m.woodDark, { solid: false });
    pen.box(hx - 0.008, y0 + 0.08, z0 - 0.045, hx + 0.008, y0 + 0.2, z0 - 0.018, m.brass, { solid: false });
  }
  cbox(pen, px + 2.4, F0 + 1.55, zin1 - 0.5, px + 3.1, F0 + 1.72, zin1 - 0.03, m.steel, 0.02);
  pen.box(px + 2.6, F0 + 1.72, zin1 - 0.3, px + 2.9, G1, zin1 - 0.03, m.steel, { solid: false });

  // ---- kitchen clock on the living-room partition
  {
    const cx = px + 3.6, cy = F0 + 1.95, cz = pz2 + PI / 2 + 0.004;
    const place = g => { g.rotateX(Math.PI / 2); g.translate(cx, cy, cz); pen.geo(g, m.brass); };
    place(lathe([[0, 0], [0.15, 0], [0.15, 0.025], [0.13, 0.03], [0.13, 0.012], [0, 0.012]], 16, 2));
    const dial = lathe([[0.128, 0.0135], [0, 0.0135]], 16, 2);
    dial.rotateX(Math.PI / 2).translate(cx, cy, cz);
    pen.geo(dial, m.trim);
    pen.box(cx - 0.004, cy - 0.005, cz + 0.014, cx + 0.004, cy + 0.1, cz + 0.018, m.darkMetal, { solid: false });
    pen.box(cx - 0.006, cy - 0.004, cz + 0.014, cx + 0.07, cy + 0.004, cz + 0.018, m.darkMetal, { solid: false });
  }

  // ---- smoke detector on the upstairs landing ceiling
  {
    const g = lathe([[0, -0.03], [0.06, -0.03], [0.07, -0.02], [0.07, 0]], 12, 2);
    g.translate(sx1 + 0.75, TOP, zin0 + 1.0);
    pen.geo(g, m.trim);
  }

  // ---- bathroom: towel rail with two towels on the partition behind the tub
  {
    const z = 1.2 + PI / 2, y = H1 + 1.3, a = px + 6.0, b = px + 7.0;
    pen.cyl((a + b) / 2, y, z + 0.06, 0.012, b - a, 'x', m.brass, 8);
    for (const x of [a, b]) pen.box(x - 0.012, y - 0.012, z, x + 0.012, y + 0.012, z + 0.06, m.brass, { solid: false });
    pen.box(a + 0.08, y - 0.5, z + 0.04, a + 0.42, y + 0.02, z + 0.075, m.bedding, { solid: false });
    pen.box(a + 0.52, y - 0.42, z + 0.04, a + 0.86, y + 0.02, z + 0.075, m.curtain, { solid: false });
  }
}
