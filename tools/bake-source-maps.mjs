// Offline import of the user-supplied team deathmatch maps.
import { checkBudget } from './source_bsp/budget.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { installCanvasEnvironment } from './map-source/canvas-env.mjs';
import { compressGlbWithStats } from './map-source/compress-glb.mjs';
import { reencodeGlbImagesToWebp } from './map-source/glb-webp.mjs';
import { createLightHalosMesh } from './map-source/terminal-lighting.mjs';
import { nuketownDaySky } from './map-source/nuketown-lighting.mjs';

const version = '1';
const maps = {
  killhouse: { name: '训练仓库', radius: 44, fogColor: 'c6a579', fogDensity: .009 },
  rust: { name: '锈蚀地带', radius: 47, fogColor: 'd9bf95', fogDensity: .009 },
  favela: { name: '贫民窟', radius: 91, fogColor: 'adc4c6', fogDensity: .0088,
    credits: 'Favela community map by Virtuel. Special thanks to Skill (from maps/de_mw2_favela.txt).' },
  crash: { name: '坠机之地', radius: 84, fogColor: 'dfc79d', fogDensity: .0075 },
};

installCanvasEnvironment();

// Distant, hazy mountain ridges behind the playable rooftops. Bake the
// silhouette into the existing sky canvas, keeping a continuous longitude seam.
function coastalHorizon(canvas) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const haze = ctx.createLinearGradient(0, 0, 0, height / 2);
  haze.addColorStop(0, 'rgba(109, 156, 169, .28)');
  haze.addColorStop(.78, 'rgba(178, 205, 204, .39)');
  haze.addColorStop(1, 'rgba(204, 217, 210, .77)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, width, height);
  for (const [phase, baseline, tint] of [[0, .443, '#b1c5c6'], [1.7, .476, '#9bafb2']]) {
    const slope = ctx.createLinearGradient(0, height*.39, 0, height*.54);
    slope.addColorStop(0, tint);
    slope.addColorStop(1, '#c2cbc6');
    ctx.fillStyle = slope;
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x++) {
      const a = 2*Math.PI*x/width + phase;
      const ridge = .022*Math.sin(5*a) + .012*Math.sin(12*a) + .008*Math.cos(27*a)
        + .003*Math.sin(69*a) + .0018*Math.cos(173*a);
      ctx.lineTo(x, height*(baseline + ridge));
    }
    ctx.lineTo(width, height);
    ctx.fill();
  }
}

