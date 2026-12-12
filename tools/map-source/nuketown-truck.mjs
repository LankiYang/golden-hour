// High-detail box truck coachwork. Local +X points at the nose; +Z is the side
// with the cargo door. Visual only: boxTruck owns collision, openings and seeds.
import * as T from 'three';
import { createCanvas } from '@napi-rs/canvas';
import { applyBoxUV } from './nuketown-kit.mjs';
import { lathe } from './nuketown-shapes.mjs';
import { sides, pi, arc, profile, sheet, detailTools, V, face } from './nuketown-detail.mjs';

let fleet = null;
// One opaque atlas: fleet name, unit number and registration plates.
export function fleetLettering() {
  if (fleet) return fleet;
  const atlas = createCanvas(1024, 512), ctx = atlas.getContext('2d');
  const white = '#eef0f2', ink = '#1d3550', red = '#a8322a';
  const tiles = {
    name: [0, 0, 1024, 150, 'VALLEY FREIGHT', ink, white],
    tag: [0, 154, 1024, 70, 'LOCAL  &  LONG HAUL  •  EST. 1954', white, ink],
    unit: [0, 228, 300, 150, '17', white, red],
    plateA: [304, 228, 288, 132, 'SV  417', '#efe7cd', '#1c3240'],
    plateB: [596, 228, 288, 132, 'SV  208', '#efe7cd', '#1c3240'],
  };
  for (const [x, y, w, h, text, fg, bg] of Object.values(tiles)) {
    ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
    ctx.lineWidth = 2; ctx.strokeStyle = fg; ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
    ctx.font = '900 ' + Math.floor(h * .86) + 'px Arial, sans-serif';
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h * .53, w - 56);
  }
  const map = new T.CanvasTexture(atlas);
  map.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshStandardMaterial({ map, roughness: .4, metalness: .06, vertexColors: true });
  mat.name = 'truck-lettering';
  fleet = (pen, key, x, y, z, width, height, angle) => {
    const [u, v, w, h] = tiles[key], g = new T.PlaneGeometry(width, height), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (u + 2 + uv.getX(i) * (w - 4)) / 1024, 1 - (v + 2 + (1 - uv.getY(i)) * (h - 4)) / 512);
    pen.geo(g.rotateY(angle).translate(x, y, z), mat);
  };
  return fleet;
}

function chassis({ pen, m, bevel, dome }) {
  // Ladder frame, axles, springs and the tanks that hang off them.
  for (const s of sides) bevel(m.darkMetal, 0, .75, s * .43, 11.2, .3, .09, .02);
  for (const x of [-5.2, -3.8, -2.2, -.6, 1.0, 2.6, 4.2]) bevel(m.darkMetal, x, .75, 0, .1, .22, .86, .015);
  for (const x of [-3.2, -4.4]) {
    pen.cyl(x, .52, 0, .1, 2.3, 'z', m.darkMetal, 12);
    dome(m.darkMetal, x, .52, 0, .25, .25, .27);
    for (const s of sides) bevel(m.steel, x, .69, s * .95, 1.3, .07, .09, .015);
  }
  pen.cyl(4.2, .52, 0, .065, 2.3, 'z', m.darkMetal, 10);
  pen.cyl(-.5, .66, 0, .05, 5.4, 'x', m.steel, 10);
  bevel(m.darkMetal, 3.6, .6, 0, 1.7, .46, .8, .04);
  bevel(m.darkMetal, 5.45, .62, 0, .5, .3, 2.3, .02);
  // Fuel tank with straps on the left, battery box on the right, air tanks and exhaust.
  pen.cyl(.9, .6, -1.0, .27, 1.3, 'x', m.steel, 20);
  for (const x of [.5, 1.3]) pen.cyl(x, .6, -1.0, .279, .05, 'x', m.darkMetal, 20);
  for (const x of [.25, 1.55]) dome(m.steel, x, .6, -1.0, .05, .27, .27);
  bevel(m.darkMetal, .9, .6, 1.0, .8, .42, .5, .03);
  bevel(m.steel, .9, .82, 1.0, .84, .02, .54, .006);
  for (const z of [.62, .82]) pen.cyl(-1.4, .64, z, .1, .8, 'x', m.darkMetal, 12);
  pen.cyl(-1.6, .5, -.72, .045, 5.2, 'x', m.steel, 8);
  pen.cyl(.9, .5, -.72, .11, 1.0, 'x', m.darkMetal, 12);
  for (const s of sides) {
    bevel(m.tire, -5.08, .5, s * 1.2, .03, .62, .46, .008);
    bevel(m.steel, -5.08, .82, s * 1.2, .05, .04, .5, .008);
  }
}

