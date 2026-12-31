// Shared GLB world pipeline. The host supplies Three and a graphics context,
// owns the renderer + frame loop, and may provide a fallback environment.
import { bindThree } from '../three-runtime.js';
import { createSceneDisposer, scopeSceneShadows } from '../scene-disposer.js';
import { createMapMaterials } from './map-materials.js';
import { prepareStaticMap } from './static-batch.js';
import { mapProfile } from './map-profiles.js';
import { createWetGround } from "./cordon-water.js";
import { downloadSceneBuffer } from './scene-download.js';

export { createSceneDisposer };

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

// GLTFLoader r180 slices the whole BIN chunk before decoding its views.
// Our map exporter writes a JSON chunk, then a single embedded BIN with
// raw images and Meshopt sources. Point these ranges into the verified
// download instead. Leave other layouts to the standard binary parser.
function embeddedMapJSON(buffer) {
  if (buffer.byteLength < 28) return;
  const header = new DataView(buffer);
  const word = offset => header.getUint32(offset, true);
  if (word(0) !== 0x46546c67 || word(4) !== 2 || word(8) !== buffer.byteLength || word(16) !== 0x4e4f534a) return;
  const length = word(12), start = 28 + length;
  if (length % 4 || start > buffer.byteLength || word(start - 4) !== 0x004e4942) return;
  const size = word(start - 8);
  if (size % 4 || start + size !== buffer.byteLength) return;
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)));
  if (!Array.isArray(json.buffers) || json.buffers.length !== 2 || !Array.isArray(json.bufferViews) ||
      !json.extensionsRequired?.includes('EXT_meshopt_compression')) return;
  const [bin, fallback] = json.buffers;
  if (bin?.uri != null || bin?.byteLength !== size || fallback?.uri != null ||
      fallback?.extensions?.EXT_meshopt_compression?.fallback !== true) return;
  for (const view of json.bufferViews) {
    if (view.extensions && Object.keys(view.extensions).some(key => key !== 'EXT_meshopt_compression')) return;
    const compressed = view.extensions?.EXT_meshopt_compression;
    if (view.buffer !== (compressed ? 1 : 0) || (compressed && compressed.buffer !== 0)) return;
    // The decompressed fallback offsets remain relative to buffer 1.
    const source = compressed ?? view;
    const offset = source.byteOffset ?? 0;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(source.byteLength) ||
        source.byteLength < 1 || offset + source.byteLength > size) throw Error('地图模型数据超出范围。');
    source.byteOffset = start + offset;
  }
  bin.byteLength = buffer.byteLength;
  return json;
}

// GLTFLoader r180 revokes embedded image URLs only on success. Track each
// parse separately so cancelling one map never tears down another loader's
// requests, caller-supplied blob URLs or reusable HTTP cache entries.
function sceneImages(THREE) {
  const manager = new THREE.LoadingManager();
  const pending = new Set(), borrowed = new Set();
  let stopped = false, sources, definitions;
  const temporary = url => url.startsWith('blob:') && !borrowed.has(url);
  const forget = url => {
    // ImageBitmapLoader caches the promise, then the bitmap after decode.
    // Neither is reusable once this one-off URL has been revoked.
    THREE.Cache.remove('image-bitmap:' + url);
    THREE.Cache.remove('image:' + url);
  };
  function revoke(url) {
    if (pending.delete(url)) URL.revokeObjectURL(url);
  }
  manager.setURLModifier(url => {
    if (temporary(url)) pending.add(url);
    if (stopped) {
      revoke(url);
      throw new DOMException('Map load cancelled', 'AbortError');
    }
    return url;
  });
  manager.onError = revoke;
  manager.onProgress = url => {
    pending.delete(url);
    if (temporary(url)) forget(url);
  };
  return {
    manager,
    track(parser) {
      sources = parser.sourceCache;
      definitions = parser.json.images ?? [];
      for (const image of definitions) if (image.uri) borrowed.add(image.uri);
      for (const buffer of parser.json.buffers ?? []) if (buffer.uri) borrowed.add(buffer.uri);
    },
    cancel() {
      stopped = true;
      manager.abort();
      for (const url of pending) { revoke(url); forget(url); }
      // There is no scene to dispose on failure. The parser tracks one
      // promise per image, even for multiple samplers and late decodes.
      for (const [index, source] of Object.entries(sources ?? {})) {
        if (THREE.Cache.enabled && definitions[index]?.uri) continue;
        source.then(texture => texture.image?.close?.()).catch(() => {});
      }
    },
  };
}

