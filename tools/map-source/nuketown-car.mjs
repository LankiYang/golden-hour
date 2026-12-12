// High-detail 1950s sedan. Local +X points at the nose. Visual only: car() owns collision.
import * as T from 'three';
import { lathe } from './nuketown-shapes.mjs';
import { sides, pi, arc, profile, sheet, detailTools, V, face } from './nuketown-detail.mjs';
import { fleetLettering } from './nuketown-truck.mjs';

const AX = 1.4, WR = .34, ARCH = .42;
const archY = x => { const d = Math.abs(Math.abs(x) - AX); return d >= ARCH ? 0 : WR + Math.sqrt(ARCH * ARCH - d * d); };
const tab = (x, t) => {
  for (let i = 1; i < t.length; i++) if (x <= t[i][0]) {
    const [xa, va] = t[i - 1], [xb, vb] = t[i];
    return va + (vb - va) * (x - xa) / (xb - xa);
  }
  return t.at(-1)[1];
};
// Half width, sill height and beltline along the car (nose at +2.2, tail at -2.2).
const W = [[-2.2, .8], [-2.05, .88], [-1.82, .92], [1.82, .92], [2.05, .88], [2.2, .78]];
const Y0 = [[-2.2, .42], [-2.05, .36], [-1.82, .34], [1.82, .34], [2.05, .36], [2.2, .42]];
const Y1 = [[-2.2, .78], [-2.05, .86], [-1.82, .93], [-1.25, .95], [.85, .95], [1.82, .9], [2.05, .84], [2.2, .76]];

function wheel({ pen, m, put, bright }, x, s) {
  // Revolved tyre with a whitewall band, chrome wheel and hub cap, five lugs, shoulder lugs.
  const R = WR, Wd = .24, kr = R / .5, kw = Wd / .352, zc = s * .86;
  const spin = (mat, path, n = 24) => put(lathe(path.map(([r, h]) => [r * kr, h * kw]), n).rotateX(s * pi / 2), mat, x, R, zc);
  spin(m.tire, [[.272, -.154], [.4, -.163], [.465, -.149], [.494, -.115], [.5, -.08],
    [.5, -.054], [.487, -.047], [.5, -.04], [.5, .038], [.487, .045], [.5, .052],
    [.5, .103], [.487, .139], [.449, .169], [.389, .187], [.352, .189], [.303, .178], [.277, .15]]);
  spin(m.trim, [[.44, .176], [.36, .193]]);
  spin(bright, [[.269, .13], [.288, .17], [.284, .19], [.264, .194], [.246, .165],
    [.229, .125], [.205, .119], [.153, .145], [.122, .169], [.078, .17]]);
  spin(m.darkMetal, [[.08, .153], [.084, .189], [.064, .212], [.002, .213]], 12);
  pen.cyl(x, R, zc + s * .05 * kw, .282 * kr, .12 * kw, 'z', m.darkMetal, 16);
  for (let i = 0; i < 5; i++) {
    const a = i * 2 * pi / 5;
    pen.cyl(x + .205 * kr * Math.cos(a), R + .205 * kr * Math.sin(a), zc + s * .131 * kw, .026, .02, 'z', m.busBlack, 6);
  }
  for (let i = 0; i < 24; i++) {
    const a = 2 * pi * i / 24;
    put(new T.BoxGeometry(.05, .012, .07).rotateY(s * .24).translate(0, .495 * kr, s * .092 * kw).rotateZ(a), m.tire, x, R, zc);
  }
}

