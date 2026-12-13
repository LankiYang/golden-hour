import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname,'..');
const bin = path.join(root,'bin');
await fs.mkdir(bin,{recursive:true});
const tmp = await fs.mkdtemp(path.join(bin,'solo-'));
try {
  const copy = async (from,to=from) => {
    await fs.mkdir(path.dirname(path.join(tmp,to)),{recursive:true});
    await fs.copyFile(path.join(root,from),path.join(tmp,to));
  };
  await copy('cmd/solo/main_js.go','main_js.go');
  await copy('docs/design/grayharbor/balance.json');
  await copy('.local/cordon/poses.json');
  const registry = JSON.parse(await fs.readFile(path.join(root,'assets/maps/catalog.json')));
  const {field, profiles} = JSON.parse(await fs.readFile(path.join(root,'assets/training/catalog.json')));
  for (const {id,version} of registry.maps.filter(m => profiles.team.maps.includes(m.id))) {
    for (const file of ['manifest.json','world.json','gameplay.json']) {
      const src='maps/'+id+'/'+version+'/'+file;
      await copy('assets/'+src,src);
    }
  }
  for (const file of ['manifest.json','world.json','gameplay.json']) {
    const src='maps/'+field.id+'/'+field.version+'/'+file;
    await copy('.local/cordon/assets/'+src,src);
  }
  execFileSync('go',['build','-trimpath','-ldflags=-s -w','-o','solo.wasm','.'],{
    cwd:tmp,env:{...process.env,GOOS:'js',GOARCH:'wasm',CGO_ENABLED:'0'},stdio:'inherit',
  });
  const runtime=execFileSync('go',['env','GOROOT'],{encoding:'utf8'}).trim();
  const dest=path.join(root,'assets/training');
  await fs.mkdir(dest,{recursive:true});
  await fs.copyFile(path.join(runtime,'lib/wasm/wasm_exec.js'),path.join(dest,'wasm_exec.js'));
  await fs.copyFile(path.join(runtime,'LICENSE'),path.join(dest,'GO-LICENSE.txt'));
  await fs.writeFile(path.join(dest,'solo.bin'),gzipSync(await fs.readFile(path.join(tmp,'solo.wasm')),{level:9}));
} finally { await fs.rm(tmp,{recursive:true,force:true}); }
