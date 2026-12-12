import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { decodeOperators } from '../client/startup-geometry.js';
import { parseStartupPackHeader } from '../client/startup-pack.js';

export const marker = '/* golden-hour-arsenal-v2 */';

const NEW_WEAPON_IDS = ['acr', 'vector', 'scar', 'mk14'];
const ALL_WEAPON_IDS = ['ar', 'smg', 'shotgun', 'pistol', 'm200', 'rpk', ...NEW_WEAPON_IDS];
const ALL_PRIMARIES = ['ar', 'smg', 'shotgun', 'm200', 'rpk', ...NEW_WEAPON_IDS];

const weaponsJS = [
  'Ya.acr={id:"acr",name:"ACR 6.8",cls:"ASSAULT RIFLE",auto:!0,rpm:720,dmg:[28,22],range:[32,145],head:1.65,mag:30,reserve:150,adsTime:.22,zoom:1.34,sprintOut:.18,hip:[1.4,4.8],ads:.04,pellets:1,recoil:{v:.72,h:.26,rec:7.8,climb:.34,first:1.08,punch:.4},kick:1.05,mobility:.92,adsMove:.82,casing:0,flash:.85,shake:.09,impulse:7};',
  'Ya.vector={id:"vector",name:"KRISS VECTOR .45",cls:"SUBMACHINE GUN",auto:!0,rpm:1120,dmg:[21,13],range:[14,75],head:1.5,mag:25,reserve:150,adsTime:.17,zoom:1.22,sprintOut:.13,hip:[1,3.6],ads:.08,pellets:1,recoil:{v:.58,h:.52,rec:8.8,climb:.26,first:1.05,punch:.36},kick:.85,mobility:.98,adsMove:.9,casing:0,flash:.75,shake:.07,impulse:5};',
  'Ya.scar={id:"scar",name:"FN SCAR-H",cls:"BATTLE RIFLE",auto:!0,rpm:580,dmg:[38,28],range:[35,155],head:1.75,mag:20,reserve:100,adsTime:.26,zoom:1.36,sprintOut:.21,hip:[1.8,5.4],ads:.045,pellets:1,recoil:{v:1.38,h:.46,rec:6.2,climb:.58,first:1.25,punch:.78},kick:1.65,mobility:.86,adsMove:.74,casing:0,flash:1.05,shake:.15,impulse:8};',
  'Ya.mk14={id:"mk14",name:"MK 14 EBR",cls:"MARKSMAN RIFLE",auto:!1,rpm:320,dmg:[54,42],range:[45,175],head:1.9,mag:20,reserve:100,adsTime:.29,zoom:1.42,sprintOut:.23,hip:[2.2,5.8],ads:.025,pellets:1,recoil:{v:1.72,h:.34,rec:7.5,climb:.42,first:1.15,punch:.88},kick:1.85,mobility:.82,adsMove:.68,casing:0,flash:1,shake:.18,impulse:8};',
].join('');

const hrJS = [
  'hR.acr={...hR.ar,pat:[[.32,0],[.24,.02],[.22,.03],[.2,.04],[.18,.03],[.16,.01],[.15,-.02],[.14,-.04],[.13,-.03],[.13,0],[.12,.03],[.12,.04],[.12,.02],[.11,-.02],[.11,-.03],[.11,0]],loop:8,rec:[.09,14],idx:[.13,16],hip:1.05};',
  'hR.vector={...hR.smg,pat:[[.22,0],[.18,.08],[.17,-.09],[.16,.11],[.15,-.11],[.15,.12],[.14,-.12],[.14,.1],[.14,-.1],[.13,.09],[.13,-.09],[.13,.08]],loop:6,rec:[.08,15],idx:[.14,17],hip:1.02};',
  'hR.scar={...hR.ar,pat:[[.62,0],[.5,.05],[.45,.08],[.42,.09],[.38,.06],[.36,-.03],[.34,-.08],[.32,-.09],[.3,-.04],[.28,.04],[.28,.08],[.27,.03],[.26,-.05],[.26,-.08]],loop:6,rec:[.13,10.5],idx:[.18,12],hip:1.14};',
  'hR.mk14={...hR.ar,pat:[[.88,.04],[.82,-.05],[.78,.04],[.76,-.04]],loop:0,rec:[.16,12.5],idx:[.2,13],hip:1.18};',
].join('');

