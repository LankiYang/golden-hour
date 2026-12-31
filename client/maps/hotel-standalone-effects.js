import { shaderTextures } from '../scene-disposer.js';

// The v3 hotel shares floor materials with stair risers, counters and the
// mezzanine. Only the horizontal ground floor belongs to this mirror.
export const floorReflection = `
  #ifdef HOTEL_PLANAR
    if (hotelPlanarPower > 0.0 && abs(hotelPos.y) < .035 && hotelN.y > .75) {
      vec4 projected = hotelPlanarVP * vec4(hotelPos.x, 0.0, hotelPos.z, 1.0);
      vec2 st = projected.xy / max(.0001, projected.w) * .5 + .5;
      vec2 edge = min(st, 1.0 - st);
      float fade = smoothstep(0.0, .06, min(edge.x, edge.y)) * step(.001, projected.w);
      float grazing = 1.0 - clamp(normalize(cameraPosition - hotelPos).y, 0.0, 1.0);
      float gloss = 1.0 - material.roughness;
      float weight = hotelFloor.x * gloss * (.08 + .52 * pow(grazing, 3.0));
      float lod = hotelFloor.y + material.roughness * hotelFloor.z;
      vec3 reflected = textureLod(hotelPlanar, st + hotelN.xz * .008, lod).rgb;
      outgoingLight = mix(outgoingLight, reflected, weight * fade);
    }
  #endif
`;

