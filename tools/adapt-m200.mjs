import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const marker = '/* golden-hour-m200-v1 */';
const modelPatches = [
  ['optic:["irons"],muzzle:["none"],underbarrel:["none"],magazine:["std"],stock:["std"]', 'optic:["m200scope"],muzzle:["none"],underbarrel:["m200bipod"],magazine:["std"],stock:["std"]'],
  ['Lg={optic:{irons:', 'Lg={optic:{m200scope:{name:"原厂狙击镜",desc:"M200 出厂搭配的光学瞄具。",mods:{adsTime:.93}},irons:'],
  ['underbarrel:{none:{name:', 'underbarrel:{m200bipod:{name:"原厂两脚架",desc:"M200 随枪配备的两脚架。",mods:{}},none:{name:'],
  ['ms0={ar:', 'ms0={m200:{magazine:[.35,.21],stock:[.042,.45],underbarrel:[.61,.38]},ar:'],
];

const options = {
  optic: {
    m200prism: {name:'巡猎棱镜', desc:'紧凑低倍率镜，便于快速抬枪。', mods:{adsTime:.84,zoom:.78,adsMove:1.09}},
    m200long: {name:'远望高倍率镜', desc:'远距离观察更清晰，开镜和镜内移动较慢。', mods:{adsTime:1.11,zoom:1.55,adsMove:.82}},
  },
  muzzle: {
    m200quiet: {name:'暮影消音器', desc:'压低枪声与枪口火光，伤害衰减更早。', mods:{range:.92,adsTime:1.05,flash:.22}, suppressed:true},
    m200brake: {name:'三槽制退器', desc:'压低横向偏移，略微增加抬枪负担。', mods:{recoilH:.73,adsTime:1.03}},
  },
  underbarrel: {
    m200fold: {name:'贴筒折叠脚架', desc:'折叠后收紧轮廓，改善抬枪与冲刺恢复。', mods:{adsTime:.94,sprintOut:.94}},
    m200light: {name:'轻量护筒套环', desc:'卸下脚架后的机动配置，后坐更明显。', mods:{mobility:1.06,adsMove:1.05,recoilV:1.12}},
  },
  magazine: {
    m200ext: {name:'八发加长弹匣', desc:'容量增至八发，代价是换弹和开镜更慢。', mods:{mag:1.6,reload:1.13,adsTime:1.04}},
    m200fast: {name:'带拉环快换弹匣', desc:'保留五发容量，加快换弹。', mods:{reload:.83}},
  },
  stock: {
    m200stocklight: {name:'镂空轻量枪托', desc:'改善机动和冲刺恢复，增加垂直后坐。', mods:{mobility:1.05,sprintOut:.9,recoilV:1.1}},
    m200padded: {name:'缓冲重型枪托', desc:'减轻后坐与横向偏移，开镜稍慢。', mods:{recoilV:.83,recoilH:.88,adsTime:1.08}},
  },
};
const factory = {optic:'m200scope',muzzle:'none',underbarrel:'m200bipod',magazine:'std',stock:'std'};

function adaptAttachmentOptions(source) {
  if (source.includes('m200Art:{camo:xl,project:Rc,build:Zi')) return source;
  function replace(needle, replacement) {
    if (source.split(needle).length !== 2) throw Error('Expected one M200 gunsmith hook: ' + needle);
    source = source.replace(needle, replacement);
  }
  for (const [slot, choices] of Object.entries(options)) {
    const table = slot + ':{' + factory[slot] + ':{name:';
    const definitions = Object.entries(choices).map(([id, definition]) => id + ':' + JSON.stringify(definition)).join(',');
    replace(table, slot + ':{' + definitions + ',' + table.slice(slot.length + 2));
  }
  const slots = entries => Object.entries(entries).map(([key, ids]) => key + ':' + JSON.stringify(ids)).join(',');
  const previous = slots(Object.fromEntries(Object.entries(factory).map(([key, id]) => [key,[id]])));
  const upgraded = slots(Object.fromEntries(Object.entries(factory).map(([key, id]) => [key,[id,...Object.keys(options[key])]])));
  replace('m200:{' + previous + '}', 'm200:{' + upgraded + '}');
  replace('vm:E,input:l,world:f,boot:s,swatches:FU', 'vm:E,input:l,world:f,boot:s,swatches:FU,m200Art:{camo:xl,project:Rc,build:Zi}');
  replace('pistol:"Striker-fired sidearm. Always on your hip."}', 'pistol:"Striker-fired sidearm. Always on your hip.",m200:"栓动狙击步枪，适合架住远端通道。"}');
  return source;
}

const rifle = 'Ya.m200={id:"m200",name:"M200 INTERVENTION",cls:"SNIPER RIFLE",auto:!1,rpm:38,dmg:[110,100],range:[70,180],head:2.25,mag:5,reserve:25,adsTime:.43,zoom:3,sprintOut:.28,hip:[3.2,6.5],ads:.1,pellets:1,recoil:{v:5.8,h:1.4,rec:3.5,climb:.65,first:1.8,punch:3},kick:5.2,mobility:.78,adsMove:.62,casing:0,flash:1.1,shake:.5,impulse:9};';

