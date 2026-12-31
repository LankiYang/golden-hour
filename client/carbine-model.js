import { workshop, buildOpenSight } from './compact-model.js';
import { WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';

// Metres, in the imported frame. The original reflex and its eye relief are
// unchanged. The prism has a coated objective behind its rear aperture.
const sights = {
  reflex: { line: [0, .1075, -.083], eye: [0, .1075, .088], adsDist: .171,
    portalZ: -.083, portalR: .011, reticle: 'dot', openFrame: true },
  irons: { line: [0, .103, .015], eye: [0, .103, .118], adsDist: .103 },
  holo: { line: [0, .110, -.043], eye: [0, .110, .077], adsDist: .120,
    portalZ: -.043, portalR: .0133, reticle: 'ring', openFrame: true },
  prism: { line: [0, .116, -.071], eye: [0, .116, .077], adsDist: .148,
    portalZ: -.038, portalR: .019, reticle: 'prism' },
};

// The flash plane sits 18 mm ahead of the crown, as on the stock carbine.
const muzzleTips = { none: 502, suppressor: 598, comp: 486, brake: 510 };
export function carbineSockets({ optic = 'reflex', muzzle = 'none' } = {}) {
  const sight = sights[optic];
  return { sight, aim: [0, -sight.eye[1], -sight.eye[2]], muzzle: [0, .046, -(muzzleTips[muzzle] + 18) / 1000] };
}

// Enamel swatches shared by the colour and metallic-roughness strips in
// hotel-carbine.glb. The workshop uses mm and forward distance U = -Z.
const teal = 0, silver = 1, steel = 2, rubber = 3, brass = 4, black = 5, ivory = 6;
const prismLensRadius = 19.7;

function clamp({ box, screw }, start, end, height) {
  box(steel, start, end, 74, height, 27, 1);
  for (const sign of [-1, 1]) {
    box(teal, start + 2, end - 2, 73, 80, 4, .8, 13 * sign);
    screw(15 * sign, start + 8, 76.5, 2.5);
    if (end - start > 35) screw(15 * sign, end - 8, 76.5, 2.5);
  }
}

function irons(tools) {
  const { box, side, tube, pin } = tools;
  clamp(tools, -27, -3, 81);
  clamp(tools, 364, 390, 81);
  // An actual peep hole with a high-contrast rear lip and guarded front post.
  box(teal, -20, -10, 80, 96.5, 14, 1.3);
  tube(steel, -19, -11, 103, 9, 5.7, 0, 32);
  tube(silver, -19.3, -19, 103, 6.4, 5.7, 0, 32);
  box(steel, 374, 380, 80, 103, 3.2, .5);
  tube(ivory, 373.75, 374.3, 102.22, 1.03, 0, 0, 14);
  for (const sign of [-1,1]) {
    side(steel, [[365,80],[370,92],[374,107],[382,107],[388,80]], 3.5, .8, sign*9);
    pin(silver, -15, 87, 4, 6, sign*9);
    tube(ivory, -20.2, -19.1, 103, .9, 0, sign*7.6, 12);
  }
}

function prism(tools) {
  const { box, tube, pin, screw } = tools;
  clamp(tools, 45, 137, 85);
  box(teal, 56, 127, 84, 97, 27, 2);
  tube(steel, 42, 144, 116, 23.5, 19.5, 0, 48);
  tube(rubber, 36, 54, 116, 25, 19.25, 0, 48);
  tube(teal, 56, 112, 116, 25.5, 23, 0, 40);
  tube(brass, 111, 114, 116, 25.3, 23, 0, 40);
  tube(black, 139, 155, 116, 26, 19, 0, 48);
  tube(teal, 141, 142, 116, prismLensRadius, 0, 0, 48);
  for (const u of [40, 45, 50, 146, 151]) tube(steel, u, u+1.5, 116, 26.5, 24.5, 0, 40);
  box(steel, 68, 95, 138, 148, 26, 2);
  for (let u=71; u<95; u+=4) box(black, u, u+1.5, 147, 149, 24, .4);
  for (const s of [-1,1]) {
    pin(black, 84, 116, 12, 9, s*25, 20);
    pin(teal, 84, 116, 10.5, 3, s*30, 20);
    screw(s*31.5, 84, 116, 4);
    box(ivory, 82, 86, 122, 124, .4, .1, s*31.5);
  }
}

function muzzleDevice({ tube, box }, id) {
  const tip = muzzleTips[id];
  tube(steel, 427, tip, 46, 12, 5);
  tube(teal, 432, 451, 46, 14.5, 11);
  tube(brass, 441, 444, 46, 15, 14);
  if (id === 'suppressor') {
    tube(black, 447, tip-1, 46, 21, 11, 0, 32);
    tube(steel, 468, tip-19, 46, 21.4, 20.7, 0, 32);
    for (const u of [451, 456, 461, 578, 583, 588])
      tube(teal, u, u+2, 46, 21.9, 20.5, 0, 32);
    tube(black, tip-2, tip, 46, 10, 5);
  } else if (id === 'comp') {
    for (let u=451; u<tip; u+=9) tube(steel, u, u+7, 46, 14, 11);
    for (const sign of [-1,1])
      box(teal, 450, tip-1, 37, 45, 3, .7, sign*11.5);
  } else {
    // Three expansion chambers with lateral vents and continuous top/bottom ribs.
    for (const u of [450, 467, 484, tip-9]) tube(teal, u, u+9, 46, 17, 11);
    for (const y of [31, 56]) box(steel, 449, tip-1, y, y+5, 16, 1);
  }
}

function foregrip({ box, tube, screw }) {
  // Before the -90 degree X rotation, U is downward and Y is forward.
  box(steel, -26, -13, 247, 293, 30, 1.5);
  for (const sign of [-1,1]) screw(sign*15, -19, 270, 3.5);
  tube(teal, -16, 67, 270, 15);
  tube(black, -12, 2, 270, 17, 14);
  tube(rubber, 3, 61, 270, 15.6, 14);
  for (let u=8; u<61; u+=7) tube(steel, u, u+2, 270, 16, 15);
  tube(black, 61, 69, 270, 17, 12);
}

function angled({ box, side, screw }) {
  box(steel, 212, 328, 14, 26, 26, 1.4);
  side(teal, [[215,21],[229,-13],[266,-24],[316,-16],[333,1],[311,21]], 30, 1.7);
  side(rubber, [[299,9],[292,-22],[315,-33],[326,-13]], 24, 1.4);
  for (const s of [-1,1]) {
    box(rubber, 235, 293, -8, 10, 2, .8, s*15.6);
    for (let u=247; u<290; u+=5) box(black, u, u+2, -6, 8, .9, .3, s*16.7);
    for (const u of [241,297]) screw(s*16, u, 9, 2.8);
  }
}

function laser({ box, tube, screw }) {
  box(steel, 329, 395, 16, 26, 30, 1.5);
  box(teal, 326, 393, -8, 18, 33, 3);
  tube(black, 391, 404, 5, 10.5, 0, 4);
  tube(brass, 403, 405, 5, 6, 0, 4);
  tube(ivory, 404, 405.5, 5, 2.5, 0, 4);
  tube(rubber, 320, 328, 5, 8);
  for (const sign of [-1,1]) {
    screw(sign*16.5, 383, 5, 3.4);
    for (let u=339; u<370; u+=5) box(steel, u, u+2.5, 0, 11, 2, .5, sign*16.5);
  }
}

function stock({ box, side, tube, screw, pin }, id) {
  tube(steel, -109, -49, 45, 14.5);
  tube(silver, -70, -65, 45, 15.6, 14);
  if (id === 'light') {
    for (const s of [-1,1]) {
      box(teal, -128, -81, 26, 55, 12, 2, s*12);
      screw(s*18, -95, 40, 4);
      tube(silver, -232, -101, 40, 5.6, 0, s*13, 16);
    }
    side(steel, [[-109,29],[-121,21],[-222,-39],[-225,-28],[-124,34]], 14, 1.3);
    box(teal, -237, -218, -44, 57, 37, 3);
    box(rubber, -245, -236, -48, 60, 39, 2);
  } else {
    side(teal, [[-78,54],[-110,66],[-279,66],[-290,-64],[-259,-64],[-211,4],[-101,14],[-78,27]], 40, 3.2);
    side(rubber, [[-116,62],[-138,74],[-269,74],[-282,59],[-130,51]], 43, 3);
    box(rubber, -302, -282, -69, 68, 44, 3);
    for (let y=-60; y<64; y+=10) box(black, -304, -300, y, y+4, 42, 1);
    for (const s of [-1,1]) {
      box(steel, -248, -127, 23, 44, 3, 1, s*20);
      for (const u of [-216,-184,-152]) pin(black, u, 33, 7, 2, s*21);
      screw(s*20, -105, 37, 4);
      screw(s*20, -263, -23, 5);
    }
  }
}

function fastLoop({ side }) {
  // Follow the curved floorplate. Leave a real opening through the loop.
  side(rubber, [[142,-177],[148,-174],[157,-197],[183,-185],[173,-163],[179,-160],
    [191,-188],[154,-205]], 16, 1.2);
  side(brass, [[153,-200],[171,-192],[173,-196],[155,-204]], 17, .6);
}

function extendedMagazine(source) {
  const part = source.clone();
  const { position, normal } = part.attributes;
  // Extend only the middle of the curved body. The feed lips, original
  // painted floorplate and reload contact surface keep their own shape.
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const t = Math.max(0, Math.min(1, (-y - .070) / .056));
    position.setY(i, y - .048 * t);
    position.setZ(i, position.getZ(i) - .018 * t);
    if (t > 0 && t < 1) {
      // Apply the inverse transpose of the stretch and shear. Preserve
      // authored normals even on coincident vertices in the quantized GLB.
      const x = normal.getX(i), z = normal.getZ(i);
      const ny = (.056 * normal.getY(i) - .018 * z) / (.056 + .048);
      const length = Math.hypot(x, ny, z);
      normal.setXYZ(i, x / length, ny / length, z / length);
    }
  }
  return part;
}

