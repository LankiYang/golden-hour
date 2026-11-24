// Dust II is rebuilt from a newly authored overhead route plan. No geometry or
// walkable polygons are imported from the previous Dust II iterations.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createCanvas } from '@napi-rs/canvas';
import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { installCanvasEnvironment } from './map-source/canvas-env.mjs';
import { compressGlb } from './map-source/compress-glb.mjs';
import { dust2Sky } from './map-source/dust2-atmosphere.mjs';
import { dust2Layout, dust2Reference, dust2ElevationReference } from './map-source/dust2-layout.mjs';
import { World } from '../client/simulation.js';

const root=path.resolve(import.meta.dirname,'..'), version='13', mapId='dust2';
const out=path.join(root,`assets/maps/${mapId}/${version}`);
const read=file=>fs.readFile(path.join(root,file));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
installCanvasEnvironment();

const scene=new T.Scene();
scene.name=`dust2-authored-overhead-layout-v${version}-elevated`;
scene.userData.ghHemisphere={sky:[.76,.82,.82],ground:[.33,.27,.21],intensity:1.02};
scene.userData.ghLighting={sky:`dust2-v${version}-sky`,sun:`dust2-v${version}-sun`,environmentIntensity:.58,viewIntensity:.78,filteredShadows:true};

let seed=71123;
const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
function stoneTexture(base,kind='stucco'){
  const canvas=createCanvas(512,512),ctx=canvas.getContext('2d');
  ctx.fillStyle=base;ctx.fillRect(0,0,512,512);
  const wash=ctx.createLinearGradient(0,0,512,460);wash.addColorStop(0,'rgba(255,231,187,.22)');wash.addColorStop(.6,'rgba(255,239,208,.02)');wash.addColorStop(1,'rgba(31,28,23,.18)');ctx.fillStyle=wash;ctx.fillRect(0,0,512,512);
  const specks=kind==='brick'?1600:4200;
  for(let i=0;i<specks;i++){
    const warm=rand()>.42;ctx.fillStyle=warm?`rgba(248,225,184,${.025+rand()*.10})`:`rgba(42,33,25,${.025+rand()*.105})`;
    const s=.6+rand()*(kind==='brick'?4:3);ctx.fillRect(rand()*512,rand()*512,s,s*(.4+rand()));
  }
  if(kind==='brick')for(let y=0;y<512;y+=32){ctx.fillStyle='rgba(52,41,31,.24)';ctx.fillRect(0,y,512,2);for(let x=(Math.floor(y/32)%2)*32;x<512;x+=64)ctx.fillRect(x,y,2,32);}
  else for(let y=96;y<512;y+=128){ctx.fillStyle='rgba(58,43,30,.11)';ctx.fillRect(0,y,512,2);ctx.fillStyle='rgba(255,236,201,.14)';ctx.fillRect(0,y+3,512,2);}
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.wrapS=map.wrapT=T.RepeatWrapping;map.userData.mimeType='image/jpeg';return map;
}
const mat=(name,color,{roughness=.92,metalness=0,map=null,emissive=0,emissiveIntensity=0}={})=>{
  const m=new T.MeshStandardMaterial({color,roughness,metalness,map,emissive,emissiveIntensity});m.name=name;return m;
};
const plaster=mat('sun-baked-sandstone',0xffffff,{map:stoneTexture('#c4ad82')});
const pale=mat('limestone-edge',0xffffff,{map:stoneTexture('#ddc79b')});
const brick=mat('red-clay-brick',0xffffff,{map:stoneTexture('#9d7359','brick')});
const dark=mat('deep-recess',0x252b29,{roughness:.98});
const shadow=mat('tunnel-shadow',0x121b1e,{roughness:1});
const roof=mat('roof-terracotta',0x725344,{roughness:.95});
const metal=mat('aged-green-metal',0x465957,{roughness:.68,metalness:.23});
const rust=mat('oxide-red',0x9b5338,{roughness:.8,metalness:.12});
const asphalt=mat('warm-road',0x716c5c,{roughness:1,map:stoneTexture('#807b6d')});
const sand=mat('desert-sand',0xb9a67e,{roughness:1,map:stoneTexture('#b5a078')});
const siteA=mat('a-site-stone',0xc4ad84,{roughness:.94,map:stoneTexture('#c8b28a')});
const siteB=mat('b-site-stone',0xb79b73,{roughness:.96,map:stoneTexture('#b49a76')});
const wood=mat('aged-wood',0x775b40,{roughness:.96});
const blue=mat('painted-blue-steel',0x4d7273,{roughness:.7,metalness:.18});
const signBase=mat('wayfinding-board',0x273333,{roughness:.68,metalness:.12});
const amber=mat('amber-lantern',0xffc56c,{roughness:.4,emissive:0xe99a3a,emissiveIntensity:1.15});
const white=mat('chalk-painted-markings',0xe5d2aa,{roughness:1});
const fadedRed=mat('faded-red-painted-metal',0x936348,{roughness:.82,metalness:.08});
const sunRust=mat('sun-rusted-barrel',0x9d6547,{roughness:.84,metalness:.08});
const clayBarrel=mat('clay-painted-barrel',0x9c6749,{roughness:.82,metalness:.08});

