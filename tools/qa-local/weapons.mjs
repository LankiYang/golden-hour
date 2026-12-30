// Local QA only: synthetic identities and isolated Toy cloud; no production SDK writes.
import { waitForMenu, configureGraphics, readRoomDiagnostics, startRoom } from './browser.mjs';
const { chromium, webkit } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
import { rpkChallengeCatalog } from '../../client/rpk-challenges.js';
import { ProgressLedger } from '../../client/progress-ledger.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser = await chromium.launch({headless:true, ...(process.env.GH_CHROME_PATH ? {executablePath:process.env.GH_CHROME_PATH} : {}),args:['--ignore-certificate-errors','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
const base='http://127.0.0.1:18095';
const report={errors:[],checks:[],maps:[],cloud:'isolated SDK simulation; no live cloud touched'};
const pages=[];const clouds=new Map();
async function open(label,mobile=false,seed={}) {
 const p=await browser.newPage({ignoreHTTPSErrors:true,viewport:mobile?{width:844,height:390}:{width:1280,height:720},isMobile:mobile,hasTouch:mobile});pages.push(p);
 clouds.set(label,seed);
 await p.exposeBinding('__cloud',(_,method,value)=>{if(method==='read')return structuredClone(clouds.get(label));Object.assign(clouds.get(label),value);});
 await p.addInitScript(configureGraphics);
 await p.addInitScript(label=>{
  Object.defineProperty(document,'referrer',{get:()=> 'https://www.bilibili.com/toy/golden-hour/index.html'});
  window.toy={isSupport:async()=>true,getUserProfile:async()=>({nickname:'QA-'+label,toyOpenId:'toid_v1_k01_'+label.repeat(44)}),
   getCloudStorage:()=>__cloud('read'),setCloudStorage:v=>__cloud('write',v),getMyRank:async()=>({ranked:false}),
   submitScore:async()=>{},getRankList:async()=>[],getAuthorRelation:async()=>({status:'ok',data:{isFollowing:true,isAuthor:false}}),
   getVideoUserActions:async()=>({status:'ok',items:[{bvid:'BV1drWB6wEyr',aid:117609609626997,status:'ok',liked:true,coinCount:1,favorited:true}]}),navigate:async()=>{}};
  window.qa={events:[],end:0};const dispatch=EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent=function(event){if(event.type==='event'&&event.detail?.type){qa.net=this;qa.events.push({...event.detail,at:performance.now()});}return dispatch.call(this,event);};
 },label);
 p.on('pageerror',e=>report.errors.push(e.stack));
 await p.goto(base+(mobile?'/?transport=webrtc':'/'),{referer:'https://www.bilibili.com/toy/golden-hour/index.html'});
 await waitForMenu(p);
 await p.evaluate(()=>{GH.debug.gfx.setQuality('low');const hud=GH.debug.ctx.hud, end=hud.matchEnd;hud.matchEnd=function(...args){qa.end++;return end.apply(this,args);};});
 return p;
}
async function syncIdentity(p) {
 await waitForMenu(p,'[data-toy-save-state]');
 await p.evaluate(()=>GH.debug.ctx.hud.menus._act('toy-profile-action'));
 await p.waitForFunction(()=>document.querySelector('[data-toy-save-state]')?.textContent==='成长云档已同步');
}
const room=p=>p.evaluate(()=>qa.events.findLast(e=>e.type==='room'));
const profile=p=>p.evaluate(()=>GHProgress.readProfile());
const hall=async p=>{await p.evaluate(()=>GH.debug.ctx.hud.menus._act('online'));await p.waitForFunction(()=>GH.debug.ctx.hud.menus.page==='online');};
const live=async p=>p.waitForFunction(()=>GH.G.state==='playing'&&GH.debug.match.state==='live'&&document.querySelector('#match-loading').hidden,null,{timeout:60000});
const leave=async p=>{await p.evaluate(()=>GH.debug.ctx.hud.menus._act('online-leave'));await p.waitForFunction(()=>!document.body.classList.contains('online-session'));};
const control=async value=>{const r=await fetch('http://127.0.0.1:18096/control',{method:'POST',body:JSON.stringify(value)});assert.equal(r.status,200,await r.clone().text());return r.json();};

