// Reflect only the active world pass. The view model and HUD live in separate scenes.
export function createWetGround(THREE, root, gfx, policy) {
  const surfaces = [],
    hidden = [];
  root.traverse((node) => {
    if (!node.isMesh) return;
    if (['road', 'carpark', 'field'].includes(node.name)) surfaces.push(node);
    if (/^ground-markings/.test(node.name)) hidden.push(node);
  });
  if (!surfaces.length) return;
  hidden.push(...surfaces);
  const mirror = new THREE.PerspectiveCamera();
  // The native host gates preRender with q.refl. Standalone surfaces expose
  // the same preset by name, but call preRender directly on every frame.
  const enabled = () => gfx.q?.refl != null ? gfx.q.refl > 0 :
    gfx.quality === 'ultra' || (gfx.quality === 'high' && !policy?.mobile);
  let target, next = 0;
  const reflection = { value: null };
  const vp = new THREE.Matrix4(),
    direction = new THREE.Vector3();
  const plane = new THREE.Plane(),
    clip = new THREE.Vector4(),
    q = new THREE.Vector4();
  const power = { value: 0 },
    time = { value: 0 };
  for (const mesh of surfaces) {
    const mat = mesh.material,
      compile = mat.onBeforeCompile;
    mat.customProgramCacheKey = () => 'cordon-planar-' + mesh.name;
    mat.onBeforeCompile = (shader, renderer) => {
      compile.call(mat, shader, renderer);
      Object.assign(shader.uniforms, {
        rainMirror: reflection,
        rainVP: { value: vp },
        rainStrength: power,
        rainTime: time,
        puddleCoverage: { value: mesh.name === 'field' ? 0.09 : mesh.name === 'road' ? 0.46 : 0.29 },
      });
      shader.vertexShader =
        'varying vec3 rainWorld;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nrainWorld=(modelMatrix*vec4(position,1.)).xyz;',
        );
      shader.fragmentShader =
        `
        varying vec3 rainWorld;
        uniform mat4 rainVP;
        uniform sampler2D rainMirror;
        uniform float rainStrength, rainTime, puddleCoverage;
      ` +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        vec4 projectedRain = rainVP * vec4(rainWorld, 1.);
        vec2 stRain = projectedRain.xy / max(.0001, projectedRain.w) * .5 + .5;
        vec2 groundXZ = rainWorld.xz;
        float wetness = .50 + .22*sin(groundXZ.x*2.4 + sin(groundXZ.y*1.6))
          + .18*cos(groundXZ.y*2.9 + groundXZ.x*.6) + .1*sin(groundXZ.x*8.+groundXZ.y*5.);
        float pool = smoothstep(.38,.62,wetness);
        float grazing = 1.-clamp(normalize(cameraPosition-rainWorld).y,0.,1.);
        vec2 ripple = .0018 * sin(groundXZ.yx*43.+rainTime*4.+sin(groundXZ*18.));
        vec3 reflection = texture2D(rainMirror, stRain+ripple).rgb;
        float edge = smoothstep(0.,.055,min(min(stRain.x,1.-stRain.x),min(stRain.y,1.-stRain.y)));
        outgoingLight = mix(outgoingLight,reflection,edge*rainStrength*puddleCoverage*(.14+.86*pool)*grazing);
        #include <opaque_fragment>
      `,
        );
    };
  }
  function release() {
    power.value = next = 0;
    reflection.value = null;
    target?.dispose();
    target = null;
  }
  return {
    get active() { return enabled(); },
    render() {
      if (!enabled()) return;
      const { camera, renderer, scene } = gfx;
      const now = performance.now() / 1000;
      time.value = now;
      if (now < next || camera.position.y <= 0.02) return;
      if (!target) {
        target = new THREE.WebGLRenderTarget(512, 288);
        target.texture.name = 'cordon-planar';
        reflection.value = target.texture;
      }
      next = now + 1 / 20;
      camera.updateMatrixWorld();
      mirror.position.copy(camera.position);
      mirror.position.y *= -1;
      camera.getWorldDirection(direction);
      direction.y *= -1;
      mirror.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      mirror.up.y *= -1;
      mirror.lookAt(direction.add(mirror.position));
      mirror.updateMatrixWorld();
      mirror.layers.mask = camera.layers.mask;
      mirror.projectionMatrix.copy(camera.projectionMatrix);
      // Move the near clip plane to the surface so geometry below it cannot obscure the reflection.
      plane.setComponents(0, 1, 0, -0.01).applyMatrix4(mirror.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const p = mirror.projectionMatrix.elements;
      q.set((Math.sign(clip.x) + p[8]) / p[0], (Math.sign(clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
      clip.multiplyScalar(2 / clip.dot(q));
      p[2] = clip.x;
      p[6] = clip.y;
      p[10] = clip.z + 1;
      p[14] = clip.w;
      mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
      vp.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
      const previous = renderer.getRenderTarget(),
        shadows = renderer.shadowMap;
      const auto = shadows.autoUpdate,
        dirty = shadows.needsUpdate;
      const visible = hidden.map((mesh) => mesh.visible);
      try {
        hidden.forEach((mesh) => {
          mesh.visible = false;
        });
        shadows.autoUpdate = shadows.needsUpdate = false;
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, mirror);
        power.value = 1;
      } finally {
        hidden.forEach((mesh, i) => {
          mesh.visible = visible[i];
        });
        renderer.setRenderTarget(previous);
        shadows.autoUpdate = auto;
        shadows.needsUpdate = dirty;
      }
    },
    quality() {
      if (!enabled()) release();
    },
    dispose: release,
  };
}
