import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { decodeOperators } from '../client/startup-geometry.js';
import { parseStartupPackHeader } from '../client/startup-pack.js';

export const marker = '/* golden-hour-rpk-v1 */';
export const challengeMarker = '/* golden-hour-weapon-challenges-v3 */';

const legacyWeaponRecoil = 'recoil:{v:2.8,h:1.05,rec:5.8,climb:.64,first:1.2,punch:1.05},kick:2,';
const weaponRecoil = 'recoil:{v:1.18,h:.48,rec:6.8,climb:.48,first:1.15,punch:.65},kick:1.4,';
const weapon = `Ya.rpk={id:"rpk",name:"RPK LIGHT MACHINE GUN",cls:"LIGHT MACHINE GUN",auto:!0,rpm:600,dmg:[22,15],range:[26,125],head:1.45,mag:40,reserve:120,adsTime:.34,zoom:1.2,sprintOut:.27,hip:[2,5],ads:.24,pellets:1,${weaponRecoil}mobility:.77,adsMove:.62,casing:1,flash:.8,shake:.14,impulse:6};`;
const legacyHrRpk = 'hR.rpk={...hR.ar,pat:[[1.9,.12],[2.2,-.1]],loop:0,rec:[.18,7],hip:1.12};';
const hrRpk = 'hR.rpk={...hR.ar,pat:[[.42,0],[.32,.04],[.28,.06],[.25,.07],[.22,.05],[.2,.01],[.18,-.04],[.17,-.06],[.16,-.05],[.15,0],[.15,.04],[.15,.06],[.14,.03],[.14,-.03],[.14,-.06],[.14,-.04],[.15,.02],[.15,.05]],loop:8,rec:[.115,11.5],idx:[.16,14],hip:1.08};';

const options = {
  optic: {
    rpkprism: { name: '林隙棱镜', desc: '轻型低倍率瞄具，保留近中距离视野。', mods: { adsTime: .88, zoom: 1.08 } },
    rpkscope: { name: '远线瞄准镜', desc: '提高远距离辨识度，压低镜内机动。', mods: { adsTime: 1.18, zoom: 1.35, adsMove: .85 } },
  },
  muzzle: {
    rpkbrake: { name: '斜切制退器', desc: '减轻连射横向偏移。', mods: { recoilH: .82 } },
    rpkquiet: { name: '短筒消音器', desc: '压低枪口火光，射程衰减提前。', mods: { range: .9, flash: .3, adsTime: 1.04 }, suppressed: true },
  },
  underbarrel: {
    rpkbipod: { name: '折叠两脚架', desc: '原厂折叠支架。', mods: {} },
    rpkfold: { name: '轻型护手挡块', desc: '减轻前端重量，快速移枪更轻便。', mods: { mobility: 1.04 } },
  },
  magazine: {
    rpk40: { name: '40 发弧形弹匣', desc: '标准弹匣，兼顾持续火力和装填速度。', mods: {} },
    rpk75: { name: '75 发弹鼓', desc: '大幅延长持续射击时间，换弹更久。', mods: { mag: 1.875, reload: 1.3125, adsTime: 1.08 } },
    rpkfast: { name: '40 发快换弹匣', desc: '保留容量，缩短装填时间。', mods: { reload: .8 } },
  },
  stock: {
    rpkwood: { name: '木质固定枪托', desc: '原厂贴腮木枪托。', mods: {} },
    rpkfoldstock: { name: '轻型折叠枪托', desc: '缩短收枪轮廓并提升机动性。', mods: { mobility: 1.04, adsMove: 1.04 } },
  },
};
const defaults = { optic: 'irons', muzzle: 'none', underbarrel: 'rpkbipod', magazine: 'rpk40', stock: 'rpkwood' };
const choices = table => Object.entries(table).map(([id, value]) => id + ':' + JSON.stringify(value)).join(',');
const replaceOnce = (source, before, after) => {
  const count = before instanceof RegExp ? [...source.matchAll(before)].length : source.split(before).length - 1;
  if (count !== 1) throw Error(`Expected one RPK adaptation point (${count}): ${before}`);
  return source.replace(before, after);
};

