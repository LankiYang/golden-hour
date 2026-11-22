// Keep the original native character and make allegiance readable from either
// side: teammates are blue and opponents are red for humans and bots alike.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeOperators } from '../client/startup-geometry.js';

const root = new URL('../', import.meta.url);
const target = new URL('dist/game.js', root);
const before = fs.readFileSync(target, 'utf8');
const marker = '/* golden-hour-team-colors-v1 */';
if (before.includes(marker)) process.exit(0);

const replacements = [
  ['vec3 cloth = vec3(0.69, 0.38, 0.18);', 'vec3 cloth = vec3(0.82, 0.07, 0.06);'],
  ['vec3 cloth = vec3(0.29, 0.53, 0.72);', 'vec3 cloth = vec3(0.10, 0.42, 0.82);'],
  ['o.customProgramCacheKey=()=>"gh-operator-6"', 'o.customProgramCacheKey=()=>"gh-operator-7"'],
];
let source = before;
for (const [oldValue, newValue] of replacements) {
  if (source.split(oldValue).length !== 2) throw Error('Expected one native team-colour hook: ' + oldValue);
  source = source.replace(oldValue, newValue);
}
source = marker + '\n' + source;

const hash = contents => createHash('sha256').update(contents).digest('hex');
const previous = hash(before), next = hash(source);
const updates = [];
for (const name of ['armoury.json', 'grips.json']) {
  const url = new URL('assets/' + name, root);
  const pack = JSON.parse(fs.readFileSync(url, 'utf8'));
  if (pack.source !== previous) throw Error('Startup pack is obsolete: ' + name);
  pack.source = next;
  updates.push([url, JSON.stringify(pack)]);
}
const operatorsURL = new URL('assets/operators.bin', root);
const operators = fs.readFileSync(operatorsURL);
const bytes = operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length);
decodeOperators(bytes, previous);
const length = operators.readUInt32LE(0);
const header = JSON.parse(operators.subarray(8, 8 + length));
header.source = next;
const encoded = Buffer.from(JSON.stringify(header));
if (encoded.length !== length) throw Error('Operator header size changed');
encoded.copy(operators, 8);
decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);

for (const [file, contents] of [...updates, [operatorsURL, operators], [target, source]]) fs.writeFileSync(file, contents);
console.log('Restored native operator colours: allies blue, opponents red.');