const guJS = [
  'gu.acr={...gu.ar,level:-6.4,len:.48,rev:.28,pulse:1.04,th:{...gu.ar.th,f0:186,f1:78,d:.05},sup:{...gu.ar.sup,level:-17.5}};',
  'gu.vector={...gu.smg,level:-7.2,len:.34,rev:.22,pulse:.92,th:{...gu.smg.th,f0:155,f1:64,d:.042},sup:{...gu.smg.sup,level:-19}};',
  'gu.scar={...gu.ar,level:-5.2,len:.64,rev:.33,pulse:1.38,th:{...gu.ar.th,f0:136,f1:52,d:.085},boom:{f:190,d:.072,g:.24},sup:{...gu.ar.sup,level:-16.5}};',
  'gu.mk14={...gu.ar,level:-4.8,len:.70,rev:.35,pulse:1.48,th:{...gu.ar.th,f0:148,f1:58,d:.092},boom:{f:205,d:.068,g:.22},sup:{...gu.ar.sup,level:-16.8}};',
].join('');

const options = {
  optic: {
    acrreflex: { name: '微光红点', desc: '开放式微红点瞄具，抬枪利落视野通透。', mods: { adsTime: .96, zoom: 1.04 } },
    acrholo: { name: 'EXPS3 全息镜', desc: '经典宽窗环点全息，中近距离跟枪极稳。', mods: { adsTime: 1.03, zoom: 1.12 } },
    acrprism: { name: 'ACOG 2.5× 棱镜', desc: '中远距倍率棱镜，发挥 ACR 低后坐精准优势。', mods: { adsTime: 1.12, zoom: 1.38, adsMove: .92 } },
    vecreflex: { name: 'RMR 微型红点', desc: '超轻低姿微型红点，贴脸拉枪零遮挡。', mods: { adsTime: .95, zoom: 1.04 } },
    vecholo: { name: 'XPS2 全息镜', desc: '紧凑宽视窗全息，提升连射跟枪稳定性。', mods: { adsTime: 1.04, zoom: 1.1 } },
    scarholo: { name: '沙色全息镜', desc: '宽窗战术全息，兼顾近中距爆发与视野。', mods: { adsTime: 1.02, zoom: 1.12 } },
    scarprism: { name: 'ELCAN 战地棱镜', desc: '特种部队标配倍率镜，架点压制利器。', mods: { adsTime: 1.12, zoom: 1.42, adsMove: .9 } },
    scarscope: { name: '1-6× 战术变倍镜', desc: '高倍率长通道瞄具，略降镜内机动。', mods: { adsTime: 1.2, zoom: 1.65, adsMove: .84 } },
    mk14prism: { name: 'ACOG 3.5× 棱镜', desc: '紧凑中距倍率镜，兼顾机动与精准点射。', mods: { adsTime: .96, zoom: 1.25, adsMove: .96 } },
    mk14scope: { name: 'Mk4 战术瞄准镜', desc: '海军 EBR 制式狙击镜，远距爆头视野清晰。', mods: { adsTime: 1.16, zoom: 1.72, adsMove: .84 } },
  },
  muzzle: {
    acrbrake: { name: '双腔制退器', desc: '进一步压低水平偏移，连射如激光。', mods: { recoilH: .8 } },
    acrquiet: { name: 'M4-2000 消音器', desc: '隐藏枪口火光与声纹，射程略微缩短。', mods: { range: .92, flash: .25, adsTime: 1.04 }, suppressed: true },
    veccomp: { name: '方口补偿器', desc: '引导气体上排，压制高射速枪口抖动。', mods: { recoilV: .85, recoilH: .88 } },
    vecquiet: { name: 'Osprey .45 消音器', desc: '经典偏心方筒消音器，隐蔽突袭神器。', mods: { range: .9, flash: .22, adsTime: 1.04 }, suppressed: true },
    scarbrake: { name: '7.62 重型制退器', desc: '显著缓和 7.62 大口径垂直与横向后坐。', mods: { recoilV: .86, recoilH: .84, adsTime: 1.03 } },
    scarquiet: { name: '762-SDN 消音器', desc: '大幅压低枪声与火光，射程略微衰减。', mods: { range: .92, flash: .25, adsTime: 1.05 }, suppressed: true },
    mk14brake: { name: '双室精密制退器', desc: '抑制速点上跳，加快连续二发归零。', mods: { recoilV: .84, recoilH: .85, adsTime: 1.03 } },
    mk14quiet: { name: 'SOCOM 762 消音器', desc: '隐蔽远距点射位置，略微缩短衰减距离。', mods: { range: .92, flash: .24, adsTime: 1.05 }, suppressed: true },
  },
  underbarrel: {
    acrvgrip: { name: '战术垂直握把', desc: '稳固前端握持，压低持续连射后坐。', mods: { recoilV: .88, recoilH: .9, adsTime: 1.03 } },
    acrangled: { name: 'AFG 斜角握把', desc: '加快开镜与冲刺出枪速度。', mods: { adsTime: .93, sprintOut: .92 } },
    vecvgrip: { name: '原厂垂直握把', desc: '枪口下方紧凑握把，近战操控均衡。', mods: {} },
    vecangled: { name: '斜角挡块握把', desc: '抬枪和跑射切换更迅捷。', mods: { adsTime: .92, sprintOut: .9 } },
    veclaser: { name: '战术激光指示器', desc: '大幅收紧贴脸腰射散布。', mods: { hip: .74, sprintOut: .94 }, laser: true },
    scarvgrip: { name: '沙色垂直握把', desc: '显著抑制重型步枪连射上跳。', mods: { recoilV: .86, recoilH: .9, adsTime: 1.04 } },
    scarbipod: { name: '折叠战术脚架', desc: '稳固枪身重心，压低中远距散布与抖动。', mods: { recoilV: .88, recoilH: .85, mobility: .97 } },
    mk14bipod: { name: '原厂折叠两脚架', desc: 'EBR 制式哈里斯脚架，架点稳定。', mods: {} },
    mk14vgrip: { name: '前导轨垂直握把', desc: '强化站姿速点控枪稳定性。', mods: { recoilV: .88, adsTime: .97 } },
    mk14light: { name: '轻量导轨护片', desc: '卸下脚架减轻枪头重量，开镜与移速更快。', mods: { mobility: 1.06, adsTime: .92, recoilV: 1.08 } },
  },
  magazine: {
    acr30: { name: '30 发视窗 PMAG', desc: '原厂 6.8 SPC 弹匣，均衡可靠。', mods: {} },
    acr45: { name: '45 发加长弹匣', desc: '提升续航火力，换弹与开镜略慢。', mods: { mag: 1.5, reload: 1.15, adsTime: 1.05 } },
    acrfast: { name: '30 发拉环快换匣', desc: '配快拔拉环，大幅缩短换弹耗时。', mods: { reload: .78 } },
    vec25: { name: '25 发 .45 弹匣', desc: '原厂双排长弹匣，轻便灵活。', mods: {} },
    vec40: { name: '40 发加长棒匣', desc: '高射速也能一梭清场，换弹稍慢。', mods: { mag: 1.6, reload: 1.18, adsTime: 1.06 } },
    vecfast: { name: '25 发快拔弹匣', desc: '拉环快换结构，减少火力真空期。', mods: { reload: .76 } },
    scar20: { name: '20 发 7.62 钢匣', desc: '原厂直插钢制弹匣，操控干脆。', mods: {} },
    scar30: { name: '30 发扩容钢匣', desc: '弥补重步枪弹容短板，换弹与抬枪略慢。', mods: { mag: 1.5, reload: 1.16, adsTime: 1.06 } },
    scarfast: { name: '20 发快换钢匣', desc: '配战术拉环，换弹节奏更紧凑。', mods: { reload: .78 } },
    mk1420: { name: '20 发 M14 钢匣', desc: '标准 7.62×51mm 弹匣。', mods: {} },
    mk1430: { name: '30 发加长钢匣', desc: '长线架点免频繁装填，略增开镜时间。', mods: { mag: 1.5, reload: 1.16, adsTime: 1.06 } },
    mk14fast: { name: '20 发快换弹匣', desc: '加装战术拉环，快速恢复火力。', mods: { reload: .78 } },
  },
  stock: {
    acrstd: { name: '原厂贴腮折叠托', desc: 'ACR 经典可调贴腮枪托，稳定均衡。', mods: {} },
    acrlight: { name: '骨架轻型折叠托', desc: '提升移速与冲刺出枪，后坐略增。', mods: { mobility: 1.05, adsMove: 1.06, sprintOut: .92, recoilV: 1.08 } },
    vecfold: { name: 'KRISS 折叠枪托', desc: '原厂高架骨架折叠托，操控稳定。', mods: {} },
    vecstock: { name: '无托尾盖组件', desc: '极致近战机动与秒开镜，代价是抖动更明显。', mods: { mobility: 1.06, adsMove: 1.08, adsTime: .9, recoilV: 1.14 } },
    scarboot: { name: '原厂伸缩折叠托', desc: 'SCAR 标志性贴腮枪托，稳压 7.62 后坐。', mods: {} },
    scarlight: { name: '骨架轻量化枪托', desc: '加快移动与开镜响应，后坐稍增。', mods: { mobility: 1.05, adsMove: 1.06, adsTime: .94, recoilV: 1.1 } },
    mk14ebr: { name: 'SAGE 双杆伸缩托', desc: '配高贴腮托，远距精确点射稳定。', mods: {} },
    mk14compact: { name: '短缩近战伸缩托', desc: '缩短收枪长度，加快开镜与移速。', mods: { mobility: 1.05, adsMove: 1.07, adsTime: .93, recoilV: 1.08 } },
  },
};

