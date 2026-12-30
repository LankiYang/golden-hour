import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');

// Package directly from memory. Only the explicit "build-solo" command updates
// the tracked fallback that the standalone Go server serves to local players.
export async function buildSolo() {
  const bin = path.join(root, 'bin');
  await fs.mkdir(bin, {recursive:true});
  const tmp = await fs.mkdtemp(path.join(bin, 'solo-'));
  try {
    const copy = async (from, to=from) => {
      await fs.mkdir(path.dirname(path.join(tmp, to)), {recursive:true});
      await fs.copyFile(path.join(root, from), path.join(tmp, to));
    };
    await copy('cmd/solo/main_js.go', 'main_js.go');
    await copy('docs/design/grayharbor/balance.json');
    await copy('.local/cordon/poses.json');
    // The game package already embeds the full base registry via assets.Maps.
    // Only cooperative data lives outside that registry.
    const {field} = JSON.parse(await fs.readFile(path.join(root,'assets/training/catalog.json')));
    for (const file of ['manifest.json', 'world.json', 'gameplay.json']) {
      const asset = 'maps/' + field.id + '/' + field.version + '/' + file;
      await copy('.local/cordon/assets/' + asset, asset);
    }
    execFileSync('go', ['build','-buildvcs=false','-trimpath','-ldflags=-s -w','-o','solo.wasm','main_js.go'], {
      cwd:tmp, env:{...process.env,GOOS:'js',GOARCH:'wasm',CGO_ENABLED:'0'}, stdio:'inherit',
    });
    const runtime = execFileSync('go',['env','GOROOT'],{encoding:'utf8'}).trim();
    return new Map([
      ['assets/training/solo.bin', gzipSync(await fs.readFile(path.join(tmp,'solo.wasm')),{level:9})],
      ['assets/training/wasm_exec.js', await fs.readFile(path.join(runtime,'lib/wasm/wasm_exec.js'))],
      ['assets/training/GO-LICENSE.txt', await fs.readFile(path.join(runtime,'LICENSE'))],
    ]);
  } finally {
    await fs.rm(tmp, {recursive:true,force:true});
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  for (const [name, bytes] of await buildSolo()) await fs.writeFile(path.join(root, name), bytes);
}