const batches=new Map(),colliders=[];
function addGeometry(g,material){if(!batches.has(material))batches.set(material,[]);batches.get(material).push(g);}
function addBox(x,y,z,w,h,d,material,solid=false){
  if(w<=0||h<=0||d<=0)return;
  const g=new T.BoxGeometry(w,h,d);g.translate(x+w/2,y+h/2,z+d/2);addGeometry(g,material);
  if(solid)colliders.push({min:[x,y,z],max:[x+w,y+h,z+d],noMove:false,noRay:false});
}
function addPanel(x,y,z,w,h,material,yaw=0){const g=new T.PlaneGeometry(w,h);g.rotateY(yaw);g.translate(x,y,z);addGeometry(g,material);}
function addCylinder(x,y,z,radius,height,material,segments=16){
  const g=new T.CylinderGeometry(radius,radius,height,segments);g.translate(x,y+height/2,z);addGeometry(g,material);
  colliders.push({min:[x-radius,y,z-radius],max:[x+radius,y+height,z+radius],noMove:false,noRay:false});
}
function floorMaterial(room){
  if(room.style==='site_a')return siteA;if(room.style==='site_b')return siteB;
  if(room.style==='yard'||room.id.includes('spawn'))return sand;
  if(room.style==='tunnel')return asphalt;
  return asphalt;
}