function body(k, paint) {
  const { pen, m, put, bevel, soft, tube, dome, bright } = k;
  const label = fleetLettering();
  // Pontoon body: one swept section from tail to nose. Over each axle the sill
  // rises with the wheel arch, so the same sheet forms the arch opening.
  const stations = [-2.2, -2.05, -1.82, -1.68, -1.54, -1.4, -1.26, -1.12, -.98, -.6, 0, .6, .98, 1.12, 1.26, 1.4, 1.54, 1.68, 1.82, 2.05, 2.2];
  const rows = stations.map(x => {
    const w = tab(x, W), y1 = tab(x, Y1), yb = Math.max(tab(x, Y0), archY(x)), span = y1 - .14 - yb;
    const half = [[0, yb], [w - .12, yb], [w - .04, yb + Math.min(.05, span * .25)], [w, yb + Math.min(.2, span * .75)],
      [w, y1 - .14], [w - .05, y1 - .05], [w - .16, y1 - .012], [0, y1]];
    return [...half.slice(1).reverse().map(([z, y]) => [-z, y]), ...half].map(([z, y]) => [x, y, z]);
  });
  pen.geo(sheet(rows), paint);
  put(new T.ShapeGeometry(profile(rows[0].map(([, y, z]) => [z, y]))).rotateY(-pi / 2), paint, -2.2, 0, 0);
  put(new T.ShapeGeometry(profile(rows.at(-1).map(([, y, z]) => [z, y]))).rotateY(pi / 2), paint, 2.2, 0, 0);

  // Greenhouse: raked screen and backlight, tumblehome sides, crowned roof.
  const YB = .94;
  const gsec = h => {
    const t = h - YB, kk = Math.min(1, t / .4);
    const half = [[0, h], [.3, h - .004 * kk], [.5, h - .025 * kk], [.62, h - .08 * kk], [.69, YB + .72 * t], [.8, YB]];
    return [...half.slice(1).reverse().map(([z, y]) => [-z, y]), ...half].map(([z, y]) => [z, y]);
  };
  pen.geo(sheet([[-1.25, .98], [-1.07, 1.42], [-.4, 1.45], [.3, 1.45], [.67, 1.42], [.85, .98]].map(([x, h]) => gsec(h).map(([z, y]) => [x, y, z]))), paint);

  // Glass sits proud of the shell inside a rubber gasket.
  const screen = (d, mat, inset, off, hwT, hwB) => {
    const n = V(d * .93, .385, 0), u = V(d * .3786, -.9256, 0);
    const top = V(d * .69, 1.371, 0).addScaledVector(u, inset).addScaledVector(n, off);
    const bot = V(d * .835, 1.0165, 0).addScaledVector(u, -inset).addScaledVector(n, off);
    put(face(V(top.x, top.y, -hwT), V(top.x, top.y, hwT), V(bot.x, bot.y, hwB), V(bot.x, bot.y, -hwB), n), mat, 0, 0, 0);
  };
  for (const d of [1, -1]) {
    screen(d, m.busBlack, 0, .012, .52, .7);
    screen(d, m.vehicleGlass, .035, .024, .48, .66);
  }
  for (const s of sides) {
    const zs = y => s * (.8 - (y - YB) * .11 / .37);
    const side = (x0, x1, y0, y1, off, mat) => put(face(
      V(x0, y0, zs(y0) + s * off), V(x1, y0, zs(y0) + s * off),
      V(x1, y1, zs(y1) + s * off), V(x0, y1, zs(y1) + s * off), V(0, 0, s)), mat, 0, 0, 0);
    side(-1.0, .64, .97, 1.28, .006, m.busBlack);
    side(-.96, -.3, .99, 1.26, .012, m.vehicleGlass);
    side(-.22, .6, .99, 1.26, .012, m.vehicleGlass);
  }

  // Bumpers with overriders and plates, grille, lamps in painted pods.
  const lamp = (x, y, z, r, mat, d) => {
    pen.cyl(x, y, z, r, .05, 'x', m.darkMetal, 18);
    pen.cyl(x + d * .027, y, z, r * .89, .023, 'x', bright, 18);
    put(new T.SphereGeometry(1, 14, 4, 0, 2 * pi, 0, pi / 2).rotateZ(-d * pi / 2).scale(r * .25, r * .77, r * .77), mat, x + d * .039, y, z);
  };
  for (const d of [1, -1]) {
    soft(bright, d * 2.24, .49, 0, .09, .17, 1.84, .04);
    for (const s of sides) soft(bright, d * 2.285, .5, s * .45, .04, .22, .08, .018);
    label(pen, 'plateB', d * 2.287, .49, 0, .3, .13, d * pi / 2);
  }
  soft(bright, 2.205, .62, 0, .05, .26, .92, .03);
  soft(m.busBlack, 2.228, .62, 0, .03, .2, .84, .015);
  for (let j = -4; j <= 4; j++) bevel(m.darkMetal, 2.244, .62, .09 * j, .012, .18, .014);
  for (const y of [.57, .67]) bevel(bright, 2.25, y, 0, .018, .02, .82, .006);
  dome(bright, 2.258, .62, 0, .016, .04, .09);
  for (const s of sides) {
    soft(paint, 2.12, .72, s * .64, .22, .22, .3, .08);
    lamp(2.215, .73, s * .64, .088, m.headlight, 1);
    soft(paint, -2.12, .71, s * .64, .2, .2, .28, .07);
    lamp(-2.215, .72, s * .64, .07, m.taillight, -1);
    lamp(-2.212, .58, s * .7, .035, m.amber, -1);
    // Door seams and handles, side spear, arch mouldings, door mirror.
    for (const x of [-.28, .62]) bevel(m.busBlack, x, .665, s * .923, .01, .33, .006);
    for (const x of [-.36, .54]) bevel(bright, x, .79, s * .927, .12, .026, .026, .006);
    tube(bright, .013, [[-1.95, .73, s * .9], [-1.4, .76, s * .927], [0, .77, s * .927], [1.4, .75, s * .927], [1.95, .71, s * .9]]);
    for (const x of [AX, -AX]) tube(bright, .014, arc(16, a => [x + ARCH * Math.cos(a), WR + ARCH * Math.sin(a), s * .927]));
    pen.cyl(.7, 1.0, s * .86, .012, .1, 'z', bright, 6);
    dome(bright, .7, 1.03, s * .92, .02, .06, .06);
  }
  // Bonnet strip and mascot, cowl vent, boot handle, exhaust.
  tube(bright, .012, [.9, 1.4, 1.82, 2.05, 2.17].map(x => [x, tab(x, Y1) + .004, 0]));
  dome(bright, 2.02, tab(2.02, Y1) + .03, 0, .07, .03, .02);
  bevel(m.busBlack, .92, tab(.92, Y1) + .002, 0, .05, .01, 1.2);
  bevel(bright, -2.205, .66, 0, .02, .03, .2, .006);
  pen.cyl(-2.2, .3, -.45, .028, .2, 'x', m.steel, 8);
}

export function buildCarBody(pen, m, paint) {
  const k = detailTools(pen, m);
  body(k, paint);
  for (const x of [AX, -AX]) for (const s of sides) wheel(k, x, s);
}
