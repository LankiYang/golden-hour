import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

// Geometry compression for the self-contained GLBs from GLTFExporter.
// Index data stays lossless. With `lossy: true` vertex attributes trade a few bits of
// precision for size: positions, UVs and baked vertex colours keep their float32 accessors but
// are stored through meshopt's exponential filter, normals become normalised int8
// (KHR_mesh_quantization). Every buffer is decoded again and compared with what was encoded,
// and the worst error per attribute is returned so the bake can record it.
export const ATTRIBUTE_FILTERS = {
  POSITION: { bits: 16, mode: 'SharedVector' },
  TEXCOORD_0: { bits: 16, mode: 'SharedVector' },
  COLOR_0: { bits: 10, mode: 'SharedVector' },
  NORMAL: { int8: true },
};
const LOSSLESS_MATERIALS = new Set(['nuketown-sky']);
const FILTER_TOLERANCE = { POSITION: 0.02, TEXCOORD_0: 0.005, COLOR_0: 0.005 };

export async function compressGlbWithStats(bytes, { lossy = false, losslessUV = false } = {}) {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const jsonLength = bytes.readUInt32LE(12), gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength));
  if (gltf.buffers.length !== 1 || gltf.buffers[0].uri) throw Error('Expected one embedded, uncompressed GLB buffer');
  const binary = bytes.subarray(28 + jsonLength), chunks = [];
  let offset = 0;
  const append = data => {
    const start = offset, padded = Buffer.alloc(Math.ceil(data.length / 4) * 4);
    padded.set(data); chunks.push(padded); offset += padded.length; return start;
  };

  // bufferView -> attribute kind and owning material
  const use = new Map();
  for (const mesh of gltf.meshes || []) for (const prim of mesh.primitives || []) {
    const material = gltf.materials?.[prim.material]?.name || '';
    for (const [name, index] of Object.entries(prim.attributes)) use.set(gltf.accessors[index].bufferView, { kind: name, material });
    if (prim.indices !== undefined) use.set(gltf.accessors[prim.indices].bufferView, { kind: 'INDICES', material });
  }

  const errors = {}, used = new Set(gltf.extensionsUsed || []);
  const note = (kind, err) => { if (!(errors[kind] >= err)) errors[kind] = err; };

  for (const [index, view] of gltf.bufferViews.entries()) {
    const source = binary.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    if (view.target !== 34962 && view.target !== 34963) { view.buffer = 0; view.byteOffset = append(source); continue; }
    const accessor = gltf.accessors.find(a => a.bufferView === index);
    const info = use.get(index) || { kind: null, material: '' };
    let stride = view.target === 34962 ? view.byteStride : ({ 5123: 2, 5125: 4 })[accessor?.componentType];
    if (!stride || source.length % stride) throw Error('Unsupported geometry buffer stride');
    const count = source.length / stride, mode = view.target === 34962 ? 'ATTRIBUTES' : 'INDICES';
    let payload = source, filter, floats = null;
    const spec = lossy && view.target === 34962 && accessor?.componentType === 5126 ? ATTRIBUTE_FILTERS[info.kind] : null;
    if (spec && !(losslessUV && info.kind === 'TEXCOORD_0') && !LOSSLESS_MATERIALS.has(info.material)) {
      floats = new Float32Array(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength));
      if (spec.int8) {
        const q = new Int8Array(count * 4);
        let worst = 0;
        for (let v = 0; v < count; v++) {
          const nx = floats[v * 3], ny = floats[v * 3 + 1], nz = floats[v * 3 + 2];
          const len = Math.hypot(nx, ny, nz) || 1;
          const qx = Math.round(nx / len * 127), qy = Math.round(ny / len * 127), qz = Math.round(nz / len * 127);
          q[v * 4] = qx; q[v * 4 + 1] = qy; q[v * 4 + 2] = qz;
          const dot = (nx * qx + ny * qy + nz * qz) / (len * (Math.hypot(qx, qy, qz) || 1));
          worst = Math.max(worst, Math.acos(Math.min(1, dot)));
        }
        note('NORMAL', worst * 180 / Math.PI);
        payload = Buffer.from(q.buffer); stride = 4;
        accessor.componentType = 5120; accessor.normalized = true;
        view.byteStride = 4; view.byteLength = count * 4;
        used.add('KHR_mesh_quantization');
      } else {
        payload = Buffer.from(MeshoptEncoder.encodeFilterExp(floats, count, stride, spec.bits, spec.mode));
        filter = 'EXPONENTIAL';
      }
    }
    const encoded = MeshoptEncoder.encodeGltfBuffer(payload, count, stride, mode);
    const decoded = new Uint8Array(count * stride);
    MeshoptDecoder.decodeGltfBuffer(decoded, count, stride, encoded, mode, filter);
    if (filter === 'EXPONENTIAL') {
      // The filtered payload is no longer float data: the decoder rebuilds the floats, so the
      // check is the reconstruction error against the source, not a byte comparison.
      const out = new Float32Array(decoded.buffer), comps = stride / 4;
      let worst = 0;
      for (let k = 0; k < out.length; k++) worst = Math.max(worst, Math.abs(out[k] - floats[k]));
      note(info.kind, worst);
      if (!(worst <= FILTER_TOLERANCE[info.kind])) throw Error(`Attribute filter error too large for ${info.kind}: ${worst}`);
      if (info.kind === 'POSITION' && accessor.min && accessor.max) {
        const mn = new Array(comps).fill(Infinity), mx = new Array(comps).fill(-Infinity);
        for (let v = 0; v < count; v++) for (let c = 0; c < comps; c++) {
          const val = out[v * comps + c];
          if (val < mn[c]) mn[c] = val;
          if (val > mx[c]) mx[c] = val;
        }
        accessor.min = mn; accessor.max = mx;
      }
    } else if (!Buffer.from(decoded).equals(Buffer.from(payload))) {
      throw Error('Meshopt roundtrip changed geometry');
    }
    view.buffer = 1;
    view.extensions = {
      ...view.extensions,
      EXT_meshopt_compression: { buffer: 0, byteOffset: append(encoded), byteLength: encoded.length, byteStride: stride, count, mode, ...(filter ? { filter } : {}) },
    };
  }

  gltf.buffers = [{ byteLength: offset }, { byteLength: gltf.buffers[0].byteLength, extensions: { EXT_meshopt_compression: { fallback: true } } }];
  for (const key of ['extensionsUsed', 'extensionsRequired']) gltf[key] = [...new Set([...(gltf[key] || []), 'EXT_meshopt_compression'])];
  for (const key of ['extensionsUsed', 'extensionsRequired']) if (used.has('KHR_mesh_quantization')) gltf[key] = [...new Set([...gltf[key], 'KHR_mesh_quantization'])];
  const json = Buffer.from(JSON.stringify(gltf)), padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(padded);
  const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + padded.length + offset, 8);
  header.writeUInt32LE(padded.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  binHeader.writeUInt32LE(offset, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  return { bytes: Buffer.concat([header, padded, binHeader, ...chunks]), errors, lossy };
}

// Lossless by default: every other baker keeps its byte-for-byte output.
export async function compressGlb(bytes, options) {
  return (await compressGlbWithStats(bytes, options)).bytes;
}
