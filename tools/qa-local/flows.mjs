// Local QA only: synthetic identities and isolated Toy cloud; no production SDK writes.
import { configureGraphics, readRoomDiagnostics, startRoom } from './browser.mjs';
import { loadTrainingCatalog } from '../../client/maps/training-catalog.js';
const { chromium, webkit } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser = await chromium.launch({headless:true, ...(process.env.GH_CHROME_PATH ? {executablePath:process.env.GH_CHROME_PATH} : {}),args:['--ignore-certificate-errors','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
const base='http://127.0.0.1:18095';
const report={errors:[],checks:[],maps:[],cloud:'isolated SDK simulation; no live cloud touched'};
const pages=[];const clouds=new Map();
const software = process.env.GH_QA_SOFTWARE_GL === '1';
async function open(label,mobile=false) {
 const viewport = software
  ? (mobile ? {width:740,height:380} : {width:880,height:520})
  : (mobile ? {width:844,height:390} : {width:1280,height:720});
 const p=await browser.newPage({ignoreHTTPSErrors:true,viewport,deviceScaleFactor: software ? .75 : 1,isMobile:mobile,hasTouch:mobile});pages.push(p);
 clouds.set(label,{});
 await p.exposeBinding('__cloud',(_,method,value)=>{if(method==='read')return structuredClone(clouds.get(label));Object.assign(clouds.get(label),value);});
 await p.addInitScript(configureGraphics);
 // Two software WebGL clients can saturate the same CPU. Pace gameplay
 // frames only in this optional flow test. Leave menus and network timers alone.
 if (software) await p.addInitScript(() => {
  const schedule = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => schedule(time => {
   if (window.GH?.G?.state === 'playing') setTimeout(() => callback(performance.now()), 800);
   else callback(time);
  });
 });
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
async function checkHotel(page, active) {
 const state = await page.evaluate(() => {
  const { hotel, physics } = GH.debug;
  // The menu starts empty. After one hotel match the static CPU data can
  // remain cached, but no other scene should run its updates or simulate props.
  return { updates: hotel.update.length > 0, props: physics.props.length > 0,
    pool: Number.isFinite(hotel.pool.water) };
 });
 assert.deepEqual(state, { updates: active, props: active, pool: active });
}
async function create(p,map) {await hall(p);await p.locator('#online-map [data-map="'+map+'"]').click();await p.locator('#online-create').click();await p.waitForFunction(()=>!document.querySelector('#online-room').hidden&&!document.querySelector('#online-next').disabled,null,{timeout:90000});return room(p);}
async function join(p,id) {
 await hall(p);
 await p.locator('#online-list [data-act="online-room:'+id+'"]').click({timeout:90000});
 // The room event precedes scene preparation. Wait for a usable guest
 // before testing the start permission and the synchronized deployment.
 await p.waitForFunction(id=>qa.events.findLast(e=>e.type==='room')?.room===id &&
  !document.querySelector('#online-room').hidden && document.querySelector('#match-loading').hidden,id,{timeout:90000});
}
try {
 const [online, training] = await Promise.all([
  fetch(base+'/api/catalog').then(response => response.json()),
  loadTrainingCatalog(url => fetch(new URL('/assets/maps/' + url.pathname.split('/assets/maps/').at(-1), base))),
 ]);
 const tdmMaps = online.maps.filter(map=>map.modes.includes('tdm')).map(map=>map.id);
 assert.ok(tdmMaps.includes('hotel'));
 const selected = process.env.SINGLE_MAP || process.env.TDM_MAPS;
 const tested = selected ? selected.split(',').map(id => id.trim()) : tdmMaps;
 for (const id of tested) assert.ok(tdmMaps.includes(id), 'Unknown TDM map: ' + id);
 report.scope = { catalog: tdmMaps, tested, software };
 const host=await open('A'),guest=await open('B',true);
 for (const p of [host,guest]) {
  const cold = await p.evaluate(() => ({
   hotel: !!GH.debug.hotel.staticRoot, collisions: GH.debug.world.cols.length,
   assets: performance.getEntriesByType('resource').filter(r => /\/maps\/hotel\/[^/]+\/(world.json|scene.glb)/.test(r.name)).length,
  }));
  assert.deepEqual(cold,{hotel:false,collisions:0,assets:0});
 }
 const checkScenes = active => Promise.all([host, guest].map(page => checkHotel(page, active)));
 await checkScenes(false);
 for(const map of report.scope.tested){
  console.log('opening TDM',map);
  const r=await create(host,map);assert.equal(r.phase,'lobby');assert.equal(r.players.length,10);
  assert.equal(r.mapId,map);assert.equal(r.modeId,'tdm');
  assert.equal(await host.evaluate(()=>GH.G.state),'menu');
  await join(guest,r.room);
  await guest.evaluate(()=>qa.net.send({type:'start'}));await guest.waitForTimeout(150);assert.equal((await room(host)).phase,'lobby');
  const before=await profile(host);
  await startRoom(host);await Promise.all([live(host),live(guest)]);
  console.log('both clients live',map);
  const roster=(await room(host)).players;
  assert.equal(roster.filter(p=>p.bot).length,8);
  for (const team of [0,1]) assert.equal(roster.filter(p=>p.team===team).length,5);
  // Check an actual, scored bot kill on both clients before fast-forwarding
  // the scoreboard. IDs are unique across rooms on this server.
  const bots=roster.filter(p=>p.bot).map(p=>p.id);
  const kills=await Promise.all([host,guest].map(async page=>{
   const first=await page.waitForFunction(ids=>qa.events.find(e=>e.type==='kill'&&ids.includes(e.killer)),
    bots,{timeout:90000,polling:250});
   return first.jsonValue();
  }));
  const kill=kills[0];
  assert.equal(kill.killer,kills[1].killer);
  assert.equal(kill.victim,kills[1].victim);
  assert.deepEqual(kill.scores,kills[1].scores);
  const side=id=>roster.find(p=>p.id===id).team;
  assert.notEqual(side(kill.killer),side(kill.victim));
  assert.ok(kill.scores[side(kill.killer)]>0);
  await checkScenes(r.clientScene === 'hotel');
  const visual=await host.evaluate(()=>({weapon:GH.debug.ctx.vm.id, meshes:GH.debug.gfx.renderer.info.render.triangles,state:GH.G.state,page:GH.debug.ctx.hud.menus.page}));
  assert.ok(visual.meshes>100);assert.equal(visual.state,'playing');
  if (process.env.GH_QA_SKIP_SCREENSHOTS !== '1')
   await host.screenshot({path:'.local/integration/'+map+'.png',timeout:60000});
  await control({Room:r.room,Action:'end'});
  // On software WebGL the final rendered frame can take longer than 15 s.
  await Promise.all([host,guest].map(page => page.waitForFunction(
   ()=>GH.G.state==='over'&&GH.debug.ctx.hud.menus.page==='end',null,{timeout:45000})));
  await host.waitForFunction(matches=>GHProgress.readProfile().matches>matches,before.matches);
  const after=await profile(host);assert.equal(after.matches,before.matches+1);
  const endCount=await host.evaluate(()=>qa.end);await host.waitForTimeout(300);assert.equal(await host.evaluate(()=>qa.end),endCount);
  const transports = await Promise.all([host,guest].map(page=>page.evaluate(()=>GH.debug.network.transport)));
  report.maps.push({map,visual,botKill:{weapon:kill.weapon,scores:kill.scores},matches:after.matches,transports});
  await leave(guest);await leave(host);
  await checkScenes(false);
  console.log('verified TDM',map);
 }
 await host.evaluate(()=>GH.debug.ctx.hud.menus._act('training'));
 await host.waitForFunction(maps=>
  maps.every(id=>document.querySelector('#training-map [data-map="'+id+'"]')),
  training.maps.map(map=>map.id));
 report.checks.push('lazy hotel boot and correct hotel activity on both clients',
  selected ? 'TDM: '+selected+' only, full training menu' : 'TDM and training maps from the active catalogs',
  'host-only start and first-person deployment','one final match award, no intermediate award','two browser clients on the local Go server');
 assert.deepEqual(report.errors,[]);report.ok=true;
} catch(error) {
 report.failure=String(error);
 report.diagnostics=await Promise.all(pages.map(readRoomDiagnostics));
 throw error;
}
finally{await fs.writeFile('.local/integration/flows.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report));