// Resolve every 1 m cell from the hand-authored top-down rooms. Stair cells
// interpolate real floor height; all other cells stay on the authored tier.
const cells=new Map(),roomsById=new Map(dust2Layout.rooms.map(r=>[r.id,r]));
const cellKey=(x,z)=>`${x},${z}`;
const surfaceAt=(x,z)=>cells.get(cellKey(Math.floor(x),Math.floor(z)))?.y??0;
function roomHeight(room,x,z){
  if(!room.stair)return room.y;
  const [rx,rz,w,d]=room.rect,s=room.stair;
  const p=s.axis==='x'?x-rx:z-rz,span=s.axis==='x'?w:d;
  return s.from+(s.to-s.from)*Math.max(0,Math.min(1,p/span));
}
for(const room of dust2Layout.rooms){
  const [x,z,w,d]=room.rect;
  for(let ix=x;ix<x+w;ix++)for(let iz=z;iz<z+d;iz++){
    const key=cellKey(ix,iz),y=roomHeight(room,ix+.5,iz+.5);
    if(cells.has(key))throw new Error(`Overlapping authored Dust II rooms at ${key}: ${cells.get(key).room.id}, ${room.id}`);
    cells.set(key,{x:ix,z:iz,y,room});
  }
}
const floorPositions=[],floorNormals=[],floorUV=[],floorColors=[],floorIndices=[];
const nav=[],navByCell=new Map();
let floorTri=0;
for(const c of cells.values()){
  const {x,z,y,room}=c;
  const color=new T.Color(room.style==='site_a'?0xffffff:room.style==='site_b'?0xffffff:0xffffff);
  const jitter=.95+rand()*.1;color.multiplyScalar(jitter);
  const start=floorPositions.length/3;
  floorPositions.push(
    x,roomHeight(room,x,z),z,
    x+1,roomHeight(room,x+1,z),z,
    x+1,roomHeight(room,x+1,z+1),z+1,
    x,roomHeight(room,x,z+1),z+1,
  );
  for(let k=0;k<4;k++)floorColors.push(color.r,color.g,color.b);
  floorUV.push(x/5,z/5,(x+1)/5,z/5,(x+1)/5,(z+1)/5,x/5,(z+1)/5);
  floorIndices.push(start,start+2,start+1,start,start+3,start+2);
  colliders.push({min:[x,y-.18,z],max:[x+1,y,z+1],noMove:false,noRay:false});
  const ni=nav.length;nav.push({pos:[x+.5,y,z+.5],links:[]});navByCell.set(cellKey(x,z),ni);
  floorTri++;
}
for(const c of cells.values()){
  const i=navByCell.get(cellKey(c.x,c.z));
  for(const [dx,dz]of [[1,0],[-1,0],[0,1],[0,-1]]){
    const j=navByCell.get(cellKey(c.x+dx,c.z+dz));if(j===undefined)continue;
    if(Math.abs(nav[i].pos[1]-nav[j].pos[1])<=.43)nav[i].links.push(j);
  }
}
const floorGeo=new T.BufferGeometry();floorGeo.setAttribute('position',new T.Float32BufferAttribute(floorPositions,3));
floorGeo.setAttribute('uv',new T.Float32BufferAttribute(floorUV,2));
floorGeo.setAttribute('color',new T.Float32BufferAttribute(floorColors,3));floorGeo.setIndex(floorIndices);
floorGeo.computeVertexNormals();
const floorMat=mat('authored-route-surfaces',0xffffff,{roughness:1,map:stoneTexture('#b2a17f')});floorMat.vertexColors=true;
const floorMesh=new T.Mesh(floorGeo,floorMat);floorMesh.name=`v${version}-elevated-walkable-grid`;floorMesh.receiveShadow=true;scene.add(floorMesh);

function gateFor(room,side,coordinate){
  return room.gates?.some(([s,center,width])=>s===side&&Math.abs(coordinate-center)<width/2+.001)||false;
}
const wallEdges=new Map();
const setEdge=(orientation,x,z,cell,neighbor)=>{
  const key=`${orientation}:${x}:${z}`;if(!wallEdges.has(key))wallEdges.set(key,{orientation,x,z,sides:[]});
  const e=wallEdges.get(key);e.sides.push({cell,neighbor});
};
for(const c of cells.values()){
  const n=cells.get(cellKey(c.x,c.z-1)),s=cells.get(cellKey(c.x,c.z+1)),w=cells.get(cellKey(c.x-1,c.z)),e=cells.get(cellKey(c.x+1,c.z));
  setEdge('h',c.x,c.z,c,n);setEdge('h',c.x,c.z+1,c,s);
  setEdge('v',c.x,c.z,c,w);setEdge('v',c.x+1,c.z,c,e);
}
for(const edge of wallEdges.values()){
  if(edge.sides.length===2&&edge.sides[0].cell.room.id===edge.sides[1].cell.room.id)continue;
  const unique=new Map(edge.sides.map(s=>[s.cell.room.id,s]));
  const sides=[...unique.values()];
  const rooms=sides.map(s=>s.cell.room);
  if(rooms.length===2&&rooms[0].id===rooms[1].id)continue;
  const coordinate=edge.orientation==='h'?edge.x+.5:edge.z+.5;
  let open=false;
  for(const side of sides){
    const room=side.cell.room,neighbor=side.neighbor;
    let dir;
    if(edge.orientation==='h')dir=side.cell.z===edge.z?'north':'south';
    else dir=side.cell.x===edge.x?'west':'east';
    if(gateFor(room,dir,coordinate)){open=true;break;}
  }
  if(open)continue;
  const base=Math.min(...sides.map(s=>s.cell.y));
  const wallHeight=Math.min(5.4,Math.max(...sides.map(s=>s.cell.room.wall||3.6)));
  const wallMat=rooms.some(r=>r.style==='tunnel')?brick:rooms.some(r=>r.style==='site_a'||r.style==='site_b')?pale:plaster;
  if(edge.orientation==='h')addBox(edge.x,base,edge.z-.16,1,wallHeight,.32,wallMat,true);
  else addBox(edge.x-.16,base,edge.z,.32,wallHeight,1,wallMat,true);
}