function wheel({ pen, m, put, bright }, x, s) {
  // Revolved tyre and dished wheel, ten lugs and studs, shoulder lugs on the tread.
  const R = .52, W = .36, kr = R / .5, kw = W / .352, zc = s * 1.2;
  const spin = (mat, path, n = 36) => put(lathe(path.map(([r, h]) => [r * kr, h * kw]), n).rotateX(s * pi / 2), mat, x, R, zc);
  spin(m.tire, [[.272, -.154], [.4, -.163], [.465, -.149], [.494, -.115], [.5, -.08],
    [.5, -.054], [.487, -.047], [.5, -.04], [.5, .038], [.487, .045], [.5, .052],
    [.5, .103], [.487, .139], [.449, .169], [.389, .187], [.352, .189], [.303, .178], [.277, .15]]);
  spin(m.busBlack, [[.364, .188], [.359, .194], [.353, .189]]);
  spin(bright, [[.269, .13], [.288, .17], [.284, .19], [.264, .194], [.246, .165],
    [.229, .125], [.205, .119], [.153, .145], [.122, .169], [.078, .17]]);
  spin(m.darkMetal, [[.08, .153], [.084, .189], [.064, .212], [.002, .213]], 20);
  pen.cyl(x, R, zc + s * .05 * kw, .282 * kr, .12 * kw, 'z', m.darkMetal, 24);
  for (let i = 0; i < 10; i++) {
    const a = i * pi / 5, c = Math.cos(a), h = Math.sin(a);
    pen.cyl(x + .205 * kr * c, R + .205 * kr * h, zc + s * .131 * kw, .03, .022, 'z', m.busBlack, 8);
    pen.cyl(x + .107 * kr * c, R + .107 * kr * h, zc + s * .178 * kw, .016, .035, 'z', m.steel, 6);
  }
  for (let i = 0; i < 36; i++) {
    const a = 2 * pi * i / 36;
    const tread = new T.BoxGeometry(.07, .016, .1).rotateY(s * .24).translate(0, .495 * kr, s * .092 * kw).rotateZ(a);
    put(tread, m.tire, x, R, zc);
  }
}

