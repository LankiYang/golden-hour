import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');

// Stadium simulation files stay in the optional release. They are the only
// data outside the public map directories required for offline co-op.
export async function buildFieldData(sourceRoot = root) {
  const { field } = JSON.parse(await fs.readFile(path.join(sourceRoot, 'assets/training/catalog.json')));
  const source = path.join(sourceRoot, 'content', field.id, field.version);
  const data = { id:field.id, version:field.version };
  for (const key of ['world', 'gameplay', 'poses'])
    data[key] = await fs.readFile(path.join(source, key + '.json'), 'utf8');
  data.balance = await fs.readFile(path.join(sourceRoot, 'docs/design/grayharbor/balance.json'), 'utf8');
  return gzipSync(JSON.stringify(data), {level:9});
}

// Package directly from memory. Only the explicit "build-solo" command updates
// the tracked fallback that the standalone Go server serves to local players.
export async function buildSolo() {
  const bin = path.join(root, 'bin');
  await fs.mkdir(bin, {recursive:true});
  const tmp = await fs.mkdtemp(path.join(bin, 'solo-'));
  try {
    const target = path.join(tmp, 'solo.wasm');
    execFileSync('go', ['build','-buildvcs=false','-trimpath','-ldflags=-s -w','-o', target,'./cmd/solo'], {
      cwd:root, env:{...process.env,GOOS:'js',GOARCH:'wasm',CGO_ENABLED:'0'}, stdio:'inherit',
    });
    const runtime = execFileSync('go',['env','GOROOT'],{encoding:'utf8'}).trim();
    return new Map([
      ['assets/training/solo.bin', gzipSync(await fs.readFile(target),{level:9})],
      ['assets/training/wasm_exec.js', await fs.readFile(path.join(runtime,'lib/wasm/wasm_exec.js'))],
      ['assets/training/GO-LICENSE.txt', await fs.readFile(path.join(runtime,'LICENSE'))],
    ]);
  } finally {
    await fs.rm(tmp, {recursive:true,force:true});
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const files = await buildSolo();
  files.set('assets/training/field.bin', await buildFieldData());
  for (const [name, bytes] of files) await fs.writeFile(path.join(root, name), bytes);
}
