import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {World,motion,SPRINT} from '../client/simulation.js';
const dir='assets/maps/shipment/3/';
const world=JSON.parse(fs.readFileSync(dir+'world.json')),build=JSON.parse(fs.readFileSync(dir+'build.json')),gameplay=JSON.parse(fs.readFileSync(dir+'gameplay.json')),manifest=JSON.parse(fs.readFileSync(dir+'manifest.json'));
const w=new World(world.colliders,world.bounds);
const local=(b,x,y,z)=>({x:b.pos[0]+Math.cos(b.yaw)*x+Math.sin(b.yaw)*z,y:y+b.pos[1],z:b.pos[2]-Math.sin(b.yaw)*x+Math.cos(b.yaw)*z});
const localYaw=(b,yaw,x,y,z)=>({x:b.pos[0]+Math.cos(yaw)*x+Math.sin(yaw)*z,y:y+b.pos[1],z:b.pos[2]-Math.sin(yaw)*x+Math.cos(yaw)*z});
test('v3 publishes the authored terminal exterior under a fresh cache key',()=>{
 assert.equal(manifest.version,'3');
 assert.equal(manifest.sceneAsset,'assets/maps/shipment/3/scene.glb');
 assert.deepEqual(build.exterior,{theme:'working-container-terminal',cranes:3,cargoStacks:31,cargoBoxes:169,warehouses:3,floodlightMasts:7,vessels:1});
 assert.equal(build.atmosphere.fogColor,manifest.environment.fogColor);
 assert.ok(build.atmosphere.fogDensity>0);
});
test('User-corrected containers keep the marked door closed and one opposite door open',()=>{
 for(const id of ['W1','E1','C-SW-1']){
  const b=build.layout.find(b=>b.id===id),openYaw=b.yaw+(b.singleYawOffset||0),openDir={x:Math.cos(openYaw),y:0,z:-Math.sin(openYaw)};
  assert.equal(b.state,'single',id+' must be single-entry');
  const openOutside=localYaw(b,openYaw,3.8,.19,0),into={x:-openDir.x,y:0,z:-openDir.z};
  assert.equal(w.raycast({...openOutside,y:1.6},into,1.5),null,id+' open end is blocked');
  const closedInside=localYaw(b,openYaw,-2.45,1.6,0);
  assert.ok(w.raycast(closedInside,into,1.5),id+' marked door is still open');
  const from=openOutside;
  const m=motion({...from,ground:true});
  for(let tick=0;tick<100;tick++)w.move(m,{forward:1,right:0,yaw:Math.atan2(openDir.x,openDir.z),buttons:SPRINT});
  const progress=(m.x-from.x)*into.x+(m.z-from.z)*into.z;
  assert.ok(progress>5.8,id+' open side walking stalled '+progress);
 }
});
test('single-entry containers admit the entry but preserve rear and side walls',()=>{
 for(const id of ['N1','S1','C-NE-1']){
  const b=build.layout.find(b=>b.id===id);
  for(let x=-2.4;x<=3.6;x+=.1){const p=local(b,x,.19,0);assert.equal(w.blockedAt(p.x,p.y,p.z,1.8),false,`${id} interior obstructed`);}
  for(const [x,z]of [[-3,0],[0,-1.2],[0,1.2]]){const p=local(b,x,.19,z);assert.equal(w.blockedAt(p.x,p.y,p.z,1.8),true,`${id} wall missing`);}
  const p=local(b,0,1.5,0),d={x:-Math.cos(b.yaw),y:0,z:Math.sin(b.yaw)};
  const hit=w.raycast(p,d,4);assert.ok(hit&&hit.distance<3.1,`${id} rear does not block shots`);
 }
});
test('all navigation edges and spawn candidates remain connected and traversable',()=>{
 const seen=new Set([0]),queue=[0];for(let i=0;i<queue.length;i++)for(const j of world.nodes[queue[i]].links)if(!seen.has(j)){seen.add(j);queue.push(j);}
 assert.equal(seen.size,world.nodes.length);
 for(const n of world.nodes){assert.equal(w.blockedAt(n.pos[0],n.pos[1]+.015,n.pos[2],1.8),false);
  for(const j of n.links){const b=world.nodes[j];for(let step=0;step<=12;step++){const t=step/12,p=n.pos.map((x,i)=>x+(b.pos[i]-x)*t);assert.equal(w.blockedAt(p[0],Math.max(p[1],w.groundAt(p[0],p[2],.3))+.015,p[2],1.8),false);}}
 }
 for(const p of gameplay.spawns){
  assert.equal(w.blockedAt(p.pos[0],p.pos[1]+.015,p.pos[2],1.8),false);
  const [x,y,z]=p.pos,m=motion({x,y:y+.015,z,ground:true});
  for(let tick=0;tick<40;tick++)w.move(m,{forward:1,right:0,yaw:p.yaw,buttons:SPRINT});
  assert.ok(-(m.x-x)*Math.sin(p.yaw)-(m.z-z)*Math.cos(p.yaw)>1.5,`spawn faces an immediate wall: ${p.pos}`);
 }
 for(const id of ['W1','E1','N1','S1']){const b=build.layout.find(b=>b.id===id);assert.ok(world.nodes.some(n=>Math.hypot(n.pos[0]-b.pos[0],n.pos[2]-b.pos[2])<.6),`${id} missing interior navigation`);}
});