export const weaponSlotTable = {
  acr: { optic: ['irons', 'acrreflex', 'acrholo', 'acrprism'], muzzle: ['none', 'acrbrake', 'acrquiet'], underbarrel: ['none', 'acrvgrip', 'acrangled'], magazine: ['acr30', 'acr45', 'acrfast'], stock: ['acrstd', 'acrlight'] },
  vector: { optic: ['irons', 'vecreflex', 'vecholo'], muzzle: ['none', 'veccomp', 'vecquiet'], underbarrel: ['vecvgrip', 'vecangled', 'veclaser'], magazine: ['vec25', 'vec40', 'vecfast'], stock: ['vecfold', 'vecstock'] },
  scar: { optic: ['irons', 'scarholo', 'scarprism', 'scarscope'], muzzle: ['none', 'scarbrake', 'scarquiet'], underbarrel: ['none', 'scarvgrip', 'scarbipod'], magazine: ['scar20', 'scar30', 'scarfast'], stock: ['scarboot', 'scarlight'] },
  mk14: { optic: ['irons', 'mk14prism', 'mk14scope'], muzzle: ['none', 'mk14brake', 'mk14quiet'], underbarrel: ['mk14bipod', 'mk14vgrip', 'mk14light'], magazine: ['mk1420', 'mk1430', 'mk14fast'], stock: ['mk14ebr', 'mk14compact'] },
};

