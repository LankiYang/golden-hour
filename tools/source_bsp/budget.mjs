// Offline GLB limits from the first TDM imports. Include sky and lamp geometry,
// which are added after the BSP mesh counts in build.json. This is not an FPS test.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { pathToFileURL } from 'node:url';

const limits = {
  killhouse: { bytes: 4276248, geometryBytes: 6307036, casters: 29,
    triangles: 66611, vertices: 126249, batches: 48, pixels: 7796736, slots: 91, blend: 18, shaders: 2 },
  rust:      { bytes: 4278164, geometryBytes: 7954156, casters: 31,
    triangles: 86259, vertices: 158109, batches: 39, pixels: 6720512, slots: 77, blend: 7, shaders: 0 },
  favela:    { bytes: 12500000, geometryBytes: 22250000, casters: 81,
    triangles: 255633, vertices: 575000, batches: 98, pixels: 17124352, slots: 195, blend: 16, shaders: 0 },
  crash:     { bytes: 10938472, geometryBytes: 26155236, casters: 87,
    triangles: 229706, vertices: 532648, batches: 93, pixels: 10446848, slots: 185, blend: 5, shaders: 0 },
};
const attributes = new Set(['POSITION', 'NORMAL', 'COLOR_0', 'TEXCOORD_0', 'TEXCOORD_1']);
const extensions = new Set(['KHR_lights_punctual', 'KHR_materials_unlit', 'EXT_texture_webp',
  'EXT_meshopt_compression', 'KHR_mesh_quantization']);

export async function checkBudget(id, data) {
  assert.equal(data.toString('ascii', 0, 4), 'glTF');
  assert.equal(data.readUInt32LE(8), data.length);
  const end = 20 + data.readUInt32LE(12);
  const gltf = JSON.parse(data.subarray(20, end));
  const geometryBytes = gltf.bufferViews
    .filter(view => view.target === 34962 || view.target === 34963)
    .reduce((sum, view) => sum + view.byteLength, 0);
  const stats = { bytes: data.length, geometryBytes, casters: 0, triangles: 0, batches: 0, pixels: 0, slots: 0,
    lights: 0, blend: 0, shaders: 0, vertices: 0 };

  for (const ext of gltf.extensionsUsed ?? []) assert(extensions.has(ext), `${id} added extension ${ext}`);
  assert(!gltf.animations?.length && !gltf.skins?.length, `${id} must stay static`);
  for (const texture of gltf.textures) {
    const source = texture.extensions?.EXT_texture_webp?.source ?? texture.source;
    const view = gltf.bufferViews[gltf.images[source].bufferView];
    assert.equal(view?.buffer, 0, `${id} requires embedded images`);
    const start = end + 8 + (view.byteOffset ?? 0);
    const { width, height } = await sharp(data.subarray(start, start + view.byteLength)).metadata();
    stats.pixels += width * height;
  }

  // Count instances, including two nodes that reference the same mesh or light.
  for (const node of gltf.nodes) {
    const light = node.extensions?.KHR_lights_punctual;
    if (light) {
      assert.equal(gltf.extensions.KHR_lights_punctual.lights[light.light].type, 'directional');
      stats.lights++;
    }
    if (node.extras?.ghShader) stats.shaders++;
    if (node.mesh === undefined) continue;
    if (node.extras?.ghRender?.castShadow) stats.casters++;
    for (const p of gltf.meshes[node.mesh].primitives) {
      assert.equal(p.mode ?? 4, 4, `${id} requires triangle primitives`);
      assert(!p.targets?.length, `${id} added morph targets`);
      for (const key of Object.keys(p.attributes)) assert(attributes.has(key), `${id} added attribute ${key}`);
      stats.vertices += gltf.accessors[p.attributes.POSITION].count;
      stats.triangles += gltf.accessors[p.indices ?? p.attributes.POSITION].count / 3;
      stats.batches++;
      const mat = gltf.materials[p.material];
      if (mat.alphaMode === 'BLEND') stats.blend++;
      // Count bindings per primitive, even when a texture is shared by many materials.
      for (const block of [mat, mat.pbrMetallicRoughness ?? {}]) {
        for (const key of Object.keys(block).filter(name => name.endsWith('Texture'))) {
          assert(key === 'baseColorTexture' || key === 'occlusionTexture', `${id} added ${key}`);
          stats.slots++;
        }
      }
    }
  }
  assert(limits[id], 'Missing map budget for ' + id);
  for (const [key, max] of Object.entries({ ...limits[id], lights: 1 })) {
    assert(stats[key] <= max, `${id} ${key} exceeds budget (${stats[key]} > ${max})`);
  }
  return stats;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(import.meta.dirname, '../..');
  for (const id of Object.keys(limits)) {
    const data = await readFile(path.join(root, 'assets/maps', id, '1/scene.glb'));
    console.log(id, JSON.stringify(await checkBudget(id, data)));
  }
}
