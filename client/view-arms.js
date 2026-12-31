import { shaderTextures } from './scene-disposer.js';
// Rig layout is part of the packed arm mesh. Slots 0/1 are wrist and palm,
// 2–16 are three bones per digit, 17–19 are wrist, forearm and elbow.
// All lengths below are in metres. Pose channels are authored in degrees.
const parents = [-1, 0, 0, 2, 3, 0, 5, 6, 1, 8, 9, 1, 11, 12, 0, 14, 15, -1, -1, -1];
const fingers = [
  // knuckle origin, splay, twist, proximal and middle phalanx lengths
  [.0275, .0885, .0005, 4, -4, .045, .026],
  [.0065, .0925, -.001, 0, 0, .050, .030],
  [-.0135, .087, .0005, -4, 5, .046, .028],
  [-.0315, .0775, .004, -9, 10, .036, .021],
];
const rad = Math.PI / 180;
const forearm = .27;

function skeleton(T, mesh) {
  const bones = parents.map(() => new T.Bone());
  for (const [i, parent] of parents.entries()) (parent < 0 ? mesh : bones[parent]).add(bones[i]);
  bones[1].position.set(-.003, 0, -.002);
  for (const [i, [x, y, z, splay, twist, a, b]] of fingers.entries()) {
    const k = 2 + i * 3;
    bones[k].position.set(x, y, z);
    if (parents[k] === 1) bones[k].position.sub(bones[1].position);
    bones[k].rotation.set(0, twist * rad, -splay * rad, 'ZYX');
    bones[k + 1].position.y = a;
    bones[k + 2].position.y = b;
  }
  const thumb = new T.Vector3(.5, .82, .28).normalize();
  const lateral = new T.Vector3(-.74, .3, .6);
  lateral.addScaledVector(thumb, -lateral.dot(thumb)).normalize();
  bones[14].position.set(.0215, .0175, .0095);
  bones[14].quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(
    new T.Vector3().crossVectors(thumb, lateral), thumb, lateral));
  bones[15].position.y = .046;
  bones[16].position.y = .033;
  bones[18].position.y = -forearm / 2;
  bones[19].position.y = -forearm;
  mesh.updateMatrixWorld(true);
  const skin = new T.Skeleton(bones);
  mesh.bind(skin, new T.Matrix4());
  return bones;
}

