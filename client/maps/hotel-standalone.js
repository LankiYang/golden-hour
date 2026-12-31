import { attachMapScene, createSceneDisposer, parseMapScene } from './map-scene.js';
import { scopeSceneShadows } from '../scene-disposer.js';
import { hydrateBakedHotel } from './hotel-baked.js';
import { prepareStaticMap } from './static-batch.js';
import { hotelGlows, hotelMaterials, hotelSky } from './hotel-standalone-materials.js';
import { hotelReflection, hotelShafts } from './hotel-standalone-effects.js';

// A raw equirectangular map in scene.environment makes the renderer retain a
// filtering workspace for the entire lifetime of the lobby canvas. Keep the
// same conversion but let the map own both results and free scratch buffers
// as soon as the two bakes finish. Source bitmaps survive context recovery.
function hotelProbes(renderer, makeFilter, { envInTex, envOutTex, floorEnvMats, outdoorEnvMats }) {
  const owned = new Set();
  function release() {
    for (const target of owned) target.dispose();
    owned.clear();
  }
  function retain(target) {
    owned.add(target);
    // A real WebGL loss may have already disposed the target through the
    // materials in releaseLostContext before the scene calls recover().
    target.addEventListener('dispose', () => owned.delete(target));
    return target.texture;
  }
  function rebuild() {
    release();
    const generator = makeFilter(renderer);
    const previous = renderer.getRenderTarget?.(), xr = renderer.xr?.enabled;
    try {
      const indoor = retain(generator.fromEquirectangular(envInTex));
      const outdoor = retain(generator.fromEquirectangular(envOutTex));
      for (const [mat, intensity] of floorEnvMats) {
        mat.envMap = indoor;
        mat.envMapIntensity = intensity;
      }
      for (const mat of outdoorEnvMats) mat.envMap = outdoor;
      return indoor;
    } catch (error) {
      release();
      if (renderer.xr) renderer.xr.enabled = xr;
      if (renderer.getRenderTarget?.() !== previous) renderer.setRenderTarget(previous);
      throw error;
    } finally {
      generator.dispose();
      envInTex.dispose();
      envOutTex.dispose();
    }
  }
  return { rebuild, release };
}

// Render only. Movement, hit tests and destructible panes belong to the
// training simulation. No native physics, second GL context or input loop.
export async function mountStandaloneHotel({
  THREE, gfx, mapData, policy, signal, onProgress, staticShadows = true,
  makeFilter = renderer => new THREE.PMREMGenerator(renderer),
}) {
  if (mapData?.mapId !== 'hotel' || mapData.clientScene !== 'hotel')
    throw Error('酒店场景配置无效。');
  const gltf = await parseMapScene({ THREE, mapData, signal, onProgress });
  const root = new THREE.Group();
  root.name = 'hotel';
  // Capture helpers before hydration detaches them, then collect all
  // generated objects from the staging group on release or cancellation.
  const release = createSceneDisposer({ scene: root, scenes: gltf.scenes });
  let materials, planar, probes, mount, savedIntensity, disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      if (mount) {
        gfx.scene.environmentIntensity = savedIntensity;
        mount.detach();
      }
    } finally {
      try { planar?.dispose(); } finally {
        try { materials?.dispose(); } finally {
          try { probes?.release(); } finally { release(); }
        }
      }
    }
  }
  try {
    signal?.throwIfAborted();
    const meta = gltf.scene?.userData.ghHotel;
    if (!meta?.giVolume || !meta?.sun) throw Error('酒店地图缺少烘焙光照。');
    const sun = new THREE.Vector3(...meta.sun.position).sub(new THREE.Vector3(...meta.sun.target)).normalize();
    onProgress?.({ stage: 'textures' });
    // GLTFLoader treats an image decode failure as an optional null texture.
    // Every image in this version is embedded and needed by the hotel.
    const textures = await gltf.parser.getDependencies('texture');
    if (textures.some(texture => !texture?.image?.width)) throw Error('酒店贴图解码失败，请重试。');
    signal?.throwIfAborted();
    const baked = await hydrateBakedHotel(gltf, {
      scene: root, THREE, gfx, policy, signal, Ii: sun, pb: new THREE.Color(meta.sun.color),
    });
    const { hotel, envInTex, envOutTex, sharedTex } = baked;
    signal?.throwIfAborted();
    if (!envInTex || !envOutTex) throw Error('酒店室内外反射贴图缺失。');
    onProgress?.({ stage: 'lighting' });
    probes = hotelProbes(gfx.renderer, makeFilter, baked);
    const environment = probes.rebuild();
    // The original two-pass renderer separates its transparencies on layer
    // 1. Match the single-pass host without modifying its camera mask.
    root.traverse(object => { if (object.layers.mask === 2) object.layers.set(0); });
    const glows = hotelGlows(THREE, meta.glows), sky = hotelSky(THREE, sun);
    root.add(sky, glows);
    const shafts = !policy?.mobile && hotel.shafts.length ? hotelShafts(THREE, hotel.shafts, sun) : null;
    if (shafts) root.add(shafts);
    if (!policy?.mobile && meta.floorReflections)
      planar = hotelReflection(THREE, gfx, hotel, sky, meta.floorReflections);
    // Keep the hotel's dense batches compact. Their draw hooks reselect
    // visible indices per camera, including the less frequent mirror pass.
    prepareStaticMap(hotel.staticRoot, THREE, true, !policy?.mobile);
    materials = await hotelMaterials(THREE, root, meta, sharedTex, planar);
    signal?.throwIfAborted();
    scopeSceneShadows(THREE, root);

    function quality() {
      if (disposed) return;
      const detail = !policy?.mobile && (gfx.quality === 'high' || gfx.quality === 'ultra');
      planar?.quality(detail);
      if (shafts) shafts.visible = detail;
      materials.quality(detail);
      sky.material.uniforms.distant.value = detail;
      glows.visible = gfx.quality !== 'low';
      hotel.onQuality(null, gfx.quality);
      const { shadow } = hotel.sun;
      const size = policy?.mobile || gfx.quality === 'low' ? 512 : detail ? 2048 : 1024;
      if (shadow.mapSize.width !== size) {
        shadow.map?.dispose(); shadow.map = null;
        shadow.mapPass?.dispose(); shadow.mapPass = null;
        shadow.mapSize.set(size, size);
      }
      shadow.autoUpdate = !staticShadows;
      shadow.needsUpdate = true;
      gfx.renderer.shadowMap.needsUpdate = true;
    }

    onProgress?.({ stage: 'mount' });
    signal?.throwIfAborted();
    savedIntensity = gfx.scene.environmentIntensity;
    mount = attachMapScene(gfx.scene, gfx.renderer, mapData.environment, root, {
      environment, fog: () => root.fog, quality,
    });
    gfx.scene.environmentIntensity = .24;
    return {
      root, continuous: true, quality, dispose,
      recover() {
        if (disposed) return;
        gfx.scene.environment = probes.rebuild();
        quality();
      },
      frame(dt = 0) {
        if (disposed) return;
        for (const update of hotel.update) update(dt);
        planar?.render();
      },
    };
  } catch (error) {
    try { dispose(); } finally { throw error; }
  }
}