function holo(tools) {
  clamp(tools, 39, 109, 86);
  buildOpenSight(tools, 'holo', 43, 110);
}

const parts = { irons, holo, prism, comp: muzzleDevice, brake: muzzleDevice, suppressor: muzzleDevice,
  vgrip: foregrip, angled, laser, fast: fastLoop, light: stock, heavy: stock };

// The shared hood and screws use the workshop's paint tuples. Convert these
// to the closest finishes on this atlas, keeping the original single draw.
function swatch(paint) {
  if (typeof paint === 'number') return paint;
  const [, roughness, metalness, glow] = paint;
  if (glow) return ivory;
  if (roughness > .8) return metalness < .05 ? rubber : black;
  return metalness >= .5 ? teal : steel;
}

function accessory(T, id) {
  const uv = [], uv1 = [], moving = [];
  const tools = workshop(T, ([x,y,z], normal, paint) => {
    // A continuous oblique projection gives the grain a tangent along all
    // three axes, without seams around turned tubes or the grip.
    uv.push((x-z) / 62, (y + .35*x + .65*z) / 62);
    uv1.push((swatch(paint) + .5) / 7, .5);
    moving.push(+(id === 'fast'), 0);
  });
  parts[id](tools, id);
  const geometry = tools.geometry();
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('uv1', new T.Float32BufferAttribute(uv1, 2));
  geometry.setAttribute('movingPart', new T.Uint8BufferAttribute(moving, 2));
  if (id === 'vgrip') geometry.rotateX(-Math.PI/2);
  return geometry;
}

