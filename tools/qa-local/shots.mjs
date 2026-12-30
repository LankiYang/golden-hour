// Local QA only: synthetic identities and isolated Toy cloud; no production SDK writes.
import { configureGraphics, readRoomDiagnostics, startRoom } from './browser.mjs';
const { chromium, webkit } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
const browser = await chromium.launch({headless:true, ...(process.env.GH_CHROME_PATH ? {executablePath:process.env.GH_CHROME_PATH} : {}), args:['--host-resolver-rules=MAP www.bilibilitoy.com 127.0.0.1','--ignore-certificate-errors','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
const base='http://127.0.0.1:18095';
const errors=[];
const pages=[];
async function open(label, rtc){
 const page=await browser.newPage({viewport:{width:900,height:520},ignoreHTTPSErrors:true});
 pages.push(page);
 page.on('pageerror', e=>errors.push(e.message));
 await page.addInitScript(configureGraphics);
 await page.addInitScript(({label,rtc})=>{
  Object.defineProperty(document,'referrer',{get:()=> 'https://www.bilibili.com/toy/golden-hour/index.html'}); window.toy={isSupport:async()=>true,getUserProfile:async()=>({nickname:label,toyOpenId:'toid_v1_k01_'+label.repeat(44)}),getCloudStorage:async()=>({}),setCloudStorage:async()=>{},getMyRank:async()=>({ranked:false})};
  const q=window.hitQA={events:[], bodies:[], anim:[], seenState:0, lost:0, loss:false};
  const dispatch=EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent=function(event){
   if(event.type==='event'&&event.detail?.type&&(!q.net||q.net===this)){q.net=this;q.events.push({...event.detail, observed:performance.now()});}
   return dispatch.call(this,event);
  };
  if(rtc){
   const create=RTCPeerConnection.prototype.createDataChannel;
   RTCPeerConnection.prototype.createDataChannel=function(...args){
    const channel=create.apply(this,args);
    if(args[0]==='state'){
     const add=channel.addEventListener.bind(channel);
     channel.addEventListener=(type,listener,options)=>add(type,type==='message'?function(event){
      if(!q.loss) return listener.call(this,event);
      if(++q.seenState%5===0){q.lost++;return;}
      setTimeout(()=>listener.call(this,event),60);
     }:listener,options);
    }
    return channel;
   };
  }
 },{label,rtc});
 await page.goto(base+(rtc?'/?transport=webrtc':'/'),{waitUntil:'domcontentloaded',referer:'https://www.bilibili.com/toy/golden-hour/index.html'});
 await page.waitForFunction(()=>window.GH?.ready&&document.querySelector('#online-map'),null,{timeout:65000});
 await page.evaluate(()=>{
  GH.debug.gfx.setQuality('low');
  for(const key of ['hmBody','hmHead','hmKill']){
   const anim=GH.debug.ctx.hud.a[key], el=anim.effect.target, play=anim.play;
   anim.play=function(){hitQA.anim.push({id:el.id, at:performance.now(), visible:el.checkVisibility()});return play.call(anim);};
  }
  const fx=GH.debug.ctx.fx, body=fx.bodyHit;
  fx.bodyHit=function(point,...rest){hitQA.bodies.push({pos:point.toArray(), at:performance.now()});return body.call(fx,point,...rest);};
 });
 return page;
}
async function hall(page){
 await page.evaluate(()=>GH.debug.ctx.hud.menus._act('online'));
 await page.waitForFunction(()=>GH.debug.ctx.hud.menus.page==='online');
}
async function live(page){
 await page.waitForFunction(()=>GH.G.state==='playing'&&GH.debug.match.state==='live'&&document.querySelector('#match-loading').hidden,null,{timeout:90000});
}
const getRoom=page=>page.evaluate(()=>hitQA.events.findLast(e=>e.type==='room'));
const control=async body=>{
 const res=await fetch('http://127.0.0.1:18096/control',{method:'POST',body:JSON.stringify(body)});
 assert.equal(res.status,200,await res.clone().text());
 return res.json();
};
try {
 const map = process.env.SINGLE_MAP || 'hotel';
 const catalog = await fetch(base+'/api/catalog').then(response => response.json());
 assert.ok(catalog.maps.some(entry => entry.id === map && entry.modes.includes('tdm')), 'Unknown TDM map: ' + map);
 console.log('testing TDM', map);
 const host=await open('A',false), guest=await open('B',true);
 await hall(host); await host.locator('#online-map [data-map="'+map+'"]').click(); await host.locator('#online-create').click();
 await startRoom(host); await live(host);
 const { room, mapId, modeId } = await getRoom(host);
 assert.equal(mapId,map);assert.equal(modeId,'tdm');
 assert.equal(await host.evaluate(()=>GH.debug.network.transport),'webtransport');
 console.log('verified WebTransport host in live match');
 await hall(guest);
 await guest.locator(`#online-list button[data-act="online-room:${room}"][data-joinable="true"]`).click({timeout:25000});
 await live(guest);
 assert.equal((await getRoom(guest)).room,room);
 assert.equal(await guest.evaluate(()=>GH.debug.network.transport),'webrtc');
 console.log('verified WebRTC guest in the same match');
 const [aid,bid]=await Promise.all([host.evaluate(()=>hitQA.net.id),guest.evaluate(()=>hitQA.net.id)]);
 const spots=await control({Room:room,Host:aid,Guest:bid,Ammo:20,Weapon:0});
 await host.evaluate(({target})=>{
   const {player,input,ctx}=GH.debug;
   // Keep native arsenal timing and cooldowns. Only fix aim at the
   // stationary second player and keep the browser's trigger held.
   hitQA.sent=0;hitQA.snapshots=0;hitQA.dropped=0;
   const oldDispatch=hitQA.net.dispatchEvent;
   hitQA.net.dispatchEvent=function(event){
     if(event.type==='snapshot'&&++hitQA.snapshots%4===0){hitQA.dropped++;return true;}
     return oldDispatch.call(this,event);
   };
   const original=hitQA.net.send;
   hitQA.net.send=function(command){
     if(command.type!=='shot')return original.call(this,command);
     assertLocal(command.shotSeq>0,'shot acknowledgements not negotiated');
     const aim=new GH.three.Vector3(target.X,target.Y+1.15,target.Z).sub(player.eye).normalize();
     command={...command,yaw:Math.atan2(-aim.x,-aim.z),pitch:Math.asin(aim.y)};
     hitQA.sent++;
     if(hitQA.sent%2===1)return new Promise((resolve,reject)=>setTimeout(()=>original.call(this,command).then(resolve,reject),32));
     return original.call(this,command);
   };
   function assertLocal(value, message){if(!value)throw Error(message);}
   const held=input.held;
   input.held=function(key){
     if(key==='Mouse0')return hitQA.fire;
     return held.call(this,key);
   };
 },{target:spots.guest});
 await host.waitForFunction(()=>GH.debug.ctx.arsenal.slot.ammo===20&&GH.debug.ctx.arsenal.state==='ready');
 await host.evaluate(()=>{
   hitQA.anim.length=0;hitQA.bodies.length=0;hitQA.damageStart=performance.now();
   hitQA.fire=true;
 });
 const result=await host.waitForFunction(({aid,bid})=>{
   const {arsenal}=GH.debug.ctx;
   const hits=hitQA.events.filter(e=>e.observed>=hitQA.damageStart&&e.type==='damage'&&e.attacker===aid&&e.id===bid);
   if(arsenal.state!=='reload')return null;
   hitQA.fire=false;
   // The local magazine can reach zero before the final reliable hit arrives.
   if(hits.length<20)return null;
   return {sent:hitQA.sent,hits:hits.length,dropped:hitQA.dropped,ammo:arsenal.slot.ammo,transport:GH.debug.network.transport};
 },{aid,bid},{timeout:45000}).then(handle=>handle.jsonValue());
 const feedback=await host.evaluate(()=>({markers:hitQA.anim.filter(a=>a.visible).length,impacts:hitQA.bodies.length}));
 assert.equal(feedback.markers,result.hits);
 assert.equal(feedback.impacts,result.hits);
 console.log(JSON.stringify({...result,...feedback}));
 assert.equal(result.sent,20);assert.equal(result.hits,20);assert.ok(result.dropped>0);assert.equal(result.ammo,0);
 await host.waitForFunction(()=>GH.debug.ctx.arsenal.state==='ready'&&GH.debug.ctx.arsenal.slot.ammo===30,null,{timeout:6000});
 await host.evaluate(()=>{hitQA.fire=true;const net=hitQA.net, send=net.send;net.send=function(e){const p=send.call(this,e);if(e.type==='shot')hitQA.fire=false;return p;};});
 await host.waitForFunction(({aid,bid})=>hitQA.events.filter(e=>e.observed>=hitQA.damageStart&&e.type==='damage'&&e.attacker===aid&&e.id===bid).length===21&&GH.debug.ctx.arsenal.slot.ammo===29,{aid,bid},{timeout:4000});
 assert.equal(await host.evaluate(()=>hitQA.sent),21);
 await host.evaluate(()=>{
  const net=hitQA.net, dispatch=net.dispatchEvent;
  net.dispatchEvent=function(e){
   if(e.type==='snapshot'&&hitQA.holdSnapshots)return true;
   return dispatch.call(this,e);
  };
  hitQA.holdSnapshots=true;
  hitQA.fire=true;
 });
 await host.waitForFunction(({aid,bid})=>hitQA.events.filter(e=>e.observed>=hitQA.damageStart&&e.type==='damage'&&e.attacker===aid&&e.id===bid).length===22,{aid,bid},{timeout:5000});
 await host.evaluate(()=>{
  hitQA.oldGeneration=hitQA.net.generation;
  hitQA.net.transport.close();
 });
 await host.waitForFunction(()=>hitQA.net.generation>hitQA.oldGeneration&&hitQA.events.filter(e=>e.type==='welcome').length===2,null,{timeout:12000});
 assert.equal(await host.evaluate(()=>hitQA.net.id),aid);
 await host.evaluate(()=>{hitQA.net.addEventListener('snapshot',({detail})=>{hitQA.resumedSnapshot=detail.players.find(p=>p.id===hitQA.net.id);},{once:true});hitQA.holdSnapshots=false;});
 await host.waitForFunction(()=>hitQA.resumedSnapshot,null,{timeout:5000});
 await host.waitForFunction(()=>hitQA.resumedSnapshot.shotAck===0&&GH.debug.ctx.arsenal.slot.ammo===hitQA.resumedSnapshot.ammo,null,{timeout:5000});
 await host.evaluate(()=>GH.debug.ctx.hud.menus._act('online-drag'));
 await live(host);
 await control({Room:room,Host:aid,Guest:bid,Ammo:28,Weapon:0});
 await host.waitForFunction(()=>GH.debug.ctx.arsenal.slot.ammo===28,null,{timeout:5000});
 await host.waitForTimeout(300);
 await host.evaluate(()=>{hitQA.damageStart=performance.now();hitQA.fire=true;});
 await host.waitForFunction(({aid,bid})=>hitQA.events.filter(e=>e.observed>=hitQA.damageStart&&e.type==='damage'&&e.attacker===aid&&e.id===bid).length===1&&GH.debug.ctx.arsenal.slot.ammo===27,{aid,bid},{timeout:5000});
 assert.equal(await host.evaluate(()=>hitQA.sent),23);
 assert.equal(await host.evaluate(()=>hitQA.anim.filter(a=>a.visible).length),23);
 console.log(JSON.stringify({resumedSamePlayer:true,firstShotAfterReconnect:'confirmed',remaining:27}));
 for(const page of [host,guest]){
  await page.evaluate(()=>GH.debug.ctx.hud.menus._act('online-leave'));
  await page.waitForFunction(()=>!document.body.classList.contains('online-session'));
 }
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({firstShotAfterReload:'confirmed',remaining:29}));
} catch (error) {
 console.error(error);
 for (const page of pages) {
  const shots = await page.evaluate(() => ({sent:hitQA.sent,state:GH.debug.ctx.arsenal.state})).catch(String);
  console.error({ ...await readRoomDiagnostics(page), shots });
 }
 if(errors.length)console.error(errors);
 process.exitCode=1;
} finally { await browser.close(); }
