import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { installCanvasEnvironment } from './map-source/canvas-env.mjs';
import { compressGlb } from './map-source/compress-glb.mjs';
import { harborFinishes, buildCheckpoint, dressPowerHall, buildPowerEquipment, buildPortGantry } from './map-source/grayharbor-architecture.mjs';
import { dressInspection, dressPowerService, dressTriage, dressWard, bakeDetailMarks } from './map-source/grayharbor-dressing.mjs';
import { grayharborLighting, makeSurfaceNormal } from './map-source/grayharbor-lighting.mjs';
import { dressExfil, paintExfil, dressObjectiveConsole } from './map-source/grayharbor-exfil.mjs';
import { districtBuilder } from './map-source/grayharbor-districts.mjs';
import { makeHarborSky, paintHarborYards } from './map-source/grayharbor-surfaces.mjs';

const root = path.resolve(import.meta.dirname, '..');
const version = '2';
const sceneDirectory = `assets/maps/grayharbor/${version}`;
const out = path.join(root, '.local/grayharbor', sceneDirectory);
const cordon = path.resolve(root, '../cordon-local/assets');
const readJSON = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const design = path.join(root, 'docs/design/grayharbor');
const layout = await readJSON(path.join(design, 'layout.json'));
const inventory = await readJSON(path.join(design, 'asset-candidates.json'));
const balances = await fs.readFile(path.join(design, 'balance.json'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const { bounds } = layout;

installCanvasEnvironment();
globalThis.self = globalThis;
globalThis.ProgressEvent = class { constructor(type, props) { Object.assign(this, { type, ...props }); } };
globalThis.createImageBitmap = async blob => {
  const image = await loadImage(Buffer.from(await blob.arrayBuffer()));
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas;
};
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const parse = bytes => loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
const scene = new THREE.Scene();
scene.name = 'grayharbor';
scene.userData.ghEnvironment = 'outdoor';
scene.userData.ghHemisphere = { sky: [.80, .88, 1], ground: [.41, .38, .34], intensity: .94 };
scene.userData.ghLighting = { sky: 'grayharbor-sky', sun: 'grayharbor-sun', environmentIntensity: .49, viewIntensity: .72, filteredShadows: false };
const colliders = [];
const batches = new Map();
const materials = new Map();
const signMaterials = new Map();
const position = new THREE.Vector3();
function material(name, hex, roughness = .89, metalness = 0) {
  if (!materials.has(name)) {
    const value = new THREE.MeshStandardMaterial({ color: hex, roughness, metalness, vertexColors: true });
    value.name = name;
    materials.set(name, value);
  }
  return materials.get(name);
}
const concrete = material('aged-cast-concrete', 0x626968);
const cladding = material('painted-sheet-steel', 0x4e6668, .72, .26);
const safety = material('safety-ochre', 0xf1b85a);
const steel = material('weathered-steel', 0x424c53, .68, .28);
const timber = material('crate-wood', 0x786352);
const light = material('amber-fixture', 0xffd29b);
light.emissive.setHex(0xffad59);
light.emissiveIntensity = .64;
const finishes = harborFinishes(material);
const surfaceNormal = makeSurfaceNormal();
finishes.concrete.normalMap = surfaceNormal;
finishes.concrete.normalScale.setScalar(.68);
const architecture = {
  box, sign, beam, light, finishes, prop, material,
  collider: (x, z, w, d, h) => collisionBox(x, 0, z, w, h, d),
};
const districts = districtBuilder(architecture);

function batch(geometry, mat, matrix = new THREE.Matrix4()) {
  const mesh = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  if (!mesh.getAttribute('normal')) mesh.computeVertexNormals();
  for (const key of Object.keys(mesh.attributes)) {
    if (!['position', 'normal', 'uv', 'color'].includes(key)) mesh.deleteAttribute(key);
  }
  const coords = mesh.getAttribute('position');
  for (const [key, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]]) {
    const attribute = mesh.getAttribute(key);
    const array = new Float32Array(coords.count * size);
    for (let i = 0; i < coords.count; i++) {
      for (let axis = 0; axis < size; axis++) {
        array[i * size + axis] = attribute && attribute.itemSize > axis
          ? attribute.getComponent(i, axis) : Number(key === 'color');
      }
    }
    mesh.setAttribute(key, new THREE.BufferAttribute(array, size));
  }
  mesh.applyMatrix4(matrix);
  if (mat.userData.tileMeters) {
    const scale = mat.userData.tileMeters;
    const normals = mesh.getAttribute('normal'), uv = mesh.getAttribute('uv');
    for (let index = 0; index < coords.count; index++) {
      const nx = Math.abs(normals.getX(index)), ny = Math.abs(normals.getY(index));
      const across = nx > .5 ? coords.getZ(index) : coords.getX(index);
      const vertical = ny > .5 ? coords.getZ(index) : coords.getY(index);
      uv.setXY(index, across / scale, vertical / scale);
    }
  }
  // Millimeter position quantization reduces geometry entropy before meshopt.
  // Keep normals intact so glancing light does not expose quantized shading.
  for (const [key, precision] of [['position', 512], ['uv', 4096], ['color', 1024]]) {
    const values = mesh.getAttribute(key).array;
    for (let i = 0; i < values.length; i++) values[i] = Math.round(values[i] * precision) / precision;
  }
  const center = new THREE.Box3().setFromBufferAttribute(mesh.getAttribute('position')).getCenter(position);
  const sector = Math.floor(center.x / 25) + ':' + Math.floor(center.z / 25);
  const key = mat.uuid + ':' + sector;
  if (!batches.has(key)) batches.set(key, { material: mat, geometry: [] });
  batches.get(key).geometry.push(mesh);
}
function box(x, y, z, w, h, d, mat, solid = false) {
  if (Math.min(w, h, d) <= 0) throw Error('Invalid box dimensions');
  const subdivide = mat === finishes.concrete || mat === finishes.curtain;
  const segments = extent => subdivide ? Math.min(36, Math.ceil(extent / 1.15)) : 1;
  const geometry = new THREE.BoxGeometry(w, h, d, segments(w), segments(h), segments(d))
    .translate(x + w / 2, y + h / 2, z + d / 2);
  batch(geometry, mat);
  if (solid) collisionBox(x, y, z, w, h, d);
}
function collisionBox(x, y, z, w, h, d) {
  colliders.push({ min: [x,y,z], max: [x+w,y+h,z+d] });
}

function beam(start, end, thickness, mat) {
  const from = new THREE.Vector3(...start), to = new THREE.Vector3(...end);
  const direction = to.clone().sub(from);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
  const matrix = new THREE.Matrix4().compose(from.lerp(to, .5), rotation, new THREE.Vector3(1, 1, 1));
  batch(new THREE.BoxGeometry(thickness, direction.length(), thickness), mat, matrix);
}

const propSources = new Map();
const provenance = {};
function excludeTentFloor(mesh) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  const point = new THREE.Vector3();
  const kept = [];
  for (let i=0; i<index.count; i+=3) {
    const corners = [index.getX(i),index.getX(i+1),index.getX(i+2)];
    const underfoot = corners.every(vertex => {
      point.fromBufferAttribute(position, vertex).applyMatrix4(mesh.matrixWorld);
      return point.y >= -.014 && point.y <= .14;
    });
    if (!underfoot) kept.push(...corners);
  }
  return geometry.clone().setIndex(kept);
}
async function assetBytes(entry) {
  const bytes = await fs.readFile(path.join(cordon, entry.file));
  if (digest(bytes) !== entry.sha256) throw Error('CORDON asset changed: ' + entry.file);
  provenance[entry.file] = entry.sha256;
  return bytes;
}
async function prop(name, [x,z,w,d], height, yaw = 0) {
  if (!propSources.has(name)) {
    const entry = inventory.assets.find(asset => asset.usage === name);
    const parsed = await parse(await assetBytes(entry));
    propSources.set(name, parsed.scene);
  }
  const source = propSources.get(name);
  source.rotation.y = yaw;
  source.updateMatrixWorld(true);
  // Fit the frame itself; the guy wires extend beyond the tent footprint.
  const footprint = name === 'fieldTent' ? source.getObjectByName('galv') : source;
  const bounds = new THREE.Box3().setFromObject(footprint);
  const size = bounds.getSize(new THREE.Vector3());
  const transform = new THREE.Matrix4().makeScale(w/size.x, height/size.y, d/size.z)
    .multiply(new THREE.Matrix4().makeTranslation(-bounds.min.x, -bounds.min.y, -bounds.min.z));
  transform.premultiply(new THREE.Matrix4().makeTranslation(x, 0, z));
  source.traverse(mesh => {
    if (!mesh.isMesh || !mesh.geometry.getAttribute('position')?.count) return;
    const binding = mesh.userData.materialBinding || mesh.material.name || 'steel';
    // CORDON stores these graphics in a runtime atlas, not in the prop GLBs.
    // Omit the atlas placeholders and use Grayharbor's own signage.
    if (/^(signF|decalF|meshNet)$/.test(binding) || (name === 'fieldTent' && binding === 'black')) return;
    const finish = {
      galv: [0x707a7b,.68,.32], steel: [0x465052,.65,.28],
      pvc: [0x789287,.78,.04],
      glassT: [0x405c61,.34,.22], burlap: [0x777667,.95,0],
      plastic: [0x7d8981,.76,0],
      black: [0x1a1d1e,.82,0], rubber: [0x262726,.94,0],
      canvas: [0xa3ab98,.94,0], wood: [0x86725c,.87,0],
      chrome: [0x939792,.32,.75], paint: [0x757363,.8,0],
      milpaint: [0x566044,.84,.04], carpaint: [name === 'schoolBus' ? 0xb7a84f : 0x6a6c64,.48,.17],
    }[binding] || [name === 'schoolBus' ? 0xb8b4a3 : 0x78807c,.84,0];
    let mat = material('prop-' + binding + '-' + finish[0].toString(16), finish[0], finish[1], finish[2]);
    if (binding === 'glass' || binding === 'glassT') {
      mat = material('prop-glazing', 0x455e66, .36, .19);
    }
    if (/emAmber|lampWarm|lampTubeF/.test(binding)) mat = light;
    if (/emRed|ledRed/.test(binding)) mat = material('prop-signal-red',0xa34d39,.48,.04);
    if (/ledGreen/.test(binding)) mat = material('prop-signal-green',0x72875c,.5,.02);
    const geometry = name === 'fieldTent' && binding === 'plastic' && mesh.geometry.index
      ? excludeTentFloor(mesh) : mesh.geometry;
    batch(geometry, mat, transform.clone().multiply(mesh.matrixWorld));
  });
}

