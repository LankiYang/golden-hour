import { shaderTextures } from './scene-disposer.js';

// Startup-pack finishes are 512px bitmaps. Procedural finishes can be 2048px
// RGBA. Keep the same budget for their local colour, ORM and ember textures.
function paintTexture(T, image, color) {
  let texture;
  if (image.data) {
    let { data, width, height } = image;
    if (width > 512 && width === height && width % 512 === 0) {
      const stride = width / 512;
      const reduced = new Uint8Array(512 * 512 * 4);
      for (let y = 0, out = 0; y < height; y += stride) {
        for (let x = 0; x < width; x += stride) {
          let r = 0, g = 0, b = 0;
          for (let j = 0; j < stride; j++) {
            let p = ((y + j) * width + x) * 4;
            for (let i = 0; i < stride; i++, p += 4) {
              r += data[p];
              g += data[p + 1];
              b += data[p + 2];
            }
          }
          const count = stride * stride;
          reduced[out++] = Math.round(r / count);
          reduced[out++] = Math.round(g / count);
          reduced[out++] = Math.round(b / count);
          reduced[out++] = 255;
        }
      }
      data = reduced;
      width = height = 512;
    }
    texture = new T.DataTexture(data, width, height);
  } else texture = new T.Texture(image);
  texture.flipY = false;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = 4;
  if (color) texture.colorSpace = T.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// Share active pairs within a scene only. The caller owns all image data,
// including bitmaps still displayed by the lobby after leaving training.
export function createWeaponCamos(T, source) {
  if (!source) return;
  const active = new Map();
  const read = typeof source === 'function' ? source : source.get;
  function acquire(id) {
    let paint = active.get(id);
    if (!paint) {
      const original = read(id);
      if (!original?.image || !original.orm || !(original.repeat > 0))
        throw Error('缺少武器迷彩 ' + id);
      const { image, orm, repeat, emissive } = original;
      const textures = [paintTexture(T, image, true), paintTexture(T, orm, false)];
      if (emissive) textures.push(paintTexture(T, emissive, true));
      paint = { textures, repeat, refs: 0 };
      active.set(id, paint);
    }
    paint.refs++;
    return {
      textures: paint.textures, repeat: paint.repeat,
      dispose() {
        if (--paint.refs) return;
        active.delete(id);
        for (const texture of paint.textures) texture.dispose();
      },
    };
  }
  if (source.prepare) acquire.prepare = id => active.has(id) ? undefined : source.prepare(id);
  return acquire;
}

// Preserve the batch shader (labels, lenses, tritium, wear and normal maps).
// Project in undeformed weapon space so a moving magazine, pump or slide
// carries its pattern. Both views borrow the same single-draw template.
export function paintWeapon(template, { textures, repeat }) {
  const mesh = template.clone(false);
  const original = template.material;
  const material = mesh.material = original.clone();
  const [color, orm, glow] = textures;
  material[shaderTextures] = [...(original[shaderTextures] ?? []), ...textures];
  material.customProgramCacheKey = () => original.customProgramCacheKey() + (glow ? ':camo-lit' : ':camo');
  material.onBeforeCompile = (shader, renderer) => {
    original.onBeforeCompile(shader, renderer);
    shader.uniforms.paintColor = { value: color };
    shader.uniforms.paintORM = { value: orm };
    shader.uniforms.paintRepeat = { value: repeat };
    if (glow) shader.uniforms.paintGlow = { value: glow };
    shader.vertexShader = 'attribute float camoMask; varying vec4 vPaint;\n' + shader.vertexShader
      .replace('#include <color_vertex>', '#include <color_vertex>\nvPaint = vec4(position, camoMask);');
    shader.fragmentShader = `
      varying vec4 vPaint;
      uniform sampler2D paintColor, paintORM;
      uniform float paintRepeat;
      ${glow ? 'uniform sampler2D paintGlow;' : ''}
    ` + shader.fragmentShader.replace('#include <lights_physical_fragment>', `
      vec3 face = abs(cross(dFdx(vPaint.xyz), dFdy(vPaint.xyz)));
      vec2 paintUV = paintRepeat * (face.x >= max(face.y, face.z) ? vPaint.zy :
                                   face.y >= face.z ? vPaint.zx : vPaint.xy);
      vec3 paint = texture2D(paintColor, paintUV).rgb;
      vec2 finishRM = texture2D(paintORM, paintUV).gb;
      diffuseColor.rgb = mix(diffuseColor.rgb, paint, vPaint.w * .95);
      roughnessFactor = mix(roughnessFactor, finishRM.x, vPaint.w);
      metalnessFactor = mix(metalnessFactor, finishRM.y, vPaint.w);
      ${glow ? 'totalEmissiveRadiance += vPaint.w * 4.6 * texture2D(paintGlow, paintUV).rgb;' : ''}
      #include <lights_physical_fragment>`);
  };
  return mesh;
}