// Bake the six unique GLB parts once. The source owns those buffers, its
// atlas and a lazy cache of individual attachments, never whole combinations.
export function prepareCarbine(T, gltf, mergeGeometries) {
  const slots = { Frame: null, IndexPaddle: null, Magazine: 'magazine', Muzzle: 'muzzle', Optic: 'optic', Stock: 'stock' };
  const required = new Set(Object.keys(slots));
  const factory = new Map(), variants = new Map();
  let material;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(node => {
    if (!node.isMesh) return;
    const part = node.geometry;
    if (!required.delete(node.name) || factory.has(part) || !part.index || !part.attributes.uv1)
      throw Error('卡宾枪几何体不兼容。');
    material ??= node.material;
    if (!material?.isMaterial || material !== node.material) throw Error('卡宾枪部件材质不一致。');
    part.applyMatrix4(node.matrixWorld);
    const count = part.attributes.position.count;
    const moving = new T.BufferAttribute(new Uint8Array(count * 2), 2);
    if (node.name === 'Magazine' || node.name === 'IndexPaddle') {
      const isMag = node.name === 'Magazine';
      for (let i = 0; i < count; i++) moving.setXY(i, +isMag, +!isMag);
    }
    part.setAttribute('movingPart', moving);
    factory.set(part, slots[node.name]);
  });
  if (required.size || gltf.scenes.length !== 1) throw Error('卡宾枪模型部件不完整。');
  function variant(id, original) {
    if (!variants.has(id)) {
      if (id !== 'ext' && !Object.hasOwn(parts, id)) throw Error('缺少卡宾枪配件 ' + id);
      variants.set(id, id === 'ext' ? extendedMagazine(original) : accessory(T, id));
    }
    return variants.get(id);
  }
  function buildMesh(build) {
    const selected = [];
    for (const [part, slot] of factory) {
      if (!slot || build[slot] === WEAPON_ATTACHMENT_CHOICES.ar[slot][0]) selected.push(part);
      else {
        if (build[slot] === 'fast') selected.push(part);
        selected.push(variant(build[slot], part));
      }
    }
    if (build.underbarrel !== 'none') selected.push(variant(build.underbarrel));
    const geometry = mergeGeometries(selected);
    if (!geometry) throw Error('卡宾枪几何体不兼容。');
    if (build.camo && build.camo !== 'factory') {
      const mask = new Uint8Array(geometry.attributes.position.count);
      let start = 0;
      for (const part of selected) {
        const { uv1, position } = part.attributes;
        const prism = part === variants.get('prism');
        for (let i = 0; i < uv1.count; i++) {
          const finish = Math.floor(uv1.getX(i) * 7);
          if (finish !== teal && finish !== steel) continue;
          // The objective and inner tube borrow the body swatches. Protect
          // the entire optical path, including the off-axis view from the hip.
          if (prism && Math.hypot(position.getX(i), position.getY(i) - sights.prism.line[1]) <=
              prismLensRadius / 1000 + 1e-6) continue;
          mask[start + i] = 255;
        }
        start += uv1.count;
      }
      geometry.setAttribute('camoMask', new T.BufferAttribute(mask, 1, true));
    }
    return new T.Mesh(geometry, material);
  }
  function dispose() {
    for (const part of variants.values()) part.dispose();
    variants.clear();
  }
  return { buildMesh, dispose };
}
