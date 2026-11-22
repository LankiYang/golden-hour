// Make mobile resolution percentages relative to native device pixels and fold
// the hotel wood detail into the overall graphics preset.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeOperators } from '../client/startup-geometry.js';

const root = new URL('../', import.meta.url);
const target = new URL('dist/game.js', root);
const before = fs.readFileSync(target, 'utf8');
const marker = '/* golden-hour-mobile-resolution-v2 */';
const previousMarker = '/* golden-hour-mobile-resolution-v1 */';
if (before.includes(marker)) process.exit(0);

let source = before;
if (source.includes(previousMarker)) {
  const oldMigration = 'if(!ghSaved.renderVersion||ghSaved.renderVersion<2){globalThis.GHBoot?.policy.mobile&&(_s.renderScale=globalThis.GHBoot.defaultRenderScale());_s.quality="auto";_s.motionBlur="off";_s.renderVersion=2;';
  const newMigration = 'if(!ghSaved.renderVersion){_s.quality="auto";_s.motionBlur="off"}if(!ghSaved.renderVersion||ghSaved.renderVersion<2){globalThis.GHBoot?.policy.mobile&&(_s.renderScale=globalThis.GHBoot.defaultRenderScale());_s.renderVersion=2;';
  if (source.split(oldMigration).length !== 2) throw Error('Expected one v1 settings migration');
  source = source.replace(previousMarker, marker).replace(oldMigration, newMigration);
} else {
const optional = [
  ['hotelWood:"original",', ''],
  ['{k:"hotelWood",label:"酒店木门框",type:"seg",opts:[["original","原版"],["hd","高清"]],desc:"切换酒店大厅东侧 4712 号房入口的木门框材质。首次开启时加载高清贴图。"},', ''],
  ['f0==="hotelWood"&&window.GH.setHotelWood?.(_s.hotelWood),', ''],
];
for (const [oldValue, newValue] of optional) {
  const matches = source.split(oldValue).length - 1;
  if (matches > 1) throw Error('Expected at most one obsolete graphics setting: ' + oldValue);
  if (matches === 1) source = source.replace(oldValue, newValue);
}
const required = [
  ['renderScale:1,renderVersion:1', 'renderScale:globalThis.GHBoot?.defaultRenderScale?.()??1,renderVersion:2'],
  ['):1;["auto","enhanced","off"].includes(_s.antialias)', '):(globalThis.GHBoot?.defaultRenderScale?.()??1);["auto","enhanced","off"].includes(_s.antialias)'],
  ['if(!ghSaved.renderVersion){_s.quality="auto";_s.motionBlur="off";_s.renderVersion=1;',
    'if(!ghSaved.renderVersion){_s.quality="auto";_s.motionBlur="off"}if(!ghSaved.renderVersion||ghSaved.renderVersion<2){globalThis.GHBoot?.policy.mobile&&(_s.renderScale=globalThis.GHBoot.defaultRenderScale());_s.renderVersion=2;'],
  ['_measure(){let t=this.q,e=this.renderer,s=this._renderScale;return e.setPixelRatio(s),',
    '_measure(){let t=this.q,e=this.renderer,s=globalThis.GHBoot?.renderPixelRatio?.(this._renderScale,innerWidth,innerHeight)??this._renderScale;return e.setPixelRatio(s),'],
  ['desc:"独立于特效质量调整渲染分辨率；降低此值可提升性能，但画面会更柔和。"',
    'desc:globalThis.GHBoot?.policy.mobile?"手机端按屏幕原生像素计算；100%最清晰但更耗电，降低可提升帧率。":"独立于特效质量调整渲染分辨率；降低此值可提升性能，但画面会更柔和。"'],
];
for (const [oldValue, newValue] of required) {
  if (source.split(oldValue).length !== 2) throw Error('Expected one mobile resolution hook: ' + oldValue);
  source = source.replace(oldValue, newValue);
}
source = marker + '\n' + source;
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

for (const [file, contents] of [...updates, [operatorsURL, operators], [target, source]]) fs.writeFileSync(file, contents);
console.log('Applied native-pixel mobile rendering and graphics-driven hotel detail.');
