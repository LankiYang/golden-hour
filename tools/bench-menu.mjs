// node --experimental-vm-modules tools/bench-menu.mjs [package-directory]
// Static JS only. Bootstrap also starts the other three entries via import().
import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';

const { positionals } = parseArgs({ allowPositionals: true });
if (!vm.SourceTextModule || positionals.length > 1) {
  throw new Error('Usage: node --experimental-vm-modules tools/bench-menu.mjs [package-directory]');
}
const root = positionals[0] ?? fileURLToPath(new URL('../', import.meta.url));
const entries = ['bootstrap', 'telemetry', 'pvp', 'native-runtime'];
const deferred = ['maps/gltf-scene', 'maps/map-hud', 'modes/zombies',
  'modes/hardpoint', 'modes/defusal', 'maps/training-world'];

function graph(roots, files = new Map()) {
  function visit(file) {
    if (files.has(file)) return;
    const bytes = readFileSync(resolve(root, file));
    const module = new vm.SourceTextModule(bytes.toString('utf8'), { identifier: file });
    files.set(file, { rawBytes: bytes.length, gzip9Bytes: gzipSync(bytes, { level: 9 }).length });
    // Parse imports and re-exports without linking or evaluating any game code.
    for (const specifier of module.dependencySpecifiers) {
      const next = posix.join(posix.dirname(file), specifier);
      if (!/^\.\.?\//.test(specifier) || next.startsWith('../') || specifier.includes('\\')) {
        throw new Error(`Unsupported import ${specifier} in ${file}`);
      }
      visit(next);
    }
  }
  for (const name of roots) visit(`client/${name}.js`);
  return files;
}

function summarize(files) {
  let rawBytes = 0, gzip9Bytes = 0;
  for (const size of files.values()) {
    rawBytes += size.rawBytes;
    gzip9Bytes += size.gzip9Bytes;
  }
  return { modules: files.size, rawBytes, gzip9Bytes };
}

const live = graph(entries);
const eager = graph(deferred, new Map(live));
const delta = new Map([...eager].filter(([file]) => !live.has(file)));
console.log(JSON.stringify({
  node: process.version, zlib: process.versions.zlib, entries, deferred,
  live: summarize(live), eager: summarize(eager),
  delta: { ...summarize(delta), files: [...delta.keys()].sort() },
}, null, 2));
