import { SceneLayers } from '../scene-layers.js';
import { readSceneBuffer } from './scene-download.js';

const assetBase = new URL('../../', import.meta.url);

export async function limitSceneTextures(root, limit, resize = globalThis.createImageBitmap, signal) {
  if (!Number.isFinite(limit) || limit < 1 || typeof resize !== 'function') return;
  const sources = new Set();
  root.traverse(object => {
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material) for (const value of Object.values(material)) if (value?.isTexture && value.source) sources.add(value.source);
    }
  });
  // Resize one shared image at a time, before any texture reaches the GPU.
  const images = new Map();
  for (const source of sources) {
    const refs = images.get(source.data) || [];
    refs.push(source); images.set(source.data, refs);
  }
  for (const [image, refs] of images) {
    signal?.throwIfAborted();
    const max = Math.max(image?.width || 0, image?.height || 0);
    if (max <= limit) continue;
    const scaled = await resize(image, { resizeWidth: Math.max(1, Math.round(image.width * limit / max)),
      resizeHeight: Math.max(1, Math.round(image.height * limit / max)), resizeQuality: 'high', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    if (signal?.aborted) { scaled.close?.(); signal.throwIfAborted(); }
    for (const source of refs) { source.data = scaled; source.needsUpdate = true; }
    image.close?.();
  }
}

function disposeTree(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const images = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!material) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      for (const uniform of Object.values(material.uniforms || {})) if (uniform?.value?.isTexture) textures.add(uniform.value);
    }
    object.shadow?.dispose?.();
  });
  for (const texture of textures) { if (texture.source?.data?.close) images.add(texture.source.data); texture.dispose(); }
  for (const image of images) image.close();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

export async function prepareGltfScene(context) {
  const { engine, mapData, signal, onProgress } = context;
  const expected = `assets/maps/${mapData?.mapId}/${mapData?.version}/scene.glb`;
  if (mapData?.sceneAsset !== expected) throw Error("地图场景资源路径与版本不匹配。");
  const [THREE, { GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('../vendor/three-core.js'),
    import('../vendor/gltf-loader.js'),
    import('../vendor/meshopt-decoder.js'),
  ]);
  const url = new URL(mapData.sceneAsset, assetBase);
  onProgress?.({ stage: 'download', loaded: 0, total: mapData.sceneBytes });
  const response = await fetch(url, { credentials: 'omit', cache: 'force-cache', signal });
  if (!response.ok) throw Error('地图模型下载失败。');
  const buffer = await readSceneBuffer(response, mapData.sceneBytes, signal,
    (loaded, total) => onProgress?.({ stage: 'download', loaded, total }));
  onProgress?.({ stage: 'verify' });
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), byte => byte.toString(16).padStart(2, '0')).join('');
  if (buffer.byteLength !== mapData.sceneBytes || hash !== mapData.sceneSHA256)
    throw Error('地图模型与服务器版本不一致，请刷新页面更新资源。');
  signal?.throwIfAborted();
  onProgress?.({ stage: 'parse' });
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, new URL('.', url).href);
  if (signal?.aborted) { disposeTree(gltf.scene); signal.throwIfAborted(); }
  try {
    onProgress?.({ stage: 'textures' });
    if (globalThis.GHBoot?.policy?.mobile)
      await limitSceneTextures(gltf.scene, globalThis.GHBoot.policy.textureLimit || 512, globalThis.createImageBitmap, signal);
  } catch (failure) { disposeTree(gltf.scene); throw failure; }
  const hemisphere = gltf.scene.userData.ghHemisphere;
  if (hemisphere) gltf.scene.add(new THREE.HemisphereLight(new THREE.Color(...hemisphere.sky),
    new THREE.Color(...hemisphere.ground), hemisphere.intensity));
  const shadowSize = engine.ctx.settings.quality === 'low' || globalThis.GHBoot?.policy?.mobile ? 512 : 1024;
  gltf.scene.traverse(object => {
    Object.assign(object, object.userData.ghRender || {});
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material) Object.assign(material, material.userData.ghRender || {});
    }
    if (object.userData.ghShader) {
      const spec = object.userData.ghShader;
      object.material.dispose();
      object.material = new THREE.ShaderMaterial({ vertexShader: spec.vertex, fragmentShader: spec.fragment,
        uniforms: Object.fromEntries(Object.entries(spec.uniforms).map(([key, value]) => [key, { value }])),
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    }
    if (object.userData.ghPoints) {
      const spec = object.userData.ghPoints;
      Object.assign(object.material, { size: spec.size, opacity: spec.opacity, depthWrite: spec.depthWrite, blending: THREE.AdditiveBlending });
    }
    if (object.isLight && object.userData.ghLight) {
      object.decay = object.userData.ghLight.decay;
      if (object.shadow) {
        Object.assign(object.shadow, object.userData.ghLight.shadow);
        if (object.userData.ghLight.shadowCamera) {
          Object.assign(object.shadow.camera, object.userData.ghLight.shadowCamera);
          object.shadow.camera.updateProjectionMatrix();
        }
        object.shadow.mapSize.set(shadowSize, shadowSize);
        object.shadow.autoUpdate = false;
        object.shadow.needsUpdate = true;
      }
    }
  });
  const mixer = gltf.animations.length ? new THREE.AnimationMixer(gltf.scene) : null;
  for (const clip of gltf.animations) mixer.clipAction(clip).play();
  let previousTime = performance.now();
  return prepareGltfSceneWith(context, async () => gltf, {
    environment: gltf.scene.userData.ghEnvironment === 'outdoor' ? engine.gh.G.envOut : null,
    background: (hex) => hex ? new THREE.Color(`#${hex}`) : null,
    fog: (hex, density) => hex && density > 0 ? new THREE.FogExp2(`#${hex}`, density) : null,
    update() {
      const now = performance.now(), dt = Math.min(.1, (now - previousTime) / 1000);
      previousTime = now;
      mixer?.update(dt);
    },
    dispose() { mixer?.stopAllAction(); mixer?.uncacheRoot(gltf.scene); },
  });
}

