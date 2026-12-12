// Original coachwork. Local +X points at the radiator; +Z is the boarding side.
// No physics here: schoolBus owns all openings, collision and navigation.
import * as T from 'three';
import { createCanvas } from '@napi-rs/canvas';
import { lathe, roundBox } from './nuketown-shapes.mjs';
import { sides, pi, arc, profile, sheet, detailTools } from './nuketown-detail.mjs';

const coachTools = (pen, m) => ({ ...detailTools(pen, m), label: lettering(pen) });

function roof({ pen, m, put, tube, bevel }) {
  // Rolled cant rails flow into a shallow crown. End stations turn down over the caps.
  const crown = [[0, 3.16], [.49, 3.151], [.86, 3.123], [1.01, 3.094], [1.104, 3.052],
    [1.174, 2.996], [1.223, 2.921], [1.248, 2.838], [1.255, 2.77]];
  const cross = [...crown.slice(1).reverse().map(([z, y]) => [-z, y]), ...crown];
  const stations = [[-4.324, .08], [-4.298, .037], [-4.24, .01], [-4.13, 0],
    ...Array.from({ length: 6 }, (_, i) => [-3.52 + 1.08 * i, 0]), [2.54, 0], [2.64, .009], [2.7, .034], [2.726, .08]];
  const section = drop => cross.map(([z, y]) => [z, y - drop * Math.min(1, (y - 2.77) / .2)]);
  pen.geo(sheet(stations.map(([x, drop]) => section(drop).map(([z, y]) => [x, y, z]))), m.busYellow);
  for (const [x, drop] of [stations[0], stations.at(-1)]) {
    const front = x > 0;
    const pts = section(drop).map(([z, y]) => [z, Math.max(front ? 2.8 : 2.77, y)]);
    const cap = new T.ShapeGeometry(profile(pts)).rotateY(front ? pi / 2 : -pi / 2);
    put(cap, m.busYellow, x, 0, 0);
  }
  // Inside liner has its own normals and follows the curve, not a flat slab.
  const liner = cross.map(([z, y]) => [z * .953, 2.77 + (y - 2.77) * .47]);
  pen.geo(sheet(stations.map(([x]) => liner.map(([z, y]) => [x, y, z])), true), m.trim);
  for (let i = 0; i <= 6; i++) {
    const x = -4.06 + 1.08 * i;
    tube(m.busYellow, .012, cross.map(([z, y]) => [x, y + .003, z]));
    tube(m.steel, .015, liner.map(([z, y]) => [x, y - .008, z]));
  }
  for (const s of sides) {
    bevel(m.busBlack, -.8, 2.775, s * 1.257, 7.07, .035, .05);
    bevel(m.trim, -.8, 2.801, s * 1.263, 7.07, .016, .04);
    tube(m.steel, .023, [[-4.17, 2.83, s * .86], [2.54, 2.83, s * .86]]);
    for (const x of [-3.98, -1.9, .26, 2.46])
      tube(m.steel, .014, [[x, 2.83, s * .86], [x, 2.94, s * .88]]);
  }
  for (const x of [-2.56, 1.11]) {
    bevel(m.busBlack, x, 3.161, 0, .79, .036, .64);
    bevel(m.trim, x, 3.189, 0, .765, .042, .62, .02);
    for (let i = -3; i <= 3; i++) bevel(m.steel, x + i * .075, 3.213, 0, .038, .014, .42);
  }
}

