import { MeshoptDecoder } from 'meshoptimizer/decoder';

function pack(gltf, binary) {
  const json = Buffer.from(JSON.stringify(gltf));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20); json.copy(padded);
  const bin = Buffer.alloc(Math.ceil(binary.length / 4) * 4); binary.copy(bin);
  const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + padded.length + bin.length, 8);
  header.writeUInt32LE(padded.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  binHeader.writeUInt32LE(bin.length, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, padded, binHeader, bin]);
}

// Labels were merged into one atlas mesh by the original exporter. Remove only
// triangles sampling branded atlas cells, plus two standalone backdrop signs.
// Leave the original vertex/texture buffers and all physical geometry intact.
export async function stripPortBranding(bytes, atlas) {
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength));
  const binary = bytes.subarray(28 + jsonLength);
  const decoded = new Map();
  await MeshoptDecoder.ready;
  function accessor(index) {
    const a = gltf.accessors[index], view = gltf.bufferViews[a.bufferView];
    if (a.componentType !== 5123 || !['SCALAR', 'VEC2'].includes(a.type)) throw Error('Port label accessor format changed.');
    let data = decoded.get(a.bufferView);
    if (!data) {
      const spec = view.extensions?.EXT_meshopt_compression;
      if (spec) {
        data = new Uint8Array(spec.count * spec.byteStride);
        MeshoptDecoder.decodeGltfBuffer(data, spec.count, spec.byteStride,
          binary.subarray(spec.byteOffset, spec.byteOffset + spec.byteLength), spec.mode, spec.filter);
      } else data = binary.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
      decoded.set(a.bufferView, data);
    }
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const stride = view.byteStride || (a.type === 'VEC2' ? 4 : 2);
    return { count: a.count, get: (i, component = 0) => dv.getUint16((a.byteOffset || 0) + i * stride + component * 2, true) / (a.normalized ? 65535 : 1) };
  }
  const removed = new Map(), appended = [];
  let length = binary.length;
  const standalone = new Set(atlas.standalone.map(entry => entry.material));
  for (const node of gltf.nodes) {
    if (node.mesh === undefined) continue;
    const primitives = gltf.meshes[node.mesh].primitives;
    if (primitives.every(p => standalone.has(p.material))) {
      for (const p of primitives) {
        const text = atlas.standalone.find(entry => entry.material === p.material).text;
        removed.set(text, (removed.get(text) || 0) + gltf.accessors[p.indices].count / 3);
      }
      delete node.mesh;
    }
  }
  for (const mesh of gltf.meshes) for (const p of mesh.primitives) {
    if (gltf.materials[p.material]?.name !== 'label_atlas') continue;
    const indices = accessor(p.indices), uv = accessor(p.attributes.TEXCOORD_0), keep = [];
    for (let i = 0; i < indices.count; i += 3) {
      const tri = [indices.get(i), indices.get(i + 1), indices.get(i + 2)];
      const u = tri.reduce((sum, id) => sum + uv.get(id, 0), 0) / 3;
      const v = tri.reduce((sum, id) => sum + uv.get(id, 1), 0) / 3;
      const label = atlas.labels.find(label => u >= label.x / atlas.width - 1e-4 && u <= (label.x + label.width) / atlas.width + 1e-4 &&
        v >= 1 - (label.y + label.height) / atlas.height - 1e-4 && v <= 1 - label.y / atlas.height + 1e-4);
      if (!label) throw Error('Port label atlas no longer matches the supplied scene.');
      if (label.text.includes('几猫')) removed.set(label.text, (removed.get(label.text) || 0) + 1);
      else keep.push(...tri);
    }
    const data = Buffer.alloc(keep.length * 2);
    keep.forEach((index, i) => data.writeUInt16LE(index, i * 2));
    const bufferView = gltf.bufferViews.length;
    gltf.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: data.length, target: 34963 });
    p.indices = gltf.accessors.length;
    gltf.accessors.push({ bufferView, componentType: 5123, count: keep.length, type: 'SCALAR' });
    const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4); data.copy(padded);
    appended.push(padded); length += padded.length;
  }
  gltf.buffers[0].byteLength = length;
  const report = { removedLabelTriangles: Object.fromEntries(removed), removedTriangles: [...removed.values()].reduce((sum, n) => sum + n, 0) };
  if (Object.keys(report.removedLabelTriangles).length !== 7) throw Error('Expected all seven branded port label variants.');
  return { scene: pack(gltf, Buffer.concat([binary, ...appended])), report };
}
