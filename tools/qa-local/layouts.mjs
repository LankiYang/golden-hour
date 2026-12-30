// Local QA only: synthetic identities and isolated Toy cloud; no production SDK writes.
import { configureGraphics } from './browser.mjs';
import { loadTrainingCatalog } from '../../client/maps/training-catalog.js';
const { chromium, webkit } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
import assert from'node:assert/strict';import fs from'node:fs';
const which=process.env.ENGINE||'chromium',root=process.cwd();
const browser=await(which==='webkit'?webkit.launch({headless:true}):chromium.launch({headless:true,...(process.env.GH_CHROME_PATH ? {executablePath:process.env.GH_CHROME_PATH} : {})}));
const report={engine:which,cases:[],errors:[]};
const allSizes=which==='webkit'?[[390,700],[390,844],[844,390],[768,1024]]:[[320,480],[390,700],[390,844],[844,390],[852,300],[768,1024],[1024,600],[1280,720],[1920,1080]];
const sizes=process.env.SINGLE_SIZE?[process.env.SINGLE_SIZE.split('x').map(Number)]:allSizes;
const base='http://127.0.0.1:18095';
const [online, training] = await Promise.all([
  fetch(base+'/api/catalog').then(response => response.json()),
  loadTrainingCatalog(url => fetch(new URL('/assets/maps/' + url.pathname.split('/assets/maps/').at(-1), base))),
]);
async function fresh(size){const c=await browser.newContext({viewport:{width:size[0],height:size[1]},isMobile:true,hasTouch:true,reducedMotion:'reduce'});await c.route('**/client/*',async route=>{const pn=new URL(route.request().url()).pathname,p=pn.slice(pn.indexOf('/client/')+1);if(['client/menu-layout.css','client/menu-layout.js','client/pvp.js','client/pvp.css','client/touch-controls.css','client/touch-settings.js'].includes(p))await route.fulfill({path:root+'/'+p,contentType:p.endsWith('.css')?'text/css':'text/javascript'});else await route.continue();});await c.addInitScript(configureGraphics);
 await c.addInitScript(()=>{Object.defineProperty(document,'referrer',{get:()=> 'https://www.bilibili.com/toy/golden-hour/index.html'});window.toy={isSupport:async()=>true,getUserProfile:async()=>({nickname:'本地布局验收',toyOpenId:'toid_v1_k01_'+'C'.repeat(44)}),getCloudStorage:async()=>({}),setCloudStorage:async()=>{},submitScore:async()=>{},getMyRank:async()=>({ranked:false}),getRankList:async()=>[]};});const p=await c.newPage();p.on('pageerror',e=>report.errors.push(e.message));await p.goto('http://127.0.0.1:18095/?transport=webrtc',{referer:'https://www.bilibili.com/toy/golden-hour/index.html'});await p.waitForFunction(()=>globalThis.GH?.ready&&document.querySelector('#online-map'),null,{timeout:120000});await p.evaluate(()=>{GH.debug.gfx.setQuality('low');globalThis.menus=GH.debug.ctx.hud.menus;});return{c,p};}
