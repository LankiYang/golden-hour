// Native grip library coordinates in metres. Baked wrists are weapon-local,
// including those attached to moving parts. Apply only their displacement.
export const compactSockets = {
  smg: {
    hip: { pos: [.112, -.142, -.3], rot: [.03, .07, 0] },
    aim: [0, -.0865, -.166], muzzle: [0, .036, -.3525],
    gripR: [.017, -.042, .003], gripL: [-.029, .0115, -.232],
    magazine: [0, -.034, -.1165], magAxis: [0, -1, 0],
    action: 'chargingHandle', pivot: [0, .0585, -.292], travel: .08, triggerTravel: .004,
  },
  shotgun: {
    hip: { pos: [.104, -.118, -.33], rot: [.035, .095, .09] },
    aim: [0, -.079, -.113], muzzle: [0, .042, -.64],
    gripR: [.019, -.03, .02], gripL: [-.012, -.0131, -.384],
    magazine: [0, .0145, -.2375], port: [0, .0145, -.166], magAxis: [0, 0, 1],
    action: 'pump', pivot: [0, .0145, -.394], travel: .082, triggerTravel: .004,
  },
  pistol: {
    hip: { pos: [.06, -.062, -.3], rot: [.03, .07, -.02] },
    aim: [0, -.0404, -.2985], muzzle: [0, .0235, -.1384],
    gripR: [.004, -.05, .012], gripL: [-.014, -.062, -.006],
    magazine: [0, -.0005, -.017342], magAxis: [0, -.95882, .284015],
    action: 'slide', pivot: [0, .022, -.05], travel: .042, triggerTravel: .003,
  },
};

// The lens plane is shared by the frame, sight picture and reticle. Keep
// model-building dimensions in mm and convert only the camera sockets to m.
const compactMounts = {
  smg: {
    reflex: { u: -31, y: 100, scale: 1 }, holo: { u: -25, y: 102, scale: 1 },
    ends: { suppressor: 465, comp: 390 },
  },
  shotgun: { reflex: { u: 85, y: 97, scale: 1 }, ends: { choke: 689, brake: 714 } },
  pistol: { reflex: { u: -30, y: 53, scale: .72 }, ends: { suppressor: 251, comp: 174 } },
};

export function compactRig(id, build = {}) {
  if (!Object.hasOwn(compactSockets, id)) return;
  const base = compactSockets[id], mount = compactMounts[id];
  const { optic = 'irons', muzzle = 'none', underbarrel } = build;
  const socket = { ...base, sight: null };
  if (muzzle !== 'none') socket.muzzle = [0, base.muzzle[1], -mount.ends[muzzle] / 1000];
  if (id === 'smg' && underbarrel === 'vgrip') socket.gripL = [-.022, -.046, -.230];
  if (id === 'smg' && underbarrel === 'laser') socket.gripL = [-.029, .0115, -.214];
  if (optic !== 'irons') {
    const { u, y, scale } = mount[optic];
    const line = [0, y/1000, -u/1000], eye = [0, line[1], -base.aim[2]];
    const holo = optic === 'holo';
    socket.aim = [0, -line[1], base.aim[2]];
    socket.sight = {
      line, eye, adsDist: eye[2] - line[2], portalZ: line[2],
      portalR: (holo ? .0133 : .012) * scale, reticle: holo ? 'ring' : 'dot', openFrame: true,
    };
  }
  return socket;
}

// Profile coordinates below use the project's armoury convention. U is the
// distance forward (-Z), measured in mm. Profiles are extruded across X.
const steel = [0x545a62, .48, .55], black = [0x2a3032, .51, .43], well = [0x121416, .84, .1];
const grip = [0x333333, .72, .04], rubber = [0x232322, .88, .01], rail = [0x444648, .54, .37];
const alloy = [0xa3a6aa, .37, .69], brass = [0xd89b56, .33, .69], copper = [0xff622d, .47, .31];
const walnut = [0x86573b, .52, .02], stained = [0x5b3525, .65, .02];
const ivory = [0xffe6b8, .62, .05, .31], fibre = [0xaaff82, .47, .03, .86];

// Keep finish and wear in the same opaque draw as the moving mechanisms.
function compactMaterial(T) {
  const material = new T.MeshStandardMaterial({ vertexColors: true });
  material.customProgramCacheKey = () => 'compact-finish-2';
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec4 compactFinish; varying vec4 vFinish; varying vec3 vStock;\n' +
      shader.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\nvFinish = compactFinish; vStock = position;');
    shader.fragmentShader = 'varying vec4 vFinish; varying vec3 vStock;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        // Low-contrast, object-locked stipple without a texture fetch.
        vec3 cell = fract(floor(vStock * 2200.) * vec3(.1031, .1030, .0973));
        cell += dot(cell, cell.yzx + 33.33);
        float fleck = fract((cell.x + cell.y) * cell.z) - .5;
        float fade = 1. - smoothstep(.0006, .002, length(fwidth(vStock)));
        diffuseColor.rgb *= 1. + fleck * .22 * fade;
        if (vFinish.w > .5) {
          float cut = vStock.y * 640. + sin(vStock.z * 36. + 2.1) * 2.2 + vStock.x * 262.;
          float grain = sin(cut + sin(cut * .33) * 2. + sin(vStock.z * 77. + cut * .13));
          float pores = sin(cut * 3.1 + grain * 1.8 + vStock.x * 553.);
          diffuseColor.rgb *= 1. + grain * .13 + pores * .06 * fade;
        }
        totalEmissiveRadiance += diffuseColor.rgb * vFinish.z;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;');
  };
  return material;
}

