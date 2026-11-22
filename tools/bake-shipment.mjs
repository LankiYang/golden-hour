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
import { shipmentLighting } from './map-source/shipment-lighting.mjs';
import { shipmentAtmosphere, shipmentExterior } from './map-source/shipment-exterior.mjs';
import { shipmentLayout, shipmentBounds, referencePoint, groundNavigation } from './map-source/shipment.mjs';
import { World, motion, SPRINT } from '../client/simulation.js';
const version='3';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'assets/maps/shipment',version);
installCanvasEnvironment();globalThis.self=globalThis;globalThis.ProgressEvent=class{constructor(type,props){Object.assign(this,props);}};
globalThis.createImageBitmap=async blob=>{const im=await loadImage(Buffer.from(await blob.arrayBuffer()));const c=createCanvas(im.width,im.height);c.getContext('2d').drawImage(im,0,0);return c;};
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=async file=>fs.readFile(path.join(root,file));
const reference=JSON.parse(await read('docs/plans/shipment-layout-reference.json'));
const libraryBytes=await read('tools/map-source/port-prefabs/library.glb');
const library=(await new GLTFLoader().parseAsync(libraryBytes.buffer.slice(libraryBytes.byteOffset,libraryBytes.byteOffset+libraryBytes.byteLength),'')).scene;
const scene=new T.Scene();scene.name='shipment';
scene.userData.ghEnvironment='outdoor';scene.userData.ghHemisphere={sky:shipmentAtmosphere.sky,ground:shipmentAtmosphere.ground,intensity:shipmentAtmosphere.hemisphere};
scene.userData.ghLighting={sky:'shipment-sky',sun:'shipment-sun',environmentIntensity:shipmentAtmosphere.environmentIntensity,viewIntensity:shipmentAtmosphere.viewIntensity,filteredShadows:true};
const colliders=[],records=[],roofDressing=[],buckets=new Map(),materials=new Map();
const bounds=shipmentBounds,layout=shipmentLayout(reference);
function material(m){
 const key=m.name+'|'+m.color?.getHexString()+'|'+m.vertexColors+'|'+m.map?.name;
 if(!materials.has(key)) {const clone=m.clone();clone.side=T.DoubleSide;clone.vertexColors=true;clone.userData={...clone.userData,ghRender:{...clone.userData.ghRender,shadowSide:T.FrontSide}};materials.set(key,clone);}return materials.get(key);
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
 const doorYaw=item.yaw+(item.state==='single'?(item.singleYawOffset||0):0);
 const {source,matrix}=prefab(name,item.pos,doorYaw,[1,1,1],filter,false);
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
function localToWorld(item,x,y,z){return [item.pos[0]+Math.cos(item.yaw)*x+Math.sin(item.yaw)*z,y,item.pos[2]-Math.sin(item.yaw)*x+Math.cos(item.yaw)*z];}
function roofBox(item,x,y,z,size,m,yaw=item.yaw){addMesh(new T.BoxGeometry(...size),m,new T.Matrix4().compose(new T.Vector3(...localToWorld(item,x,y,z)),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),yaw),new T.Vector3(1,1,1)));}
// The open prefab intentionally has no roof. The user-marked C-SW-1 needs
// one closed top while keeping its single usable end door. Build the cap from
// the same red container material and add shallow ribs so it reads as steel
// corrugation from the elevated yard view. This is visual-only and carries no
// navigation collider.
const redContainerMaterial=(()=>{let found=null;library.getObjectByName('container-red').traverse(o=>{if(!found&&o.isMesh)found=o.material;});return found;})();
const roofRibMaterial=new T.MeshStandardMaterial({color:0x71171a,roughness:.86,metalness:.2});roofRibMaterial.name='container-red-roof-ribs';
function roofRepair(itemId){
 const item=layout.find(entry=>entry.id===itemId);
 if(!item)return;
 const top=2.59*item.layers+.035;
 console.log('roof repair',itemId,'at',item.pos,'top',top,'material',redContainerMaterial?.name);
 roofBox(item,0,top+.012,0,[5.92,.075,2.30],redContainerMaterial,item.yaw);
 for(let x=-2.58;x<=2.58;x+=.28)roofBox(item,x,top+.057,0,[.045,.025,2.30],roofRibMaterial,item.yaw);
}
roofRepair('C-SW-1');
function roofLoad(itemId,props){
 const item=layout.find(entry=>entry.id===itemId);if(!item)return;
 const top=2.59*item.layers+.035;
 for(const prop of props){const [name,x,z,scale,yaw=0]=prop;prefab(name,localToWorld(item,x,top,z),item.yaw+yaw,[scale,scale,scale],null,false);}
 const strap=new T.MeshStandardMaterial({color:0x252b2d,roughness:.62,metalness:.62});strap.name='roof-cargo-straps';
 for(const z of [-.72,.72])roofBox(item,0,top+.018,z,[5.38,.045,.075],strap);
 roofDressing.push({id:itemId,top:+top.toFixed(3),props:props.map(([name,x,z,scale])=>({name,x,z,scale}))});
}
// Upper surfaces are visible from the lanes and receive authored service clutter.
// These props are visual only; container tops remain closed to navigation.
roofLoad('C-NE-2',[['pallet_stack',-1.15,.18,.72],['crate_wood',.38,-.28,.66],['tire_stack',1.48,.38,.58]]);
roofLoad('C-SE-2',[['pallet_stack',-1.18,-.22,.66],['crate_wood',.55,.34,.58]]);
roofLoad('N0',[['pallet_stack',-.72,.15,.62],['crate_wood',.86,-.22,.55]]);

