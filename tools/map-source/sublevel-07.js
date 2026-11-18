// Scene construction copied from fable52-fps-repro demos/04-fps under MIT License.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

function disposeTree(root) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of (Array.isArray(object.material) ? object.material : [object.material])) {
      if (!material) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      for (const uniform of Object.values(material.uniforms || {})) if (uniform?.value?.isTexture) textures.add(uniform.value);
    }
  });
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

export function buildOriginalSublevel07(engine, { shellOpenings, cabinetStartZ = -6.6 } = {}) {
  const scene = engine.ctx?.botCtx?.scene;
  const camera = engine.ctx?.gfx?.camera;
  const renderer = engine.ctx?.gfx?.renderer;
  if (!scene?.add || !scene?.traverse || !camera?.add || !renderer?.capabilities)
    throw Error("当前渲染器无法承载原项目的 SUBLEVEL 07 场景。");
  const originalChildren = new Set(scene.children);
  const originalCameraChildren = new Set(camera.children);
  const background = scene.background;
  const fog = scene.fog;
  const MAXA = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  scene.background = new THREE.Color(0x05080b);
  scene.fog = new THREE.FogExp2(0x0a1016, 0.017);
  const removeAdded = () => {
    for (const object of [...scene.children]) if (!originalChildren.has(object)) {
      scene.remove(object);
      disposeTree(object);
    }
    for (const object of [...camera.children]) if (!originalCameraChildren.has(object)) {
      camera.remove(object);
      disposeTree(object);
    }
    scene.background = background;
    scene.fog = fog;
  };
  try {
/* ───────────────────────── utils ───────────────────────── */
const V3 = THREE.Vector3, PI = Math.PI, TAU = PI * 2;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const R = mulberry(20261110);
const rr = (a, b) => a + (b - a) * R();

const PERM = new Uint8Array(512), VAL = new Float32Array(256);
{ const r = mulberry(7); for (let i = 0; i < 256; i++) { PERM[i] = i; VAL[i] = r(); }
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = PERM[i]; PERM[i] = PERM[j]; PERM[j] = t; }
  for (let i = 0; i < 256; i++) PERM[i + 256] = PERM[i]; }
function vn(x, y, px, py, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px, y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = VAL[PERM[(PERM[x0 & 255] + y0 + s) & 255]], b = VAL[PERM[(PERM[x1 & 255] + y0 + s) & 255]];
  const c = VAL[PERM[(PERM[x0 & 255] + y1 + s) & 255]], d = VAL[PERM[(PERM[x1 & 255] + y1 + s) & 255]];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(u, v, oct, px, py, s = 0) {
  let a = .5, sum = 0, n = 0;
  for (let i = 0; i < oct; i++) { sum += a * vn(u * px, v * py, px, py, s + i * 19); n += a; a *= .5; px *= 2; py *= 2; if (px > 256 || py > 256) break; }
  return sum / n;
}

/* ───────────────────────── procedural textures ───────────────────────── */
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function texFrom(c, srgb, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = MAXA; return t;
}
function pbr(N, fn, ns = 2) {
  const H = new Float32Array(N * N), ca = mkCanvas(N, N), co = mkCanvas(N, N), cn = mkCanvas(N, N);
  const xa = ca.getContext('2d'), xo = co.getContext('2d'), xn = cn.getContext('2d');
  const ia = xa.createImageData(N, N), io = xo.createImageData(N, N), im = xn.createImageData(N, N);
  const o = { h: .5, r: .5, g: .5, b: .5, rough: .5, metal: 0 };
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    fn(x / N, y / N, o, x, y); H[i] = o.h; const j = i * 4;
    ia.data[j] = o.r * 255; ia.data[j + 1] = o.g * 255; ia.data[j + 2] = o.b * 255; ia.data[j + 3] = 255;
    io.data[j] = 255; io.data[j + 1] = o.rough * 255; io.data[j + 2] = o.metal * 255; io.data[j + 3] = 255;
  }
  const k = ns * N / 256;
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const xl = (x + N - 1) % N, xr = (x + 1) % N, yu = (y + N - 1) % N, yd = (y + 1) % N;
    let nx = -(H[y * N + xr] - H[y * N + xl]) * k, ny = (H[yd * N + x] - H[yu * N + x]) * k;
    const l = 1 / Math.hypot(nx, ny, 1), j = i * 4;
    im.data[j] = (nx * l * .5 + .5) * 255; im.data[j + 1] = (ny * l * .5 + .5) * 255; im.data[j + 2] = (l * .5 + .5) * 255; im.data[j + 3] = 255;
  }
  xa.putImageData(ia, 0, 0); xo.putImageData(io, 0, 0); xn.putImageData(im, 0, 0);
  return { map: texFrom(ca, true), normalMap: texFrom(cn, false), orm: texFrom(co, false) };
}
function maskOf(N, draw) {
  const c = mkCanvas(N, N), x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, N, N); draw(x, N);
  const d = x.getImageData(0, 0, N, N).data, f = new Float32Array(N * N);
  for (let i = 0; i < f.length; i++) f[i] = d[i * 4] / 255; return f;
}
function stdMat(t, o = {}) {
  const m = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1 });
  m.userData.tile = o.tile || 1; if (o.ns) m.normalScale.set(o.ns, o.ns);
  if (o.env !== undefined) m.envMapIntensity = o.env; if (o.side) m.side = o.side; return m;
}
const T = {};
// concrete wall — 4 m tile, formwork joints, tie holes, pores, drip stains
const PORE = maskOf(1024, (x, N) => { for (let i = 0; i < 2600; i++) { const s = rr(.7, 2.6); x.fillStyle = `rgba(255,255,255,${rr(.3, 1)})`; x.beginPath(); x.ellipse(rr(4, N - 4), rr(4, N - 4), s, s * rr(.5, 1), rr(0, 3), 0, TAU); x.fill(); } });
T.wall = pbr(1024, (u, v, o, px, py) => {
  const n1 = fbm(u, v, 5, 4, 4, 1), n2 = fbm(u, v, 5, 14, 14, 2), fine = fbm(u, v, 3, 90, 90, 3);
  const streak = fbm(u, v, 4, 40, 2, 4), stk = sstep(.5, .78, streak) * sstep(.35, .7, n1);
  const dv = Math.min(Math.abs(v - .5), v, 1 - v), du = Math.min(u, 1 - u, Math.abs(u - .5) + (v > .5 ? 0 : 9));
  const groove = 1 - sstep(.0015, .006, Math.min(dv, du));
  const tu = ((u * 4 + .5) % 1) - .5, tv = ((v * 2 + .5) % 1) - .5;
  const hole = 1 - sstep(.03, .05, Math.hypot(tu, tv * 2));
  const pore = PORE[py * 1024 + px];
  o.h = .5 + (n2 - .5) * .22 + (fine - .5) * .09 - groove * .4 - hole * .45 - pore * .16;
  let a = .47 + (n1 - .5) * .2 + (n2 - .5) * .1 + (fine - .5) * .05;
  a *= 1 - stk * .38; a *= 1 - groove * .45; a *= 1 - hole * .55; a *= 1 - pore * .3;
  o.r = a * 1.02; o.g = a; o.b = a * .965;
  o.rough = clamp(.86 + (fine - .5) * .2 - stk * .25, 0, 1); o.metal = 0;
}, 1.7);
// polished floor concrete — 4 m tile, saw-cut joints, hairline cracks, oil
T.floor = pbr(1024, (u, v, o) => {
  const n1 = fbm(u, v, 5, 3, 3, 11), n2 = fbm(u, v, 5, 12, 12, 12), fine = fbm(u, v, 3, 80, 80, 13);
  const c = Math.abs(fbm(u, v, 5, 5, 5, 14) - .5) * 2, crack = (1 - sstep(.0015, .006, c)) * sstep(.48, .62, n1);
  const joint = 1 - sstep(.001, .004, Math.min(u, 1 - u, v, 1 - v));
  const speck = vn(u * 256, v * 256, 256, 256, 15);
  const oil = sstep(.6, .72, fbm(u, v, 4, 5, 5, 16));
  o.h = .5 + (fine - .5) * .05 + (n2 - .5) * .06 - crack * .5 - joint * .7;
  let a = .30 + (n1 - .5) * .13 + (n2 - .5) * .06 + (speck - .5) * .05;
  a *= 1 - oil * .45; a *= 1 - crack * .35; a *= 1 - joint * .6;
  o.r = a * 1.01; o.g = a; o.b = a * .98;
  o.rough = clamp(.56 + (n2 - .5) * .35 + (fine - .5) * .15 - oil * .28 + crack * .3, .05, 1); o.metal = 0;
}, 1.4);
// painted metal family (shared wear layers)
const PN = 512, PL = { n: new Float32Array(PN * PN), f: new Float32Array(PN * PN), c: new Float32Array(PN * PN), r: new Float32Array(PN * PN) };
{ const S = maskOf(PN, (x, N) => { x.lineCap = 'round';
    for (let i = 0; i < 170; i++) { const a = rr(0, TAU), l = rr(10, 90), px = rr(0, N), py = rr(0, N);
      x.strokeStyle = `rgba(255,255,255,${rr(.2, .9)})`; x.lineWidth = rr(.5, 1.8); x.beginPath(); x.moveTo(px, py);
      x.quadraticCurveTo(px + Math.cos(a) * l * .5 + rr(-6, 6), py + Math.sin(a) * l * .5 + rr(-6, 6), px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); } });
  for (let y = 0, i = 0; y < PN; y++) for (let x = 0; x < PN; x++, i++) { const u = x / PN, v = y / PN;
    PL.n[i] = fbm(u, v, 5, 4, 4, 21); PL.f[i] = fbm(u, v, 3, 100, 100, 22); PL.c[i] = fbm(u, v, 5, 9, 9, 23) + S[i] * .3; PL.r[i] = fbm(u, v, 4, 20, 20, 24); } }
