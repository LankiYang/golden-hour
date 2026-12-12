// Offline PBR + GI/AO baker for Nuketown (核弹小镇).
// Produces assets/maps/nuketown/<version>/{scene.glb,world.json,gameplay.json,manifest.json,build.json,LICENSE.txt}
// with a clear desert-day sky panorama, runtime sun + street lamps, baked vertex-color
// sun/sky occlusion + contact AO + warm interior lamp pools, JPEG-compressed CC0 PBR
// textures and Meshopt-compressed geometry.
//
//   node tools/bake-nuketown.mjs

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { installCanvasEnvironment } from './map-source/canvas-env.mjs';
import { compressGlbWithStats, ATTRIBUTE_FILTERS } from './map-source/compress-glb.mjs';
import { reencodeGlbImagesToJpeg } from './map-source/glb-jpeg.mjs';
import { reencodeGlbImagesToWebp } from './map-source/glb-webp.mjs';
import { createNuketownMaterials } from './map-source/nuketown-materials.mjs';
import { NUKETOWN_ATMOSPHERE, nuketownDaySky, createNuketownLightingBaker } from './map-source/nuketown-lighting.mjs';
import { subdivideLargeTriangles, createLightHalosMesh } from './map-source/terminal-lighting.mjs';
import { NUKETOWN_BOUNDS, HOUSES } from './map-source/nuketown-plan.mjs';
import { TOP } from './map-source/nuketown-kit.mjs';
import { buildNuketownGeometry, buildNuketownNavigation } from './map-source/nuketown-layout.mjs';
import { World, motion, SPRINT, colliderOverlaps, colliderBoundsXZ } from '../client/simulation.js';
import { nuketownSpawns } from './map-source/nuketown-spawns.mjs';
import { glassCollider, validGlass } from '../client/glass.js';

const version = process.env.NUKETOWN_VERSION || '3';
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'assets/maps/nuketown', version);

installCanvasEnvironment();
globalThis.self = globalThis;
globalThis.ProgressEvent = class { constructor(type, props) { Object.assign(this, props); } };
globalThis.createImageBitmap = async blob => {
  const im = await loadImage(Buffer.from(await blob.arrayBuffer()));
  const c = createCanvas(im.width, im.height);
  c.getContext('2d').drawImage(im, 0, 0);
  return c;
};

const sha = b => createHash('sha256').update(b).digest('hex');
const atmosphere = NUKETOWN_ATMOSPHERE;

const scene = new THREE.Scene();
scene.name = 'nuketown';
scene.userData.ghEnvironment = 'outdoor';
scene.userData.ghHemisphere = { sky: atmosphere.sky, ground: atmosphere.ground, intensity: atmosphere.hemisphere };
scene.userData.ghLighting = {
  sky: 'nuketown-sky',
  sun: 'nuketown-sun',
  environmentIntensity: atmosphere.environmentIntensity,
  viewIntensity: atmosphere.viewIntensity,
  filteredShadows: true,
};

const materials = await createNuketownMaterials();
const { colliders, buckets, halos, lamps, navSeeds, passages, anchors, spawnTargets, runtimeLamps, zones, glassPanes } = buildNuketownGeometry(materials);
if (!validGlass(glassPanes)) {
  throw Error(`Invalid destructible glass schema (${glassPanes.length} panes)`);
}
// Interior volumes (house bodies + garages), inset to the inner wall face so the
// exterior siding never receives the indoor bounce.
const interiorBoxes = [];
for (const H of [HOUSES.west, HOUSES.east]) {
  const cs = Math.cos(H.ry), sn = Math.sin(H.ry);
  const add = (r, inset, y1) => interiorBoxes.push({
    cx: H.cx, cz: H.cz, cs, sn, x0: r.x0 + inset, x1: r.x1 - inset, z0: r.z0 + inset, z1: r.z1 - inset, y0: 0, y1,
  });
  add(H.body, 0.16, TOP + 0.05);
  add(H.garage, 0.10, 3.0);
}
// Exercise the real standing movement controller on both sides of each
// passage. A centerline alone would miss a doorway that requires pixel alignment.
const spawnWorld = new World(colliders, NUKETOWN_BOUNDS);
for (const { name, lane } of passages) {
  for (const offset of [0, -0.24, 0.24]) {
    const endpoints = lane(offset).map(([x, y, z]) => [x, spawnWorld.groundAt(x, z, y, 0.31), z]);
    for (const from of [0, 1]) {
      const [x, y, z] = endpoints[from];
      const [tx, ty, tz] = endpoints[1 - from];
      const yaw = Math.atan2(x - tx, z - tz);
      for (const buttons of [0, SPRINT]) {
        const m = motion({ x, y, z });
        for (let tick = 0; tick < 160 && Math.hypot(m.x - tx, m.z - tz) > 0.1; tick++) {
          spawnWorld.move(m, { forward: 1, right: 0, yaw, buttons });
        }
        if (Math.hypot(m.x - tx, m.z - tz) > 0.1 || !(Math.abs(m.y - ty) <= 0.42)) {
          throw Error(`Blocked Nuketown passage: ${name} (offset ${offset}, direction ${from}, sprint ${!!buttons})`);
        }
      }
    }
  }
}
console.log(`Movement: ${passages.length} door and stair passages traversed in both directions at walk and sprint speed`);

