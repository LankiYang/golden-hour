import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { installCanvasEnvironment } from './map-source/canvas-env.mjs';
import { compressGlb } from './map-source/compress-glb.mjs';
import { shipmentSky } from './map-source/shipment-sky.mjs';
import { shipmentLighting } from './map-source/shipment-lighting.mjs';
import { groundNavigation } from './map-source/shipment.mjs';
import { harborFinishes, dressPowerHall } from './map-source/grayharbor-architecture.mjs';
import { World } from '../client/simulation.js';

const root = path.resolve(import.meta.dirname, '..');
const layoutPath = 'docs/plans/sublevel-07-defusal-layout.json';
const libraryPath = 'tools/map-source/port-prefabs/library.glb';
const read = file => fs.readFile(path.join(root, file));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const layout = JSON.parse(await read(layoutPath));
const id = layout.id, version = '1';
const base = 'assets/maps/' + id + '/' + version;
const out = path.join(root, base);
const { bounds, regions, gates } = layout;
installCanvasEnvironment();
globalThis.self = globalThis;
globalThis.ProgressEvent = class { constructor(type, props) { Object.assign(this, {type}, props); } };
globalThis.createImageBitmap = async blob => {
  const image = await loadImage(Buffer.from(await blob.arrayBuffer()));
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas;
};
const library = (await new GLTFLoader().parseAsync(Uint8Array.from(await read(libraryPath)).buffer, '')).scene;
const scene = new T.Scene(), colliders = [], batches = new Map();
scene.name = id;
scene.userData.ghHemisphere = { sky: [.81, .89, 1], ground: [.52, .45, .35], intensity: 1.42 };
scene.userData.ghLighting = { sky: 'northline-sky', sun: 'northline-sun', environmentIntensity: .63, viewIntensity: .84, filteredShadows: true };
function material(name, color, roughness = .9, metalness = 0) {
  const mat = new T.MeshStandardMaterial({ color, roughness, metalness, vertexColors: true });
  mat.name = name;
  return mat;
}
const f = harborFinishes(material);
const teal = material('pump-enamel', 0x557f79, .76, .19);
const red = material('oxide-safety', 0xa54b32);
const steel = material('pipe-steel', 0x6b7575, .62, .25);
const lamp = material('warm-fixtures', 0xffdda1);
lamp.emissive.setHex(0xffc87c); lamp.emissiveIntensity = 1.75;
function batch(geometry, mat, matrix) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  if (matrix) g.applyMatrix4(matrix);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const positions = g.getAttribute('position'), normals = g.getAttribute('normal');
  for (const key of Object.keys(g.attributes)) if (!['position','normal','uv','color'].includes(key)) g.deleteAttribute(key);
  for (const [key, size] of [['uv', 2], ['color', 3]]) {
    const old = g.getAttribute(key), data = new Float32Array(positions.count * size);
    for (let i = 0; i < positions.count; i++) for (let j = 0; j < size; j++) data[i * size + j] = old && j < old.itemSize ? old.getComponent(i,j) : Number(key === 'color');
    g.setAttribute(key, new T.BufferAttribute(data, size));
  }
  if (mat.userData.tileMeters) {
    const uv = g.getAttribute('uv'), scale = mat.userData.tileMeters;
    for (let i = 0; i < positions.count; i++) {
      const y = Math.abs(normals.getY(i)) > .5, x = Math.abs(normals.getX(i)) > .5;
      uv.setXY(i, (x ? positions.getZ(i) : positions.getX(i)) / scale, (y ? positions.getZ(i) : positions.getY(i)) / scale);
    }
  }
  g.computeBoundingBox();
  const c = g.boundingBox.getCenter(new T.Vector3());
  const key = mat.uuid + ':' + Math.floor(c.x / 20) + ':' + Math.floor(c.z / 20);
  if (!batches.has(key)) batches.set(key, {mat, geometries: []});
  batches.get(key).geometries.push(g);
}
function collision(x,y,z,w,h,d) {
  colliders.push({ min:[x,y,z], max:[x+w,y+h,z+d], noMove:false, noRay:false });
}
function box(x,y,z,w,h,d,mat,solid = false) {
  const segments = n => mat.map ? Math.min(16, Math.ceil(n / 1.5)) : 1;
  batch(new T.BoxGeometry(w,h,d,segments(w),segments(h),segments(d)).translate(x+w/2,y+h/2,z+d/2),mat);
  if (solid) collision(x,y,z,w,h,d);
}
function pipe(start, end, radius, mat) {
  const a = new T.Vector3(...start), b = new T.Vector3(...end), d = b.clone().sub(a);
  const rotation = new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0), d.clone().normalize());
  const matrix = new T.Matrix4().compose(a.lerp(b,.5), rotation, new T.Vector3(1,1,1));
  batch(new T.CylinderGeometry(radius,radius,d.length(),12),mat,matrix);
}
const beam = (a,b,size,mat) => pipe(a,b,size*.5,mat);
const signMaterials = new Map();
function sign(label,x,y,z,w,tint = '#e5d9bb',h = .45,reverse = false, yaw) {
  const key = label + tint;
  if (!signMaterials.has(key)) {
    const canvas = createCanvas(512,128), ctx = canvas.getContext('2d');
    ctx.fillStyle='#253435'; ctx.fillRect(0,0,512,128);
    ctx.strokeStyle=tint; ctx.lineWidth=4; ctx.strokeRect(8,8,496,112);
    ctx.fillStyle=tint; ctx.font='bold 68px sans-serif'; ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText(label,256,68,475);
    const map = new T.CanvasTexture(canvas); map.colorSpace=T.SRGBColorSpace;
    const mat=material('sign-' + label, 0xffffff); mat.map=map; mat.side=T.DoubleSide;
    signMaterials.set(key,mat);
  }
  const mesh = new T.PlaneGeometry(w,h).rotateY(yaw ?? (reverse ? Math.PI : 0)).translate(x,y,z);
  batch(mesh,signMaterials.get(key));
}
const imported = new Map();
function prefab(name, position, yaw = 0, solid = false) {
  const model = library.getObjectByName(name);
  if (!model) throw Error('Missing local prefab ' + name);
  model.updateMatrixWorld(true);
  const transform = new T.Matrix4().makeRotationY(yaw).setPosition(...position);
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (!imported.has(mesh.material)) {
      const m=mesh.material.clone(); m.vertexColors=true; m.side=T.DoubleSide;
      imported.set(mesh.material,m);
    }
    batch(mesh.geometry, imported.get(mesh.material), transform.clone().multiply(mesh.matrixWorld));
  });
  if (solid) for (const c of model.userData.colliders || []) {
    const b = new T.Box3(new T.Vector3(...c.min),new T.Vector3(...c.max)).applyMatrix4(transform);
    const sz = b.getSize(new T.Vector3()); collision(...b.min.toArray(), ...sz.toArray());
  }
}