function wallOpenings(footprint, height, thickness, mat, roof = false) {
  const [x,z,w,d] = footprint.rect;
  for (const wall of ['north','south','west','east']) {
    const horizontal = wall === 'north' || wall === 'south';
    const start = horizontal ? x : z;
    const end = start + (horizontal ? w : d);
    const fixed = wall === 'north' ? z : wall === 'south' ? z+d : wall === 'west' ? x : x+w;
    const openings = footprint.doors.filter(door => door.wall === wall).sort((a,b) => a.at-b.at);
    let cursor = start;
    for (const opening of [...openings, {at:end,width:0}]) {
      const edge = opening.at-opening.width/2;
      const gap = edge-cursor;
      if (gap > .01) {
        if (horizontal) box(cursor,0,fixed-thickness/2,gap,height,thickness,mat,true);
        else box(fixed-thickness/2,0,cursor,thickness,height,gap,mat,true);
      }
      if (opening.width) {
        if (horizontal) box(edge,2.35,fixed-thickness/2,opening.width,height-2.35,thickness,mat,true);
        else box(fixed-thickness/2,2.35,edge,thickness,height-2.35,opening.width,mat,true);
      }
      cursor = opening.at+opening.width/2;
    }
  }
  if (roof) box(x,height,z,w,.22,d,steel,true);
}