function painted(col, th = .7, rust = .5, gloss = .5) {
  return pbr(PN, (u, v, o, x, y) => { const i = y * PN + x, n = PL.n[i], f = PL.f[i], chip = sstep(th, th + .025, PL.c[i]), edge = sstep(th - .04, th, PL.c[i]) * (1 - chip);
    const dirt = sstep(.5, .85, 1 - n) * .45, sh = (.86 + (n - .5) * .3) * (1 - dirt) * (1 - edge * .35);
    const rm = sstep(.4, .65, PL.r[i]) * rust, br = lerp(.46, .30, rm), bg = lerp(.45, .16, rm), bb = lerp(.44, .08, rm);
    o.r = lerp(col[0] * sh, br, chip); o.g = lerp(col[1] * sh, bg, chip); o.b = lerp(col[2] * sh, bb, chip);
    o.h = .55 + (f - .5) * .05 - chip * .16 + edge * .03;
    o.rough = lerp(clamp(gloss + (f - .5) * .25 + dirt * .5, 0, 1), lerp(.36, .85, rm), chip); o.metal = chip * (1 - rm * .8); }, 1.6);
}
T.pOlive = painted([.33, .37, .24], .68, .5, .55);
T.pOrange = painted([.80, .36, .10], .7, .6, .5);
T.pWhite = painted([.74, .74, .70], .7, .3, .4);
T.pCab = painted([.36, .41, .45], .74, .3, .45);
T.pDoor = painted([.20, .25, .29], .64, .8, .5);
T.pPipe = painted([.50, .16, .10], .62, 1, .5);
T.pBlue = painted([.12, .26, .46], .66, .8, .45);
T.pYellow = painted([.86, .66, .08], .66, .6, .5);
T.pDark = painted([.11, .12, .13], .68, .4, .5);
T.hazard = pbr(512, (u, v, o, x, y) => { const i = y * PN + x, n = PL.n[i], f = PL.f[i], chip = sstep(.69, .72, PL.c[i]);
  const s = ((u + v) * 4) % 1 < .5, sh = (.85 + (n - .5) * .3) * (1 - sstep(.5, .85, 1 - n) * .5);
  const cr = s ? .88 : .07, cg = s ? .66 : .07, cb = s ? .06 : .07;
  o.r = lerp(cr * sh, .34, chip); o.g = lerp(cg * sh, .33, chip); o.b = lerp(cb * sh, .32, chip);
  o.h = .55 + (f - .5) * .05 - chip * .15; o.rough = lerp(.55 + (f - .5) * .2, .45, chip); o.metal = chip * .8; }, 1.5);
T.steel = pbr(512, (u, v, o) => { const s = fbm(u, v, 4, 3, 128, 31), n = fbm(u, v, 4, 6, 6, 32), d = sstep(.55, .8, fbm(u, v, 4, 10, 10, 33));
  const a = .58 + (s - .5) * .1 + (n - .5) * .08 - d * .1; o.r = a; o.g = a * 1.0; o.b = a * 1.02; o.h = .5 + (s - .5) * .06 + (n - .5) * .04;
  o.rough = clamp(.36 + (s - .5) * .22 + (n - .5) * .15 + d * .18, 0, 1); o.metal = 1 - d * .12; }, 1.0);
const mkGun = (alb, met) => pbr(512, (u, v, o) => { const f = fbm(u, v, 3, 128, 128, 41), n = fbm(u, v, 5, 6, 6, 42), w = sstep(.62, .75, fbm(u, v, 5, 12, 12, 43));
  const a = alb + (n - .5) * .04 + w * .16; o.r = a; o.g = a * 1.01; o.b = a * 1.04; o.h = .5 + (f - .5) * .12 - w * .03;
  o.rough = clamp(.5 + (f - .5) * .25 - w * .2 + (n - .5) * .2, 0, 1); o.metal = met; }, 1.2);
T.gun = mkGun(.10, .92); T.gunW = mkGun(.19, .3);
T.poly = pbr(256, (u, v, o) => { const s = vn(u * 128, v * 128, 128, 128, 51), n = fbm(u, v, 4, 6, 6, 52);
  const a = .1 + (n - .5) * .03; o.r = a; o.g = a; o.b = a * 1.05; o.h = .5 + (s - .5) * .5; o.rough = clamp(.62 + (s - .5) * .25 + (n - .5) * .15, 0, 1); o.metal = 0; }, 1.6);
function fabric(col) { return pbr(256, (u, v, o) => { const w = (fbm(u, v, 2, 128, 128, 62) - .5) * 2, n = fbm(u, v, 4, 8, 8, 61);
  const sh = .85 + w * .05 + (n - .5) * .3; o.r = col[0] * sh; o.g = col[1] * sh; o.b = col[2] * sh; o.h = .5 + w * .14 + (n - .5) * .2; o.rough = .88; o.metal = 0; }, 2); }
T.glove = fabric([.12, .12, .13]); T.sleeve = fabric([.2, .22, .16]);
T.tread = pbr(512, (u, v, o) => { const cu = u * 10, cv = v * 10, ix = Math.floor(cu), iy = Math.floor(cv), s = ((ix + iy) & 1) ? 1 : -1;
  const lx = cu - ix - .5, ly = cv - iy - .5, a = (lx + ly * s) * .7071, b = (-lx * s + ly) * .7071;
  const up = 1 - sstep(.55, 1, (a / .4) * (a / .4) + (b / .1) * (b / .1));
  const n = fbm(u, v, 4, 6, 6, 71), f = fbm(u, v, 3, 80, 80, 72), dirt = sstep(.4, .7, n) * (1 - up);
  const al = lerp(.36, .6, up) * (1 - dirt * .6) + (f - .5) * .06; o.r = al; o.g = al; o.b = al * 1.02;
  o.h = .35 + up * .5 + (f - .5) * .03; o.rough = clamp(lerp(.5, .26, up) + dirt * .4 + (f - .5) * .2, 0, 1); o.metal = 1 - dirt * .7; }, 2.4);
T.rubber = pbr(128, (u, v, o) => { const n = fbm(u, v, 3, 30, 30, 81); o.r = o.g = o.b = .035 + n * .02; o.h = n; o.rough = .7 + n * .2; o.metal = 0; }, 1);

const M = {
  wall: stdMat(T.wall, { tile: 4 }), wallDS: stdMat(T.wall, { tile: 4, side: THREE.DoubleSide }),
  pOlive: stdMat(T.pOlive, { tile: 1.2 }), pOrange: stdMat(T.pOrange, { tile: 1.2 }), pCab: stdMat(T.pCab, { tile: 1.4 }),
  pDoor: stdMat(T.pDoor, { tile: 2 }), pPipe: stdMat(T.pPipe, { tile: 1.2 }), pBlue: stdMat(T.pBlue, { tile: 1 }), pYellow: stdMat(T.pYellow, { tile: 1 }),
  pDark: stdMat(T.pDark, { tile: 1.2 }), pWhite: stdMat(T.pWhite, { tile: .8 }), hazard: stdMat(T.hazard, { tile: 1 }), steel: stdMat(T.steel, { tile: 1 }),
  gun: stdMat(T.gunW, { tile: .22, env: 2.2, ns: .5 }), poly: stdMat(T.poly, { tile: .12, env: 2.2 }), glove: stdMat(T.glove, { tile: .1, env: 2 }), sleeve: stdMat(T.sleeve, { tile: .12, env: 2 }),
  tread: stdMat(T.tread, { tile: 1 }), rubber: stdMat(T.rubber, { tile: .3 }),
  black: new THREE.MeshStandardMaterial({ color: 0x020203, roughness: .9 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xb08a3c, roughness: .32, metalness: 1 }),
  ceramic: new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: .25 }),
  cone: new THREE.MeshStandardMaterial({ color: 0xe0500c, roughness: .6 }), white: new THREE.MeshStandardMaterial({ color: 0xcfcfc8, roughness: .5 }),
  red: new THREE.MeshStandardMaterial({ color: 0xa01208, roughness: .35, metalness: .1 }),
};
M.steelDark = stdMat(T.gun, { tile: .6 });
const emis = (c, i) => new THREE.MeshStandardMaterial({ color: 0, emissive: new THREE.Color(...c), emissiveIntensity: i, roughness: .4 });
M.tube = emis([.72, .9, 1], 7); M.tubeF = emis([.72, .9, 1], 7); M.sky = emis([.75, .86, 1], 26); M.warm = emis([1, .6, .26], 30);
M.amber = emis([1, .45, .04], 10); M.redStrip = emis([1, .06, .03], 3.5); M.ledG = emis([.1, 1, .3], 5); M.ledA = emis([1, .55, .05], 5); M.ledR = emis([1, .05, .03], 6);