// Each vertex has up to three corrective rotations in bind space. Joint
// transforms alone would leave creases between the thumb and palm.
const jointShader = `
attribute vec4 aBend, aAux, aCol;
attribute vec2 aBend2;
attribute vec3 aNrm2;
uniform vec4 bend[20];
uniform vec3 pivot[20], thumbRef;
uniform vec2 thenar;
varying vec4 armColor;
varying float fold;
vec3 turn(vec3 p, vec3 axis) {
  float a = length(axis);
  if(a < .00001) return p;
  vec3 k = axis / a;
  return p*cos(a) + cross(k,p)*sin(a) + k*dot(p,k)*(1.-cos(a));
}
void articulation(inout vec3 p, inout vec3 n, vec2 influence) {
  if(abs(influence.y) < .00001) return;
  int i = int(influence.x+.5);
  vec3 r = bend[i].xyz * influence.y;
  p = pivot[i] + turn(p-pivot[i],r);
  n = turn(n,r);
}
void pad(inout vec3 p, inout vec3 n, vec3 center, vec3 radii, vec3 offset) {
  vec3 q = (p-center)/radii;
  float d = dot(q,q);
  if(d >= 1.) return;
  vec3 slope = -12.*d*(1.-d)*q/radii;
  n = normalize(n - slope*(dot(n,offset)/(1.+dot(slope,offset))));
  p += offset*((1.+2.*d)*(1.-d)*(1.-d));
}
`;
const deform = `
vec3 armPoint = position;
float opening = clamp(dot(thumbRef,bend[14].xyz)/dot(thumbRef,thumbRef),0.,1.05);
objectNormal = normalize(objectNormal+aNrm2*opening);
if (thenar.x+thenar.y>0. && position.y>.0 && position.y<.08 && position.x>.0) {
  pad(armPoint,objectNormal,vec3(.0285,.046,.025),vec3(.023,.027,.029),thenar.x*vec3(-.0027,.0053,.0001));
  pad(armPoint,objectNormal,vec3(.037,.038,.015),vec3(.021,.030,.027),thenar.y*vec3(.0058,.0005,.0014));
}
articulation(armPoint,objectNormal,aBend.xy);
articulation(armPoint,objectNormal,aBend.zw);
articulation(armPoint,objectNormal,aBend2);
vec2 flex = vec2(bend[int(aBend.x+.5)].w,bend[int(aBend.z+.5)].w);
vec2 k = clamp(flex/1.5,0.,1.15);
float tendon = aCol.a*(1.-aCol.g)*.0007*clamp(1.-flex.x/.6,0.,1.35);
armPoint += objectNormal*(dot(aAux.xy,k*(2.-k))+tendon);
armColor = aCol;
fold = dot(aAux.zw, flex);
`;
const clothShader = `
uniform sampler2D glove, zones, detail, weave, printNoise;
uniform vec3 atlas;
varying vec4 armColor;
varying float fold;
`;
const cloth = `
vec2 armUV = vNormalMapUv;
float cavity = armColor.r;
float surfaceRoughness = .88;
float surfaceMetal = 0.;
vec2 relief;
if(armColor.g < .5) {
  // The packed normal atlas stores stitch height, roughness and slack-fold
  // height. Differentiate at the projected texel size to avoid sparkling.
  vec2 footprint = max(abs(dFdx(armUV)),abs(dFdy(armUV)));
  float stepUV = max(atlas.x,.75*max(footprint.x,footprint.y));
  vec3 centre = texture2D(normalMap,armUV).rgb;
  vec2 u = texture2D(normalMap,armUV+vec2(stepUV,0.)).rb;
  vec2 v = texture2D(normalMap,armUV+vec2(0.,stepUV)).rb;
  vec2 pressure = vec2(1.,clamp(armColor.b+.9*fold,0.,1.8));
  relief = vec2(dot(centre.rb-u,pressure),dot(centre.rb-v,pressure))*(atlas.y/stepUV);
  vec3 mask = texture2D(zones,armUV).rgb;
  vec4 grain = 2.*texture2D(detail,armUV*atlas.z)-1.;
  vec2 textureSlope = .85*mask.r*grain.rg + .75*mask.g*grain.ba;
  relief += textureSlope;
  surfaceRoughness = centre.g;
  surfaceMetal = smoothstep(.6,.9,mask.r*mask.b);
  float crease = max(.5-centre.b,0.)*pressure.y;
  vec3 leather = texture2D(glove,armUV).rgb;
  diffuseColor.rgb *= leather*(.57+.43*cavity)*(1.-crease+.25*(textureSlope.x+textureSlope.y));
} else {
  vec2 panel = armUV*vec2(4.5,6.5);
  vec3 printA = texture2D(printNoise,panel/27.).rgb;
  vec3 printB = texture2D(printNoise,panel/9.+.53).rgb;
  vec3 camo = mix(vec3(.23,.195,.14),vec3(.118,.112,.079),smoothstep(.43,.49,printA.g+.22*printB.r));
  camo = mix(camo,vec3(.065,.055,.038),smoothstep(.73,.81,printA.b+.12*printB.g));
  camo = mix(camo,vec3(.34,.29,.207),smoothstep(.66,.72,printA.r+.08*printB.b));
  vec2 grain = texture2D(weave,armUV/.032).rg-.5;
  relief = grain+1.6*(texture2D(weave,armUV/.19+.37).ba-.5);
  float cuff = smoothstep(.45,.55,armColor.a);
  vec3 fabric = mix(camo,vec3(.091,.075,.048),cuff);
  diffuseColor.rgb *= fabric*(1.+.2*(grain.x+grain.y))*(.32+.68*cavity);
}
`;

function createArmMaterial(T, textures, uniforms) {
  const material = new T.MeshStandardMaterial({ normalMap: textures.seams.value });
  material[shaderTextures] = Object.values(textures).map(uniform => uniform.value);
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, textures, uniforms);
    shader.vertexShader = jointShader + shader.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + deform)
      .replace('#include <begin_vertex>', 'vec3 transformed = armPoint;');
    shader.fragmentShader = clothShader + shader.fragmentShader
      .replace('#include <map_fragment>', cloth)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = surfaceMetal;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = surfaceRoughness;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(tbn * vec3(relief,1.));');
  };
  return material;
}

function createTextures(T, source) {
  function texture(entry, repeat = false) {
    const map = new T.Texture(entry.image);
    map.flipY = entry.flipY;
    if (entry.srgb) map.colorSpace = T.SRGBColorSpace;
    if (repeat) map.wrapS = map.wrapT = T.RepeatWrapping;
    map.needsUpdate = true;
    return { value: map };
  }
  const { data, width, height } = source.sleeve.noise;
  const noise = new T.DataTexture(data, width, height);
  noise.wrapS = noise.wrapT = T.RepeatWrapping;
  noise.magFilter = noise.minFilter = T.LinearFilter;
  noise.needsUpdate = true;
  return { glove: texture(source.atlas.albedo), seams: texture(source.atlas.data),
    zones: texture(source.atlas.mask), detail: texture(source.atlas.detail, true),
    weave: texture(source.sleeve.weave, true), printNoise: { value: noise } };
}