// Gate piers and lintels make each connection legible from a first-person view.
for(const room of dust2Layout.rooms){
  const [rx,rz,w,d]=room.rect,y=room.y||0;
  for(const [side,center,width]of room.gates||[]){
    const half=width/2,th=.52,h=Math.min(room.wall||3.6,4.8);
    if(side==='north'||side==='south'){
      const edgeZ=side==='north'?rz:rz+d,floorY=roomHeight(room,center,edgeZ);
      addBox(center-half-.23,floorY,edgeZ-.24,.46,h,.48,pale,false);
      addBox(center+half-.23,floorY,edgeZ-.24,.46,h,.48,pale,false);
      addBox(center-half,floorY+h-.42,edgeZ-.32,width,.42,.64,room.style==='site_b'?metal:roof,false);
      addBox(center-half+.18,floorY+.24,edgeZ-.36,.11,h-.72,.10,metal,false);
      addBox(center+half-.29,floorY+.24,edgeZ-.36,.11,h-.72,.10,metal,false);
      if(room.style==='tunnel')addBox(center-half+.08,floorY+.03,edgeZ-.31,width-.16,.16,.62,amber,false);
    }else{
      const edgeX=side==='west'?rx:rx+w,floorY=roomHeight(room,edgeX,center);
      addBox(edgeX-.24,floorY,center-half-.23,.48,h,.46,pale,false);
      addBox(edgeX-.24,floorY,center+half-.23,.48,h,.46,pale,false);
      addBox(edgeX-.32,floorY+h-.42,center-half,width,.42,.64,room.style==='site_b'?metal:roof,false);
      addBox(edgeX-.36,floorY+.24,center-half+.18,.10,h-.72,.11,metal,false);
      addBox(edgeX-.36,floorY+.24,center+half-.29,.10,h-.72,.11,metal,false);
    }
  }
}

// Low parapets, boxes, car silhouettes and site machinery are original props.
const prop=(x,z,w,h,d,m=plaster,y=0,solid=true)=>addBox(x,y,z,w,h,d,m,solid);
function crate(x,z,w=1.2,h=1,d=1,m=wood){
  const y=surfaceAt(x+w/2,z+d/2);prop(x,z,w,h,d,m,y,true);for(let k=.16;k<w;k+=.36)addBox(x+k,y,z-.025,.055,h+.03,.05,pale,false);
  for(let k=.16;k<d;k+=.36)addBox(x-.025,y,z+k,.05,h+.03,.055,pale,false);
  addBox(x-.04,y+h-.10,z-.04,w+.08,.10,d+.08,roof,false);
}
function barrel(x,z,color=rust){const y=surfaceAt(x,z);addCylinder(x,y,z,.42,1.05,color,20);for(const dy of [.24,.67,.95]){
  const ring=new T.Mesh(new T.TorusGeometry(.405,.035,6,20),metal);ring.position.set(x,y+dy,z);ring.rotation.x=Math.PI/2;scene.add(ring);
}}
function car(x,z,yaw=0){
  const y=surfaceAt(x,z),group=new T.Group();group.position.set(x,y,z);group.rotation.y=yaw;
  const body=new T.Mesh(new T.BoxGeometry(3.2,.72,1.55),blue);body.position.y=.62;body.castShadow=true;group.add(body);
  const cab=new T.Mesh(new T.BoxGeometry(1.65,.72,1.32),dark);cab.position.set(-.18,1.28,0);cab.castShadow=true;group.add(cab);
  for(const [wx,wz]of [[-1.02,-.68],[-1.02,.68],[1.02,-.68],[1.02,.68]]){
    const wheel=new T.Mesh(new T.CylinderGeometry(.32,.32,.2,14),dark);wheel.rotation.z=Math.PI/2;wheel.position.set(wx,.34,wz);group.add(wheel);
  }
  scene.add(group);colliders.push({min:[x-1.62,y,z-1.05],max:[x+1.62,y+2,z+1.05],noMove:false,noRay:false});
}

