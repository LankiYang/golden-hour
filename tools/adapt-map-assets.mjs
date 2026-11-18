// Expose the already bundled r180 namespace. No geometry/material changes.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { decodeOperators } from '../client/startup-geometry.js';
const root = new URL('../', import.meta.url);
const target = new URL('dist/game.js', root);
const before = await fs.readFile(target, 'utf8');
const marker = '/* golden-hour-map-assets-v1 */';
if (before.includes(marker)) { console.log('Native map asset bridge already applied.'); process.exit(0); }
const needle = 'window.GH={ready:!1,G:Je};';
if (before.split(needle).length !== 2 || !before.includes('REVISION:()=>mx') || !before.includes('mx="180"'))
  throw Error('Unsupported renderer build; map asset bridge needs review.');
const previousHash = createHash('sha256').update(before).digest('hex');
const after = marker + '\n' + before.replace(needle, 'window.GH={ready:!1,G:Je,three:Ct};');
const nextHash = createHash('sha256').update(after).digest('hex');
// Updating the namespace bridge does not change prebaked geometry or pixels.
// Rekey their existing source hash after validating all inputs first.
const updates = [];
for (const name of ['armoury.json', 'grips.json']) {
  const url = new URL(`assets/${name}`, root);
  const pack = JSON.parse(await fs.readFile(url, 'utf8'));
  if (pack.source !== previousHash) throw Error(`Prebaked ${name} is obsolete; rebake before adapting.`);
  pack.source = nextHash;
  updates.push([url, JSON.stringify(pack)]);
}
const operatorURL = new URL('assets/operators.bin', root);
const operators = await fs.readFile(operatorURL);
decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previousHash);
const headerLength = operators.readUInt32LE(0);
const header = JSON.parse(operators.subarray(8, 8 + headerLength));
header.source = nextHash;
const bytes = Buffer.from(JSON.stringify(header));
if (bytes.length !== headerLength) throw Error('Operator header changed size');
bytes.copy(operators, 8);
updates.push([operatorURL, operators], [target, after]);
for (const [url, data] of updates) await fs.writeFile(url, data);
console.log('Exposed native Three.js and retained matching prebaked startup assets.');
