// Import the supplied scene, preserving compressed mesh/texture binary data.
// Physics is the original scene's seed-4207 world, captured before gameplay.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Quaternion, Vector3 } from 'three';
import { World } from '../client/simulation.js';
import { stripPortBranding } from './port-branding.mjs';

const root = path.resolve(import.meta.dirname, '..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const round = number => Math.round(number * 1e6) / 1e6;

export function buildPortWorld(source) {
  const bounds = source.bounds;
  const colliders = source.boxes.map(box => ({ min: box.min.map(round), max: box.max.map(round),
    noMove: !!box.bulletOnly, noRay: !!box.playerOnly }));
  // The original engine models its quay floor implicitly; our authority needs
  // an explicit floor. Keep the water / distant scenery outside play bounds.
  colliders.push({ min: [-40, -1, -32], max: [30, 0, 30], noMove: false, noRay: false });
  const world = new World(colliders, bounds), nodes = [], grid = new Map();
  const blocked = (x, z) => world.blockedAt(x, .015, z, 1.8);
  for (let z = Math.ceil(bounds.minZ); z <= Math.floor(bounds.maxZ); z++)
    for (let x = Math.ceil(bounds.minX); x <= Math.floor(bounds.maxX); x++) {
      if (blocked(x, z)) continue;
      grid.set(`${x},${z}`, nodes.length);
      nodes.push({ pos: [x, 0, z], links: [] });
    }
  for (const node of nodes) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dz) continue;
    const [x, , z] = node.pos, other = grid.get(`${x + dx},${z + dz}`);
    if (other === undefined || Array.from({ length: 8 }, (_, i) => (i + 1) / 8).some(t => blocked(x + dx * t, z + dz * t))) continue;
    node.links.push(other);
  }
  // Keep the largest connected floor network for bots/spawns; small spaces
  // such as closed container interiors must not become isolated spawn areas.
  let largest = []; const seen = new Set();
  for (let i = 0; i < nodes.length; i++) {
    if (seen.has(i)) continue;
    const component = [i]; seen.add(i);
    for (let at = 0; at < component.length; at++) for (const link of nodes[component[at]].links)
      if (!seen.has(link)) { seen.add(link); component.push(link); }
    if (component.length > largest.length) largest = component;
  }
  const remap = new Map(largest.map((old, i) => [old, i]));
  const connected = largest.map(old => ({ pos: nodes[old].pos, links: nodes[old].links.filter(i => remap.has(i)).map(i => remap.get(i)) }));
  if (connected.length < 100) throw Error('Port navigation is not connected.');
  // Opposite north/south approaches, safely inside the original playable yard.
  const spawns = [];
  for (const [team, target] of [[0, [-29, 20]], [1, [19, -25]]]) {
    const candidates = connected.slice().sort((a, b) =>
      Math.hypot(a.pos[0] - target[0], a.pos[2] - target[1]) - Math.hypot(b.pos[0] - target[0], b.pos[2] - target[1]));
    const chosen = [];
    for (const node of candidates) {
      if (chosen.some(other => Math.hypot(other.pos[0] - node.pos[0], other.pos[2] - node.pos[2]) < 2.5)) continue;
      chosen.push(node);
      spawns.push({ pos: node.pos, yaw: team === 0 ? -.65 : 2.49, team });
      if (chosen.length === 5) break;
    }
    if (chosen.length !== 5) throw Error('Port needs five clear spawns per team.');
  }
  return { world: { bounds, colliders, nodes: connected }, gameplay: { spawns, anchors: {} } };
}

