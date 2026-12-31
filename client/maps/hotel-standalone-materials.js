import { shaderTextures } from '../scene-disposer.js';
import { unpackLightVolume } from './hotel-baked.js';
import { floorReflection } from './hotel-standalone-effects.js';

// The baker stores two RGB irradiances per cell (downward/upward normal).
// Stack them along Z so a single linearly filtered 3D sampler suffices.
// The standalone simulation never switches individual fixtures off.
async function lightVolume(T, spec) {
  const { nx, ny, nz, x0, y0, z0, s } = spec;
  const { A, B } = await unpackLightVolume({ ...spec, sources: null });
  const pixels = new Uint16Array(nx * ny * nz * 8);
  let out = 0;
  for (const src of [A, B]) {
    for (let i = 0; i < src.length; i += 3) {
      for (let channel = 0; channel < 3; channel++) pixels[out++] = T.DataUtils.toHalfFloat(src[i + channel]);
      out++;
    }
  }
  const texture = new T.Data3DTexture(pixels, nx, ny, nz * 2);
  texture.type = T.HalfFloatType;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return {
    hotelLight: { value: texture },
    hotelOrigin: { value: new T.Vector3(x0, y0, z0) },
    hotelSpan: { value: new T.Vector3(nx * s, ny * s, nz * s) },
    hotelHalfCell: { value: .5 / nz },
  };
}

const irradiance = `
  vec3 hotelN = inverseTransformDirection(normal, viewMatrix);
  vec3 coord = (hotelPos + 0.2 * hotelN - hotelOrigin) / hotelSpan;
  coord.z = clamp(coord.z, hotelHalfCell, 1.0 - hotelHalfCell) * 0.5;
  vec3 downLight = texture(hotelLight, coord).rgb;
  vec3 upLight = texture(hotelLight, coord + vec3(0.0, 0.0, 0.5)).rgb;
  reflectedLight.indirectDiffuse += material.diffuseColor * mix(downLight, upLight, 0.5 + 0.5 * hotelN.y);
`;

// Preserve the GLB's per-slot KHR_texture_transform, tangents, color spaces
// and PBR maps. Secondary grain and grout operate on the source metre UVs.
const surface = `
  if (joint.x > 0.0) {
    vec2 edge = abs(fract(hotelUV / tile.zw + 0.5) - 0.5) * tile.zw;
    float dist = layoutId == 1.0 ? min(edge.x, edge.y) : edge.y;
    float width = max(fwidth(dist), 0.0001);
    float groove = smoothstep(-width, width, joint.x - dist) * min(1.0, 2.0 * joint.x / width);
    diffuseColor.rgb = mix(diffuseColor.rgb, grout.rgb, groove * grout.a);
    roughnessFactor = mix(roughnessFactor, joint.w, groove);
  }
  #ifdef HOTEL_DETAIL
    float detail = texture2D(grain, hotelUV * detailScale.xy).r - 0.5;
    float variation = texture2D(macroMap, hotelUV * macroScale.z).r - 0.5;
    diffuseColor.rgb *= 1.0 + variation * macroScale.x + detail * detailScale.z;
    roughnessFactor = clamp(roughnessFactor + detail * detailScale.w, 0.0, 1.0);
  #endif
`;

