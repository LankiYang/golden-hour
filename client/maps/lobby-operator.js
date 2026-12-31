import { displayKit } from './display-kit.js';
import { fitKit } from './lobby-kit.js';
import { addHead } from './lobby-head.js';
import { tailorUniform } from './lobby-tailor.js';

// The lobby and both teams share the animated skeleton layout and cloth maps.
// Only the display rig wears this uniform. All modelling is in bind-space mm.
function uniformMaterial(source, T) {
  const shell = new T.MeshStandardMaterial({
    vertexColors: true, map: source.map, normalMap: source.normalMap,
  });
  shell.customProgramCacheKey = () => 'lobby-ripstop-4';
  shell.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aux;
        attribute vec3 aux2;
        varying vec4 surface;
        varying vec3 textile;
        varying vec3 rest;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        rest = position; surface = aux;
        textile = aux2;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 surface;
        varying vec3 textile;
        varying vec3 rest;`)
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec4 fleck = texture2D(map, vMapUv);
          // Two scales of the original fabric break up repeated colour fields.
          vec4 weave = texture2D(map, vMapUv * 3.6);
          float tone = fleck.g * .66 + weave.g * .42;
          vec3 print = mix(vec3(.39,.36,.32), vec3(.76,.76,.69), smoothstep(.046,.094,tone));
          print = mix(print, vec3(1.26,1.22,1.10), smoothstep(.10,.154,tone));
          diffuseColor.rgb *= mix(vec3(1.), print, textile.y) * (.8 + .4 * fleck.a);
          float nap = clamp((weave.g - .08) * 4., -.18, .27);
          diffuseColor.rgb *= 1. + nap * min(textile.x, .72);
        #endif
        diffuseColor.rgb *= mix(.6, 1., surface.w);
        // Leg folds stay on the fabric when the stance moves. The tangent
        // perturbation below follows the same diagonal compression lines.
        float fold = 0.;
        if (textile.y > .95) {
          float skew = 2.4*sin(32.*rest.y + 15.*rest.z) + sin(38.*rest.z);
          float phase = 162.*rest.y + skew + 73.*abs(rest.x);
          fold = (.25 + .75*abs(sin(16.*rest.y))) * sin(phase);
          float crease = smoothstep(.62, 1., -fold);
          diffuseColor.rgb *= .89 + .17*fold - .22*crease;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = surface.y;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = surface.z;')
      .replace('#include <normal_fragment_maps>', `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec4 detail = texture2D(normalMap, vNormalMapUv);
          vec2 xy = (mix(detail.rg, detail.ba, textile.z) * 2. - 1.) * textile.x;
          // Drop sub-pixel twill before it turns into dark diagonal bands.
          float footprint = length(fwidth(vNormalMapUv) * vec2(textureSize(normalMap, 0)));
          xy *= mix(.68,.09,smoothstep(.65, 3.1, footprint));
          xy.y += fold * .23;
          normal = normalize(tbn * vec3(xy, sqrt(max(1. - dot(xy, xy), .05))));
        #endif`)
      .replace('#include <aomap_fragment>', `
        reflectedLight.indirectDiffuse *= surface.w;
        reflectedLight.indirectSpecular *= surface.w;
        if (surface.x > 1.) {
          // Amber lens with a reflected skyline. Reflect in view space so
          // the highlight travels across the visor as the head turns.
          vec3 ray = reflect(-normalize(vViewPosition), normal);
          float line = 36.*(rest.y-1.686) + ray.y*.25 - .024*sin(12.*ray.x);
          float skyline = smoothstep(-.28,.21,line) * (1.-.72*smoothstep(.13,.9,line));
          float gleam = exp(-15.*abs(ray.x+.45)) * smoothstep(-.32,.08,line);
          float edge = 1. - smoothstep(.056,.086,abs(rest.x));
          vec3 sky = mix(vec3(.03,.014,.007),vec3(.43,.118,.021),skyline);
          reflectedLight.indirectSpecular += (sky + vec3(.65,.43,.27)*(gleam+.16*exp(-21.*abs(line-.08)))) * (.23+.66*edge) * clamp(surface.x - 1., 0., 1.);
        }`);
  };
  return shell;
}