function lightScene(scene, { radius }, halos, sun) {
  const indoors = scene.name === 'killhouse';
  scene.userData.ghEnvironment = indoors ? 'indoor' : 'outdoor';
  scene.userData.ghHemisphere = {
    sky: indoors ? [1, .86, .66] : [.64, .79, 1],
    ground: indoors ? [.68, .55, .42] : [.78, .63, .50], intensity: indoors ? 2.38 : 1.46,
  };
  const key = new THREE.DirectionalLight(indoors ? 0xffe7be : 0xffebcb, indoors ? .65 : 3.88);
  key.name = scene.name + '-sun';
  key.position.set(...sun);
  key.lookAt(0, 0, 0);
  key.add(key.target);
  key.target.position.set(0, 0, -1);
  key.userData.ghRender = { castShadow: true };
  key.userData.ghLight = {
    shadow: { bias: -.00045, normalBias: .075, radius: 1.5 },
    shadowCamera: { left: -radius, right: radius, top: radius, bottom: -radius, near: 20, far: 305 },
  };
  const panorama = nuketownDaySky(sun);
  if (scene.name === 'favela') coastalHorizon(panorama);
  if (scene.name === 'rust' || indoors) {
    const ctx = panorama.getContext('2d');
    ctx.fillStyle = indoors ? 'rgba(239, 221, 186, .61)' : 'rgba(176, 159, 124, .39)';
    ctx.fillRect(0, 0, panorama.width, panorama.height);
  }
  const texture = new THREE.CanvasTexture(panorama);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.name = scene.name + '-sky';
  const material = new THREE.MeshBasicMaterial({ map: texture, depthWrite: false, fog: false, toneMapped: false });
  material.name = scene.name + '-sky';
  material.userData.ghRender = { depthWrite: false, fog: false, toneMapped: false, allowOverride: false };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(620, 48, 24).scale(-1, 1, 1).rotateY(Math.PI), material);
  sky.name = material.name;
  // Draw sky behind the opaque depth buffer, before transparent effects.
  sky.userData.ghRender = { castShadow: false, receiveShadow: false, renderOrder: 1000, frustumCulled: false };
  scene.userData.ghLighting = {
    sky: sky.name, sun: key.name, filteredShadows: true, environmentIntensity: indoors ? .17 : .66, viewIntensity: 1,
  };
  scene.add(key, sky);
  if (halos.length) {
    const lamps = createLightHalosMesh(halos.flatMap(pos => [
      { pos, radius: 1.25, color: [1.3, 1.08, .65] },
      { pos, radius: .37, color: [3.5, 3.2, 2.8] },
    ]));
    lamps.userData.ghShader.uniforms.uIntensity = .49;
    lamps.name = 'pendant-lamps';
    scene.add(lamps);
    // Low-frequency scattering through the high windows. Use one bright
    // distant source per end rather than placing a flare in the player's path.
    const beams = createLightHalosMesh([-1, 1].flatMap(sign => [18, 10, 5, 2.8].map((radius, i) => ({
      pos: [0, 19.4, 38.6 * sign], radius, color: [1.65 + i*.25, 1.49 + i*.2, 1.09 + i*.1],
    }))));
    beams.userData.ghShader.uniforms.uIntensity = .63;
    beams.name = 'clerestory-glow';
    scene.add(beams);
  }
}

// Use the existing standard shader and environment, with no extra texture reads.
// Rusted/painted surfaces are largely dielectric, unlike bare steel hardware.
function finish(key) {
  if (/glass|window/.test(key)) return { roughness: .24, metalness: .09 };
  if (/steel|grate|tread|fence/.test(key)) return { roughness: .44, metalness: .39 };
  if (/rust|pipe|barrel/.test(key)) return { roughness: .67, metalness: .14 };
  if (/metal|roof|siding|vehicle/.test(key)) return { roughness: .52, metalness: .18 };
  if (/wood|crate/.test(key)) return { roughness: .68 };
  if (/sand|dirt|plaster|cinder|brick/.test(key)) return { roughness: .97 };
  if (/floor|tile/.test(key)) return { roughness: .63 };
  return { roughness: .85 };
}

