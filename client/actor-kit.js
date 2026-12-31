import { sculptFieldKit } from './operator-field-kit.js';

// Meridian uses a bent-arm bind pose. Keep the fitted fingers, cuffs and
// sleeve weights intact and match the canvas, leather and rubber finishes of
// the native gloves. Only the sleeves and identification tape change sides.
const sleeve = [0x426987, 0x853730], tape = [0x2c77c4, 0xcf312e];
const cloth = {
  'TeamFabric': 0x756444, 'Midnight softshell': 0x383d40,
  'Charcoal webbing': 0x3c372b, 'TeamShell': 0x736246,
  'Graphite ceramic': 0x514833, 'Brushed champagne hardware': 0x857759,
  'Pewter edge': 0x73644d,
};
const gloves = { 'Midnight softshell': 0x91805e, 'Charcoal webbing': 0x6b5a3f, 'Graphite ceramic': 0x433b30 };

function clothTint(name, bone) {
  if (bone.startsWith('Hand')) return gloves[name];
  if (name === 'TeamFabric' && (bone.startsWith('UpperArm') || bone.startsWith('Forearm'))) return sleeve;
  if (bone.startsWith('Thigh') || bone.startsWith('Shin')) {
    if (name === 'TeamFabric') return 0x535557;
    if (name === 'TeamShell') return 0x554d3d;
  }
  if (bone === 'neck' || bone === 'head') return 0x393125;
  return cloth[name];
}

// Keep the collar that bridges the animated neck and head. Remove the
// obsolete visor, hard shell and printed chest / pack insignia entirely.
function keep(name, bone, x, y, z) {
  if (bone === 'head')
    return name === 'Charcoal webbing' && y < 1.585 && Math.abs(x) < .081 && z < .112;
  if (bone.startsWith('UpperArm')) return name === 'TeamFabric';
  if (bone.startsWith('Forearm')) return name === 'TeamFabric' || name === 'Midnight softshell';
  if (bone !== 'chest') return true;
  if (name === 'TeamAccent' || name === 'Pewter edge' || name === 'Ivory identification') return false;
  if (name === 'Brushed champagne hardware') return z > 0 && z < .15;
  if (name === 'Charcoal webbing') return z > -.166;
  if (name === 'Graphite ceramic') return z > -.16;
  return true;
}

// The native field kit is authored in millimetres facing -Z. Meridian
// faces +Z and its head joint sits at the base of the skull. Recenter the
// goggles on the same point used by the pose and head-volume tests.
function equipment(T, skeleton) {
  const kit = sculptFieldKit(T);
  const joint = name => skeleton.bones.indexOf(skeleton.getBoneByName(name));
  const position = name => skeleton.getBoneByName(name).getWorldPosition(new T.Vector3());
  const head = position('head'), headId = joint('head'), chestId = joint('chest');
  for (const v of kit.vertices) {
    const helmet = v.bone === 4;
    v.bone = helmet ? headId : chestId;
    const { x, y, z } = v.p;
    if (helmet) v.p.set(-x, y - 1685 + 90, -z).multiplyScalar(.001).add(head);
    // Seat the vest on Meridian's lower shoulder line and shallower front plate.
    else v.p.set(-x, y - 32, -z - 6).multiplyScalar(.001);
    v.n.set(-v.n.x, v.n.y, -v.n.z);
  }
  // A backing for the magazine pouches, woven pack straps and a single
  // contrasting tape strip replace Meridian's raised metallic badges.
  const tint = new T.Color();
  function add(geo, bone, paint) {
    const start = kit.vertices.length;
    for (const index of geo.index.array) kit.indices.push(index + start);
    for (let i = 0; i < geo.attributes.position.count; i++) {
      const p = new T.Vector3().fromBufferAttribute(geo.attributes.position, i);
      const n = new T.Vector3().fromBufferAttribute(geo.attributes.normal, i);
      const shade = .83 + .15 * n.y;
      const { r, g, b } = tint.setHex(paint === tape ? tape[0] : paint).multiplyScalar(shade);
      kit.vertices.push({ p, n, bone, r, g, b, rough: .84, metal: .04, tapeShade: paint === tape ? shade : 0 });
    }
  }
  function webbing(x, y, z, w, h, d, paint) {
    add(new T.BoxGeometry(w, h, d).translate(x, y, z).scale(.001, .001, .001), chestId, paint);
  }
  webbing(0, 1255, 158, 185, 174, 56, 0x524733);
  for (let i = 0; i < 5; i++) webbing(0, 1182 + i * 31, -185, 219, 18, 11, 0x594e3b);
  webbing(0, 1361, -186, 131, 42, 14, 0x282821);
  webbing(0, 1361, -194, 111, 22, 5, tape);

  // Radio pouch, whip and webbing run up the left edge of the carrier.
  webbing(158, 1285, -113, 62, 142, 72, 0x423d2d);
  webbing(158, 1355, -121, 45, 55, 51, 0x262620);
  webbing(166, 1378, -117, 10, 48, 10, 0x131615);
  webbing(166, 1503, -117, 3, 211, 3, 0x171a1b);
  for (const sign of [-1, 1]) {
    webbing(sign * 124, 1442, -26, 43, 66, 182, 0x64553e);
    webbing(sign * 124, 1467, -85, 49, 17, 70, 0x988762);
  }
  // Gather the scarf around the animated neck, tucked into the carrier.
  const folds = [[97, 1441], [102, 1470], [92, 1486], [98, 1496],
    [83, 1512], [90, 1523], [81, 1534], [85, 1549], [71, 1557]];
  const scarf = new T.LatheGeometry(folds.map(([r, y]) => new T.Vector2(r, y)), 24);
  const points = scarf.attributes.position;
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), y = points.getY(i), z = points.getZ(i);
    const slant = 9 * Math.sin(.041 * x + .015 * z + y * .008) - .13 * z;
    points.setXYZ(i, x, y + slant, z * 1.05 + 20);
  }
  scarf.computeVertexNormals();
  add(scarf.scale(.001, .001, .001), joint('neck'), 0x63503a);

  // The original rigid shoulder plates intersect the sleeves after aiming.
  // Follow each upper arm axis with a fabric band instead.
  for (const side of ['L', 'R']) {
    const name = 'UpperArm' + side, origin = position(name);
    const axis = position('Forearm' + side).sub(origin).normalize();
    const turn = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis);
    const centre = origin.addScaledVector(axis, .146);
    for (const [radius, width, paint] of [[.082, .05, 0x242626], [.083, .033, tape]]) {
      const band = new T.CylinderGeometry(radius, radius, width, 18, 1, true);
      add(band.applyQuaternion(turn).translate(centre.x, centre.y, centre.z), joint(name), paint);
    }
  }
  return kit;
}