const giBaker = createNuketownLightingBaker(colliders, lamps, atmosphere.sun, interiorBoxes);

// Subdivide big architectural surfaces so the baked lighting has enough vertices.
const SUBDIVIDE_MATS = new Set([
  materials.grass, materials.asphalt, materials.sidewalk, materials.concrete, materials.plaster,
  materials.sidingGreen, materials.sidingYellow, materials.sidingWhite, materials.roof,
  materials.woodFloor, materials.woodDeck, materials.woodFence, materials.brick, materials.carpet,
]);

// Structural shadow casters only (keeps the runtime shadow pass cheap).
const SHADOW_CASTERS = new Set([
  materials.plaster, materials.sidingGreen, materials.sidingYellow, materials.sidingWhite,
  materials.roof, materials.brick, materials.concrete, materials.woodDeck, materials.woodFence,
  materials.woodCrate, materials.woodFloor, materials.darkMetal, materials.steel,
  materials.busYellow, materials.truckWhite, materials.truckBlue, materials.carRed, materials.carTeal,
  materials.foliage,   // cacti, bushes and grass tufts ground themselves with a small shadow
]);

let drawMeshes = 0;
let shadowCasters = 0;
for (const [mat, geos] of buckets) {
  let merged = mergeGeometries(geos, false);
  if (mat.vertexColors && !mat.userData.prelit) {
    if (SUBDIVIDE_MATS.has(mat)) merged = subdivideLargeTriangles(merged, 1.8, 6);
    giBaker.shadeGeometry(merged);
  }
  merged = mergeVertices(merged, 1e-4);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'static-' + mat.name;
  const isEmissive = mat === materials.lampGlow || mat === materials.bulbWarm;
  const castShadow = SHADOW_CASTERS.has(mat);
  if (castShadow) shadowCasters++;
  mesh.userData.ghRender = { castShadow, receiveShadow: !isEmissive };
  scene.add(mesh);
  drawMeshes++;
}

scene.add(createLightHalosMesh(halos));
drawMeshes += 1;

for (const lp of runtimeLamps) {
  const light = new THREE.PointLight(lp.color, lp.intensity, lp.distance, 1.4);
  light.name = lp.name;
  light.position.set(...lp.pos);
  light.userData.ghLight = { decay: 1.4 };
  scene.add(light);
}

const sun = new THREE.DirectionalLight(atmosphere.sunColor, atmosphere.sunIntensity);
sun.name = 'nuketown-sun';
sun.position.set(...atmosphere.sun);
sun.lookAt(0, 0, 0);
sun.add(sun.target);
sun.target.position.set(0, 0, -1);
sun.userData.ghRender = { castShadow: true };
sun.userData.ghLight = {
  shadow: { bias: -0.0005, normalBias: 0.08, radius: 1.5 },
  shadowCamera: { left: -52, right: 52, top: 40, bottom: -40, near: 20, far: 260 },
};
scene.add(sun);

