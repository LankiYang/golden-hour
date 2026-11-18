// Offline authoring only. npm ci && npm run bake-map; no browser/GPU required.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createCanvas } from '@napi-rs/canvas';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { buildOriginalSublevel07 } from './map-source/sublevel-07.js';
import { installCanvasEnvironment } from './map-source/canvas-env.mjs';
import { sublevelTdm, sublevelTdmGameplay, buildSublevelTdm } from './map-source/sublevel-07-tdm.mjs';

const root = path.resolve(import.meta.dirname, '..');
const tdm = !process.argv.includes('--original');
const version = tdm ? sublevelTdm.version : '2';
const out = path.join(root, `assets/maps/sublevel-07/${version}`);
installCanvasEnvironment();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera();
console.log(`Building SUBLEVEL 07/${version} geometry and textures offline…`);
const source = buildOriginalSublevel07({ ctx: { botCtx: { scene }, gfx: {
  camera, renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
} } }, tdm ? sublevelTdm : undefined);
if (tdm) buildSublevelTdm(source);

// GLB carries standard PBR materials; bake the original custom floor's paint
// and puddle blend into base color/roughness, retaining world-aligned markings.
const smooth = (a, b, x) => { const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const imagePixels = c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
const albedo = source.floorTextures.map.image, orm = source.floorTextures.orm.image;
const basePixels = imagePixels(albedo), ormPixels = imagePixels(orm);
const paintPixels = imagePixels(source.paintC), puddlePixels = imagePixels(source.puddleC);
const width = source.paintC.width, height = source.paintC.height;
const base = createCanvas(width, height), rough = createCanvas(width, height);
const baseImage = base.getContext('2d').createImageData(width, height);
const roughImage = rough.getContext('2d').createImageData(width, height);
const toLinear = value => THREE.ColorManagement.colorSpaceToWorking(new THREE.Color().setRGB(value / 255, value / 255, value / 255), THREE.SRGBColorSpace).r;
const toSRGB = value => Math.round(THREE.ColorManagement.workingToColorSpace(new THREE.Color(value, value, value), THREE.SRGBColorSpace).r * 255);
const lut = Array.from({ length: 256 }, (_, i) => toLinear(i));
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const i = (y * width + x) * 4;
  const j = ((Math.floor(y / height * 18 / 4 * albedo.height) % albedo.height) * albedo.width + Math.floor(x / width * 26 / 4 * albedo.width) % albedo.width) * 4;
  const p = (Math.floor(y / height * source.puddleC.height) * source.puddleC.width + Math.floor(x / width * source.puddleC.width)) * 4;
  const damp = smooth(.40, .56, puddlePixels[p] / 255), wet = smooth(.515, .575, puddlePixels[p] / 255);
  const alpha = paintPixels[i + 3] / 255 * .92;
  for (let channel = 0; channel < 3; channel++) {
    const color = THREE.MathUtils.lerp(lut[basePixels[j + channel]], lut[paintPixels[i + channel]] * (.75 + 1.5 * lut[basePixels[j + 1]]), alpha) * (1 - .58 * damp);
    baseImage.data[i + channel] = toSRGB(color);
  }
  baseImage.data[i + 3] = 255;
  roughImage.data[i] = 255;
  roughImage.data[i + 1] = Math.round(Math.max(.2, THREE.MathUtils.lerp(ormPixels[j + 1] / 255 * (1 - .45 * damp), .03, wet)) * 255);
  roughImage.data[i + 2] = 0;
  roughImage.data[i + 3] = 255;
}
base.getContext('2d').putImageData(baseImage, 0, 0);
rough.getContext('2d').putImageData(roughImage, 0, 0);
const floorMat = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(base), roughnessMap: new THREE.CanvasTexture(rough), roughness: 1 });
floorMat.map.colorSpace = THREE.SRGBColorSpace;
const uv = source.floor.geometry.attributes.uv, pos = source.floor.geometry.attributes.position;
for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + 13) / 26, 1 - (pos.getZ(i) + 9) / 18);
source.floor.material = floorMat;