// Route-side architectural signatures and cover positions from the overhead plan.
for(const [x,z,w,d]of [[-49,-5,2.8,1.2],[-43,-12,1.5,1.5],[-50,-25,1.4,1.4],[-39,-39,1.8,1.4]])crate(x,z,w,1.15,d);
car(-46,-19,Math.PI/2);barrel(-37,-36,fadedRed);barrel(-37,-39,sunRust);
crate(-49,-38,2.1,1.7,2.0,roof);crate(-42,-41,2.6,1.3,1.2,wood);crate(-38,-28,1.2,1.2,1.2,wood);
prop(35,-24,3.6,1.75,2.1,wood);prop(46,-25,2.3,1.45,1.3,roof);crate(49,-13,1.3,1.1,1.1);
crate(37,-12,2.2,1.15,1.2,wood);crate(45,-10,1.15,1.0,1.0,roof);barrel(51,-18,metal);
for(const [x,z]of [[-10,39],[9,39],[-10,49],[9,49]])crate(x,z,.95,.75,.85,wood);
for(const [x,z]of [[-5.5,28],[5.5,28],[-5.5,18],[5.5,18]])barrel(x,z,clayBarrel);
// A short roof canopy at the T crossroads and a stone arch at B tunnel mouth.
for(const x of [-7,5])for(const z of [27,31])prop(x,z,.18,3.2,.18,metal,0,true);
prop(-7,26,12,.22,.24,roof,3.15,false);
prop(22,14,10,.18,.28,roof,3.0,false);
// Blue glazed service windows and lamp heads on long façades.
const glass=mat('deep-blue-window',0x426063,{roughness:.36,metalness:.16,emissive:0x172526,emissiveIntensity:.28});
for(const [x,z]of [[-12,34],[-12,-29],[-47,14],[27,6],[30,-34]]){
  addBox(x,2,z,.08,.85,2.1,glass,false);
}

function makeSign(label,accent='#e8cf9b'){
  const canvas=createCanvas(512,128),ctx=canvas.getContext('2d');ctx.fillStyle='#243236';ctx.fillRect(0,0,512,128);
  ctx.fillStyle=accent;ctx.fillRect(0,0,16,128);ctx.strokeStyle='#ddc79b';ctx.lineWidth=5;ctx.strokeRect(22,9,480,110);
  ctx.fillStyle='#f4e6c5';ctx.font='bold 52px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(label,270,65,450);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  const material=mat(`callout-${label.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`,0xffffff,{roughness:.7,map});material.side=T.DoubleSide;return material;
}
for(const [label,x,y,z,yaw,color]of [
  ['LONG A',-45,3.1,5,0,'#bd794e'],['MID',0,3.0,15,Math.PI,'#768f8d'],
  ['UPPER TUNNELS',23,2.65,23,0,'#a76c4b'],['A SITE',-44,3.15,-24,0,'#ca8c4e'],
  ['B SITE',44,3.25,-8,Math.PI,'#a45440'],['CT SPAWN',0,3.6,-37,Math.PI,'#688b92']
]){
  const m=makeSign(label,color),mesh=new T.Mesh(new T.PlaneGeometry(3.5,.82),m);mesh.position.set(x,y,z);mesh.rotation.y=yaw;scene.add(mesh);
}

