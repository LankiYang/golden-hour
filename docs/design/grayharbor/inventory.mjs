import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const dir=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(dir,'../../..');
const source=path.resolve(root,'../cordon-local');
const manifest=JSON.parse(await fs.readFile(path.join(source,'assets/manifest.json'),'utf8'));
const labels=['sportsHall','fieldTent','cot','wardScreen','triageDesk','ambo','armyTruck','schoolBus','supplyStack','crate','pallet','weldPanel','weldGate','jersey','bagWall','generator','distBoard','cableRun','waterBowser','helicopter','lightTower','doorLeaf','tripodLamp','waySign','booth','boomGate','cabinet','changingBlock','tower','ammocan','medkit'];
const selected=[];
for(const label of labels){
 const candidates=manifest.assets.filter(a=>a.category==='props'&&a.label.split(' / seed')[0]===label);
 if(!candidates.length)throw Error('Missing source asset '+label);
 // Stable representative; exact variant fit is verified during the blockout.
 const a=candidates[0];selected.push({...a,usage:label,sourceRoot:'cordon-local/assets',selection:'candidate representative; source dimensions and material fit pending'});
}
selected.push(...manifest.assets.filter(a=>a.category==='characters'&&[2,3].includes(JSON.parse(a.key.slice(a.key.indexOf(':')+1))[2])).map(a=>({...a,usage:'zombie-lod2-3',sourceRoot:'cordon-local/assets'})));
for(const a of selected){
 const bytes=await fs.readFile(path.join(source,'assets',a.file));
 if(bytes.length!==a.bytes||createHash('sha256').update(bytes).digest('hex')!==a.sha256)throw Error('Source asset differs: '+a.file);
 await fs.access(path.join(source,'assets',a.metadata));
}
const bytes=selected.reduce((sum,a)=>sum+a.bytes,0);
const port=JSON.parse(await fs.readFile(path.join(root,'tools/map-source/port-prefabs/source.json'),'utf8'));
const output={schema:1,status:'design-candidate-inventory-not-a-runtime-bundle',date:'2026-11-19',uniqueCordonFiles:selected.length,cordonGLBBytes:bytes,cordonGLBMiB:+(bytes/1048576).toFixed(2),excludes:['metadata JSON','textures baked from procedural materials','shared game renderer','ground/wall modules','container extraction','source license clearance'],assets:selected,existingGoldenHour:[{source:'golden-hour/tools/map-source/port-prefabs/library.glb',sourceManifest:'golden-hour/tools/map-source/port-prefabs/source.json',bytes:port.bytes,sha256:port.sha256,items:port.items.filter(a=>a.assetKind==='container20'),usage:'Extract container modules; a pass-through scene needs openings and matching collision data.'},{source:'golden-hour/tools/map-source/sublevel-07-tdm.mjs',usage:'Re-author reusable industrial cover modules from existing baked scene; not counted in source bytes.'}]};
await fs.writeFile(path.join(dir,'asset-candidates.json'),JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify({uniqueCordonFiles:output.uniqueCordonFiles,cordonGLBMiB:output.cordonGLBMiB,portLibraryMiB:+(port.bytes/1048576).toFixed(2)}));
