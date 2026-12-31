// MeshStandardMaterial does not expose samplers injected in onBeforeCompile.
// Their owners keep CPU data alive and explicitly list borrowed GPU textures.
export const shaderTextures = Symbol('shaderTextures');

// The renderer's default depth material lives as long as the lobby canvas.
// Own both opaque variants here so neither the last sampler nor a depth
// program used only by plain metal/ceiling casters survives a map change.
// Alpha-tested, clipped and displaced materials already get dedicated variants.
const ownedDepth = new WeakSet();
export function scopeSceneShadows(THREE, root) {
  const passes = new Map();
  root.traverse(node => {
    const m = node.material;
    if (!node.isMesh || node.customDepthMaterial || !m || Array.isArray(m) ||
        (!m.map && !node.castShadow) || m.alphaTest > 0 ||
        m.alphaToCoverage || m.displacementMap || m.clipShadows) return;
    const textured = !!m.map;
    let depth = passes.get(textured);
    if (!depth) {
      depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      ownedDepth.add(depth);
      passes.set(textured, depth);
    }
    node.customDepthMaterial = depth;
  });
}

// Inspect only references held by the scene. Geometry and texture data
// can be shared by a map, a weapon preview and several first-person rigs.
function collect(roots, { geometries, materials, textures, extras }) {
  // A material can acquire new maps and uniforms during scene hydration.
  // Revisit even detached materials on the final pass. The ownership sets
  // still deduplicate disposals across passes and alternate GLTF scenes.
  const scanned = new Set();
  const textureValues = value => {
    if (value?.isTexture) textures.add(value);
    else if (Array.isArray(value)) for (const entry of value) textureValues(entry);
  };
  function materialRefs(material) {
    if (!material || scanned.has(material)) return;
    scanned.add(material);
    materials.add(material);
    for (const value of Object.values(material)) textureValues(value);
    for (const uniform of Object.values(material.uniforms || {})) textureValues(uniform?.value);
  }
  function visit(object) {
    if (object.geometry) geometries.add(object.geometry);
    if (Array.isArray(object.material)) object.material.forEach(materialRefs);
    else materialRefs(object.material);
    if (ownedDepth.has(object.customDepthMaterial)) materialRefs(object.customDepthMaterial);
    if (object.shadow) extras.add(object.shadow);
    if (object.skeleton) extras.add(object.skeleton);
    if (object.isInstancedMesh) extras.add(object);
  }
  for (const material of materials) materialRefs(material);
  for (const root of roots) {
    if (root?.isMaterial) materialRefs(root);
    else if (root?.isBufferGeometry) geometries.add(root);
    else if (root?.isTexture) textures.add(root);
    else root?.traverse?.(visit);
  }
}

// Three rebuilds the renderer caches on restoration. Detach old GPU dispose
// handlers *during* loss, while the old context can no longer delete objects.
// Do not close bitmaps, destroy skeletons or discard CPU-side culling data.
export function releaseLostContext(...roots) {
  const geometries = new Set(), materials = new Set(), textures = new Set(), extras = new Set();
  collect(roots, { geometries, materials, textures, extras });
  const targets = new Set();
  for (const root of roots) {
    if (root?.isRenderTarget) targets.add(root);
    if (root?.background?.isTexture) textures.add(root.background);
    if (root?.environment?.isTexture) textures.add(root.environment);
  }
  for (const item of extras) {
    for (const key of ['map', 'mapPass']) {
      if (!item[key]?.isRenderTarget) continue;
      targets.add(item[key]);
      item[key] = null;
      item.needsUpdate = true;
    }
    if (item.boneTexture) textures.add(item.boneTexture);
    if (item.isInstancedMesh) item.dispatchEvent({ type: 'dispose', gpuOnly: true });
  }
  for (const material of materials) {
    for (const texture of material[shaderTextures] ?? []) textures.add(texture);
  }
  for (const texture of textures) {
    if (texture.renderTarget) targets.add(texture.renderTarget);
    else texture.dispose();
  }
  for (const target of targets) target.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispatchEvent({ type: 'dispose', gpuOnly: true });
}

// Capture original assets before adapters replace materials, then also collect
// runtime additions on release. Alternate GLTF scenes can share these assets.
export function createSceneDisposer(result) {
  const roots = new Set([...(result?.scenes || []), result?.scene || result].filter(root => root?.traverse));
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const extras = new Set();
  const capture = () => collect(roots, { geometries, materials, textures, extras });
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