async function settle(p){await p.waitForTimeout(240);await p.evaluate(()=>{for(const a of document.getAnimations())if(a.constructor.name!=='CSSTransition'&&Number.isFinite(a.effect?.getTiming().iterations))try{a.finish();}catch{}});}
async function visible(p,selector,{min=44}={}){const r=await p.evaluate(selector=>{const n=document.querySelector(selector),r=n.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{box:{x:r.x,y:r.y,w:r.width,h:r.height},viewport:[innerWidth,innerHeight],hit:hit?.outerHTML.slice(0,100),reachable:n.contains(hit)||hit?.contains(n)};},selector);assert.ok(r.box.y>=-1&&r.box.y+r.box.h<=r.viewport[1]+1,selector+' outside screen '+JSON.stringify(r));assert.ok(r.box.h>=min-.5,selector+' too small');assert.ok(r.reachable,selector+' covered '+JSON.stringify(r));return r;}
async function allActionsReachable(p){return p.evaluate(()=>{const page=menus.pages[menus.page],items=[...page.querySelectorAll('button,select,input')].filter(n=>n.checkVisibility({checkOpacity:true})&&!n.disabled&&!n.matches('.touch-layout-key,.tab'));const bad=[];for(const n of items){n.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});const r=n.getBoundingClientRect();let left=Math.max(0,r.left),right=Math.min(innerWidth,r.right),top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);for(let a=n.parentElement;a;a=a.parentElement){const s=getComputedStyle(a),q=a.getBoundingClientRect();if(/auto|scroll|hidden|clip/.test(s.overflowY)){top=Math.max(top,q.top);bottom=Math.min(bottom,q.bottom);}if(/auto|scroll|hidden|clip/.test(s.overflowX)){left=Math.max(left,q.left);right=Math.min(right,q.right);}}const hit=right>left&&bottom>top?document.elementFromPoint((left+right)/2,(top+bottom)/2):null;if(!n.contains(hit)&&!hit?.contains(n))bad.push({name:n.getAttribute('aria-label')||n.id||n.textContent.slice(0,30),hit:hit?.outerHTML.slice(0,100),r:{x:r.x,y:r.y,w:r.width,h:r.height}});}page.scrollTo(0,0);return bad;});}
 try{for(const size of sizes){const{c,p}=await fresh(size),checks=[];
 let bad;
 try{
 if(size[0]<size[1] && await p.locator('#touch-rotate').isVisible()){
  await visible(p,'#touch-rotate button');
  assert.match(await p.locator('#touch-rotate').textContent(),/请横屏游玩/);
  report.cases.push({size,checks:['portrait orientation prompt']});
  console.log('verified',which,size.join('x'),'portrait prompt');
  continue;
 }
 bad=await allActionsReachable(p);assert.deepEqual(bad,[],'home '+size);
 await p.evaluate(()=>menus._act('online'));await p.waitForFunction(n=>document.querySelectorAll('#online-map .map-card').length===n,online.maps.length);await settle(p);
 for(const s of ['#pg-online .backb','#online-quick','#online-create'])await visible(p,s);
 bad=await allActionsReachable(p);assert.deepEqual(bad,[],'lobby '+size);
 await p.evaluate(()=>menus._act('training'));await p.waitForFunction(n=>document.querySelectorAll('#training-map .map-card').length===n,training.maps.length);await settle(p);await visible(p,'#training-start');
 bad=await allActionsReachable(p);assert.deepEqual(bad,[],'training '+size);
 checks.push('lobby, map selection and training launch');
 if(process.env.MAPS_ONLY==='1'){
  report.cases.push({size,checks});
  console.log('verified',which,size.join('x'),'map menus');
  continue;
 }
 await p.evaluate(()=>menus.go('settings'));
 for(const tab of ['mouse','audio','graphics','interface']){await p.evaluate(tab=>menus._tab(tab),tab);await settle(p);bad=await allActionsReachable(p);assert.deepEqual(bad,[],'settings '+tab+' '+size);}
 await p.evaluate(()=>menus._tab('controls'));await settle(p);
 for(const mode of ['keyboard','gamepad','touch']){const input=p.locator('select[data-input-mode]');await input.scrollIntoViewIfNeeded();if(await input.isVisible())await input.selectOption(mode);else await p.evaluate(mode=>{const select=document.querySelector('select[data-input-mode]');select.value=mode;select.dispatchEvent(new Event('change',{bubbles:true}));},mode);await settle(p);bad=await allActionsReachable(p);assert.deepEqual(bad,[],'settings '+mode+' '+size);}
 checks.push('all three input settings reachable');
 await p.locator('[data-touch-edit]').click();await settle(p);for(const s of ['[data-touch-save]','[data-touch-cancel]','[data-touch-reset]'])await visible(p,s);
 assert.ok(await p.locator('.touch-layout-key').evaluateAll(nodes=>nodes.every(n=>[...n.textContent].length<=2&&n.getAttribute('aria-label')?.length>n.textContent.length)),'compact preview labels retain full accessible names');
 assert.doesNotMatch(await p.locator('.touch-layout-status').textContent(),/重叠/,'default touch layout avoids accidental overlap '+size);
 for(const id of ['stick','fire','aim','jump','crouch','reload','swap','sprint','grenade','melee','upgrade','dive','score','pause','inspect','fullscreen']){await p.locator('[data-touch-select]').selectOption(id);assert.equal(await p.locator('[data-touch-select]').inputValue(),id);}
 await p.locator('button.btn[data-touch-cancel]').click();assert.equal(await p.evaluate(()=>menus.page),'settings');checks.push('layout editor picker, footer and cancel');
 await p.evaluate(()=>menus._act('gunsmith'));await settle(p);await visible(p,'#gs-reset');
 for(const slot of ['optic','muzzle','underbarrel','magazine','stock']){await p.locator(`.slot[data-slot=${slot}]`).click();await settle(p);assert.equal(await p.evaluate(()=>menus.gs.slot),slot);}
 for(const mode of ['camo','att']){await p.locator(`[data-m=${mode}]`).click();await settle(p);bad=await allActionsReachable(p);assert.deepEqual(bad,[],'gunsmith '+mode+' '+size);}
 checks.push('all five attachments, camos and actions');
 for(const name of ['pause','toy-ranks','toy-unlock']){await p.evaluate(name=>menus.go(name),name);await settle(p);bad=await allActionsReachable(p);assert.deepEqual(bad,[],name+' '+size);}
 checks.push('pause, progression and unlock actions reachable');
 await p.evaluate(()=>{const h=GH.debug.ctx.hud;menus.buildEnd(-1,GH.debug.ctx.match,null,h.stat);menus.go('end');});await settle(p);
 for(const s of ['#pg-end [data-act=again]','#pg-end [data-act=tomenu]'])await visible(p,s);
 const tabs=await p.locator('.report-tabs').isVisible();if(tabs){for(const id of [0,1,2]){await p.locator(`[data-report="${id}"]`).click();assert.equal(await p.locator(`[data-report="${id}"]`).getAttribute('aria-selected'),'true');assert.equal(await p.locator(`#report-panel-${id}`).getAttribute('role'),'tabpanel');assert.equal(await p.locator(`#report-panel-${id}`).getAttribute('tabindex'),'0');assert.equal(await p.locator('#pg-end .e-col:visible').count(),1);}await p.locator('[data-report="0"]').focus();await p.keyboard.press('ArrowRight');assert.equal(await p.locator('[data-report="1"]').getAttribute('aria-selected'),'true');}
 await p.screenshot({path:`.local/integration/verified-${which}-end-${size.join('x')}.png`});
 // A second result replaces the entire native DOM; no stale tabs or handlers.
 await p.evaluate(()=>menus.buildEnd(0,GH.debug.ctx.match,null,GH.debug.ctx.hud.stat));await settle(p);assert.equal(await p.locator('.report-tabs').count(),1);assert.equal(await p.locator('#pg-end .e-col:visible').count(),tabs?1:3);
 checks.push('all result panels, keyboard tabs, footer and second settlement');
 await p.locator('#pg-end [data-act=tomenu]').click();await settle(p);assert.equal(await p.evaluate(()=>menus.page),'main');
 if(which==='chromium'){
  await p.evaluate(()=>menus._act('online'));await p.locator('#online-create').click();await p.waitForFunction(()=>!document.querySelector('#online-next').disabled&&document.querySelector('#match-loading').hidden,null,{timeout:90000});await settle(p);
  for(const s of ['#online-next','#online-leave','#online-team-a','#online-team-b'])await visible(p,s);
  bad=await allActionsReachable(p);assert.deepEqual(bad,[],'room '+size);checks.push('ten-slot authoritative room, team switch and leave reachable');
  await p.locator('#online-team-b').click();await p.waitForFunction(()=>document.querySelector('#pg-online').dataset.teamView==='1');
  await p.locator('#online-leave').click();await settle(p);
 }
 report.cases.push({size,checks});console.log('verified',which,size.join('x'));
 }finally{await c.close();}
 }
}catch(e){report.failure=e.stack;throw e;}finally{fs.writeFileSync(`.local/integration/interactions-${which}.json`,JSON.stringify(report,null,2));await browser.close();}
assert.deepEqual(report.errors,[]);console.log('all interactions passed');
