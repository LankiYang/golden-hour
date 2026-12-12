// Keep the reviewed stadium reproducible without publishing a development
// checkout, the second map, credentials or test captures.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = path.join(root, '.local/cordon');
const bundle = path.join(root, 'content/cordon-field/1');
const names = [
  'poses.json', 'manifest.json', 'gameplay.json', 'world.json', 'actors.json',
  'scene.glb', 'med.glb', 'drone.glb', 'ammo.glb',
  ...['walker', 'runner', 'brute'].flatMap(kind => [1, 2, 3].map(lod => kind + '-lod' + lod + '.glb')),
];
const action = process.argv[2] ?? 'restore';
if (!['restore', 'capture'].includes(action)) throw Error('Use restore or capture');
const capture = action === 'capture';
const manifest = path.join(bundle, 'sha256.json');
const hashes = capture ? {} : JSON.parse(await fs.readFile(manifest, 'utf8'));
const writes = [];
for (const name of names) {
  const source = name === 'poses.json' ? path.join(local, name) : path.join(local, 'assets/maps/cordon-field/1', name);
  const compressed = name === 'scene.glb';
  const archived = path.join(bundle, compressed ? name + '.gz' : name);
  const input = capture ? source : archived;
  const output = capture ? archived : source;
  if (!(await fs.lstat(input)).isFile()) throw Error('Not a regular file: ' + input);
  const bytes = await fs.readFile(input);
  const raw = !capture && compressed ? gunzipSync(bytes, {maxOutputLength: 64 * 1024 * 1024}) : bytes;
  const hash = createHash('sha256').update(raw).digest('hex');
  if (!capture && hashes[name] !== hash) throw Error('Invalid field resource: ' + name);
  hashes[name] = hash;
  const data = capture && compressed ? gzipSync(raw, {level: 9}) : raw;
  try {
    if (!(await fs.lstat(output)).isFile() || !(await fs.readFile(output)).equals(data))
      throw Error('Preserving a different file. Use a clean destination: ' + output);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    writes.push([output, data]);
  }
}
for (const [file, data] of writes) {
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, data, {flag:'wx'});
}
if (capture) await fs.writeFile(manifest, JSON.stringify(hashes, null, 2) + '\n', {flag:'wx'});
console.log(action, names.length, 'stadium files verified,', writes.length, 'written');