export async function prepareGltfSceneWith({ engine, mapData, signal }, loadScene, environmentFactory = {}) {
  const scene = engine?.ctx?.botCtx?.scene;
  const camera = engine?.ctx?.gfx?.camera;
  if (!scene?.traverse || !scene?.add || !scene?.remove || !camera || typeof loadScene !== "function")
    throw Error("当前渲染器无法切换地图场景。");

  const result = await loadScene(mapData);
  const root = result?.scene || result;
  if (!root?.traverse) throw Error("地图 GLB 中没有可显示的场景。");
  if (signal?.aborted) { disposeTree(root); environmentFactory.dispose?.(); signal.throwIfAborted(); }

  const layers = engine.sceneLayers || new SceneLayers(scene).share(camera).captureMap();
  const visibility = layers.hideMap();

  const background = scene.background;
  const fog = scene.fog;
  const environment = scene.environment;
  const onBeforeRender = scene.onBeforeRender;
  const gfx = engine.ctx.gfx;
  const renderer = gfx.renderer;
  const clearColor = renderer?.getClearColor && environmentFactory.background ? renderer.getClearColor(environmentFactory.background('000000')).clone() : null;
  const clearAlpha = renderer?.getClearAlpha?.();
  const preRender = gfx.preRender;
  const onQuality = gfx.onQuality;
  const restore = () => {
    visibility.restore();
    scene.background = background;
    scene.fog = fog;
    scene.environment = environment;
    scene.onBeforeRender = onBeforeRender;
    gfx.preRender = preRender;
    gfx.onQuality = onQuality;
    if (clearColor) renderer.setClearColor(clearColor, clearAlpha);
  };
  const env = mapData?.environment || {};
  try {
    scene.add(root);
    if (environmentFactory.background) {
      const color = environmentFactory.background(env.background);
      // A Scene color forces a clear in Three's later transparent/effect pass,
      // erasing the world. Keep the background in the renderer's clear color.
      if (clearColor) { renderer.setClearColor(color, 1); scene.background = null; }
      else scene.background = color;
    }
    if (environmentFactory.fog) scene.fog = environmentFactory.fog(env.fogColor, env.fogDensity);
    scene.environment = environmentFactory.environment || null;
    // Hotel planar reflections and quality callbacks own hotel-only resources.
    gfx.preRender = null;
    gfx.onQuality = function(...args) { onQuality?.apply(this, args); visibility.enforce(); };
    scene.onBeforeRender = function(...args) { onBeforeRender?.apply(this, args); visibility.enforce(); environmentFactory.update?.(); };
  } catch (failure) {
    scene.remove(root);
    disposeTree(root);
    environmentFactory.dispose?.();
    restore();
    throw failure;
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    try {
      scene.remove(root);
      environmentFactory.dispose?.();
      disposeTree(root);
    } finally {
      restore();
    }
  };
}
