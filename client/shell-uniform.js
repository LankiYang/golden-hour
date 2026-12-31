import { displayKit } from './maps/display-kit.js';

// One small, tileable channel for irregular cloth patches. Sampling in bind
// space keeps the print fixed to the cloth when the sleeve bends. No atlas
// download, full-screen effect or extra draw is needed for the display rig.
function fabric(T) {
  const size = 128;
  const data = new Uint8Array(size * size);
  let seed = 375;
  for (const cells of [8, 16, 32, 64]) {
    const grid = new Uint8Array(cells * cells);
    for (let i = 0; i < grid.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      grid[i] = seed >>> 24;
    }
    for (let y = 0, q = 0; y < size; y++) {
      const v = y * cells / size, row = Math.floor(v), fy = v - row;
      const a = row * cells, b = ((row + 1) % cells) * cells;
      for (let x = 0; x < size; x++, q++) {
        const u = x * cells / size, left = Math.floor(u), right = (left + 1) % cells, fx = u - left;
        data[q] += ((grid[a + left] * (1 - fx) + grid[a + right] * fx) * (1 - fy)
          + (grid[b + left] * (1 - fx) + grid[b + right] * fx) * fy) * .25;
      }
    }
  }
  const texture = new T.DataTexture(data, size, size, T.RedFormat);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = texture.needsUpdate = true;
  return texture;
}

// Reuse the existing belt, shoulder webbing, magazine carriers, cargo
// pockets and boot panels. The two bind poses face opposite directions.
// Kit joint numbers describe the tailoring pattern, never the loaded rig.
const supports = {
  0: 'pelvis', 1: 'pelvis', 2: 'chest', 3: 'neck',
  20: 'ThighL', 22: 'ShinL', 24: 'FootL', 27: 'ThighR', 29: 'ShinR', 31: 'FootR',
};

function tailor(T, body) {
  const geo = body.geometry, bones = body.skeleton.bones;
  const ids = Object.fromEntries(bones.map((bone, i) => [bone.name, i]));
  const kit = displayKit(T);
  const count = geo.attributes.position.count, total = count + kit.position.length / 3;
  const weights = new T.BufferAttribute(new Uint8Array(total), 1, true);
  for (const [key, attr] of Object.entries(geo.attributes)) {
    const array = new attr.array.constructor(total * attr.itemSize);
    array.set(attr.array);
    geo.setAttribute(key, new T.BufferAttribute(array, attr.itemSize, attr.normalized));
  }
  const { color, opponent, position, normal, skinIndex, skinWeight, uv, finish } = geo.attributes;
  for (let i = 0; i < count; i++) {
    const name = bones[skinIndex.getX(i)].name, y = position.getY(i);
    const r = color.getX(i), g = color.getY(i), b = color.getZ(i);
    const cloth = finish.getZ(i) > .44;
    if (b !== opponent.getZ(i)) {
      color.setXYZ(i, 1.18 * g, .98 * g, .72 * g);
      weights.setX(i, cloth ? .97 : .25);
    } else if (name.startsWith('Thigh') || name.startsWith('Shin') || name === 'pelvis') {
      if (cloth) {
        const value = .95 + .24 * Math.sin(105 * y + 33 * Math.abs(position.getX(i)) + 54 * position.getZ(i));
        color.setXYZ(i, .126 * value, .108 * value, .082 * value);
        weights.setX(i, 1);
      } else color.setXYZ(i, r * .8, g * .79, b * .77);
    } else if (name === 'head' && finish.getX(i) < .25) {
      color.setXYZ(i, 2.4 * r, 2.4 * g, 2.4 * b);
    } else if (name.startsWith('Foot')) {
      color.setXYZ(i, .62 * r, .58 * g, .54 * b);
    } else if (name === 'chest' && cloth) weights.setX(i, .58);
  }
  for (let i = count, p = 0, a = 0, t = 0; i < total; ++i, p += 3, a += 4, t += 2) {
    const support = kit.skinIndex[a], name = supports[support];
    let x = -kit.position[p], y = kit.position[p + 1], z = -kit.position[p + 2];
    const side = support < 27 ? 1 : -1;
    if (support === 2) { y -= .034; z += .004; }
    else if (support === 3) y -= .02;
    else if (support === 0) { y -= .041; z -= .005; }
    else if (support === 1) y -= .028;
    else if (name.startsWith('Foot')) {
      x = side * .137 + (x - side * .095) * 1.22;
      y += .01;
      z += side === 1 ? -.066 : -.041;
    } else if (name.startsWith('Shin')) {
      x += side * .034;
      z += side === 1 ? .04 : .066;
    } else {
      x += side * .025;
      y -= .015;
      z += side === 1 ? -.004 : .019;
    }
    position.setXYZ(i, x, y, z);
    normal.setXYZ(i, -kit.normal[p], kit.normal[p + 1], -kit.normal[p + 2]);
    skinIndex.setX(i, ids[name]);
    skinWeight.setX(i, 1);
    uv.setXY(i, kit.uv[t], kit.uv[t + 1]);
    finish.setXYZ(i, kit.aux[a + 1], kit.aux[a + 2], kit.aux2[p]);
    weights.setX(i, kit.aux2[p + 1]);
    color.setXYZ(i, kit.color[p], kit.color[p + 1], kit.color[p + 2]);
    opponent.copyAt(i, color, i);
  }
  geo.setAttribute('cloth', weights);
  const index = new (total > 65535 ? Uint32Array : Uint16Array)(geo.index.count + kit.index.length);
  index.set(geo.index.array);
  for (let i = 0; i < kit.index.length; i++) index[geo.index.count + i] = count + kit.index[i];
  geo.setIndex(new T.BufferAttribute(index, 1));
}

// Only called with the lobby's own actor view. Do not recolour the team
// palettes in a game or replace the material referenced by the view.
export function dressLobbyOperator(T, body) {
  tailor(T, body);
  const material = body.material, base = material.onBeforeCompile;
  const map = material.map = fabric(T);
  material.customProgramCacheKey = () => 'apron-cloth-1';
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float cloth; varying vec4 vCloth;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCloth = vec4(position, cloth);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vCloth;')
      .replace('#include <map_fragment>', `
        vec3 p = vCloth.xyz;
        vec2 clothUV = vec2(p.x + .64*p.z, p.y - .31*p.z);
        float base = texture2D(map, 1.58 * clothUV).r;
        float grain = texture2D(map, 6.4 * clothUV).r;
        float fleck = base + .46 * (grain - .5);
        vec3 dye = mix(vec3(.41,.39,.36), vec3(.95,.91,.88), smoothstep(.39, .45, fleck));
        dye = mix(dye, vec3(1.59,1.52,1.39), smoothstep(.55, .61, fleck));
        float phase = p.y * 144. + 46.*abs(p.x) + 3.*sin(22.*p.y + 14.*p.z) + 3.*grain;
        float fold = sin(phase) * smoothstep(.70, .96, vCloth.w);
        diffuseColor.rgb *= mix(vec3(1.), dye, vCloth.w) *
          (1. + .17 * fold - .18 * smoothstep(.54, 1., -fold) + .26 * (grain - .5));`)
      .replace('bump.xy *= normalScale * vFinish.z;', 'bump.xy *= normalScale * vFinish.z; bump.y += fold * .18;');
  };
  return map;
}