function wheel({ pen, m, put, bright, bevel }, x, s) {
  // A continuous revolved section: inner bead, shoulder, twin tread channels,
  // raised sidewall and the return lip of a dished steel wheel.
  const spin = (mat, path, n = 36) => put(lathe(path, n).rotateX(s * pi / 2), mat, x, .5, s * 1.071);
  spin(m.tire, [[.272, -.154], [.4, -.163], [.465, -.149], [.494, -.115], [.5, -.08],
    [.5, -.054], [.487, -.047], [.5, -.04], [.5, .038], [.487, .045], [.5, .052],
    [.5, .103], [.487, .139], [.449, .169], [.389, .187], [.352, .189], [.303, .178], [.277, .15]]);
  spin(m.busBlack, [[.364, .188], [.359, .194], [.353, .189]]);
  spin(bright, [[.269, .13], [.288, .17], [.284, .19], [.264, .194], [.246, .165],
    [.229, .125], [.205, .119], [.153, .145], [.122, .169], [.078, .17]]);
  spin(m.darkMetal, [[.08, .153], [.084, .189], [.064, .212], [.002, .213]], 20);
  pen.cyl(x, .5, s * 1.121, .282, .12, 'z', m.darkMetal, 24);
  for (let i = 0; i < 8; i++) {
    const a = i * pi / 4, c = Math.cos(a), h = Math.sin(a);
    pen.cyl(x + .205 * c, .5 + .205 * h, s * 1.202, .036, .02, 'z', m.busBlack, 10);
    pen.cyl(x + .107 * c, .5 + .107 * h, s * 1.249, .017, .035, 'z', m.steel, 6);
  }
  // Alternating shoulder cuts read even when the wheel is seen edge on.
  for (let i = 0; i < 32; i++) {
    const a = 2 * pi * i / 32;
    const tread = new T.BoxGeometry(.059, .014, .085).rotateY(s * .24).translate(0, .495, s * .092).rotateZ(a);
    put(tread, m.tire, x, .5, s * 1.071);
  }
  bevel(m.tire, x - .58, .38, s * 1.064, .042, .48, .345);
  bevel(m.steel, x - .603, .48, s * 1.064, .016, .044, .32);
}

function arch({ pen, m, tube }, x, s, front) {
  const path = r => arc(24, a => [x - r * Math.cos(a), .5 + r * Math.sin(a)]);
  // Rolled lip wraps right into the wheel bay. Front fenders flare wider.
  const sections = [[.535, front ? .63 : .87], [.535, 1.248], [.543, 1.278],
    [.565, 1.293], [.599, 1.282], [.626, 1.247]];
  pen.geo(sheet(sections.map(([r, z]) => path(r).map(([u, v]) => [u, v, s * z])), s < 0), m.busYellow);
  tube(m.busBlack, .016, path(.536).map(([u, v]) => [u, v, s * 1.266]));
  tube(m.busBlack, .036, path(.545).map(([u, v]) => [u, v, s * .906]));
}

function bonnet({ pen, put, m, press, tube, bright, bevel }) {
  // Unequal stations give the bonnet a tapered waist, rolled shoulders and a
  // falling nose. The radiator and the two wings sit on separate stampings.
  const stations = [[2.67, .793, 1.744], [2.81, .768, 1.735], [3.62, .662, 1.667],
    [4.12, .617, 1.599], [4.22, .597, 1.57], [4.275, .563, 1.52], [4.3, .542, 1.458]];
  const rows = stations.map(([x, w, h]) => {
    const half = [[0, h], [.49 * w, h - .013], [.8 * w, h - .042], [.92 * w, h - .087],
      [.98 * w, h - .15], [w, h - .23], [w, .59]];
    return [...half.slice(1).reverse().map(([z, y]) => [-z, y]), ...half].map(([z, y]) => [x, y, z]);
  });
  pen.geo(sheet(rows), m.busYellow);
  put(new T.ShapeGeometry(profile(rows.at(-1).map(([, y, z]) => [z, y]))).rotateY(pi / 2), m.busYellow, 4.3, 0, 0);
  tube(bright, .012, stations.map(([x, , y]) => [x, y + .004, 0]));
  for (const s of sides) {
    const lip = arc(24, a => [3.27 - .61 * Math.cos(a), .5 + .61 * Math.sin(a)]);
    const outer = [...lip, [4.16, .5], [4.243, .66], [4.255, .98], [4.219, 1.082],
      [4.12, 1.136], [3.57, 1.195], [3.22, 1.218], [2.67, 1.19]];
    press(m.busYellow, outer, s * .53, s * 1.21);
    const shoulder = [[2.67, 1.19], [3.22, 1.218], [3.57, 1.195], [4.12, 1.136], [4.219, 1.082], [4.255, .98]];
    pen.geo(sheet(shoulder.map(([x, y]) => [[.57, .005], [1.13, .013], [1.19, .006], [1.224, -.018], [1.244, -.07]]
      .map(([z, dy]) => [x, y + dy, s * z])), s < 0), m.busYellow);
    press(m.busYellow, outer.map(([x, y], i) => [x, i > 27 ? y - .064 : y]), s * 1.206, s * 1.244);
    for (let i = 0; i < 12; i++) {
      const x = 2.97 + i * .066, w = .768 - (x - 2.81) * .131;
      bevel(m.busBlack, x, 1.354 - i * .006, s * (w + .006), .032, .164, .018);
      bevel(m.busYellow, x - .013, 1.354 - i * .006, s * (w + .018), .026, .17, .024);
    }
    tube(m.busBlack, .009, stations.slice(0, 5).map(([x, w, h]) => [x, h - .234, s * (w + .003)]));
  }
}

