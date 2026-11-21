// Public art assets load after boot. Gameplay keeps ownership of every rig,
// hit volume, weapon anchor and animation, including ragdolls and reloads.
const models = new URL('../assets/models/', import.meta.url);
const boneKey = name => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const limbs = {
  upperarml: [7, 'forearml'], forearml: [9, 'handl'], handl: [11],
  upperarmr: [14, 'forearmr'], forearmr: [16, 'handr'], handr: [18],
  thighl: [21, 'shinl'], shinl: [23, 'footl'], footl: [24],
  thighr: [28, 'shinr'], shinr: [30, 'footr'], footr: [31],
};
const torso = {root: 0, pelvis: 0, chest: 2, neck: 3, head: 4};
const opponentColors = {TeamFabric: 0xa7825c, TeamShell: 0xc09668, TeamAccent: 0xf4ae65};

function bodyFrame(T, joints) {
  const hips = joints.thighl.clone().lerp(joints.thighr, .5);
  const up = joints.upperarml.clone().lerp(joints.upperarmr, .5).sub(hips).normalize();
  const right = joints.upperarmr.clone().sub(joints.upperarml);
  right.addScaledVector(up, -right.dot(up)).normalize();
  const back = new T.Vector3().crossVectors(right, up);
  return new T.Matrix4().makeBasis(right, up, back).setPosition(hips);
}

// The authored rig holds its weapon in the bind pose. Calibrate against one
// native operator in that same stance. Subsequent skinned draws reuse live
// native bone objects, including when a corpse is driven by physics.
function skinBinding(T, skin, reference) {
  const source = {}, target = {};
  const native = reference.body.skeleton.bones;
  skin.bones.forEach((bone, i) => {
    source[boneKey(bone.name)] = new T.Vector3().setFromMatrixPosition(skin.boneInverses[i].clone().invert());
  });
  for (const [key, [index]] of Object.entries(limbs)) {
    if (!source[key]) throw Error('角色模型缺少骨骼 ' + key);
    target[key] = new T.Vector3().setFromMatrixPosition(native[index].matrix);
  }
  const body = bodyFrame(T, target).multiply(bodyFrame(T, source).invert());
  const rotation = new T.Quaternion().setFromRotationMatrix(body);
  const bones = [], inverses = [];
  for (let bone of skin.bones) {
    let key = boneKey(bone.name);
    while (!(key in torso) && !(key in limbs) && bone.parent?.isBone) {
      bone = bone.parent;
      key = boneKey(bone.name);
    }
    const index = limbs[key]?.[0] ?? torso[key];
    if (index === undefined) throw Error('角色模型存在未绑定的骨骼 ' + key);
    let correction = body;
    if (limbs[key]) {
      const next = limbs[key][1];
      const orientation = rotation.clone();
      const stretch = new T.Matrix4();
      if (next) {
        const from = source[next].clone().sub(source[key]);
        const to = target[next].clone().sub(target[key]);
        const k = to.length() / from.length() - 1;
        from.normalize();
        const {x, y, z} = from;
        // Scale only along the limb, so intermediate elbows and knees meet
        // without changing the width of gloves, sleeves or knee pads.
        stretch.set(1+k*x*x,k*x*y,k*x*z,0, k*y*x,1+k*y*y,k*y*z,0,
          k*z*x,k*z*y,1+k*z*z,0, 0,0,0,1);
        const swing = new T.Quaternion().setFromUnitVectors(from.applyQuaternion(rotation), to.normalize());
        orientation.premultiply(swing);
      }
      const origin = source[key];
      correction = new T.Matrix4().makeRotationFromQuaternion(orientation).multiply(stretch)
        .multiply(new T.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z))
        .premultiply(new T.Matrix4().makeTranslation(target[key].x, target[key].y, target[key].z));
    }
    bones.push(index);
    inverses.push(native[index].matrix.clone().invert().multiply(correction));
  }
  return {bones, inverses};
}

