import sharp from 'sharp';

// Re-encode embedded JPEG/PNG textures to WebP when that is smaller (EXT_texture_webp).
// Normal maps get a higher quality than colour maps; alpha stays lossless.
export async function reencodeGlbImagesToWebp(bytes, { quality = 82, normalQuality = 90, opaqueImages } = {}) {
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const bin = bytes.subarray(28 + jsonLength);
  const solid = new Set((gltf.textures || []).filter(t => opaqueImages?.has(t.name)).map(t => t.source));
  const normalImages = new Set();
  for (const material of gltf.materials || []) {
    const index = material.normalTexture?.index;
    const source = index === undefined ? undefined : gltf.textures?.[index]?.source;
    if (source !== undefined) normalImages.add(source);
  }
  const imageViews = new Map();
  (gltf.images || []).forEach((image, i) => { if (image.bufferView != null) imageViews.set(image.bufferView, i); });
  const chunks = [];
  let offset = 0;
  const append = data => {
    const start = offset, padded = Buffer.alloc(Math.ceil(data.length / 4) * 4);
    data.copy(padded); chunks.push(padded); offset += padded.length; return start;
  };
  const converted = new Set();
  for (let i = 0; i < (gltf.bufferViews || []).length; i++) {
    const view = gltf.bufferViews[i];
    const src = bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    const imageIndex = imageViews.get(i);
    if (imageIndex !== undefined) {
      const image = gltf.images[imageIndex];
      // Textures with an alpha channel (cut-out lettering) stay lossless so the colour under
      // transparent texels cannot bleed into the letter edges when the texture is filtered.
      const meta = await sharp(src).metadata();
      // Canvas exports RGBA even for solid colour textures. Permit an author to
      // mark these explicitly so the encoder can compress their colour channels.
      const options = meta.hasAlpha && !solid.has(imageIndex)
        ? { lossless: true, effort: 5 }
        : { quality: normalImages.has(imageIndex) ? normalQuality : quality, alphaQuality: 100, effort: 5 };
      const webpBytes = await sharp(src).webp(options).toBuffer();
      if (webpBytes.length < src.length) {
        view.byteOffset = append(webpBytes); view.byteLength = webpBytes.length;
        image.mimeType = 'image/webp'; converted.add(imageIndex);
        continue;
      }
    }
    view.byteOffset = append(src); view.byteLength = src.length;
  }
  if (!converted.size) return { bytes, converted: 0 };
  for (const texture of gltf.textures || []) {
    if (texture.source === undefined || !converted.has(texture.source)) continue;
    const source = texture.source;
    delete texture.source;
    texture.extensions = { ...texture.extensions, EXT_texture_webp: { source } };
  }
  gltf.buffers = [{ byteLength: offset }];
  for (const key of ['extensionsUsed', 'extensionsRequired']) gltf[key] = [...new Set([...(gltf[key] || []), 'EXT_texture_webp'])];
  const jsonBuf = Buffer.from(JSON.stringify(gltf));
  const paddedJson = Buffer.alloc(Math.ceil(jsonBuf.length / 4) * 4, 0x20);
  jsonBuf.copy(paddedJson);
  const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + paddedJson.length + offset, 8);
  header.writeUInt32LE(paddedJson.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  binHeader.writeUInt32LE(offset, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  return { bytes: Buffer.concat([header, paddedJson, binHeader, ...chunks]), converted: converted.size };
}