// Ground and perimeter keep exact reference proportions. The yard is authored
// as a baked surface: contact shadows, puddles, tire wear, roughness and a
// small normal atlas are all exported into the offline scene.
const groundBounds={minX:-W-8,maxX:W+8,minZ:-D-8,maxZ:D+8};
const canvas=createCanvas(1024,1024),ctx=canvas.getContext('2d');
const roughness=createCanvas(1024,1024),rough=roughness.getContext('2d');
ctx.fillStyle='#4a5053';ctx.fillRect(0,0,canvas.width,canvas.height);
rough.fillStyle='#b8b8b8';rough.fillRect(0,0,roughness.width,roughness.height);
const gx=x=>(x-groundBounds.minX)/(groundBounds.maxX-groundBounds.minX)*canvas.width;
const gz=z=>(z-groundBounds.minZ)/(groundBounds.maxZ-groundBounds.minZ)*canvas.height;
let seed=712;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
for(let i=0;i<105000;i++){const v=42+Math.floor(random()*56);ctx.fillStyle='rgba('+v+','+v+','+v+',.20)';ctx.fillRect(random()*canvas.width,random()*canvas.height,random()*3+1,random()*3+1);}
for(let i=0;i<48;i++){let x=random()*canvas.width,z=random()*canvas.height;ctx.strokeStyle='rgba(25,30,32,.28)';ctx.lineWidth=random()*1.8+.5;ctx.beginPath();ctx.moveTo(x,z);for(let j=0;j<8;j++){x+=(random()-.5)*32;z+=(random()-.1)*11;ctx.lineTo(x,z);}ctx.stroke();}
// Container contact and drip shadows are part of the baked albedo.
for(const item of layout){const width=6.06,depth=2.44;ctx.save();ctx.translate(gx(item.pos[0]),gz(item.pos[2]));ctx.rotate(-item.yaw);ctx.fillStyle='rgba(18,24,28,.20)';ctx.fillRect(-gx(width/2)+gx(0),-gz(depth/2)+gz(0),gx(width)-gx(0),gz(depth)-gz(0));ctx.restore();}
const line=(points,color,width,dash)=>{ctx.save();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash||[]);ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(gx(p[0]),gz(p[1])):ctx.moveTo(gx(p[0]),gz(p[1])));ctx.stroke();ctx.restore();};
line([[-15.3,-8.8],[-8.4,-8.8],[-3.8,-4.6]],'rgba(206,173,84,.62)',.11,[.55,.35]);
line([[15.3,8.8],[8.6,8.8],[3.8,4.8]],'rgba(206,173,84,.62)',.11,[.55,.35]);
line([[-15.4,8.6],[-10.2,8.6],[-6.4,6.1]],'rgba(202,207,199,.45)',.10,[.8,.4]);
line([[15.4,-8.6],[10.3,-8.6],[6.4,-6.2]],'rgba(202,207,199,.45)',.10,[.8,.4]);
for(const [x,z,w,d] of [[-12.8,-9.6,3.2,1.0],[12.5,9.4,3.8,1.1],[-8.4,8.8,2.3,.65],[8.2,-8.8,2.3,.65]]){ctx.fillStyle='rgba(28,34,36,.36)';ctx.fillRect(gx(x),gz(z),gx(x+w)-gx(x),gz(z+d)-gz(z));rough.fillStyle='#858585';rough.fillRect(gx(x),gz(z),gx(x+w)-gx(x),gz(z+d)-gz(z));}
// Irregular puddles and oil patches read at player height without reflections.
for(let i=0;i<21;i++){const x=groundBounds.minX+random()*(groundBounds.maxX-groundBounds.minX),z=groundBounds.minZ+random()*(groundBounds.maxZ-groundBounds.minZ),w=.35+random()*2.1,d=.18+random()*1.05;ctx.save();ctx.translate(gx(x),gz(z));ctx.rotate(random()*Math.PI);ctx.fillStyle=i%3?'rgba(23,38,45,.22)':'rgba(15,20,22,.18)';ctx.beginPath();ctx.ellipse(0,0,gx(w)-gx(0),gz(d)-gz(0),0,0,Math.PI*2);ctx.fill();ctx.restore();rough.save();rough.translate(gx(x),gz(z));rough.fillStyle='#777777';rough.beginPath();rough.ellipse(0,0,gx(w)-gx(0),gz(d)-gz(0),0,0,Math.PI*2);rough.fill();rough.restore();}
const lighting=shipmentLighting(colliders,groundBounds,shipmentAtmosphere.sun);lighting.shadeGround(ctx);
const texture=new T.CanvasTexture(canvas);texture.name='shipment-baked-asphalt';texture.colorSpace=T.SRGBColorSpace;
const roughnessMap=new T.CanvasTexture(roughness);roughnessMap.name='shipment-asphalt-roughness';
const terrain=new T.MeshStandardMaterial({map:texture,normalMap:lighting.normalMap,roughnessMap,roughness:.92,metalness:.06});terrain.normalScale.setScalar(.32);terrain.name='shipment-baked-asphalt';
const groundGeometry=new T.PlaneGeometry(groundBounds.maxX-groundBounds.minX,groundBounds.maxZ-groundBounds.minZ).rotateX(-Math.PI/2);groundGeometry.setAttribute('uv1',groundGeometry.getAttribute('uv').clone());
const floorMesh=new T.Mesh(groundGeometry,terrain);floorMesh.name='shipment-ground-baked';floorMesh.userData.ghRender={castShadow:false,receiveShadow:true};scene.add(floorMesh);
collider([groundBounds.minX,-.3,groundBounds.minZ],[groundBounds.maxX,0,groundBounds.maxZ]);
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
const exterior=shipmentExterior({addMesh,halfWidth:W,halfDepth:D});
const sun=new T.DirectionalLight(shipmentAtmosphere.sunColor,shipmentAtmosphere.sunIntensity);sun.name='shipment-sun';sun.position.set(...shipmentAtmosphere.sun);sun.lookAt(0,0,0);sun.add(sun.target);sun.target.position.set(0,0,-1);sun.userData.ghRender={castShadow:true};sun.userData.ghLight={shadow:{bias:-.00045,normalBias:.08,radius:1.5},shadowCamera:{left:-26,right:26,top:26,bottom:-26,near:55,far:155}};scene.add(sun);
const skyTexture=new T.CanvasTexture(shipmentSky(sun.position));skyTexture.colorSpace=T.SRGBColorSpace;skyTexture.name='shipment-daylight-panorama';
const skyMaterial=new T.MeshBasicMaterial({map:skyTexture,depthWrite:false,fog:false,toneMapped:false});skyMaterial.name='shipment-sky';skyMaterial.userData.ghRender={depthWrite:false,fog:false,toneMapped:false,allowOverride:false};
const sky=new T.Mesh(new T.SphereGeometry(450,48,24).scale(-1,1,1).rotateY(Math.PI),skyMaterial);sky.name='shipment-sky';sky.userData.ghRender={castShadow:false,receiveShadow:false,renderOrder:-1000,frustumCulled:false};scene.add(sky);
for(const [m,gs]of buckets){const detail=mergeVertices(mergeGeometries(gs,false),1e-5);lighting.shadeGeometry(detail,m);const mesh=new T.Mesh(detail,m);mesh.name='static-'+m.name;mesh.userData.ghRender={castShadow:true,receiveShadow:true};scene.add(mesh);}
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
// Count the exported primitives so build metadata describes the actual GLB.
// Exporters may add or split a couple of vertices while serializing merged
// geometry, so counting only the pre-export BufferGeometry can drift.
const exportedJsonLength=uncompressed.readUInt32LE(12);
const exportedJson=JSON.parse(uncompressed.subarray(20,20+exportedJsonLength).toString('utf8').trim());
const exportedTriangleCount=(exportedJson.meshes||[]).reduce((sum,mesh)=>sum+(mesh.primitives||[]).reduce((meshSum,primitive)=>{
 const indexed=primitive.indices==null?null:exportedJson.accessors[primitive.indices];
 const positions=exportedJson.accessors[primitive.attributes.POSITION];
 return meshSum+(indexed?indexed.count:positions.count)/3;
 },0),0);