function paletteTexture(T, bytes, srgb = false) {
  const texture = new T.DataTexture(new Uint8Array(bytes), bytes.length / 4, 1);
  texture.channel = 1;
  if (srgb) texture.colorSpace = T.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// Uniform GLB materials can share a single PBR draw. Each primitive selects
// its authored base color, metallic and roughness from a small palette.
function operatorMaterial(T, parts, surface, opponent) {
  const colors = [], emission = [];
  for (const part of parts) {
    const original = part.material;
    const teamColor = opponentColors[original.name];
    const color = original.color.clone();
    if (opponent && teamColor !== undefined) color.setHex(teamColor);
    const rgb = color.convertLinearToSRGB().toArray().map(v => Math.round(v * 255));
    colors.push(...rgb, 255);
    emission.push(...(teamColor === undefined ? [0, 0, 0] : rgb), 255);
  }
  const material = new T.MeshStandardMaterial({
    name: opponent ? 'hotel-operator-warm' : 'hotel-operator-blue',
    side: T.DoubleSide, map: paletteTexture(T, colors, true),
    roughness: 1, metalness: 1, roughnessMap: surface, metalnessMap: surface,
    emissive: 0xffffff, emissiveIntensity: .10, emissiveMap: paletteTexture(T, emission, true),
  });
  const fabric = parts.find(p => p.material.normalMap)?.material;
  if (fabric) {
    material.normalMap = fabric.normalMap;
    material.normalScale.set(1, Math.sign(fabric.normalScale.y));
  }
  material.onBeforeCompile = shader => {
    // Keep authored repeating weave UVs on channel 0. The palette's red
    // channel supplies its strength per surface (zero on helmet and glass).
    if (fabric) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>',
      T.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * texelRoughness.r;'));
    if (opponent) {
      shader.vertexShader = 'varying vec3 ghKitBind;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n ghKitBind = position;');
      shader.fragmentShader = 'varying vec3 ghKitBind;\n' + shader.fragmentShader.replace('#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float phase = abs(ghKitBind.x) * 3.0 + ghKitBind.y * 6.5;
        float band = fract(phase);
        float stripe = smoothstep(0.16, 0.23, band) * (1.0 - smoothstep(0.53, 0.60, band));
        stripe = mix(stripe, 0.37, smoothstep(0.15, 0.45, fwidth(phase)));
        diffuseColor.rgb *= 1.0 - 0.28 * stripe * texelRoughness.a * smoothstep(1.09, 1.25, ghKitBind.y);`);
    }
  };
  material.customProgramCacheKey = () => 'hotel-operator-pbr-' + Number(opponent);
  return material;
}

function prepareOperator(T, scene, reference, mergeGeometries) {
  const parts = [];
  scene.traverse(mesh => {
    if (mesh.isSkinnedMesh) parts.push(mesh);
  });
  if (!parts.length || parts.some(p => p.skeleton !== parts[0].skeleton))
    throw Error('角色模型需要一副共用骨架。');
  const binding = skinBinding(T, parts[0].skeleton, reference);
  const surfaceBytes = [];
  const geometry = mergeGeometries(parts.map((part, i) => {
    const uv = new Float32Array(part.geometry.getAttribute('position').count * 2);
    for (let j = 0; j < uv.length; j += 2) { uv[j] = (i + .5) / parts.length; uv[j + 1] = .5; }
    part.geometry.setAttribute('uv1', new T.BufferAttribute(uv, 2));
    const m = part.material;
    const weave = m.normalMap ? Math.abs(m.normalScale.x) : 0;
    surfaceBytes.push(Math.round(weave * 255), Math.round(m.roughness * 255), Math.round(m.metalness * 255),
      ['TeamFabric', 'TeamShell'].includes(m.name) ? 255 : 0);
    return part.geometry;
  }));
  if (!geometry) throw Error('角色蒙皮网格无法合并。');
  const surface = paletteTexture(T, surfaceBytes);
  const palettes = [false, true].map(enemy => operatorMaterial(T, parts, surface, enemy));
  return rig => {
    const group = new T.Group();
    group.name = 'hotel-operator-skin';
    const material = palettes[rig.team ? 1 : 0];
    const mesh = new T.SkinnedMesh(geometry, material);
    mesh.castShadow = rig.body.castShadow;
    mesh.receiveShadow = rig.body.receiveShadow;
    mesh.frustumCulled = false;
    const bones = binding.bones.map(index => rig.body.skeleton.bones[index]);
    const skeleton = new T.Skeleton(bones, binding.inverses);
    mesh.bind(skeleton, new T.Matrix4());
    group.add(mesh);
    let fade;
    const applyOpacity = () => {
      if (rig._opacity >= 1) { mesh.material = material; return; }
      if (!fade) {
        fade = material.clone();
        fade.onBeforeCompile = material.onBeforeCompile;
        fade.customProgramCacheKey = material.customProgramCacheKey;
        fade.transparent = true;
      }
      fade.opacity = rig._opacity;
      mesh.material = fade;
    };
    const setOpacity = rig.setOpacity.bind(rig);
    rig.setOpacity = opacity => { setOpacity(opacity); applyOpacity(); };
    rig.root.add(group);
    rig.body.visible = false;
    applyOpacity();
    return () => {
      group.removeFromParent();
      skeleton.dispose();
      fade?.dispose();
    };
  };
}

function installOperators(GH, asset) {
  const {ctx, match} = GH.debug;
  const context = ctx.botCtx;
  const create = context.createCharacter.bind(context);
  let pending = new Map(), attach = null;
  function watch(rig) {
    let cleanup = null;
    if (attach) cleanup = attach(rig);
    else if (pending) pending.set(rig, fn => { cleanup = fn; });
    const dispose = rig.dispose.bind(rig);
    rig.dispose = () => { pending?.delete(rig); cleanup?.(); dispose(); };
    return rig;
  }
  context.createCharacter = options => watch(create(options));
  for (const bot of match.bots) for (const rig of bot.rigs) watch(rig);
  return Promise.all([asset, import('./vendor/buffer-geometry-utils.js')]).then(([{scene}, {mergeGeometries}]) => {
    const reference = create({team: 0, gunFactory: id => context.worldGun(id)});
    try {
      reference.setWeapon('ar');
      const state = {pos: new GH.three.Vector3(), yaw: 0, pitch: 0, stance: 'stand', engage: true};
      for (let i = 0; i < 15; i++) reference.update(1/60, state);
      attach = prepareOperator(GH.three, scene, reference, mergeGeometries);
    } finally { reference.dispose(); }
    for (const [rig, remember] of pending) remember(attach(rig));
  }).finally(() => { pending = null; });
}

const nativeShell = new Set(['metal', 'poly', 'furn', 'hardware', 'marks']);
function installCarbine(vm, scene) {
  const parts = Object.fromEntries(['Frame', 'Magazine', 'Stock', 'Muzzle'].map(name => [name, scene.getObjectByName(name)]));
  if (Object.values(parts).some(part => !part)) throw Error('卡宾枪模型缺少外观部件。');
  function apply(gun) {
    // Factory-shell replacements need the standard stock. Other stock shapes
    // and purchased camos retain their own authored surfaces.
    if (gun.id !== 'ar' || !gun.parts?.mag || gun.build.camo !== 'factory' || gun.build.stock !== 'std') return gun;
    const clearShell = node => {
      for (const child of [...node.children]) if (child.isMesh && nativeShell.has(child.name)) node.remove(child);
    };
    clearShell(gun.root);
    // Native folded sights were shaped for the old receiver's fixed bases.
    // The active optical mount and the selected iron sight stay on their
    // original sight line.
    if (gun.build.optic !== 'irons') {
      clearShell(gun.parts.buisFrontArm);
      clearShell(gun.parts.buisRearArm);
    }
    const frame = parts.Frame.clone();
    frame.name = 'hotel-carbine-frame';
    gun.root.add(frame, parts.Stock.clone());
    if (gun.build.muzzle === 'none') gun.root.add(parts.Muzzle.clone());
    if (gun.build.magazine === 'std') {
      const mag = parts.Magazine.clone();
      mag.position.set(0, 0, 0);
      clearShell(gun.parts.mag);
      gun.parts.mag.add(mag);
    }
    return gun;
  }
  const build = vm.ctx.buildGun.bind(vm.ctx);
  vm.ctx.buildGun = (...args) => apply(build(...args));
  for (const gun of Object.values(vm.guns)) apply(gun);
}

export function installCombatModels(GH) {
  const loader = Promise.all([import('./vendor/gltf-loader.js'), import('./vendor/meshopt-decoder.js')])
    .then(([{GLTFLoader}, {MeshoptDecoder}]) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder));
  const load = name => loader.then(value => value.loadAsync(new URL(name, models).href));
  const report = (name, promise) => promise.then(() => true, error => {
    console.warn(name + '模型未载入，使用原有外观。', error);
    return false;
  });
  GH.combatModels = Promise.all([
    report('角色', installOperators(GH, load('hotel-operator.glb'))),
    report('卡宾枪', load('hotel-carbine.glb').then(({scene}) => installCarbine(GH.debug.vm, scene))),
  ]).then(([operator, carbine]) => ({operator, carbine}));
}
