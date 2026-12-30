import { bindThree } from './three-runtime.js';
import { createWebGLContext } from './webgl-context.js';

export const qualityLevels = ['low', 'medium', 'high', 'ultra'];

// Single-context surface shared by the on-demand map viewer and real-time play.
export function createRenderSurface({ THREE, canvas, quality, policy, dpr }) {
  bindThree(THREE);
  const context = createWebGLContext(canvas, 'webgl2', { alpha: false, depth: true, antialias: quality !== 'low' });
  if (!context) throw Error('无法创建 WebGL 2 上下文，请开启硬件加速后重试。');
  const renderer = new THREE.WebGLRenderer({ canvas, context });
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
    const ratio = Math.min(dpr || devicePixelRatio, 2, Math.sqrt(budget / (width * height)));
    renderer.setDrawingBufferSize(width, height, ratio);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  return { gfx, resize, configure };
}