const portFile = path.join(root, 'tools/map-source/port-prefabs/library.glb');
const port = (await parse(await fs.readFile(portFile))).scene;
port.updateMatrixWorld(true);
function container(footprint, name, through) {
  const [x,z,w,d] = footprint.rect;
  if (through) {
    wallOpenings(footprint, 2.58, .13, cladding, true);
    for (let n = .14; n < w; n += .29) {
      for (const zz of [z-.075, z+d+.02]) box(x+n,.12,zz,.07,2.38,.055,steel);
    }
    return;
  }
  const source = port.getObjectByName(name);
  if (!source) throw Error('Missing cargo prefab ' + name);
  const sourceBounds = new THREE.Box3().setFromObject(source);
  const size = sourceBounds.getSize(new THREE.Vector3());
  const tr = new THREE.Matrix4().makeTranslation(x, 0, z)
    .multiply(new THREE.Matrix4().makeScale(w/size.x, 1, d/size.z))
    .multiply(new THREE.Matrix4().makeTranslation(-sourceBounds.min.x, -sourceBounds.min.y, -sourceBounds.min.z));
  source.traverse(mesh => {
    if (!mesh.isMesh) return;
    const m = mesh.material;
    const key = 'cargo-' + m.uuid;
    if (!materials.has(key)) {
      const copy = m.clone();
      copy.vertexColors = true;
      materials.set(key, copy);
    }
    batch(mesh.geometry, materials.get(key), tr.clone().multiply(mesh.matrixWorld));
  });
  colliders.push({min:[x,0,z],max:[x+w,2.59,z+d]});
}

