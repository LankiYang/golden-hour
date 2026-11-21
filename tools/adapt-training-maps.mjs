// Small native hooks for authored spawns and routing. The original hotel
// defaults and prebaked assets stay usable.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { decodeOperators } from '../client/startup-geometry.js';

const root = new URL('../', import.meta.url);
const target = new URL('dist/game.js', root);
const before = await fs.readFile(target, 'utf8');
const marker = '/* golden-hour-training-map-hooks-v1 */';
if (before.includes(marker)) process.exit(0);
const replacements = [
  ['for(let i of cs0){', 'for(let i of this.ctx.spawns||cs0){'],
  ['startNode(t,e,s,n){let i=this.nav.nodes,a=this.nn,r=this._ci,l=this._cd,c=this.D,h=0;',
    'navDistance(t,e){return this.ghRoutes?this.ghRoutes.row(e).distance[t]:this.D[t*this.nn+e]}navNext(t,e){return this.ghRoutes?this.ghRoutes.row(e).next[t]:this.NX[t*this.nn+e]}startNode(t,e,s,n){let i=this.nav.nodes,a=this.nn,r=this._ci,l=this._cd,c=n>=0?this.ghRoutes?.row(n).distance:null,h=0;'],
  ['let p=m+(n>=0?c[u*a+n]:0);', 'let p=m+(n<0?0:c?c[u]:this.D[u*a+n]);'],
  ['let m=s.D[u*i+f];', 'let m=s.navDistance(u,f);'],
  ['s.D[a*n+t]>1e8', 's.navDistance(a,t)>1e8'],
  ['r=s.NX[r*n+t]', 'r=s.navNext(r,t)'],
];
let after = before;
for (const [needle, replacement] of replacements) {
  if (after.split(needle).length !== 2) throw Error('Training map hook does not match the current renderer: ' + needle);
  after = after.replace(needle, replacement);
}
after = marker + '\n' + after;
const hash = contents => createHash('sha256').update(contents).digest('hex');
const previous = hash(before), next = hash(after);
const updates = [];
for (const name of ['armoury.json', 'grips.json']) {
  const url = new URL('assets/' + name, root);
  const pack = JSON.parse(await fs.readFile(url, 'utf8'));
  if (pack.source !== previous) throw Error('Startup pack is obsolete: ' + name);
  pack.source = next;
  updates.push([url, JSON.stringify(pack)]);
}
const operatorsURL = new URL('assets/operators.bin', root);
const operators = await fs.readFile(operatorsURL);
decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previous);
const length = operators.readUInt32LE(0);
const header = JSON.parse(operators.subarray(8, 8 + length));
header.source = next;
const bytes = Buffer.from(JSON.stringify(header));
if (bytes.length !== length) throw Error('Operator header size changed');
bytes.copy(operators, 8);
for (const [file, contents] of [...updates, [operatorsURL, operators], [target, after]]) await fs.writeFile(file, contents);
