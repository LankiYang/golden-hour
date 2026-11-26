import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { validateMapData, validSceneDescriptor } from '../client/catalog.js';

const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export async function mapPublicFiles(root) {
  const read = name => fs.readFile(path.join(root, name));
  const json = async name => JSON.parse(await read(name));
  const registry = await json('assets/maps/catalog.json');
  if (registry.schema !== 1 || !ID.test(registry.defaultMap || '') || !ID.test(registry.defaultMode || '') || !Array.isArray(registry.maps) || !registry.maps.length)
    throw Error('Invalid map bundle registry');
  const files = ['assets/maps/catalog.json'], seen = new Set();
  for (const ref of registry.maps) {
    if (!ID.test(ref.id || '') || !VERSION.test(ref.version || '') || seen.has(ref.id)) throw Error('Invalid or duplicate map bundle reference');
    seen.add(ref.id);
    const prefix = `assets/maps/${ref.id}/${ref.version}`;
    const manifest = await json(`${prefix}/manifest.json`);
    if (manifest.schema !== 1 || manifest.id !== ref.id || manifest.version !== ref.version || !ID.test(manifest.clientScene || '') || !manifest.name ||
        manifest.worldAsset !== 'world.json' || manifest.gameplayAsset !== 'gameplay.json' || !validSceneDescriptor(manifest))
      throw Error(`Invalid map manifest ${prefix}`);
    const world = await json(`${prefix}/world.json`);
    // Hotel v1 retains its original bounds convention during migration.
    const bounds = world.bounds || (ref.id === 'hotel' ? { minX: -31, maxX: 31, minZ: -24, maxZ: 25 } : null);
    validateMapData({ ...world, ...manifest, mapId: ref.id, bounds }, ref.id, ref.version);
    const gameplay = await json(`${prefix}/gameplay.json`);
    if (!gameplay.spawns?.length || !gameplay.spawns.every(spawn => Array.isArray(spawn.pos) && spawn.pos.length === 3 && spawn.pos.every(Number.isFinite) &&
        Number.isInteger(spawn.team) && spawn.team >= 0 && spawn.team <= 1 && (spawn.yaw === undefined || Number.isFinite(spawn.yaw)) &&
        spawn.pos[0] >= bounds.minX && spawn.pos[0] <= bounds.maxX && spawn.pos[2] >= bounds.minZ && spawn.pos[2] <= bounds.maxZ))
      throw Error(`Invalid map gameplay ${prefix}`);
    if (!gameplay.anchors || Array.isArray(gameplay.anchors) || typeof gameplay.anchors !== 'object' ||
        !Object.entries(gameplay.anchors).every(([kind, points]) => kind && Array.isArray(points) && points.length && points.every(point =>
          Array.isArray(point) && point.length === 3 && point.every(Number.isFinite) && point[0] >= bounds.minX && point[0] <= bounds.maxX && point[2] >= bounds.minZ && point[2] <= bounds.maxZ)))
      throw Error(`Invalid gameplay anchors ${prefix}`);
    files.push(`${prefix}/manifest.json`, `${prefix}/world.json`, `${prefix}/gameplay.json`);
    if (manifest.clientScene === 'gltf' || manifest.sceneAsset) {
      const data = await read(manifest.sceneAsset);
      if (data.length !== manifest.sceneBytes || createHash('sha256').update(data).digest('hex') !== manifest.sceneSHA256 ||
          data.readUInt32LE(0) !== 0x46546c67 || data.readUInt32LE(4) !== 2 || data.readUInt32LE(8) !== data.length)
        throw Error(`Baked map asset does not match manifest: ${manifest.sceneAsset}`);
      const gltf = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)).toString());
      if (!gltf.scenes?.length || !gltf.meshes?.length || !gltf.materials?.length || [...(gltf.images || []), ...(gltf.buffers || [])].some(entry => entry.uri))
        throw Error(`Map GLB must contain its scene, materials and embedded resources: ${manifest.sceneAsset}`);
      files.push(manifest.sceneAsset, `${prefix}/LICENSE.txt`, `${prefix}/build.json`);
    }
  }
  if (!seen.has(registry.defaultMap)) throw Error('Default map is missing');
  return files;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(import.meta.dirname, '..');
  const files = await mapPublicFiles(root);
  console.log(`Validated ${files.length} public map resources.`);
}