// Split shared edges at room limits and emit each wall once, with a real opening
// and lintel at every gate. Exterior walls facing the yard stay low enough to
// show the switchyard structures and skyline beyond them.
const edgeGroups = new Map();
for (const region of regions) {
  const [x,z,w,d] = region.rect;
  for (const [axis,fixed,lo,hi] of [['x',z,x,x+w],['x',z+d,x,x+w],['z',x,z,z+d],['z',x+w,z,z+d]]) {
    const key=axis+':'+fixed;
    if (!edgeGroups.has(key)) edgeGroups.set(key,{axis,fixed,intervals:[]});
    edgeGroups.get(key).intervals.push({lo,hi,region});
  }
  if (region.roof) {
    const y = region.id === 'M' ? 5.35 : region.id === 'B' ? 4.65 : 3.65;
    box(x,y,z,w,.22,d,f.dark,true);
    for (let line=z+1.1;line<z+d-.5;line+=3.6) {
      box(x+.18,y-.22,line,w-.36,.22,.20,f.dark);
      for (let lx=x+1.2;lx<x+w-1.3;lx+=5.1) {
        box(lx,y-.29,line-.15,1.40,.075,.32,f.foot);
        box(lx+.08,y-.325,line-.09,1.24,.04,.20,lamp);
      }
    }
  }
}
for (const {axis,fixed,intervals} of edgeGroups.values()) {
  const ix=axis==='x'?0:1;
  const openings=gates.filter(g=>g.axis===axis && g.center[1-ix]===fixed);
  const cuts=[...new Set(intervals.flatMap(i=>[i.lo,i.hi]).concat(openings.flatMap(g=>[g.center[ix]-g.width/2,g.center[ix]+g.width/2])))].sort((a,b)=>a-b);
  function slab(lo,hi,y,h,t,mat,solid) {
    if(axis==='x') box(lo,y,fixed-t/2,hi-lo,h,t,mat,solid);
    else box(fixed-t/2,y,lo,t,h,hi-lo,mat,solid);
  }
  for(let i=0;i<cuts.length-1;i++) {
    const [lo,hi]=[cuts[i],cuts[i+1]], mid=(lo+hi)/2;
    const adjacent=intervals.filter(e=>mid>e.lo && mid<e.hi);
    if(!adjacent.length) continue;
    const tall=adjacent.some(e=>e.region.id==='M')?5.35:adjacent.some(e=>e.region.id==='B')?4.65:adjacent.some(e=>e.region.roof)?3.65:2.65;
    const open=openings.find(g=>Math.abs(mid-g.center[ix])<g.width/2);
    if(open) {
      slab(lo,hi,2.78,Math.max(.16,tall-2.78),.28,f.dark,true);
      slab(lo,hi,2.78,.09,.35,f.amber,false);
      if (hi-lo>1.1) slab(lo+.40,hi-.40,2.74,.035,.30,lamp,false);
    } else {
      slab(lo,hi,0,tall,.27,f.concrete,true);
      slab(lo,hi,.02,.32,.305,f.foot,false);
      slab(lo,hi,tall-.14,.14,.325,f.dark,false);
      for(let p=lo+1.2;p<hi-.4;p+=3.2) slab(p,p+.11,.32,tall-.53,.315,f.siding,false);
    }
  }
}
const main = regions.find(r => r.id==='M');
dressPowerHall({rect:main.rect,doors:[{wall:'south',at:0,width:4.2}]},{box,sign,light:lamp,beam,finishes:f});