/* ───────────────────────── geometry kit ───────────────────────── */
function TRS(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz));
}
function boxUV(g, tile) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, s = 1 / tile;
  for (let i = 0; i < p.count; i++) { const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i) * s, p.getY(i) * s); else if (ay >= az) uv.setXY(i, p.getX(i) * s, p.getZ(i) * s); else uv.setXY(i, p.getX(i) * s, p.getY(i) * s); }
}
class Kit {
  constructor(tileMul = 1) { this.b = new Map(); this.tm = tileMul; this.base = null; }
  at(x, y, z, ry = 0, rx = 0, rz = 0) { this.base = TRS(x, y, z, rx, ry, rz); return this; }
  put(geo, mat, m, uv = 'box') {
    let g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (m) g.applyMatrix4(m); if (this.base) g.applyMatrix4(this.base);
    if (uv === 'box') boxUV(g, (mat.userData.tile || 1) * this.tm);
    if (!this.b.has(mat)) this.b.set(mat, []); this.b.get(mat).push(g); return this;
  }
  box(w, h, d, x, y, z, mat, o = {}) {
    const r = o.r ?? Math.min(.012, Math.min(w, h, d) * .3);
    const g = r > 0 ? new RoundedBoxGeometry(w, h, d, o.seg ?? 2, r) : new THREE.BoxGeometry(w, h, d);
    return this.put(g, mat, TRS(x, y, z, o.rx, o.ry, o.rz), o.uv);
  }
  cyl(rt, rb, h, x, y, z, mat, o = {}) {
    const g = new THREE.CylinderGeometry(rt, rb, h, o.seg ?? 20, 1, o.open ?? false, 0, o.arc ?? TAU);
    const tile = (mat.userData.tile || 1) * this.tm, su = Math.max(1, Math.round(TAU * Math.max(rt, rb) / tile)), sv = h / tile, uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    return this.put(g, mat, TRS(x, y, z, o.rx, o.ry, o.rz), 'keep');
  }
  geo(g, x, y, z, mat, o = {}) { return this.put(g, mat, TRS(x, y, z, o.rx, o.ry, o.rz, o.sx ?? 1, o.sy ?? 1, o.sz ?? 1), o.uv ?? 'keep'); }
  build(o = {}) {
    const grp = new THREE.Group();
    for (const [mat, list] of this.b) { const mesh = new THREE.Mesh(mergeGeometries(list, false), mat);
      mesh.castShadow = o.cast ?? true; mesh.receiveShadow = o.receive ?? true; if (o.layer) mesh.layers.set(o.layer); grp.add(mesh); }
    return grp;
  }
}
const colliders = [];
const solid = (x0, y0, z0, x1, y1, z1) => colliders.push([x0, y0, z0, x1, y1, z1]);
const noAO = [];          // objects hidden from the AO g-buffer (additive / transparent fx)
const updaters = [];
let TIME = 0;

/* ───────────────────────── world ───────────────────────── */
const RX = 13, RZ = 9, RH = 6;
let W = new Kit();
// Original closed shell remains reproducible. TDM opens matching visual and
// collision apertures; the expansion is authored separately offline.
if (!shellOpenings) {
  W.box(28, 7, 1, 0, 3, -RZ - .5, M.wall, { r: 0 }); W.box(28, 7, 1, 0, 3, RZ + .5, M.wall, { r: 0 });
  W.box(1, 7, 20, -RX - .5, 3, 0, M.wall, { r: 0 }); W.box(1, 7, 20, RX + .5, 3, 0, M.wall, { r: 0 });
  solid(-15, -1, -11, 15, 8, -RZ); solid(-15, -1, RZ, 15, 8, 11); solid(-15, -1, -11, -RX, 8, 11); solid(RX, -1, -11, 15, 8, 11);
} else {
  const piece = (axis, side, lo, hi, y0 = 0, y1 = RH) => {
    const min = axis === 'x' ? [side < 0 ? -RX - .35 : RX, y0, lo] : [lo, y0, side < 0 ? -RZ - .35 : RZ];
    const max = axis === 'x' ? [side < 0 ? -RX : RX + .35, y1, hi] : [hi, y1, side < 0 ? -RZ : RZ + .35];
    W.box(max[0] - min[0], y1 - y0, max[2] - min[2], (min[0] + max[0]) / 2, (y0 + y1) / 2, (min[2] + max[2]) / 2, M.wall, { r: 0 });
    solid(...min, ...max);
  };
  for (const axis of ['x', 'z']) for (const side of [-1, 1]) {
    const limit = axis === 'x' ? RZ : RX;
    let cursor = -limit;
    for (const [lo, hi] of shellOpenings[axis]) {
      piece(axis, side, cursor, lo);
      piece(axis, side, lo, hi, 3.2, RH);
      cursor = hi;
    }
    piece(axis, side, cursor, limit);
  }
}
solid(-15, -2, -11, 15, 0, 11); solid(-15, RH, -11, 15, RH + 2, 11);
const HOLES = [[-7.5, 0, 1.2], [7.5, 0, 1.2]];   // spawn shafts (half-size)
{ const sh = new THREE.Shape(); sh.moveTo(-RX, -RZ); sh.lineTo(RX, -RZ); sh.lineTo(RX, RZ); sh.lineTo(-RX, RZ); sh.closePath();
  const c = new THREE.Path(); c.absarc(0, 0, 1.6, 0, TAU, true); sh.holes.push(c);
  for (const [hx, hz, hs] of HOLES) { const p = new THREE.Path(); p.moveTo(hx - hs, hz - hs); p.lineTo(hx - hs, hz + hs); p.lineTo(hx + hs, hz + hs); p.lineTo(hx + hs, hz - hs); p.closePath(); sh.holes.push(p); }
  const g = new THREE.ShapeGeometry(sh, 48); g.rotateX(PI / 2); W.geo(g, 0, RH, 0, M.wall, { uv: 'box' }); }
for (const x of [-10.5, -4.5, 4.5, 10.5]) W.box(.5, .55, 18, x, RH - .275, 0, M.wall, { r: .03 });
const trimSegments = (limit, openings = []) => {
  const points = [-limit, ...openings.flat(), limit], spans = [];
  for (let i = 0; i < points.length; i += 2) spans.push([points[i], points[i + 1]]);
  return spans;
};
for (const s of [-1, 1]) {
  for (const x of [-6.5, 0, 6.5]) { W.box(.7, 6, .35, x, 3, s * (RZ - .175), M.wall, { r: .025 }); solid(x - .35, 0, s > 0 ? RZ - .35 : -RZ, x + .35, 6, s > 0 ? RZ : -RZ + .35); }
  for (const [lo, hi] of trimSegments(RX, shellOpenings?.z))
    W.box(hi - lo, .24, .16, (lo + hi) / 2, .12, s * (RZ - .08), M.wall, { r: .03 });
}
for (const [lo, hi] of trimSegments(RZ, shellOpenings?.x))
  W.box(.16, .24, hi - lo, -RX + .08, .12, (lo + hi) / 2, M.wall, { r: .03 });
