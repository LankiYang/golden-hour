export function prepareStaticMap(root, THREE, trim, compact) {
  // Source maps share one opaque batch per material across many streets.
  // Skip ranges outside each camera while preserving original index order.
  const trimBatches = trim || root.userData.ghLighting;
  const shared = new WeakSet(), seen = new WeakSet();
  if (trimBatches && compact) root.traverse(({ geometry }) => {
    if (!geometry?.index) return;
    if (seen.has(geometry.index)) shared.add(geometry.index);
    seen.add(geometry.index);
  });
  const skyName = root.userData.ghLighting?.sky;
  root.updateMatrixWorld(true);
  root.traverse(object => {
    if (object.name !== skyName) {
      object.matrixAutoUpdate = false;
      if (trimBatches) trimStaticBatch(object, THREE, compact && !shared.has(object.geometry?.index));
    }
  });
}

// Static material batches can span multiple streets. Keep boxes in mesh space
// (including normalized GLTF coordinates), and retain the original draw order.
export function trimStaticBatch(mesh, THREE, compact = false) {
  if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || !mesh.frustumCulled ||
      mesh.morphTargetInfluences || Array.isArray(mesh.material) || mesh.material.transparent ||
      mesh.material.isShaderMaterial || mesh.material.displacementMap ||
      mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      mesh.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return;
  const g = mesh.geometry, pos = g.attributes.position, index = g.index;
  // A compact index buffer is useful only for large, unshared batches.
  compact = compact && index?.count >= 3 * 1024 && index.array &&
    mesh.onBeforeShadow === THREE.Object3D.prototype.onBeforeShadow;
  const block = 3 * (compact ? 32 : 128);
  if (!pos || !index || index.count < block * 4 || g.groups.length ||
      g.drawRange.start !== 0 || g.drawRange.count < index.count) return;
  const boxes = [], point = new THREE.Vector3();
  for (let start = 0; start < index.count; start += block) {
    const box = new THREE.Box3();
    const end = Math.min(start + block, index.count);
    for (let i = start; i < end; i++) {
      box.expandByPoint(point.fromBufferAttribute(pos, index.getX(i)));
    }
    boxes.push(box.expandByScalar(1e-4));
  }
  const clip = new THREE.Matrix4(), previous = new THREE.Matrix4(), planes = new THREE.Frustum();
  const full = g.drawRange.count;
  const original = index.array;
  const visible = compact ? new Uint8Array(boxes.length) : null;
  let packed, packedCount = 0, uploaded = false;
  const restoreIndices = () => {
    index.array = original;
    if (uploaded) {
      index.clearUpdateRanges();
      index.needsUpdate = true;
      uploaded = false;
    }
  };
  if (compact) {
    index.setUsage(THREE.DynamicDrawUsage);
    mesh.onBeforeShadow = restoreIndices;
  }
  let coordinateSystem, reversedDepth, start = -1, count, usePacked;
  function select(camera) {
    previous.copy(clip);
    coordinateSystem = camera.coordinateSystem;
    reversedDepth = camera.reversedDepth;
    planes.setFromProjectionMatrix(clip, coordinateSystem, reversedDepth);
    let first = 0, last = boxes.length - 1;
    while (first <= last && !planes.intersectsBox(boxes[first])) first++;
    while (last > first && !planes.intersectsBox(boxes[last])) last--;
    start = first * block;
    count = first > last ? 0 : Math.min(index.count, (last + 1) * block) - start;
    usePacked = false;
    if (!compact || count < 1024 * 3) return;

    let changed = false, skipped = 0;
    for (let i = 0; i < boxes.length; i++) {
      const keep = i >= first && i <= last && planes.intersectsBox(boxes[i]) ? 1 : 0;
      if (!keep && i > first && i < last) skipped += block;
      if (visible[i] !== keep) { visible[i] = keep; changed = true; }
    }
    // Avoid streaming an index buffer to save only a few triangles.
    if (skipped < Math.max(256 * 3, count / 8)) return;
    usePacked = true;
    if (!changed && packed) return;
    packed ??= new original.constructor(original.length);
    packedCount = 0;
    for (let i = first; i <= last; i++) {
      if (!visible[i]) continue;
      const from = i * block, end = Math.min(from + block, original.length);
      for (let j = from; j < end; j++) packed[packedCount++] = original[j];
    }
    uploaded = false;
  }
  function draw(renderer, scene, camera) {
    // Compare the complete local-to-clip matrix, including the object transform.
    // Even a subpixel camera change must be checked against the frustum.
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.matrixWorld);
    if (start < 0 || coordinateSystem !== camera.coordinateSystem || reversedDepth !== camera.reversedDepth ||
        !previous.equals(clip)) select(camera);
    if (usePacked) {
      // Always bind the selected CPU array, even on a cache hit. After WebGL
      // context recovery Three recreates the GPU buffer from this array.
      index.array = packed;
      if (!uploaded) {
        index.clearUpdateRanges();
        index.addUpdateRange(0, packedCount);
        index.needsUpdate = true;
        uploaded = true;
      }
      g.setDrawRange(0, packedCount);
    } else {
      if (uploaded) restoreIndices();
      g.setDrawRange(start, count);
    }
  }
  // World raycasts always see original indices. A shadow pass restores the
  // full GPU buffer, including off-screen casters, before rendering depth.
  function finish() {
    if (compact) index.array = original;
    g.setDrawRange(0, full);
  }
  mesh.onBeforeRender = draw;
  mesh.onAfterRender = finish;

  // A caller can keep the detached root for inspection. Do not let its hooks
  // retain the scratch index array and all per-block bounds after disposal.
  function release(event) {
    // Context loss invalidates the GPU index copy, not these CPU bounds.
    if (event.gpuOnly) {
      finish();
      uploaded = false;
      return;
    }
    g.removeEventListener('dispose', release);
    finish();
    if (mesh.onBeforeRender === draw) delete mesh.onBeforeRender;
    if (mesh.onAfterRender === finish) delete mesh.onAfterRender;
    if (mesh.onBeforeShadow === restoreIndices) delete mesh.onBeforeShadow;
  }
  g.addEventListener('dispose', release);
}
