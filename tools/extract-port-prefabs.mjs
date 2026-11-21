// Offline, user-supplied source -> reusable assets. Never shipped to players.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
if(!process.argv[2]) throw Error('Usage: node tools/extract-port-prefabs.mjs /path/to/source-port-project');
const source=path.resolve(process.argv[2]);
const out=path.resolve('tools/map-source/port-prefabs');await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.GH_CHROME_EXECUTABLE || undefined});
try {
 const page=await browser.newPage();
 await page.goto('file://'+path.join(source,'game_v1.html')+'?noaudio=1&q=test');
 await page.waitForFunction(()=>globalThis.__G?.props&&globalThis.__ready,null,{timeout:180000});
 await page.addScriptTag({path:path.join(source,'tools/exporter.bundle.js')});
 await page.addScriptTag({path:path.join(source,'tools/page-api.js')});
 const result=await page.evaluate(async()=>{
  const g=__G,T=g.THREE,scene=new T.Scene(),items=[];g.renderer.setAnimationLoop(null);
  const specs=[...['red','blue','green','white','grey','orange'].map(color=>({name:'container-'+color,kind:'container20',color,doors:0})),
   ...['grey','blue','red'].map(color=>({name:'container-open-'+color,kind:'container20',color,doors:1})),
   ...['forklift','barrel','pallet_stack','dumpster','jersey_barrier','traffic_cone','tire_stack','crate_wood'].map(kind=>({name:kind,kind}))];
  const prepared=new Map();
  for(const spec of specs){
   const object=g.props.build(spec.kind,{seed:7,wear:.5,color:spec.color,doors:spec.doors||0});object.name=spec.name;
   const remove=[];object.traverse(o=>{if(o.isMesh&&[o.material].flat().some(m=>/^(decal_logo_|label|label_atlas)/.test(m?.name||'')))remove.push(o);});remove.forEach(o=>o.removeFromParent());
   object.traverse(o=>{if(!o.isMesh)return;o.geometry=o.geometry.clone();o.geometry.computeVertexNormals();const m=o.material;
    if(Array.isArray(m))throw Error('Unexpected multi material prefab');
    const tile=m.userData?.tile||[1,1],uv=o.geometry.attributes.uv;
    if(uv&&m.name!=='asphalt_baked')for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)/tile[0],uv.getY(i)/tile[1]);
    if(!prepared.has(m))prepared.set(m,__prefabApi.debug.prepMaterial(m));o.material=prepared.get(m);
    o.userData={ghRender:{castShadow:true,receiveShadow:true}};
   });
   object.userData={assetKind:spec.kind,colliders:object.userData.colliders,size:object.userData.size};
   items.push({name:object.name,...object.userData});scene.add(object);
  }
  const bytes=new Uint8Array(await new __GLTFExporter().parseAsync(scene,{binary:true}));let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return{base64:btoa(binary),items};
 });
 const bytes=Buffer.from(result.base64,'base64');await fs.writeFile(path.join(out,'library.glb'),bytes);
 const original=await fs.readFile(path.join(source,'game_v1.html'));
 await fs.writeFile(path.join(out,'source.json'),JSON.stringify({source:'user supplied port game_v1.html',sourceSHA256:createHash('sha256').update(original).digest('hex'),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),items:result.items},null,2)+'\n');
 console.log({bytes:bytes.length,assets:result.items.length});
}finally{await browser.close();}