for (const cover of layout.initialCover) {
  const [x,z,w,d]=cover.rect, h=cover.height;
  if (cover.asset) {
    prefab(cover.asset,[x+w/2,0,z+d/2]);
    collision(x,0,z,w,h,d);
    continue;
  }
  if (cover.id === 'pumps') {
    collision(x,0,z,w,h,d);
    box(x,0,z,w,.28,d,f.foot);
    for (let index=0; index<3; index++) {
      const cx=x+.91+index*1.82, cz=z+d*.52;
      box(cx-.78,.28,z+.12,1.56,.78,d-.24,teal);
      pipe([cx,1.23,z+.12],[cx,1.23,z+d-.12],.72,teal);
      for (const position of [z+.2,z+.36,z+d-.23])
        pipe([cx,1.23,position],[cx,1.23,position+.085],.80,steel);
      for (let fin=0;fin<7;fin++) {
        const position=z+.52+fin*.155;
        pipe([cx,1.23,position],[cx,1.23,position+.047],.76,f.dark);
      }
      pipe([cx,1.68,cz],[cx,2.32,cz],.235,teal);
      pipe([cx,2.21,cz],[cx,2.29,cz],.32,steel);
    }
    pipe([x+.3,2.27,z+d*.52],[x+w-.3,2.27,z+d*.52],.13,red);
    // Mesh guard and operating panel make this full-height piece of cover legible.
    for (const gx of [x,x+w-.07]) box(gx,.28,z+.11,.07,h-.37,d-.22,f.dark);
    box(x,.33,z+d-.07,w,.95,.07,f.siding);
    box(x,h-.10,z+d-.07,w,.10,.07,red);
    for (let u=x+.18;u<x+w-.1;u+=.35) box(u,1.26,z+d-.062,.036,1.07,.043,f.dark);
    sign('PUMP ARRAY',x+w/2,1.08,z+d+.014,2.64,'#b8d8ca',.26);
    continue;
  }
  if (/cabinets|transformer/.test(cover.id)) {
    collision(x,0,z,w,h,d);
    box(x,0,z,w,.17,d,f.foot);
    box(x+.06,.17,z+.06,w-.12,h-.31,d-.12,cover.id==='pumps'?teal:f.siding);
    box(x,h-.14,z,w,.14,d,f.dark);
    const count=Math.ceil(w/1.1);
    for(let i=0;i<count;i++) {
      const width=w/count, xx=x+i*width+.09;
      for(const zz of [z+.01,z+d-.061]) {
        box(xx,.25,zz,width-.18,h-.56,.052,f.dark);
        box(xx+.05,.32,zz-.009,width-.28,h-.71,.055,i%3===0?f.rust:f.siding);
        box(xx+width-.38,.62,zz-.015,.085,.14,.078,f.voids);
        box(xx+.16,h-.56,zz-.017,.12,.07,.08,i%2?lamp:teal);
        for(let y=.41;y<.85;y+=.09) box(xx+.10,y,zz-.022,width-.38,.026,.078,f.foot);
      }
      if(cover.id==='transformer') {
        pipe([xx+.36,h,z+.74],[xx+.36,h+.68,z+.74],.085,steel);
        for(let y=h+.08;y<h+.65;y+=.12) pipe([xx+.36,y,z+.74],[xx+.36,y+.067,z+.74],.175,f.rust);
      }
    }
  } else box(x,0,z,w,h,d,f.concrete,true);
}
for(const x of [22.4,23.1,23.8]) {
  pipe([x,3.08,-11.6],[x,3.08,16.7],.19,x===23.1?red:teal);
  pipe([x,1.45,-1],[x,3.08,-1],.17,teal);
}
for (const [x,z,yaw] of [[-8.3,25,0],[8.5,24,.2]]) prefab('pallet_stack',[x,0,z],yaw,true);
prefab('forklift',[13.0,0,25.2],.1);
for(const [x,z] of [[-33.4,3.3],[33,-9.8],[-16,10],[15,-10]]) prefab('barrel',[x,0,z],0,false);
for(const [label,x,y,z,w,yaw] of [['A / SWITCHYARD',-30.5,3.03,8.155,4.2,0],['B / PUMP HOUSE',30.5,3.03,5.155,4.1,0],['B  /  PUMPS',18.83,2.34,-5,2.8,-Math.PI/2],['A  /  YARD',-18.83,2.34,0,2.8,Math.PI/2],['NORTHLINE  /  07',0,2.45,16.83,4,0],['RELAY CONTROL',0,2.45,-22.83,4,0]]) sign(label,x,y,z,w,'#efcf91',.36,false,yaw);