// One opaque atlas: enamel boards, fleet lettering and registration plates.
function lettering(pen) {
  const atlas = createCanvas(1024, 512), ctx = atlas.getContext('2d');
  const yellow = '#efac21', ink = '#161c23';
  const tiles = {
    route: [0, 0, 720, 132, 'SCHOOL BUS', yellow, ink],
    fleet: [0, 136, 1024, 106, 'SUN VALLEY  •  DISTRICT  07', ink, yellow],
    exit: [0, 246, 540, 85, 'EMERGENCY EXIT', ink, '#f4eddb'],
    plate: [544, 246, 288, 132, 'SV  042', '#1c3240', '#efe7cd'],
    number: [724, 0, 286, 132, '042', ink, yellow],
    step: [0, 340, 510, 86, 'WATCH YOUR STEP', yellow, ink],
    stop: [0, 430, 720, 80, 'STOP WHEN LIGHTS FLASH', '#f4eddb', '#952b20'],
  };
  for (const [x, y, w, h, text, fg, bg] of Object.values(tiles)) {
    ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
    ctx.lineWidth = 2; ctx.strokeStyle = fg; ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
    ctx.font = '900 ' + Math.floor(h * .86) + 'px Arial, sans-serif';
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h * .53, w - 56);
    for (const dx of [16, w - 16]) for (const dy of [16, h - 16]) {
      ctx.fillStyle = '#77776c'; ctx.beginPath(); ctx.arc(x + dx, y + dy, 4, 0, pi * 2); ctx.fill();
    }
  }
  const map = new T.CanvasTexture(atlas);
  map.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshStandardMaterial({ map, roughness: .38, metalness: .08, vertexColors: true });
  mat.name = 'coach-lettering';
  return (key, x, y, z, width, height, angle) => {
    const [u, v, w, h] = tiles[key], g = new T.PlaneGeometry(width, height), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (u + 2 + uv.getX(i) * (w - 4)) / 1024,
      1 - (v + 2 + (1 - uv.getY(i)) * (h - 4)) / 512);
    pen.geo(g.rotateY(angle).translate(x, y, z), mat);
  };
}

// Sweep a multi-step window gasket around the outside of a clear opening.
function seal({ pen, m, bright }, x, y, z, w, h, angle) {
  const loop = (pad, depth) => {
    const r = .019 + pad, pts = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j <= 3; j++) {
      const a = (i + j / 3) * pi / 2;
      pts.push([(i === 0 || i === 3 ? 1 : -1) * (w / 2 - .019) + r * Math.cos(a),
        (i < 2 ? 1 : -1) * (h / 2 - .019) + r * Math.sin(a), depth]);
    }
    return [...pts, pts[0]];
  };
  const band = (mat, points) => pen.geo(sheet(points.map(p => loop(...p)), true).rotateY(angle).translate(x, y, z), mat);
  band(m.busBlack, [[-.006, -.031], [-.006, .032], [.003, .047], [.022, .049], [.041, .034], [.041, .026]]);
  band(bright, [[.021, .05], [.028, .052], [.036, .049], [.037, .038]]);
}