// columns
for (const [x, z] of [[-6, -4.5], [-6, 4.5], [6, -4.5], [6, 4.5]]) {
  W.box(.9, 6, .9, x, 3, z, M.wall, { r: .05 }); W.box(1.25, .3, 1.25, x, 5.85, z, M.wall, { r: .04 });
  W.box(.93, .55, .93, x, .5, z, M.hazard, { r: .02 });
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) W.box(.09, 1.5, .09, x + a * .44, .76, z + b * .44, M.steel, { r: .012 });
  W.box(1.0, .06, 1.0, x, .03, z, M.steel, { r: .01 });
  solid(x - .48, 0, z - .48, x + .48, 6, z + .48);
}
// blast door (+x)
{ const x = RX;
  for (const s of [-1, 1]) { W.box(.55, 4.9, .55, x - .27, 2.45, s * 2.95, M.pDark, { r: .03 });
    W.box(.28, 4.3, 2.62, x - .2, 2.15, s * 1.33, M.pDoor, { r: .02 });
    for (const y of [1.0, 1.9, 2.8, 3.7]) W.box(.08, .14, 2.5, x - .36, y, s * 1.33, M.pDoor, { r: .02 });
    W.box(.03, .5, 2.56, x - .345, .36, s * 1.33, M.hazard, { r: .004 });
    for (const y of [.8, 2.2, 3.6]) { W.cyl(.07, .07, .1, x - .36, y, s * .22, M.steel, { rz: PI / 2, seg: 12 }); W.cyl(.035, .035, .16, x - .38, y, s * .22, M.steelDark, { rz: PI / 2, seg: 6 }); }
    W.box(.1, .5, .16, x - .4, 1.35, s * .5, M.steel, { r: .02 }); }
  W.box(.55, .7, 6.45, x - .27, 4.75, 0, M.pDark, { r: .03 }); W.box(.1, 4.3, .1, x - .37, 2.15, 0, M.steel, { r: .015 });
  W.box(3.4, .03, 6.6, x - 2.0, .015, 0, M.tread, { r: .006 }); W.box(.06, .05, 6.6, x - 3.72, .02, 0, M.steel, { r: .01 });
  W.cyl(.13, .15, .08, x - .7, 5.14, 0, M.steelDark, { seg: 16 }); W.box(.5, .08, .3, x - .5, 5.12, 0, M.steelDark);
  solid(x - .55, 0, -3.25, x, 5.1, 3.25);
  // flood lamp
  W.box(.12, .12, .9, x - .3, 5.35, -7.3, M.steelDark); W.box(.34, .3, .42, x - .78, 5.3, -7.45, M.pDark, { ry: -.6, rz: -.45, r: .03 });
}
// electrical cabinets (-x)
for (let i = 0; i < 6; i++) { const z = cabinetStartZ + i * .9, x = -RX;
  W.box(.7, 2.15, .86, x + .36, 1.075, z, M.pCab, { r: .015 }); W.box(.03, 1.9, .76, x + .72, 1.12, z, M.pCab, { r: .01 });
  W.box(.035, .3, .035, x + .75, 1.1, z + .3, M.steel, { r: .008 }); W.box(.74, .1, .9, x + .36, .05, z, M.pDark, { r: .01 });
  for (let k = 0; k < 6; k++) W.box(.02, .025, .5, x + .735, 1.72 + k * .05, z - .05, M.black, { r: 0, rz: .5 });
  W.cyl(.045, .045, RH - 2.15, x + .3, (RH + 2.15) / 2, z, M.steel, { seg: 10 }); W.cyl(.06, .06, .05, x + .3, 2.18, z, M.steelDark, { seg: 10 });
}
solid(-RX, 0, cabinetStartZ - .46, -RX + .76, 2.15, cabinetStartZ + 4.93);
// console
{ const x = -RX;
  W.box(.9, .88, 2.6, x + .5, .44, 4.3, M.pCab, { r: .02 }); W.box(.96, .05, 2.66, x + .5, .9, 4.3, M.pDark, { r: .015 });
  for (const z of [3.65, 4.95]) { W.box(.07, .56, .92, x + .36, 1.42, z, M.poly, { r: .015 }); W.box(.1, .26, .12, x + .34, 1.04, z, M.poly, { r: .01 }); W.box(.26, .02, .3, x + .36, .935, z, M.poly, { r: .005 }); }
  W.box(.2, .025, .52, x + .72, .937, 4.3, M.poly, { r: .006 }); W.cyl(.042, .036, .095, x + .74, .972, 5.25, M.ceramic, { seg: 16 });
  W.box(.3, .34, .42, x + .5, 1.09, 2.95, M.pOrange, { r: .02 });
  solid(x, 0, 2.95, x + .98, 1.0, 5.65);
}
// pipes on -z wall
{ const z = -RZ + .56;
  for (const [y, r, m] of [[4.45, .11, M.pPipe], [4.82, .075, M.steel], [5.22, .14, M.pBlue]]) {
    W.cyl(r, r, 26, 0, y, z, m, { rz: PI / 2, seg: 18 });
    for (const x of [-9.75, -3.25, 3.25, 9.75]) { W.cyl(r + .045, r + .045, .09, x, y, z, M.steel, { rz: PI / 2, seg: 18 });
      for (let k = 0; k < 6; k++) W.cyl(.013, .013, .13, x, y + Math.cos(k * PI / 3) * (r + .025), z + Math.sin(k * PI / 3) * (r + .025), M.steelDark, { rz: PI / 2, seg: 6 }); }
  }
  for (const x of [-6.5, 0, 6.5]) { W.box(.5, .06, .36, x, 4.28, z - .05, M.steel, { r: .01 }); W.box(.06, 1.15, .06, x - .2, 4.85, z - .2, M.steel, { r: .01 }); W.box(.06, 1.15, .06, x + .2, 4.85, z - .2, M.steel, { r: .01 }); }
  W.cyl(.075, .075, 4.75, -9.75, 2.42, z, M.steel, { seg: 16 }); W.geo(new THREE.SphereGeometry(.1, 16, 12), -9.75, 4.82, z, M.steel);
  W.cyl(.11, .11, .05, -9.75, .025, z, M.steel, { seg: 16 }); W.box(.2, .05, .14, -9.75, 2.2, z - .1, M.steel);
  W.geo(new THREE.TorusGeometry(.17, .018, 8, 28), 3.6, 4.45, z + .3, M.red, { uv: 'keep' }); W.cyl(.02, .02, .3, 3.6, 4.45, z + .16, M.steel, { rx: PI / 2, seg: 8 });
  W.box(.3, .022, .022, 3.6, 4.45, z + .3, M.red, { r: .005 }); W.box(.022, .3, .022, 3.6, 4.45, z + .3, M.red, { r: .005 });
}
// cable tray on +z wall
{ const z = RZ - .56;
  W.box(26, .03, .4, 0, 4.6, z, M.steel, { r: .005 }); W.box(26, .09, .02, 0, 4.64, z - .2, M.steel, { r: .004 }); W.box(26, .09, .02, 0, 4.64, z + .2, M.steel, { r: .004 });
  for (const x of [-6.5, 0, 6.5]) W.box(.06, .06, .5, x, 4.55, z + .05, M.steel, { r: .01 });
  for (let k = 0; k < 5; k++) { const pts = []; const zz = z - .14 + k * .07, rad = rr(.016, .03);
    for (let x = -13; x <= 13.01; x += 1.3) pts.push(new V3(x, 4.63 + rad + rr(0, .015), zz + rr(-.02, .02)));
    W.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, rad, 6), 0, 0, 0, k == 2 ? M.pOrange : M.rubber); }
}
// drooping cables
for (const [x0, x1, zc, sag] of [[-4.5, 4.5, -3.4, .55], [-4.5, 4.5, 2.9, .4], [4.5, 10.5, -1.6, .35], [-10.5, -4.5, 6.6, .3]]) {
  const pts = []; for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(new V3(lerp(x0, x1, t), 5.44 - sag * 4 * t * (1 - t), zc + Math.sin(t * 9) * .04)); }
  W.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, .022, 6), 0, 0, 0, M.rubber);
  W.box(.08, .06, .08, x0, 5.43, zc, M.steel); W.box(.08, .06, .08, x1, 5.43, zc, M.steel);
}
// duct
{ const z = 5.9, y = 5.12; W.box(17.4, .5, .7, -4.3, y, z, M.steel, { r: .02 });
  for (let x = -12.5; x < 4.5; x += 1.9) { W.box(.05, .56, .76, x, y, z, M.steel, { r: .008 }); if ((x * 10 | 0) % 2 == 0) { W.cyl(.008, .008, .64, x, 5.68, z - .33, M.steelDark, { seg: 5 }); W.cyl(.008, .008, .64, x, 5.68, z + .33, M.steelDark, { seg: 5 }); } }
  W.box(.04, .4, .6, 4.42, y, z, M.black, { r: 0 }); for (let k = 0; k < 5; k++) W.box(.03, .02, .6, 4.44, y - .16 + k * .08, z, M.steel, { r: 0, rz: .5 });
}
// wall tube lights
const TUBES = [];
for (const s of [-1, 1]) for (const x of [-9.75, -3.25, 3.25, 9.75]) { const z = s * (RZ - .06), flick = (s > 0 && x === -3.25);
  W.box(1.5, .13, .1, x, 3.3, z, M.pDark, { r: .015 }); W.box(1.36, .02, .09, x, 3.3, z - s * .045, M.white, { r: .004 });
  W.cyl(.024, .024, 1.3, x, 3.3, z - s * .085, flick ? M.tubeF : M.tube, { rz: PI / 2, seg: 10 });
  for (const e of [-1, 1]) W.box(.05, .09, .1, x + e * .68, 3.3, z - s * .07, M.pDark, { r: .008 });
  W.cyl(.012, .012, 1.25, x + .6, 3.95, z - s * .01, M.steel, { seg: 6 }); TUBES.push([x, 3.3, z - s * .1]);
}
// fan shaft
W.cyl(1.6, 1.6, 7, 0, RH + 3.5, 0, M.wallDS, { open: true, seg: 48 });
W.geo(new THREE.TorusGeometry(1.63, .05, 10, 64), 0, RH - .01, 0, M.steel, { rx: PI / 2 });
for (const r of [.55, 1.08]) W.geo(new THREE.TorusGeometry(r, .016, 6, 48), 0, RH + .04, 0, M.steelDark, { rx: PI / 2 });
for (let k = 0; k < 6; k++) W.box(3.2, .03, .03, 0, RH + .04, 0, M.steelDark, { ry: k * PI / 6, r: 0 });
W.box(3.25, .14, .14, 0, RH + 1.05, 0, M.steel, { ry: PI / 4 }); W.box(3.25, .14, .14, 0, RH + 1.05, 0, M.steel, { ry: -PI / 4 });
W.cyl(.3, .3, .5, 0, RH + .85, 0, M.pDark, { seg: 20 });
// spawn shafts
for (const [hx, hz, hs] of HOLES) { const t = .2, h = 4;
  W.box(2 * hs + 2 * t, h, t, hx, RH + h / 2, hz - hs - t / 2, M.wall, { r: 0 }); W.box(2 * hs + 2 * t, h, t, hx, RH + h / 2, hz + hs + t / 2, M.wall, { r: 0 });
  W.box(t, h, 2 * hs, hx - hs - t / 2, RH + h / 2, hz, M.wall, { r: 0 }); W.box(t, h, 2 * hs, hx + hs + t / 2, RH + h / 2, hz, M.wall, { r: 0 });
  W.box(2 * hs + .4, .2, 2 * hs + .4, hx, RH + h + .1, hz, M.black, { r: 0 });
  for (const s of [-1, 1]) { W.box(2 * hs + .36, .1, .18, hx, RH - .04, hz + s * (hs + .09), M.hazard, { r: .01 }); W.box(.18, .1, 2 * hs, hx + s * (hs + .09), RH - .04, hz, M.hazard, { r: .01 });
    W.box(.05, 1.6, .05, hx + s * (hs - .03), RH + 1.6, hz - hs + .03, M.redStrip, { r: 0 }); W.box(.05, 1.6, .05, hx + s * (hs - .03), RH + 1.6, hz + hs - .03, M.redStrip, { r: 0 }); }
}
// floor drain
W.cyl(.72, .72, .012, 0, .006, 0, M.black, { seg: 40 }); W.geo(new THREE.TorusGeometry(.72, .03, 8, 48), 0, .012, 0, M.steel, { rx: PI / 2 });
for (let k = -5; k <= 5; k++) { const zz = k * .125, l = 2 * Math.sqrt(.72 * .72 - zz * zz) - .03; W.box(l, .022, .045, 0, .016, zz, M.steelDark, { r: .005 }); }

