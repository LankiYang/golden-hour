// Local QA only: synthetic identities and isolated Toy cloud; no production SDK writes.
const { chromium, webkit } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser = await chromium.launch({headless:true, ...(process.env.GH_CHROME_PATH ? {executablePath:process.env.GH_CHROME_PATH} : {}),args:['--ignore-certificate-errors','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
const base='http://127.0.0.1:18095';
const report={errors:[],checks:[],maps:[],cloud:'isolated SDK simulation; no live cloud touched'};
const pages=[];const clouds=new Map();
async function open(label,mobile=false) {
 const p=await browser.newPage({ignoreHTTPSErrors:true,viewport:mobile?{width:844,height:390}:{width:1280,height:720},isMobile:mobile,hasTouch:mobile});pages.push(p);
 clouds.set(label,{});
 await p.exposeBinding('__cloud',(_,method,value)=>{if(method==='read')return structuredClone(clouds.get(label));Object.assign(clouds.get(label),value);});
 await p.addInitScript(label=>{
  Object.defineProperty(document,'referrer',{get:()=> 'https://www.bilibili.com/toy/golden-hour/index.html'});
  window.toy={isSupport:async()=>true,getUserProfile:async()=>({nickname:'QA-'+label,toyOpenId:'toid_v1_k01_'+label.repeat(44)}),
   getCloudStorage:()=>__cloud('read'),setCloudStorage:v=>__cloud('write',v),getMyRank:async()=>({ranked:false}),
   submitScore:async()=>{},getRankList:async()=>[],getAuthorRelation:async()=>({status:'ok',data:{isFollowing:true,isAuthor:false}}),
   getVideoUserActions:async()=>({status:'ok',items:[{bvid:'BV1drWB6wEyr',status:'ok',liked:true,coinCount:1,favorited:true}]}),navigate:async()=>{}};
  window.qa={events:[],end:0};const dispatch=EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent=function(event){if(event.type==='event'&&event.detail?.type){qa.net=this;qa.events.push({...event.detail,at:performance.now()});}return dispatch.call(this,event);};
 },label);
 p.on('pageerror',e=>report.errors.push(e.stack));
 await p.goto(base+(mobile?'/?transport=webrtc':'/'),{referer:'https://www.bilibili.com/toy/golden-hour/index.html'});
 await p.waitForFunction(()=>globalThis.GH?.ready&&document.querySelector('#online-map'),null,{timeout:90000});
 if(mobile)await p.evaluate(()=>GHInput.save({mode:'touch'}));
 await p.evaluate(()=>{GH.debug.gfx.setQuality('low');const hud=GH.debug.ctx.hud, end=hud.matchEnd;hud.matchEnd=function(...args){qa.end++;return end.apply(this,args);};});
 return p;
}
const room=p=>p.evaluate(()=>qa.events.findLast(e=>e.type==='room'));
const profile=p=>p.evaluate(()=>GHProgress.readProfile());
const hall=async p=>{await p.evaluate(()=>GH.debug.ctx.hud.menus._act('online'));await p.waitForFunction(()=>GH.debug.ctx.hud.menus.page==='online');};
const live=async p=>p.waitForFunction(()=>GH.G.state==='playing'&&GH.debug.match.state==='live'&&document.querySelector('#match-loading').hidden,null,{timeout:60000});
const leave=async p=>{await p.evaluate(()=>GH.debug.ctx.hud.menus._act('online-leave'));await p.waitForFunction(()=>!document.body.classList.contains('online-session'));};
const control=async value=>{const r=await fetch('http://127.0.0.1:18096/control',{method:'POST',body:JSON.stringify(value)});assert.equal(r.status,200,await r.clone().text());return r.json();};
async function create(p,map) {await hall(p);await p.locator('#online-map [data-map="'+map+'"]').click();await p.locator('#online-create').click();await p.waitForFunction(()=>!document.querySelector('#online-room').hidden&&!document.querySelector('#online-next').disabled,null,{timeout:30000});return room(p);}
async function join(p,id) {await hall(p);await p.locator('#online-list [data-act="online-room:'+id+'"]').click({timeout:20000});await p.waitForFunction(id=>qa.events.findLast(e=>e.type==='room')?.room===id,id,{timeout:30000});}
try {
 const host=await open('A'),guest=await open('B',true);
 for(const map of ['hotel','sublevel-07','shipment']){
  const r=await create(host,map);assert.equal(r.phase,'lobby');assert.equal(r.players.length,10);
  assert.equal(await host.evaluate(()=>GH.G.state),'menu');
  await join(guest,r.room);
  await guest.evaluate(()=>qa.net.send({type:'start'}));await guest.waitForTimeout(150);assert.equal((await room(host)).phase,'lobby');
  const before=await profile(host);
  await host.locator('#online-next').click();await Promise.all([live(host),live(guest)]);
  const visual=await host.evaluate(()=>({weapon:GH.debug.ctx.vm.id, meshes:GH.debug.gfx.renderer.info.render.triangles,state:GH.G.state,page:GH.debug.ctx.hud.menus.page}));
  assert.ok(visual.meshes>100);assert.equal(visual.state,'playing');
  await host.screenshot({path:'.local/integration/'+map+'.png'});
  await control({Room:r.room,Action:'end'});
  await host.waitForFunction(()=>GH.G.state==='over'&&GH.debug.ctx.hud.menus.page==='end',null,{timeout:15000});
  await guest.waitForFunction(()=>GH.debug.ctx.hud.menus.page==='end',null,{timeout:15000});
  const after=await profile(host);assert.equal(after.matches,before.matches+1);
  const endCount=await host.evaluate(()=>qa.end);await host.waitForTimeout(300);assert.equal(await host.evaluate(()=>qa.end),endCount);
  report.maps.push({map,visual,matches:after.matches});
  await leave(guest);await leave(host);
 }
 for(const map of ['sublevel-07-defusal','dust2']){
  const r=await create(host,map);assert.equal(r.modeId,'defusal');const before=await profile(host);
  await host.locator('#online-next').click();await live(host);
  await join(guest,r.room);
  await guest.waitForFunction(()=>GH.G.state==='playing',null,{timeout:30000});
  assert.equal(await guest.evaluate(()=>GH.debug.player.alive),false,'late join must wait for next round');
  await control({Room:r.room,Action:'timeout'});
  await host.waitForFunction(()=>qa.events.findLast(e=>e.type==='room')?.round===2,null,{timeout:10000});
  await Promise.all([live(host),live(guest)]);
  const aid=await host.evaluate(()=>qa.net.id),bid=await guest.evaluate(()=>qa.net.id);
  await control({Room:r.room,Action:'site'});
  await host.waitForFunction(()=>!document.querySelector('.ghd-action').hidden,null,{timeout:5000});
  await host.evaluate(()=>GHInput.keyBindings.assign('interact',0,'KeyL',{replace:true}));
  await host.keyboard.press('KeyL');
  await host.waitForFunction(()=>qa.events.findLast(e=>e.type==='room')?.modeState?.action==='plant',null,{timeout:3000});
  await host.keyboard.press('KeyL');
  await host.waitForFunction(()=>!qa.events.findLast(e=>e.type==='room')?.modeState?.action,null,{timeout:3000});
  await host.keyboard.press('KeyL');
  await host.waitForFunction(()=>qa.events.findLast(e=>e.type==='room')?.modeState?.planted,null,{timeout:7000});
  await guest.waitForFunction(()=>!document.querySelector('.ghd-action').hidden,null,{timeout:3000});
  await guest.bringToFront();await guest.evaluate(()=>GH.debug.ctx.hud.menus._act('online-drag'));await live(guest);
  await guest.locator('.ghd-action').tap();
  await host.waitForFunction(()=>qa.events.findLast(e=>e.type==='room')?.modeState?.lastLabel==='C4 已拆除',null,{timeout:9000});
  assert.equal(await host.evaluate(()=>GH.debug.ctx.hud.menus.page==='end'),false);
  assert.equal((await profile(host)).matches,before.matches);
  await host.screenshot({path:'.local/integration/'+map+'.png'});
  await host.waitForFunction(()=>qa.events.findLast(e=>e.type==='room')?.round===3,null,{timeout:7000});await live(host);
  await control({Room:r.room,Action:'end'});
  await host.waitForFunction(()=>GH.G.state==='over'&&GH.debug.ctx.hud.menus.page==='end',null,{timeout:10000});
  assert.equal((await profile(host)).matches,before.matches+1);
  await guest.waitForFunction(()=>GH.debug.ctx.hud.menus.page==='end',null,{timeout:10000});
  report.maps.push({map,plantCancel:true,reboundInteract:true,touchDefuse:true,lateJoinWait:true,resultsOnce:true});
  await leave(guest);await leave(host);
 }
 await host.evaluate(()=>GH.debug.ctx.hud.menus._act('training'));
 await host.waitForFunction(()=>document.querySelectorAll('#training-map [data-map]').length===3);
 report.checks.push('3 TDM maps; 2 defusal maps; no training-only regression','host-only start and first-person deployment','late join waits, per-round intermission, plant/cancel/defuse via remapped keyboard and touch','one final match award, no intermediate award','real Go server mixed browser transport');
 assert.deepEqual(report.errors,[]);report.ok=true;
} catch(e){report.failure=String(e);for(const p of pages){report.diagnostics??=[];report.diagnostics.push(await p.evaluate(()=>({state:GH?.G.state,page:GH?.debug.ctx.hud.menus.page,events:qa.events.slice(-4).map(({resume,...event})=>event)})).catch(String));}throw e;}
finally{await fs.writeFile('.local/integration/flows.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report));