function flanks(k, s) {
  const { pen, m, press, panel, tube, bright, bevel, label } = k;
  const side = s * 1.25, inner = s * 1.19, angle = s > 0 ? 0 : pi;
  const end = s > 0 ? 1.5 : 2.64;
  // Skirt and return around the rear axle cutout, not a tyre laid on a wall.
  const aperture = arc(24, a => [-2.7 - .603 * Math.cos(a), .5 + .603 * Math.sin(a)]);
  press(m.busYellow, [[-4.24, .5], ...aperture, [end, .5], [end, 1.75], [-4.24, 1.75]], inner, side);
  panel(-4.24, 2.55, inner, end, 2.78, side, m.busYellow);
  const count = s > 0 ? 4 : 6;
  let last = -4.24;
  for (let i = 0; i < count; i++) {
    const a = -3.95 + i * 1.08;
    panel(last, 1.75, inner, a, 2.55, side, m.busYellow);
    seal(k, a + .43, 2.15, s * 1.22, .86, .8, angle);
    bevel(m.busBlack, a + .43, 2.628, s * 1.257, 1.017, .03, .035);
    bevel(bright, a + .43, 1.707, s * 1.27, .972, .035, .048);
    bevel(m.steel, a + .43, 1.73, s * 1.176, .944, .035, .052);
    bevel(m.busBlack, a + .43, 1.741, s * 1.15, .135, .026, .04);
    last = a + .86;
  }
  panel(last, 1.75, inner, end, 2.55, side, m.busYellow);
  // Raised rub rails with rolled beads; lower moulding terminates at the wheel opening.
  const rub = (a, b, y, h) => {
    bevel(m.busBlack, (a + b) / 2, y, s * 1.266, b - a, h, .041);
    for (const t of sides) bevel(m.darkMetal, (a + b) / 2, y + t * h * .245, s * 1.289, b - a - .02, h * .18, .019);
  };
  for (const y of [1.173, 1.613]) rub(-4.25, end, y, .097);
  for (const [a, b] of [[-4.25, -3.33], [-2.07, end]]) rub(a, b, .6, .084);
  for (let i = 0; i < 7; i++) {
    const x = -4.06 + i * 1.08;
    if (x >= end) break;
    const low = Math.abs(x + 2.7) < .62 ? 1.11 : .5;
    panel(x - .005, low, side, x + .005, 1.73, s * 1.254, m.darkMetal);
    for (const y of [.73, .905, 1.085, 1.258, 1.528, 1.795, 2.49, 2.706]) {
      if (y >= low) pen.cyl(x + .026, y, s * 1.253, .009, .01, 'z', m.steel, 6);
    }
  }
  label('fleet', -1.42, 1.39, s * 1.259, 3.58, .282, angle);
  label('number', -3.746, 1.39, s * 1.26, .536, .241, angle);
  for (const x of [-3.907, .858]) {
    bevel(m.busBlack, x, .855, s * 1.26, .175, .092, .033);
    bevel(m.amber, x, .855, s * 1.282, .142, .059, .027);
  }
  bevel(m.busBlack, -.48, .87, s * 1.25, 1.264, .397, .017);
  bevel(m.busYellow, -.48, .87, s * 1.262, 1.236, .369, .019);
  for (const x of [-.88, -.08]) {
    bevel(bright, x, .961, s * 1.279, .104, .062, .021);
    bevel(m.busBlack, x, .96, s * 1.296, .069, .029, .019);
  }
  if (s > 0) {
    panel(2.5, .5, inner, 2.64, 2.78, side, m.busYellow);
    panel(1.5, 2.62, inner, 2.5, 2.78, side, m.busYellow);
    label('step', 2, 2.696, 1.257, .822, .125, 0);
    for (const x of [1.471, 2.529]) {
      bevel(m.busBlack, x, 1.592, 1.254, .054, 2.086, .052);
      tube(bright, .024, [[x, .794, 1.23], [x, .852, 1.32], [x, 1.082, 1.335],
        [x, 1.626, 1.335], [x, 1.834, 1.32], [x, 1.89, 1.23]], 9);
    }
    // Folded entry leaves sit against the jamb, clear of the step.
    for (const x of [2.518, 2.565]) {
      bevel(m.busBlack, x, 1.605, 1.065, .036, 1.944, .32);
      for (const y of [1.176, 2.083]) bevel(m.vehicleGlass, x - .022, y, 1.065, .015, .746, .24);
    }
  }
}

