// Shared GLB world pipeline. The host supplies Three and a graphics context,
// owns the renderer + frame loop, and may provide a fallback environment.
import { bindThree } from '../three-runtime.js';
import { createMapMaterials } from './map-materials.js';
import { prepareStaticMap } from './static-batch.js';
import { mapProfile } from './map-profiles.js';
import { createWetGround } from "./cordon-water.js";
import { downloadSceneBuffer } from './scene-download.js';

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

// Capture original assets before adapters replace materials, then also collect
// runtime additions on release. Alternate GLTF scenes can share these assets.
export function createSceneDisposer(result) {
  const roots = new Set([...(result?.scenes || []), result?.scene || result].filter(root => root?.traverse));
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const extras = new Set();
  const textureValues = value => {
    if (value?.isTexture) textures.add(value);
    else if (Array.isArray(value)) for (const entry of value) textureValues(entry);
  };
  const capture = () => {
    for (const root of roots) root.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!material) continue;
        materials.add(material);
        for (const value of Object.values(material)) textureValues(value);
        for (const uniform of Object.values(material.uniforms || {})) textureValues(uniform?.value);
      }
      if (object.shadow) extras.add(object.shadow);
      if (object.skeleton) extras.add(object.skeleton);
      if (object.isInstancedMesh) extras.add(object);
    });
  };
  capture();
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    capture();
    const images = new Set(), failures = [];
    // Read the current image: mobile texture limiting may have closed and
    // replaced the original ImageBitmap since the first asset capture.
    for (const texture of textures) if (texture.source?.data?.close) images.add(texture.source.data);
    for (const resource of [...extras, ...textures, ...materials, ...geometries]) {
      try { resource.dispose?.(); } catch (failure) { failures.push(failure); }
    }
    for (const image of images) { try { image.close(); } catch (failure) { failures.push(failure); } }
    for (const resources of [roots, extras, textures, materials, geometries]) resources.clear();
    if (failures.length) throw new AggregateError(failures, '地图资源释放失败。');
  };
}

// A static viewer can cache per-light shadow maps. Game sessions also
// contain moving players and effects, so keep their shadow cadence intact.
function configureShadows(root, gfx, policy, staticShadows) {
  const size = policy?.mobile || gfx.quality === 'low' ? 512 : 1024;
  let changed = false;
  root.traverse(light => {
    if (!light.shadow || !light.castShadow) return;
    const shadow = light.shadow;
    if (shadow.mapSize.width !== size) {
      shadow.map?.dispose(); shadow.map = null;
      shadow.mapPass?.dispose(); shadow.mapPass = null;
      shadow.mapSize.set(size, size);
    }
    if (root.userData.ghLighting) {
      shadow.bias = size === 512 ? -.00065 : -.00045;
      shadow.normalBias = size === 512 ? .1 : .08;
    }
    shadow.autoUpdate = !staticShadows;
    shadow.needsUpdate = true;
    changed = true;
  });
  if (changed) gfx.renderer.shadowMap.needsUpdate = true;
}

export function createMapLighting(root, gfx, THREE, { policy, staticShadows, beforeWorld, hostShadowType } = {}) {
  const spec = root.userData.ghLighting;
  if (!spec) return null;
  const { scene, vmScene: view } = gfx;
  const sky = root.getObjectByName(spec.sky), sun = root.getObjectByName(spec.sun);
  if (!sky?.material?.map || !sun?.isDirectionalLight) throw Error('地图天空或太阳光资产缺失。');
  const saved = { intensity: scene.environmentIntensity, viewEnvironment: view?.environment,
    viewIntensity: view?.environmentIntensity, shadowType: gfx.renderer.shadowMap.type };
  let target = null, disposed = false;
  const rebuild = () => {
    const source = sky.material.map.clone();
    source.mapping = THREE.EquirectangularReflectionMapping;
    const generator = new THREE.PMREMGenerator(gfx.renderer);
    try {
      const next = generator.fromEquirectangular(source);
      target?.dispose(); target = next;
    } finally { generator.dispose(); source.dispose(); }
  };
  rebuild();
  const beforeRender = () => {
    if (disposed) return;
    scene.environment = target.texture;
    scene.environmentIntensity = spec.environmentIntensity;
    if (view) {
      view.environment = target.texture;
      view.environmentIntensity = spec.viewIntensity;
    }
    if (!sky.position.equals(gfx.camera.position)) {
      sky.position.copy(gfx.camera.position);
      sky.updateMatrixWorld();
    }
    beforeWorld?.();
  };
  const quality = () => {
    if (spec.filteredShadows) gfx.renderer.shadowMap.type = THREE.PCFShadowMap;
    configureShadows(root, gfx, policy, staticShadows);
  };
  return {
    get environment() { return target.texture; },
    beforeRender, quality,
    recover() {
      if (disposed) return;
      // A host may first restore its own environment on context recovery.
      if (scene.environment !== target.texture) saved.intensity = scene.environmentIntensity;
      if (view && view.environment !== target.texture) {
        saved.viewEnvironment = view.environment; saved.viewIntensity = view.environmentIntensity;
      }
      rebuild(); beforeRender(); quality();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.environmentIntensity = saved.intensity;
      if (view) {
        view.environment = saved.viewEnvironment; view.environmentIntensity = saved.viewIntensity;
      }
      gfx.renderer.shadowMap.type = hostShadowType?.() ?? saved.shadowType;
      gfx.renderer.shadowMap.needsUpdate = true;
      target.dispose();
    },
  };
}

