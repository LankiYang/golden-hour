// The frame already contains the world and weapon in display space. Sample
// those bytes directly, once, before the DOM HUD and optic are composited.
const fragmentShader = `
  uniform sampler2D frame;
  uniform vec2 pixel, turn;
  uniform float edge, grain, phase;
  void main() {
    vec2 uv = gl_FragCoord.xy * pixel;
    vec3 color = texture2D(frame, uv).rgb;
    float rim = edge * smoothstep(.26, .56, length(uv - .5));
    if (rim > .001 || dot(turn, turn) > 0.) {
      // Four taps form a short line for camera movement. At the edge
      // of an aimed view that line spreads into a small diamond.
      vec2 a = turn + vec2(rim * pixel.x, 0.);
      vec2 b = turn * .42 + vec2(0., rim * pixel.y);
      color = .2 * (color + texture2D(frame, uv + a).rgb + texture2D(frame, uv - a).rgb
                         + texture2D(frame, uv + b).rgb + texture2D(frame, uv - b).rgb);
    }
    if (grain > 0.) {
      float noise = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584)) + phase));
      color += (noise - .5) * (.044 - .024 * color);
    }
    gl_FragColor = vec4(color, 1.);
  }
`;

export function createShellFilters(THREE, gfx, settings) {
  const { renderer, camera } = gfx, canvas = renderer.domElement;
  const uniforms = {
    frame: { value: null }, pixel: { value: new THREE.Vector2() }, turn: { value: new THREE.Vector2() },
    edge: { value: 0 }, grain: { value: 0 }, phase: { value: 0 },
  };
  let quad, pitch, yaw, disposed = false;

  function release() {
    uniforms.frame.value?.dispose();
    uniforms.frame.value = null;
    quad?.geometry.dispose();
    quad?.material.dispose();
    quad = pitch = yaw = undefined;
  }
  canvas.addEventListener('webglcontextlost', release);

  function prepare(width, height) {
    const previous = uniforms.frame.value;
    if (previous?.image.width !== width || previous.image.height !== height) {
      previous?.dispose();
      const texture = uniforms.frame.value = new THREE.FramebufferTexture(width, height);
      texture.magFilter = texture.minFilter = THREE.LinearFilter;
      uniforms.pixel.value.set(1 / width, 1 / height);
    }
    if (quad) return;
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader,
    }));
    quad.frustumCulled = false;
  }

  function draw(dt, aim) {
    if (disposed || gfx.quality === 'low') return;
    const width = canvas.width, height = canvas.height;
    if (!width || !height) return;
    const turn = uniforms.turn.value, { x, y } = camera.rotation;
    turn.set(0, 0);
    if ((settings.motionBlur === 'high' || settings.motionBlur === 'low') && yaw !== undefined && dt > 0 && dt <= .1) {
      const dx = Math.atan2(Math.sin(y - yaw), Math.cos(y - yaw)), dy = x - pitch;
      // Convert angular velocity to screen displacement. Exclude cuts,
      // respawn snaps and tiny corrections, and bound the trail in pixels.
      if (Math.abs(dx) + Math.abs(dy) < .5) {
        const exposure = (settings.motionBlur === 'high' ? 1 / 120 : 1 / 240) / dt;
        const p = camera.projectionMatrix.elements;
        const u = dx * p[0] * exposure * .5, v = -dy * p[5] * exposure * .5;
        const size = Math.hypot(u * width, v * height);
        if (size > .75) turn.set(u, v).multiplyScalar(Math.min(1, 8 / size));
      }
    }
    yaw = y;
    pitch = x;
    uniforms.edge.value = settings.adsEdgeBlur === 'on' && (gfx.quality === 'high' || gfx.quality === 'ultra')
      ? 2.5 * aim * aim : 0;
    uniforms.grain.value = Number(settings.filmGrain === 'on');
    if (!uniforms.grain.value && !turn.lengthSq() && !(uniforms.edge.value > .05)) return;
    uniforms.phase.value = (uniforms.phase.value + .618) % 1;
    prepare(width, height);
    const clear = renderer.autoClear;
    try {
      renderer.copyFramebufferToTexture(uniforms.frame.value);
      renderer.autoClear = false;
      renderer.render(quad, camera);
    } finally { renderer.autoClear = clear; }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', release);
    release();
  }
  return { draw, dispose };
}
