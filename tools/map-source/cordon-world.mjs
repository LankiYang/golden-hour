import { crowdModel } from './cordon-crowd.mjs';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';

const root='.local/cordon/assets/maps';
const digest=data=>createHash('sha256').update(data).digest('hex');
const write=(file,value)=>fs.writeFile(file,JSON.stringify(value));
const maps=[];
const inventory=JSON.parse(await fs.readFile('../cordon-local/assets/manifest.json','utf8'));
for(const map of ['halsey','field']){
 const id='cordon-'+map, version='1', field=map==='field';
 const dir=root+'/'+id+'/'+version;
 await fs.mkdir(dir,{recursive:true});
 const data=JSON.parse(await fs.readFile('.local/cordon/'+map+'.json','utf8'));
 const bounds=field?{minX:-36.4,maxX:36.4,minZ:-47.2,maxZ:45.4}:{minX:-9.5,maxX:9.5,minZ:-22,maxZ:21};
 const {minX,maxX,minZ,maxZ}=bounds;
 const colliders=data.colliders.map(({c,h,yaw,bulletOnly,playerOnly,noBullet})=>({
  min:c.map((v,i)=>v-h[i]),max:c.map((v,i)=>v+h[i]),yaw:yaw||0,noMove:!!bulletOnly,noRay:!!(playerOnly||noBullet)
 }));
 colliders.push({min:[minX-1,-1,minZ-1],max:[maxX+1,0,maxZ+1]});
 for(const x of [minX,maxX])colliders.push({min:[x-.05,0,minZ],max:[x+.05,5,maxZ],noRay:true});
 for(const z of [minZ,maxZ])colliders.push({min:[minX,0,z-.05],max:[maxX,5,z+.05],noRay:true});
 if(field){
  colliders.push({min:[-21,0,-47.5],max:[9,.15,-31.5]});
  for(let i=1;i<=10;i++)colliders.push({min:[-35.6,0,-17],max:[-24.6-i*.8,i*.4,17]});
 }
 const obstacles=colliders.filter(c=>!c.noMove&&c.max[1]>.18&&c.min[1]<1.8).map(c=>({
  x:(c.max[0]+c.min[0])/2,z:(c.max[2]+c.min[2])/2,
  w:(c.max[0]-c.min[0])/2+.34,d:(c.max[2]-c.min[2])/2+.34,
  cos:Math.cos(c.yaw||0),sin:Math.sin(c.yaw||0)
 }));
 function free(x,z){
  return !obstacles.some(o=>Math.abs((x-o.x)*o.cos-(z-o.z)*o.sin)<o.w&&Math.abs((x-o.x)*o.sin+(z-o.z)*o.cos)<o.d);
 }
 const nodes=[],grid=new Map(),step=field?1:.5;
 for(let x=Math.ceil(minX);x<maxX;x+=step)for(let z=Math.ceil(minZ);z<maxZ;z+=step){
  if(!free(x,z))continue;
  const index=nodes.length,links=[];
  for(const [dx,dz] of [[0,-step],[-step,0],[-step,step],[-step,-step]]){
   const other=grid.get([x+dx,z+dz].join());
   if(other===undefined||![.25,.5,.75].every(t=>free(x+t*dx,z+t*dz)))continue;
   links.push(other);
   nodes[other].links.push(index);
  }
  grid.set([x,z].join(),index);
  nodes.push({pos:[x,field&&x>-21&&x<9&&z<-31.5?.15:0,z],links});
 }
 function nearest([x,z],list=nodes){
  const dist=n=>Math.hypot(n.pos[0]-x,n.pos[2]-z);
  return list.reduce((a,b)=>dist(a)<dist(b)?a:b);
 }
 const connected=new Set([nearest(data.start.p)]);
 for(const n of connected)for(const i of n.links)connected.add(nodes[i]);
 const reachable=[...connected];
 const spawns=[];
 for(const [dx,dz] of [[0,0],[1.4,0],[-1.4,0],[0,-1.4]]){
  const pos=nearest([data.start.p[0]+dx,data.start.p[1]+dz],reachable.filter(n=>spawns.every(s=>Math.hypot(s.pos[0]-n.pos[0],s.pos[2]-n.pos[2])>1))).pos;
  spawns.push({pos,yaw:data.start.yaw,team:0});
 }
 const anchors={entries:data.spawns.map(s=>nearest(s.p,reachable).pos),supplies:data.pickups.map(p=>nearest(p,reachable).pos)};
 const glb=await fs.readFile('.local/cordon/'+map+'.glb');
 if(glb.length>64*1024*1024)throw Error('scene exceeds budget');
 await fs.writeFile(dir+'/scene.glb',glb);
 await write(dir+'/manifest.json',{schema:1,id,version,name:field?'运动场 · Thornwake':'夜雨街区 · Halsey',clientScene:'gltf',sceneAsset:'assets/maps/'+id+'/1/scene.glb',sceneBytes:glb.length,sceneSHA256:digest(glb),worldAsset:'world.json',gameplayAsset:'gameplay.json',environment:{background:'17202b',fogColor:'283746',fogDensity:field?.009:.017}});
 await write(dir+'/world.json',{bounds,colliders,nodes});
 await write(dir+'/gameplay.json',{spawns,anchors});
 const actors={};
 for(const [kind,seed] of [['walker',1],['runner',4],['brute',6]]){
  actors[kind]={};
  for(const lod of [1,2,3]){
   const entry=inventory.assets.find(a=>a.file.includes('zombie-'+kind+'-'+seed+'-'+Math.min(lod,2)+'-'));
   let bytes=await fs.readFile('../cordon-local/assets/'+entry.file);
   if(lod===3)bytes=await crowdModel(bytes);
   const file=kind+'-lod'+lod+'.glb';
   await fs.writeFile(dir+'/'+file,bytes);
   actors[kind][lod]={file,bytes:bytes.length,sha256:digest(bytes)};
  }
 }
 actors.props={};
 for(const [name,key] of Object.entries({drone:'assembly:drone',ammo:'prop:'+map+':ammocan1',med:'prop:'+map+':medkit1'})){
  const entry=inventory.assets.find(a=>a.key===key);
  const bytes=await fs.readFile('../cordon-local/assets/'+entry.file);
  const file=name+'.glb';
  await fs.writeFile(dir+'/'+file,bytes);
  actors.props[name]={file,bytes:bytes.length,sha256:digest(bytes)};
 }
 await write(dir+'/actors.json',actors);
 maps.push({id,version});
 console.log(id,glb.length,connected.size,nodes.length,anchors.entries);
}
await write(root+'/catalog.json',{schema:1,defaultMap:maps[0].id,defaultMode:'cordon',maps});
await import('./cordon-poses.mjs');