// Tunnel lids are cut only over the authored tunnel cells. Their underside
// carries warm lamps; floor elevations and collision remain grid-authored.
for(const room of dust2Layout.rooms){if(room.style!=='tunnel'||!room.ceiling)continue;const [x,z,w,d]=room.rect;
  addBox(x,room.y+room.ceiling,z,w,.18,d,roof,true);
  for(let px=x+1.4;px<x+w-1;px+=3.1)for(let pz=z+2;pz<z+d-1;pz+=5.5){
    addBox(px-.28,room.y+room.ceiling-.24,pz-.13,.56,.08,.26,amber,false);
  }
  // Broad inset ribs make the tunnel read as a built space instead of a box.
  for(let pz=z+2;pz<z+d-1;pz+=4){
    addBox(x+.12,room.y+room.ceiling-.24,pz-.09,w-.24,.09,.18,metal,false);
  }
}

// Frame exterior walkways with retaining shoulders and pale crenellated rooflines.
for(const room of dust2Layout.rooms){
  if(!['yard','spawn','site_a','site_b'].includes(room.style))continue;
  const [x,z,w,d]=room.rect,y=room.y||0;
  for(let px=x+2;px<x+w-1;px+=4.2){
    addBox(px,y+room.wall-.48,z-.2,1.45,.12,.48,roof,false);
    addBox(px,y+room.wall-.48,z+d-.28,1.45,.12,.48,roof,false);
  }
}

// Flush merged geometry by material for a compact runtime scene.
for(const [material,geometries]of batches){
  const merged=geometries.length===1?geometries[0]:mergeGeometries(geometries,false);
  const mesh=new T.Mesh(merged,material);mesh.name=`dust2-v${version}-${material.name}`;mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);
}

const sun=new T.DirectionalLight(0xffdeb0,1.82);sun.name=`dust2-v${version}-sun`;sun.target.position.set(0,0,-1);sun.add(sun.target);
sun.position.set(-55,76,42);sun.castShadow=true;sun.shadow.camera.left=-75;sun.shadow.camera.right=75;sun.shadow.camera.top=75;sun.shadow.camera.bottom=-75;sun.shadow.camera.near=12;sun.shadow.camera.far=190;scene.add(sun);
const skyTexture=new T.CanvasTexture(dust2Sky(sun.position));skyTexture.colorSpace=T.SRGBColorSpace;skyTexture.name=`dust2-v${version}-desert-sky`;
const skyMaterial=new T.MeshBasicMaterial({map:skyTexture,depthWrite:false,fog:false,toneMapped:false});
const sky=new T.Mesh(new T.SphereGeometry(260,48,24).scale(-1,1,1),skyMaterial);sky.name=`dust2-v${version}-sky`;
sky.userData.ghRender={renderOrder:-1000,frustumCulled:false,depthWrite:false,fog:false,toneMapped:false,allowOverride:false};scene.add(sky);

