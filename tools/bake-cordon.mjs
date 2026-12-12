import fs from 'node:fs/promises';
import {once} from 'node:events';
import {chromium} from '../../cordon-local/node_modules/playwright/index.mjs';
import {build} from '../../cordon-local/node_modules/esbuild/lib/main.js';
import {server} from '../../cordon-local/serve.mjs';
import {compressGlbWithStats} from './map-source/compress-glb.mjs';

const target = '.local/cordon';
await fs.mkdir(target,{recursive:true});
const exporter = await build({stdin:{contents:`
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';
window.exportWorld = async () => {
 const {world:w, THREE:T} = window.__G;
 const scene=new T.Scene();
 scene.userData.ghHemisphere={sky:[.73,.83,1],ground:[.47,.42,.39],intensity:2.1};
 const sun=new T.DirectionalLight(0xffebce,1.6);
 sun.position.set(10,30,-20);
 scene.add(sun);
 const surfaces=new Map();
 const colors=new Map();
 function surfaceTexture(texture) {
   if(colors.has(texture))return colors.get(texture);
   const {data,width,height}=texture.image;
   const canvas=document.createElement('canvas');
   canvas.width=width;canvas.height=height;
   const pixels=new Uint8ClampedArray(data);
   for(let i=3;i<pixels.length;i+=4)pixels[i]=255;
   canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
   const scaled=document.createElement('canvas');
   scaled.width=scaled.height=128;
   scaled.getContext('2d').drawImage(canvas,0,0,128,128);
   const result=new T.CanvasTexture(scaled);
   result.flipY=false;
   result.colorSpace=T.SRGBColorSpace;
   result.wrapS=result.wrapT=T.RepeatWrapping;
   colors.set(texture,result);
   return result;
 }
 for (const obj of [...w.meshes,...(w.ground.meshes || [w.ground.road])]) {
   const g=obj.geometry;
   g.deleteAttribute('mask');
   const m=obj.material;
   if(!surfaces.has(m)){
     const name=obj.name.split('|')[0];
     const ground=!w.meshes.includes(obj);
     const color=ground ? (obj===w.ground.field ? 0x43684a : 0x515560) : m.color;
     const material=new T.MeshStandardMaterial({color,vertexColors:!!g.attributes.color,
       map:m.map?.image?.getContext ? m.map : null, roughness:.78,side:T.DoubleSide,
       transparent:m.transparent,opacity:m.opacity,alphaTest:m.alphaTest});
     if(m.isMeshBasicMaterial) material.emissive.copy(m.color);
     const uniforms=m.userData.u;
     if(uniforms?.tAlb?.value?.image?.data){
       material.map=surfaceTexture(uniforms.tAlb.value);
       material.userData.cordonScale=uniforms.uTex.value.x;
       material.roughness=ground?.48:Math.min(.84,m.roughness);
       const orm=uniforms.tOrm.value.image.data;
       let metal=0,rough=0;
       for(let i=0;i<orm.length;i+=4){metal+=orm[i+2];rough+=orm[i+1];}
       material.metalness=m.metalness*metal*4/(255*orm.length);
       if(!ground)material.roughness=Math.max(.12,m.roughness*rough*4/(255*orm.length));
       if(ground)material.color.setRGB(1,1,1);
     }
     material.name=name;
     surfaces.set(m,material);
   }
   if(!surfaces.get(m).map||surfaces.get(m).userData.cordonScale)g.deleteAttribute('uv');
   for(const [key,scale] of [['position',1024],['color',128],['normal',128]]){
     const values=g.attributes[key]?.array;
     if(!values)continue;
     for(let i=0;i<values.length;i++) values[i]=Math.round(values[i]*scale)/scale;
   }
   const mesh=new T.Mesh(g.index ? g : mergeVertices(g,.0001),surfaces.get(m));
   mesh.name=obj.name;
   mesh.applyMatrix4(obj.matrixWorld);
   scene.add(mesh);
 }
 for(const obj of w.ground.meshes||[w.ground.road]){
   const road=obj.material.userData.road;
   const {x,z,y,w:invDepth}=road.uGMarkR.value;
   const plane=new T.PlaneGeometry(1/z,1/invDepth);
   plane.rotateX(-Math.PI/2);
   const paint=new T.MeshBasicMaterial({map:road.tGMark.value,transparent:true,depthWrite:false,opacity:.74});
   const marks=new T.Mesh(plane,paint);
   marks.position.set(x+.5/z,.012,y+.5/invDepth);
   marks.name='ground-markings';
   scene.add(marks);
 }
 const data=await new GLTFExporter().parseAsync(scene,{binary:true,maxTextureSize:1024});
 for(let i=0;i<data.byteLength;i+=524288){
  const chunk=new Uint8Array(data,i,Math.min(524288,data.byteLength-i));
  let str='';
  for(let j=0;j<chunk.length;j+=8192)str+=String.fromCharCode(...chunk.subarray(j,j+8192));
  await window.saveChunk(btoa(str));
 }
};`,resolveDir:process.cwd()},bundle:true,write:false});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--enable-unsafe-swiftshader']});
try {
 for(const map of process.argv.slice(2).length ? process.argv.slice(2) : ['halsey','field']){
  const page=await browser.newPage({viewport:{width:400,height:300}});
  const chunks=[];
  await page.exposeFunction('saveChunk',data=>{chunks.push(Buffer.from(data,'base64'))});
  page.on('pageerror',console.error);
  await page.goto('http://127.0.0.1:'+server.address().port+'/?map='+map+'&q=low&auto=1&bot=0');
  await page.waitForFunction(()=>window.__G?.game || window.__fatal,null,{timeout:180000});
  const meta=await page.evaluate(()=>{
   if(window.__fatal) throw Error(window.__fatal);
   const {world:w,render}=window.__G;
   render.renderer.setAnimationLoop(null);
   w.root.updateMatrixWorld(true);
   return {colliders:w.colliders,start:w.start,spawns:w.spawns,pickups:w.pickups,stats:w.stats};
  });
  console.log(map,meta.stats.tris,meta.colliders.length);
  await fs.writeFile(target+'/'+map+'.json',JSON.stringify(meta));
  await page.addScriptTag({content:exporter.outputFiles[0].text});
  await page.evaluate(()=>window.exportWorld());
  await page.close();
  const {bytes}=await compressGlbWithStats(Buffer.concat(chunks),{lossy:false});
  await fs.writeFile(target+'/'+map+'.glb',bytes);
  console.log(map,(bytes).length);
 }
} finally {await browser.close();server.close()}

await import('./map-source/cordon-world.mjs');