const skyTexture = new THREE.CanvasTexture(nuketownDaySky(atmosphere.sun));
skyTexture.colorSpace = THREE.SRGBColorSpace;
skyTexture.name = 'nuketown-day-panorama';
const skyMaterial = new THREE.MeshBasicMaterial({ map: skyTexture, depthWrite: false, fog: false, toneMapped: false });
skyMaterial.name = 'nuketown-sky';
skyMaterial.userData.ghRender = { depthWrite: false, fog: false, toneMapped: false, allowOverride: false };
const sky = new THREE.Mesh(new THREE.SphereGeometry(620, 48, 24).scale(-1, 1, 1).rotateY(Math.PI), skyMaterial);
sky.name = 'nuketown-sky';
sky.userData.ghRender = { castShadow: false, receiveShadow: false, renderOrder: -1000, frustumCulled: false };
scene.add(sky);

// Navigation graph (ground, both storeys, stairs, decks, garages).
// Unbroken panes are movement blockers, so bots respect intact bus windows.
const nav = buildNuketownNavigation([...colliders, ...glassPanes.map(glassCollider)], NUKETOWN_BOUNDS, { colliderOverlaps, colliderBoundsXZ }, navSeeds);
console.log(`Navigation: ${nav.nodes.length} connected nodes (discarded ${nav.discarded}, raw components ${nav.components}, largest ${nav.sizes.join('/')})`);
if (nav.nodes.length < 600 || nav.nodes.length > 9800) {
  throw Error(`Unexpected navigation node count: ${nav.nodes.length}`);
}

const keyLandmarks = {
  'hp-1': anchors['hp-1'],
  'hp-2': anchors['hp-2'],
  'hp-3': anchors['hp-3'],
  'hp-4': anchors['hp-4'],
  'hp-5': anchors['hp-5'],
  'west-living': [anchors['hp-2'][0]],
  'east-living': [anchors['hp-3'][0]],
  'west-upstairs': [anchors['hp-4'][0]],
};
// Every anchor (incl. both upper floors, both rear balconies and both vehicle interiors)
// must sit on the connected navigation graph.
const reachChecks = anchors;

const nearestConnected = ([tx, ty, tz]) => {
  let best = null, bestD = Infinity;
  for (const n of nav.nodes) {
    const dy = Math.abs(n.pos[1] - ty);
    if (dy > 0.85) continue;
    const d = Math.hypot(n.pos[0] - tx, n.pos[2] - tz) + dy * 2;
    if (d < bestD) { bestD = d; best = n; }
  }
  return { node: best, dist: bestD };
};

const missingLandmarks = [];
for (const [name, pts] of Object.entries(reachChecks)) {
  const { node, dist } = nearestConnected(pts[0]);
  if (!node || dist > 2.5) missingLandmarks.push(`${name} (dist=${dist.toFixed(2)})`);
  else pts[0] = node.pos;
}
if (missingLandmarks.length) {
  throw Error(`Disconnected Nuketown landmarks: ${missingLandmarks.join(', ')}`);
}

const picks = nuketownSpawns(nav.nodes, [...colliders, ...glassPanes.map(glassCollider)], spawnTargets);

const rawGlb = Buffer.from(await new GLTFExporter().parseAsync(scene, { binary: true }));
const jpegGlb = await reencodeGlbImagesToJpeg(rawGlb);
const { bytes: webpGlb, converted: webpImages } = await reencodeGlbImagesToWebp(jpegGlb);
const { bytes: glb, errors: compressionErrors } = await compressGlbWithStats(webpGlb, { lossy: true });

const exportedJsonLength = jpegGlb.readUInt32LE(12);
const exportedJson = JSON.parse(jpegGlb.subarray(20, 20 + exportedJsonLength).toString('utf8').trim());
const exportedTriangleCount = (exportedJson.meshes || []).reduce((sum, mesh) => sum + (mesh.primitives || []).reduce((meshSum, primitive) => {
  const indexed = primitive.indices == null ? null : exportedJson.accessors[primitive.indices];
  const positions = exportedJson.accessors[primitive.attributes.POSITION];
  return meshSum + (indexed ? indexed.count : positions.count) / 3;
}, 0), 0);

const world = { bounds: NUKETOWN_BOUNDS, colliders, nodes: nav.nodes, glass: glassPanes };
const gameplay = { spawns: picks, anchors: keyLandmarks };
const files = {
  'scene.glb': glb,
  'world.json': JSON.stringify(world),
  'gameplay.json': JSON.stringify(gameplay, null, 2) + '\n',
};