for (const item of layout.footprints) {
  const [x,z,w,d] = item.rect;
  if (item.kind === 'interior') {
    wallOpenings(item, 5.3, .25, finishes.concrete, true);
    dressPowerHall(item, architecture);
    const mainBank = layout.footprints.find(part => part.id === 'power-equipment-west');
    dressPowerService(item, mainBank, architecture);
    districts.powerService(item);
  } else if (item.kind === 'container' || item.kind === 'container-through') {
    const name = {'cargo-1':'container-blue','cargo-2':'container-red','cargo-4':'container-grey'}[item.id];
    container(item, name, item.kind === 'container-through');
  } else if (item.kind === 'tent') {
    await prop('fieldTent', item.rect, 3.1, d>w ? Math.PI/2 : 0);
    // Short side curtains fill the gaps in the canvas without protruding past the frame.
    const { curtain } = finishes;
    const openAtSides = item.doors[0].wall === 'west';
    if (openAtSides) {
      box(x+.70,0,z+.52,w-1.40,1.74,.047,curtain,true);
      box(x+.70,0,z+d-.57,w-1.40,1.74,.047,curtain,true);
    } else {
      box(x+.52,0,z+.70,.047,1.74,d-1.40,curtain,true);
      box(x+w-.57,0,z+.70,.047,1.74,d-1.40,curtain,true);
    }
    if (item.id === 'triage') await dressTriage(item.rect, architecture);
    if (item.id === 'ward') await dressWard(item.rect, architecture);
  } else if (item.kind === 'vehicle') {
    const name = item.id === 'south-bus' ? 'schoolBus' : item.id === 'medical-ambo' ? 'ambo' : 'armyTruck';
    await prop(name, item.rect, name === 'schoolBus' ? 3.25 : 2.85, Math.PI/2);
    colliders.push({min:[x,0,z],max:[x+w,2.85,z+d]});
  } else if (item.id === 'radio-backdrop') {
    districts.relay(item);
  } else if (item.kind === 'dispatch') {
    districts.dispatch(item);
  } else if (item.kind === 'transfer') {
    districts.transfer(item);
  } else if (item.kind === 'canopy' || item.kind === 'loading') {
    districts.canopy(item);
  } else if (/^cover-f[124]$/.test(item.id)) {
    districts.barrier(item);
  } else if (item.id.startsWith('power-equipment-')) {
    buildPowerEquipment(item, architecture);
  } else {
    const tall = item.kind === 'occluder';
    const top = tall ? 2.85 : .98;
    const anchor = item.id.startsWith('spawn-') || item.id.includes('baffle') || item.id.includes('service-screen');
    box(x,0,z,w,top,d,anchor ? concrete : tall ? cladding : timber,true);
    if (anchor) box(x,top-.14,z,w,.14,d,steel);
    else if (tall) {
      for (let rib = .35; rib < w; rib += .75) box(x+rib,.18,z-.04,.055,top-.3,.045,steel);
    } else {
      box(x-.025,.13,z-.025,w+.05,.095,d+.05,steel);
      box(x-.025,top-.08,z-.025,w+.05,.075,d+.05,steel);
    }
  }
}

for (const [name, rect, height] of [
  ['generator',[-47,-40,2.6,1.6],1.7], ['distBoard',[-54,-44,1.8,.5],2],
  ['tower',[54,-45,2.8,3.1],12], ['lightTower',[-16,14,1.4,1.3],6],
  ['lightTower',[14,-12,1.4,1.3],6],
  ['supplyStack',[52,30.5,2.7,1.7],1.4], ['boomGate',[-7,49,9,.7],2.2],
  ['helicopter',[-21,-67,17,10],4.8],
]) await prop(name, rect, height);

buildCheckpoint(layout.architecture.checkpoint, architecture);
dressInspection(layout.architecture.checkpoint, architecture);
districts.fixture(-7.4, 4.19, 31.63, {...districts.amber, width:1.4});
districts.fixture(7.1, 4.19, 31.63, {...districts.amber, width:1.4});
districts.fixture(-13.45,2.19,34.30,{...districts.amber,width:1.46});
for (const [x,z] of [[-5.18,22.65],[5.17,22.65],[-5.18,18.5],[5.17,18.5]]) districts.bollard(x,z);
for (const item of layout.architecture.gantry) buildPortGantry(item, architecture);
const exfil = layout.objectives.find(item => item.id === 'P3');
dressExfil(exfil, architecture);
const lighting = grayharborLighting(layout, colliders, districts);

