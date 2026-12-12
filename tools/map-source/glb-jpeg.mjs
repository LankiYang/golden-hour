// Shared GLB post-process: re-encode embedded PNG textures to JPEG when that is smaller.

import sharp from 'sharp';

export async function reencodeGlbImagesToJpeg(bytes) {
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const bin = bytes.subarray(28 + jsonLength);
  const imageViews = new Map();
  for (const img of gltf.images || []) {
    if (img.bufferView != null && img.mimeType === 'image/png') {
      imageViews.set(img.bufferView, img);
    }
  }
  const chunks = [];
  let offset = 0;
  const append = data => {
    const start = offset;
    const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4);
    data.copy(padded);
    chunks.push(padded);
    offset += padded.length;
    return start;
  };
  for (let i = 0; i < (gltf.bufferViews || []).length; i++) {
    const view = gltf.bufferViews[i];
    const src = bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    const img = imageViews.get(i);
    if (img) {
      const meta = await sharp(src).metadata();
      const isNormalOrData = /nor|rough/i.test(img.name || '');
      const jpg = await sharp(src)
        .flatten({ background: { r: 255, g: 255, b: 255 } })
        .jpeg({ quality: isNormalOrData ? 90 : 86, mozjpeg: true })
        .toBuffer();
      if (jpg.length < src.length && meta.width) {
        view.byteOffset = append(jpg);
        view.byteLength = jpg.length;
        img.mimeType = 'image/jpeg';
        continue;
      }
    }
    view.byteOffset = append(src);
    view.byteLength = src.length;
  }
  gltf.buffers = [{ byteLength: offset }];
  const jsonBuf = Buffer.from(JSON.stringify(gltf));
  const paddedJson = Buffer.alloc(Math.ceil(jsonBuf.length / 4) * 4, 0x20);
  jsonBuf.copy(paddedJson);
  const header = Buffer.alloc(20);
  const binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + paddedJson.length + offset, 8);
  header.writeUInt32LE(paddedJson.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  binHeader.writeUInt32LE(offset, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, paddedJson, binHeader, ...chunks]);
}
