// Select a slightly sharper mip for receding opaque surfaces at ultra.
// Reuse the existing trilinear sample and leave lightmaps and masks alone.
function configureDetail(materials, gfx) {
  if (!materials?.size) return;
  const enabled = gfx.quality === 'ultra';
  for (const [material, original] of materials) {
    if (enabled === original.enabled) continue;
    original.enabled = enabled;
    material.onBeforeCompile = enabled ? original.sharpen : original.compile;
    material.customProgramCacheKey = enabled ? detailKey : original.key;
    material.needsUpdate = true;
  }
}

function detailKey() { return 'gh-map-detail-v1'; }

export function createMapMaterials(THREE, gfx, policy) {
  const sample = 'texture2D( map, vMapUv )';
  const chunk = THREE.ShaderChunk?.map_fragment;
  const detail = !policy?.mobile && chunk?.includes(sample) ? new Map() : null;
  const sharper = detail && chunk.replace(sample, 'texture2D( map, vMapUv, -0.35 )');
  function sharpen(shader) {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', sharper);
  }
  const apply = object => {
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material) {
        Object.assign(material, material.userData.ghRender || {});
        applyMapMaterialExtensions(material);
        const map = material.map;
        if (detail && map?.isTexture && material.isMeshStandardMaterial && !material.transparent &&
            material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile &&
            !material.alphaTest && map.generateMipmaps && map.minFilter === THREE.LinearMipmapLinearFilter)
          detail.set(material, { enabled: false, compile: material.onBeforeCompile, key: material.customProgramCacheKey, sharpen });
      }
    }
    if (object.userData.ghShader) {
      const spec = object.userData.ghShader;
      // The original material can be shared with another mesh. Its captured
      // resources stay owned by this map until the complete scene is released.
      object.material = new THREE.ShaderMaterial({ vertexShader: spec.vertex, fragmentShader: spec.fragment,
        uniforms: Object.fromEntries(Object.entries(spec.uniforms).map(([key, value]) => [key, { value }])),
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    }
    if (object.userData.ghPoints) {
      const spec = object.userData.ghPoints;
      Object.assign(object.material, { size: spec.size, opacity: spec.opacity, depthWrite: spec.depthWrite, blending: THREE.AdditiveBlending });
    }
  };
  return { apply, quality: () => configureDetail(detail, gfx) };
}

// Optional compact procedural/triplanar shaders for lightweight baked maps.
// Materials without these userData flags remain completely untouched.
const wireFenceGLSL = `
  varying vec3 vGhFenceWorld;
  const float ghWireFrac = 0.058;
  vec2 ghStripInt(vec2 x) { return floor(x) * ghWireFrac + min(fract(x), vec2(ghWireFrac)); }
  vec2 ghDiamond(vec2 p) { return vec2(p.x + p.y, p.x - p.y) / 0.15; }
  float ghFenceAlpha() {
    vec3 dx = dFdx(vGhFenceWorld), dy = dFdy(vGhFenceWorld);
    vec3 n = cross(dx, dy);
    vec3 right = abs(n.y) > 0.97 * length(n) ? vec3(1., 0., 0.) : normalize(vec3(n.z, 0., -n.x));
    vec3 up = normalize(cross(n, right));
    vec2 p = ghDiamond(vec2(dot(vGhFenceWorld, right), dot(vGhFenceWorld, up)));
    vec2 sx = ghDiamond(vec2(dot(dx, right), dot(dx, up)));
    vec2 sy = ghDiamond(vec2(dot(dy, right), dot(dy, up)));
    vec2 span = clamp(abs(sx) + abs(sy), vec2(0.001), vec2(1.0));
    vec2 center = fract(p + 0.5 * ghWireFrac);
    vec2 lanes = clamp((ghStripInt(center + 0.5 * span) - ghStripInt(center - 0.5 * span)) / span, 0.0, 1.0);
    return 1.0 - (1.0 - lanes.x) * (1.0 - lanes.y);
  }
`;

const triplanarDetailGLSL = `
  varying vec3 vGhWorld;
  varying float vGhTag;
  float ghPickChannel(vec4 s, int ch) {
    if (ch == 0) return s.r;
    if (ch == 1) return s.g;
    if (ch == 2) return s.b;
    return clamp((s.a - 0.42) / 0.58, 0.0, 1.0);
  }
  float ghTriplanar(sampler2D tex, vec3 p, vec3 an, int ch) {
    vec3 w = pow(an, vec3(4.0));
    w /= max(w.x + w.y + w.z, 1e-5);
    float sx = ghPickChannel(texture2D(tex, p.zy), ch);
    float sy = ghPickChannel(texture2D(tex, p.xz), ch);
    float sz = ghPickChannel(texture2D(tex, p.xy), ch);
    return sx * w.x + sy * w.y + sz * w.z;
  }
`;