export function portScene(bytes) {
  if (bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length)
    throw Error('Expected a complete GLB 2.0 scene.');
  const jsonLength = bytes.readUInt32LE(12), gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength));
  const scene = gltf.scenes[gltf.scene || 0];
  scene.name = 'port';
  scene.extras = { ...scene.extras, ghEnvironment: 'outdoor',
    ghHemisphere: { sky: [0.33, 0.42, 0.56], ground: [0.13, 0.11, 0.09], intensity: 1.5 } };
  for (const node of gltf.nodes) if (node.mesh !== undefined)
    node.extras = { ...node.extras, ghRender: { castShadow: !['apron', 'sea', 'quaySkirt', 'gulls'].includes(node.name), receiveShadow: true } };
  const sun = gltf.extensions.KHR_lights_punctual.lights.length;
  gltf.extensions.KHR_lights_punctual.lights.push({ name: 'port-sun', type: 'directional', color: [1, .72, .42], intensity: 4 });
  const position = [181.269472, 60.917065, 65.225104];
  const rotation = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), new Vector3(...position).normalize().negate()).toArray();
  scene.nodes.push(gltf.nodes.length);
  gltf.nodes.push({ name: 'port-sun', translation: position, rotation, extensions: { KHR_lights_punctual: { light: sun } },
    extras: { ghRender: { castShadow: true }, ghLight: { decay: 2, shadow: { bias: -.0002, normalBias: .06, radius: 2 },
      shadowCamera: { left: -55, right: 55, top: 55, bottom: -55, near: .5, far: 300 } } } });
  const json = Buffer.from(JSON.stringify(gltf));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20); json.copy(padded);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + padded.length + bytes.length - 20 - jsonLength, 8);
  header.writeUInt32LE(padded.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, padded, bytes.subarray(20 + jsonLength)]);
}

async function importPort(file) {
  const source = await fs.readFile(file), physics = JSON.parse(await fs.readFile(path.join(root, 'tools/map-source/port-world.json')));
  if (sha(source) !== physics.sceneSHA256) throw Error('Port GLB differs from the physics source; export matching collision data and create a new map version.');
  const atlas = JSON.parse(await fs.readFile(path.join(root, 'tools/map-source/port-labels.json')));
  if (atlas.sceneSHA256 !== sha(source) || atlas.sourceSHA256 !== physics.sourceSHA256) throw Error('Port branding metadata does not match the source.');
  const { scene: cleaned, report: branding } = await stripPortBranding(source, atlas);
  const { world, gameplay } = buildPortWorld(physics), scene = portScene(cleaned);
  const out = path.join(root, 'assets/maps/port/1');
  const manifest = { schema: 1, id: 'port', name: '港区货场', version: '1', clientScene: 'gltf',
    sceneAsset: 'assets/maps/port/1/scene.glb', sceneBytes: scene.length, sceneSHA256: sha(scene),
    worldAsset: 'world.json', gameplayAsset: 'gameplay.json', environment: { background: '687482', fogColor: '687482', fogDensity: .005 } };
  const files = { 'scene.glb': scene, 'world.json': JSON.stringify(world), 'gameplay.json': JSON.stringify(gameplay) };
  const report = { schema: 1, mapId: 'port', version: '1', source: 'user-supplied port_map.glb', sourceSHA256: sha(source),
    physicsSourceSHA256: physics.sourceSHA256, colliders: world.colliders.length, navigationNodes: world.nodes.length,
    triangleCount: 935036 - branding.removedTriangles, binaryGeometryAndTexturesPreserved: true, branding,
    assets: Object.fromEntries(Object.entries(files).map(([name, data]) => [name, { bytes: Buffer.byteLength(data), sha256: sha(data) }])) };
  await fs.mkdir(out, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) await fs.writeFile(path.join(out, name), bytes);
  await fs.writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await fs.writeFile(path.join(out, 'build.json'), JSON.stringify(report, null, 2) + '\n');
  await fs.writeFile(path.join(out, 'LICENSE.txt'), 'User-supplied port_map.glb, imported for this project.\nNo additional redistribution license was supplied. Original asset rights remain with their owners.\nMeshoptimizer decoder is separately distributed under its MIT license.\n');
  console.log(JSON.stringify({ ...report, spawns: gameplay.spawns }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw Error('Usage: node tools/import-port-map.mjs /path/to/port_map.glb');
  await importPort(process.argv[2]);
}