try {
 const { kills, headshots } = rpkChallengeCatalog().attachments.rpk75.need;
 assert.ok(kills > 0 && headshots > 0 && kills >= headshots);
 const fresh=await open('F');
 await syncIdentity(fresh);
 assert.equal((await profile(fresh)).allAttachmentsUnlocked,false);
 const locked=await fresh.evaluate(()=>{
  const menus=GH.debug.ctx.hud.menus;menus.go('gunsmith');menus._gsWeapon('rpk');
  return {weapons:document.querySelectorAll('#pg-gunsmith [data-w]').length,locked:document.querySelectorAll('#pg-gunsmith .gh-locked').length};
 });
 assert.ok(locked.locked>0);
 await fresh.evaluate(()=>{
  GH.debug.ctx.hud.menus._gsEquip();
  GH.debug.ctx.hud.menus._act('training');
 });
 // This scenario verifies the original training settlement and cloud flush.
 await fresh.locator('#training-mode-tabs').getByRole('radio', {name:'经典训练'}).click();
 await fresh.locator('#training-start').click();
 await fresh.waitForFunction(()=>GH.G.state==='playing'&&GH.debug.ctx.vm.id==='rpk'&&GH.debug.ctx.vm.gun.root.name==='RPK',null,{timeout:90000});
 assert.equal(await fresh.evaluate(()=>GH.debug.ctx.arsenal.slot.ammo),40);
 await fresh.screenshot({path:'.local/integration/rpk-training.png'});
 console.log('verified RPK in training, 40 rounds');
 await fresh.evaluate(({kills, headshots})=>{
  for(let i=0;i<kills;i++)GHProgress.recordKill('rpk',i<headshots);
  // Exercise the actual training settlement, which releases the scene and
  // flushes the queued progress before the next session.
  GH.debug.ctx.hud.menus.cb.onQuit();
 }, {kills, headshots});
 await fresh.waitForFunction(()=>GH.G.state==='menu' &&
  document.querySelector('[data-toy-save-state]')?.textContent==='成长云档已同步',null,{timeout:90000});
 // Reloading the same tab also restores local pending data. Verify the cloud
 // independently before reloading and equipping the drum.
 const remote = new ProgressLedger(null);
 remote.open({ identity: 'F', component: 'qa-reader', data: clouds.get('F') });
 const saved = remote.snapshot().weapons.rpk;
 assert.deepEqual([saved.kills, saved.headshots], [kills, headshots]);
 console.log('verified simulated cloud upload');
 const earned=await profile(fresh);assert.equal(earned.weapons.rpk.kills,kills);assert.equal(earned.weapons.rpk.headshots,headshots);
 await fresh.reload();await syncIdentity(fresh);
 assert.equal((await profile(fresh)).weapons.rpk.kills,kills);
 assert.equal((await profile(fresh)).weapons.rpk.headshots,headshots);
 assert.equal((await profile(fresh)).allAttachmentsUnlocked,false);
 await fresh.evaluate(()=>{const m=GH.debug.ctx.hud.menus;m.go('gunsmith');m._gsWeapon('rpk');m._gsSlot('magazine',true);m._gsPick('rpk75');m._gsEquip();});
 assert.equal(await fresh.evaluate(()=>GHProgress.readLoadout().builds.rpk.magazine),'rpk75');
 console.log('verified restored RPK drum');
 await (async()=>{
  await hall(fresh);await fresh.locator('#online-map [data-map=hotel]').click();await fresh.locator('#online-create').click();
  await startRoom(fresh);await live(fresh);return room(fresh);
 })();
 // The live snapshot can arrive well before the first-draw animation
 // finishes. Measure the shot only after the native arsenal accepts input.
 await fresh.waitForFunction(()=>GH.debug.ctx.arsenal.def.id==='rpk' &&
  GH.debug.ctx.arsenal.slot.ammo===75 && GH.debug.ctx.arsenal.state==='ready' &&
  GH.debug.input.enabled, null, {timeout:45000});
 console.log('verified live RPK drum, 75 rounds, trigger enabled');
 await fresh.evaluate(()=>{
  qa.net.addEventListener('snapshot',({detail})=>qa.latest=detail.players.find(p=>p.id===qa.net.id));
  const held=GH.debug.input.held;qa.fire=true;GH.debug.input.held=function(key){if(key==='Mouse0')return qa.fire;return held.call(this,key);};
  const send=qa.net.send;qa.net.send=function(c){if(c.type==='shot')qa.fire=false;return send.call(this,c);};
 });
 await fresh.waitForFunction(()=>qa.latest?.weapon==='rpk'&&qa.latest.shotAck>0&&qa.latest.ammo===74&&GH.debug.ctx.arsenal.slot.ammo===74,null,{timeout:10000});
 console.log('verified first RPK shot, 74 rounds in the snapshot and HUD model');
 await leave(fresh);
 const old=await open('O',false,{gh_growth_legacy_v1:JSON.stringify({v:1,p:{xp:10000,matches:20,wins:10,kills:900,weapons:{ar:{kills:900,headshots:30}}}})});
 await syncIdentity(old);
 const migrated=await profile(old);assert.equal(migrated.xp,10000);assert.equal(migrated.kills,900);assert.equal(migrated.allAttachmentsUnlocked,true);
 report.checks=['fresh account attachment locks','RPK GLB renders in real training with factory 40 rounds',`${kills} kills / ${headshots} headshots save through cloud simulation and reload`,'legacy XP/stats preserved and previous-player attachment entitlement migrated','earned 75-round drum can be equipped; real PvP snapshot confirms RPK 75 to 74 on one shot'];
 report.fresh=earned;report.legacy=migrated;assert.deepEqual(report.errors,[]);report.ok=true;
} catch(error) {
 report.failure=String(error);
 report.diagnostics=await Promise.all(pages.map(async page => {
  const details = await page.evaluate(async () => ({
   inputEnabled: GH.debug.input.enabled, arsenal: GH.debug.ctx.arsenal.state, triggerHeld:qa.fire,
   ack:qa.latest?.shotAck, serverAmmo:qa.latest?.ammo, primary: GH.debug.ctx.settings.primary, vm: GH.debug.vm.id, root: GH.debug.vm.gun?.root.name,
   models: await GH.combatModels, loadout: GHProgress.readLoadout(), rpk: GHProgress.readProfile().weapons.rpk,
   status: document.querySelector('#training-status')?.textContent,
   save: document.querySelector('[data-toy-save-state]')?.textContent,
   sync: document.querySelector('#toy-account-status')?.textContent,
  })).catch(error => ({ error: String(error) }));
  return { ...await readRoomDiagnostics(page), ...details };
 }));
 console.error(JSON.stringify(report));
 throw error;
}
finally{await fs.writeFile('.local/integration/weapons.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report));
