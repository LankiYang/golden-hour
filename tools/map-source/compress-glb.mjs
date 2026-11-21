import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

// Lossless offline compression for the self-contained GLBs from GLTFExporter.
// Retain float precision, index order, textures, collision and node transforms.
export async function compressGlb(bytes) {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const jsonLength=bytes.readUInt32LE(12),gltf=JSON.parse(bytes.subarray(20,20+jsonLength));
  if(gltf.buffers.length!==1||gltf.buffers[0].uri) throw Error('Expected one embedded, uncompressed GLB buffer');
  const binary=bytes.subarray(28+jsonLength),chunks=[];
  let offset=0;
  const append=data=>{const start=offset,padded=Buffer.alloc(Math.ceil(data.length/4)*4);padded.set(data);chunks.push(padded);offset+=padded.length;return start;};
  for(const [index,view] of gltf.bufferViews.entries()) {
    const source=binary.subarray(view.byteOffset||0,(view.byteOffset||0)+view.byteLength);
    if(view.target===34962||view.target===34963) {
      const a=gltf.accessors.find(a=>a.bufferView===index);
      const stride=view.target===34962?view.byteStride:({5123:2,5125:4})[a?.componentType];
      if(!stride||source.length%stride) throw Error('Unsupported geometry buffer stride');
      const count=source.length/stride,mode=view.target===34962?'ATTRIBUTES':'INDICES';
      const encoded=MeshoptEncoder.encodeGltfBuffer(source,count,stride,mode);
      const decoded=new Uint8Array(source.length);
      MeshoptDecoder.decodeGltfBuffer(decoded,count,stride,encoded,mode);
      if(!source.equals(decoded)) throw Error('Meshopt roundtrip changed geometry');
      view.buffer=1;
      view.extensions={...view.extensions,EXT_meshopt_compression:{buffer:0,byteOffset:append(encoded),byteLength:encoded.length,byteStride:stride,count,mode}};
    } else {view.buffer=0;view.byteOffset=append(source);}
  }
  gltf.buffers=[{byteLength:offset},{byteLength:gltf.buffers[0].byteLength,extensions:{EXT_meshopt_compression:{fallback:true}}}];
  for(const key of ['extensionsUsed','extensionsRequired'])gltf[key]=[...new Set([...(gltf[key]||[]),'EXT_meshopt_compression'])];
  const json=Buffer.from(JSON.stringify(gltf)),padded=Buffer.alloc(Math.ceil(json.length/4)*4,0x20);padded.set(json);
  const header=Buffer.alloc(20),binHeader=Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(28+padded.length+offset,8);
  header.writeUInt32LE(padded.length,12);header.writeUInt32LE(0x4e4f534a,16);
  binHeader.writeUInt32LE(offset,0);binHeader.writeUInt32LE(0x004e4942,4);
  return Buffer.concat([header,padded,binHeader,...chunks]);
}