// Decorative shaders stay explicit scene data. The generic loader restores
// their material properties; map construction code never ships to players.
source.cone.name = 'volumetric-light-shaft';
source.cone.userData.ghShader = {
  vertex: source.cone.material.vertexShader, fragment: source.cone.material.fragmentShader,
  uniforms: { uT: 0, uRot: 0, uK: 1 },
};
source.cone.material = new THREE.MeshBasicMaterial({ color: 0xa0c7ff, transparent: true, opacity: .06, side: THREE.DoubleSide, depthWrite: false });
source.dust.name = 'light-shaft-dust';
source.dust.userData.ghPoints = { size: .014, additive: true, depthWrite: false, opacity: .6 };
scene.name = 'sublevel-07';
const lights = [];
scene.traverse(object => {
  object.userData.ghRender = { castShadow: object.castShadow, receiveShadow: object.receiveShadow, renderOrder: object.renderOrder };
  if (object.isLight) {
    object.userData.ghLight = { decay: object.decay, shadow: object.shadow ? {
      bias: object.shadow.bias, normalBias: object.shadow.normalBias, radius: object.shadow.radius,
    } : {} };
    if (object.target) lights.push(object);
  }
  for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
    if (material) material.userData.ghRender = { depthWrite: material.depthWrite, polygonOffset: material.polygonOffset, polygonOffsetFactor: material.polygonOffsetFactor, polygonOffsetUnits: material.polygonOffsetUnits };
  }
});
for (const object of lights) {
  const targetPosition = object.target.position.clone();
  object.target.removeFromParent();
  object.lookAt(targetPosition);
  object.add(object.target);
  object.target.position.set(0, 0, -1);
}
const duration = 2 * Math.PI / 1.5;
const times = [0, duration / 4, duration / 2, duration * .75, duration];
const rotations = times.flatMap(t => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t * 1.5).toArray());
const clip = new THREE.AnimationClip('ventilation', duration, [new THREE.QuaternionKeyframeTrack('ventilation-fan.quaternion', times, rotations)]);
const glb = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: false, animations: [clip] });
await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(out, 'scene.glb'), Buffer.from(glb));

// Use the exact original solid() boxes for both server and prediction.
const colliders = source.colliders.map(c => ({ min: c.slice(0, 3), max: c.slice(3), noMove: false, noRay: false }));
const blocked = (x, z) => colliders.some(c => x + .34 > c.min[0] && x - .34 < c.max[0] && z + .34 > c.min[2] && z - .34 < c.max[2] && 1.8 > c.min[1] + .002 && .015 < c.max[1] - .002);
const bounds = tdm ? sublevelTdm.bounds : { minX: -12.65, maxX: 12.65, minZ: -8.65, maxZ: 8.65 };
const nodes = [], grid = new Map();
for (let z = Math.ceil(bounds.minZ); z <= Math.floor(bounds.maxZ); z++) for (let x = Math.ceil(bounds.minX); x <= Math.floor(bounds.maxX); x++) {
  if (blocked(x, z)) continue;
  grid.set(`${x},${z}`, nodes.length);
  nodes.push({ pos: [x, 0, z], links: [] });
}
for (const node of nodes) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
  if (!dx && !dz) continue;
  const [x, , z] = node.pos, other = grid.get(`${x + dx},${z + dz}`);
  if (other === undefined) continue;
  if (Array.from({ length: 8 }, (_, i) => (i + 1) / 8).some(t => blocked(x + dx * t, z + dz * t))) continue;
  node.links.push(other);
}
await fs.writeFile(path.join(out, 'world.json'), JSON.stringify({ bounds, colliders, nodes }));
if (tdm) await fs.writeFile(path.join(out, 'gameplay.json'), JSON.stringify(sublevelTdmGameplay(), null, 2) + '\n');

const library = new THREE.Scene();
for (const prop of source.props) {
  const copy = prop.clone(true), box = new THREE.Box3().setFromObject(copy), center = box.getCenter(new THREE.Vector3());
  copy.position.set(-center.x, -box.min.y, -center.z);
  library.add(copy);
}
await fs.writeFile(path.join(out, 'props.glb'), Buffer.from(await new GLTFExporter().parseAsync(library, { binary: true })));
const sourceFiles = ['tools/map-source/sublevel-07.js', 'tools/bake-map.mjs', ...(tdm ? ['tools/map-source/sublevel-07-tdm.mjs'] : [])];
const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async name => [name, createHash('sha256').update(await fs.readFile(path.join(root, name))).digest('hex')])));
const report = { schema: 1, mapId: 'sublevel-07', version, source: 'fable52-fps-repro/demos/04-fps', sourceHash: sourceHashes[sourceFiles[0]], sourceHashes, threeRevision: THREE.REVISION,
  colliders: colliders.length, navigationNodes: nodes.length, reusableProps: source.props.map(p => ({ name: p.name, kind: p.userData.assetKind })),
  assets: {} };
for (const name of ['scene.glb', 'props.glb', 'world.json', 'gameplay.json']) {
  const data = await fs.readFile(path.join(out, name));
  report.assets[name] = { bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}
await fs.writeFile(path.join(out, 'build.json'), JSON.stringify(report, null, 2) + '\n');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'assets/maps/sublevel-07/2/manifest.json'), 'utf8'));
manifest.name = '地下变电站';
manifest.version = version;
manifest.sceneAsset = `assets/maps/sublevel-07/${version}/scene.glb`;
manifest.sceneSHA256 = report.assets['scene.glb'].sha256;
manifest.sceneBytes = report.assets['scene.glb'].bytes;
await fs.writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
await fs.copyFile(path.join(root, 'docs/third-party/fable52-fps-repro-MIT.txt'), path.join(out, 'LICENSE.txt'));
source();
console.log(JSON.stringify(report, null, 2));
