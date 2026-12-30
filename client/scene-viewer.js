import { mountMapScene } from './maps/map-scene.js';
import { bindThree } from './three-runtime.js';
import { createWebGLContext } from './webgl-context.js';

export const qualityLevels = ['low', 'medium', 'high', 'ultra'];

export function validCamera(pose) {
  return Array.isArray(pose) && pose.length === 6 && pose.every(Number.isFinite) &&
    pose.slice(0, 3).every(n => Math.abs(n) < 10000) && Math.abs(pose[4]) <= Math.PI / 2 &&
    pose[5] >= 20 && pose[5] <= 120;
}

// One context across scene changes. A static camera uses no idle RAF or draws.
export function createSceneViewer({ THREE, canvas, quality = 'high', policy, dpr, onStatus, onProgress }) {
  bindThree(THREE);
  const context = createWebGLContext(canvas, 'webgl2', { alpha: false, depth: true, antialias: quality !== 'low' });
  if (!context) throw Error('无法创建 WebGL 2 上下文，请开启硬件加速后重试。');
  const renderer = new THREE.WebGLRenderer({ canvas, context });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(65, 1, .06, 2500);
  camera.rotation.order = 'YXZ';
  const gfx = { renderer, scene, camera, quality };
  const events = new AbortController();
  const { signal } = events;
  const keys = new Set();
  const pointers = new Map();
  const movement = new THREE.Vector3();
  let world, loading, home, request = null, last = 0, frames = 0, lost = false;
  function configure() {
    renderer.info.autoReset = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
  }
  configure();

  function render(dt = 0) {
    if (signal.aborted || lost || !world) return;
    renderer.info.reset();
    world.frame(dt);
    renderer.render(scene, camera);
    frames++;
  }
  const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b));
  const movementActive = () => keys.size > Number(keys.has('ShiftLeft')) + Number(keys.has('ShiftRight'));
  function tick(now) {
    request = null;
    const dt = last ? Math.min(.05, (now - last) / 1000) : 1 / 60;
    last = now;
    if (movementActive()) {
      const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 18 : 5;
      movement.set(axis('KeyD', 'KeyA'), 0, axis('KeyS', 'KeyW')).applyQuaternion(camera.quaternion);
      movement.y += axis('KeyE', 'KeyQ');
      camera.position.addScaledVector(movement.normalize(), dt * speed);
    }
    render(dt);
    if (world?.continuous || movementActive()) invalidate();
    else last = 0;
  }
  function invalidate() {
    if (request === null && world && !lost && !signal.aborted && !document.hidden)
      request = requestAnimationFrame(tick);
  }
  function stop() {
    keys.clear();
    pointers.clear();
    if (request !== null) cancelAnimationFrame(request);
    request = null;
    last = 0;
  }
  function resize() {
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    const budget = policy?.mobile ? policy.renderPixelBudget : 3840 * 2160;
    const ratio = Math.min(dpr || devicePixelRatio, 2, Math.sqrt(budget / (width * height)));
    renderer.setDrawingBufferSize(width, height, ratio);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    invalidate();
  }
  function setCamera(pose) {
    if (!validCamera(pose)) throw Error('相机参数无效。');
    const [x, y, z, yaw, pitch, fov] = pose;
    camera.position.set(x, y, z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.fov = fov;
    camera.updateProjectionMatrix();
    invalidate();
  }
  function reset() { if (home) setCamera(home); }
  function setQuality(level) {
    if (!qualityLevels.includes(level)) throw Error('画质参数无效。');
    if (gfx.quality === level || signal.aborted) return;
    gfx.quality = level;
    world?.quality();
    invalidate();
  }
  async function load(map, pose) {
    signal.throwIfAborted();
    stop();
    loading?.abort();
    const job = loading = new AbortController();
    world?.dispose();
    world = null;
    home = pose.slice();
    setCamera(home);
    const next = await mountMapScene({ THREE, gfx, mapData: { ...map, mapId: map.id },
      policy, signal: job.signal, onProgress: value => { if (!job.signal.aborted) onProgress?.(value); } });
    if (job.signal.aborted) {
      next.dispose();
      job.signal.throwIfAborted();
    }
    world = next;
    render();
    if (world.continuous) invalidate();
  }

  const on = (target, name, fn) => target.addEventListener(name, fn, { signal });
  on(canvas, 'webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    stop();
    onStatus?.('lost');
  });
  on(canvas, 'webglcontextrestored', () => {
    lost = false;
    configure();
    world?.recover();
    resize();
    onStatus?.('restored');
  });
  on(canvas, 'pointerdown', event => {
    if (event.button !== 0 || pointers.size === 2) return;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  });
  on(canvas, 'pointermove', event => {
    const drag = pointers.get(event.pointerId);
    if (!drag) return;
    if (pointers.size === 2) {
      const [a, b] = pointers.values();
      const other = drag === a ? b : a;
      const previous = Math.hypot(drag.x - other.x, drag.y - other.y);
      const next = Math.hypot(event.clientX - other.x, event.clientY - other.y);
      camera.translateZ((previous - next) * 12 / canvas.clientHeight);
    } else {
      const angle = 2 * Math.tan(camera.fov * Math.PI / 360) / canvas.clientHeight;
      camera.rotation.y -= (event.clientX - drag.x) * angle;
      camera.rotation.x = Math.max(-1.565, Math.min(1.565, camera.rotation.x - (event.clientY - drag.y) * angle));
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
    invalidate();
  });
  on(canvas, 'lostpointercapture', event => pointers.delete(event.pointerId));
  on(canvas, 'wheel', event => {
    if (event.ctrlKey) return;
    event.preventDefault();
    camera.translateZ(Math.max(-3, Math.min(3, event.deltaY * (event.deltaMode ? .25 : .012))));
    invalidate();
  });
  on(window, 'keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.tagName === 'SELECT') return;
    if (event.code === 'KeyR') reset();
    if (!/^Key[WASDQE]$/.test(event.code) && !/^Shift(Left|Right)$/.test(event.code)) return;
    keys.add(event.code);
    if (movementActive()) invalidate();
  });
  on(window, 'keyup', event => keys.delete(event.code));
  on(window, 'blur', () => { keys.clear(); pointers.clear(); });
  on(window, 'resize', resize);
  on(document, 'visibilitychange', () => document.hidden ? stop() : invalidate());
  resize();

  return {
    renderer, scene, camera, load, setCamera, setQuality, render, reset,
    stats() {
      const { render: { calls, triangles }, memory: { textures, geometries } } = renderer.info;
      return { frames, calls, triangles, textures, geometries, width: canvas.width, height: canvas.height,
        lost, disposed: signal.aborted, quality: gfx.quality, continuous: !!world?.continuous };
    },
    dispose() {
      if (signal.aborted) return;
      events.abort();
      loading?.abort();
      stop();
      world?.dispose();
      world = null;
      renderer.dispose();
    },
  };
}
