// Local QA only: synthetic identities and isolated Toy cloud; no production SDK writes.
import { waitForMenu, configureGraphics, readRoomDiagnostics, startRoom } from './browser.mjs';
import { loadTrainingCatalog } from '../../client/maps/training-catalog.js';
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
// GH_QA_ONLINE=standalone opts both clients into the local actor + weapon
// preview. Keep this run's screenshots separate from the default TDM suite.
const preview = process.env.GH_QA_ONLINE === 'standalone';
const out = preview ? '.local/p5-viewcheck/flows-' + Date.now() : '.local/integration';
if (preview) {
 await fs.mkdir(out, { recursive: true });
 console.log('Local WebRTC preview', out);
}
const browser = await chromium.launch({
 headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
 args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ...(preview ? ['--disable-background-networking', '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
   '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] : ['--ignore-certificate-errors'])],
});
const base='http://127.0.0.1:18095';
const report={errors:[],checks:[],maps:[],cloud:'isolated SDK simulation; no live cloud touched'};
if (preview) report.blocked = [];
const save = () => fs.writeFile(out + '/flows.json', JSON.stringify(report, null, 2));
const localOnly = preview ? { redirect: 'error' } : {};
const pages=[];const clouds=new Map();
const software = process.env.GH_QA_SOFTWARE_GL === '1';
async function open(label,mobile=false) {
 const viewport = software
  ? (mobile ? {width:740,height:380} : {width:880,height:520})
  : (mobile ? {width:844,height:390} : {width:1280,height:720});
 const p=await browser.newPage({ignoreHTTPSErrors:!preview,viewport,deviceScaleFactor: software ? .75 : 1,
  isMobile:mobile,hasTouch:mobile,serviceWorkers: preview ? 'block' : 'allow'});pages.push(p);
 if (preview) {
  await p.context().route('**/*', route => {
   const origin = new URL(route.request().url()).origin;
   if (origin === base) return route.continue();
   report.blocked.push(origin);
   return route.abort();
  });
  await p.context().routeWebSocket('**/*', socket => {
   report.blocked.push(new URL(socket.url()).origin);
   return socket.close();
  });
  await p.addInitScript(() => {
   window.WebTransport = undefined;
   window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(config) {
     if (config?.iceServers?.length) throw Error('Only direct local WebRTC is allowed');
     super(config);
    }
   };
  });
  p.on('console', message => {
   if (/WebGL: INVALID|THREE\.WebGLProgram: Shader Error/.test(message.text()))
    report.errors.push(message.text().slice(0, 400));
  });
 }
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
 const url = base + (preview ? '/?online=standalone&transport=webrtc' : mobile ? '/?transport=webrtc' : '/');
 await p.goto(url, preview ? {} : {referer:'https://www.bilibili.com/toy/golden-hour/index.html'});
 if (preview) assert.equal(p.url(), url);
 await waitForMenu(p);
 if(mobile)await p.evaluate(()=>GHInput.save({mode:'touch'}));
 await p.evaluate(()=>{GH.debug.gfx.setQuality('low');const hud=GH.debug.ctx.hud, end=hud.matchEnd;hud.matchEnd=function(...args){qa.end++;return end.apply(this,args);};});
 return p;
}
const room=p=>p.evaluate(()=>qa.events.findLast(e=>e.type==='room'));
const profile=p=>p.evaluate(()=>GHProgress.readProfile());
async function hall(p) {
 await p.evaluate(preview => {
  if (preview) qa.events = [];
  GH.debug.ctx.hud.menus._act('online');
 }, preview);
 await p.waitForFunction(()=>GH.debug.ctx.hud.menus.page==='online');
}
const live=async p=>p.waitForFunction(()=>GH.G.state==='playing'&&GH.debug.match.state==='live'&&document.querySelector('#match-loading').hidden,null,{timeout:60000});
async function leave(p) {
 await p.evaluate(()=>GH.debug.ctx.hud.menus._act('online-leave'));
 await p.waitForFunction(()=>!document.body.classList.contains('online-session'));
 if (!preview) return;
 await p.waitForFunction(() => GH.debug.ctx.hud.menus.page === 'main');
 assert.deepEqual(await p.evaluate(() => {
  const room = document.querySelector('#online-room'), { gfx } = GH.debug;
  return [room.actorStats(), room.weaponStats(), gfx.scene.getObjectByName('online-actors') != null,
   gfx.vmPass.scene === gfx.vmScene, gfx.vmPass.camera === gfx.vmCamera,
   document.querySelectorAll('.gh-online-optic, #gh-hardpoint').length];
 }), [null, null, false, true, true, 0]);
}
const control=async value=>{const r=await fetch('http://127.0.0.1:18096/control',{...localOnly,method:'POST',body:JSON.stringify(value)});assert.equal(r.status,200,await r.clone().text());return r.json();};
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
async function create(p, map, mode) {
 await hall(p);
 await p.locator('#online-map [data-map="' + map + '"]').click();
 if (preview) await p.locator('#online-mode-tabs [data-value="' + mode + '"]').click();
 await p.locator('#online-create').click();
 await p.waitForFunction(()=>!document.querySelector('#online-room').hidden&&!document.querySelector('#online-next').disabled,null,{timeout:90000});
 return room(p);
}
async function join(p,id) {
 await hall(p);
 await p.locator('#online-list [data-act="online-room:'+id+'"]').click({timeout:90000});
 // The room event precedes scene preparation. Wait for a usable guest
 // before testing the start permission and the synchronized deployment.
 await p.waitForFunction(id=>qa.events.findLast(e=>e.type==='room')?.room===id &&
  !document.querySelector('#online-room').hidden && document.querySelector('#match-loading').hidden,id,{timeout:90000});
}
// Capture both views in the same frame while alive. A native fallback can
// still draw thousands of triangles, so explicitly inspect both render paths.
async function checkPresentation(page, roster, mode) {
 const view = await page.waitForFunction(hardpoint => {
  const root = document.querySelector('#online-room');
  const actors = root.actorStats(), weapon = root.weaponStats();
  const { gfx, ctx, player, network } = GH.debug;
  if (!actors || actors.frames < 2 || actors.actors.length !== 9 || !player.alive ||
      !weapon?.active || weapon.frames < 2 || ctx.arsenal.state !== 'ready') return;
  const hill = document.querySelector('#gh-hardpoint');
  if (hardpoint && !hill?.checkVisibility()) return;
  return {
   id: qa.net.id, team: player.team, transport: network.transport, actors, weapon,
   activeSlot: ctx.arsenal.slot.def.id, hill: !!hill?.checkVisibility(),
   layers: gfx.scene.children.filter(n => n.name === 'online-actors').length,
   independent: gfx.vmPass.enabled && gfx.vmPass.scene !== gfx.vmScene && gfx.vmPass.camera !== gfx.vmCamera,
   hands: ['support-hand','trigger-hand'].every(k => gfx.vmPass.scene.getObjectByName(k)?.isMesh),
  };
 }, mode === 'hardpoint', { timeout: 30000, polling: 75 }).then(handle => handle.jsonValue());
 assert.equal(view.transport, 'webrtc');
 assert.ok(view.independent && view.hands && view.layers === 1);
 assert.equal(view.hill, mode === 'hardpoint');
 assert.equal(view.weapon.id, view.activeSlot);
 assert.deepEqual([view.weapon.failed, view.weapon.pending, view.actors.disposed, view.actors.failed], [false, false, false, []]);
 assert.equal(view.team, roster.find(p => p.id === view.id).team);
 const remotes = roster.filter(p => p.id !== view.id);
 assert.deepEqual(view.actors.actors.map(a => a.id).sort(), remotes.map(p => p.id).sort());
 for (const actor of view.actors.actors) {
  assert.equal(actor.team, remotes.find(p => p.id === actor.id).team);
  assert.equal(actor.palette, Number(actor.team !== view.team));
  if (actor.alive) assert.ok(actor.visible && actor.weapon === actor.requestedWeapon);
 }
 return view;
}

// A kill grants personal points in Hardpoint. Team points require exclusive
// hill control, so observe the first scoring room event on both clients.
async function hillScore(page) {
 return page.waitForFunction(() => {
  const event = qa.events.find(e => e.type === 'room' && e.phase === 'live' &&
   e.modeId === 'hardpoint' && e.modeState.owner >= 0 && !e.modeState.contested &&
   e.scores[e.modeState.owner] > 0);
  if (event) return { hill: event.modeState.hillName, owner: event.modeState.owner, scores: event.scores };
 }, null, { timeout: 90000, polling: 250 }).then(handle => handle.jsonValue());
}

try {
 const [online, training] = await Promise.all([
  fetch(base+'/api/catalog', localOnly).then(response => response.json()),
  loadTrainingCatalog(url => fetch(new URL('/assets/maps/' + url.pathname.split('/assets/maps/').at(-1), base), localOnly)),
 ]);
 const tdmMaps = online.maps.filter(map=>map.modes.includes('tdm')).map(map=>map.id);
 assert.ok(tdmMaps.includes('hotel'));
 const selected = process.env.SINGLE_MAP || process.env.TDM_MAPS;
 const tested = selected ? selected.split(',').map(id => id.trim()) : tdmMaps;
 for (const id of tested) assert.ok(tdmMaps.includes(id), 'Unknown TDM map: ' + id);
 report.scope = { catalog: tdmMaps, tested, software };
 const matches = tested.map(map => ({ map, mode: 'tdm' }));
 if (preview) {
  const hardpoint = online.maps.filter(m => m.modes.includes('hardpoint')).map(m => m.id);
  assert.ok(hardpoint.includes('hotel'));
  report.scope.hardpoint = hardpoint;
  matches.push(...hardpoint.filter(map => !selected || tested.includes(map)).map(map => ({ map, mode: 'hardpoint' })));
  report.scope.matches = matches;
 }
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
 for (const { map, mode } of matches) {
  console.log('opening', mode.toUpperCase(), map);
  if (preview) report.current = { map, mode };
  const r=await create(host,map,mode);assert.equal(r.phase,'lobby');assert.equal(r.players.length,10);
  assert.equal(r.mapId,map);assert.equal(r.modeId,mode);
  assert.equal(await host.evaluate(()=>GH.G.state),'menu');
  await join(guest,r.room);
  await guest.evaluate(()=>qa.net.send({type:'start'}));await guest.waitForTimeout(150);assert.equal((await room(host)).phase,'lobby');
  const before=await profile(host);
  const endBefore = preview && await Promise.all(pages.map(p => p.evaluate(() => qa.end)));
  await startRoom(host);await Promise.all([live(host),live(guest)]);
  console.log('both clients live',map);
  const roster=(await room(host)).players;
  assert.equal(roster.filter(p=>p.bot).length,8);
  for (const team of [0,1]) assert.equal(roster.filter(p=>p.team===team).length,5);
  const evidence = {};
  if (preview) {
   evidence.mode = mode;
   evidence.scene = r.clientScene;
   evidence.views = await Promise.all(pages.map(page => checkPresentation(page, roster, mode)));
   const [a, b] = evidence.views;
   assert.equal(a.id, r.host);
   assert.notEqual(a.id, b.id);
   assert.notEqual(a.team, b.team);
  }
  // Check an actual bot kill on both clients before fast-forwarding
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
  if (mode === 'tdm') assert.ok(kill.scores[side(kill.killer)]>0);
  else {
   const [a, b] = await Promise.all(pages.map(hillScore));
   assert.deepEqual(a, b);
   evidence.hillScore = a;
  }
  await checkScenes(r.clientScene === 'hotel');
  const visual=await host.evaluate(()=>({weapon:GH.debug.ctx.vm.id, meshes:GH.debug.gfx.renderer.info.render.triangles,state:GH.G.state,page:GH.debug.ctx.hud.menus.page}));
  assert.ok(visual.meshes>100);assert.equal(visual.state,'playing');
  if (process.env.GH_QA_SKIP_SCREENSHOTS !== '1')
   await host.screenshot({path:out+'/'+(preview ? mode+'-' : '')+map+'.png',timeout:60000});
  await control({Room:r.room,Action:'end'});
  // On software WebGL the final rendered frame can take longer than 15 s.
  await Promise.all([host,guest].map(page => page.waitForFunction(
   ()=>GH.G.state==='over'&&GH.debug.ctx.hud.menus.page==='end',null,{timeout:45000})));
  await host.waitForFunction(matches=>GHProgress.readProfile().matches>matches,before.matches);
  const after=await profile(host);assert.equal(after.matches,before.matches+1);
  const endCount=await host.evaluate(()=>qa.end);await host.waitForTimeout(300);assert.equal(await host.evaluate(()=>qa.end),endCount);
  const transports = await Promise.all([host,guest].map(page=>page.evaluate(()=>GH.debug.network.transport)));
  if (preview) {
   assert.deepEqual(transports, ['webrtc', 'webrtc']);
   const ends = await Promise.all(pages.map(p => p.evaluate(() => qa.end)));
   assert.deepEqual(ends, endBefore.map(n => n + 1));
   evidence.ends = ends;
  }
  report.maps.push({map,visual,botKill:{weapon:kill.weapon,scores:kill.scores},matches:after.matches,transports,...evidence});
  await leave(guest);await leave(host);
  await checkScenes(false);
  if (preview) { delete report.current; await save(); }
  console.log('verified', mode.toUpperCase(), map);
 }
 await host.evaluate(()=>GH.debug.ctx.hud.menus._act('training'));
 await host.waitForFunction(maps=>
  maps.every(id=>document.querySelector('#training-map [data-map="'+id+'"]')),
  training.maps.map(map=>map.id));
 report.checks.push('lazy hotel boot and correct hotel activity on both clients',
  selected ? (preview ? 'Preview maps: ' : 'TDM: ')+selected+' only, full training menu' : 'TDM and training maps from the active catalogs',
  'host-only start and first-person deployment','one final match award, no intermediate award','two browser clients on the local Go server');
 if (preview) {
  report.checks.push('WebRTC on both clients, active remote actors and independent first-person scene, native passes restored on leave');
  if (matches.some(m => m.mode === 'hardpoint')) report.checks.push('Hardpoint objective HUD and identical first hill score on both clients');
  assert.deepEqual(report.blocked, []);
 }
 assert.deepEqual(report.errors,[]);report.ok=true;
} catch(error) {
 report.failure=String(error);
 report.diagnostics=await Promise.all(pages.map(readRoomDiagnostics));
 if (preview) {
  report.failure = error.stack;
  report.views = await Promise.all(pages.map(p => p.evaluate(() => {
   const room = document.querySelector('#online-room');
   return { actors: room?.actorStats?.(), weapon: room?.weaponStats?.(), ends: qa.end,
    current: qa.events.findLast(e => e.type === 'room')?.modeState };
  }).catch(String)));
 }
 throw error;
}
finally{try { await save(); } finally { await browser.close(); }}
if (preview) console.log('PASS', report.maps.length, 'matches', out + '/flows.json');
else console.log(JSON.stringify(report));
