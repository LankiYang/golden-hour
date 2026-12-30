// Host adapter for playable maps. GLB loading, scene resources, lighting and
// the mount transaction are identical to the standalone renderer.
import { getThree } from '../three-runtime.js';
import { SceneLayers } from '../scene-layers.js';
import { mountMapGlass } from '../glass.js';
import { loadMapScene, attachMapScene, createMapLighting, createSceneDisposer } from './map-scene.js';
export { limitSceneTextures, createSceneDisposer } from './map-scene.js';
export { applyMapMaterialExtensions } from './map-materials.js';
export { trimStaticBatch } from './static-batch.js';

function beforeWorld(gfx) {
  // The host populates post-effect uniforms before the world pass. Its sunset
  // rays use a different sun direction and must not bleed into the active map.
  gfx.rayK = 0;
  if (gfx.rays) gfx.rays.uniforms.uK.value = 0;
  if (gfx.bloom) gfx.bloom.strength = .3;
}

function nativeWorldOptions(engine, THREE) {
  const { gfx } = engine.ctx;
  return {
    policy: engine.runtime?.policy,
    fallbackEnvironment: () => engine.game?.envOut,
    beforeWorld: () => beforeWorld(gfx),
    // Quality may have changed while our map was active.
    hostShadowType: () => gfx.q ? (gfx.q.soft ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap) : undefined,
  };
}

export function prepareMapLighting(root, engine, THREE) {
  return createMapLighting(root, engine.ctx.gfx, THREE, nativeWorldOptions(engine, THREE));
}

export async function prepareGltfScene(context) {
  const { engine, mapData, signal, onProgress } = context;
  const { gfx, glass, botCtx } = engine.ctx;
  const THREE = engine.three || getThree();
  const world = await loadMapScene({ THREE, gfx, mapData, signal, onProgress, ...nativeWorldOptions(engine, THREE) });
  let mountedGlass, previousTime = performance.now();
  try {
    const cleanup = await prepareGltfSceneWith(context, async () => world.root, {
      get environment() { return world.environment; },
      recover() {
        world.recover();
        mountedGlass?.setEnvironment?.(world.environment);
      },
      beforeRender: world.beforeRender, quality: world.quality, preRender: world.preRender,
      background: world.background, fog: world.fog,
      update() {
        const now = performance.now();
        world.update(Math.min(.1, (now - previousTime) / 1000));
        previousTime = now;
      },
      dispose: () => mountedGlass?.dispose?.(),
    }, world.dispose);
    try {
      mountedGlass = mountMapGlass(glass, botCtx?.scene, mapData?.glass || [], {
        envMap: world.environment, envMapIntensity: 1.15, colliders: mapData?.colliders, THREE,
      });
    } catch (failure) {
      cleanup();
      throw failure;
    }
    return cleanup;
  } catch (failure) {
    try { world.dispose(); } finally { throw failure; }
  }
}

export async function prepareGltfSceneWith({ engine, mapData, signal }, loadScene, environmentFactory = {}, releaseScene) {
  const scene = engine?.ctx?.botCtx?.scene;
  const camera = engine?.ctx?.gfx?.camera;
  if (!scene?.traverse || !scene?.add || !scene?.remove || !camera || typeof loadScene !== "function")
    throw Error("当前渲染器无法切换地图场景。");

  const result = await loadScene(mapData);
  const root = result?.scene || result;
  const disposeScene = releaseScene || createSceneDisposer(result);
  if (!root?.traverse) {
    try { try { environmentFactory.dispose?.(); } finally { disposeScene(); } }
    finally { throw Error("地图 GLB 中没有可显示的场景。"); }
  }
  if (signal?.aborted) {
    try { environmentFactory.dispose?.(); } finally { disposeScene(); }
    signal.throwIfAborted();
  }
  let visibility, mount;
  const onBeforeRender = scene.onBeforeRender;
  const gfx = engine.ctx.gfx;
  const renderer = gfx.renderer;
  const preRender = gfx.preRender;
  const onQuality = gfx.onQuality;
  const restoreEnvironment = gfx.restoreEnvironment;
  const mapFrame = gfx.mapFrame;
  let disposed = false;
  const restore = () => {
    visibility?.restore();
    scene.onBeforeRender = onBeforeRender;
    gfx.preRender = preRender;
    gfx.onQuality = onQuality;
    gfx.mapFrame = mapFrame;
    if (gfx.restoreEnvironment === recoverEnvironment) gfx.restoreEnvironment = restoreEnvironment;
  };
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    try {
      try { mount?.detach(); }
      finally { try { environmentFactory.dispose?.(); } finally { disposeScene(); } }
    } finally { restore(); }
  };
  const recoverEnvironment = async function(...args) {
    // Native recovery renders hotel cubemaps asynchronously. Temporarily show
    // that map and suspend the active map's lighting/visibility callbacks;
    // otherwise each capture re-applies the lost map PMREM and hides the hotel.
    const resume = mount.suspend();
    const active = { before: scene.onBeforeRender, preRender: gfx.preRender, quality: gfx.onQuality };
    visibility.show();
    scene.onBeforeRender = onBeforeRender; gfx.preRender = preRender; gfx.onQuality = onQuality;
    try {
      await restoreEnvironment?.apply(this, args);
      mount.recoverHost();
    } finally {
      if (!disposed) {
        resume();
        visibility.afterCapture();
        scene.onBeforeRender = active.before;
        gfx.preRender = active.preRender; gfx.onQuality = active.quality;
      }
    }
  };
  try {
    const layers = engine.sceneLayers || new SceneLayers(scene).share(camera).captureMap();
    visibility = layers.hideMap();
    mount = attachMapScene(scene, renderer, mapData?.environment, root, environmentFactory);
    // Hotel planar reflections and quality callbacks own hotel-only resources.
    gfx.preRender = environmentFactory.preRender || null;
    gfx.onQuality = function(...args) { onQuality?.apply(this, args); visibility.enforce(); environmentFactory.quality?.(); };
    if (environmentFactory.update) gfx.mapFrame = () => environmentFactory.update();
    scene.onBeforeRender = function(...args) {
      onBeforeRender?.apply(this, args);
      visibility.enforce(); environmentFactory.beforeRender?.();
    };
    gfx.restoreEnvironment = recoverEnvironment;
  } catch (failure) {
    try { cleanup(); } finally { throw failure; }
  }
  return cleanup;
}
