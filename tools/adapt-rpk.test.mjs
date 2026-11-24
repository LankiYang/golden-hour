import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptRPK, adaptRPKChallenges, challengeMarker, marker } from './adapt-rpk.mjs';

test('RPK adaptation adds the weapon, attachment catalog and renderer hooks once', () => {
  const source = [
    'var Ya={ar:{id:"ar"}};Ya.m200={id:"m200",mag:5};',
    '["ar","smg","shotgun","m200"].includes(_s.primary)',
    'Ol=["ar","smg","shotgun","pistol","m200"],Gw=["ar","smg","shotgun","m200"]',
    'profiles={pistol:{m:.55,arm:[.15,2.4,31,.66],tip:[.12,1.8,48,.55],roll:1.8,carry:[21,.62],inertia:[.0018,.01,22,.56],shoulder:[.02,-.2,.12]},m200:{m:1.28,arm:[.34,4.5,15,.55],tip:[.08,1.1,25,.44],roll:2.6,carry:[11,.5],inertia:[.004,.021,11,.44],shoulder:[.19,-.16,.1]}}',
    'recoil={m200:{side:.018,lift:.014,surge:.012,roll:.12,yaw:.035,pitch:.04,low:.012}}',
    'ms0={m200:{magazine:[.35,.21],stock:[.042,.45],underbarrel:[.61,.38]}}',
    'hR.m200={...hR.shotgun,pat:[[2.6,.15],[2.6,-.12]],loop:0,rec:[.24,6],hip:1.18};',
    'gu.m200={...gu.shotgun,level:-4.5,len:.9,rev:.37,pulse:1.65,mech:[],th:{...gu.shotgun.th,f0:156,f1:62,d:.1},far:{...gu.shotgun.far,len:1.1},sup:{...gu.shotgun.sup,level:-19}};',
    'm200Art:{camo:xl,project:Rc,build:Zi,stats:Dg}',
    'pistol:"Striker-fired sidearm. Always on your hip.",m200:"栓动狙击步枪，适合架住远端通道。"}',
    'Lg={optic:{},muzzle:{},underbarrel:{},magazine:{},stock:{}},vu={m200:{optic:["m200scope","m200prism","m200long"],muzzle:["none","m200quiet","m200brake"],underbarrel:["m200bipod","m200fold","m200light"],magazine:["std","m200ext","m200fast"],stock:["std","m200stocklight","m200padded"]}}',
    'function s5(o,t){let e=yr.find(r=>r.id===t);return{done:!!e}}',
    'function Zi(o){let t={};for(let e of R1){let s=vu[o][e]||[];s.length?s.includes(t[e])||(t[e]=s[0]):delete t[e]}return(!yr.some(e=>e.id===t.camo)||!o2(o,t.camo))&&(t.camo="factory"),t}',
    'for(let o of Ol)mi.weapons[o]={kills:0,headshots:0,...mi.weapons[o]||{}};',
    'globalThis.GHProgress={readProfile:()=>mi}',
    'recordKill:(w,h)=>{let u=yI(w,h);rR();return u}',
  ].join(';');
  const adapted = adaptRPK(source);
  assert.ok(adapted.includes(marker));
  assert.ok(adapted.includes(challengeMarker));
  assert.ok(adapted.includes('Ya.rpk={id:"rpk"'));
  assert.ok(adapted.includes('rpk:{optic:["irons","rpkprism","rpkscope"]'));
  assert.ok(adapted.includes('rpk:{m:1.18'));
  assert.ok(adapted.includes('rpk:{side:.016'));
  assert.ok(adapted.includes('rpkArt:{build:Zi'));
  assert.ok(adapted.includes('rpk:"大弹量轻机枪'));
  assert.ok(adapted.includes('GHWeaponChallenges.camo(o,t)'));
  assert.ok(adapted.includes('GHWeaponChallenges.sanitize(o,t)'));
  assert.ok(adapted.includes('savedProfileAtStartup:'));
  assert.ok(adapted.includes('if(c){let q=mi.weapons[w]'));
  assert.ok(adapted.includes('rpk75'));
  assert.equal(adaptRPK(adapted), adapted);
});

test('the existing RPK-only bundle migrates to all-weapon attachment challenges', () => {
  const source = [
    '/* golden-hour-rpk-challenges-v2 */',
    'for(let o of Ol)mi.weapons[o]={kills:0,headshots:0,...mi.weapons[o]||{}};mi.weapons.rpk={kills:0,headshots:0,adsKills:0,hipfireKills:0,longshots:0,multikills:0,...mi.weapons.rpk};',
    'globalThis.GHProgress={readProfile:()=>mi,recordKill:(w,h,c)=>{let b=w==="rpk"?yr.filter(n=>!o2(w,n.id)).map(n=>n.id):[],u=yI(w,h);if(w==="rpk"&&c){let q=mi.weapons.rpk;c.ads&&(q.adsKills=(q.adsKills||0)+1),c.hipfire&&(q.hipfireKills=(q.hipfireKills||0)+1),c.longshot&&(q.longshots=(q.longshots||0)+1),c.multikill&&(q.multikills=(q.multikills||0)+1);for(let n of yr)if(!b.includes(n.id)&&o2(w,n.id)&&!u.includes(n.id))u.push(n.id)}rR();return u}}',
    'function s5(o,t){if(o==="rpk"&&globalThis.GHRPKChallenges){let gh=globalThis.GHRPKChallenges.camo(t);if(gh)return gh}let e=yr.find(r=>r.id===t);return e}',
    'function Zi(o){let t={};o==="rpk"&&globalThis.GHRPKChallenges&&(t=globalThis.GHRPKChallenges.sanitize(t));return t}',
  ].join(';');
  const adapted = adaptRPKChallenges(source);
  assert.ok(adapted.includes(challengeMarker));
  assert.ok(adapted.includes('adsKills:0,hipfireKills:0,longshots:0,multikills:0,...mi.weapons[o]||{}'));
  assert.ok(adapted.includes('if(c){let q=mi.weapons[w]'));
  assert.ok(adapted.includes('GHWeaponChallenges.camo(o,t)'));
  assert.ok(adapted.includes('GHWeaponChallenges.sanitize(o,t)'));
  assert.ok(adapted.includes('savedProfileAtStartup:'));
  assert.equal(adaptRPKChallenges(adapted), adapted);
});
