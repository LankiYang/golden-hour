import { BufferAttribute } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import { compressGlb } from './compress-glb.mjs';

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};

// Keep the facial features and joint weights from the medium model even at crowd distances.
export async function crowdModel(bytes) {
  await MeshoptSimplifier.ready;
  const { scene } = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(Uint8Array.from(bytes).buffer, '');
  let tris = 0;
  scene.traverse((part) => {
    if (!part.isSkinnedMesh) return;
    const g = part.geometry;
    const ratio = { eye: 0.6, bone: 0.28, skin: 0.29, hair: 0.16 }[part.name] ?? 0.125;
    // Weight paint and normals to keep cuffs, seams and stains local after simplification.
    const { color, normal, _mask } = g.attributes;
    const detail = new Float32Array(color.count * 7);
    for (let i = 0; i < color.count; i++) {
      for (let j = 0; j < 3; j++) {
        detail[i * 7 + j] = color.getComponent(i, j);
        detail[i * 7 + 3 + j] = normal.getComponent(i, j);
      }
      detail[i * 7 + 6] = _mask.getX(i);
    }
    const [indices] = MeshoptSimplifier.simplifyWithAttributes(
      g.index.array,
      g.attributes.position.array,
      3,
      detail,
      7,
      [0.07, 0.07, 0.07, 0.012, 0.012, 0.012, 0.07],
      null,
      Math.ceil((g.index.count * ratio) / 3) * 3,
      0.04,
      ['Prune'],
    );
    const [remap, count] = MeshoptSimplifier.compactMesh(indices);
    tris += indices.length / 3;
    g.setIndex(new BufferAttribute(indices, 1));
    for (const [key, a] of Object.entries(g.attributes)) {
      const size = a.itemSize;
      const data = key === 'skinIndex' ? new Uint16Array(count * size) : new Float32Array(count * size);
      for (let i = 0; i < remap.length; i++) {
        if (remap[i] >= count) continue;
        for (let j = 0; j < size; j++) data[remap[i] * size + j] = a.getComponent(i, j);
      }
      g.deleteAttribute(key);
      g.setAttribute(key === '_mask' ? 'mask' : key, new BufferAttribute(data, size));
    }
  });
  // GLTFExporter emits a skin per part, even for one shared skeleton.
  const exporter = new GLTFExporter().register((writer) => ({
    afterParse() {
      const { skins, nodes } = writer.json;
      if (!skins.every((s) => s.joints.join() === skins[0].joints.join())) throw Error('Unexpected rig');
      for (const node of nodes) if (node.skin !== undefined) node.skin = 0;
      skins.length = 1;
    },
  }));
  const raw = await exporter.parseAsync(scene, { binary: true });
  const packed = await compressGlb(Buffer.from(raw), { lossy: true });
  console.log('crowd', tris, 'triangles', packed.length, 'bytes');
  return packed;
}