await fs.mkdir(out, { recursive: true });
for (const [name, bytes] of Object.entries(files)) {
  await fs.writeFile(path.join(out, name), bytes);
}

const manifest = {
  schema: 1,
  id: 'nuketown',
  name: '核弹小镇',
  version,
  clientScene: 'gltf',
  sceneAsset: `assets/maps/nuketown/${version}/scene.glb`,
  sceneBytes: glb.length,
  sceneSHA256: sha(glb),
  worldAsset: 'world.json',
  gameplayAsset: 'gameplay.json',
  environment: {
    background: atmosphere.background,
    fogColor: atmosphere.fogColor,
    fogDensity: atmosphere.fogDensity,
  },
};
await fs.writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const pbrSources = JSON.parse(await fs.readFile(path.join(root, 'tools/map-source/terminal-textures/sources.json'), 'utf8'));
const build = {
  schema: 1,
  mapId: 'nuketown',
  version,
  stage: `nuketown-v${version}`,
  source: 'Original procedural geometry authored for Golden Hour: measured cul-de-sac footprints (see tools/map-source/nuketown-plan.mjs), self-designed two-storey house interiors, vehicles, sheds, fences and signage. Zero third-party game geometry or copyrighted textures are included.',
  bounds: NUKETOWN_BOUNDS,
  colliders: colliders.length,
  rotatedColliders: colliders.filter(c => c.yaw).length,
  navigationNodes: nav.nodes.length,
  discardedNodes: nav.discarded,
  drawMeshes: drawMeshes + 1,
  shadowCasters,
  triangleCount: exportedTriangleCount,
  lights: runtimeLamps.length + 1,
  bakedGiLamps: lamps.length,
  halos: halos.length,
  zones,
  glassPanes: glassPanes.length,
  glassCells: glassPanes.reduce((sum, p) => sum + p.nx * p.ny, 0),
  pbrTextures: pbrSources.map(s => ({ id: s.id, license: s.license, url: s.url })),
  compression: {
    extension: 'EXT_meshopt_compression',
    lossless: false,
    quantization: 'KHR_mesh_quantization',
    textures: 'EXT_texture_webp',
    filters: ATTRIBUTE_FILTERS,
    worstError: compressionErrors,
    rawBytes: rawGlb.length,
    jpegGlbBytes: jpegGlb.length,
    webpGlbBytes: webpGlb.length,
    webpImages,
  },
  assets: Object.fromEntries(Object.entries(files).map(([name, b]) => [name, { bytes: Buffer.byteLength(b), sha256: sha(b) }])),
};
await fs.writeFile(path.join(out, 'build.json'), JSON.stringify(build, null, 2) + '\n');

await fs.writeFile(path.join(out, 'LICENSE.txt'),
  'Original procedural 3D map authored for Golden Hour.\n' +
  'Spatial layout (footprints, proportions, flow) is a from-scratch reconstruction based on publicly visible overhead references; zero third-party game geometry, models or copyrighted textures are included.\n\n' +
  'Surface PBR textures (CC0 1.0 Public Domain) sourced from Poly Haven (https://polyhaven.com):\n' +
  pbrSources.map(s => `- ${s.id}: ${s.url} (CC0)`).join('\n') + '\n'
);

console.log(JSON.stringify({
  sceneBytes: glb.length,
  rawBytes: rawGlb.length,
  jpegGlbBytes: jpegGlb.length,
  webpGlbBytes: webpGlb.length,
  worstError: compressionErrors,
  colliders: colliders.length,
  rotatedColliders: build.rotatedColliders,
  nodes: nav.nodes.length,
  discarded: nav.discarded,
  drawMeshes: drawMeshes + 1,
  shadowCasters,
  triangles: exportedTriangleCount,
  lights: runtimeLamps.length + 1,
  bakedGiLamps: lamps.length,
  halos: halos.length,
  glassPanes: glassPanes.length,
  glassCells: glassPanes.reduce((sum, p) => sum + p.nx * p.ny, 0),
  spawns: picks.length,
}, null, 2));