// props
function crate(x, y, z, w, h, d, mat, ry = 0) {
  W.at(x, y, z, ry);
  W.box(w, h, d, 0, h / 2, 0, mat, { r: .03 });
  const e = .06;
  for (const a of [-1, 1]) for (const b of [-1, 1]) { W.box(e, h + .01, e, a * (w / 2 - e / 2 + .008), h / 2, b * (d / 2 - e / 2 + .008), M.pDark, { r: .012 });
    W.box(w + .012, e, e, 0, a > 0 ? h - e / 2 + .006 : e / 2, b * (d / 2 - e / 2 + .008), M.pDark, { r: .012 }); W.box(e, e, d + .012, b * (w / 2 - e / 2 + .008), a > 0 ? h - e / 2 + .006 : e / 2, 0, M.pDark, { r: .012 }); }
  const nx = Math.max(1, Math.round(w / .4)), nz = Math.max(1, Math.round(d / .4));
  for (let i = 1; i < nx + 1; i++) for (const b of [-1, 1]) W.box(.05, h - .16, .02, -w / 2 + i * w / (nx + 1), h / 2, b * (d / 2 + .004), mat, { r: .008 });
  for (let i = 1; i < nz + 1; i++) for (const b of [-1, 1]) W.box(.02, h - .16, .05, b * (w / 2 + .004), h / 2, -d / 2 + i * d / (nz + 1), mat, { r: .008 });
  for (const a of [-1, 1]) { W.box(.07, .12, .03, a * w * .28, h - .13, d / 2 + .02, M.steel, { r: .008 }); W.box(.2, .03, .05, a * w * .2, h + .012, 0, M.steel, { r: .01 }); }
  W.base = null;
  const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry)), ex = (w * c + d * s) / 2, ez = (w * s + d * c) / 2;
  solid(x - ex, y, z - ez, x + ex, y + h, z + ez);
}
function barrel(x, z, mat, y = 0) {
  const pr = [[0, 0], [.27, 0], [.285, .015], [.285, .28], [.298, .295], [.285, .31], [.285, .58], [.298, .595], [.285, .61], [.285, .875], [.27, .89], [.25, .89], [.25, .865], [0, .865]].map(p => new THREE.Vector2(p[0], p[1]));
  const g = new THREE.LatheGeometry(pr, 28); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 1.2);
  W.geo(g, x, y, z, mat, { ry: R() * 6 }); W.cyl(.03, .03, .02, x + .14, y + .875, z + .05, M.steel, { seg: 8 });
  solid(x - .27, y, z - .27, x + .27, y + .89, z + .27);
}
function barrier(x, z, len, ry) {
  const s = new THREE.Shape(); [[-.3, 0], [.3, 0], [.3, .09], [.13, .33], [.09, .86], [-.09, .86], [-.13, .33], [-.3, .09]].forEach((p, i) => i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1]));
  const g = new THREE.ExtrudeGeometry(s, { depth: len - .04, bevelEnabled: true, bevelSize: .02, bevelThickness: .02, bevelSegments: 2, curveSegments: 1 }); g.translate(0, 0, -len / 2 + .02);
  W.at(x, 0, z, ry); W.geo(g, 0, 0, 0, M.wall, { uv: 'box' });
  W.box(.2, .02, len * .5, 0, .868, 0, M.hazard, { r: .004 }); W.base = null;
  const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry)), ex = (.5 * c + len * sn) / 2, ez = (.5 * sn + len * c) / 2;
  solid(x - ex, 0, z - ez, x + ex, .86, z + ez);
}
function tcone(x, z) { const pr = [[.17, 0], [.17, .025], [.1, .03], [.03, .5], [0, .5]].map(p => new THREE.Vector2(p[0], p[1]));
  W.geo(new THREE.LatheGeometry(pr, 16), x, 0, z, M.cone); W.cyl(.066, .083, .1, x, .25, z, M.white, { seg: 16, open: true }); }
// Keep prop boundaries in the exported scene instead of merging them into the shell.
const props = [];
for (const [kind, build] of Object.entries({ crate, barrel, barrier, tcone })) {
  const wrapped = (...args) => {
    const parentKit = W;
    W = new Kit();
    try {
      build(...args);
      const root = W.build();
      root.name = `${kind}-${props.filter(p => p.userData.assetKind === kind).length + 1}`;
      root.userData.assetKind = kind;
      props.push(root);
      scene.add(root);
    } finally { W = parentKit; }
  };
  if (kind === 'crate') crate = wrapped;
  if (kind === 'barrel') barrel = wrapped;
  if (kind === 'barrier') barrier = wrapped;
  if (kind === 'tcone') tcone = wrapped;
}
crate(-3.6, 0, -5.3, 1.25, 1.0, 1.25, M.pOlive); crate(-3.55, 1.0, -5.35, .85, .7, .85, M.pOrange, .0); crate(-2.2, 0, -5.75, 1.0, .8, 1.0, M.pOlive);
crate(4.1, 0, 5.9, 1.5, 1.1, 1.0, M.pOlive); crate(2.75, 0, 6.3, .9, .75, .9, M.pOrange);
crate(8.7, 0, -3.3, 1.25, 1.0, 1.25, M.pOrange); crate(8.7, 1.0, -3.3, 1.25, 1.0, 1.25, M.pOlive); crate(8.9, 0, -1.85, 1.0, .8, 1.0, M.pOlive);
crate(-9.2, 0, -2.2, 1.25, 1.0, 1.25, M.pOlive); crate(.6, 0, -7.6, 1.5, 1.1, 1.0, M.pOrange);
barrier(-1.7, 4.3, 2.6, PI / 2); barrier(2.8, -3.5, 2.6, PI / 2); barrier(-8.6, 1.6, 2.6, 0); barrier(9.3, 3.4, 2.6, 0);
barrel(5.6, 6.3, M.pBlue); barrel(6.25, 5.85, M.pBlue); barrel(5.95, 7.0, M.pYellow);
// Move these four props away from the new TDM entrance approaches.
barrel(-10.6, shellOpenings ? -5.8 : -7.9, M.pPipe); barrel(-11.3, shellOpenings ? -5.6 : -7.7, M.pBlue);
barrel(shellOpenings ? 10.7 : 11.6, shellOpenings ? 4.5 : 7.6, M.pYellow); barrel(shellOpenings ? 11.4 : 11.9, shellOpenings ? 4 : 6.9, M.pBlue);
tcone(2.1, 1.6); tcone(-1.4, -2.3); tcone(2.6, -1.1); tcone(9.0, 5.2);
// extinguisher on pilaster
W.cyl(.065, .065, .42, 6.5, 1.25, RZ - .43, M.red, { seg: 16 }); W.geo(new THREE.SphereGeometry(.065, 16, 8, 0, TAU, 0, PI / 2), 6.5, 1.46, RZ - .43, M.red); W.cyl(.02, .02, .08, 6.5, 1.54, RZ - .43, M.steelDark, { seg: 8 }); W.box(.1, .03, .03, 6.53, 1.59, RZ - .43, M.steelDark);
W.box(.16, .5, .02, 6.5, 1.3, RZ - .36, M.steel, { r: .004 });
// junction boxes + conduit
for (const [x, s] of [[-9.75, -1], [3.25, 1], [9.75, 1], [-3.25, -1]]) { W.box(.3, .4, .12, x - .9, 1.5, s * (RZ - .06), M.pCab, { r: .012 }); W.cyl(.014, .014, 3.2, x - .9, 3.2, s * (RZ - .03), M.steel, { seg: 6 }); W.box(.04, .08, .02, x - .9, 1.5, s * (RZ - .13), M.steel, { r: .004 }); }