const files={'scene.glb':glb,'world.json':JSON.stringify(world),'gameplay.json':JSON.stringify(gameplay,null,2)+'\n'};
await fs.mkdir(out,{recursive:true});for(const [name,bytes]of Object.entries(files))await fs.writeFile(path.join(out,name),bytes);
const manifest={schema:1,id:'shipment',name:'装卸货场',version,clientScene:'gltf',sceneAsset:'assets/maps/shipment/'+version+'/scene.glb',sceneBytes:glb.length,sceneSHA256:sha(glb),worldAsset:'world.json',gameplayAsset:'gameplay.json',environment:{background:shipmentAtmosphere.background,fogColor:shipmentAtmosphere.fogColor,fogDensity:shipmentAtmosphere.fogDensity}};
await fs.writeFile(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
const build={schema:1,mapId:'shipment',version,stage:'baked-detail-pass-with-roof-dressing',source:'user supplied port prefabs; MW2019 tactical map reference only',referenceScale:6.06/147,layout:records,roofDressing,groundBake:{albedo:'shipment-baked-asphalt',roughness:'shipment-asphalt-roughness',normal:'shipment-asphalt-normal',shadowOcclusion:'container-and-prop AABB bake'},colliders:colliders.length,navigationNodes:nav.nodes.length,discardedNodes:nav.discarded,drawMeshes:buckets.size+2,triangleCount:exportedTriangleCount,limitations:['Central entry and layer counts remain prototype assumptions from the tactical reference.','Container-top dressing is visual only; ground navigation remains the authored combat surface.'],sourceHashes:{},assets:Object.fromEntries(Object.entries(files).map(([name,b])=>[name,{bytes:Buffer.byteLength(b),sha256:sha(b)}]))};
build.compression={extension:'EXT_meshopt_compression',lossless:true,uncompressedBytes:uncompressed.length};
build.exterior=exterior;build.atmosphere=shipmentAtmosphere;build.stage='baked-container-terminal-exterior';
for(const name of ['tools/bake-shipment.mjs','tools/map-source/shipment.mjs','tools/map-source/shipment-sky.mjs','tools/map-source/shipment-lighting.mjs','tools/map-source/shipment-exterior.mjs','tools/map-source/compress-glb.mjs','tools/map-source/port-prefabs/library.glb','docs/plans/shipment-layout-reference.json'])build.sourceHashes[name]=sha(await read(name));
await fs.writeFile(path.join(out,'build.json'),JSON.stringify(build,null,2)+'\n');
await fs.writeFile(path.join(out,'LICENSE.txt'),'Local prototype composed from user-supplied port assets. Original asset rights remain with their owners.\nMW2019 official tactical map used only as a layout reference; no Activision textures or geometry are included.\n');
console.log(JSON.stringify({sceneBytes:glb.length,colliders:colliders.length,nodes:nav.nodes.length,discarded:nav.discarded,meshes:buckets.size+2,spawns:picks.length},null,2));