// Meshopt's default async decoder runs WASM in microtasks. Yield between
// buffer views so a large map cannot monopolize the entire loading screen.
function sceneLoader(GLTFLoader, decoder, signal, onProgress) {
  const loader = new GLTFLoader();
  let total = 0, decoded = 0, last = -1, sliceStart = 0;
  let queue = Promise.resolve();
  loader.register(parser => {
    for (const view of parser.json.bufferViews || []) {
      const ext = view.extensions?.EXT_meshopt_compression;
      if (ext) total += ext.count * ext.byteStride;
    }
    return { name: 'mapDecodeProgress' };
  });
  return loader.setMeshoptDecoder({
    ...decoder,
    decodeGltfBufferAsync(count, stride, ...args) {
      queue = queue.then(async () => {
        if (!sliceStart) sliceStart = performance.now();
        if (performance.now() - sliceStart >= 8) {
          if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
          else await new Promise(resolve => setTimeout(resolve, 0));
          sliceStart = performance.now();
        }
        signal?.throwIfAborted();
        const bytes = await decoder.decodeGltfBufferAsync(count, stride, ...args);
        decoded += count * stride;
        const step = total ? Math.min(7, Math.floor(decoded * 7 / total)) : 0;
        if (step !== last) {
          last = step;
          onProgress?.({ stage: 'geometry', ratio: step / 7,
            detail: '已解码 ' + (decoded / 1048576).toFixed(1) + ' MB' });
        }
        return bytes;
      });
      return queue;
    },
  });
}