function applyHotelLight(material, volume, shared, planar) {
  const spec = material.userData.ghSurface2;
  const uniforms = { ...volume };
  const samples = [volume.hotelLight.value];
  if (spec) {
    const detail = shared.details.get(spec.detailKey);
    if (!shared.macro || !detail) throw Error('酒店表面材质贴图缺失。');
    const u = spec.uniforms;
    Object.assign(uniforms, {
      tile: { value: u.ghT }, joint: { value: u.ghJ }, grout: { value: u.ghJc },
      layoutId: { value: u.ghL[0] }, macroScale: { value: u.ghP }, detailScale: { value: u.ghD },
      grain: { value: detail }, macroMap: { value: shared.macro },
    });
    samples.push(detail, shared.macro);
  }
  material[shaderTextures] = samples;
  planar?.bind(material, uniforms);
  material.customProgramCacheKey = () => spec ? 'hotel-surface' : 'hotel-irradiance';
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 hotelPos; varying vec2 hotelUV;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', `#include <project_vertex>
      hotelUV = uv;
      hotelPos = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;`);
    shader.fragmentShader = `
      uniform highp sampler3D hotelLight;
      uniform vec3 hotelOrigin, hotelSpan;
      uniform float hotelHalfCell, layoutId;
      uniform vec4 tile, joint, grout, detailScale, macroScale;
      uniform sampler2D grain, macroMap;
      #ifdef HOTEL_PLANAR
        uniform sampler2D hotelPlanar;
        uniform mat4 hotelPlanarVP;
        uniform vec3 hotelFloor;
        uniform float hotelPlanarPower;
      #endif
      varying vec3 hotelPos;
      varying vec2 hotelUV;
    ` + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + (spec ? surface : ''))
      .replace('#include <aomap_fragment>', irradiance + '\n#include <aomap_fragment>')
      .replace('#include <opaque_fragment>', floorReflection + '\n#include <opaque_fragment>');
  };
}

export async function hotelMaterials(THREE, root, meta, shared, planar) {
  const volume = await lightVolume(THREE, meta.giVolume);
  const materials = new Set();
  // Keep the loader's crystal, foliage and skyline programs intact.
  root.traverse(object => {
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!material?.isMeshStandardMaterial || material.userData.ghShader || materials.has(material)) continue;
      materials.add(material);
      applyHotelLight(material, volume, shared, planar);
    }
  });
  return {
    quality(detail) {
      for (const material of materials) {
        if (!material.userData.ghSurface2 || !!material.defines.HOTEL_DETAIL === detail) continue;
        if (detail) material.defines.HOTEL_DETAIL = 1;
        else delete material.defines.HOTEL_DETAIL;
        material.needsUpdate = true;
      }
    },
    dispose() {
      volume.hotelLight.value.dispose();
      shared.macro.dispose();
      for (const texture of shared.details.values()) texture.dispose();
      materials.clear();
    },
  };
}

// Match the gradient used by tools/bake-hotel.mjs. The GLB ends at the
// nearby rooftops and cranes. Distant silhouettes live only on the sky,
// behind every mesh, with parallax from the camera's actual world position.
export function hotelSky(T, sun) {
  const sky = new T.Mesh(new T.BoxGeometry(2, 2, 2), new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, uniforms: { sun: { value: sun }, distant: { value: false } },
    vertexShader: `
      varying vec3 skyDir;
      void main() {
        skyDir = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww;
      }`,
    fragmentShader: `
      uniform vec3 sun;
      uniform bool distant;
      varying vec3 skyDir;
      vec3 skyline(vec3 sky, vec3 ray, float radius, float count, float opacity) {
        vec2 origin = cameraPosition.xz;
        float b = dot(origin, normalize(ray.xz + 1e-6));
        float t = sqrt(max(radius * radius - dot(origin, origin) + b * b, 0.0)) - b;
        vec3 p = cameraPosition + ray * (t / max(length(ray.xz), 1e-5));
        if (t <= 0.0 || p.y > 76.0) return sky;
        float u = (atan(p.z, p.x) * 0.15915494 + 0.5) * count;
        vec3 seed = fract(sin((floor(u) + count) * vec3(1.23, 2.75, 5.31)) * 2351.9);
        float style = fract(seed.x * 9.21 + seed.z);
        float x = (fract(u) - .5 + .2 * (style - .5)) / (.15 + .24 * seed.x);
        float edge = .8 * seed.y - .4;
        float side = step(edge, x);
        float roof = (seed.z * .24 - .14) * radius + 15.0;
        float y = roof - p.y - abs(x - edge) * roof * .055;
        float crown = style > .55 && abs(x) < .53 ? 4.0 + 4.0 * seed.z : 0.0;
        if (abs(x) > 1.0 || y < -crown) return sky;
        vec2 panes = vec2((x - edge) * floor(4.0 + seed.x * 6.0), y / (3.1 + style));
        float light = fract(sin(dot(floor(panes),vec2(7.19,11.23)) + seed.y) * 819.0);
        vec2 w = abs(fract(panes) - .5);
        float windowMask = (1.0 - smoothstep(.25,.4,w.x)) * (1.0 - smoothstep(.18,.36,w.y));
        windowMask *= step(.5, y) * (style > .65 ? step(.45, mod(y / 3.5, 6.0)) : 1.0);
        vec3 color = mix(vec3(.045,.038,.073), vec3(.15,.10,.12), seed.x);
        color *= .6 + .65 * side;
        vec3 glass = mix(vec3(.035,.035,.05), vec3(.048,.08,.14), style);
        color += windowMask * (glass + vec3(.75,.38,.11) * smoothstep(.73,.98,light));
        return mix(sky, color, opacity * smoothstep(-165.0, -55.0, p.y));
      }
      void main() {
        vec3 dir = normalize(skyDir);
        float az = clamp(0.5 + 0.5 * dot(normalize(dir.xz + 1e-6), normalize(sun.xz)), 0.0, 1.0);
        float sd = clamp(dot(dir, sun), 0.0, 1.0);
        vec3 horizon = mix(vec3(.40,.27,.36), vec3(2.6,1.1,.30), pow(az,1.6));
        vec3 mid = mix(vec3(.17,.14,.27), vec3(.80,.33,.20), az * az);
        vec3 color = mix(horizon, mid, smoothstep(-.02,.20,dir.y));
        color = mix(color, vec3(.04,.075,.185), smoothstep(.08,.72,dir.y));
        color += vec3(1.7,.6,.16) * .6 * pow(sd,7.0) + vec3(2.2,1.15,.45) * 1.35 * pow(sd,80.0);
        color = mix(color, vec3(.16,.11,.12), smoothstep(0.0,.35,-dir.y));
        color = color / (1.0 + color * .7);
        if (distant) color = skyline(color, dir, 480.0, 69.0, .38);
        color = skyline(color, dir, 207.0, 33.0, .62);
        color = mix(color, vec3(1.0,.96,.8), smoothstep(.99982,.99991,sd));
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  sky.name = 'hotel-sky';
  sky.frustumCulled = false;
  // Opaque walls reject sky fragments before shading. The skyline sits at
  // far depth, writes no depth and is drawn before glass and beacons.
  sky.renderOrder = 1000;
  return sky;
}

// The baker exports fixture spill as oriented quads. Render all 305 from
// the map's own positions and linear colors in one depth-tested draw.
export function hotelGlows(T, glows) {
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    vertexShader: `
      varying vec3 tint;
      varying vec2 pos;
      void main() {
        tint = instanceColor;
        pos = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 tint;
      varying vec2 pos;
      void main() {
        float falloff = max(0.0, 1.0 - dot(pos, pos));
        gl_FragColor = vec4(tint, 0.35 * falloff * falloff);
      }`,
  });
  const mesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1), material, glows.length);
  mesh.name = 'hotel-glows';
  const plane = new T.Object3D(), axis = new T.Vector3(0, 0, 1), normal = new T.Vector3(), color = new T.Color();
  glows.forEach((glow, i) => {
    normal.fromArray(glow.n).normalize();
    plane.position.fromArray(glow.pos).addScaledVector(normal, .012);
    plane.quaternion.setFromUnitVectors(axis, normal);
    plane.scale.set(glow.sx, glow.sy, 1);
    plane.updateMatrix();
    mesh.setMatrixAt(i, plane.matrix);
    mesh.setColorAt(i, color.fromArray(glow.rgb));
  });
  return mesh;
}