function ends(k) {
  const { pen, m, panel, bevel, soft, dome, label, tube, bright } = k;
  const lamp = (x, y, z, r, mat) => {
    const d = Math.sign(x);
    pen.cyl(x, y, z, r, .052, 'x', m.busBlack, 20);
    pen.cyl(x + d * .029, y, z, r * .89, .023, 'x', bright, 20);
    // Only the convex outward lens is visible inside the bezel.
    const lens = new T.SphereGeometry(1, 16, 4, 0, 2 * pi, 0, pi / 2);
    k.put(lens.rotateZ(-d * pi / 2).scale(r * .25, r * .77, r * .77), mat, x + d * .041, y, z);
  };
  panel(2.64, .5, -1.19, 2.7, 1.75, 1.19, m.busYellow);
  panel(2.64, 2.8, -1.19, 2.7, 2.88, 1.19, m.busYellow);
  panel(-4.3, 2.62, -.45, -4.24, 2.83, .45, m.busYellow);
  seal(k, 2.67, 2.275, 0, 2.1, 1.05, pi / 2);
  // Radiator surround, inset vertical cores, horizontal louvres and central crest.
  soft(bright, 4.294, 1.047, 0, .092, .846, 1.102, .045);
  soft(m.busBlack, 4.331, 1.053, 0, .049, .755, 1.007, .024);
  for (let j = -5; j <= 5; j++) bevel(m.darkMetal, 4.356, 1.052, .084 * j, .013, .729, .015);
  for (let i = 0; i < 10; i++) bevel(bright, 4.365, .727 + .071 * i, 0, .038, .023, .992, .01);
  bevel(bright, 4.387, 1.057, 0, .017, .734, .033);
  dome(bright, 4.4, 1.23, 0, .024, .063, .137);
  dome(m.carTeal, 4.419, 1.23, 0, .014, .048, .112);
  bevel(m.busBlack, 4.321, .525, 0, .207, .271, 2.48, .061);
  bevel(bright, 4.423, .61, 0, .02, .022, 2.341);
  label('plate', 4.43, .514, 0, .398, .176, pi / 2);
  label('exit', -4.309, 2.7, 0, .857, .138, -pi / 2);
  for (const d of sides) {
    const x = d > 0 ? 2.735 : -4.332;
    bevel(m.busBlack, x, 2.945, 0, .066, .228, 1.26, .025);
    label('route', x + d * .035, 2.945, 0, 1.206, .204, d * pi / 2);
    for (const z of [-.191, 0, .191]) {
      bevel(m.busBlack, x - d * .104, 3.132, z, .131, .05, .086);
      dome(m.amber, x - d * .074, 3.16, z, .062, .036, .037);
    }
    for (const s of sides) {
      soft(m.busBlack, x, 2.906, s * .855, .068, .217, .437, .032);
      lamp(x + d * .044, 2.905, s * .756, .091, m.amber);
      lamp(x + d * .044, 2.905, s * .95, .091, m.taillight);
    }
  }
  for (const s of sides) {
    // Solid end posts with rolled outer edges.
    panel(2.64, 1.75, s * 1.05, 2.7, 2.8, s * 1.191, m.busYellow);
    soft(m.busYellow, 2.645, 1.639, s * 1.192, .138, 2.281, .12, .052);
    panel(-4.3, .494, s * .45, -4.24, 2.778, s * 1.195, m.busYellow);
    soft(m.busYellow, -4.244, 1.635, s * 1.19, .133, 2.288, .123, .054);
    soft(m.busYellow, 4.074, 1.095, s * .892, .443, .437, .547, .177);
    lamp(4.292, 1.099, s * .883, .163, m.headlight);
    lamp(4.251, .822, s * .885, .068, m.amber);
    bevel(bright, 4.404, .513, s * .73, .088, .329, .112, .032);
    for (const y of [.48, .57]) pen.cyl(4.431, y, s * 1.022, .02, .015, 'x', m.steel, 6);
    // Two pivot arms per mirror, plus parked wipers along the lower seal.
    for (const y of [1.89, 2.454]) {
      bevel(m.busBlack, 2.712, y, s * 1.139, .048, .081, .092);
      tube(m.busBlack, .017, [[2.729, y, s * 1.14], [2.804, y, s * 1.266],
        [2.865, y, s * 1.43], [2.879, 2.18 + (y - 2.18) * .7, s * 1.445]], 8);
    }
    soft(m.busBlack, 2.878, 2.168, s * 1.445, .104, .439, .225, .048);
    soft(bright, 2.826, 2.215, s * 1.445, .021, .289, .184, .009);
    dome(bright, 2.828, 2.019, s * 1.445, .027, .047, .082);
    pen.cyl(2.719, 1.749, .855 * s, .035, .052, 'x', m.busBlack, 12);
    tube(m.busBlack, .012, [[2.743, 1.749, .855 * s], [2.733, 1.834, .521 * s]]);
    tube(m.busBlack, .017, [[2.722, 1.859, .151 * s], [2.722, 1.813, .889 * s]]);
    // Rear doorway, lamp clusters, handles and split bumpers.
    bevel(m.busBlack, -4.301, 1.585, s * .475, .045, 2.082, .05);
    bevel(m.busBlack, -4.356, .504, s * .865, .179, .255, .756, .044);
    for (const y of [1.173, 1.613]) bevel(m.busBlack, -4.314, y, s * .851, .048, .094, .717);
    for (const [y, mat] of [[.823, m.headlight], [1.003, m.taillight], [1.87, m.taillight], [2.113, m.amber]])
      lamp(-4.312, y, s * 1.014, y > 1.5 ? .109 : .081, mat);
    tube(bright, .021, [[-4.301, .898, s * .557], [-4.38, .977, s * .557],
      [-4.38, 1.715, s * .557], [-4.301, 1.809, s * .557]], 8);
    for (const y of [.72, 1.458, 2.386]) pen.cyl(-4.332, y, s * .489, .023, .14, 'y', bright, 9);
    label('stop', -4.309, 2.515, s * .85, .632, .093, -pi / 2);
    label(s > 0 ? 'number' : 'plate', -4.31, 1.384, s * .877, .46, .195, -pi / 2);
  }
}

