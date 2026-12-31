import { shaderTextures } from './scene-disposer.js';
import { weaponRig } from './weapon-sockets.js';

// Preserve the original PBR maps, wear colours and printed markings in one
// indexed draw. WebGL 2 sampler indices must be constant.
function rifleMaterial(T, { colors, normals, sight }) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, normalMap: normals[0] });
  const uniforms = {}, declarations = [], diffuse = [], bump = [];
  colors.forEach((texture, i) => {
    texture.updateMatrix();
    const name = 'rifleMap' + i;
    declarations.push('uniform sampler2D ' + name + '; uniform mat3 ' + name + 'UV;');
    uniforms[name] = { value: texture };
    uniforms[name + 'UV'] = { value: texture.matrix };
    diffuse.push('if (colorID == ' + (i + 1) + '.0) {\n' +
      '  vec4 ink = texture2D(' + name + ', (' + name + 'UV * vec3(vNormalMapUv, 1.)).xy);\n' +
      '  if (ink.a < .32) discard;\n  diffuseColor.rgb *= ink.rgb;\n}');
  });
  normals.forEach((texture, i) => {
    const name = i ? 'rifleNormal' + i : 'normalMap';
    if (i) {
      declarations.push('uniform sampler2D ' + name + ';');
      uniforms[name] = { value: texture };
    }
    bump.push('if (normalID == ' + (i + 1) + '.0) bumpValue = texture2D(' + name + ', vNormalMapUv).xyz * 2. - 1.;');
  });
  // On surfaces without a normal map the scale byte is free. Reserve 255
  // for tritium. Dither the ACR's smoked mag window and the optical glass
  // in the same opaque draw, including scopes with no tritium material.
  if (sight) {
    declarations.push('uniform vec3 rifleSight;');
    uniforms.rifleSight = { value: sight.emissive.clone().multiplyScalar(sight.emissiveIntensity) };
  }
  material.customProgramCacheKey = () => 'rifle-batch-' + colors.length + '-' + normals.length + (sight ? '-lit' : '');
  material[shaderTextures] = [...colors, ...normals];
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'attribute vec4 rifleFinish; varying vec4 vFinish;\n' +
      shader.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\nvFinish = rifleFinish;');
    shader.fragmentShader = 'varying vec4 vFinish;\n' + declarations.join('\n') + '\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `
        float slots = floor(vFinish.w * 255. + .5);
        float colorID = mod(slots, 16.);
        float normalID = floor(slots / 16.);
        ${diffuse.join(' else ')}
        if (normalID == 0. && vFinish.z > .001) {
          ${sight ? 'if (vFinish.z > .999) totalEmissiveRadiance = rifleSight; else' : ''}
          if (rand(gl_FragCoord.xy) < vFinish.z) discard;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;')
      .replace('#include <normal_fragment_maps>', `
        if (normalID > 0.) {
          vec3 bumpValue = vec3(0., 0., 1.);
          ${bump.join(' else ')}
          bumpValue.xy *= vec2(vFinish.z, -vFinish.z);
          normal = normalize(tbn * bumpValue);
        }`);
  };
  return material;
}

// Exporters merge the trigger with other steel parts of the receiver. Include
// the bevel in each profile. Tests check that no triangle straddles the guard.
function triggerVertex(id, position, i) {
  const x = Math.abs(position.getX(i)), y = position.getY(i), z = position.getZ(i);
  if (id === 'm200') return x < .004 && y > -.046 && y < -.015 && z > .033 && z < .051;
  if (x >= .003) return false;
  if (id === 'rpk') return y > -.053 && y < -.013 && z > .04 && z < .062;
  if (id === 'vector') return y > -.013 && y < .015 && z > .020 && z < .033;
  return y > -.026 && y < .001 && z > .013 && z < .029;
}

function preparePart(T, node, slot, id, { colors, normals, sight }) {
  const { material: m, geometry: part } = node;
  if (!m?.isMeshStandardMaterial || !part.index || !part.attributes.uv || !part.attributes.normal)
    throw Error('步枪几何体不兼容。');
  part.applyMatrix4(node.matrixWorld);
  const { position, color, uv } = part.attributes;
  // The M200 stencil was drawn into a top-down canvas but exported on a
  // bottom-up plane. Flip only its UVs, leaving the shared grain map alone.
  if (id === 'm200' && m.name === 'Laser-marked identification') {
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  }
  const tint = new T.BufferAttribute(new Float32Array(position.count * 3), 3);
  const finish = new T.BufferAttribute(new Uint8Array(position.count * 4), 4, true);
  // The M200's bolt (including its handle) moves independently of the
  // magazine and trigger. Keep the other rifles' two-byte layout intact.
  const channels = id === 'm200' ? 3 : 2;
  const moving = new T.BufferAttribute(new Uint8Array(position.count * channels), channels);
  const magazine = slot === 'magazine';
  const steel = id === 'm200' ? 'Brushed gunmetal' :
    id === 'rpk' || id === 'mk14' ? 'Brushed bolt steel' : 'Parkerized steel';
  const trigger = slot === 'receiver' && m.name === steel;
  const textures = (colors.indexOf(m.map) + 1) + 16 * (normals.indexOf(m.normalMap) + 1);
  const detail = m.normalMap ? m.normalScale.x : m === sight ? 1 : 1 - m.opacity;
  const v = new T.Color();
  let hasTrigger = false;
  for (let i = 0; i < position.count; i++) {
    if (color) v.fromBufferAttribute(color, i).multiply(m.color);
    else v.copy(m.color);
    tint.setXYZ(i, v.r, v.g, v.b);
    finish.setXYZW(i, m.roughness, m.metalness, detail, textures / 255);
    if (magazine) moving.setX(i, 1);
    if (slot === 'bolt') moving.setZ(i, 1);
    if (trigger && triggerVertex(id, position, i)) {
      moving.setY(i, 1);
      hasTrigger = true;
    }
  }
  part.setAttribute('color', tint);
  part.setAttribute('rifleFinish', finish);
  part.setAttribute('movingPart', moving);
  return hasTrigger;
}