const worldMesh = W.build(); worldMesh.name = 'architecture'; scene.add(worldMesh);

// non-shadowing emissive bits
{ const K = new Kit();
  K.geo(new THREE.CircleGeometry(1.6, 48), 0, RH + 7, 0, M.sky, { rx: PI / 2 });
  K.box(.04, .2, .3, RX - .93, 5.25, -7.56, M.warm, { ry: -.6, rz: -.45, r: 0 });
  for (let i = 0; i < 6; i++) { const z = cabinetStartZ + i * .9; for (let k = 0; k < 4; k++) K.box(.012, .018, .018, -RX + .74, 1.55, z - .24 + k * .05, [M.ledG, M.ledG, M.ledA, M.ledR][(i + k * 3) % 4], { r: 0 }); }
  K.box(.012, .02, .02, -RX + .66, 1.2, 2.84, M.ledG, { r: 0 });
  scene.add(K.build({ cast: false, receive: false })); }
// blinking leds
const blinkers = [];
for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(.012, .018, .018), emis(i % 2 ? [1, .5, .05] : [.1, 1, .3], 6)); m.position.set(-RX + .74, 1.61, cabinetStartZ + i * .9 - .24 + (i % 3) * .05); scene.add(m); blinkers.push([m, rr(.2, 1.4), R() * 5]); }
// beacon
const beaconMat = emis([1, .42, .03], 12);
const beacon = new THREE.Mesh(new THREE.CylinderGeometry(.09, .1, .16, 16), beaconMat); beacon.position.set(RX - .7, 5.26, 0); scene.add(beacon);
// fan rotor
const fan = new THREE.Group(); fan.position.set(0, RH + .45, 0);
fan.name = 'ventilation-fan';
{ const K = new Kit(); K.cyl(.3, .3, .22, 0, 0, 0, M.pDark, { seg: 24 }); K.cyl(.12, .2, .12, 0, -.16, 0, M.steel, { seg: 16 });
  for (let k = 0; k < 5; k++) { K.at(0, 0, 0, k * TAU / 5); K.box(1.2, .028, .44, .88, 0, 0, M.pDark, { rx: .42, r: .012 }); K.box(.3, .05, .16, .38, 0, 0, M.steel, { rx: .42 }); }
  fan.add(K.build()); }
scene.add(fan);

/* floor: wet concrete with planar reflections, puddle mask and painted markings */
const PXM = 2048 / 26;
const paintC = mkCanvas(2048, Math.round(PXM * 18));
{ const x = paintC.getContext('2d'), P = (m) => m * PXM, X = (wx) => (wx + RX) * PXM, Z = (wz) => (wz + RZ) * PXM;
  const Y = '#d8a514';
  x.strokeStyle = 'rgba(8,8,8,.5)'; x.lineCap = 'round';      // tyre scuffs
  for (let i = 0; i < 14; i++) { x.lineWidth = P(rr(.12, .2)); x.globalAlpha = rr(.15, .45); x.beginPath(); const sx = rr(-11, 9), sz = rr(-7, 7); x.moveTo(X(sx), Z(sz)); x.quadraticCurveTo(X(sx + rr(1, 4)), Z(sz + rr(-2.5, 2.5)), X(sx + rr(3, 7)), Z(sz + rr(-3, 3))); x.stroke(); }
  x.globalAlpha = 1; x.strokeStyle = Y; x.fillStyle = Y;
  x.lineWidth = P(.12); x.lineCap = 'butt';
  for (const z of [-2.3, 2.3]) { x.beginPath(); x.moveTo(X(-11.8), Z(z)); x.lineTo(X(-3.6), Z(z)); x.moveTo(X(3.6), Z(z)); x.lineTo(X(9.2), Z(z)); x.stroke(); }
  x.lineWidth = P(.3); x.setLineDash([P(.42), P(.42)]); x.beginPath(); x.arc(X(0), Z(0), P(2.95), 0, TAU); x.stroke(); x.setLineDash([]);
  x.lineWidth = P(.05); x.beginPath(); x.arc(X(0), Z(0), P(3.2), 0, TAU); x.stroke(); x.beginPath(); x.arc(X(0), Z(0), P(2.7), 0, TAU); x.stroke();
  // hazard strip before the door plate
  x.save(); x.beginPath(); x.rect(X(8.75), Z(-3.3), P(.42), P(6.6)); x.clip(); x.fillRect(X(8.75), Z(-3.3), P(.42), P(6.6)); x.fillStyle = '#0c0c0c';
  for (let k = -2; k < 34; k++) { x.beginPath(); const z0 = -3.3 + k * .42; x.moveTo(X(8.75), Z(z0)); x.lineTo(X(9.17), Z(z0 + .42)); x.lineTo(X(9.17), Z(z0 + .63)); x.lineTo(X(8.75), Z(z0 + .21)); x.fill(); } x.restore();
  x.fillStyle = Y; x.font = `700 ${P(1.5)}px "DIN Condensed","Arial Narrow",sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.save(); x.translate(X(6.6), Z(0)); x.rotate(PI / 2); x.fillText('07', 0, 0); x.restore();
  x.font = `700 ${P(.42)}px "DIN Condensed","Arial Narrow",sans-serif`; x.fillStyle = '#c9c9c0';
  x.save(); x.translate(X(-8.6), Z(-3.1)); x.fillText('COOLANT BAY  B2', 0, 0); x.restore();
  x.save(); x.translate(X(7.9), Z(0)); x.rotate(PI / 2); x.fillText('KEEP CLEAR', 0, 0); x.restore();
  for (const ax of [-9.5, -6.2]) { x.beginPath(); x.moveTo(X(ax + .7), Z(0)); x.lineTo(X(ax), Z(-.35)); x.lineTo(X(ax), Z(-.12)); x.lineTo(X(ax - .8), Z(-.12)); x.lineTo(X(ax - .8), Z(.12)); x.lineTo(X(ax), Z(.12)); x.lineTo(X(ax), Z(.35)); x.fill(); }
  x.strokeStyle = Y; x.lineWidth = P(.07); for (const [cx, cz] of [[-6, -4.5], [-6, 4.5], [6, -4.5], [6, 4.5]]) x.strokeRect(X(cx - .85), Z(cz - .85), P(1.7), P(1.7));
  // wear
  x.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 9000; i++) { x.globalAlpha = rr(.15, .8); const s = rr(1, 7); x.beginPath(); x.ellipse(rr(0, 2048), rr(0, paintC.height), s, s * rr(.3, 1), rr(0, 3), 0, TAU); x.fill(); }
  for (let i = 0; i < 260; i++) { x.globalAlpha = rr(.2, .7); x.lineWidth = rr(1, 5); x.beginPath(); const a = rr(0, 2048), b = rr(0, paintC.height), an = rr(0, TAU), l = rr(20, 160); x.moveTo(a, b); x.lineTo(a + Math.cos(an) * l, b + Math.sin(an) * l); x.stroke(); }
}
const paintTex = texFrom(paintC, true, false); paintTex.flipY = false;
const puddleC = mkCanvas(512, 354);
{ const x = puddleC.getContext('2d'), im = x.createImageData(512, 354);
  for (let j = 0, i = 0; j < 354; j++) for (let k = 0; k < 512; k++, i++) { const u = k / 512, v = j / 354;
    let m = fbm(u, v, 5, 6, 4, 91) * .8 + fbm(u, v, 3, 24, 16, 92) * .2; const wx = u * 26 - 13, wz = v * 18 - 9;
    m += .1 * Math.exp(-((wx - 3) ** 2 + (wz + 1) ** 2) / 14) + .07 * Math.exp(-((wx + 5) ** 2 + (wz - 2) ** 2) / 10) - .25 * sstep(9.6, 10.2, wx);
    im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = clamp(m, 0, 1) * 255; im.data[i * 4 + 3] = 255; }
  x.putImageData(im, 0, 0); }
const puddleTex = texFrom(puddleC, false, false); puddleTex.flipY = false;

const reflRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
const FU = { uRefl: { value: reflRT.texture }, uReflMat: { value: new THREE.Matrix4() }, uReflK: { value: 0 }, uPuddle: { value: puddleTex }, uPaint: { value: paintTex } };
const floorMat = stdMat(T.floor, { tile: 4, env: .3 });
floorMat.onBeforeCompile = (s) => {
  Object.assign(s.uniforms, FU);
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec4 vRefl; varying vec2 vWuv; uniform mat4 uReflMat;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 wp4 = modelMatrix * vec4(transformed, 1.0); vRefl = uReflMat * wp4; vWuv = vec2((wp4.x + 13.0) / 26.0, (wp4.z + 9.0) / 18.0);');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vRefl; varying vec2 vWuv; uniform sampler2D uRefl, uPuddle, uPaint; uniform float uReflK; float gWet; float gDamp; float gPR;')
    .replace('#include <map_fragment>', `#include <map_fragment>
      float pm = texture2D(uPuddle, vWuv).r; gWet = smoothstep(0.515, 0.575, pm); gDamp = smoothstep(0.40, 0.56, pm);
      vec4 paint = texture2D(uPaint, vWuv); diffuseColor.rgb = mix(diffuseColor.rgb, paint.rgb * (0.75 + 0.5 * diffuseColor.g * 3.0), paint.a * 0.92);
      diffuseColor.rgb *= mix(1.0, 0.42, gDamp);`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      gPR = mix(roughnessFactor * mix(1.0, 0.55, gDamp), 0.03, gWet); roughnessFactor = max(gPR, 0.2);`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      normal = normalize(mix(normal, nonPerturbedNormal, gWet * 0.97));`)
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(1.5));
      { vec3 wn = inverseTransformDirection(normal, viewMatrix);
        vec2 ruv = vRefl.xy / vRefl.w + wn.xz * 0.035;
        vec3 rc = min(textureLod(uRefl, ruv, gPR * 7.0).rgb, vec3(12.0));
        float NoV = saturate(dot(normal, normalize(vViewPosition)));
        float fr = mix(0.045, 1.0, pow(1.0 - NoV, 4.0));
        float rw = 1.0 - gPR; rw *= rw;
        reflectedLight.indirectSpecular += rc * fr * rw * uReflK; }`);
};
const floorGeo = new THREE.PlaneGeometry(26, 18); floorGeo.rotateX(-PI / 2); boxUV(floorGeo, 4);
const floor = new THREE.Mesh(floorGeo, floorMat); floor.receiveShadow = true; scene.add(floor);
floor.name = 'wet-concrete-floor';

