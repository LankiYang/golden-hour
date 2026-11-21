// Preserve horizontal steering when native camera motion stacks on top of a
// near-vertical aim. Keep the cached geometry and hand poses from the same bundle.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeOperators } from '../client/startup-geometry.js';

const root = new URL('../', import.meta.url);
const target = new URL('dist/game.js', root);
const before = fs.readFileSync(target, 'utf8');
const marker = '/* golden-hour-camera-look-v1 */';
if (before.includes(marker)) process.exit(0);

function ghCameraPitch(aim, motion) {
  // The input pitch is already limited to ±1.5. Leave small motion intact and
  // ease larger offsets into at most three quarters of the remaining room.
  // Keep some immediate pitch response when the player pulls off the limit.
  const limit = 1.5;
  const direction = Math.sign(motion);
  const room = limit - direction * aim;
  const half = room / 2;
  const excess = Math.abs(motion) - half;
  return excess <= 0 ? aim + motion : aim + direction * (half + excess * room / (room + 4 * excess));
}

const pitch = 'this.recoilPitch+this.tiltPitch+this.tiltA+this.kickPS+g+y+C+T.pitch';
const hook = `s.rotation.set(this.pitch+${pitch},this.yaw+this.recoilYaw+R+T.yaw,`;
if (before.split(hook).length !== 2) throw Error('Expected one native first-person camera pitch');
const after = `${marker}\n${ghCameraPitch.toString()}\n` + before.replace(hook,
  `s.rotation.set(ghCameraPitch(this.pitch,${pitch}),this.yaw+this.recoilYaw+R+T.yaw,`);

const hash = contents => createHash('sha256').update(contents).digest('hex');
const previous = hash(before), next = hash(after);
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
const operatorBytes = operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length);
decodeOperators(operatorBytes, previous);
const length = operators.readUInt32LE(0);
const header = JSON.parse(operators.subarray(8, 8 + length));
header.source = next;
const bytes = Buffer.from(JSON.stringify(header));
if (bytes.length !== length) throw Error('Operator header size changed');
bytes.copy(operators, 8);
decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);

for (const [file, contents] of [...updates, [operatorsURL, operators], [target, after]]) fs.writeFileSync(file, contents);
console.log('Patched native first-person camera pitch and refreshed startup pack hashes.');
