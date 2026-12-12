// Local collision repair. Read the user's existing scene in its gameplay frame.
// Never write render assets or overwrite the source world.
import fs from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { Vector3 } from 'three';
import { createHash } from 'node:crypto';
const root = '.local/dust2-v17-playtest/assets/maps/dust2/17/';
const raw = fs.readFileSync(root+'world.json');
const {colliders,bounds} = JSON.parse(raw);
const metadata = JSON.parse(fs.readFileSync(root+'build.json'));
const scene = fs.readFileSync(root+'scene.glb');
const hash = data => createHash('sha256').update(data).digest('hex');
if (hash(scene)!==metadata.assets['scene.glb'].sha256 || hash(raw)!==metadata.assets['world.json'].sha256)
  throw Error('Unexpected source files');
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({width:1,height:1,close(){}});
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const gltf = await loader.parseAsync(scene.buffer.slice(scene.byteOffset,scene.byteOffset+scene.length),'');
const tile = .35;
const key = (x,z) => x+z*1024;
const base = new Map(), mesh = new Map();
function add(map,k,h) {
  if (!map.has(k)) map.set(k,new Set());
  map.get(k).add(h);
}
for(const {min,max} of colliders.slice(0,metadata.floorColliders)) {
  for(let i=Math.round(min[0]/tile);i<Math.round(max[0]/tile);i++)
    for(let j=Math.round(min[2]/tile);j<Math.round(max[2]/tile);j++)
      add(base,key(i,j),Math.round(max[1]*20));
}
// Sample upward-facing triangles at the same tile centres as the original floors.
function sample(a,b,c) {
  const u = new Vector3().subVectors(b,a), v = new Vector3().subVectors(c,a);
  const normal = new Vector3().crossVectors(u,v);
  if(normal.y < .78*normal.length() || normal.y<1e-7) return;
  const x0 = Math.floor(Math.max(bounds.minX,Math.min(a.x,b.x,c.x))/tile);
  const x1 = Math.floor(Math.min(bounds.maxX,Math.max(a.x,b.x,c.x))/tile);
  const z0 = Math.floor(Math.max(bounds.minZ,Math.min(a.z,b.z,c.z))/tile);
  const z1 = Math.floor(Math.min(bounds.maxZ,Math.max(a.z,b.z,c.z))/tile);
  for(let i=x0;i<=x1;i++) for(let j=z0;j<=z1;j++){
    const x=(i+.5)*tile-a.x,z=(j+.5)*tile-a.z;
    const s=(z*v.x-x*v.z)/normal.y,t=(x*u.z-z*u.x)/normal.y;
    if(s<0||t<0||s+t>1) continue;
    const y=a.y+s*u.y+t*v.y;
    if(y>=-4.85&&y<=5.25) add(mesh,key(i,j),Math.round(y*20));
  }
}
for(const node of gltf.scene.children){
  if(!node.name.startsWith('tile_')) continue;
  node.updateMatrixWorld(true);
  const {index,attributes:{position}}=node.geometry;
  function point(i){
    const {x,y,z}=new Vector3().fromBufferAttribute(position,index.getX(i)).applyMatrix4(node.matrixWorld);
    return new Vector3(z,y,-x);
  }
  for(let i=0;i<index.count;i+=3) sample(point(i),point(i+1),point(i+2));
}
const queue=[], added=new Map();
let matches=0;
for(const [k,heights] of base) for(const h of heights){
  queue.push([k,h,0]);
  if([...mesh.get(k)||[]].some(y=>Math.abs(y-h)<6)) matches++;
}
console.log({tiles:base.size,mesh:mesh.size,matches});
// Grow only along connected surfaces, up to 2.8 m from authored walkable
// areas. Keep distinct levels separate at bridges and tunnel entrances.
for(const [k,h,depth] of queue){
  if(depth>=8) continue;
  for(const to of [k+1,k-1,k+1024,k-1024]){
    for(const y of mesh.get(to)||[]){
      if(Math.abs(y-h)>6 || [...base.get(to)||[]].some(v=>Math.abs(v-y)<40)) continue;
      add(base,to,y);
      add(added,y,to);
      queue.push([to,y,depth+1]);
    }
  }
}
const patches=[];
for(const [y,tiles] of added){
  for(const k of [...tiles].sort((a,b)=>a-b)){
    if(!tiles.has(k)) continue;
    let w=1,d=1;
    while(tiles.has(k+w)) w++;
    rows: while(true){
      for(let i=0;i<w;i++) if(!tiles.has(k+i+d*1024)) break rows;
      d++;
    }
    for(let i=0;i<w;i++) for(let j=0;j<d;j++) tiles.delete(k+i+j*1024);
    const z=Math.round(k/1024),x=k-z*1024;
    const coord=i=>Math.round(i*35)/100;
    patches.push({min:[coord(x),(5*y-22)/100,coord(z)],max:[coord(x+w),y/20,coord(z+d)],noMove:false,noRay:false});
  }
}
if(!patches.length||patches.length+colliders.length>20000) throw Error('Invalid floor count '+patches.length);
console.log({patches:patches.length});
fs.writeFileSync('.local/dust2-floor-patch.json',JSON.stringify({worldHash:hash(raw),colliders:patches}));