function uniformGeometry(source, T, skeleton) {
  const geo = new T.BufferGeometry();
  const extra = displayKit(T, addHead);
  for (const [name, attr] of Object.entries(source.attributes)) {
    if (!extra[name]) continue;
    const array = new attr.array.constructor(attr.array.length + extra[name].length);
    array.set(attr.array);
    array.set(extra[name],attr.array.length);
    geo.setAttribute(name,new T.BufferAttribute(array,attr.itemSize));
  }
  const { position, color, aux, aux2, skinIndex, uv } = geo.attributes;
  const count = source.attributes.position.count;
  const remove = new Uint8Array(count);
  const shade = new T.Color();
  for (let i = 0; i < count; ++i) {
    const bone = skinIndex.getX(i), next = skinIndex.getY(i);
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    // Replace the field helmet, balaclava and gaiter down to the collar.
    // Keep the radio and carrier parts that share the upper joints.
    const head = (bone === 4 && next !== 2) || (bone === 3 && next === 4);
    const neck = bone === 2 && next === 3;
    const chest = bone === 2 || (bone === 4 && next === 2);
    const fabric = aux2.getY(i);
    shade.fromBufferAttribute(color, i);
    // The pocket UV islands each start at the hem. The trouser legs
    // unwrap down from the waist and have y + V near 1.034.
    const pocket = (bone === 20 || bone === 27) && y + uv.getY(i) < 1;
    if (head || neck || pocket) {
      remove[i] = 1;
    } else if (aux.getX(i) > 0) {
      shade.setHex(0x635943);
      aux.setX(i, 0);
    } else if (fabric > .90) {
      shade.setHex(bone >= 5 && bone < 19 ? 0x82796a : 0x595448);
      aux2.setX(i, .6);
    } else if (bone === 1 || bone === 3) {
      shade.setHex(0x37342c);
    } else if (chest) {
      if (aux.getY(i) > .79) aux2.setY(i, .34);
      if (y > 1.5 && z < .1) shade.multiplyScalar(.70);
      // Shape the rigid plate carrier under the armholes, taper its waist.
      if (bone === 2 && next === 0 && y < 1.5) {
        const taper = Math.max(0, 1 - (y - 1.145) / .22);
        position.setX(i, x * (1 - taper * .12));
        position.setZ(i, z * (1 - .10 * taper));
      }
    }
    color.setXYZ(i, shade.r, shade.g, shade.b);
  }
  const input = source.index.array;
  const Index = position.count < 65535 ? Uint16Array : Uint32Array;
  const idx = new Index(input.length + extra.index.length);
  let offset = 0;
  for (let i = 0; i < input.length; i += 3) {
    if (remove[input[i]] || remove[input[i+1]] || remove[input[i+2]]) continue;
    idx[offset++] = input[i]; idx[offset++] = input[i+1]; idx[offset++] = input[i+2];
  }
  for (const i of extra.index) idx[offset++] = count+i;
  geo.setIndex(new T.BufferAttribute(idx.subarray(0,offset),1));
  tailorUniform(geo, count, T, skeleton);
  fitKit(geo, count, T);
  return geo;
}

export function dressOperator(rig, T) {
  const { body } = rig;
  if (body?.skeleton?.bones?.length !== 34 || !body.geometry?.index) return;
  const attrs = body.geometry.attributes;
  if (!attrs.aux2 || !attrs.aux || !attrs.skinIndex || !attrs.color) return;
  body.material = uniformMaterial(body.material, T);
  body.geometry = uniformGeometry(body.geometry, T, body.skeleton);
}
