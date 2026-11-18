// Offline asset composition: no construction/texture generation on clients.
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
import { shipmentLayout, shipmentBounds, referencePoint, groundNavigation } from './map-source/shipment.mjs';
import { World, motion, SPRINT } from '../client/simulation.js';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'assets/maps/shipment/1');
installCanvasEnvironment();globalThis.self=globalThis;globalThis.ProgressEvent=class{constructor(type,props){Object.assign(this,props);}};
globalThis.createImageBitmap=async blob=>{const im=await loadImage(Buffer.from(await blob.arrayBuffer()));const c=createCanvas(im.width,im.height);c.getContext('2d').drawImage(im,0,0);return c;};
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=async file=>fs.readFile(path.join(root,file));
const reference=JSON.parse(await read('docs/plans/shipment-layout-reference.json'));
const libraryBytes=await read('tools/map-source/port-prefabs/library.glb');
const library=(await new GLTFLoader().parseAsync(libraryBytes.buffer.slice(libraryBytes.byteOffset,libraryBytes.byteOffset+libraryBytes.byteLength),'')).scene;
const scene=new T.Scene();scene.name='shipment';
scene.userData.ghEnvironment='outdoor';scene.userData.ghHemisphere={sky:[.64,.73,.84],ground:[.26,.25,.23],intensity:.85};
scene.userData.ghLighting={sky:'shipment-sky',sun:'shipment-sun',environmentIntensity:.85,viewIntensity:1.05,filteredShadows:true};
const colliders=[],records=[],buckets=new Map(),materials=new Map();
const bounds=shipmentBounds,layout=shipmentLayout(reference);
function material(m){
 const key=m.name+'|'+m.color?.getHexString()+'|'+m.vertexColors+'|'+m.map?.name;
 if(!materials.has(key)) {const clone=m.clone();clone.side=T.DoubleSide;clone.userData={...clone.userData,ghRender:{...clone.userData.ghRender,shadowSide:T.FrontSide}};materials.set(key,clone);}return materials.get(key);
}
function addMesh(g,m,matrix=new T.Matrix4()){
 g=g.index?g.toNonIndexed():g.clone();g.applyMatrix4(matrix);
 for(const key of Object.keys(g.attributes))if(!['position','normal','uv','color'].includes(key))g.deleteAttribute(key);
 if(!g.attributes.normal)g.computeVertexNormals();
 // Normalize parsed attributes before batching (quantized values included).
 for(const name of ['position','normal','uv','color']){
  const a=g.getAttribute(name),size=name==='uv'?2:3;
  if(!a)g.setAttribute(name,new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count*size).fill(name==='color'?1:0),size));
  else {const values=new Float32Array(a.count*size);for(let i=0;i<a.count;i++)for(let j=0;j<size;j++)values[i*size+j]=a.getComponent(i,j);g.setAttribute(name,new T.Float32BufferAttribute(values,size));}
 }
 const mat=material(m);if(!buckets.has(mat))buckets.set(mat,[]);buckets.get(mat).push(g);
}
const collider=(min,max)=>colliders.push({min,max,noMove:false,noRay:false});
function box(min,max,m,solid=true){const size=max.map((n,i)=>n-min[i]);const g=new T.BoxGeometry(...size).translate(...min.map((n,i)=>(n+max[i])/2));addMesh(g,m);if(solid)collider(min,max);}
const paint=new T.MeshStandardMaterial({color:0x596264,roughness:.85,metalness:.35});paint.name='perimeter-steel';
const concrete=new T.MeshStandardMaterial({color:0x77766c,roughness:1});concrete.name='kerb-concrete';
const wood=new T.MeshStandardMaterial({color:0x544334,roughness:.95});wood.name='interior-floor';
const W=797*6.06/147/2,D=752*6.06/147/2;
function transformedCollider(c,m){const b=new T.Box3(new T.Vector3(...c.min),new T.Vector3(...c.max)).applyMatrix4(m);collider(b.min.toArray(),b.max.toArray());}
function prefab(name,pos,yaw=0,scale=[1,1,1],filter=null,includeCollision=true){
 const source=library.getObjectByName(name);if(!source)throw Error('Missing prefab '+name);
 source.updateMatrixWorld(true);const matrix=new T.Matrix4().compose(new T.Vector3(...pos),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),yaw),new T.Vector3(...scale));
 source.traverse(o=>{if(!o.isMesh)return;let g=o.geometry.clone().applyMatrix4(o.matrixWorld);
  if(filter){g=g.index?g.toNonIndexed():g;const keep=[];const p=g.attributes.position;for(let i=0;i<p.count;i+=3)if(filter(p,i))keep.push(i,i+1,i+2);
   const clipped=new T.BufferGeometry();for(const [name,a]of Object.entries(g.attributes)){const values=new Float32Array(keep.length*a.itemSize);for(let j=0;j<keep.length;j++)for(let k=0;k<a.itemSize;k++)values[j*a.itemSize+k]=a.getComponent(keep[j],k);clipped.setAttribute(name,new T.Float32BufferAttribute(values,a.itemSize));}g=clipped;
  }if(g.attributes.position.count)addMesh(g,o.material,matrix);
 });
 if(includeCollision)for(const c of source.userData.colliders||[])transformedCollider(c,matrix);
 return {source,matrix};
}
for(const item of layout){
 const name=item.state==='closed'?'container-'+item.color:'container-open-'+(['blue','red'].includes(item.color)?item.color:'grey');
 const through=item.state==='through',damaged=item.damaged;
 const filter=through?(p,i)=>!(Math.max(p.getX(i),p.getX(i+1),p.getX(i+2)) < -2.9 || (damaged&&Math.min(p.getY(i),p.getY(i+1),p.getY(i+2))>2.48)):null;
 const {source,matrix}=prefab(name,item.pos,item.yaw,[1,1,1],filter,false);
 for(const c of source.userData.colliders||[]){
  if(through&&c.max[0]<-2.8)continue;
  if(damaged&&c.min[1]>2.45)continue;
  transformedCollider(c,matrix);
 }
 // Through containers reuse the detailed open source and mirror its open-end
 // door leaves to the newly cut rear end. Their visible panels and AABBs match.
 if(through){
  prefab(name,item.pos,item.yaw+Math.PI,[1,1,1],(p,i)=>Math.min(p.getX(i),p.getX(i+1),p.getX(i+2))>2.96,false);
  const back=new T.Matrix4().compose(new T.Vector3(...item.pos),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),item.yaw+Math.PI),new T.Vector3(1,1,1));
  for(const c of source.userData.colliders||[])if(c.min[0]>2.9)transformedCollider(c,back);
 }
 for(let layer=1;layer<item.layers;layer++)prefab('container-'+(layer%2?'red':item.color),[item.pos[0],2.59*layer,item.pos[2]],item.yaw);
 records.push(item);
}
// Ground and perimeter keep exact reference proportions. Canvas is baked once.
const canvas=createCanvas(512,512),ctx=canvas.getContext('2d');ctx.fillStyle='#42464a';ctx.fillRect(0,0,512,512);
let seed=712;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
for(let i=0;i<20000;i++){const v=45+Math.floor(random()*50);ctx.fillStyle=`rgba(${v},${v},${v},.22)`;ctx.fillRect(random()*512,random()*512,random()*3+1,random()*3+1);}
// Short, local wear marks instead of long criss-crossing lines tiled over the yard.
ctx.strokeStyle='#353a3d';ctx.lineWidth=.6;for(let i=0;i<7;i++){let x=random()*512,z=random()*512;ctx.beginPath();ctx.moveTo(x,z);for(let j=0;j<4;j++){x+=(random()-.5)*25;z+=random()*9;ctx.lineTo(x,z);}ctx.stroke();}
const floor=new T.MeshStandardMaterial({map:new T.CanvasTexture(canvas),roughness:.95});floor.name='shipment-asphalt';floor.map.colorSpace=T.SRGBColorSpace;floor.map.wrapS=floor.map.wrapT=T.RepeatWrapping;floor.map.repeat.set(7,7);
box([-W-8,-.3,-D-8],[W+8,0,D+8],floor);
for(const side of [-1,1]){
 box([side<0?-W-.2:W,0,-D-.2],[side<0?-W:W+.2,3.4,D+.2],paint);
 box([-W,0,side<0?-D-.2:D],[W,3.4,side<0?-D:D+.2],paint);
 for(let x=-W;x<=W;x+=2.8)box([x-.045,0,side*D-.06],[x+.045,3.8,side*D+.06],paint,false);
}
// Authored props placed by official reference image positions.
const props=[['forklift',665,112,.95],['forklift',98,628,.45],['barrel',174,232,0],['barrel',195,232,0],['barrel',596,223,0],['barrel',617,223,0],['barrel',179,459,0],['barrel',605,508,0],['dumpster',722,540,-.2],['jersey_barrier',154,127,.3],['jersey_barrier',664,646,-.3],['pallet_stack',507,730,0],['traffic_cone',700,703,0]];
for(const [name,x,z,yaw]of props)prefab(name,referencePoint(x,z),yaw);
// Outside-only cargo wall forms the original yard setting without adding nav.
for(let row=0;row<2;row++)for(let i=0;i<6;i++)prefab('container-'+['grey','green','red','blue'][i%4],[-W-2.1,2.59*row,-D+2.7+i*6.1],Math.PI/2);
for(let i=0;i<4;i++)prefab('container-'+['grey','blue'][i%2],[-9+i*6.2,0,-D-3],0);
const sun=new T.DirectionalLight(0xffedd8,3);sun.name='shipment-sun';sun.position.set(30,50,20);sun.lookAt(0,0,0);sun.add(sun.target);sun.target.position.set(0,0,-1);sun.userData.ghRender={castShadow:true};sun.userData.ghLight={shadow:{bias:-.00045,normalBias:.08,radius:1.5},shadowCamera:{left:-24,right:24,top:24,bottom:-24,near:25,far:100}};scene.add(sun);
const skyTexture=new T.CanvasTexture(shipmentSky(sun.position));skyTexture.colorSpace=T.SRGBColorSpace;skyTexture.name='shipment-daylight-panorama';
const skyMaterial=new T.MeshBasicMaterial({map:skyTexture,depthWrite:false,fog:false,toneMapped:false});skyMaterial.name='shipment-sky';skyMaterial.userData.ghRender={depthWrite:false,fog:false,toneMapped:false,allowOverride:false};
const sky=new T.Mesh(new T.SphereGeometry(1000,32,16).scale(-1,1,1).rotateY(Math.PI),skyMaterial);sky.name='shipment-sky';sky.userData.ghRender={castShadow:false,receiveShadow:false,renderOrder:-1000,frustumCulled:false};scene.add(sky);
for(const [m,gs]of buckets){const mesh=new T.Mesh(mergeVertices(mergeGeometries(gs,false),1e-5),m);mesh.name='static-'+m.name;mesh.userData.ghRender={castShadow:m!==floor,receiveShadow:true};scene.add(mesh);}
const nav=groundNavigation(colliders,bounds,World);if(nav.nodes.length<500)throw Error('Insufficient connected navigation');
const picks=[],spawnWorld=new World(colliders,bounds);
const deploymentClear=(node,yaw)=>{
 const [x,y,z]=node.pos,m=motion({x,y:y+.015,z,ground:true});
 for(let tick=0;tick<40;tick++)spawnWorld.move(m,{forward:1,right:0,yaw,buttons:SPRINT});
 return -(m.x-x)*Math.sin(yaw)-(m.z-z)*Math.cos(yaw)>1.5;
};
for(const [team,x]of [[0,-12.4],[1,12.4]]){
 const yaw=team===0?-Math.PI/2:Math.PI/2;
 const chosen=[];for(const z of [-9,-5,4,9,-12,12,0,6]){
  const candidates=nav.nodes.slice().sort((a,b)=>Math.hypot(a.pos[0]-x,a.pos[2]-z)-Math.hypot(b.pos[0]-x,b.pos[2]-z));
  const candidate=candidates.find(n=>Math.abs(n.pos[0]-x)<2.6&&!chosen.some(p=>Math.hypot(p[0]-n.pos[0],p[2]-n.pos[2])<2)&&deploymentClear(n,yaw));
  if(!candidate)throw Error('No safe spawn');chosen.push(candidate.pos);picks.push({pos:candidate.pos,yaw,team});
 }
}
const world={bounds,colliders,nodes:nav.nodes},gameplay={spawns:picks,anchors:{'center':[[0,0,0]],'west-through':[layout.find(i=>i.id==='W1').pos],'east-through':[layout.find(i=>i.id==='E1').pos]}};
const uncompressed=Buffer.from(await new GLTFExporter().parseAsync(scene,{binary:true}));
const glb=await compressGlb(uncompressed);
const files={'scene.glb':glb,'world.json':JSON.stringify(world),'gameplay.json':JSON.stringify(gameplay,null,2)+'\n'};
await fs.mkdir(out,{recursive:true});for(const [name,bytes]of Object.entries(files))await fs.writeFile(path.join(out,name),bytes);
const manifest={schema:1,id:'shipment',name:'装卸货场',version:'1',clientScene:'gltf',sceneAsset:'assets/maps/shipment/1/scene.glb',sceneBytes:glb.length,sceneSHA256:sha(glb),worldAsset:'world.json',gameplayAsset:'gameplay.json',environment:{background:'87959f',fogColor:'87959f',fogDensity:.003}};
await fs.writeFile(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
const build={schema:1,mapId:'shipment',version:'1',stage:'local-blockout-with-reused-port-assets',source:'user supplied port prefabs; MW2019 tactical image layout reference only',referenceScale:6.06/147,layout:records,colliders:colliders.length,navigationNodes:nav.nodes.length,discardedNodes:nav.discarded,drawMeshes:buckets.size+1,triangleCount:sky.geometry.index.count/3+[...buckets.values()].flat().reduce((s,g)=>s+g.attributes.position.count/3,0),limitations:['Central entry and layer counts are prototype assumptions, not fully verified against ground views.','Ground navigation only; container-top combat routes are not authored yet.'],sourceHashes:{},assets:Object.fromEntries(Object.entries(files).map(([name,b])=>[name,{bytes:Buffer.byteLength(b),sha256:sha(b)}]))};
build.compression={extension:'EXT_meshopt_compression',lossless:true,uncompressedBytes:uncompressed.length};
for(const name of ['tools/bake-shipment.mjs','tools/map-source/shipment.mjs','tools/map-source/shipment-sky.mjs','tools/map-source/compress-glb.mjs','tools/map-source/port-prefabs/library.glb','docs/plans/shipment-layout-reference.json'])build.sourceHashes[name]=sha(await read(name));
await fs.writeFile(path.join(out,'build.json'),JSON.stringify(build,null,2)+'\n');
await fs.writeFile(path.join(out,'LICENSE.txt'),'Local prototype composed from user-supplied port assets. Original asset rights remain with their owners.\nMW2019 official tactical map used only as a layout reference; no Activision textures or geometry are included.\n');
console.log(JSON.stringify({sceneBytes:glb.length,colliders:colliders.length,nodes:nav.nodes.length,discarded:nav.discarded,meshes:buckets.size+1,spawns:picks.length},null,2));