export function adaptRPKChallenges(source) {
  if (source.includes(challengeMarker)) return source;
  const metrics = 'adsKills:0,hipfireKills:0,longshots:0,multikills:0';
  const recordKill = 'recordKill:(w,h,c)=>{let b=w==="rpk"?yr.filter(n=>!o2(w,n.id)).map(n=>n.id):[],u=yI(w,h);if(c){let q=mi.weapons[w];c.ads&&(q.adsKills=(q.adsKills||0)+1),c.hipfire&&(q.hipfireKills=(q.hipfireKills||0)+1),c.longshot&&(q.longshots=(q.longshots||0)+1),c.multikill&&(q.multikills=(q.multikills||0)+1)}if(w==="rpk"&&c)for(let n of yr)if(!b.includes(n.id)&&o2(w,n.id)&&!u.includes(n.id))u.push(n.id);rR();return u}';
  const savedProfile = 'savedProfileAtStartup:(()=>{try{return localStorage.getItem(gI)!==null}catch{return false}})(),';
  const previousV2 = '/* golden-hour-rpk-challenges-v2 */';
  const previousV1 = '/* golden-hour-rpk-challenges-v1 */';
  if (source.includes(previousV2) || source.includes(previousV1)) {
    if (source.includes('recordKill:(w,h,c)=>{let b=w==="rpk"')) {
      source = replaceOnce(source, /recordKill:\(w,h,c\)=>\{let b=w==="rpk"[\s\S]*?return u\}/g, recordKill);
    } else if (source.includes('recordKill:(w,h,c)=>{if(w==="rpk"')) {
      source = replaceOnce(source, /recordKill:\(w,h,c\)=>\{if\(w==="rpk"[\s\S]*?return u\}/g, recordKill);
    } else {
      source = replaceOnce(source, 'recordKill:(w,h)=>{let u=yI(w,h);rR();return u}', recordKill);
    }
    if (source.includes('mi.weapons.rpk={kills:0,headshots:0,adsKills:0,hipfireKills:0,longshots:0,multikills:0,...mi.weapons.rpk};')) {
      source = replaceOnce(source, 'for(let o of Ol)mi.weapons[o]={kills:0,headshots:0,...mi.weapons[o]||{}};mi.weapons.rpk={kills:0,headshots:0,adsKills:0,hipfireKills:0,longshots:0,multikills:0,...mi.weapons.rpk};',
        `for(let o of Ol)mi.weapons[o]={kills:0,headshots:0,${metrics},...mi.weapons[o]||{}};`);
    }
    if (source.includes('if(o==="rpk"&&globalThis.GHRPKChallenges)')) {
      source = replaceOnce(source, 'if(o==="rpk"&&globalThis.GHRPKChallenges){let gh=globalThis.GHRPKChallenges.camo(t);',
        'if(globalThis.GHWeaponChallenges){let gh=globalThis.GHWeaponChallenges.camo(o,t);');
      source = replaceOnce(source, 'o==="rpk"&&globalThis.GHRPKChallenges&&(t=globalThis.GHRPKChallenges.sanitize(t));',
        'globalThis.GHWeaponChallenges&&(t=globalThis.GHWeaponChallenges.sanitize(o,t));');
    }
    if (!source.includes('savedProfileAtStartup:')) source = replaceOnce(source, 'globalThis.GHProgress={readProfile:', `globalThis.GHProgress={${savedProfile}readProfile:`);
    return source.replace(previousV2, challengeMarker).replace(previousV1, challengeMarker);
  }
  source = replaceOnce(source, 'function s5(o,t){let e=yr.find',
    'function s5(o,t){if(globalThis.GHWeaponChallenges){let gh=globalThis.GHWeaponChallenges.camo(o,t);if(gh)return gh}let e=yr.find');
  source = replaceOnce(source, ':delete t[e]}return(!yr.some',
    ':delete t[e]}globalThis.GHWeaponChallenges&&(t=globalThis.GHWeaponChallenges.sanitize(o,t));return(!yr.some');
  source = replaceOnce(source, 'for(let o of Ol)mi.weapons[o]={kills:0,headshots:0,...mi.weapons[o]||{}};',
    `for(let o of Ol)mi.weapons[o]={kills:0,headshots:0,${metrics},...mi.weapons[o]||{}};`);
  source = replaceOnce(source, 'recordKill:(w,h)=>{let u=yI(w,h);rR();return u}',
    recordKill);
  source = replaceOnce(source, 'globalThis.GHProgress={readProfile:', `globalThis.GHProgress={${savedProfile}readProfile:`);
  const prefix = source.match(/^(?:\/\* golden-hour-[^*]+\*\/\n)+/);
  return prefix ? prefix[0] + challengeMarker + '\n' + source.slice(prefix[0].length) : challengeMarker + '\n' + source;
}

function addAttachments(source) {
  if (source.includes('rpkprism:')) return source;
  for (const [slot, table] of Object.entries(options)) {
    source = replaceOnce(source, `${slot}:{`, `${slot}:{${choices(table)},`);
  }
  const config = Object.entries(defaults).map(([slot, id]) => {
    const ids = [id, ...Object.keys(options[slot]).filter(option => option !== id)];
    return `${slot}:${JSON.stringify(ids)}`;
  }).join(',');
  return replaceOnce(source,
    'm200:{optic:["m200scope","m200prism","m200long"],muzzle:["none","m200quiet","m200brake"],underbarrel:["m200bipod","m200fold","m200light"],magazine:["std","m200ext","m200fast"],stock:["std","m200stocklight","m200padded"]}',
    'm200:{optic:["m200scope","m200prism","m200long"],muzzle:["none","m200quiet","m200brake"],underbarrel:["m200bipod","m200fold","m200light"],magazine:["std","m200ext","m200fast"],stock:["std","m200stocklight","m200padded"]},rpk:{' + config + '}');
}

const legacyObsidianBefore = 'let ghGoldRoster=o==="m200"?Ol:Ol.filter(l=>l!=="m200"),r=ghGoldRoster.filter(l=>o2(l,"gold")).length;';
const legacyObsidianAfter = 'let ghGoldRoster=o==="m200"?["ar","smg","shotgun","pistol","m200"]:["ar","smg","shotgun","pistol"].includes(o)?["ar","smg","shotgun","pistol"]:Ol,r=ghGoldRoster.filter(l=>o2(l,"gold")).length;';

export function preserveLegacyObsidian(source) {
  if (source.includes(legacyObsidianAfter)) return source;
  if (source.includes(legacyObsidianBefore)) return replaceOnce(source, legacyObsidianBefore, legacyObsidianAfter);
  const original = 'let r=Ol.filter(l=>o2(l,"gold")).length;return{done:r===Ol.length,t:r/Ol.length,text:`GOLD ON ${r}/${Ol.length} WEAPONS`}';
  if (source.includes(original)) {
    return replaceOnce(source, original,
      `${legacyObsidianAfter}return{done:r===ghGoldRoster.length,t:r/ghGoldRoster.length,text:\`GOLD ON \${r}/\${ghGoldRoster.length} WEAPONS\`}`);
  }
  if (source.includes('e.need.allGold')) throw Error('Expected one legacy obsidian progression hook');
  return source;
}

function tuneRPKRecoil(source) {
  if (source.includes(legacyWeaponRecoil)) source = replaceOnce(source, legacyWeaponRecoil, weaponRecoil);
  if (source.includes(legacyHrRpk)) source = replaceOnce(source, legacyHrRpk, hrRpk);
  return source;
}

export function adaptRPK(source) {
  if (source.includes(marker)) return tuneRPKRecoil(preserveLegacyObsidian(adaptRPKChallenges(source)));
  source = addAttachments(source);
  source = replaceOnce(source, /Ya\.m200=\{id:"m200"[\s\S]*?\};/g, match => match + weapon);
  source = replaceOnce(source, '["ar","smg","shotgun","m200"].includes(_s.primary)', '["ar","smg","shotgun","m200","rpk"].includes(_s.primary)');
  source = replaceOnce(source, 'Ol=["ar","smg","shotgun","pistol","m200"],Gw=["ar","smg","shotgun","m200"]',
    'Ol=["ar","smg","shotgun","pistol","m200","rpk"],Gw=["ar","smg","shotgun","m200","rpk"]');
  source = replaceOnce(source,
    'm200:{m:1.28,arm:[.34,4.5,15,.55],tip:[.08,1.1,25,.44],roll:2.6,carry:[11,.5],inertia:[.004,.021,11,.44],shoulder:[.19,-.16,.1]}}',
    'm200:{m:1.28,arm:[.34,4.5,15,.55],tip:[.08,1.1,25,.44],roll:2.6,carry:[11,.5],inertia:[.004,.021,11,.44],shoulder:[.19,-.16,.1]},rpk:{m:1.18,arm:[.31,3.5,19,.62],tip:[.09,1.4,28,.51],roll:2.2,carry:[13,.58],inertia:[.003,.018,13,.52],shoulder:[.16,-.13,.08]}}');
  source = replaceOnce(source,
    'm200:{side:.018,lift:.014,surge:.012,roll:.12,yaw:.035,pitch:.04,low:.012}}',
    'm200:{side:.018,lift:.014,surge:.012,roll:.12,yaw:.035,pitch:.04,low:.012},rpk:{side:.016,lift:.012,surge:.018,roll:.09,yaw:.04,pitch:.05,low:.01}}');
  source = replaceOnce(source, 'm200:{magazine:[.35,.21],stock:[.042,.45],underbarrel:[.61,.38]}',
    'm200:{magazine:[.35,.21],stock:[.042,.45],underbarrel:[.61,.38]},rpk:{magazine:[.56,.37],stock:[.1,.55],underbarrel:[.73,.51]}');
  source = replaceOnce(source, 'hR.m200={...hR.shotgun,pat:[[2.6,.15],[2.6,-.12]],loop:0,rec:[.24,6],hip:1.18};',
    'hR.m200={...hR.shotgun,pat:[[2.6,.15],[2.6,-.12]],loop:0,rec:[.24,6],hip:1.18};' + hrRpk);
  source = replaceOnce(source, 'gu.m200={...gu.shotgun,level:-4.5,len:.9,rev:.37,pulse:1.65,mech:[],th:{...gu.shotgun.th,f0:156,f1:62,d:.1},far:{...gu.shotgun.far,len:1.1},sup:{...gu.shotgun.sup,level:-19}};',
    'gu.m200={...gu.shotgun,level:-4.5,len:.9,rev:.37,pulse:1.65,mech:[],th:{...gu.shotgun.th,f0:156,f1:62,d:.1},far:{...gu.shotgun.far,len:1.1},sup:{...gu.shotgun.sup,level:-19}};gu.rpk={...gu.ar,level:-7.5,len:.72,rev:.29,pulse:1.25,mech:[],th:{...gu.ar.th,f0:142,f1:55,d:.12},sup:{...gu.ar.sup,level:-17}};');
  source = replaceOnce(source, 'm200Art:{camo:xl,project:Rc,build:Zi,stats:Dg}',
    'm200Art:{camo:xl,project:Rc,build:Zi,stats:Dg},rpkArt:{build:Zi,stats:(o,t)=>{let e=Dg(o,t);return o==="rpk"&&(e.reserve=t?.magazine==="rpk75"?150:120),e}}');
  source = replaceOnce(source, 'pistol:"Striker-fired sidearm. Always on your hip.",m200:"栓动狙击步枪，适合架住远端通道。"}',
    'pistol:"Striker-fired sidearm. Always on your hip.",m200:"栓动狙击步枪，适合架住远端通道。",rpk:"大弹量轻机枪，靠持续火力压制通道。"}');
  source = preserveLegacyObsidian(adaptRPKChallenges(source));
  const prefix = source.match(/^(?:\/\* golden-hour-[^*]+\*\/\n)+/);
  return prefix ? prefix[0] + marker + '\n' + source.slice(prefix[0].length) : marker + '\n' + source;
}

function rekeyBinaryHeader(buf, isGHSP, oldSource, newSource) {
  const hdrOffset = 8;
  const hdrLenOffset = isGHSP ? 4 : 0;
  const length = buf.readUInt32LE(hdrLenOffset);
  const header = JSON.parse(buf.subarray(hdrOffset, hdrOffset + length).toString('utf8'));
  if (header.source !== oldSource) throw Error('Binary header source mismatch');
  header.source = newSource;
  const encoded = Buffer.from(JSON.stringify(header), 'utf8');
  if (encoded.length !== length) throw Error('Binary header length changed during rekey');
  encoded.copy(buf, hdrOffset);
  return buf;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const file = new URL('dist/game.js', root);
  const source = fs.readFileSync(file, 'utf8');
  const adapted = adaptRPK(source);
  const hash = contents => createHash('sha256').update(contents).digest('hex');
  const previous = hash(source), next = hash(adapted);
  if (previous !== next) {
    const updates = [];
    for (const name of ['armoury.json', 'grips.json']) {
      const asset = new URL('assets/' + name, root);
      const value = JSON.parse(fs.readFileSync(asset, 'utf8'));
      if (value.source !== previous) throw Error('Startup pack is obsolete: ' + name);
      value.source = next;
      updates.push([asset, JSON.stringify(value)]);
    }
    for (const name of ['internal/game/bot_profiles.json', 'internal/game/testdata/native-bot-aim.json']) {
      const asset = new URL(name, root);
      const value = JSON.parse(fs.readFileSync(asset, 'utf8'));
      if (value.source !== previous) throw Error('Bot fixture is obsolete: ' + name);
      value.source = next;
      updates.push([asset, JSON.stringify(value, null, name.endsWith('bot_profiles.json') ? 2 : 0) + '\n']);
    }
    const operatorsURL = new URL('assets/operators.bin', root);
    const operators = fs.readFileSync(operatorsURL);
    decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previous);
    rekeyBinaryHeader(operators, false, previous, next);
    decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);
    updates.push([operatorsURL, operators]);

    const startupPackURL = new URL('assets/startup-pack.bin', root);
    if (fs.existsSync(startupPackURL)) {
      const startupPack = fs.readFileSync(startupPackURL);
      parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), previous);
      rekeyBinaryHeader(startupPack, true, previous, next);
      parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), next);
      updates.push([startupPackURL, startupPack]);
    }
    for (const [target, contents] of [...updates, [file, adapted]]) {
      fs.writeFileSync(target, contents);
    }
  }
  console.log(source === adapted ? 'RPK adaptation already applied.' : 'Applied RPK adaptation and rekeyed all startup assets.');
}