const spawns=['T','CT'].flatMap((side,team)=>dust2Layout.spawns[side].map(p=>({pos:p,yaw:team===0?0:Math.PI,team})));
const anchors=Object.fromEntries(Object.entries(dust2Layout.sites).map(([name,s])=>[name,[s.center]]));
const sites=Object.fromEntries(Object.entries(dust2Layout.sites).map(([name,s])=>[name,[[
  [1,0,0,s.bounds.min[0],s.bounds.max[0]],[0,1,0,s.bounds.min[1],s.bounds.max[1]],[0,0,1,s.bounds.min[2],s.bounds.max[2]]
]]]));
// Walls and cover are complete before navigation is validated. Adjacent floor
// cells alone do not establish a route through a doorway or around a crate.
const collisionWorld=new World(colliders,dust2Layout.bounds);
const clearAt=(x,y,z)=>!collisionWorld.blockedAt(x,y,z,1.8);
const nodeIndex=new Map(),nodes=[];
for(let i=0;i<nav.length;i++){
  const [x,y,z]=nav[i].pos;
  if(clearAt(x,y,z)){nodeIndex.set(i,nodes.length);nodes.push({pos:nav[i].pos,links:[]});}
}
let blockedLinks=0,unclimbableLinks=0;
for(const [oldIndex,index]of nodeIndex){
  const a=nav[oldIndex].pos;
  for(const next of nav[oldIndex].links){
    if(!nodeIndex.has(next))continue;
    const b=nav[next].pos;
    // Descents may remain one-way; the production movement step is 42 cm.
    if(b[1]-a[1]>.42){unclimbableLinks++;continue;}
    const y=Math.max(a[1],b[1]);
    if(![.25,.5,.75].every(t=>clearAt(a[0]+(b[0]-a[0])*t,y,a[2]+(b[2]-a[2])*t))){blockedLinks++;continue;}
    nodes[index].links.push(nodeIndex.get(next));
  }
}
const world={bounds:dust2Layout.bounds,colliders,nodes};
const raw=Buffer.from(await new GLTFExporter().parseAsync(scene,{binary:true,onlyVisible:false}));
const sceneBytes=await compressGlb(raw),worldBytes=Buffer.from(JSON.stringify(world)),gameplayBytes=Buffer.from(JSON.stringify({spawns,anchors,sites},null,2)+'\n');
const manifest={schema:1,id:mapId,name:'炙热沙城 II（项目素材重建）',version,clientScene:'gltf',training:false,
  sceneAsset:`assets/maps/${mapId}/${version}/scene.glb`,sceneBytes:sceneBytes.length,sceneSHA256:sha(sceneBytes),worldAsset:'world.json',gameplayAsset:'gameplay.json',
  environment:{background:'b6a47f',fogColor:'b6a47f',fogDensity:.0026}};
const build={schema:1,mapId,version,stage:'authored-top-down-elevation-rebuild',source:'Independently authored Dust II overhead route plan informed by public callout maps and an open Blender A-site elevation reference',
  reference:dust2Reference,elevationReference:dust2ElevationReference,construction:'Fresh room, ramp and stepped route geometry from an authored top-down layout; original project-created geometry, covers, materials and lighting',
  rooms:dust2Layout.rooms.map(r=>({id:r.id,rect:r.rect,y:r.y,stair:r.stair,ceiling:r.ceiling,style:r.style})),walkableCells:nav.length,navigationNodes:nodes.length,colliders:colliders.length,spawnCount:spawns.length,
  navigation:{blockedNodes:nav.length-nodes.length,blockedLinks,unclimbableLinks},
  routes:['T Spawn → Outside Long → Long Doors → Long A → Pit → A Ramp → A Site','T Spawn → Top Mid → Mid Doors → CT Mid → A Short/Catwalk → A Site','T Spawn → Outside Tunnels → Upper Tunnels → B Tunnels → B Site','Mid → Lower Tunnels → Upper Tunnels → B Site'],
  references:{'tools/map-source/dust2-layout.mjs':sha(await read('tools/map-source/dust2-layout.mjs'))},
  assets:{'scene.glb':{bytes:sceneBytes.length,sha256:manifest.sceneSHA256},'world.json':{bytes:worldBytes.length,sha256:sha(worldBytes)},'gameplay.json':{bytes:gameplayBytes.length,sha256:sha(gameplayBytes)}}};
await fs.mkdir(out,{recursive:true});
await Promise.all([
  fs.writeFile(path.join(out,'scene.glb'),sceneBytes),fs.writeFile(path.join(out,'world.json'),worldBytes),
  fs.writeFile(path.join(out,'gameplay.json'),gameplayBytes),fs.writeFile(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n'),
  fs.writeFile(path.join(out,'build.json'),JSON.stringify(build,null,2)+'\n'),
  fs.writeFile(path.join(out,'LICENSE.txt'),'Fresh Golden Hour Dust II-style layout and all scene geometry are independently authored from public overhead callouts. Elevation proportions were referenced from StarKnightt/counter-strike-in-browser (MIT): https://github.com/StarKnightt/counter-strike-in-browser. No geometry or textures were copied.\n'),
]);
console.log(JSON.stringify({id:mapId,version,rooms:dust2Layout.rooms.length,walkableCells:nav.length,navigationNodes:nodes.length,navigation:build.navigation,colliders:colliders.length,spawns:spawns.length,sceneBytes:sceneBytes.length},null,2));
