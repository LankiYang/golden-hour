// Keep the tactical laser dot compact when its ray hits a nearby surface.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeOperators } from '../client/startup-geometry.js';

const root = new URL('../', import.meta.url);
const target = new URL('dist/game.js', root);
const before = fs.readFileSync(target, 'utf8');
const marker = '/* golden-hour-tactical-laser-v1 */';
const oldValue = 'let ot=.012+B0*.0016;this.laserDot.scale.set(ot,ot,1)';
const newValue = 'let ot=Math.min(.012+B0*.0016,B0*.008);this.laserDot.scale.set(ot,ot,1)';
let source;
if (before.startsWith(marker + '\n')) {
  const renderer = before.slice(marker.length + 1);
  const firstLine = renderer.indexOf('\n');
  if (firstLine < 0) throw Error('Renderer is missing its build marker');
  source = renderer.slice(0, firstLine + 1) + marker + '\n' + renderer.slice(firstLine + 1);
} else {
  if (before.includes(marker)) process.exit(0);
  if (before.split(oldValue).length !== 2) throw Error('Expected one tactical laser dot scale hook');
  const firstLine = before.indexOf('\n');
  if (firstLine < 0) throw Error('Renderer is missing its build marker');
  source = before.slice(0, firstLine + 1) + marker + '\n'
    + before.slice(firstLine + 1).replace(oldValue, newValue);
}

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
for (const name of ['internal/game/bot_profiles.json', 'internal/game/testdata/native-bot-aim.json']) {
  const url = new URL(name, root);
  const fixture = JSON.parse(fs.readFileSync(url, 'utf8'));
  if (fixture.source !== previous) throw Error('Bot fixture is obsolete: ' + name);
  fixture.source = next;
  updates.push([url, JSON.stringify(fixture, null, name.endsWith('bot_profiles.json') ? 2 : 0) + '\n']);
}
const operatorsURL = new URL('assets/operators.bin', root);
const operators = fs.readFileSync(operatorsURL);
decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previous);
const length = operators.readUInt32LE(0);
const header = JSON.parse(operators.subarray(8, 8 + length));
header.source = next;
const encoded = Buffer.from(JSON.stringify(header));
if (encoded.length !== length) throw Error('Operator header size changed');
encoded.copy(operators, 8);
decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);

for (const [file, contents] of [...updates, [operatorsURL, operators], [target, source]])
  fs.writeFileSync(file, contents);
console.log('Limited the tactical laser dot at close range.');