async function loadBatch(dir, { id, key, mode }, aoMap) {
  const data = file => fs.readFile(path.join(dir, id + '.' + file));
  const [vertices, indices, pixels] = await Promise.all([data('vertices'), data('indices'), data('png')]);
  const image = await loadImage(pixels);
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.name = key;
  const material = new THREE.MeshStandardMaterial({
    name: key, map: texture, aoMap, ...finish(key), vertexColors: true,
    alphaTest: mode === 'MASK' ? .45 : 0, transparent: mode === 'BLEND',
    side: mode === 'OPAQUE' ? THREE.FrontSide : THREE.DoubleSide,
  });
  if (material.transparent) material.userData.ghRender = { depthWrite: false };
  const geometry = new THREE.BufferGeometry();
  const src = new Float32Array(vertices.buffer, vertices.byteOffset, vertices.length / 4);
  let offset = 0;
  for (const [attr, size] of [['position', 3], ['uv', 2], ['color', 3], ['uv1', 2], ['normal', 3]]) {
    const array = new Float32Array(src.length / 13 * size);
    for (let i = offset, j = 0; i < src.length; i += 13, j += size) array.set(src.subarray(i, i + size), j);
    // AO and bounce are bounded multipliers. Normalized RGB8 uses four
    // aligned bytes per vertex in the GLB instead of three float32 values.
    if (attr === 'color') {
      const rgb = Uint8Array.from(array, v => Math.round(255 * THREE.MathUtils.clamp(v, 0, 1)));
      geometry.setAttribute(attr, new THREE.BufferAttribute(rgb, size, true));
    } else geometry.setAttribute(attr, new THREE.BufferAttribute(array, size));
    offset += size;
  }
  const index = new Uint32Array(indices.buffer, indices.byteOffset, indices.length / 4);
  // Leave 0xffff available for the WebGL 2 primitive restart index.
  const compact = geometry.attributes.position.count <= 65535;
  geometry.setIndex(new THREE.BufferAttribute(compact ? Uint16Array.from(index) : index, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'batch-' + id;
  // Defer broad terrain surfaces until nearby opaque cover has written depth.
  // The flat, upward-only warehouse floor never casts into the sun's back-face pass.
  const floor = key === 'gh/floor_warm' && geometry.attributes.normal.array.every((v, i) => i%3 !== 1 || v > .999);
  const ground = floor || key === 'gh/sand' || key === 'gh/dirt';
  mesh.userData.ghRender = { castShadow: !material.transparent && !floor, receiveShadow: true };
  if (ground) mesh.userData.ghRender.renderOrder = 1;
  return mesh;
}

async function exportMap(input, dir) {
  execFileSync(process.env.PYTHON || 'python3', [path.join(import.meta.dirname, 'source_bsp/bake.py'), input, dir],
    { stdio: 'inherit' });
  const { id, batches, stats, halos, sun } = JSON.parse(await fs.readFile(path.join(dir, 'scene.json')));
  const scene = new THREE.Scene();
  scene.name = id;
  const ao = await loadImage(await fs.readFile(path.join(dir, 'occlusion.png')));
  const canvas = createCanvas(ao.width, ao.height);
  canvas.getContext('2d').drawImage(ao, 0, 0);
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.name = 'irradiance';
  atlas.channel = 1;
  atlas.flipY = false;
  atlas.minFilter = THREE.LinearFilter;
  for (const batch of batches) scene.add(await loadBatch(dir, batch, atlas));
  lightScene(scene, maps[id], halos, sun);
  const raw = Buffer.from(await new GLTFExporter().parseAsync(scene, { binary: true }));
  const opaqueImages = new Set(batches.filter(b => b.mode === 'OPAQUE').map(b => b.key));
  opaqueImages.add(id + '-sky');
  const { bytes } = await reencodeGlbImagesToWebp(raw, { opaqueImages });
  const { bytes: glb, errors } = await compressGlbWithStats(bytes, { lossy: true, losslessUV: true });
  await checkBudget(id, glb);
  const { name, fogColor, fogDensity } = maps[id];
  const dest = 'assets/maps/' + id + '/' + version;
  const manifest = {
    schema: 1, id, name, version, clientScene: 'gltf', sceneAsset: dest + '/scene.glb',
    sceneBytes: glb.length, sceneSHA256: createHash('sha256').update(glb).digest('hex'),
    worldAsset: 'world.json', gameplayAsset: 'gameplay.json', environment: { background: fogColor, fogColor, fogDensity },
  };
  const out = path.resolve(import.meta.dirname, '..', dest);
  await fs.mkdir(out, { recursive: true });
  const write = (file, data) => fs.writeFile(path.join(out, file), data);
  for (const file of ['world.json', 'gameplay.json']) await fs.copyFile(path.join(dir, file), path.join(out, file));
  await write('scene.glb', glb);
  await write('build.json', JSON.stringify({ ...stats, compressionErrors: errors }, null, 2) + '\n');
  await write('LICENSE.txt', [
    'Map source supplied by the project owner: ' + stats.source + '.',
    ...(maps[id].credits ? [maps[id].credits] : []),
    'Original map and embedded asset rights remain with their respective owners.',
    'No redistribution license was supplied. Verify permissions before publication.',
    'Converted for Golden Hour with substitute materials and props for missing dependencies.',
  ].join('\n') + '\n');
  await write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  console.log(id, stats.triangles, 'triangles,', batches.length, 'batches,', glb.length, 'bytes');
}

if (!process.argv[2]) throw Error('Usage: npm run bake-source-maps -- <map.zip|map.bsp> [...]');
for (const input of process.argv.slice(2)) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'golden-hour-bsp-'));
  try { await exportMap(input, dir); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
}