export function applyMapMaterialExtensions(material) {
  if (!material) return;
  if (material.map && material.userData?.cordonScale) {
    material.customProgramCacheKey = () => 'cordon-surface';
    material.onBeforeCompile = shader => {
      shader.uniforms.cordonScale = { value: material.userData.cordonScale };
      const declarations = 'varying vec3 surfacePos; varying vec3 surfaceNormal;\n';
      shader.vertexShader = declarations + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nsurfacePos = position; surfaceNormal = normal;');
      shader.fragmentShader = declarations + 'uniform float cordonScale;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
        vec3 weights = pow(abs(normalize(surfaceNormal)), vec3(5.0));
        weights /= max(dot(weights, vec3(1.0)), 0.00001);
        vec3 q = surfacePos * cordonScale;
        diffuseColor.rgb *= texture2D(map, q.zy).rgb * weights.x
                          + texture2D(map, q.xz).rgb * weights.y
                          + texture2D(map, q.xy).rgb * weights.z;`);
    };
    return;
  }
  if (material.userData?.ghWireFence) {
    material.customProgramCacheKey = () => 'gh-wire-fence-v1';
    material.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGhFenceWorld;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGhFenceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + wireFenceGLSL)
        .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a = ghFenceAlpha();\nif (diffuseColor.a < 0.02) discard;');
    };
  } else if (material.userData?.ghTriplanarDetail && material.map) {
    const cfg = material.userData.ghTriplanarDetail;
    const sun = cfg.sunDir || [-0.43, 0.84, -0.33];
    material.customProgramCacheKey = () => 'gh-triplanar-detail-v1';
    material.onBeforeCompile = shader => {
      shader.uniforms.uGhDetailMap = { value: material.map };
      shader.uniforms.uGhSunDir = { value: { x: sun[0], y: sun[1], z: sun[2] } };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGhWorld;\nvarying float vGhTag;')
        .replace('#include <color_vertex>', `#include <color_vertex>
          vGhTag = 255.0;
          #ifdef USE_COLOR_ALPHA
            vGhTag = floor(color.a * 255.0 + 0.5);
            vColor.a = 1.0;
          #endif`)
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGhWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uGhDetailMap;\nuniform vec3 uGhSunDir;\n' + triplanarDetailGLSL)
        .replace('#include <map_fragment>', '')
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec3 ghDx = dFdx(vGhWorld), ghDy = dFdy(vGhWorld);
          vec3 ghN = normalize(cross(ghDx, ghDy) + vec3(0.0, 1e-8, 0.0));
          vec3 ghAN = abs(ghN);
          int ghTag = int(floor(vGhTag + 0.5));
          int ghCh = 0;
          float ghScale = 0.34;
          float ghStrength = 0.24;
          if (ghTag == 3) { ghCh = 2; ghScale = 0.56; ghStrength = 0.30; }
          else if (ghTag == 2 || ghTag == 33) { ghCh = 3; ghScale = 0.46; ghStrength = 0.22; }
          else if (ghTag == 6) { ghCh = 3; ghScale = 0.50; ghStrength = 0.28; }
          else if (ghTag == 1 || ghTag == 5 || (ghTag > 250 && ghAN.y > 0.68)) { ghCh = 1; ghScale = 0.30; ghStrength = 0.25; }
          float ghFoot = max(length(ghDx), length(ghDy)) * ghScale;
          float ghFade = 1.0 - smoothstep(0.10, 0.45, ghFoot);
          float ghDetail = ghTriplanar(uGhDetailMap, vGhWorld * ghScale, ghAN, ghCh);
          float ghBump = clamp((dFdx(ghDetail) * 0.6 + dFdy(ghDetail) * 0.8) * 1.6 * ghFade, -0.10, 0.10);
          float ghShade = 0.93 + 0.09 * max(0.0, dot(ghN, normalize(uGhSunDir))) + 0.03 * ghN.y + ghBump;
          diffuseColor.rgb *= ghShade * (1.0 + (ghDetail - 0.55) * 2.0 * ghStrength * ghFade);`);
    };
  }
}