// A layered, off-map utility campus fills the view above the yard walls.
for(let i=0;i<7;i++) {
  const z=-24+i*8.5;
  for(const x of [-39,-45]) box(x,0,z,.24,7.6,.24,f.dark);
  box(-45.2,6.48,z,6.6,.25,.31,f.dark);
  box(-45.2,7.27,z,6.6,.23,.31,f.dark);
  if(i<6) for(const x of [-44.7,-42.6,-40.3]) pipe([x,7.16,z],[x,7.16,z+8.5],.028,f.dark);
}
for(let i=0;i<5;i++) {
  const z=-32+i*15;
  box(-66,-.06,z,11,4+(i%3)*2.0,12,i%2?f.siding:f.foot);
  box(-66.4,4+(i%3)*2.0,z-.3,11.8,.30,12.6,f.dark);
  box(40,0,z,11,7+(i%2)*2,12,f.siding);
  box(39.6,7+(i%2)*2,z-.2,11.8,.27,12.4,f.dark);
}
for(const [x,z,h] of [[-73,-27,20],[-71,26,16],[50,-43,18]]) {
  pipe([x,0,z],[x,h,z],.82,f.rust);
  pipe([x,h-.7,z],[x,h,z],.98,steel);
}
for(let i=0;i<4;i++) prefab('container-'+['grey','blue','red','green'][i],[-16+i*8,0,33]);