/* decals / signage / screens */
function sign(w, h, pxw, pxh, draw, x, y, z, ry, o = {}) {
  const c = mkCanvas(pxw, pxh), ctx = c.getContext('2d'); draw(ctx, pxw, pxh);
  if (o.wear) { ctx.globalCompositeOperation = 'destination-out'; for (let i = 0; i < o.wear; i++) { ctx.globalAlpha = rr(.2, .9); const s = rr(.5, 4); ctx.beginPath(); ctx.ellipse(rr(0, pxw), rr(0, pxh), s, s * rr(.3, 1), rr(0, 3), 0, TAU); ctx.fill(); } }
  const t = texFrom(c, true, false);
  const m = new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: o.rough ?? .75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
  if (o.emissive) { m.emissiveMap = t; m.emissive.set(0xffffff); m.emissiveIntensity = o.emissive; }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); mesh.position.set(x, y, z); mesh.rotation.y = ry; if (o.rx) mesh.rotation.x = o.rx; mesh.receiveShadow = true;
  scene.add(mesh); noAO.push(mesh); return { mesh, c, ctx, t };
}
const FONT = '"DIN Condensed","Arial Narrow","Helvetica Neue",sans-serif';
sign(6.2, 1.25, 1024, 206, (x, w, h) => { x.fillStyle = 'rgba(214,214,205,.9)'; x.font = `700 170px ${FONT}`; x.textBaseline = 'middle'; x.fillText('B2', 10, h / 2 + 8); x.fillRect(190, 30, 8, h - 60);
  x.font = `700 84px ${FONT}`; x.fillText('SUBSTATION 07', 222, 76); x.font = `400 50px ${FONT}`; x.fillStyle = 'rgba(214,214,205,.75)'; x.fillText('PRIMARY COOLANT LOOP  ·  LEVEL −2', 224, 152); }, -3.25, 2.05, -RZ + .004, 0, { wear: 2600 });
sign(1.5, .5, 512, 170, (x, w, h) => { x.fillStyle = '#d6a610'; x.fillRect(0, 0, w, h); x.fillStyle = '#111'; x.fillRect(8, 8, w - 16, h - 16); x.fillStyle = '#d6a610'; x.font = `700 74px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('⚡ DANGER 11 kV', w / 2, 60); x.font = `400 40px ${FONT}`; x.fillText('AUTHORISED PERSONNEL ONLY', w / 2, 126); }, -RX + .004, 3.0, -4.3, PI / 2, { wear: 500, rough: .5 });
sign(2.6, .62, 640, 152, (x, w, h) => { x.fillStyle = 'rgba(214,214,205,.85)'; x.font = `700 120px ${FONT}`; x.textBaseline = 'middle'; x.fillText('EXIT  →', 16, h / 2 + 8); }, 3.25, 2.0, RZ - .004, PI, { wear: 1400 });
[[-6, -4.5, 'C1'], [-6, 4.5, 'C2'], [6, -4.5, 'C3'], [6, 4.5, 'C4']].forEach(([x, z, t]) => { for (const [dx, ry] of [[-.455, -PI / 2], [.455, PI / 2]])
  sign(.6, .4, 192, 128, (c, w, h) => { c.fillStyle = 'rgba(214,214,205,.85)'; c.font = `700 120px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, w / 2, h / 2 + 8); }, x + dx, 2.3, z, ry, { wear: 300 }); });
sign(3.4, .42, 1024, 128, (x, w, h) => { x.fillStyle = '#120000'; x.fillRect(0, 0, w, h); x.fillStyle = '#ff2a12'; x.font = `700 92px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('LOCKDOWN  ·  SECTOR SEALED', w / 2, h / 2 + 8); }, RX - .55, 4.75, 0, -PI / 2, { emissive: 2.6, rough: .3 });
sign(1.9, 1.3, 512, 350, (x, w, h) => { x.fillStyle = 'rgba(214,214,205,.8)'; x.font = `700 330px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('07', w / 2, h / 2 + 22); }, RX - .345, 2.6, -1.33, -PI / 2, { wear: 1500 });
[[-3.6, .5, -4.67], [4.1, .55, 6.405], [8.7, .5, -2.67]].forEach(([x, y, z], i) => sign(.5, .32, 256, 164, (c, w, h) => { c.fillStyle = '#e8e4d2'; c.fillRect(0, 0, w, h); c.fillStyle = '#16181a'; c.font = `700 44px ${FONT}`; c.fillText('HX-COOLANT', 12, 44); c.font = `400 26px ${FONT}`; c.fillText('40 L · UN 3082 · LOT 0' + (i + 4) + '7-B', 12, 80); for (let k = 0; k < 26; k++) c.fillRect(12 + k * 6, 100, (k * 7 % 3) + 1.5, 48); c.fillStyle = '#d6a610'; c.beginPath(); c.moveTo(210, 96); c.lineTo(240, 126); c.lineTo(210, 156); c.lineTo(180, 126); c.fill(); }, x, y, z, 0, { wear: 120, rough: .55 }));
const screens = [3.65, 4.95].map((z, i) => sign(.84, .48, 420, 240, () => { }, -RX + .398, 1.42, z, PI / 2, { emissive: 1.6, rough: .15 }));
function drawScreens() {
  screens.forEach((s, i) => { const x = s.ctx, w = 420, h = 240; x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; x.fillStyle = '#020b0f'; x.fillRect(0, 0, w, h);
    x.font = '700 17px Menlo,Consolas,monospace'; x.fillStyle = '#35e0c8'; x.fillText(i ? 'LOOP-B  THERMAL' : 'SUBSTATION 07 // STATUS', 12, 22); x.fillStyle = '#12403c'; x.fillRect(12, 30, w - 24, 1);
    x.font = '13px Menlo,Consolas,monospace';
    if (i === 0) { const rows = [['CONTAINMENT', 'BREACH', '#ff4a30'], ['BLAST DOOR', 'SEALED', '#ffb030'], ['PUMP A / B', 'NOMINAL', '#35e0c8'], ['INTRUDERS', String(window.__hostiles ?? 0).padStart(2, '0') + ' TRACKED', '#ff4a30'], ['COOLANT', (71 + Math.sin(TIME * .3) * 3).toFixed(1) + ' %', '#35e0c8'], ['GRID LOAD', (11.2 + Math.sin(TIME * .7) * .4).toFixed(2) + ' kV', '#35e0c8']];
      rows.forEach((r, k) => { x.fillStyle = '#6fa8a0'; x.fillText(r[0], 14, 56 + k * 24); x.fillStyle = r[2]; x.fillText(r[1], 190, 56 + k * 24); });
      if ((TIME * 2 | 0) % 2) { x.fillStyle = '#ff4a30'; x.fillRect(12, 204, w - 24, 24); x.fillStyle = '#020b0f'; x.font = '700 15px Menlo,monospace'; x.fillText('!! SECURITY DRONES RELEASED !!', 60, 221); } }
    else { x.strokeStyle = '#35e0c8'; x.lineWidth = 1.5; x.beginPath(); for (let k = 0; k < 100; k++) { const y = 120 + Math.sin(k * .22 + TIME * 2) * 26 * Math.sin(k * .05 + TIME * .4) + Math.sin(k * .9 + TIME * 5) * 5; k ? x.lineTo(12 + k * 4, y) : x.moveTo(12, y); } x.stroke();
      x.strokeStyle = '#12403c'; x.lineWidth = 1; for (let k = 0; k < 6; k++) { x.beginPath(); x.moveTo(12, 60 + k * 24); x.lineTo(w - 12, 60 + k * 24); x.stroke(); }
      for (let k = 0; k < 12; k++) { const v = .3 + .6 * Math.abs(Math.sin(k * 1.7 + TIME * (.5 + k * .07))); x.fillStyle = v > .8 ? '#ffb030' : '#1c8f82'; x.fillRect(14 + k * 33, 232 - v * 44, 22, v * 44); } }
    s.t.needsUpdate = true; });
}
drawScreens();