function cab(k) {
  const { pen, m, put, bevel, soft, tube, dome, panel, press, bright } = k;
  const label = fleetLettering();
  // Lower body: side skins with the front wheel arch cut out, floor pan, back and front walls.
  const a0 = pi - Math.asin(.18 / .62), a1 = Math.asin(.18 / .62);
  const archPts = arc(24, a => [4.2 + .62 * Math.cos(a0 + (a1 - a0) * a / pi), .52 + .62 * Math.sin(a0 + (a1 - a0) * a / pi)]);
  for (const s of sides) {
    press(m.truckBlue, [[2.2, .7], ...archPts, [5.2, .7], [5.2, 1.72], [2.2, 1.72]], s * 1.24, s * 1.3);
    tube(m.busBlack, .02, archPts.map(([u, v]) => [u, v, s * 1.305]));
    panel(3.55, .7, s * .8, 4.85, 1.16, s * .82, m.darkMetal);
    panel(3.55, 1.14, s * .8, 4.85, 1.16, s * 1.24, m.darkMetal);
    for (const x of [3.02, 4.98]) bevel(m.busBlack, x, 1.22, s * 1.301, .012, .96, .006);
    bevel(bright, 3.17, 1.56, s * 1.312, .14, .03, .03, .008);
    bevel(bright, 3.7, 1.705, s * 1.304, 3.0, .028, .02, .006);
    label(pen, 'unit', 4.0, 1.28, s * 1.306, .46, .23, s > 0 ? 0 : pi);
    // Running board on two hangers, with grip strips.
    bevel(m.darkMetal, 4.0, .5, s * 1.39, 1.25, .05, .26, .012);
    for (const x of [3.55, 4.45]) bevel(m.darkMetal, x, .6, s * 1.33, .05, .2, .1, .008);
    for (let i = 0; i < 4; i++) bevel(m.steel, 3.55 + i * .3, .527, s * 1.39, .02, .006, .2);
    tube(bright, .016, [[2.9, 1.2, s * 1.3], [2.9, 1.26, s * 1.36], [2.9, 1.86, s * 1.36], [2.9, 1.92, s * 1.3]]);
  }
  dome(bright, 2.6, 1.0, -1.3, .07, .07, .02);
  panel(2.2, .7, -1.24, 2.24, 1.72, 1.24, m.truckBlue);
  panel(5.16, .7, -1.24, 5.2, 1.72, 1.24, m.truckBlue);
  panel(2.24, .7, -1.24, 5.16, .74, 1.24, m.darkMetal);

  // Greenhouse: tumblehome sides, rolled roof corners and a slight crown, capped at both ends.
  const half = [[0, 2.75], [.6, 2.742], [1.0, 2.712], [1.15, 2.668], [1.225, 2.58], [1.25, 2.46], [1.3, 1.72]];
  const cross = [...half.slice(1).reverse().map(([z, y]) => [-z, y]), ...half];
  const section = drop => cross.map(([z, y]) => [z * (1 - drop * .12), y - drop * Math.min(1, (y - 1.72) / .3)]);
  pen.geo(sheet([[2.2, 0], [5.1, 0], [5.17, .02], [5.2, .05]].map(([x, drop]) => section(drop).map(([z, y]) => [x, y, z]))), m.truckBlue);
  put(new T.ShapeGeometry(profile(section(.05))).rotateY(pi / 2), m.truckBlue, 5.2, 0, 0);
  put(new T.ShapeGeometry(profile(section(0))).rotateY(-pi / 2), m.truckBlue, 2.2, 0, 0);

  // Glass sits proud of the shell inside a rubber gasket.
  const quad = (x, y0, y1, z0, z1, dir, mat) => put(face(V(x, y0, z0), V(x, y0, z1), V(x, y1, z1), V(x, y1, z0), dir), mat, 0, 0, 0);
  quad(5.207, 1.74, 2.56, -1.14, 1.14, V(1, 0, 0), m.busBlack);
  quad(5.215, 1.78, 2.52, -1.1, 1.1, V(1, 0, 0), m.vehicleGlass);
  quad(2.193, 1.92, 2.48, -.58, .58, V(-1, 0, 0), m.busBlack);
  quad(2.185, 1.96, 2.44, -.54, .54, V(-1, 0, 0), m.vehicleGlass);
  for (const s of sides) {
    const zAt = y => s * (1.3 - (y - 1.72) * .05 / .74);
    const side = (x0, x1, y0, y1, off, mat) => put(face(
      V(x0, y0, zAt(y0) + s * off), V(x1, y0, zAt(y0) + s * off),
      V(x1, y1, zAt(y1) + s * off), V(x0, y1, zAt(y1) + s * off), V(0, 0, s)), mat, 0, 0, 0);
    side(3.04, 4.98, 1.76, 2.46, .006, m.busBlack);
    side(3.08, 4.24, 1.8, 2.42, .012, m.vehicleGlass);
    side(4.3, 4.94, 1.8, 2.42, .012, m.vehicleGlass);
    // West-coast mirror on two arms, wipers on the screen.
    soft(m.darkMetal, 5.07, 2.16, s * 1.44, .07, .5, .2, .03);
    bevel(bright, 5.032, 2.16, s * 1.44, .012, .44, .16, .004);
    for (const y of [1.96, 2.36]) tube(m.darkMetal, .014, [[5.0, y, s * 1.29], [5.03, y, s * 1.4], [5.07, y, s * 1.44]]);
    pen.cyl(5.228, 1.79, s * .6, .028, .03, 'x', m.busBlack, 10);
    tube(m.busBlack, .011, [[5.232, 1.8, s * .6], [5.232, 2.16, s * .24]]);
    bevel(m.busBlack, 5.232, 2.2, s * .26, .014, .028, .52, .004);
  }
  const visor = new T.BoxGeometry(.3, .025, 2.3).rotateZ(-.28);
  applyBoxUV(visor, 2);
  put(visor, m.darkMetal, 5.31, 2.63, 0);
  // Clearance lamps along the front and rear roof edges.
  const roofY = z => {
    const a = Math.abs(z);
    for (let i = 1; i < half.length; i++) if (a <= half[i][0]) {
      const [z0, y0] = half[i - 1], [z1, y1] = half[i];
      return y0 + (y1 - y0) * (a - z0) / (z1 - z0);
    }
    return 2.75;
  };
  for (const x of [5.0, 2.38]) for (const z of [-.8, -.4, 0, .4, .8]) {
    bevel(m.darkMetal, x, roofY(z) + .006, z, .1, .02, .08, .006);
    dome(m.amber, x, roofY(z) + .018, z, .045, .028, .032);
  }

  // Short nose: falling bonnet with rolled shoulders, louvres and a centre strip.
  const stations = [[5.2, 1.25, 1.7], [5.5, 1.24, 1.672], [5.64, 1.2, 1.61], [5.7, 1.14, 1.5]];
  const rows = stations.map(([x, w, h]) => {
    const h2 = [[0, h], [.6 * w, h - .01], [.86 * w, h - .04], [.96 * w, h - .1], [w, h - .2], [w, .72]];
    return [...h2.slice(1).reverse().map(([z, y]) => [-z, y]), ...h2].map(([z, y]) => [x, y, z]);
  });
  pen.geo(sheet(rows), m.truckBlue);
  put(new T.ShapeGeometry(profile(rows.at(-1).map(([, y, z]) => [z, y]))).rotateY(pi / 2), m.truckBlue, 5.7, 0, 0);
  tube(bright, .012, stations.map(([x, , y]) => [x, y + .004, 0]));
  bevel(m.darkMetal, 5.235, 1.708, 0, .07, .014, 2.2);
  for (const s of sides) {
    for (let i = 0; i < 7; i++) {
      const x = 5.3 + i * .045, w = x <= 5.5 ? 1.25 - (x - 5.2) / 30 : 1.24 - (x - 5.5) * 2 / 7;
      bevel(m.darkMetal, x, 1.25, s * (w + .004), .026, .15, .016);
    }
    bevel(bright, 5.45, 1.38, s * 1.246, .03, .09, .02, .006);
  }
  // Radiator surround with inset cores and louvres, lamps and bumper.
  soft(bright, 5.712, 1.2, 0, .05, .52, 1.24, .03);
  soft(m.busBlack, 5.737, 1.2, 0, .03, .44, 1.14, .015);
  for (let j = -5; j <= 5; j++) bevel(m.darkMetal, 5.754, 1.2, .095 * j, .012, .42, .014);
  for (let i = 0; i < 5; i++) bevel(bright, 5.761, 1.03 + .085 * i, 0, .02, .022, 1.12, .006);
  dome(bright, 5.772, 1.2, 0, .02, .05, .12);
  const lamp = (x, y, z, r, mat, d) => {
    pen.cyl(x, y, z, r, .05, 'x', m.darkMetal, 20);
    pen.cyl(x + d * .027, y, z, r * .89, .023, 'x', bright, 20);
    put(new T.SphereGeometry(1, 16, 4, 0, 2 * pi, 0, pi / 2).rotateZ(-d * pi / 2).scale(r * .25, r * .77, r * .77), mat, x + d * .039, y, z);
  };
  for (const s of sides) {
    soft(m.darkMetal, 5.712, 1.07, s * .92, .05, .27, .38, .03);
    lamp(5.74, 1.07, s * .92, .115, m.headlight, 1);
    lamp(5.715, .88, s * 1.0, .05, m.amber, 1);
    soft(bright, 5.825, .68, s * .5, .05, .34, .09, .02);
    bevel(m.darkMetal, 5.7, .5, s * .8, .1, .1, .08, .01);
  }
  soft(bright, 5.76, .66, 0, .12, .3, 2.6, .05);
  label(pen, 'plateA', 5.823, .66, 0, .38, .17, pi / 2);
}