function createHand(T, source, attributes, index, textures, side) {
  const geometry = new T.BufferGeometry();
  for (const [name, attribute] of Object.entries(attributes)) geometry.setAttribute(name, attribute);
  geometry.setIndex(index);
  if (side > 0) geometry.setDrawRange(0, index.count - 3 * source.info.stats.watchTris);
  const bend = new Float32Array(80), pivot = new Float32Array(60);
  const { S, SZ } = source.info.layout;
  const uniforms = {
    atlas: { value: new T.Vector3(1 / SZ, S / SZ, SZ / (S * 14)) },
    thenar: { value: new T.Vector2() }, bend: { value: bend }, pivot: { value: pivot },
    thumbRef: { value: new T.Vector3().fromArray(source.info.thumbRef) },
  };
  const material = createArmMaterial(T, textures, uniforms);
  const mesh = new T.SkinnedMesh(geometry, material);
  mesh.name = side < 0 ? 'support-hand' : 'trigger-hand';
  mesh.frustumCulled = false;
  const bones = skeleton(T, mesh);
  mesh.scale.x = side;
  const rest = bones.map(b => b.quaternion.clone());
  const basis = bones.map(b => new T.Quaternion().setFromRotationMatrix(b.matrixWorld));
  for (let i = 1; i <= 16; i++) new T.Vector3().setFromMatrixPosition(bones[i].matrixWorld).toArray(pivot, 3 * i);
  pivot.set(pivot.subarray(42, 45), 54);
  pivot[58] = -forearm;
  const local = new T.Quaternion(), euler = new T.Euler();
  function writeBend(slot, rotation, angle, frame) {
    const sin = Math.hypot(rotation.x, rotation.y, rotation.z);
    const amount = sin < 1e-8 ? 0 : 2 * Math.atan2(sin, Math.abs(rotation.w)) * Math.sign(rotation.w) / sin;
    axis.set(rotation.x, rotation.y, rotation.z).multiplyScalar(amount);
    if (frame) axis.applyQuaternion(frame);
    axis.toArray(bend, slot * 4);
    bend[slot * 4 + 3] = angle;
  }
  function digit(slot, x, y, z) {
    local.setFromEuler(euler.set(x * rad, y * rad, z * rad, 'ZXY'));
    bones[slot].quaternion.multiplyQuaternions(rest[slot], local);
    writeBend(slot, local, (slot === 1 ? y : x) * rad, basis[slot]);
  }
  const down = new T.Vector3(0, -1, 0), up = new T.Vector3(0, 1, 0);
  const axis = new T.Vector3(), dir = new T.Vector3(), wrist = new T.Vector3();
  const shoulder = new T.Vector3(), pole = new T.Vector3(), elbow = new T.Vector3();
  const across = new T.Vector3(), normal = new T.Vector3(), z = new T.Vector3();
  const swing = new T.Quaternion(), inv = new T.Quaternion(), basisMatrix = new T.Matrix4();
  // Idle sway changes the wrist and elbow, but rarely the finger pose.
  const previous = new Float32Array(22).fill(NaN);
  function articulate(angles) {
    let i = 0;
    while (i < previous.length && previous[i] === angles[i]) i++;
    if (i === previous.length) return;
    previous.set(angles);
    digit(1, 0, angles[21], 0);
    for (let f = 0; f < 4; f++) {
      const root = 2 + f * 3, i = f * 4;
      digit(root, angles[i], 0, -angles[i + 1]);
      digit(root + 1, angles[i + 2], 0, 0);
      digit(root + 2, angles[i + 3], 0, 0);
    }
    digit(14, angles[16], 0, -angles[17]);
    local.setFromAxisAngle(up, angles[18] * rad);
    bones[14].quaternion.multiply(local);
    writeBend(18, local, angles[18] * rad, basis[14]);
    digit(15, angles[19], 0, 0);
    digit(16, angles[20], 0, 0);
  }

  function pose(grip, cfg, weaponMatrix, inverse) {
    const { pos, quat, pose: angles } = grip;
    const hand = bones[0];
    hand.position.set(pos.x * side, pos.y, pos.z);
    hand.quaternion.set(quat.x, quat.y * side, quat.z * side, quat.w);
    articulate(angles);

    // Solve an elbow in camera space. The shoulder can advance at full
    // extension while the authored wrist socket stays on the weapon.
    wrist.copy(pos).applyMatrix4(weaponMatrix);
    shoulder.copy(side < 0 ? cfg.shoulderL : cfg.shoulderR);
    dir.subVectors(wrist, shoulder);
    const distance = dir.length();
    dir.normalize();
    const upper = .345, lower = .30;
    const reach = Math.max(.065, Math.min(distance, (upper + lower) * cfg.reach));
    if (distance > reach) shoulder.addScaledVector(dir, distance - reach);
    const along = (reach * reach + upper * upper - lower * lower) / (2 * reach);
    pole.copy(cfg.pole);
    pole.x *= side;
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    elbow.copy(wrist).addScaledVector(dir, along - reach)
      .addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along))).applyMatrix4(inverse);
    elbow.x *= side;
    dir.subVectors(elbow, hand.position).normalize().applyQuaternion(inv.copy(hand.quaternion).invert());

    // A vertical wrist bends further forward than sideways. Smoothly limit
    // the swing, then split pronation across the forearm joints.
    const azimuth = Math.atan2(dir.z, dir.x), dx = Math.cos(azimuth), dz = Math.sin(azimuth);
    const limit = rad / Math.hypot(dx / (dx >= 0 ? 22 : 34), dz / (dz >= 0 ? 68 : 62));
    const flex = Math.acos(T.MathUtils.clamp(-dir.y, -1, 1));
    const deflection = flex < .72 * limit ? flex : limit * (1 - .28 * Math.exp((.72 - flex / limit) / .28));
    dir.set(dx * Math.sin(deflection), -Math.cos(deflection), dz * Math.sin(deflection));
    swing.setFromUnitVectors(down, dir);
    writeBend(0, inv.copy(swing).invert(), deflection * dz);
    bones[17].quaternion.multiplyQuaternions(hand.quaternion, swing);
    dir.applyQuaternion(hand.quaternion).negate();
    across.copy(cfg.up).transformDirection(inverse);
    across.x *= side;
    across.addScaledVector(dir, -across.dot(dir));
    normal.set(1, 0, 0).applyQuaternion(bones[17].quaternion);
    if (across.lengthSq() < 1e-6) across.copy(normal);
    across.normalize();
    z.crossVectors(across, dir);
    const twist = Math.atan2(axis.crossVectors(across, normal).dot(dir), across.dot(normal));
    const twistLimit = T.MathUtils.clamp(twist, -105 * rad, 105 * rad);
    const base = bones[19].quaternion.setFromRotationMatrix(basisMatrix.makeBasis(across, dir, z));
    base.multiply(local.setFromAxisAngle(up, twist - twistLimit));
    bones[18].quaternion.copy(base).multiply(local.setFromAxisAngle(up, .5 * twistLimit));
    for (let i = 17; i <= 19; i++) bones[i].position.copy(hand.position).addScaledVector(dir, -(i - 17) * forearm / 2);
    writeBend(17, local.setFromAxisAngle(up, twistLimit), twistLimit);
    shoulder.applyMatrix4(inverse);
    shoulder.x *= side;
    dir.subVectors(shoulder, bones[19].position).normalize().applyQuaternion(inv.copy(base).invert());
    writeBend(19, local.setFromUnitVectors(down, dir), 0);
    if (material.userData.thenar) uniforms.thenar.value.fromArray(material.userData.thenar.value);
  }
  return { mesh, material, pose, dispose() {
    mesh.removeFromParent();
    mesh.skeleton.dispose();
    geometry.dispose();
    material.dispose();
  } };
}