// Meshopt's default async decoder runs WASM in microtasks. Yield between
// buffer views so a large map cannot monopolize the entire loading screen.
async function decodeScene(THREE, GLTFLoader, decoder, buffer, path, signal, onProgress) {
  signal?.throwIfAborted();
  const images = sceneImages(THREE);
  const loader = new GLTFLoader(images.manager);
  const json = embeddedMapJSON(buffer);
  let total = 0, decoded = 0, last = -1, sliceStart = 0;
  let queue = Promise.resolve();
  loader.register(parser => {
    images.track(parser);
    for (const view of parser.json.bufferViews || []) {
      const ext = view.extensions?.EXT_meshopt_compression;
      if (ext) total += ext.count * ext.byteStride;
    }
    return {
      name: 'mapDecodeProgress',
      beforeRoot() {
        signal?.throwIfAborted();
        // r180 clears its dependency cache just before calling beforeRoot.
        // Only this parser borrows the original file. Each decoded view
        // still gets its own buffer and can outlive the parser.
        if (json) parser.cache.add('buffer:0', Promise.resolve(buffer));
      },
    };
  });
  loader.setMeshoptDecoder({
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
        signal?.throwIfAborted();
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
  // A bitmap can still be decoding after the last geometry callback. Do
  // not hold the next room's mount behind an uncancellable browser decode.
  let abort;
  try {
    const parsing = loader.parseAsync(json ?? buffer, path);
    if (!signal) return await parsing;
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    });
    return await Promise.race([parsing, cancelled]);
  } catch (failure) {
    images.cancel();
    throw failure;
  } finally { if (abort) signal.removeEventListener('abort', abort); }
}

// Both ordinary glTF maps and authored material pipelines consume the same
// verified bytes. The caller owns the resulting glTF, including on cancellation.
export async function parseMapScene({ THREE, mapData, signal, onProgress }) {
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
  return decodeScene(THREE, GLTFLoader, MeshoptDecoder, buffer, new URL('.', url).href, signal, onProgress);
}

export async function loadMapScene({ THREE, gfx, mapData, signal, onProgress, policy,
  fallbackEnvironment, beforeWorld, hostShadowType, staticShadows = false }) {
  // Keep the scene graph alive without retaining the GLB parser and its
  // source buffers through the render and disposal callbacks.
  const { scene: root, scenes, animations } = await parseMapScene({ THREE, mapData, signal, onProgress });
  const disposeScene = createSceneDisposer({ scene: root, scenes });
  let wetGround, mixer, lighting, disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try {
      try { wetGround?.dispose(); } finally { lighting?.dispose(); }
    } finally {
      try { mixer?.stopAllAction(); mixer?.uncacheRoot(root); }
      finally { disposeScene(); }
    }
  };
  try {
    if (!root?.traverse) throw Error('地图 GLB 中没有可显示的场景。');
    signal?.throwIfAborted();
    const profile = mapProfile(mapData.mapId, mapData.version);
    if (profile.tileYaw) {
      // This bundle kept the source renderer's tile coordinates. Its collision,
      // spawn points and added scenery already use the game's coordinate frame.
      const sourceTiles = root.children.filter(node => /^(?:fence_)?tile_/.test(node.name));
      const sourceFrame = new THREE.Group();
      sourceFrame.name = mapData.mapId + '-source-render-frame';
      sourceFrame.rotation.y = profile.tileYaw;
      sourceFrame.add(...sourceTiles);
      root.add(sourceFrame);
    }
    onProgress?.({ stage: 'textures' });
    if (policy?.mobile)
      await limitSceneTextures(root, policy.textureLimit || 512, globalThis.createImageBitmap, signal);
    const hemisphere = root.userData.ghHemisphere ?? profile.hemisphere;
    if (profile.sun) {
      root.traverse(node => {
        if (node.isDirectionalLight) {
          node.color.setHex(profile.sun.color);
          node.intensity = profile.sun.intensity;
        }
      });
    }
    for (const [x, z, color] of profile.lights ?? []) {
      const light = new THREE.PointLight(color, 48, 13);
      light.position.set(x, 4.5, z);
      root.add(light);
    }
    if (hemisphere) root.add(new THREE.HemisphereLight(new THREE.Color(...hemisphere.sky),
      new THREE.Color(...hemisphere.ground), profile.hemisphere?.intensity ?? hemisphere.intensity));
    const paddedMapGeos = new WeakSet();
    const materials = createMapMaterials(THREE, gfx, policy);
    root.traverse(object => {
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
    mixer = animations.length ? new THREE.AnimationMixer(root) : null;
    for (const clip of animations) mixer.clipAction(clip).play();
    onProgress?.({ stage: 'lighting' });
    staticShadows = staticShadows && !mixer;
    lighting = createMapLighting(root, gfx, THREE, { policy, staticShadows, beforeWorld, hostShadowType });
    // A reflection and the main view visit the same large batches from
    // different angles. Trim each draw range without streaming indices twice.
    if (!mixer) prepareStaticMap(root, THREE, profile.trimBatches, !policy?.mobile && !profile.wetGround);
    scopeSceneShadows(THREE, root);
    if (profile.wetGround) wetGround = createWetGround(THREE, root, gfx, policy);
    const shadows = lighting?.quality || (() => configureShadows(root, gfx, policy, staticShadows));
    onProgress?.({ stage: 'mount' });
    signal?.throwIfAborted();
    return {
      root,
      get continuous() { return !!(mixer || wetGround?.active); },
      get environment() {
        return lighting?.environment || (root.userData.ghEnvironment === 'outdoor' ? fallbackEnvironment?.() : null);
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
    root: world.root,
    get continuous() { return world.continuous; },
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
