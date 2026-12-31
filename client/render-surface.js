import { renderPixelRatio } from './performance-policy.js';
import { bindThree } from './three-runtime.js';
import { createWebGLContext } from './webgl-context.js';

export const qualityLevels = ['low', 'medium', 'high', 'ultra'];

// Single-context surface shared by the on-demand map viewer and real-time play.
export function createRenderSurface({ THREE, canvas, quality, policy, dpr }) {
  bindThree(THREE);
  const context = createWebGLContext(canvas, 'webgl2', { alpha: false, depth: true, antialias: quality !== 'low' });
  if (!context) throw Error('无法创建 WebGL 2 上下文，请开启硬件加速后重试。');
  const renderer = new THREE.WebGLRenderer({ canvas, context });
  return surface({ THREE, renderer, quality, policy, dpr, dispose: () => renderer.dispose() });
}

// Keep the original canvas and its GPU caches when launched from a lobby.
// The new scene owns its own camera, lights and buffers. It must never tear
// down the lender's GL context or leave it at the practice map's resolution.
export function borrowRenderSurface({ THREE, renderer, quality, policy, scale, restore }) {
  bindThree(THREE);
  const { autoReset } = renderer.info;
  const { enabled, type, autoUpdate } = renderer.shadowMap;
  const ratio = renderer.getPixelRatio();
  let closed = false;
  function dispose() {
    if (closed) return;
    closed = true;
    renderer.info.autoReset = autoReset;
    Object.assign(renderer.shadowMap, { enabled, type, autoUpdate, needsUpdate: true });
    renderer.setRenderTarget(null);
    // A live host can change resolution or shadows while the game is
    // paused. Do not resize to a stale value before asking it to reconcile.
    if (restore) restore();
    else if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  }
  try {
    return surface({ THREE, renderer, quality, policy, scale, dispose });
  } catch (error) { dispose(); throw error; }
}

function surface({ THREE, renderer, quality, policy, dpr, scale, dispose }) {
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(65, 1, .06, 2500);
  camera.rotation.order = 'YXZ';
  const gfx = { renderer, scene, camera, quality };
  function configure() {
    renderer.info.autoReset = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
  }
  configure();

  function resize() {
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    const budget = policy?.mobile ? policy.renderPixelBudget : 3840 * 2160;
    const ratio = scale ? renderPixelRatio({ scale: scale(), width, height, devicePixelRatio,
      mobile: policy?.mobile, pixelBudget: budget }) :
      Math.min(dpr || devicePixelRatio, 2, Math.sqrt(budget / (width * height)));
    if (renderer.getPixelRatio() !== ratio || canvas.width !== Math.floor(width * ratio) ||
        canvas.height !== Math.floor(height * ratio)) renderer.setDrawingBufferSize(width, height, ratio);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  return { gfx, resize, configure, dispose };
}