export async function loadMapScene({ THREE, gfx, mapData, signal, onProgress, policy,
  fallbackEnvironment, beforeWorld, hostShadowType, staticShadows = false }) {
  signal?.throwIfAborted();
  const expected = `assets/maps/${mapData?.mapId}/${mapData?.version}/scene.glb`;
  if (mapData?.sceneAsset !== expected) throw Error("地图场景资源路径与版本不匹配。");
  bindThree(THREE);
  const modules = Promise.all([
    import('../vendor/gltf-loader.js'),
    import('../vendor/meshopt-decoder.js'),
  ]);
  const url = new URL(mapData.sceneAsset, assetBase);
  const fetchVerified = async cache => {
    onProgress?.({ stage: 'download', loaded: 0, total: mapData.sceneBytes });
    const buf = await downloadSceneBuffer(url, mapData.sceneBytes, signal,
      (loaded, total) => onProgress?.({ stage: 'download', loaded, total }), { cache });
    onProgress?.({ stage: 'verify' });
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), byte => byte.toString(16).padStart(2, '0')).join('');
    if (buf.byteLength !== mapData.sceneBytes || digest !== mapData.sceneSHA256)
      throw Error('地图模型与服务器版本不一致，请刷新页面更新资源。');
    return buf;
  };
  const verified = fetchVerified('force-cache').catch(err => {
    if (signal?.aborted || err?.name === 'AbortError' || !/不一致|下载不完整/.test(err?.message || '')) throw err;
    return fetchVerified('reload');
  });
  const [buffer, [{ GLTFLoader }, { MeshoptDecoder }]] = await Promise.all([verified, modules]);
  signal?.throwIfAborted();
  onProgress?.({ stage: 'parse' });
  const loader = sceneLoader(GLTFLoader, MeshoptDecoder, signal, onProgress);
  const gltf = await loader.parseAsync(buffer, new URL('.', url).href);
  const disposeScene = createSceneDisposer(gltf);
  let wetGround, mixer, lighting, disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try {
      try { wetGround?.dispose(); } finally { lighting?.dispose(); }
    } finally {
      try { mixer?.stopAllAction(); mixer?.uncacheRoot(gltf.scene); }
      finally { disposeScene(); }
    }
  };
  try {
    if (!gltf.scene?.traverse) throw Error('地图 GLB 中没有可显示的场景。');
    signal?.throwIfAborted();
    const profile = mapProfile(mapData.mapId, mapData.version);
    if (profile.tileYaw) {
      // This bundle kept the source renderer's tile coordinates. Its collision,
      // spawn points and added scenery already use the game's coordinate frame.
      const sourceTiles = gltf.scene.children.filter(node => /^(?:fence_)?tile_/.test(node.name));
      const sourceFrame = new THREE.Group();
      sourceFrame.name = mapData.mapId + '-source-render-frame';
      sourceFrame.rotation.y = profile.tileYaw;
      sourceFrame.add(...sourceTiles);
      gltf.scene.add(sourceFrame);
    }
    onProgress?.({ stage: 'textures' });
    if (policy?.mobile)
      await limitSceneTextures(gltf.scene, policy.textureLimit || 512, globalThis.createImageBitmap, signal);
    const hemisphere = gltf.scene.userData.ghHemisphere ?? profile.hemisphere;
    if (profile.sun) {
      gltf.scene.traverse(node => {
        if (node.isDirectionalLight) {
          node.color.setHex(profile.sun.color);
          node.intensity = profile.sun.intensity;
        }
      });
    }
    for (const [x, z, color] of profile.lights ?? []) {
      const light = new THREE.PointLight(color, 48, 13);
      light.position.set(x, 4.5, z);
      gltf.scene.add(light);
    }
    if (hemisphere) gltf.scene.add(new THREE.HemisphereLight(new THREE.Color(...hemisphere.sky),
      new THREE.Color(...hemisphere.ground), profile.hemisphere?.intensity ?? hemisphere.intensity));
    const paddedMapGeos = new WeakSet();
    const materials = createMapMaterials(THREE, gfx, policy);
    gltf.scene.traverse(object => {
      Object.assign(object, object.userData.ghRender || {});
      if (object.isInstancedMesh) {
        if (object.geometry?.attributes?.position) {
          if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
          if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
        }
        object.computeBoundingSphere?.();
        object.frustumCulled = false;
      } else if (object.isSkinnedMesh) {
        object.frustumCulled = false;
      } else if (object.isMesh && object.geometry?.attributes?.position) {
        const geo = object.geometry;
        if (!geo.boundingSphere || !Number.isFinite(geo.boundingSphere.radius) || geo.boundingSphere.radius <= 0) {
          geo.computeBoundingBox();
          geo.computeBoundingSphere();
        }
        if (geo.boundingSphere && !paddedMapGeos.has(geo)) {
          paddedMapGeos.add(geo);
          const maxScale = Math.max(Math.abs(object.scale?.x || 1), Math.abs(object.scale?.y || 1), Math.abs(object.scale?.z || 1), 1e-3);
          const r = geo.boundingSphere.radius;
          geo.boundingSphere.radius = Math.max(r * 1.12, r + 0.30 / maxScale);
        }
      }
      materials.apply(object);
      if (object.isLight && object.userData.ghLight) {
        if (Number.isFinite(object.userData.ghLight.decay)) object.decay = object.userData.ghLight.decay;
        if (object.shadow) {
          Object.assign(object.shadow, object.userData.ghLight.shadow);
          if (object.userData.ghLight.shadowCamera) {
            Object.assign(object.shadow.camera, object.userData.ghLight.shadowCamera);
            object.shadow.camera.updateProjectionMatrix();
          }
        }
      }
    });
    mixer = gltf.animations.length ? new THREE.AnimationMixer(gltf.scene) : null;
    for (const clip of gltf.animations) mixer.clipAction(clip).play();
    onProgress?.({ stage: 'lighting' });
    staticShadows = staticShadows && !mixer;
    lighting = createMapLighting(gltf.scene, gfx, THREE, { policy, staticShadows, beforeWorld, hostShadowType });
    if (!mixer) prepareStaticMap(gltf.scene, THREE, profile.trimBatches, !policy?.mobile);
    if (profile.wetGround) wetGround = createWetGround(THREE, gltf.scene, gfx);
    const shadows = lighting?.quality || (() => configureShadows(gltf.scene, gfx, policy, staticShadows));
    onProgress?.({ stage: 'mount' });
    signal?.throwIfAborted();
    return {
      root: gltf.scene,
      continuous: !!(mixer || wetGround),
      get environment() {
        return lighting?.environment || (gltf.scene.userData.ghEnvironment === 'outdoor' ? fallbackEnvironment?.() : null);
      },
      background: hex => hex ? new THREE.Color('#' + hex) : null,
      fog: (hex, density) => hex && density > 0 ? new THREE.FogExp2('#' + hex, density) : null,
      beforeRender: lighting?.beforeRender,
      preRender: wetGround?.render,
      quality() { materials.quality(); shadows(); wetGround?.quality(); },
      recover() { if (lighting) lighting.recover(); else shadows(); },
      update(dt) { mixer?.update(dt); },
      dispose,
    };
  } catch (failure) {
    try { dispose(); } finally { throw failure; }
  }
}