function adaptSniperGameplay(source) {
  source = source.replace('m200Art:{camo:xl,project:Rc,build:Zi}', 'm200Art:{camo:xl,project:Rc,build:Zi,stats:Dg}');
  source = source.replace(/Ya\.m200=\{id:"m200"[\s\S]*?\};/, rifle);
  // Native combat otherwise ends every rifle ray at 140 m.
  source = source.replace('let T=140-g,S=l.raycast', 'let T=(n.id==="m200"?n.range[1]:140)-g,S=l.raycast');
  if (!source.includes('hR.m200=')) {
    source = source.replace('wI();var mZ=', 'hR.m200={...hR.shotgun,pat:[[2.6,.15],[2.6,-.12]],loop:0,rec:[.24,6],hip:1.18};wI();var mZ=');
  }
  if (!source.includes('gu.m200=')) {
    source = source.replace('Cg={near:5,far:3,sup:4};', 'Cg={near:5,far:3,sup:4};gu.m200={...gu.shotgun,level:-4.5,len:.9,rev:.37,pulse:1.65,mech:[],th:{...gu.shotgun.th,f0:156,f1:62,d:.1},far:{...gu.shotgun.far,len:1.1},sup:{...gu.shotgun.sup,level:-19}};');
  }
  return source;
}

function adaptModelOptions(source) {
  if (source.includes('name:"原厂狙击镜"')) return source;
  for (const [before, after] of modelPatches) {
    if (source.split(before).length !== 2) throw Error('Expected one M200 model option hook: ' + before);
    source = source.replace(before, after);
  }
  return source;
}

function preserveLegacyObsidian(source) {
  if (source.includes('let ghGoldRoster=o==="m200"')) return source;
  const before = 'let r=Ol.filter(l=>o2(l,"gold")).length;return{done:r===Ol.length,t:r/Ol.length,text:`GOLD ON ${r}/${Ol.length} WEAPONS`}';
  const after = 'let ghGoldRoster=o==="m200"?Ol:Ol.filter(l=>l!=="m200"),r=ghGoldRoster.filter(l=>o2(l,"gold")).length;return{done:r===ghGoldRoster.length,t:r/ghGoldRoster.length,text:`GOLD ON ${r}/${ghGoldRoster.length} WEAPONS`}';
  if (source.split(before).length !== 2) throw Error('Expected one camo progression hook');
  return source.replace(before, after);
}

export function adaptM200(source) {
  if (source.includes(marker)) {
    const withoutMarker = adaptSniperGameplay(preserveLegacyObsidian(adaptAttachmentOptions(adaptModelOptions(source)))).replace(marker + '\n', '');
    const prefix = withoutMarker.match(/^(?:\/\* golden-hour-[^*]+\*\/\n)+/);
    return prefix ? prefix[0] + marker + '\n' + withoutMarker.slice(prefix[0].length) : marker + '\n' + withoutMarker;
  }
  const patches = [
    [',rZ=new Set(', `;${rifle}var rZ=new Set(`],
    ['["ar","smg","shotgun"].includes(_s.primary)', '["ar","smg","shotgun","m200"].includes(_s.primary)'],
    ['pistol:{m:.55,arm:[.15,2.4,31,.66],tip:[.12,1.8,48,.55],roll:1.8,carry:[21,.62],inertia:[.0018,.01,22,.56],shoulder:[.02,-.2,.12]}}', 'pistol:{m:.55,arm:[.15,2.4,31,.66],tip:[.12,1.8,48,.55],roll:1.8,carry:[21,.62],inertia:[.0018,.01,22,.56],shoulder:[.02,-.2,.12]},m200:{m:1.28,arm:[.34,4.5,15,.55],tip:[.08,1.1,25,.44],roll:2.6,carry:[11,.5],inertia:[.004,.021,11,.44],shoulder:[.19,-.16,.1]}}'],
    ['pistol:{side:.009,lift:.006,surge:.014,roll:.05,yaw:.056,pitch:.022,low:.003}}', 'pistol:{side:.009,lift:.006,surge:.014,roll:.05,yaw:.056,pitch:.022,low:.003},m200:{side:.018,lift:.014,surge:.012,roll:.12,yaw:.035,pitch:.04,low:.012}}'],
    ['stock:[]}},yr=[', 'stock:[]},m200:{optic:["irons"],muzzle:["none"],underbarrel:["none"],magazine:["std"],stock:["std"]}},yr=['],
    ['Ol=["ar","smg","shotgun","pistol"],Gw=["ar","smg","shotgun"]', 'Ol=["ar","smg","shotgun","pistol","m200"],Gw=["ar","smg","shotgun","m200"]'],
  ];
  for (const [before, after] of patches) {
    if (source.split(before).length !== 2) throw Error(`Expected one M200 adaptation match: ${before}`);
    source = source.replace(before, after);
  }
  source = adaptSniperGameplay(preserveLegacyObsidian(adaptAttachmentOptions(adaptModelOptions(source))));
  const prefix = source.match(/^(?:\/\* golden-hour-[^*]+\*\/\n)+/);
  if (!prefix) return marker + '\n' + source;
  return prefix[0] + marker + '\n' + source.slice(prefix[0].length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = new URL('../dist/game.js', import.meta.url);
  const source = fs.readFileSync(file, 'utf8');
  const adapted = adaptM200(source);
  if (source !== adapted) fs.writeFileSync(file, adapted);
  console.log(source === adapted ? 'M200 adaptation already applied.' : 'Added M200 sniper configuration and handling.');
}
