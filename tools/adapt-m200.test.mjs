import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptM200, marker } from './adapt-m200.mjs';

test('M200 adaptation is guarded and adds weapon stats plus movement profiles once', () => {
  const source = [
    'var Ya={ar:{id:"ar"}},rZ=new Set(',
    '["ar","smg","shotgun"].includes(_s.primary)',
    'pistol:{m:.55,arm:[.15,2.4,31,.66],tip:[.12,1.8,48,.55],roll:1.8,carry:[21,.62],inertia:[.0018,.01,22,.56],shoulder:[.02,-.2,.12]}}',
    'pistol:{side:.009,lift:.006,surge:.014,roll:.05,yaw:.056,pitch:.022,low:.003}}',
    'stock:[]}},yr=[',
    'Lg={optic:{irons:',
    'muzzle:{none:{name:',
    'underbarrel:{none:{name:',
    'magazine:{std:{name:',
    'stock:{std:{name:',
    'vm:E,input:l,world:f,boot:s,swatches:FU',
    'pistol:"Striker-fired sidearm. Always on your hip."}',
    'ms0={ar:',
    'let r=Ol.filter(l=>o2(l,"gold")).length;return{done:r===Ol.length,t:r/Ol.length,text:`GOLD ON ${r}/${Ol.length} WEAPONS`}',
    'Ol=["ar","smg","shotgun","pistol"],Gw=["ar","smg","shotgun"]',
  ].join('\n');
  const adapted = adaptM200(source);
  assert.ok(adapted.includes(marker));
  assert.ok(adapted.includes('Ya.m200={id:"m200"'));
  assert.ok(adapted.includes('["ar","smg","shotgun","m200"].includes(_s.primary)'));
  assert.ok(adapted.includes('m200:{m:1.28'));
  assert.ok(adapted.includes('m200:{side:.018'));
  assert.ok(adapted.includes('m200:{optic:["m200scope","m200prism","m200long"]'));
  assert.ok(adapted.includes('Ol=["ar","smg","shotgun","pistol","m200"],Gw=["ar","smg","shotgun","m200"]'));
  assert.equal(adaptM200(adapted), adapted);
  assert.ok(adaptM200(`/* golden-hour-mobile-resolution-v2 */\n${adapted}`).startsWith('/* golden-hour-mobile-resolution-v2 */'));
  assert.throws(() => adaptM200(source.replace('pistol:{m:.55', 'pistol:{m:.54')));
});