function cargo(k, C) {
  const { pen, m, bevel, soft, put, bright } = k;
  const { X0, X1, FY, RY, zI, zO, DOOR, REAR } = C;
  const label = fleetLettering();
  const mid = (X0 + X1) / 2, len = X1 - X0, top = 3.75;
  for (const s of sides) {
    // Corner posts, top and bottom rails, rivet rows on every rib.
    for (const x of [X0, X1]) bevel(bright, x, (FY + top) / 2, s * zO, .075, top - FY, .075, .02);
    bevel(bright, mid, 3.72, s * (zO + .005), len, .065, .06, .015);
    bevel(m.steel, mid, 1.105, s * (zO + .004), len, .1, .05, .012);
    for (let x = -4.9; x < 1.6; x += 1.3) {
      if (s > 0 && x + .035 > DOOR[0] && x - .035 < DOOR[1]) continue;
      for (let y = 1.3; y < 3.6; y += .28) for (const t of sides) pen.cyl(x + t * .02, y, s * (zO + .036), .009, .01, 'z', m.steel, 6);
    }
    // Signboard over the ribs carries the fleet name.
    const angle = s > 0 ? 0 : pi;
    bevel(m.truckWhite, -2.95, 2.86, s * (zO + .043), 3.5, .84, .014, .006);
    for (const y of [2.45, 3.27]) bevel(bright, -2.95, y, s * (zO + .046), 3.54, .03, .02, .006);
    for (const x of [-4.71, -1.19]) bevel(bright, x, 2.86, s * (zO + .046), .03, .85, .02, .006);
    label(pen, 'name', -2.95, 3.0, s * (zO + .0515), 3.2, .47, angle);
    label(pen, 'tag', -2.95, 2.62, s * (zO + .0515), 3.2, .22, angle);
    // E-track rails on the inner walls.
    for (const y of [1.9, 2.7]) {
      const segs = s > 0 ? [[X0 + .1, DOOR[0] - .08], [DOOR[1] + .08, X1 - .1]] : [[X0 + .1, X1 - .1]];
      for (const [a, b] of segs) bevel(m.steel, (a + b) / 2, y, s * (zI - .006), b - a, .09, .012, .004);
    }
  }
  // Front wall seam and vents, roof bows outside and in.
  bevel(bright, X1 + .004, 2.4, 0, .05, top - FY, .05, .012);
  for (const z of [-.9, .9]) bevel(m.steel, X1 + .006, 3.3, z, .02, .16, .5, .006);
  for (let x = X0 + .5; x < X1; x += 1.1) {
    bevel(m.truckWhite, x, top + .007, 0, .07, .03, 2.96, .01);
    bevel(m.truckWhite, x, RY - .012, 0, .05, .03, 2.86, .008);
  }
  // Rear frame: door tracks, rolled-up door with its bottom bar, sill, lamps, bumper and underride bar.
  for (const s of sides) {
    bevel(m.steel, X0 + .03, 2.3, s * (REAR - .02), .03, 2.45, .04, .006);
    soft(m.darkMetal, X0 - .02, .68, s * 1.2, .05, .26, .34, .02);
    const lamp = (x, y, z, r, mat) => {
      pen.cyl(x, y, z, r, .05, 'x', m.darkMetal, 16);
      pen.cyl(x - .027, y, z, r * .89, .023, 'x', bright, 16);
      put(new T.SphereGeometry(1, 14, 4, 0, 2 * pi, 0, pi / 2).rotateZ(pi / 2).scale(r * .25, r * .77, r * .77), mat, x - .039, y, z);
    };
    lamp(X0 - .03, .68, s * 1.1, .052, m.taillight);
    lamp(X0 - .03, .68, s * 1.21, .052, m.amber);
    lamp(X0 - .03, .68, s * 1.32, .052, m.headlight);
    bevel(m.darkMetal, X0 + .02, .66, s * .6, .1, .2, .1, .015);
    bevel(m.darkMetal, X0 - .05, .45, s * .8, .06, .2, .08, .01);
  }
  pen.cyl(X0 + .2, 3.46, 0, .075, 2.16, 'z', m.steel, 14);
  bevel(m.darkMetal, X0 + .2, 3.385, 0, .05, .04, 2.16, .01);
  bevel(m.busBlack, X0 + .16, 3.27, .3, .012, .2, .04);
  bevel(m.steel, X0 - .01, FY + .005, 0, .1, .025, 2.2, .006);
  soft(m.steel, X0 - .06, .66, 0, .12, .3, 2.8, .04);
  for (let i = 0; i < 5; i++) bevel(m.darkMetal, X0 - .1 + i * .02, .812, 0, .012, .006, 2.5);
  bevel(m.darkMetal, X0 - .05, .34, 0, .08, .1, 2.4, .015);
  label(pen, 'plateA', X0 - .122, .66, 0, .38, .17, -pi / 2);
  // Side door: jambs, threshold and the leaf folded back against the wall.
  const dh = (FY + C.DH) / 2, dm = (DOOR[0] + DOOR[1]) / 2, dw = DOOR[1] - DOOR[0];
  bevel(m.steel, DOOR[0] - .03, dh, zO, .06, C.DH - FY, .05, .01);
  bevel(m.steel, DOOR[1] + .03, dh, zO, .06, C.DH - FY, .05, .01);
  bevel(m.steel, dm, C.DH + .03, zO, dw + .12, .06, .05, .01);
  bevel(m.steel, dm, FY + .012, zO, dw, .024, .1, .006);
  const lx = DOOR[1] + .6;
  bevel(m.truckWhite, lx, dh, zO + .06, 1.08, C.DH - FY - .08, .034, .012);
  for (const y of [1.4, 2.18, 2.96]) pen.cyl(DOOR[1] + .03, y, zO + .045, .022, .14, 'y', m.steel, 10);
  bevel(m.darkMetal, lx + .42, 2.1, zO + .085, .05, .2, .03, .008);
  for (const [dx, dy] of [[-.5, 1.08], [.5, 1.08], [-.5, 3.22], [.5, 3.22], [0, 1.08], [0, 3.22]]) pen.cyl(lx + dx, dy, zO + .079, .01, .008, 'z', m.steel, 6);
}