// Mount transaction shared by both hosts. Capture color, fog and IBL before
// the first mutation, including the renderer clear used by multipass hosts.
export function attachMapScene(scene, renderer, env = {}, root, world) {
  const background = scene.background, fog = scene.fog;
  let environment = scene.environment;
  const getClear = () => renderer?.getClearColor && world.background
    ? renderer.getClearColor(world.background('000000')).clone() : null;
  const clearColor = getClear(), clearAlpha = renderer?.getClearAlpha?.();
  const restore = () => {
    scene.background = background;
    scene.fog = fog;
    scene.environment = environment;
    if (clearColor) renderer.setClearColor(clearColor, clearAlpha);
  };
  try {
    scene.add(root);
    if (world.background) {
      const color = world.background(env.background);
      // A Scene color would erase the world in later transparent passes.
      if (clearColor && color != null) { renderer.setClearColor(color, 1); scene.background = null; }
      else scene.background = color;
    }
    if (world.fog) scene.fog = world.fog(env.fogColor, env.fogDensity);
    scene.environment = world.environment || null;
    world.quality?.();
  } catch (error) {
    try { scene.remove(root); } finally { restore(); }
    throw error;
  }
  let disposed = false;
  return {
    // During a context rebuild the host may need its own scene visible to
    // regenerate an environment texture. Keep that new handle for detach.
    suspend() {
      const active = { background: scene.background, fog: scene.fog, visible: root.visible,
        clearColor: getClear(), clearAlpha: renderer?.getClearAlpha?.() };
      root.visible = false;
      restore();
      return () => {
        if (disposed) return;
        root.visible = active.visible;
        scene.background = active.background; scene.fog = active.fog;
        scene.environment = world.environment || null;
        if (active.clearColor) renderer.setClearColor(active.clearColor, active.clearAlpha);
      };
    },
    recoverHost() {
      environment = scene.environment;
      if (!disposed) world.recover?.();
    },
    detach() {
      if (disposed) return;
      disposed = true;
      try { scene.remove(root); } finally { restore(); }
    },
  };
}

export async function mountMapScene(options) {
  const { gfx, mapData, signal } = options;
  const world = await loadMapScene({ staticShadows: true, ...options });
  let mount, disposed = false;
  try {
    signal?.throwIfAborted();
    mount = attachMapScene(gfx.scene, gfx.renderer, mapData.environment, world.root, world);
  } catch (failure) {
    try { world.dispose(); } finally { throw failure; }
  }
  return {
    root: world.root, continuous: world.continuous,
    frame(dt = 0) {
      if (disposed) return;
      world.update(dt);
      world.beforeRender?.();
      world.preRender?.();
    },
    quality() { if (!disposed) world.quality(); },
    recover() { if (!disposed) world.recover(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      try { mount.detach(); } finally { world.dispose(); }
    },
  };
}