export function workshop(T, customFinish, painted = false) {
  const surfaces = painted ? [] : null;
  const positions = [], normals = [], colors = [], finish = [], motion = [], index = [];
  const tint = new T.Color();
  let mask = 0;
  function part(channel) { mask = channel; }
  function vertex(point, normal, paint, wear = 1) {
    positions.push(point[0] / 1000, point[1] / 1000, point[2] / 1000);
    normals.push(...normal);
    // The carbine stores the same geometry in its own atlas and rig format.
    if (customFinish) {
      customFinish(point, normal, paint, wear, mask);
      return;
    }
    // Keep sight dots, engraved stamps, cartridge cases and controls bare.
    if (surfaces) surfaces.push(paint === steel || paint === rail ? 255 :
      paint === grip || paint === walnut || paint === stained ? 220 : 0);
    tint.setHex(paint[0]);
    colors.push(tint.r * wear, tint.g * wear, tint.b * wear);
    finish.push(paint[1] * 255, paint[2] * 255, (paint[3] || 0) * 255, paint === walnut ? 255 : 0);
    motion.push(+(mask === 1), +(mask === 2), +(mask === 3));
  }
  function quad(a, b, c, d, paint, wear = 1) {
    const n = new T.Vector3().fromArray(b).sub(new T.Vector3().fromArray(a))
      .cross(new T.Vector3().fromArray(d).sub(new T.Vector3().fromArray(a))).normalize().toArray();
    const i = positions.length / 3;
    vertex(a, n, paint, wear);
    vertex(b, n, paint, wear);
    vertex(c, n, paint, wear);
    vertex(d, n, paint, wear);
    index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  // A single chamfer around each edge catches the sky light on the action.
  function side(paint, profile, width, bevel = .6, x = 0) {
    const loop = profile.map(p => new T.Vector2(...p));
    if (T.ShapeUtils.isClockWise(loop)) loop.reverse();
    const count = loop.length;
    const b = Math.min(bevel, width * .4);
    const inset = loop.map((p, i) => {
      const a = p.clone().sub(loop[(i + count - 1) % count]).normalize();
      const c = loop[(i + 1) % count].clone().sub(p).normalize();
      const s = b / Math.max(.35, 1 + a.dot(c));
      return new T.Vector2(p.x - (a.y + c.y) * s, p.y + (a.x + c.x) * s);
    });
    const faces = T.ShapeUtils.triangulateShape(inset, []);
    const ring = (points, offset) => points.map(p => [x + offset, p.y, -p.x]);
    const left = ring(inset, -width / 2), right = ring(inset, width / 2);
    const lo = ring(loop, b - width / 2), hi = ring(loop, width / 2 - b);
    const start = positions.length / 3;
    for (const p of left) vertex(p, [-1, 0, 0], paint);
    for (const p of right) vertex(p, [1, 0, 0], paint);
    const end = start + count;
    for (const [a, c, d] of faces) index.push(start + d, start + c, start + a, end + a, end + c, end + d);
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      quad(lo[i], lo[j], hi[j], hi[i], paint);
      if (!b) continue;
      quad(left[i], left[j], lo[j], lo[i], paint, 1.35);
      quad(hi[i], hi[j], right[j], right[i], paint, 1.35);
    }
  }
  const box = (paint, u, end, y, top, width, bevel = .5, x = 0) =>
    side(paint, [[u,y],[end,y],[end,top],[u,top]], width, Math.min(bevel, (top-y)*.4, (end-u)*.4), x);
  // Turn a hollow or solid part around the bore. Rings share their smooth
  // radial normals while each turned shoulder keeps a hard, flat face.
  function tube(paint, start, end, y, radius, inner = 0, x = 0, segments = 24) {
    const b = Math.min(.7, (radius - inner) * .28, (end - start) * .25);
    const path = [[inner, end], [radius - b, end], [radius, end-b], [radius, start+b],
      [radius-b, start], [inner, start], [inner, end]];
    turn(paint, path, y, segments, x);
  }
  // A stepped profile avoids overlapping cylinders at the shoulders. For a
  // foregrip rotate the axis downward so the stations measure distance below Y=0.
  function turn(paint, path, y, segments, x = 0, vertical = false) {
    for (let i = 1; i < path.length; i++) {
      const [r0, u0] = path[i - 1], [r1, u1, finish = paint] = path[i];
      if (!r0 && !r1) continue;
      const length = Math.hypot(r1-r0, u1-u0);
      const base = positions.length / 3;
      for (let j = 0; j < segments; j++) {
        const angle = j * 2 * Math.PI / segments, a = Math.cos(angle), s = Math.sin(angle);
        const normal = [a * (u0-u1) / length, s * (u0-u1) / length, (r0-r1) / length];
        if (vertical) {
          const n = [normal[0], normal[2], -normal[1]];
          vertex([a*r0, -u0, -y-s*r0], n, finish);
          vertex([a*r1, -u1, -y-s*r1], n, finish);
        } else {
          vertex([x+a*r0, y+s*r0, -u0], normal, finish);
          vertex([x+a*r1, y+s*r1, -u1], normal, finish);
        }
        const j0 = base + j*2, j1 = base + ((j+1)%segments)*2;
        if (r0) index.push(j0, j1, j1+1);
        if (r1) index.push(j0, j1+1, j0+1);
      }
    }
  }
  // Smooth loft for the shaped walnut stock. Keep the heel, comb and wrist
  // sections continuous so the thumb can wrap across the wrist.
  function loft(paint, stations, section, count = 28) {
    const rings = stations.map(([u, ...data]) => Array.from({ length: count }, (_, j) => {
      const [x, y] = section(2 * Math.PI * j / count, ...data);
      return [x, y, -u];
    }));
    const delta = (a, b) => new T.Vector3(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
    const base = positions.length / 3;
    for (let i = 0; i < rings.length; i++) {
      const here = rings[i], before = rings[i-1] || here, after = rings[i+1] || here;
      for (let j = 0; j < count; j++) {
        const k = (j + 1) % count;
        const tangent = delta(here[k], here[(j+count-1)%count]);
        vertex(here[j], delta(after[j], before[j]).cross(tangent).normalize().toArray(), paint);
        if (i === 0) continue;
        const a = base + i*count + j, b = base + i*count + k;
        index.push(a-count, a, b, a-count, b, b-count);
      }
    }
    for (const end of [false, true]) {
      const loop = end ? rings.at(-1) : rings[0];
      const faces = T.ShapeUtils.triangulateShape(loop.map(([x,y]) => new T.Vector2(x,y)), []);
      const start = positions.length / 3;
      for (const p of loop) vertex(p, [0, 0, end ? -1 : 1], paint);
      for (const [a, b, c] of faces) index.push(start+a, start+(end ? c : b), start+(end ? b : c));
    }
  }
  function pin(paint, u, y, radius, width, x = 0, n = 12) {
    const loop = Array.from({ length: n }, (_, i) => {
      const a = 2*Math.PI*i/n;
      return [u+radius*Math.cos(a), y+radius*Math.sin(a)];
    });
    side(paint, loop, width, Math.min(.35, radius/5), x);
  }
  function screw(x, u, y, r) {
    const out = Math.sign(x);
    pin(black, u, y, r, .85, x);
    pin(steel, u, y, .77*r, .42, x+.36*out);
    pin(well, u, y, r*.37, .12, x+.59*out, 6);
  }
  // Small armory stamps use unlit ink on the metal itself, without separate
  // decal textures, transparent sorting, or extra draw calls.
  function stamp(text, x, start, y, pitch) {
    const glyphs = {
      V: '55552', E: '74747', S: '74717', P: '75744', R: '75765', '9': '75717',
      M: '57555', '1': '26227', '2': '71747', T: '72222', I: '72227', X: '55255',
    };
    const facing = Math.sign(x);
    for (let i = 0; i < text.length; i++) {
      const rows = glyphs[text[i]];
      if (!rows) continue;
      for (let row = 0; row < 5; row++) for (let column = 0; column < 3; column++) {
        if (!(rows[row] & (4 >> column))) continue;
        const u = start + facing * pitch * (i*4+column), t = y - pitch*row;
        const z = -u - facing*pitch;
        quad([x,t-pitch,-u],[x,t-pitch,z],[x,t,z],[x,t,-u], ivory, .63);
      }
    }
  }
  function trigger(u, y, height) {
    part(2);
    side(alloy, [[u,y],[u+4,y],[u+1,y-height*.6],[u+3,y-height],[u-1,y-height],[u-3,y-height*.6]], 6.5, .65);
    part(0);
  }
  function geometry() {
    const g = new T.BufferGeometry();
    g.setIndex(index);
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    if (customFinish) return g;
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    if (surfaces) g.setAttribute('camoMask', new T.Uint8BufferAttribute(surfaces, 1, true));
    g.setAttribute('compactFinish', new T.Uint8BufferAttribute(finish, 4, true));
    g.setAttribute('movingPart', new T.Uint8BufferAttribute(motion, 3));
    return g;
  }
  const mesh = () => new T.Mesh(geometry(), compactMaterial(T));
  return { side, box, tube, turn, loft, pin, screw, stamp, trigger, part, geometry, mesh, quad };
}

// Both projected sights use a real opening. The chamfered hood is one
// continuous section, including its inside walls. The rear edge at the
// sight axis (u, y) is where the view places the collimated reticle.
export function buildOpenSight({ box, side, pin, tube, quad }, optic, u, y, scale = 1) {
  const holo = optic === 'holo';
  const U = a => u + a * scale, Y = a => y + a * scale;
  const half = holo
    ? [[14,-13.5],[18,-9.5],[18,10],[14,14]]
    : [[11,-12],[13.5,-9],[13.5,3],[13,6],[11.7,8.6],[9,10.6],[5,12]];
  const aperture = [...half, ...half.slice().reverse().map(([x,h]) => [-x,h])];
  const depth = holo ? 23 : 7;
  const rings = [[1,0], [1.15,0], [1.2,.7], [1.2,depth-.7], [1.15,depth], [1,depth]];
  const rim = rings.map(([r,d]) => aperture.map(([x,h]) =>
    [x*r*scale, Y(h*r), -U(d + (holo ? 0 : .23*h*r))]));
  const finishes = [black, steel, holo ? rail : black, steel, black, well];
  for (let i = 0; i < rim.length; i++) {
    const a = rim[i], b = rim[(i+1) % rim.length];
    for (let j = 0; j < a.length; j++) {
      const k = (j+1) % a.length;
      quad(a[j], b[j], b[k], a[k], finishes[i]);
    }
  }
  const floor = holo ? -25 : -21, top = holo ? -13.5 : -12;
  const back = holo ? -6 : -10, front = holo ? 67 : 34;
  const width = holo ? 37 : 29;
  box(black, U(back), U(front), Y(floor), Y(floor+4.5), width*scale, scale);
  box(rail, U(back+.7), U(holo ? 26 : front-1), Y(floor+3.5), Y(top), (width-1)*scale, scale);
  for (const s of [-1,1]) {
    const x = s * scale;
    const ear = holo ? [[-4,-21],[27,-21],[24,3],[0,3]] : [[-8,-18],[27,-18],[7,0],[-4,-2]];
    side(black, ear.map(([a,h]) => [U(a), Y(h)]), 4*scale, .6*scale, x*(holo ? 20 : 15.6));
    pin(steel, U(4), Y(-8), 3.2*scale, 1.6*scale, x*(holo ? 22 : 17.5), 10);
    pin(well, U(4), Y(-8), 1.6*scale, .4*scale, x*(holo ? 22.8 : 18.3), 6);
    // Recessed rubber controls with small ivory + and - marks.
    const h = (top + floor) * .5;
    box(rubber, U(back-.35), U(back+1), Y(h-2.8), Y(h+2.8), 7*scale, .55*scale, x*8);
    box(ivory, U(back-.5), U(back-.3), Y(h-.33), Y(h+.33), 3*scale, 0, x*8);
    if (s > 0) box(ivory, U(back-.5), U(back-.3), Y(h-1.5), Y(h+1.5), .65*scale, 0, x*8);
  }
  if (holo) {
    // Forward battery box and ribbed latch below the viewing window.
    box(black, U(25), U(65), Y(-21), Y(-15), 31*scale, 1.5*scale);
    for (let a=48; a<=60; a+=4) box(rail, U(a), U(a+2), Y(-16), Y(-14), 27*scale, .4*scale);
    tube(steel, U(-6.5), U(-5), Y(-19), 3.4*scale, 0, 0, 12);
    tube(well, U(-6.8), U(-6), Y(-19), 1.8*scale, 0, 0, 6);
  }
}

function opticPlate(tools, id, optic) {
  const { u, y, scale } = compactMounts[id][optic];
  const { box } = tools;
  const seat = y - (optic === 'holo' ? 25 : 21)*scale;
  if (id === 'smg') {
    const end = optic === 'holo' ? 47 : 8;
    box(black, -47, end, 65, 72, 26, 1.2);
    box(steel, -45, end-1, 71, seat+.3, 23, .8);
    for (let a=-44; a<end-6; a+=10) box(rail, a, a+6, 71, seat-1, 26, .8);
  } else if (id === 'shotgun') {
    box(steel, 71, 123, 64.5, seat+.3, 24, .7);
    for (const a of [79,115]) {
      tools.pin(black, a, 70, 3.2, 25, 0, 10);
      tools.pin(alloy, a, 70, 1.7, 25.6, 0, 6);
    }
  } else {
    box(black, -39, -3, 34, seat+.3, 25.8, .75);
  }
  buildOpenSight(tools, optic, u, y, scale);
}

function vesper(tools, { magazine, optic = 'irons', stock }) {
  const { side, box, tube, pin, screw, stamp, trigger, part } = tools;
  // Pressed receiver with a recessed breech on the ejection side.
  tube(steel, -74, 170, 50.5, 19);
  box(steel, -74, 170, 16, 50, 38, 2.5);
  box(rail, -58, 94, -12, 18, 33, 1.5);
  box(well, 47, 107, 28, 54, 1.7, .6, 18.9);
  box(alloy, 50, 93, 31, 51, 1.6, .55, 19.5);
  box(black, 56, 88, 41, 45, .5, .2, 20.2);
  stamp('VESPER 9', 19.2, 51, 24, .72);
  stamp('VESPER 9', -19.2, 102, 43, .93);
  for (const sign of [-1,1]) {
    box(black, -59, 26, 43, 49, 1.2, .45, 19*sign);
    box(rail, -57, 22, 44, 47.4, .9, .3, 19.45*sign);
    screw(19*sign, 145, 34, 3.4);
    screw(19*sign, 117, 23, 2.4);
    screw(16.6*sign, -39, 9, 3.8);
  }
  // Dual telescoping stock bars, recoil cap and retaining screws.
  const light = stock === 'light';
  for (const sign of [-1,1]) {
    tube(steel, light ? -139 : -169, 9, 31, 4, 0, 19*sign, 12);
    box(black, -73, 13, 23.5, 37, 6.5, 1.1, 19*sign);
    box(steel, -68, 10, 27, 33, 2, .65, 22*sign);
    tube(alloy, -81, -74, 31, 5.4, 4, 19*sign, 16);
  }
  if (light) {
    // Shortened telescoping rails terminate in an open triangular brace.
    box(rail, -144, -130, 23, 40, 45, 2);
    side(rubber, [[-167,51],[-162,56],[-156,54],[-150,-26],[-155,-32],[-160,-29]], 29, 2);
    for (const x of [-11,11]) {
      side(black, [[-159,54],[-137,40],[-138,31],[-160,44]], 7, 1, x);
      side(black, [[-155,-30],[-130,25],[-139,25],[-157,-17]], 7, 1, x);
    }
    for (let i=0; i<7; i++) box(grip, -161-i*.8, -156-i*.8, -21+i*11, -18+i*11, 30, .6);
    pin(alloy, -137, 31, 3, 46, 0, 6);
  } else {
    side(rubber, [[-187,61],[-184,66],[-168,66],[-161,41],[-161,-27],[-166,-49],[-184,-49],[-187,-44]], 39, 3.5);
    for (let y=-39; y<62; y+=10) box(black, -188, -184, y, y+3, 40, .5);
  }
  box(rail, -81, -68, 16, 52, 39.5, 1.8);
  tube(rail, -81, -69, 50.5, 19.7);
  tube(black, -82, -80, 49.8, 14, 9.5);
  tube(steel, -83, -81, 49.8, 8.8);
  tube(well, -83.3, -83, 49.8, 4.3, 0, 0, 6);
  for (const x of [-13,13]) {
    tube(black, -82.4, -81, 24, 3.6, 0, x, 14);
    tube(alloy, -83, -82.2, 24, 2, 0, x, 6);
  }
  side(grip, [[-16,4],[39,3],[40,-20],[12,-101],[6,-104],[-35,-100],[-39,-95],[-9,-16]], 33, 3);
  side(black, [[36,-12],[49,-41],[78,-42],[96,-33],[96,-28],[78,-38],[51,-37],[40,-12]], 14, 1);
  for (let i=0; i<12; i++) {
    const u = -3-i*2.2, y = -28-i*6;
    side(rubber, [[u,y],[u+35,y+5],[u+34,y+2],[u-1,y-3]], 33.6, .4);
  }
  pin(black, 20, 8, 5.8, 37);
  side(steel, [[18,6],[40,8],[42,12],[19,11]], 3, .5, -19);
  for (const u of [3,8,13]) box(copper, u, u+2, 8, 12, .4, 0, -16.7);
  trigger(64, -11, 25);
  box(rail, 95, 138, -34, 18, 33, 1.4);
  box(black, 94, 139, -34, -28, 34, .65);
  side(black, [[93,-32],[98,-32],[97,-57],[90,-69],[87,-68],[93,-56]], 14, 1);
  pin(steel, 86, 10, 4.6, 37);
  // Vented handguard, cocking tube and the short stepped muzzle.
  tube(black, 170, 352.5, 36, 10, 4.5);
  tube(steel, 315, 328, 36, 12, 9.5);
  tube(rail, 343, 352, 36, 11.4, 9.5, 0, 16);
  tube(rail, 172, 305, 36, 21, 10, 0, 8);
  tube(steel, 168, 312, 58.5, 11);
  for (const sign of [-1,1]) {
    box(grip, 175, 303, 26, 46, 5, 1.6, sign*18.5);
    for (const u of [192,247]) {
      box(steel, u, u+36, 31, 41, 1.2, .5, sign*21);
      box(well, u+2, u+34, 32, 40, .7, .25, sign*21.4);
    }
    box(steel, 175, 303, 46, 55, 5, 1, sign*11);
    for (let u=186; u<294; u+=18) box(well, u, u+11, 48.5, 52.5, .6, .18, sign*13.35);
  }
  for (const u of [170,301]) tube(black, u, u+5, 36, 21.8, 10, 0, 8);
  box(well, 202, 298, 59.5, 65, 3.2, .5, -9.5);
  if (optic === 'irons') {
    // Drum aperture and a guarded front post. The axis clears the aperture.
    box(black, -48, -14, 66, 73, 23, 1);
    box(rail, -42, -19, 73, 79.4, 17, .8);
    tube(black, -35, -28, 86.5, 9, 6);
    tube(steel, -35.5, -34.6, 86.5, 8, 6.7);
    pin(steel, -30, 76, 3.5, 26);
    for (const x of [-9,9]) tube(ivory, -48.3, -47, 70, .92, 0, x, 10);
    box(rail, 299, 313, 47, 76, 15, 1);
    tube(black, 300, 310, 86.5, 13, 10);
    box(black, 303, 307, 74, 86.5, 3, .4);
    tube(fibre, 302, 304, 85.3, 1.35, 0, 0, 12);
  } else {
    opticPlate(tools, 'smg', optic);
    box(rail, 299, 313, 47, 69, 15, 1);
  }
  part(3);
  side(steel, [[289,58],[295,58],[296,68],[288,68]], 21, .8, -11);
  box(black, 286, 298, 63, 76, 24, 2, -25);
  for (let x=-34; x<=-18; x+=4) box(rail, 285, 299, 63, 76.5, 2.2, .7, x);
  part(1);
  const bottom = magazine === 'ext' ? -218 : -158;
  const center = y => 116.5 + .00135 * Math.max(0, -22-y) ** 2;
  const spine = Array.from({length: 13}, (_, i) => 12 + (bottom - 12) * i/12);
  const band = (a, b) => [...spine.map(y => [center(y)+a,y]), ...spine.map(y => [center(y)+b,y]).reverse()];
  side(black, band(-17,17), 21.2, 1.2);
  for (const x of [-10.6,10.6]) {
    for (const rib of [-11,11]) side(steel, band(rib-1.4,rib+1.4), 1, .28, x);
  }
  for (let y=-62; y>bottom+24; y-=32) {
    pin(well, center(y), y, 2.8, 21.8);
    pin(brass, center(y), y, 1.9, 22);
  }
  const heel = center(bottom);
  box(rail, heel-20, heel+20, bottom-3, bottom+3, 26, 1);
  if (magazine === 'fast') {
    for (const u of [heel-14,heel+14]) box(grip, u-2, u+2, bottom-19, bottom, 15, 1);
    box(grip, heel-16, heel+16, bottom-21, bottom-17, 15, 1);
  }
}

function breacher(tools, { magazine, optic = 'irons', stock: furniture }) {
  const { side, box, tube, loft, pin, screw, stamp, trigger, part } = tools;
  // Cross sections follow the existing M12 fire pose, in particular the
  // 35 mm wide neck and the thumb clearance at U = -40 mm.
  const stock = [
    [-295,16.5,-101,20.8,14,14], [-250,20,-90,20.8,14,15], [-200,24,-79,20.4,13,16],
    [-150,27.2,-69,19.6,12,16], [-120,27.5,-70,19,12,16], [-104,25,-74.5,18.8,13,15],
    [-90,20,-81,18.7,14,13], [-78,14,-85,18.6,15,12], [-66,9.2,-86,18.4,16,14],
    [-54,6.8,-81,18,16,20], [-40,6,-67,17.6,16,23], [-26,6.6,-50,17.4,15.5,23],
    [-12,8.5,-33,17.6,15,21], [0,12.8,-18,18.2,14,16], [10,21.5,-6.5,19.2,12,10],
    [23,33,1.5,18.7,9,4],
  ];
  function profile(angle, top, bottom, radius, crown, toe) {
    const a = Math.cos(angle), b = Math.sin(angle);
    const h = Math.abs(b) ** .84;
    return [radius * Math.sign(a) * Math.abs(a) ** .84, b >= 0 ? top-crown*(1-h) : bottom+toe*(1-h)];
  }
  loft(walnut, stock, profile);
  loft(alloy, [[-297,16.5,-101,21,14,14],stock[0]], profile);
  if (furniture === 'heavy') {
    // A deeper recoil pad and fitted leather comb retain the walnut wrist.
    loft(rubber, [[-337,13,-97,16,14,14],[-333,16,-101,21,14,14],[-297,17,-102,21.7,14,14]], profile);
    for (let i=0; i<10; i++) box(grip, -338, -334, -88+i*10, -85+i*10, 32, .7);
    side(stained, [[-285,-44],[-153,-30],[-146,24],[-165,35],[-264,29],[-282,21]], 45, 3);
    side(rubber, [[-284,13],[-150,23],[-154,33],[-170,40],[-267,34],[-284,26]], 47, 3.4);
    for (const a of [-270,-169]) {
      box(black, a, a+11, -37+(a+270)*.14, 20, 46.5, .9);
      pin(brass, a+5.5, -16, 3.3, 47.5, 0, 10);
    }
  } else {
    loft(rubber, [[-311,14,-98,17,14,14],[-309,16,-100,20,14,14],[-297,16.5,-101,20.9,14,14]], profile);
  }
  // Open bottom loading port, inset lifter and fixed tube collar. The shell
  // starts entirely inside the collar and can slide back to the loading port.
  side(steel, [[22,5],[103,5],[103,27],[206,27],[206,3],[228,3],[228,58],[51,58],[37,52],[22,33]], 39, 2.7);
  box(black, 24, 104, .2, 6, 30, 1);
  box(well, 103, 206, 24, 27.5, 29, .5);
  box(alloy, 107, 204, 23, 25, 20, .8);
  box(rail, 206, 231, 2.5, 7, 26, 1.1);
  for (const sign of [-1,1]) {
    box(steel, 101, 209, 4, 30, 6, 1.2, sign*16.5);
    screw(19.55*sign, 60, 19, 3.8);
    screw(19.55*sign, 91, 20, 3.4);
    if (optic !== 'irons') continue;
    // Protective wings either side of the rear ghost ring.
    side(black, [[63,69],[88,69],[84,81],[78,87],[71,83]], 2.4, .65, sign*11.4);
    box(rail, 73, 81, 69, 76, 4, .8, sign*8.6);
    tube(ivory, 62, 63, 68, 1, 0, sign*8.5, 10);
  }
  box(black, 130, 206, 31, 53, 1.6, .7, 19);
  box(alloy, 133, 195, 32, 51, 1.8, .6, 19.5);
  box(steel, 157, 198, 40, 44, .8, .3, 20.2);
  box(rail, 134, 197, 32, 35, .5, .2, 20.4);
  stamp('M12', -19.65, 152, 39, 1.85);
  stamp('M12', 19.65, 68, 42, 1.15);
  // Grooved safety behind the tang, visible just below the aperture.
  side(rail, [[22,32],[39,53],[45,55],[34,54],[21,39]], 16, .65);
  for (let i=0; i<4; i++) box(black, 21+i*3, 24+i*3, 36+i*3.8, 39+i*3.8, 16.8, .45);
  box(copper, 35, 38, 52.5, 54.7, 4, .35);
  side(black, [[30,1],[34,-20],[50,-32],[83,-32],[99,-21],[102,1],[98,1],[95,-18],[82,-28],[51,-28],[38,-18],[34,1]], 16, 1);
  pin(steel, 38, -3, 3.7, 32);
  pin(copper, 38, -3, 2.4, 33);
  trigger(64, 1, 25);
  tube(black, 228, 640, 42, 13.1, 9.2);
  tube(steel, 228, 247, 42, 14.5, 13);
  tube(rail, 622, 639, 42, 13.9, 13);
  const end = magazine === 'ext' ? 626 : 552;
  tube(steel, 226, end, 14.5, 12.5, 11.5);
  tube(black, end, end+12, 14.5, 14);
  tube(rail, end+4, end+11, 14.5, 14.5, 13, 0, 14);
  for (const u of magazine === 'ext' ? [515,590] : [515]) {
    tube(rail, u, u+10, 42, 14.8, 13, 0, 16);
    tube(rail, u, u+10, 14.5, 14.1, 12, 0, 16);
    box(rail, u, u+10, 18, 39, 21, 1.1);
    pin(steel, u+5, 28, 3, 24, 0, 6);
  }
  box(black, 64, 174, 57, 62, 20, .8);
  for (let i=0; i<11; i++) box(rail, 65+i*10, 71+i*10, 61, 66.5, 22, .7);
  if (optic === 'irons') {
    box(black, 62, 90, 65, 71, 24, 1.2);
    tube(black, 74, 78, 79, 8.5, 5.8);
    tube(steel, 73.3, 74.3, 79, 7.8, 6.7);
    side(black, [[597,54],[630,54],[623,65],[608,65]], 15, 1);
    for (const x of [-8,8]) side(rail, [[597,54],[630,54],[621,80],[613,82]], 2, .6, x);
    box(black, 612, 619, 65, 79, 3, .5);
    tube(fibre, 610, 615, 77.5, 1.7, 0, 0, 12);
  } else opticPlate(tools, 'shotgun', optic);
  part(3);
  // The action bars travel into the receiver, clear of the ammunition tube.
  for (const x of [-14.5,14.5]) box(steel, 210, 350, 12, 20, 2.4, .5, x);
  tube(walnut, 314, 474, 14.5, 22.5, 13);
  for (let i = 0; i < 11; i++) tube(stained, 326+12.8*i, 329+12.8*i, 14.5, 23, 22);
  for (const u of [314,467]) tube(walnut, u, u+7, 14.5, 23.8, 22);
  part(1);
  tube([0xa73325, .55, .08], 221.5, 267.5, 14.5, 10.1);
  tube(brass, 207.5, 223.5, 14.5, 10.2);
  tube(brass, 207.5, 210, 14.5, 11.2);
  tube(steel, 207.25, 207.8, 14.5, 3);
}

function strix(tools, { magazine, optic = 'irons' }) {
  const { side, box, tube, pin, screw, stamp, trigger, part } = tools;
  side(grip, [[-3,8],[132,8],[132,-6],[96,-9],[43,-15],[0,-15],[-3,-10]], 26, 1.6);
  side(grip, [[-34,8],[46,8],[44,-16],[26,-36],[4,-101],[-41,-101],[-27,-52],[-10,-10],[-31,-5]], 30, 2.5);
  side(rail, [[22,-32],[60,-35],[74,-40],[89,-39],[96,-32],[96,-6],[90,-6],[88,-28],[83,-33],[75,-34],[61,-30],[22,-27]], 17, 1);
  trigger(67, -10, 19);
  pin(black, 25, -22, 4.2, 32);
  box(steel, 48, 64, 1, 6, 3, .6, -13.5);
  for (const sign of [-1,1]) {
    side(rubber, [[-32,-96],[2,-96],[18,-44],[-16,-44]], 1.1, .35, 15*sign);
    for (let i=0; i<17; i++) {
      const u = -32 + i*.95, y = -94+i*3;
      box(grip, u, u+33, y, y+1.35, 1.2, .38, 15.4*sign);
    }
    screw(13.1*sign, 76, 2.5, 2.3);
    screw(15.2*sign, 5, -3, 2.3);
    box(rubber, 95, 124, -5, 5, 1, .34, 13*sign);
    for (let i=0; i<7; i++) box(grip, 96+4*i, 98+4*i, -4, 4, 1, .25, 13.4*sign);
  }
  for (const u of [102,110,118,126]) box(rail, u, u+4.5, -12.8, -6, 20.6, .6);
  tube(alloy, 45, 138.4, 23.5, 7.8, 4.5);
  tube(black, 111, 137.8, 14, 3.8);
  part(3);
  // The slide and both sight blades recoil as one piece. A shallow cutout
  // in its top shows the breech while the barrel remains in the frame.
  side(steel, [[-40,8.5],[137,8.5],[137,33],[134,35],[52,35],[52,28],[19,28],[19,35],[-38,35],[-40,32]],25.8,1.9);
  box(rail, 19, 52, 26, 34, 21, 1.4);
  box(black, 20, 51, 29, 34.4, 16, .8);
  box(rail, 66, 132, 34.6, 35.5, 14, .28);
  box(rail, -26, 12, 34.6, 35.5, 14, .28);
  for (const sign of [-1,1]) {
    // Angled serrations run across both gripping zones.
    for (const start of [-36,92]) for (let i=0; i<7; i++) {
      const u = start+i*4.6;
      side(black, [[u,12],[u+2.6,12],[u+5.6,31],[u+3,31]], .9, .26, 12.95*sign);
    }
    stamp('STRIX 9', 13*sign, sign > 0 ? 17 : 72, 23.5, 1.1);
  }
  box(rail, -41, -38, 10, 32, 20, 1.1);
  box(black, -41.7, -40, 11.5, 30.5, 17, .6);
  for (let i=0; i<5; i++) box(rail, -42, -41.1, 13+i*2.9, 14+i*2.9, 14.5, .2);
  tube(steel, -42.3, -40, 27.4, 2.4, 0, 0, 14);
  tube(well, -42.5, -42.2, 27.4, 1.4, 0, 0, 6);
  if (optic === 'irons') {
    box(black, -39, -30, 34, 36.5, 20, .5);
    for (const x of [-6.2,6.2]) {
      box(black, -39, -30, 35, 40.8, 7, .7, x);
      tube(ivory, -39.4, -38.4, 38.5, 1.12, 0, x, 12);
    }
    box(black, 121, 131, 34, 40.8, 3.8, .45);
    tube(fibre, 120.5, 122, 39.1, 1.35, 0, 0, 12);
  } else opticPlate(tools, 'pistol', optic);
  part(1);
  const ext = magazine === 'ext', y = ext ? -122 : -102;
  const front = h => 2.1 + (h + 108) * .2962;
  side(steel, [[front(0),0],[front(y),y],[front(y)-33.2,y],[front(0)-33.2,0]],22.2,1.1);
  side(black, [[8,-101],[ext ? 1:7,ext ? -131:-108.6],[ext ? -40:-35,ext ? -131:-108.6],[-33,-101]],26,1);
  if (ext) for (let i=0; i<4; i++) box(grip, -32-i, 4-i, -109-i*5, -106-i*5, 26.6, .7);
  for (let h=-32; h>-97; h-=13) {
    pin(well, front(h)-17, h, 2.5, 22.7);
    pin(brass, front(h)-17, h, 1.7, 22.9);
  }
  tube(brass, 3, 28, 1.8, 4.7, 0, 0, 14);
  tube(copper, 25, 32, 1.8, 4.1, 0, 0, 12);
}

function verticalGrip({ box, pin, turn }) {
  box(black, 206, 268, 4, 20, 24, 1.4);
  box(rail, 209, 265, 1, 11, 33, 1.8);
  for (const u of [216,258]) pin(steel, u, 6, 2.8, 34, 0, 6);
  const path = [[0,98],[17,98],[19,96],[19,91],[16,87]];
  for (let d=83; d>=19; d-=8) {
    path.push([16,d,grip], [15.3,d-1], [15.3,d-3,rubber], [16,d-4]);
  }
  path.push([16,10,grip],[20,5],[20,1],[17,-2],[0,-2]);
  turn(black, path, 237, 20, 0, true);
}

// The M12 carries its emitter in front of the moving pump. The pistol's
// clamp sits below the fixed accessory rail, clear of slide and trigger.
const emitter = [0xff3326, .26, .08, 1];
function laserModule({ box, side, pin, tube }, id) {
  const [u,y] = id === 'smg' ? [283, 11] : id === 'shotgun' ? [513, -3] : [96, -13];
  box(steel, u+1, u+32, y-5, y+(id === 'pistol' ? 2 : 9), 21, 1);
  box(black, u, u+33, y-7, y-.5, 27, .9);
  side(rail, [[u,y-5],[u+36,y-5],[u+36,y-22],[u+8,y-22],[u,y-15]], 24, 1.9);
  pin(black, u+9, y-6, 3.2, 28, 0, 10);
  pin(alloy, u+9, y-6, 1.8, 28.6, 0, 6);
  for (const x of [-12,12]) {
    box(grip, u+13, u+32, y-18, y-8, 1.2, .5, x);
    for (let a=15; a<=28; a+=4) box(black, u+a, u+a+2, y-17, y-9, 2, .3, x);
    box(emitter, u+6, u+10, y-14, y-12, 1, .2, x);
  }
  tube(black, u+35, u+41, y-13, 8, 4, 0, 12);
  tube(well, u+35, u+40, y-13, 4.2, 0, 0, 12);
  tube(emitter, u+39, u+40.5, y-13, 2.7, 0, 0, 10);
}

function muzzleDevice({ tube, turn, side }, id, muzzle) {
  const [, y, z] = compactSockets[id].muzzle;
  const axis = y*1000, start = -z*1000, end = compactMounts[id].ends[muzzle];
  const pistol = id === 'pistol', shotgun = id === 'shotgun';
  const bore = shotgun ? 9.2 : 4.5;
  if (muzzle === 'suppressor') {
    // A stepped locking collar, recessed bands and an open end cap.
    const r = pistol ? 15 : 19;
    turn(black, [
      [bore,end],[r-6,end,steel],[r-6,end-1],[r-3,end-1,well],[r-3,end],[r-1,end,rail],[r,end-1.5],
      [r,end-9],[r-.7,end-10],[r-.7,end-12,well],[r,end-13],[r,start+28],
      [r-.7,start+27],[r-.7,start+25,well],[r,start+24],[r,start+19],[r-3,start+16,rail],
      [r-3,start+6],[r-5,start+4],[r-5,start],[bore,start],[bore,end,well],
    ], axis, 24);
    tube(rail, start+6, start+15, axis, r-1, r-3.5, 0, 12);
  } else if (muzzle === 'choke') {
    turn(steel, [
      [bore,end],[13,end],[14,end-1],[14,end-6],[12.5,end-7],[12.5,start+4],[14,start+3],
      [14,start],[bore,start],[bore,end,well],
    ], axis, 20);
    tube(rail, end-24, end-9, axis, 14.5, 12, 0, 16);
    tube(black, end-29, end-26, axis, 13, 12, 0, 16);
  } else {
    // Exposed side ports between baffles, with solid top and bottom bridges.
    const r = shotgun ? 18.5 : pistol ? 12 : 14.5;
    const ports = shotgun ? 3 : 2, span = (end-start)/(ports+1);
    tube(black, start, start+span, axis, r, bore, 0, 16);
    for (let i=1; i<=ports; i++) {
      const baffle = start+(i+1)*span;
      tube(rail, baffle-.36*span, baffle, axis, r, bore, 0, 16);
    }
    for (const sign of [-1,1]) {
      const a = axis+sign*(bore+1), b = axis+sign*(r-.6);
      side(black, [[start+3,a],[end-1,a],[end-2,b],[start+6,b]], r, 1);
    }
    tube(steel, start+2, start+5, axis, r+.6, r-.6, 0, 16);
  }
}

export function buildCompactMesh(T, id, build) {
  const tools = workshop(T, null, build.camo && build.camo !== 'factory');
  ({ smg: vesper, shotgun: breacher, pistol: strix })[id](tools, build);
  tools.part(0);
  if (build.underbarrel === 'vgrip') verticalGrip(tools);
  if (build.underbarrel === 'laser') laserModule(tools, id);
  if (build.muzzle && build.muzzle !== 'none') muzzleDevice(tools, id, build.muzzle);
  return tools.mesh();
}