function stairs(k, C) {
  const { m, bevel, press } = k;
  const { X0, FY, zO, DOOR } = C;
  // Closed steel flight: side stringers, tread plates with grip strips, risers and a yellow nosing.
  const flight = (steps, z0, z1) => {
    const zc = (z0 + z1) / 2, w = z1 - z0;
    const outline = [[steps[0][0], 0]];
    let prev = 0;
    for (const [x0, x1, y] of steps) {
      outline.push([x0, y], [x1, y]);
      bevel(m.steel, (x0 + x1) / 2, y - .011, zc, x1 - x0 - .01, .03, w - .07, .006);
      for (let i = 1; i < 4; i++) bevel(m.darkMetal, x0 + (x1 - x0) * i / 4, y + .007, zc, .018, .006, w - .12);
      bevel(m.busYellow, x0 + .014, y + .002, zc, .026, .008, w - .07);
      bevel(m.darkMetal, x0 + .012, (prev + y) / 2, zc, .014, y - prev - .03, w - .07);
      prev = y;
    }
    outline.push([steps.at(-1)[1], 0]);
    for (const z of [z0, z1 - .04]) press(m.steel, outline, z, z + .04);
  };
  // Rear stair ramp (6 x 0.175 m) up to the cargo floor.
  flight(Array.from({ length: 6 }, (_, i) => [X0 - (6 - i) * .3, X0 - (5 - i) * .3 - (i === 5 ? .005 : 0), FY / 6 * (i + 1)]), -.9, .9);
  // Side door: a landing at 0.84 m with three 0.21 m steps running back along the body.
  const SR = FY / 5, side = [];
  for (let i = 1; i <= 3; i++) side.push([DOOR[0] - (4 - i) * .4, DOOR[0] - (3 - i) * .4, SR * i]);
  side.push([DOOR[0], DOOR[1], SR * 4]);
  flight(side, zO, zO + .9);
  bevel(m.steel, DOOR[1] - .02, SR * 2 - .02, zO + .45, .02, SR * 4 - .04, .82, .004);
}