const choices = table => Object.entries(table).map(([id, value]) => id + ':' + JSON.stringify(value)).join(',');
const replaceOnce = (source, before, after) => {
  const count = before instanceof RegExp ? [...source.matchAll(before)].length : source.split(before).length - 1;
  if (count !== 1) throw Error(`Expected one Arsenal v2 adaptation point (${count}): ${before}`);
  return source.replace(before, after);
};

// b contains the IDs still locked before the event. yI already returns
// full camo records for base progress. Append only new challenge completions.
function repairCamoAwards(source) {
  const old = 'if(ghCW&&c)for(let n of yr)if(!b.includes(n.id)&&o2(w,n.id)&&!u.includes(n.id))u.push(n.id)';
  const fixed = 'if(ghCW&&c)for(let n of yr)if(b.includes(n.id)&&o2(w,n.id)&&!u.some(a=>a.id===n.id))u.push(n)';
  if (source.includes(fixed)) return source;
  return replaceOnce(source, old, fixed);
}

export function adaptArsenalV2(source) {
  if (source.includes(marker)) return repairCamoAwards(source);

  // 1. Add all new attachment option definitions into Lg right beside RPK's entries
  const slotAnchors = {
    optic: 'optic:{rpkprism:',
    muzzle: 'muzzle:{rpkbrake:',
    underbarrel: 'underbarrel:{rpkbipod:',
    magazine: 'magazine:{rpk40:',
    stock: 'stock:{rpkwood:',
  };
  for (const [slot, table] of Object.entries(options)) {
    const anchor = slotAnchors[slot];
    source = replaceOnce(source, anchor, `${slot}:{${choices(table)},${anchor.slice(slot.length + 2)}`);
  }

  // 2. Register per-weapon attachment slot tables in vu right after rpk
  const slotAdditions = Object.entries(weaponSlotTable)
    .map(([id, slots]) => `${id}:${JSON.stringify(slots)}`)
    .join(',');
  source = replaceOnce(
    source,
    'rpk:{optic:["irons","rpkprism","rpkscope"],muzzle:["none","rpkbrake","rpkquiet"],underbarrel:["rpkbipod","rpkfold"],magazine:["rpk40","rpk75","rpkfast"],stock:["rpkwood","rpkfoldstock"]}',
    'rpk:{optic:["irons","rpkprism","rpkscope"],muzzle:["none","rpkbrake","rpkquiet"],underbarrel:["rpkbipod","rpkfold"],magazine:["rpk40","rpk75","rpkfast"],stock:["rpkwood","rpkfoldstock"]},' + slotAdditions
  );

  // 3. Add weapon definitions into Ya right after Ya.rpk
  source = replaceOnce(source, /Ya\.rpk=\{id:"rpk"[\s\S]*?\};/g, match => match + weaponsJS);

  // 4. Extend long-range raycast limit from hardcoded m200 check to max(140, range[1])
  source = replaceOnce(source, 'n.id==="m200"?n.range[1]:140', 'Math.max(140,n.range[1])');

  // 5. Extend _s.primary allowlist, Ol & Gw weapon arrays
  source = replaceOnce(
    source,
    '["ar","smg","shotgun","m200","rpk"].includes(_s.primary)',
    `${JSON.stringify(ALL_PRIMARIES)}.includes(_s.primary)`
  );
  source = replaceOnce(
    source,
    'Ol=["ar","smg","shotgun","pistol","m200","rpk"],Gw=["ar","smg","shotgun","m200","rpk"]',
    `Ol=${JSON.stringify(ALL_WEAPON_IDS)},Gw=${JSON.stringify(ALL_PRIMARIES)}`
  );

  // 6. Extend challenge camo tracking in recordKill from rpk-only to all post-launch challenge weapons (rpk + 4 new guns)
  source = replaceOnce(
    source,
    'let b=w==="rpk"?yr.filter(n=>!o2(w,n.id)).map(n=>n.id):[],u=yI(w,h);if(c){let q=mi.weapons[w];c.ads&&(q.adsKills=(q.adsKills||0)+1),c.hipfire&&(q.hipfireKills=(q.hipfireKills||0)+1),c.longshot&&(q.longshots=(q.longshots||0)+1),c.multikill&&(q.multikills=(q.multikills||0)+1)}if(w==="rpk"&&c)',
    'let ghCW=["rpk","acr","vector","scar","mk14"].includes(w),b=ghCW?yr.filter(n=>!o2(w,n.id)).map(n=>n.id):[],u=yI(w,h);if(c){let q=mi.weapons[w];c.ads&&(q.adsKills=(q.adsKills||0)+1),c.hipfire&&(q.hipfireKills=(q.hipfireKills||0)+1),c.longshot&&(q.longshots=(q.longshots||0)+1),c.multikill&&(q.multikills=(q.multikills||0)+1)}if(ghCW&&c)'
  );

  // 7. Add viewmodel sway/inertia tuning right after rpk
  source = replaceOnce(
    source,
    'rpk:{m:1.18,arm:[.31,3.5,19,.62],tip:[.09,1.4,28,.51],roll:2.2,carry:[13,.58],inertia:[.003,.018,13,.52],shoulder:[.16,-.13,.08]}}',
    'rpk:{m:1.18,arm:[.31,3.5,19,.62],tip:[.09,1.4,28,.51],roll:2.2,carry:[13,.58],inertia:[.003,.018,13,.52],shoulder:[.16,-.13,.08]},' +
    'acr:{m:1.0,arm:[.26,2.8,22,.66],tip:[.09,1.5,31,.55],roll:1.8,carry:[15,.62],inertia:[.0024,.014,16,.58],shoulder:[.12,-.11,.08]},' +
    'vector:{m:.84,arm:[.21,2.2,26,.7],tip:[.08,1.8,36,.6],roll:1.5,carry:[18,.66],inertia:[.0019,.011,20,.62],shoulder:[.09,-.1,.09]},' +
    'scar:{m:1.1,arm:[.29,3.2,20,.64],tip:[.09,1.4,29,.52],roll:2.1,carry:[14,.6],inertia:[.0028,.017,14,.54],shoulder:[.14,-.12,.08]},' +
    'mk14:{m:1.16,arm:[.31,3.5,19,.6],tip:[.085,1.3,27,.49],roll:2.2,carry:[13,.56],inertia:[.0031,.018,13,.51],shoulder:[.16,-.13,.09]}}'
  );

  // 8. Add walk-bob parameters right after rpk
  source = replaceOnce(
    source,
    'rpk:{side:.016,lift:.012,surge:.018,roll:.09,yaw:.04,pitch:.05,low:.01}}',
    'rpk:{side:.016,lift:.012,surge:.018,roll:.09,yaw:.04,pitch:.05,low:.01},' +
    'acr:{side:.012,lift:.009,surge:.015,roll:.07,yaw:.045,pitch:.038,low:.007},' +
    'vector:{side:.01,lift:.008,surge:.014,roll:.06,yaw:.052,pitch:.032,low:.005},' +
    'scar:{side:.014,lift:.011,surge:.017,roll:.082,yaw:.042,pitch:.044,low:.009},' +
    'mk14:{side:.015,lift:.011,surge:.016,roll:.088,yaw:.04,pitch:.046,low:.01}}'
  );

  // 9. Add Gunsmith callout line anchors (ms0) right after rpk
  source = replaceOnce(
    source,
    'rpk:{magazine:[.56,.37],stock:[.1,.55],underbarrel:[.73,.51]}',
    'rpk:{magazine:[.56,.37],stock:[.1,.55],underbarrel:[.73,.51]},' +
    'acr:{magazine:[.52,.28],stock:[.1,.58],underbarrel:[.70,.54]},' +
    'vector:{magazine:[.50,.24],stock:[.08,.56],underbarrel:[.72,.44]},' +
    'scar:{magazine:[.52,.30],stock:[.1,.56],underbarrel:[.70,.52]},' +
    'mk14:{magazine:[.52,.30],stock:[.1,.54],underbarrel:[.72,.50]}'
  );

  // 10. Add recoil patterns (hR) right after hR.rpk
  source = replaceOnce(source, /hR\.rpk=\{[\s\S]*?\};/g, match => match + hrJS);

  // 11. Add synthesized gunshot audio profiles (gu) right after gu.rpk
  source = replaceOnce(source, /gu\.rpk=\{[\s\S]*?\}\};/g, match => match + guJS);

  // 12. Extend rpkArt / expose arsenalArt for reserve-ammo scaling on extended mags
  source = replaceOnce(
    source,
    'rpkArt:{build:Zi,stats:(o,t)=>{let e=Dg(o,t);return o==="rpk"&&(e.reserve=t?.magazine==="rpk75"?150:120),e}}',
    'rpkArt:{build:Zi,stats:(o,t)=>{let e=Dg(o,t);if(o==="rpk")e.reserve=t?.magazine==="rpk75"?150:120;else if(o==="acr")e.reserve=t?.magazine==="acr45"?180:150;else if(o==="vector")e.reserve=t?.magazine==="vec40"?200:150;else if(o==="scar"||o==="mk14")e.reserve=(t?.magazine==="scar30"||t?.magazine==="mk1430")?120:100;return e}}'
  );

  // 13. Add Chinese Gunsmith descriptions right after rpk
  source = replaceOnce(
    source,
    'rpk:"大弹量轻机枪，靠持续火力压制通道。"}',
    'rpk:"大弹量轻机枪，靠持续火力压制通道。",' +
    'acr:"6.8mm 低后坐精密突击步枪，中远距离激光跟枪。",' +
    'vector:"Super V 纵置减震高射速冲锋枪，近距离瞬间融化对手。",' +
    'scar:"7.62mm 重型战斗步枪，单发威猛三枪制敌。",' +
    'mk14:"半自动精准射手步枪，SAGE 战术机匣配高爆头倍率。"}'
  );

  source = repairCamoAwards(source);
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
  const adapted = adaptArsenalV2(source);
  const hash = contents => createHash('sha256').update(contents).digest('hex');
  const previous = hash(source), next = hash(adapted);
  if (previous !== next) {
    const updates = [];
    // Update armoury.json: rekey source + add placeholder factory icons for the 4 new guns
    // so 47% HUD boot never triggers a synchronous studio render before GLBs stream in!
    const armouryURL = new URL('assets/armoury.json', root);
    const armoury = JSON.parse(fs.readFileSync(armouryURL, 'utf8'));
    if (armoury.source !== previous) throw Error('Startup pack is obsolete: armoury.json');
    armoury.source = next;
    const flatMap = new Map(armoury.flat);
    const cardsMap = new Map(armoury.cards);
    const arFlat = flatMap.get('ar');
    const arShaded = armoury.shaded?.ar;
    for (const [id, slots] of Object.entries(weaponSlotTable)) {
      const key = `${id}|${['optic', 'muzzle', 'underbarrel', 'magazine', 'stock'].map(s => slots[s][0]).join('.')}|factory`;
      if (!flatMap.has(id) && arFlat) flatMap.set(id, { ...arFlat, id });
      if (!flatMap.has(key) && flatMap.has(id)) flatMap.set(key, { ...flatMap.get(id), id });
      if (!armoury.shaded[id] && arShaded) armoury.shaded[id] = arShaded;
      if (!cardsMap.has(key) && armoury.shaded[id]) cardsMap.set(key, armoury.shaded[id]);
    }
    armoury.flat = Array.from(flatMap.entries());
    armoury.cards = Array.from(cardsMap.entries());
    updates.push([armouryURL, JSON.stringify(armoury)]);

    // Rekey grips.json
    const gripsURL = new URL('assets/grips.json', root);
    const grips = JSON.parse(fs.readFileSync(gripsURL, 'utf8'));
    if (grips.source !== previous) throw Error('Startup pack is obsolete: grips.json');
    grips.source = next;
    updates.push([gripsURL, JSON.stringify(grips)]);

    // Rekey bot fixtures (export-bot-profiles.mjs will also populate the 4 new bot weapons!)
    for (const name of ['internal/game/bot_profiles.json', 'internal/game/testdata/native-bot-aim.json']) {
      const asset = new URL(name, root);
      const value = JSON.parse(fs.readFileSync(asset, 'utf8'));
      if (value.source !== previous) throw Error('Bot fixture is obsolete: ' + name);
      value.source = next;
      updates.push([asset, JSON.stringify(value, null, name.endsWith('bot_profiles.json') ? 2 : 0) + '\n']);
    }

    // Rekey operators.bin
    const operatorsURL = new URL('assets/operators.bin', root);
    const operators = fs.readFileSync(operatorsURL);
    decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previous);
    rekeyBinaryHeader(operators, false, previous, next);
    decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);
    updates.push([operatorsURL, operators]);

    // Rekey startup-pack.bin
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
  console.log(source === adapted ? 'Arsenal v2 adaptation already applied.' : 'Applied Arsenal v2 adaptation and rekeyed all startup assets.');
}
