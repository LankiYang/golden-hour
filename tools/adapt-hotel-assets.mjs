// Guarded renderer adapter: lets boot load the pre-baked 1:1 Hotel v3
// GLB + world.json via GHBoot.loadBakedHotel, passing shipped gh-surface2
// shaders, audio, and chandelier combat hooks so zero procedural details are lost.
// Falls back cleanly to the procedural path on ?bake=1 or ?procedural-hotel=1.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { decodeOperators } from '../client/startup-geometry.js';

export const marker = '/* golden-hour-hotel-baked-v3 */';
const legacyV2 = '/* golden-hour-hotel-baked-v2 */';
const legacyV1 = '/* golden-hour-hotel-baked-v1 */';

const blockStart = 't.loading(.03,"PAINTING MATERIALS"),await q1();';
const blockEnd = 'let T=()=>Je.time';

const v1Call = 'ghBakedHotel=await globalThis.GHBoot.loadBakedHotel({scene:i,world:f,glass:d,physics:p,fx:u,gfx:n,sky:x,THREE:Ct,Ii,pb,HM,Ir,w$,QM,NavCtor:$9,setLoading:(p0,l0)=>t.loading(p0,l0)});';
const v2Call = 'ghBakedHotel=await globalThis.GHBoot.loadBakedHotel({scene:i,world:f,glass:d,physics:p,fx:u,gfx:n,sky:x,THREE:Ct,Ii,pb,HM,Ir,w$,QM,NavCtor:$9,G:Je,setLoading:(p0,l0)=>t.loading(p0,l0)});';
const v3Call = 'ghBakedHotel=await globalThis.GHBoot.loadBakedHotel({scene:i,world:f,glass:d,physics:p,fx:u,gfx:n,sky:x,THREE:Ct,Ii,pb,HM,Ir,w$,QM,NavCtor:$9,G:Je,audio:fo,onChandelier:(f0,_0)=>O(f0,_0),shaders:{Aj,kj,Cj,Pj,zj,Lj,Dj,Ij,Hj,Fj},setLoading:(p0,l0)=>t.loading(p0,l0)});';
const v1EnvStart = 't.loading(.28,"CAPTURING LIGHT"),await q1();let ghFloorEnv=ghBakedHotel.floorEnvMats||[]';
const v1EnvEnd = 'await n.restoreEnvironment();}else{';

export function adaptHotelAssets(source) {
  if (source.includes(marker)) return source;
  if (source.includes(legacyV2)) {
    if (source.split(v2Call).length !== 2) {
      throw Error('Cannot upgrade golden-hour-hotel-baked-v2 hook to v3');
    }
    return source.replace(legacyV2, marker).replace(v2Call, v3Call);
  }
  if (source.includes(legacyV1)) {
    if (source.split(v1Call).length !== 2) {
      throw Error('Cannot upgrade golden-hour-hotel-baked-v1 hook to v3');
    }
    const upgraded = source.replace(legacyV1, marker).replace(v1Call, v3Call);
    const envA = upgraded.indexOf(v1EnvStart);
    const envB = upgraded.indexOf(v1EnvEnd, envA);
    if (envA < 0 || envB < 0) {
      throw Error('Cannot locate v1 CAPTURING LIGHT block to upgrade');
    }
    return upgraded.slice(0, envA) +
      'n.restoreEnvironment=ghBakedHotel.restoreEnvironment;await n.restoreEnvironment();}else{' +
      upgraded.slice(envB + v1EnvEnd.length);
  }
  if (source.split(blockStart).length !== 2) throw Error('Expected one Hotel procedural boot start hook');
  if (source.split(blockEnd).length !== 2) throw Error('Expected one Hotel procedural boot end hook');

  const startIdx = source.indexOf(blockStart);
  const endIdx = source.indexOf(blockEnd, startIdx);
  if (endIdx <= startIdx) throw Error('Invalid Hotel boot hook ordering');

  const original = source.slice(startIdx, endIdx);
  const bakedBranch = [
    'let f=new Mw,u=new $M(i),d=new Ew(i,f,{audio:fo,fx:u}),m,p=new _w(i,f,{audio:fo,fx:u,glass:d,onExplode:(f0,_0)=>m.explode(f0,_0)}),x=PL(i),g,b,w;',
    'u.physics=p;',
    'let ghBakedHotel=null;',
    `if(globalThis.GHBoot?.loadBakedHotel){try{${v3Call}}catch(ghErr){console.warn("[hotel] baked asset fallback to procedural:",ghErr);ghBakedHotel=null;}}`,
    'if(ghBakedHotel){',
    'g=ghBakedHotel.hotel;w=ghBakedHotel.nav;',
    'let y=ghBakedHotel.planar;n.preRender=f0=>y&&y.render(f0);',
    'let M=()=>{let f0=n.q.shadow;g.sun.shadow.mapSize.x!==f0&&(g.sun.shadow.mapSize.set(f0,f0),g.sun.shadow.map&&(g.sun.shadow.map.dispose(),g.sun.shadow.map=null))};',
    'M(),n.onQuality=f0=>{y&&y.setSize(n.size.x,n.size.y,f0.refl),M();let ghReduced=n.quality==="low"||n.quality==="medium";for(let[ghName,ghLight]of Object.entries(g.lights))ghLight.light&&(ghLight.light.visible=!ghReduced||ghName==="bounce"||ghName==="chandelier"||ghName==="reception"||ghName==="bar"||ghName==="service"||ghName==="kitchen"||ghName==="fire")},n.onQuality(n.q);',
    'n.restoreEnvironment=ghBakedHotel.restoreEnvironment;await n.restoreEnvironment();',
    '}else{',
    original
      .replace('let f=new Mw,u=new $M(i),d=new Ew(i,f,{audio:fo,fx:u}),m,p=new _w(i,f,{audio:fo,fx:u,glass:d,onExplode:(f0,_0)=>m.explode(f0,_0)});u.physics=p;let x=PL(i),g=FD(', 'g=FD(')
      .replace('let b,v=', 'let v=')
      .replace('let w=XD(f);', 'w=XD(f);'),
    '}',
  ].join('');

  const patched = source.slice(0, startIdx) + bakedBranch + source.slice(endIdx);
  const firstLine = patched.indexOf('\n');
  if (firstLine < 0) return marker + '\n' + patched;
  return patched.slice(0, firstLine + 1) + marker + '\n' + patched.slice(firstLine + 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const target = new URL('dist/game.js', root);
  const before = fs.readFileSync(target, 'utf8');
  const after = adaptHotelAssets(before);
  if (before === after) {
    console.log('Baked hotel renderer hook v3 already applied.');
    process.exit(0);
  }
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

  for (const [file, contents] of [...updates, [operatorsURL, operators], [target, after]]) {
    fs.writeFileSync(file, contents);
  }
  console.log('Applied baked hotel boot hook v3 and rekeyed startup assets.');
}