function crates(k, C) {
  const { pen, m, bevel, put } = k;
  const { FY } = C;
  // Framed shipping crate: recessed panel core, corner posts, rails and diagonal braces.
  const crate = (x0, y0, z0, x1, y1, z1) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0, h = y1 - y0, t = .055;
    pen.box(x0 + .018, y0, z0 + .018, x1 - .018, y1 - .018, z1 - .018, m.woodCrate, { solid: false });
    for (const sx of sides) for (const sz of sides) bevel(m.woodCrate, cx + sx * (w / 2 - t / 2), y0 + h / 2, cz + sz * (d / 2 - t / 2), t, h, t, .008);
    for (const y of [y0 + t / 2, y1 - t / 2]) {
      for (const sz of sides) bevel(m.woodCrate, cx, y, cz + sz * (d / 2 - .016), w - 2 * t, t, .032, .006);
      for (const sx of sides) bevel(m.woodCrate, cx + sx * (w / 2 - .016), y, cz, .032, t, d - 2 * t, .006);
    }
    for (const sz of sides) {
      const len = Math.hypot(w - 2 * t, h - 2 * t) - .04, ang = Math.atan2(h - 2 * t, w - 2 * t);
      const brace = new T.BoxGeometry(len, .07, .022).rotateZ(sz * ang);
      applyBoxUV(brace, 1.2);
      put(brace, m.woodCrate, cx, y0 + h / 2, cz + sz * (d / 2 - .011));
    }
    for (const x of [cx - w / 4, cx + w / 4]) bevel(m.woodCrate, x, y1 - .009, cz, .07, .018, d - .02, .005);
  };
  crate(-4.3, FY, .35, -3.4, FY + .9, 1.35);
  crate(-2.4, FY, -1.35, -1.5, FY + .7, -.5);
}

export function buildTruckBody(pen, m, C) {
  const k = detailTools(pen, m);
  chassis(k);
  for (const x of [4.2, -3.2, -4.4]) for (const s of sides) wheel(k, x, s);
  cab(k);
  cargo(k, C);
  stairs(k, C);
  crates(k, C);
}