const surface = {minX:-79,maxX:67,minZ:-62,maxZ:62};
const floor = createCanvas(1408,1200), ctx=floor.getContext('2d');
const px=x=>(x-surface.minX)*floor.width/(surface.maxX-surface.minX);
const pz=z=>(z-surface.minZ)*floor.height/(surface.maxZ-surface.minZ);
const mark=(x,z,w,d,color)=>{ctx.fillStyle=color;ctx.fillRect(px(x),pz(z),px(x+w)-px(x),pz(z+d)-pz(z));};
mark(surface.minX,surface.minZ,146,124,'#515859');
for(const r of regions) mark(...r.rect,r.roof?'#777b73':'#666963');
let seed=1207;
const rng=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
for(let i=0;i<74000;i++){
  ctx.fillStyle=i%2?'rgba(20,25,22,.08)':'rgba(242,224,193,.12)';
  ctx.fillRect(rng()*floor.width,rng()*floor.height,1+rng()*5,1+rng()*3);
}
for(let x=-36;x<=36;x+=3.2) mark(x,-27,.055,54,'rgba(25,31,29,.39)');
for(let z=-27;z<=27;z+=3.4) mark(-36,z,72,.055,'rgba(25,31,29,.42)');
for(const [site,{anchor,plantPolygon}] of Object.entries(layout.sites)) {
  const [[x0,z0],,[x1,z1]]=plantPolygon;
  const color=site==='A'?'#e8b75d':'#8ec6ad';
  mark(x0,z0,x1-x0,z1-z0,site==='A'?'rgba(199,151,74,.23)':'rgba(74,142,118,.25)');
  for(const z of [z0,z1]) mark(x0,z,x1-x0,.15,color);
  for(const x of [x0,x1]) mark(x,z0,.15,z1-z0,color);
  for(let x=x0;x<x1;x+=.64) mark(x,z0,.20,.49,color);
  ctx.fillStyle=color;ctx.font='bold 36px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(site,px(anchor[0]),pz(anchor[2]));
}
for(let z=12.5;z<26;z+=1.3) mark(-.09,z,.18,.65,'#c4a153');
for(let z=-25;z<-12;z+=1.3) mark(-.09,z,.18,.65,'#81ae9e');
const sunPosition = new T.Vector3(-39,46,31);
const bake=shipmentLighting(colliders,surface,sunPosition.toArray());
bake.shadeGround(ctx);
const texture=new T.CanvasTexture(floor); texture.colorSpace=T.SRGBColorSpace;
const ground=new T.Mesh(new T.PlaneGeometry(146,124).rotateX(-Math.PI/2).translate(-6,0,0),new T.MeshStandardMaterial({map:texture,roughness:.92}));
ground.userData.ghRender={receiveShadow:true}; scene.add(ground);
collision(surface.minX,-.32,surface.minZ,146,.32,124);
const skyTexture=new T.CanvasTexture(shipmentSky(sunPosition)); skyTexture.colorSpace=T.SRGBColorSpace;
const skyMat=new T.MeshBasicMaterial({map:skyTexture,depthWrite:false,fog:false,toneMapped:false});
skyMat.userData.ghRender={depthWrite:false,fog:false,toneMapped:false,allowOverride:false};
const sky=new T.Mesh(new T.SphereGeometry(240,48,24).scale(-1,1,1).rotateY(Math.PI),skyMat);
sky.name='northline-sky'; sky.userData.ghRender={renderOrder:-1000,frustumCulled:false}; scene.add(sky);
const sun=new T.DirectionalLight(0xffe1b5,2);sun.name='northline-sun';sun.position.copy(sunPosition);sun.lookAt(0,0,0);
sun.add(sun.target); sun.target.position.set(0,0,-1);
for (const [name,x,y,z,color,intensity,distance] of [
  ['B west fill',24.2,4.18,-5.5,0xffe2ad,42,10.5],
  ['B rear fill',30.4,4.20,-8.2,0xffe0b0,38,9.5],
  ['B entry fill',30.8,3.26,4.2,0xd1edf0,25,7],
  ['Main north fill',-5.4,4.7,-6,0xd3e7ee,50,12],
  ['Main south fill',4.3,4.7,6.5,0xffe2b8,44,12],
]) {
  const light = new T.PointLight(color, intensity, distance, 2);
  light.name = name; light.position.set(x,y,z); scene.add(light);
}
sun.userData.ghRender={castShadow:true};sun.userData.ghLight={shadowCamera:{left:-40,right:40,top:40,bottom:-40,near:20,far:130}};scene.add(sun);
for(const {mat,geometries} of batches.values()) {
  const geometry=mergeVertices(mergeGeometries(geometries),1e-5);
  if(geometry.getAttribute('normal')) bake.shadeGeometry(geometry,mat);
  const mesh=new T.Mesh(geometry,mat);mesh.userData.ghRender={castShadow:!mat.map||!mat.name.startsWith('sign'),receiveShadow:true};scene.add(mesh);
}