// Layer 1 is private to the standalone hotel after its transparent meshes
// are moved to the main camera. Restrict the cached pass to architecture,
// sky and lighting. Never sample the destination or include combat actors.
export function hotelReflection(T, gfx, hotel, sky, spec) {
  const { renderer, camera, scene } = gfx;
  const mirror = new T.PerspectiveCamera();
  mirror.layers.set(1);
  sky.layers.enable(1);
  hotel.staticRoot.traverse(node => {
    const mat = node.material;
    if (node.isMesh && mat && !mat.transparent && mat.depthWrite && !spec[mat.name])
      node.layers.enable(1);
  });
  for (const light of [hotel.sun, hotel.hemi, ...Object.values(hotel.lights).map(item => item.light)])
    light.layers.enable(1);

  const floors = new Set();
  const sampler = { value: null }, power = { value: 0 }, vp = { value: new T.Matrix4() };
  const view = new T.Matrix4(), last = new T.Matrix4(), frustum = new T.Frustum();
  const bounds = new T.Box3(new T.Vector3(-28, 0, -20), new T.Vector3(28, .035, 22));
  const plane = new T.Plane(), clip = new T.Vector4(), corner = new T.Vector4();
  let target, interval = 0, next = 0;

  function allocate() {
    target = new T.WebGLRenderTarget(512, 288, {
      minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true,
    });
    target.texture.name = 'hotel-planar';
    sampler.value = target.texture;
    for (const mat of floors) mat[shaderTextures].push(target.texture);
    // releaseLostContext also disposes the target through shaderTextures.
    target.addEventListener('dispose', function reset() {
      this.removeEventListener('dispose', reset);
      for (const mat of floors) {
        const textures = mat[shaderTextures], i = textures.indexOf(this.texture);
        if (i >= 0) textures.splice(i, 1);
      }
      target = sampler.value = null;
      power.value = next = 0;
    });
  }

  function render() {
    if (!interval || !floors.size || !renderer.setRenderTarget) return;
    // The main camera creates the first shadow atlas, including the actors.
    if (renderer.shadowMap.enabled && !hotel.sun.shadow.map) return;
    camera.updateMatrixWorld();
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (camera.position.y <= .04 || !frustum.setFromProjectionMatrix(view).intersectsBox(bounds)) {
      power.value = 0;
      return;
    }
    const now = performance.now();
    if (now < next || (power.value && last.equals(view))) return;

    // Reflect the world and local Y axes, keeping a right-handed camera.
    mirror.position.copy(camera.position);
    mirror.position.y *= -1;
    mirror.quaternion.copy(camera.quaternion);
    mirror.quaternion.x *= -1;
    mirror.quaternion.z *= -1;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    // Oblique near plane cuts away the basement and geometry under the floor.
    plane.setComponents(0, 1, 0, -.035).applyMatrix4(mirror.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const p = mirror.projectionMatrix.elements;
    corner.set((Math.sign(clip.x) + p[8]) / p[0], (Math.sign(clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    const distance = clip.dot(corner);
    if (distance <= .0001) { power.value = 0; return; }
    clip.multiplyScalar(2 / distance);
    p[2] = clip.x; p[6] = clip.y; p[10] = clip.z + 1; p[14] = clip.w;
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();

    if (!target) allocate();
    const previous = renderer.getRenderTarget(), shadows = renderer.shadowMap;
    const face = renderer.getActiveCubeFace?.(), level = renderer.getActiveMipmapLevel?.();
    const { autoUpdate, needsUpdate } = shadows;
    try {
      shadows.autoUpdate = shadows.needsUpdate = false;
      renderer.setRenderTarget(target);
      if (!renderer.autoClear) renderer.clear();
      renderer.render(scene, mirror);
      vp.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
      last.copy(view);
      next = now + interval;
      power.value = 1;
    } finally {
      shadows.autoUpdate = autoUpdate;
      shadows.needsUpdate = needsUpdate;
      renderer.setRenderTarget(previous, face, level);
    }
  }

  return {
    bind(mat, uniforms) {
      const cfg = spec[mat.name];
      if (!cfg) return;
      floors.add(mat);
      Object.assign(uniforms, { hotelPlanar: sampler, hotelPlanarPower: power, hotelPlanarVP: vp,
        hotelFloor: { value: new T.Vector3(cfg.k, cfg.blur, cfg.rough) } });
    },
    render,
    quality(enabled) {
      interval = enabled ? 1000 / (gfx.quality === 'ultra' ? 20 : 12) : 0;
      if (!enabled) target?.dispose();
      for (const mat of floors) {
        if (!!mat.defines.HOTEL_PLANAR === enabled) continue;
        if (enabled) mat.defines.HOTEL_PLANAR = 1;
        else delete mat.defines.HOTEL_PLANAR;
        mat.needsUpdate = true;
      }
    },
    dispose() { target?.dispose(); floors.clear(); },
  };
}

// Each opening sweeps one unit box along the sun ray. The back surface
// gives the exit point, so an analytic ray/box entry gives the scattering
// path without ray marching or copying the depth buffer. Opaque geometry
// in front of that surface conservatively occludes the beam.
export function hotelShafts(T, openings, sun) {
  const material = new T.ShaderMaterial({
    side: T.BackSide, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    uniforms: { sun: { value: sun } },
    vertexShader: `
      varying vec3 eye, endPoint, world;
      void main() {
        mat3 basis = mat3(instanceMatrix);
        vec3 center = instanceMatrix[3].xyz;
        eye = inverse(basis) * (cameraPosition - center) + .5;
        endPoint = position + .5;
        // Stop the lower edge just above the ground even on tall windows.
        float startY = center.y + position.y * basis[1].y - .5 * basis[2].y;
        endPoint.z = min(endPoint.z, (startY - .02) / -basis[2].y);
        world = center + basis * (endPoint - .5);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 sun;
      varying vec3 eye, endPoint, world;
      void main() {
        vec3 ray = endPoint - eye;
        vec3 nearDist = mix(eye - 1.0, -eye, step(0.0, ray)) / max(abs(ray), vec3(.00001));
        float entry = clamp(max(nearDist.x, max(nearDist.y, nearDist.z)), 0.0, 1.0);
        vec3 mid = mix(eye, endPoint, .5 + .5 * entry);
        vec2 edge = min(mid.xy, 1.0 - mid.xy);
        float softness = smoothstep(0.0, .12, min(edge.x, edge.y)) * (1.0 - smoothstep(.32, 1.0, mid.z));
        vec3 sight = world - cameraPosition;
        float path = min(8.0, (1.0 - entry) * length(sight));
        float towardSun = max(0.0, dot(normalize(sight), sun));
        float scatter = path * softness * (.007 + .009 * pow(towardSun, 6.0));
        gl_FragColor = vec4(1.0, .64, .32, scatter);
      }`,
  });
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), material, openings.length);
  mesh.name = 'hotel-sun-shafts';
  const matrix = new T.Matrix4(), center = new T.Vector3();
  const across = new T.Vector3(), vertical = new T.Vector3(), path = new T.Vector3();
  openings.forEach(({ axis, pos, a0, a1, y0, y1, maxLen }, i) => {
    const a = (a0 + a1) / 2;
    center.set(axis === 'z' ? a : pos, (y0 + y1) / 2, axis === 'z' ? pos : a);
    path.copy(sun).multiplyScalar(-maxLen);
    across.set(axis === 'z' ? a0 - a1 : 0, 0, axis === 'x' ? a0 - a1 : 0);
    vertical.set(0, y1 - y0, 0);
    matrix.makeBasis(across, vertical, path).setPosition(center.addScaledVector(path, .5));
    mesh.setMatrixAt(i, matrix);
  });
  return mesh;
}