function cabin({ pen, m, put, panel, tube, soft, bevel, bright }) {
  // Recessed underframe and rear wheel tubs. The tread plates stop at each well.
  panel(-4.3, .42, -.865, 2.71, .62, .865, m.darkMetal);
  panel(2.7, .424, -.664, 4.31, .64, .664, m.darkMetal);
  for (const s of sides) {
    for (const [a, b] of [[-4.3, -3.288], [-2.112, 2.69]]) panel(a, .51, s * .864, b, .62, s * 1.235, m.darkMetal);
    bevel(m.busBlack, -.056, .387, s * .62, 8.463, .151, .155);
    bevel(m.steel, -.8, .624, s * .649, 6.876, .016, .023);
    soft(m.darkMetal, -2.7, .82, .968 * s, 1.176, .566, .485, .105);
    const railEnd = s > 0 ? 1.47 : 2.615;
    for (const y of [1.204, 1.614]) bevel(m.trim, (railEnd - 4.22) / 2, y, s * 1.181, railEnd + 4.22, .043, .024);
    for (const x of s > 0 ? [-3.3, -2.1, -.9] : [-3.3, -2.1, -.9, .3]) {
      const z = .956 * s;
      const overWheel = x === -3.3;
      const y = overWheel ? 1.161 : .964;
      if (!overWheel) {
        for (const t of sides) tube(m.steel, .023, [[x + .033, .92, z + t * .156], [x + .087, .653, z + t * .156],
          [x + .375, .653, z + t * .156], [x + .429, .92, z + t * .156]]);
      }
      soft(m.fabric, x + .288, y, z, .458, .129, .455, .054);
      put(roundBox(.127, 1.566 - y, .454, .052).rotateZ(.095), m.fabric, x + .06, (y + 1.566) / 2, z);
      tube(bright, .014, [[x + .032, 1.52, z - .145], [x + .032, 1.598, z - .124],
        [x + .032, 1.598, z + .124], [x + .032, 1.52, z + .145]], 7);
      for (const h of [1.213, 1.406]) bevel(m.darkMetal, x - .008 - (h - 1.24) * .095, h, z, .012, .021, .344);
    }
  }
  // Driver's pedestal and forward-facing seat, clear of the central walkway.
  bevel(m.darkMetal, 1.58, .66, -.942, .392, .072, .36);
  pen.cyl(1.58, .859, -.942, .089, .34, 'y', m.steel, 16);
  soft(m.busBlack, 1.581, 1.048, -.942, .489, .136, .46, .057);
  put(roundBox(.132, .609, .459, .056).rotateZ(.124), m.busBlack, 1.382, 1.35, -.942);
  put(roundBox(.061, .482, .382, .026).rotateZ(.124), m.fabric, 1.451, 1.362, -.942);
  for (const z of [-1.089, -.802]) {
    tube(bright, .016, [[1.315, 1.185, z], [1.26, 1.619, z]]);
    tube(m.steel, .022, [[1.436, 1.185, z], [1.504, 1.249, z], [1.715, 1.249, z]]);
  }
  // Driver binnacle, three-spoke wheel, gauge bezels and switch bank.
  soft(m.busBlack, 2.523, 1.451, -.572, .283, .434, 1.154, .094);
  bevel(m.steel, 2.376, 1.474, -.61, .039, .26, .857);
  for (let i = -2; i <= 2; i++) {
    const z = -.61 + i * .151, r = i === 0 ? .092 : .053;
    pen.cyl(2.341, 1.5, z, r, .049, 'x', bright, 16);
    pen.cyl(2.312, 1.5, z, r * .87, .017, 'x', m.busBlack, 16);
    tube(m.headlight, .005, [[2.301, 1.5, z], [2.301, 1.5 + .59 * r, z + i * .21 * r]]);
  }
  tube(m.darkMetal, .036, [[2.479, 1.19, -.88], [2.136, 1.437, -.88]], 12);
  const steering = new T.TorusGeometry(.192, .018, 8, 32).rotateY(-pi / 2).rotateZ(-.55);
  put(steering, m.busBlack, 2.136, 1.437, -.88);
  for (let i = 0; i < 3; i++) {
    const q = new T.Vector3(.19 * Math.cos(i * pi * 2 / 3), .19 * Math.sin(i * pi * 2 / 3), 0)
      .applyAxisAngle(new T.Vector3(0, 1, 0), -pi / 2).applyAxisAngle(new T.Vector3(0, 0, 1), -.55);
    tube(bright, .016, [[2.136, 1.437, -.88], [2.136 + q.x, 1.437 + q.y, -.88 + q.z]]);
  }
  pen.cyl(2.126, 1.447, -.88, .046, .067, 'x', m.busBlack, 14);
  for (let i = 0; i < 6; i++) pen.cyl(2.348, 1.384, -.93 + .054 * i, .012, .036, 'x', i === 2 ? m.taillight : m.busBlack, 8);
  for (let i = 0; i < 2; i++) {
    const y = .62 * (2 - i) / 3, z = 1.25 + .4 * i, x = -4.3 - .4 * i;
    bevel(m.darkMetal, 2, y / 2, z + .2, 1.1, y, .4, .026);
    bevel(m.darkMetal, x - .2, y / 2, 0, .4, y, 1, .026);
    bevel(m.busYellow, 2, y, z + .363, 1.076, .015, .052);
    bevel(m.busYellow, x - .363, y, 0, .052, .015, .976);
    for (let j = 1; j < 6; j++) {
      panel(1.51, y, z + j * .054, 2.49, y + .008, z + j * .054 + .014, m.steel);
      panel(x - j * .054, y, -.45, x - j * .054 + .014, y + .008, .45, m.steel);
    }
  }
}

export function buildBusBody(pen, m) {
  const k = coachTools(pen, m);
  roof(k);
  bonnet(k);
  for (const s of sides) {
    flanks(k, s);
    for (const x of [-2.7, 3.27]) {
      arch(k, x, s, x > 0);
      wheel(k, x, s);
    }
  }
  ends(k);
  cabin(k);
}