const nav=groundNavigation(colliders,bounds,World);
const spawns=Object.values(layout.spawns).flatMap(({candidates},team)=>candidates.map(([x,z])=>({pos:[x,0,z],yaw:team*Math.PI,team})));
const world = new World(colliders,bounds);
for(const spawn of spawns) if(world.blockedAt(spawn.pos[0],.015,spawn.pos[2],1.8)) throw Error('Blocked spawn ' + spawn.pos);
const anchors=Object.fromEntries(Object.entries(layout.sites).map(([site,{anchor}])=>[site,[anchor]]));
const sites=Object.fromEntries(Object.entries(layout.sites).map(([site,{plantPolygon:[[x0,z0],,[x1,z1]]}])=>[site,[[[1,0,0,x0,x1],[0,0,1,z0,z1],[0,1,0,-.1,.55]]]]));
const raw=Buffer.from(await new GLTFExporter().parseAsync(scene,{binary:true}));
const glb=await compressGlb(raw);
const files={'scene.glb':glb,'world.json':JSON.stringify({bounds,colliders,nodes:nav.nodes}),'gameplay.json':JSON.stringify({spawns,anchors,sites},null,2)+'\n'};
const manifest={schema:1,id,name:layout.name,version,clientScene:'gltf',training:false,sceneAsset:base+'/scene.glb',sceneBytes:glb.length,sceneSHA256:sha(glb),worldAsset:'world.json',gameplayAsset:'gameplay.json',environment:{background:'a4a7a2',fogColor:'acafa8',fogDensity:.010}};
const artifacts=Object.fromEntries(Object.entries(files).map(([file,bytes])=>[file,{bytes:Buffer.byteLength(bytes),sha256:sha(bytes)}]));
const sourceHashes={};
for(const file of [layoutPath,libraryPath,'tools/bake-northline.mjs','tools/map-source/grayharbor-architecture.mjs','tools/map-source/shipment-sky.mjs','tools/map-source/shipment-lighting.mjs','tools/map-source/shipment.mjs','tools/map-source/compress-glb.mjs']) sourceHashes[file]=sha(await read(file));
await fs.mkdir(out,{recursive:true});
await Promise.all(Object.entries({...files,'manifest.json':JSON.stringify(manifest,null,2)+'\n','build.json':JSON.stringify({schema:1,mapId:id,version,stage:'baked',groundBake:'Sun occlusion, contact shading and painted plant zones',colliders:colliders.length,navigationNodes:nav.nodes.length,spawnCount:spawns.length,drawMeshes:batches.size+2,sourceHashes,assets:artifacts},null,2)+'\n','LICENSE.txt':'Original Northline map layout and project-authored geometry. Uses the existing user-supplied port prefab library and Golden Hour finishes.\n'}).map(([file,bytes])=>fs.writeFile(path.join(out,file),bytes)));
console.log({ map:id, sceneBytes:glb.length, colliders:colliders.length, nodes:nav.nodes.length, spawns:spawns.length });