// Keep all shading on the shared vertices. The two teams use exactly the
// same folds and weave, with no extra texture or per-frame shader work.
function fabricShade(position, i, bone, name) {
  const isSleeve = name === 'TeamFabric' && (bone.startsWith('UpperArm') || bone.startsWith('Forearm'));
  const trouser = name === 'Midnight softshell' && (bone.startsWith('Thigh') || bone.startsWith('Shin'));
  if (!isSleeve && !trouser) return 1;
  const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
  const seam = 122 * y + 61 * Math.abs(x) - 39 * z;
  const wrinkle = Math.sin(seam + 1.7 * Math.sin(z * 54));
  return .88 + .25 * wrinkle + .19 * Math.sin(79 * x + 43 * y + 73 * z);
}

// Bake one shared, indexed skin for the entire match. Transfer the original
// UVs and weights verbatim, compacting away superseded triangles and vertices.
// The extra material channels feed the same single-draw shader at both LODs.
export function bakeActorKit(T, pieces) {
  const skeleton = pieces[0].skeleton;
  const kit = equipment(T, skeleton);
  const geometry = new T.BufferGeometry(), index = [];
  let count = 0;
  const spans = pieces.map(({ geometry: source, material }) => {
    const { position, skinIndex } = source.attributes;
    const remap = new Int32Array(position.count).fill(-1);
    for (let i = 0; i < position.count; i++) {
      const bone = skeleton.bones[skinIndex.getX(i)].name;
      if (keep(material.name, bone, position.getX(i), position.getY(i), position.getZ(i))) remap[i] = count++;
    }
    const faces = source.index.array;
    for (let j = 0; j < faces.length; j += 3) {
      const a = remap[faces[j]], b = remap[faces[j + 1]], c = remap[faces[j + 2]];
      if (a >= 0 && b >= 0 && c >= 0) index.push(a, b, c);
    }
    return { source, material, remap };
  });
  for (const i of kit.indices) index.push(i + count);
  geometry.setIndex(index);
  const total = count + kit.vertices.length;
  const attrs = geometry.attributes;
  for (const [name, a] of Object.entries(pieces[0].geometry.attributes)) {
    geometry.setAttribute(name, new T.BufferAttribute(new a.array.constructor(total * a.itemSize), a.itemSize, a.normalized));
  }
  const color = new T.BufferAttribute(new Float32Array(total * 3), 3);
  const opponent = new T.BufferAttribute(new Float32Array(total * 3), 3);
  const finish = new T.BufferAttribute(new Uint8Array(total * 3), 3, true);
  const blue = new T.Color(), red = new T.Color();
  for (const { source, material: m, remap } of spans) {
    for (const [name, a] of Object.entries(source.attributes))
      for (let i = 0; i < remap.length; i++)
        if (remap[i] >= 0) attrs[name].copyAt(remap[i], a, i);
    let last;
    for (let i = 0; i < remap.length; i++) {
      const j = remap[i];
      if (j < 0) continue;
      const bone = skeleton.bones[attrs.skinIndex.getX(j)].name;
      const tint = clothTint(m.name, bone) ?? m.color.getHex();
      const shade = fabricShade(attrs.position, j, bone, m.name);
      if (tint !== last) {
        last = tint;
        blue.setHex(tint === sleeve ? sleeve[0] : tint);
        red.setHex(tint === sleeve ? sleeve[1] : tint);
      }
      color.setXYZ(j, blue.r * shade, blue.g * shade, blue.b * shade);
      opponent.setXYZ(j, red.r * shade, red.g * shade, red.b * shade);
      finish.setXYZ(j, Math.max(.7, m.roughness), Math.min(.14, m.metalness), m.normalMap ? m.normalScale.x : .32);
    }
  }
  red.setHex(tape[1]);
  for (const v of kit.vertices) {
    const { p, n, bone, r, g, b, rough, metal } = v, i = count++;
    attrs.position.setXYZ(i, p.x, p.y, p.z);
    attrs.normal.setXYZ(i, n.x, n.y, n.z);
    attrs.uv.setXY(i, (p.x + .5 * p.z) * 16, p.y * 16);
    attrs.skinIndex.setX(i, bone);
    attrs.skinWeight.setX(i, 1);
    color.setXYZ(i, r, g, b);
    if (v.tapeShade) opponent.setXYZ(i, red.r * v.tapeShade, red.g * v.tapeShade, red.b * v.tapeShade);
    else opponent.setXYZ(i, r, g, b);
    finish.setXYZ(i, rough, metal, rough > .7 ? .35 : 0);
  }
  return geometry.setAttribute('color', color).setAttribute('opponent', opponent).setAttribute('finish', finish);
}
