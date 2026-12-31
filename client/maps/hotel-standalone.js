import { attachMapScene, createSceneDisposer, parseMapScene } from './map-scene.js';
import { scopeSceneShadows } from '../scene-disposer.js';
import { hydrateBakedHotel } from './hotel-baked.js';
import { prepareStaticMap } from './static-batch.js';
import { hotelGlows, hotelMaterials, hotelSky } from './hotel-standalone-materials.js';

// Render only. Movement, hit tests and destructible panes belong to the
// training simulation. No native physics, second GL context or input loop.
export async function mountStandaloneHotel({
  THREE, gfx, mapData, policy, signal, onProgress, staticShadows = true,
}) {
  if (mapData?.mapId !== 'hotel' || mapData.clientScene !== 'hotel')
    throw Error('酒店场景配置无效。');
  const gltf = await parseMapScene({ THREE, mapData, signal, onProgress });
  const root = new THREE.Group();
  root.name = 'hotel';
  // Capture helpers before hydration detaches them, then collect all
  // generated objects from the staging group on release or cancellation.
  const release = createSceneDisposer({ scene: root, scenes: gltf.scenes });
  let materials, mount, savedIntensity, disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      if (mount) {
        gfx.scene.environmentIntensity = savedIntensity;
        mount.detach();
      }
    } finally {
      try { materials?.dispose(); } finally { release(); }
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
    const { hotel, envInTex, envOutTex, floorEnvMats, outdoorEnvMats, sharedTex } =
      await hydrateBakedHotel(gltf, { scene: root, THREE, gfx, policy, signal, Ii: sun, pb: new THREE.Color(meta.sun.color) });
    signal?.throwIfAborted();
    if (!envInTex || !envOutTex) throw Error('酒店室内外反射贴图缺失。');
    onProgress?.({ stage: 'lighting' });
    // Keep animated props and the city outside the static batch optimizer.
    prepareStaticMap(hotel.staticRoot, THREE, true, !policy?.mobile);
    materials = await hotelMaterials(THREE, root, meta, sharedTex);
    signal?.throwIfAborted();

    // Three filters these baked probes on first use, including after a
    // context restore. The native host also has a second, planar pass.
    for (const [mat, intensity] of floorEnvMats) {
      mat.envMap = envInTex;
      mat.envMapIntensity = intensity;
    }
    for (const mat of outdoorEnvMats) mat.envMap = envOutTex;
    // The original two-pass renderer separates its transparencies on layer
    // 1. Match the single-pass host without modifying its camera mask.
    root.traverse(object => { if (object.layers.mask === 2) object.layers.set(0); });
    const glows = hotelGlows(THREE, meta.glows), sky = hotelSky(THREE, sun);
    root.add(sky, glows);
    scopeSceneShadows(THREE, root);

    function quality() {
      if (disposed) return;
      const detail = !policy?.mobile && (gfx.quality === 'high' || gfx.quality === 'ultra');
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
      environment: envInTex, fog: () => root.fog, quality,
    });
    gfx.scene.environmentIntensity = .24;
    return {
      root, continuous: true, quality, recover: quality, dispose,
      frame(dt = 0) {
        if (disposed) return;
        for (const update of hotel.update) update(dt);
      },
    };
  } catch (error) {
    try { dispose(); } finally { throw error; }
  }
}