// Bake reverse faces for the double-sided glass while keeping back-face
// culling enabled everywhere else. Both ends must show the coating.
function lensBack(part, optic) {
  const { position } = part.attributes;
  if (optic === 'm200prism') {
    // The sloped prism housing extends through its ocular. Seat it just
    // above the housing, still inside the 39.42 mm rear retaining ring.
    for (let i = 0; i < position.count; i++) {
      const z = position.getZ(i);
      if (z > 0) position.setZ(i, z + .0023);
    }
  }
  const back = part.clone();
  back.index.array.reverse();
  const { normal } = back.attributes;
  for (let i = 0; i < normal.count; i++)
    normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return back;
}

export function prepareRifle(T, weapon, gltf, mergeGeometries) {
  const spec = weaponRig(weapon);
  const factory = gltf.scene.getObjectByName(spec.rootName);
  const attachments = gltf.scenes.find(s => spec.variantScenes.includes(s.name));
  const boltAction = spec.action === 'm200';
  const body = boltAction ? { Frame: 'receiver', Bolt: 'bolt' } : { Receiver: 'receiver' };
  const required = [...Object.keys(body), 'Magazine', 'Barrel', 'Stock', 'Optic', 'Muzzle', spec.underbarrelPart];
  if (!factory || !attachments || !required.every(name => factory.children.some(part => part.name === name)))
    throw Error('步枪模型部件不完整。');
  const colors = new Set(), normals = new Set();
  const collect = ({ material }) => {
    if (material?.map) colors.add(material.map);
    if (material?.normalMap) normals.add(material.normalMap);
  };
  // Some replacement parts have their own finishes. Fix the texture slots
  // before the first build, even if a replacement optic or magazine loads first.
  let sight;
  factory.traverse(node => {
    collect(node);
    if (node.material?.emissive?.getHex()) sight = node.material;
  });
  attachments.traverse(collect);
  if (!normals.size || colors.size > 15 || normals.size > 15) throw Error('步枪表面材质不兼容。');
  const finishes = { colors: [...colors], normals: [...normals], sight };
  const material = rifleMaterial(T, finishes);
  factory.updateWorldMatrix(true, true);
  attachments.updateWorldMatrix(true, true);
  const ready = new Set(), backs = new Map();
  let hasTrigger = false;
  function buildMesh(build) {
    const parts = [];
    // Preserve the GLB surface tags on painted batches only. Source parts
    // can also belong to the shared factory model and stay untouched.
    const surfaces = build.camo && build.camo !== 'factory' ? [] : null;
    for (const part of factory.children) {
      const slot = body[part.name] ?? spec.slots[part.name];
      const replacement = slot && build[slot] !== spec.defaults[slot];
      const selected = replacement ? attachments.getObjectByName(build[slot]) : part;
      if (!selected?.children.length) throw Error('缺少步枪配件 ' + (build[slot] ?? part.name));
      selected.traverse(node => {
        if (!node.isMesh) return;
        // These GLBs carry a painted reticle in addition to the live
        // projected sight. Open frames must stay clear in the opaque batch.
        // Closed optics keep their objective behind the view's depth mask.
        if (slot === 'optic' && !boltAction) {
          const finish = node.material.name;
          if (finish === 'Optic reticle' || finish === 'Optic green reticle') return;
          if (finish === 'Optic glass' && spec.sights[build.optic].openFrame) return;
        }
        if (!ready.has(node)) {
          if (preparePart(T, node, slot, weapon.id, finishes)) hasTrigger = true;
          if (slot === 'optic' && node.material.side === T.DoubleSide)
            backs.set(node, lensBack(node.geometry, build.optic));
          ready.add(node);
        }
        parts.push(node.geometry);
        if (surfaces) surfaces.push(node.userData.camoSurface);
        if (backs.has(node)) {
          parts.push(backs.get(node));
          surfaces?.push(null);
        }
      });
    }
    if (!hasTrigger) throw Error('步枪模型缺少独立扳机。');
    const geometry = mergeGeometries(parts);
    if (!geometry) throw Error('步枪几何体不兼容。');
    if (surfaces) {
      const mask = new Uint8Array(geometry.attributes.position.count);
      let start = 0;
      for (let i = 0; i < parts.length; i++) {
        const end = start + parts[i].attributes.position.count;
        if (surfaces[i]) mask.fill(surfaces[i] === 'metal' ? 255 : 220, start, end);
        start = end;
      }
      geometry.setAttribute('camoMask', new T.BufferAttribute(mask, 1, true));
    }
    return new T.Mesh(geometry, material);
  }
  function dispose() {
    for (const back of backs.values()) back.dispose();
    material.dispose();
  }
  return { buildMesh, dispose };
}