/* lights */
const fanSpot = new THREE.SpotLight(0xc4dcff, 8.5, 0, .172, .22, 0); fanSpot.position.set(0, 16, 0); fanSpot.target.position.set(0, 0, 0);
fanSpot.castShadow = true; fanSpot.shadow.mapSize.set(2048, 2048); fanSpot.shadow.camera.near = 8; fanSpot.shadow.camera.far = 17; fanSpot.shadow.bias = -.0004; fanSpot.shadow.normalBias = .02; fanSpot.shadow.radius = 2;
scene.add(fanSpot, fanSpot.target);
const flood = new THREE.SpotLight(0xffa860, 1000, 40, .8, .7, 2); flood.position.set(RX - .95, 5.22, -7.55); flood.target.position.set(-2.5, 0, 2.2);
flood.castShadow = true; flood.shadow.mapSize.set(2048, 2048); flood.shadow.camera.near = .6; flood.shadow.camera.far = 34; flood.shadow.bias = -.0006; flood.shadow.normalBias = .03; flood.shadow.radius = 2.5; flood.shadow.autoUpdate = false; flood.shadow.needsUpdate = true;
scene.add(flood, flood.target);
const tubeLights = [[-3.25, 3.1, -RZ + 1.5], [3.25, 3.1, -RZ + 1.5], [-3.25, 3.1, RZ - 1.5], [3.25, 3.1, RZ - 1.5]].map(p => { const l = new THREE.PointLight(0xb4e2ff, 24, 16, 2); l.position.set(...p); scene.add(l); return l; });
const beaconL = new THREE.PointLight(0xff7a10, 0, 11, 2); beaconL.position.set(RX - 1.0, 5.1, 0); scene.add(beaconL);
const doorL = new THREE.PointLight(0xff3018, 7, 9, 2); doorL.position.set(RX - 1.3, 4.3, 0); scene.add(doorL);
const consoleL = new THREE.PointLight(0x40ffe0, 2.2, 5, 2); consoleL.position.set(-RX + 1.0, 1.4, 4.3); scene.add(consoleL);
const vmFill = new THREE.PointLight(0xbcd2ff, .24, 1.6, 2); vmFill.position.set(-.28, .26, .5); camera.add(vmFill);   // soft view-model fill
const dynLights = []; for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffffff, 0, 14, 2); l.userData.ttl = 0; scene.add(l); dynLights.push(l); }

/* volumetric shaft + dust */
const coneMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  uniforms: { uT: { value: 0 }, uRot: { value: 0 }, uK: { value: 1 } },
  vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform float uT, uRot, uK; varying vec3 vP; varying vec3 vN; varying vec3 vV;
    float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
    void main(){ float a = atan(vP.z, vP.x); float y = (vP.y + 3.0) / 6.0;
      float edge = pow(abs(dot(normalize(vN), vV)), 1.6);
      float blades = 0.5 + 0.5 * smoothstep(-0.25, 0.55, sin(5.0 * (a + uRot)));
      float streak = 0.65 + 0.35 * n(vec2(a * 9.0, 1.0)) ;
      float haze = 0.7 + 0.3 * n(vec2(a * 3.0 + uT * 0.05, y * 3.0 - uT * 0.12));
      float v = mix(0.25, 1.0, y) * smoothstep(0.0, 0.08, y) * (1.0 - 0.75 * smoothstep(0.82, 1.0, y));
      gl_FragColor = vec4(vec3(0.62, 0.78, 1.0) * edge * blades * streak * haze * v * 0.5 * uK, 1.0); }` });
const cone = new THREE.Mesh(new THREE.CylinderGeometry(1.58, 2.52, 6, 64, 1, true), coneMat); cone.position.y = 3; cone.renderOrder = 5; scene.add(cone); noAO.push(cone);
const dotTex = (() => { const c = mkCanvas(64, 64), x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.35, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return texFrom(c, true, false); })();
const DUSTN = 420, dustP = new Float32Array(DUSTN * 3), dustS = [];
for (let i = 0; i < DUSTN; i++) { const y = rr(.1, 5.9), a = rr(0, TAU), r = Math.sqrt(R()) * lerp(2.5, 1.55, y / 6); dustP.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3); dustS.push([rr(-.05, .05), rr(-.06, .02), rr(-.05, .05), rr(0, 9)]); }
const dustG = new THREE.BufferGeometry(); dustG.setAttribute('position', new THREE.BufferAttribute(dustP, 3));
const dust = new THREE.Points(dustG, new THREE.PointsMaterial({ map: dotTex, size: .014, transparent: true, opacity: .6, color: new THREE.Color(1.6, 1.9, 2.4), blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }));
dust.frustumCulled = false; scene.add(dust);

let fanRot = 0;
updaters.push(dt => {
  fanRot += dt * 1.5; fan.rotation.y = fanRot; coneMat.uniforms.uRot.value = fanRot; coneMat.uniforms.uT.value = TIME; coneMat.uniforms.uK.value = lerp(.32, 1, sstep(2.2, 9, Math.hypot(camera.position.x, camera.position.z)));
  const bp = Math.pow(Math.max(0, Math.sin(TIME * 3.2)), 3); beaconL.intensity = bp * 70; beaconMat.emissiveIntensity = 1.5 + bp * 30;
  const fl = (Math.sin(TIME * 31) > .2 || vn(TIME * 6, 0, 256, 256, 3) > .35) ? 1 : .08; M.tubeF.emissiveIntensity = 7 * fl; tubeLights[2].intensity = 24 * (.55 + .45 * fl);
  for (const b of blinkers) b[0].visible = ((TIME + b[2]) % b[1]) < b[1] * .5;
  for (let i = 0; i < DUSTN; i++) { const s = dustS[i], j = i * 3; dustP[j] += (s[0] + Math.sin(TIME * .4 + s[3]) * .03) * dt; dustP[j + 1] += s[1] * dt; dustP[j + 2] += (s[2] + Math.cos(TIME * .33 + s[3]) * .03) * dt;
    const rm = lerp(2.5, 1.55, dustP[j + 1] / 6); if (dustP[j + 1] < .05 || Math.hypot(dustP[j], dustP[j + 2]) > rm) { const a = rr(0, TAU), r = Math.sqrt(R()) * 1.5; dustP[j] = Math.cos(a) * r; dustP[j + 1] = rr(4.5, 5.9); dustP[j + 2] = Math.sin(a) * r; } }
  dustG.attributes.position.needsUpdate = true;
  for (const l of dynLights) if (l.userData.ttl > 0) { l.userData.ttl -= dt; l.intensity = l.userData.peak * Math.max(0, l.userData.ttl / l.userData.dur) ** 2; } else if (!l.userData.held) l.intensity = 0;
});
let scrT = 0; updaters.push(dt => { scrT += dt; if (scrT > .25) { scrT = 0; drawScreens(); } });
function flash(pos, color, peak, dur, dist = 14) { let b = dynLights[0]; for (const l of dynLights) if (!l.userData.held && l.userData.ttl < b.userData.ttl) b = l; if (b.userData.held) return; b.position.copy(pos); b.color.set(color); b.distance = dist; b.userData.peak = peak; b.userData.dur = dur; b.userData.ttl = dur; b.intensity = peak; }


    let disposed = false;
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      reflRT.dispose();
      removeAdded();
    };
    return Object.assign(cleanup, { scene, colliders, props, floor, paintC, puddleC, floorTextures: T.floor, fan, cone, dust,
      authoring: { Kit, materials: M, floorMaterial: stdMat(T.floor, { tile: 4 }), sign } });
  } catch (failure) {
    removeAdded();
    throw failure;
  }
}