// Both equipped weapons have their own arm poses, but the decoded arm
// pack and immutable texture handles belong to the same training scene.
const armTextures = new WeakMap();
export function createViewArms(T, source) {
  const attributes = {};
  for (const [key, attr] of Object.entries(source.geometry.attributes))
    attributes[key] = new T.BufferAttribute(attr.data, attr.itemSize, attr.normalized);
  const index = new T.BufferAttribute(source.geometry.index, 1);
  const lease = armTextures.get(source) ?? { textures: createTextures(T, source), refs: 0 };
  armTextures.set(source, lease);
  lease.refs++;
  const { textures } = lease;
  let disposed = false;
  const L = createHand(T, source, attributes, index, textures, -1);
  const R = createHand(T, source, attributes, index, textures, 1);
  const cfg = { shoulderL: new T.Vector3(-.215, -.335, .115), shoulderR: new T.Vector3(.215, -.335, .115),
    pole: new T.Vector3(.34, -.9, .22), up: new T.Vector3(.18, 1, .3).normalize(), reach: .82 };
  const inverse = new T.Matrix4();
  return { L, R, cfg, update(matrix) {
    inverse.copy(matrix).invert();
    L.pose(this.clip.L, this.cfg, matrix, inverse);
    R.pose(this.clip.R, this.cfg, matrix, inverse);
  }, dispose() {
    if (disposed) return;
    disposed = true;
    L.dispose(); R.dispose();
    if (--lease.refs === 0) {
      armTextures.delete(source);
      for (const uniform of Object.values(textures)) uniform.value.dispose();
    }
  } };
}
