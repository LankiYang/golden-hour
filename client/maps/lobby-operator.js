import { addKit, fitKit } from './lobby-kit.js';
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

// Batch the solid hardware into the same skinned draw as the clothing.
// The rigid mounts use the same joints as the native helmet, belt and kneepads.
function equipment(T) {
  const streams = {
    position: [], normal: [], uv: [], skinIndex: [], skinWeight: [],
    aux: [], aux2: [], color: [], index: [],
  };
  const canvas = 0x746547, olive = 0x55523e, graphite = 0x292a26;
  const brass = 0x968268, rubber = 0x171916, steel = 0x52544f;
  const color = new T.Color(), p = new T.Vector3(), n = new T.Vector3();
  let joint;
  function vertex(cloth, metal, style) {
    const value = .84 + n.y * .15;
    streams.position.push(.001*p.x, .001*p.y, .001*p.z);
    streams.normal.push(n.x, n.y, n.z);
    streams.skinIndex.push(joint, 0, 0, 0);
    streams.skinWeight.push(1, 0, 0, 0);
    streams.color.push(color.r*value, color.g*value, color.b*value);
    streams.aux.push(style?.lens ? 2 : 0,
      style?.roughness ?? (metal ? .51 : .82), style?.metalness ?? (metal ? .41 : .02),
      style?.ao ?? .92);
    streams.aux2.push(style?.normalScale ?? (cloth ? .56 : .10), cloth, 0);
    streams.uv.push((p.x + .33*p.z)*.004, p.y*.004);
  }
  function add(geo, paint, cloth = 0, style) {
    const start = streams.position.length / 3;
    const { position, normal } = geo.attributes;
    color.setHex(paint);
    const metal = paint === steel || paint === brass;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      vertex(cloth, metal, style);
    }
    for (const i of geo.index.array) streams.index.push(start + i);
  }

  // Loft a shared, smooth surface through profile sections in bind space.
  // Closed sections wrap at the back. Open ones fit against a backing layer.
  function surface(rows, steps, loop, point, paint, cloth = 0, style, cap) {
    const positions = [], indices = [];
    const width = loop ? steps : steps + 1;
    rows.forEach((row, i) => {
      for (let j = 0; j < width; j++) {
        positions.push(...point(row, j / steps));
        if (i && (loop || j < steps)) {
          const a = i * width + j, b = i * width + (j + 1) % width;
          indices.push(a-width, a, b, a-width, b, b-width);
        }
      }
    });
    if (cap) {
      // Fan to a single pole so neither jaw nor crown has a collapsed ring.
      const last = positions.length / 3;
      positions.push(...cap.center);
      for (let j = 0; j < width; j++) {
        const next = (j + 1) % width;
        if (cap.bottom) indices.push(j, next, last);
        else indices.push(last-width+next, last-width+j, last);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    add(g, paint, cloth, style);
  }

  // Build the rounded corner normals once, then stamp different sizes and
  // orientations directly into the streams without allocating a mesh per part.
  const box = new T.BoxGeometry(2, 2, 2, 3, 3, 3);
  const corners = [];
  const angles = new T.Euler(), rotation = new T.Quaternion(), offset = new T.Vector3();
  for (let i = 0; i < box.attributes.position.count; ++i) {
    p.fromBufferAttribute(box.attributes.position, i);
    const axis = v => Math.abs(v) > .8 ? Math.sign(v) : 0;
    corners.push({
      sign: new T.Vector3(Math.sign(p.x), Math.sign(p.y), Math.sign(p.z)),
      normal: new T.Vector3(axis(p.x), axis(p.y), axis(p.z)).normalize(),
    });
  }
  function pad(x, y, z, w, h, d, paint, round = 3, tilt = 0, yaw = 0, pitch = 0, cloth = 0) {
    const start = streams.position.length / 3;
    const r = Math.min(round, w*.49, h*.49, d*.49);
    const metal = paint === steel || paint === brass;
    color.setHex(paint);
    rotation.setFromEuler(angles.set(pitch, yaw, tilt, 'ZYX'));
    offset.set(x, y, z);
    for (const { sign, normal } of corners) {
      p.set(w*.5-r, h*.5-r, d*.5-r).multiply(sign).addScaledVector(normal, r);
      p.applyQuaternion(rotation).add(offset);
      n.copy(normal).applyQuaternion(rotation);
      vertex(cloth, metal);
    }
    for (const i of box.index.array) streams.index.push(start + i);
  }
  function cord(points, radius, color) {
    const curve = new T.CatmullRomCurve3(points.map(v=>new T.Vector3(...v)));
    add(new T.TubeGeometry(curve,10,radius,5),color);
  }

  const paint = {canvas, olive, graphite, brass, rubber, steel};
  const builder = { T, pad, cord, add, surface, streams, paint, setJoint(id) { joint = id; } };
  joint = 4;
  addHead(builder);
  addKit(builder);
  return streams;
}

function uniformGeometry(source, T, skeleton) {
  const geo = new T.BufferGeometry();
  const extra = equipment(T);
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
    // Remove the field helmet and the underlying balaclava, including the
    // blend from the neck to the original face. Keep radio and carrier parts.
    const head = (bone === 4 && next !== 2) ||
      (bone === 3 && next === 4 && y > 1.59);
    const chest = bone === 2 || (bone === 4 && next === 2);
    const fabric = aux2.getY(i);
    shade.fromBufferAttribute(color, i);
    // The pocket UV islands each start at the hem. The trouser legs
    // unwrap down from the waist and have y + V near 1.034.
    const pocket = (bone === 20 || bone === 27) && y + uv.getY(i) < 1;
    if (head || pocket) {
      remove[i] = 1;
    } else if (bone === 2 && next === 3 && fabric > .5) {
      // A low folded gaiter leaves room for the jaw to turn.
      position.setXYZ(i, x*.91, 1.496 + (y-1.5)*.62, z*.88);
      shade.setHex(0x4b4638);
      aux2.setXYZ(i, .36, .38, 0);
    } else if ((bone === 3 && next === 4) || (bone === 2 && next === 3)) {
      shade.setHex(0x895947);
      aux2.setXYZ(i, .05, 0, 0);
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