let seed = 1492;
const random = () => ((seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 4294967296);
const ground = createCanvas(1536, 1536);
const groundLights = [[-3,31,4,3], [4,31,4,3], [-9,33,4,3], [7,27,4,3], [-40,22,7,4], [43,25,6,4], [46,-33,8,6]];
const ctx = ground.getContext('2d');
const gx = x => (x-bounds.minX)/(bounds.maxX-bounds.minX)*ground.width;
const gz = z => (z-bounds.minZ)/(bounds.maxZ-bounds.minZ)*ground.height;
function groundFill(rect, fill) {
  const [x,z,w,d] = rect;
  ctx.fillStyle = fill;
  ctx.fillRect(gx(x),gz(z),gx(x+w)-gx(x),gz(z+d)-gz(z));
}
ctx.fillStyle = '#656a67';
ctx.fillRect(0,0,ground.width,ground.height);
for (const zone of layout.zones) groundFill(zone.rect, {A:'#686761',B:'#697266',C:'#626565',D:'#666e70',E:'#677275',F:'#74746c'}[zone.id]);
for (const road of layout.roads) groundFill(road, '#4d575c');
const roughness = paintHarborYards(ctx, gx, gz, layout);
paintExfil(ctx, gx, gz, exfil);
for (let i=0;i<133000;i++) {
  ctx.fillStyle = random() > .51 ? 'rgba(195,199,199,.095)' : 'rgba(11,19,23,.115)';
  ctx.fillRect(random()*1536,random()*1536,random()*2.5+.4,random()*2+.4);
}
const { checkpoint } = layout.architecture;
groundFill(checkpoint.rect, '#5e615d');
const [gateX, gateZ, gateWidth, gateDepth] = checkpoint.rect;
const gateShade = ctx.createLinearGradient(0, gz(gateZ - 1), 0, gz(gateZ + gateDepth + 1.65));
for (const [stop, opacity] of [[0,0],[.14,.24],[.82,.29],[1,0]]) {
  gateShade.addColorStop(stop, `rgba(18,28,38,${opacity})`);
}
groundFill([gateX - .55,gateZ - 1,gateWidth + 1.1,gateDepth + 2.65], gateShade);
const foundation = [...layout.footprints.filter(item => !['interior', 'tent'].includes(item.kind)), {rect:checkpoint.booth},
  ...checkpoint.dividers.map(([x,z,w]) => ({ rect: [x,z,w,.62] }))];
for (const item of foundation) {
  const [x,z,w,d] = item.rect;
  for (let r=7;r>0;r--) {
    const s=r*.17;
    groundFill([x-s,z-s,w+s*2,d+s*2],'rgba(22,31,38,.063)');
  }
}
for (let i=0;i<160;i++) {
  ctx.fillStyle='rgba(92,123,140,.11)';
  ctx.beginPath();
  ctx.ellipse(random()*1536,random()*1536,random()*36+2,random()*12+3,random()*7,0,Math.PI*2);
  ctx.fill();
}
ctx.strokeStyle='#bdba96';
ctx.lineWidth=3;
ctx.setLineDash([24,14]);
for (const x of [-24,25]) { ctx.beginPath();ctx.moveTo(gx(x),gz(-22));ctx.lineTo(gx(x),gz(42));ctx.stroke(); }
ctx.setLineDash([]);
bakeDetailMarks(ctx, gx, gz, layout);
for (const x of [-41.9,-40.1]) groundFill([x,-37.65,.16,9.45], '#8d7952');
for (const [x,z,w,d] of groundLights) {
  const cx = gx(x), cy = gz(z);
  ctx.save();
  ctx.translate(cx,cy);
  ctx.scale((gx(x+w)-cx)/100, (gz(z+d)-cy)/100);
  const glow = ctx.createRadialGradient(0,0,3,0,0,100);
  glow.addColorStop(0, 'rgba(237,164,81,.44)');
  glow.addColorStop(.46, 'rgba(221,161,101,.22)');
  glow.addColorStop(1, 'rgba(220,164,105,0)');
  ctx.fillStyle=glow;
  ctx.fillRect(-100,-100,200,200);
  ctx.restore();
}
const wardMark = (x,z,text) => {
  ctx.save();
  ctx.translate(gx(x), gz(z));
  ctx.textAlign = 'center';
  ctx.fillStyle = '#cac4a9';
  ctx.font = 'bold 27px sans-serif';
  ctx.fillText(text, 0, 0);
  ctx.restore();
};
wardMark(0, 36, 'GATE 03');
wardMark(-8.1, 24.2, 'MED');
wardMark(8.4, 24.2, 'CARGO');
wardMark(-42,-25,'POWER');
wardMark(45,-22,'COMMS');
lighting.shadeGround(ctx, bounds);
const texture = new THREE.CanvasTexture(ground);
texture.userData.mimeType = 'image/jpeg';
texture.colorSpace = THREE.SRGBColorSpace;
const groundNormal = surfaceNormal.clone();
groundNormal.channel = 1;
const roughnessMap = new THREE.CanvasTexture(roughness);
roughnessMap.userData.mimeType = 'image/jpeg';
const terrain = new THREE.MeshStandardMaterial({map:texture,normalMap:groundNormal,roughnessMap,roughness:1,metalness:.06});
terrain.normalScale.setScalar(.37);
terrain.name = 'grayharbor-baked-asphalt';
const groundGeometry = new THREE.PlaneGeometry(132,112).rotateX(-Math.PI/2);
const detailUV = groundGeometry.getAttribute('uv').clone();
for (let i = 0; i < detailUV.count; i++) {
  detailUV.setXY(i, detailUV.getX(i)*127, detailUV.getY(i)*107);
}
groundGeometry.setAttribute('uv1', detailUV);
const floor = new THREE.Mesh(groundGeometry, terrain);
scene.add(floor);
colliders.push({min:[-66,-.32,-56],max:[66,0,56]});
function stanchion(x,z,h) {
  box(x-.24,0,z-.24,.48,.09,.48,concrete);
  box(x-.085,.09,z-.085,.17,h,.17,steel);
  box(x-.44,h-.18,z-.14,.88,.23,.28,light);
}

stanchion(-42,21,4.2);
stanchion(45,-34,4.8);
stanchion(8,7,4.6);

function sign(text, x, y, z, width, hex, height = width / 4, plate = false, yaw = 0) {
  const key = [text, hex, height / width, plate].join('/');
  if (!signMaterials.has(key)) {
    const pixels = Math.max(128, Math.min(960, Math.round(96 * width / height)));
    const canvas = createCanvas(pixels, 96), paint = canvas.getContext('2d');
    paint.fillStyle = '#182630'; paint.fillRect(0,0,pixels,96);
    paint.strokeStyle = hex; paint.lineWidth = 3; paint.strokeRect(4,4,pixels-8,88);
    paint.fillStyle = hex; paint.fillRect(12,14,5,68);
    paint.textAlign = 'center'; paint.textBaseline = 'middle';
    paint.font = 'bold 57px "PingFang SC", "Helvetica Neue", sans-serif';
    paint.fillText(text, (pixels+12)/2, 49, pixels-43);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.userData.mimeType = 'image/jpeg';
    const face = plate
      ? new THREE.MeshStandardMaterial({ map:texture, roughness:.78, emissive:0x586573, emissiveMap:texture, emissiveIntensity:.75 })
      : new THREE.MeshBasicMaterial({ map:texture });
    face.name = 'sector-sign';
    signMaterials.set(key, face);
  }
  const face = signMaterials.get(key);
  batch(new THREE.PlaneGeometry(width, height).rotateY(yaw).translate(x,y,z), face);
}
const boundary = [
  [-66,-56,132,.24],[-66,55.76,132,.24],[-66,-56,.24,112],[65.76,-56,.24,112],
];
for (const [x,z,w,d] of boundary) {
  box(x,0,z,w,3.6,d,cladding,true);
  const horizontal = w > d;
  box(x-.08,3.47,z-.08,w+.16,.13,d+.16,steel);
  box(x-.025,0,z-.025,w+.05,.36,d+.05,concrete);
  for (let offset=2.4; offset<(horizontal?w:d)-2.4; offset+=7.8) {
    const xx = horizontal ? x+offset : x-.08;
    const zz = horizontal ? z-.08 : z+offset;
    box(xx,.34,zz,horizontal?.19:w+.16,3.11,horizontal?d+.16:.19,steel);
  }
}
const skyline = material('distant-warehouse',0x445764);
const skylineRoof = material('distant-roof',0x3b4c5b);
for (const [x,z,w,h,depth] of [
  [-94,-87,32,7,12], [-54,-84,28,9,16], [-21,-93,24,8,14], [14,-91,23,12,15],
  [45,-89,32,7,18], [76,-74,15,10,28], [74,-37,18,7,28], [78,2,28,9,27], [81,42,22,8,27],
]) {
  box(x,-.1,z,w,h,depth,skyline);
  box(x-.3,h-.1,z-.4,w+.6,.58,depth+.8,skylineRoof);
  const front = z+depth;
  const end = x+w;
  box(x+.7,h*.64,front,w-1.4,.94,.13,skylineRoof);
  box(x+.63,h*.64+.92,front,w-1.26,.16,.36,steel);
  for (let post=x+1.37; post<end-1; post+=2.35) {
    box(post,h*.64,front+.13,.10,.94,.075,cladding);
  }
  for (const point of [x+w*.22,x+w*.65]) {
    box(point,h+.40,z+depth*.35,w*.12,.56,depth*.18,skylineRoof);
    box(point+.10,h+.96,z+depth*.35+.10,w*.12-.2,.36,depth*.18-.2,skyline);
  }
}
for (const item of [...layout.objectives, ...layout.supplies]) {
  if (item === exfil) continue;
  if (item.id === 'P1' || item.id === 'P2') {
    dressObjectiveConsole(item, architecture);
    continue;
  }
  const [x,z]=item.point;
  const sign = item.id[0] === 'M' ? material('medical-light',0xddf1e3) : safety;
  box(x-.38,.01,z-.38,.76,.055,.76,sign);
  box(x-.07,0,z-.07,.14,1.05,.14,steel);
  box(x-.26,1.05,z-.26,.52,.26,.52,light);
}

const skyTexture = new THREE.CanvasTexture(makeHarborSky());
skyTexture.colorSpace = THREE.SRGBColorSpace;
skyTexture.userData.mimeType = 'image/jpeg';
const skyMat = new THREE.MeshBasicMaterial({map:skyTexture,depthWrite:false,fog:false,toneMapped:false});
skyMat.userData.ghRender = {depthWrite:false,fog:false,toneMapped:false,allowOverride:false};
const dome = new THREE.Mesh(new THREE.SphereGeometry(450,28,16).scale(-1,1,1).rotateY(Math.PI),skyMat);
dome.name = 'grayharbor-sky';
dome.userData.ghRender = {renderOrder:-1000,frustumCulled:false};
scene.add(dome);
const sun = new THREE.DirectionalLight(0xffd9ad, 1.66);
sun.name = 'grayharbor-sun';
sun.position.set(-55,26,-36);
sun.lookAt(0,0,0);
sun.target.position.set(0,0,-1);
sun.add(sun.target);
scene.add(sun);
const fill = new THREE.DirectionalLight(0xbfd5f1, .42);
fill.position.set(14,22,38);
fill.lookAt(0,0,0);
fill.target.position.set(0,0,-1);
fill.add(fill.target);
scene.add(fill);

let triangles = 0;
for (const {material, geometry} of batches.values()) {
  const detail = mergeVertices(mergeGeometries(geometry),1e-5);
  lighting.shadeGeometry(detail, material);
  const mesh = new THREE.Mesh(detail, material);
  mesh.name = material.name;
  triangles += mesh.geometry.index.count / 3;
  scene.add(mesh);
}
if (triangles > 800000) throw Error('Static geometry exceeds the 800k triangle budget: ' + triangles);

// Offline collision clearance for the largest enemy. The sparse, shared graph
// is independent of renderer quality and avoids scanning the source meshes.
const blockers = colliders.filter(box => box.max[1] > .25 && box.min[1] < 2);
function clear(a,b) {
  return blockers.every(({min,max}) => {
    let start=0,end=1;
    for (const axis of [0,2]) {
      const delta=b[axis]-a[axis], lo=min[axis]-.43, hi=max[axis]+.43;
      if (Math.abs(delta)<1e-9) { if(a[axis]<lo || a[axis]>hi) return true; }
      else {const l=(lo-a[axis])/delta,h=(hi-a[axis])/delta;start=Math.max(start,Math.min(l,h));end=Math.min(end,Math.max(l,h));}
      if(start>end)return true;
    }
    return false;
  });
}
let nodes=[];
const grid = new Map();
const spacing=1.5;
for(let z=-36;z<=36;z++)for(let x=-43;x<=43;x++){
  const pos=[x*spacing,0,z*spacing];
  if(!clear(pos,pos))continue;
  grid.set(x+':'+z,nodes.length);nodes.push({pos,links:[]});
}
for(const node of nodes) {
  const [x,,z]=node.pos.map(value=>value/spacing);
  for(const dx of [-1,0,1])for(const dz of [-1,0,1]) {
    if(!dx&&!dz)continue;
    const index=grid.get((x+dx)+':'+(z+dz));
    if(index!==undefined&&clear(node.pos,nodes[index].pos))node.links.push(index);
  }
}
const seen=new Set(), components=[];
for(let index=0;index<nodes.length;index++){
  if(seen.has(index))continue;
  const component=[index]; seen.add(index);
  for(let i=0;i<component.length;i++)for(const next of nodes[component[i]].links)if(!seen.has(next)){seen.add(next);component.push(next);}
  components.push(component);
}
components.sort((a,b)=>b.length-a.length);
const main=components[0],remap=new Map(main.map((id,i)=>[id,i]));
nodes=main.map(id=>({pos:nodes[id].pos,links:nodes[id].links.filter(next=>remap.has(next)).map(next=>remap.get(next))}));
const positionOf = ([x,z]) => [x,0,z];
const linked = position => nodes.some(node => Math.hypot(position[0]-node.pos[0],position[2]-node.pos[2])<3 && clear(position,node.pos));
const spawns = [[-3,41],[0,41],[3,41],[0,44]].map(pos=>({pos:positionOf(pos),yaw:0,team:0,role:'pve'}));
const anchors = Object.fromEntries([
  ...layout.objectives.map(item => [item.id,[positionOf(item.point)]]),
  ...layout.supplies.map(item => [item.id,[positionOf(item.point)]]),
  ...layout.spawns.map(item => [item.id,[positionOf(item.point)]]),
]);
for (const point of [...Object.values(anchors).flat(), ...spawns.map(s=>s.pos)]) {
  if (!linked(point)) throw Error('Missing connected nav route at ' + point.join(','));
}
for (const [name, waypoints] of Object.entries(layout.routes)) {
  const route = waypoints.map(positionOf);
  for (let i = 1; i < route.length; i++) {
    if (!clear(route[i - 1], route[i])) {
      throw Error(`Blocked ${name} route between ${waypoints[i - 1]} and ${waypoints[i]}`);
    }
  }
}

const raw = Buffer.from(await new GLTFExporter().parseAsync(scene,{binary:true}));
const glb = await compressGlb(raw);
const manifest = {
  schema:1,id:'grayharbor',name:'灰港隔离区',version,clientScene:'gltf',
  sceneAsset:`${sceneDirectory}/scene.glb`,sceneBytes:glb.length,sceneSHA256:digest(glb),
  worldAsset:'world.json',gameplayAsset:'gameplay.json',
  environment:{background:'6c747a',fogColor:'6c747a',fogDensity:.0064},
};
await fs.mkdir(out,{recursive:true});
const actorAssets={};
for (const [type, family] of [['walker',1],['runner',4],['brute',6]]) {
  actorAssets[type]={};
  for (const level of [2,3]) {
    const entry=inventory.assets.find(item=>item.file.includes('zombie-'+type+'-'+family+'-'+level+'-'));
    const bytes=await assetBytes(entry);
    const file=type+'-lod'+level+'.glb';
    await fs.writeFile(path.join(out,file),bytes);
    actorAssets[type][level]={file,bytes:bytes.length,sha256:digest(bytes)};
  }
}
await fs.writeFile(path.join(out,'scene.glb'),glb);
await fs.writeFile(path.join(out,'world.json'),JSON.stringify({bounds,colliders,nodes}));
await fs.writeFile(path.join(out,'gameplay.json'),JSON.stringify({spawns,anchors}));
await fs.writeFile(path.join(out,'manifest.json'),JSON.stringify(manifest));
await fs.writeFile(path.join(out,'balance.json'),balances);
await fs.writeFile(path.join(out,'actors.json'),JSON.stringify(actorAssets));
await fs.writeFile(path.join(out,'build.json'),JSON.stringify({triangles,drawChunks:batches.size+4,navigationNodes:nodes.length,colliders:colliders.length,bytes:glb.length,cordonSources:provenance},null,2));
await fs.writeFile(path.join(out,'LICENSE.txt'),'Local game development preview. Original asset rights remain with their respective owners.\n');
await fs.writeFile(path.join(out,'../../catalog.json'),JSON.stringify({schema:1,defaultMap:'grayharbor',defaultMode:'zombie-coop',maps:[{id:'grayharbor',version}]}));
console.log({bytes:glb.length,triangles,navigationNodes:nodes.length,drawChunks:batches.size+4,colliders:colliders.length});
