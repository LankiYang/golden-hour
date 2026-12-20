// An isolated scene, camera and rig. Reuse the game's WebGL context and
// character caches without changing the gameplay scene or the player's pose.
function hangar(T) {
  const canvas = document.createElement('canvas');
  const w = canvas.width = 1536, h = canvas.height = 864;
  const c = canvas.getContext('2d');
  let seed = 939;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  function rect(x, y, width, height, color) {
    c.fillStyle = color;
    c.fillRect(x, y, width, height);
  }
  function beam(x, y, dx, dy, width, color) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath(); c.moveTo(x, y); c.lineTo(dx, dy); c.stroke();
  }
  function glow(x, y, r, color) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, 'transparent');
    rect(x-r, y-r, 2*r, 2*r, g);
  }
  const sky = c.createLinearGradient(0, 0, 0, h);
  ['#101923','#344656','#83959e','#f8bc76','#151e26'].forEach((v,i) => sky.addColorStop(i/4,v));
  rect(0,0,w,h,sky);
  glow(923,510,450,'#ffe9ae');
  for (let row = 0; row < 3; row++) {
    for (let x=0; x<w; x+=25) {
      const y = 490 + row*42 - random()*80;
      rect(x,y,25,685-y,['#9d9590','#776b63','#564f49'][row]);
      if (random() < .3) rect(x+7,y-22,2,24,'#756e69');
    }
  }
  rect(0,0,w,172,'#10191f');
  for (let x=0; x<w; x+=120) {
    beam(x,100,x+120,214,12,'#202e34');
    beam(x,214,x+120,100,12,'#202e34');
  }
  rect(0,211,w,12,'#142028');
  // Suspended power lines and ribbed shutters frame the warm horizon.
  for (const [x, y, end, sag] of [[300,115,645,312],[320,118,725,323],[926,156,1320,360],[955,178,1348,339]]) {
    c.strokeStyle='#101a20'; c.lineWidth=3;
    c.beginPath();c.moveTo(x,y);c.quadraticCurveTo((x+end)*.5,sag,end,y);c.stroke();
  }
  for (let side=0;side<2;side++) {
    c.save();
    if (side) { c.translate(w,0); c.scale(-1,1); }
    const end = side ? 426 : 554;
    rect(0,0,end,688,side?'#252726':'#19252c');
    for(let x=end-90;x>0;x-=96) {
      rect(x,120,86,548,side?'#1d2021':'#1f303a');
      for(let y=130;y<640;y+=13) rect(x,y,86,2,'#0d151b80');
      rect(x,120,3,550,'#65798730');
    }
    rect(end-19,0,44,700,'#11191c');
    rect(end+23,188,4,495,'#ffc477');
    for (const y of [238,413,584]) {
      rect(end-7,y,5,70,'#ffad4f');
      glow(end-4,y+30,55,'#ff88268c');
    }
    for (let j=0; j<3; j++) {
      const x=end-165-j*180;
      beam(x,110,x+155,188,22,'#11191c');
      beam(x,143,x+123,196,4,side?'#e5b581':'#b1d6e5');
    }
    for (let stripe=0;stripe<16;stripe++)
      beam(end-58,216+stripe*22,end-37,206+stripe*22,8,'#eab47742');
    if (side) {
      for (const y of [309,335,361,387,413]) {
        rect(end-252,y,115,13,'#07131a');rect(end-252,y,115,2,'#78899091');
      }
      for (let i=0;i<4;i++) rect(end-244+13*i,444,8,5,i===3?'#ff8a30':'#916f42');
    }
    c.fillStyle='#c1d1ca49';c.font='900 154px sans-serif';
    if(!side)c.fillText('07',end-278,428);
    for(let j=0;j<6;j++){
      const x=40+j*93, y=540+random()*82;
      rect(x,y,115,112,'#10191e');
      rect(x+2,y,112,3,'#6c6961');
      rect(x+9,y+9,93,80,'#18242a');
      for(let k=0;k<5;k++)rect(x+16+16*k,y+14,8,70,'#10191e');
    }
    c.restore();
  }
  rect(0,663,w,202,'#182026');
  for(let x=-w;x<w*2;x+=170)beam(768+(x-768)*.35,665,x,h,2,'#343839');
  for(let y=670;y<h;y+=(y-650)*.42)rect(0,y,w,2,'#0a141b');
  glow(616,352,408,'#83bddd9c');glow(964,407,430,'#ffa849c7');
  glow(165,125,540,'#3867806e');
  const glare=c.createLinearGradient(1000,220,518,670);
  glare.addColorStop(0,'#fff7cf4a');glare.addColorStop(1,'#ffe4b300');
  c.fillStyle=glare;
  for (const x of [960,1000,1040]){
    c.beginPath();c.moveTo(x,223);c.lineTo(x+23,223);c.lineTo(x-388,660);c.lineTo(x-480,660);c.fill();
  }
  for(let i=0;i<27000;i++)rect(random()*w,random()*h,1.6,1.6,random()<.5?'#ffffff10':'#00000014');
  const tex=new T.CanvasTexture(canvas);
  tex.colorSpace=T.SRGBColorSpace;
  return tex;
}

// A saved primary may be displayed before its world model arrives. Keep the
// preview in sync with the loadout card, without rebuilding on every frame.
export function lobbyLoadout(gh, rig, readBuild) {
  const { settings, hud } = gh.debug.ctx;
  let dirty = true, previousKey, previousId, previousReady, build;
  rig.gunFactory = weapon => gh.debug.ctx.botCtx.worldGun(weapon, build);
  const refresh = hud.menus._refreshMain;
  hud.menus._refreshMain = function(...args) {
    dirty = true;
    return refresh.apply(this, args);
  };
  return active => {
    if (!active) { dirty = true; return; }
    const id = settings.primary;
    const ready = gh.readyWorldModels?.has(id);
    if (!dirty && previousId === id && previousReady === ready) return;
    build = readBuild(id);
    const key = JSON.stringify([id, ready, build]);
    if (previousKey !== key || !rig.gun || rig.gun.root.parent !== rig.root) {
      rig.setWeapon(id);
      previousKey = key;
    }
    previousId = id;
    previousReady = ready;
    dirty = false;
  };
}

export function installOperatorLobby(gh) {
  const { three: T, debug: { gfx, ctx }, G } = gh;
  const {renderer} = gfx;
  const stage = new T.Scene(), camera = new T.PerspectiveCamera(31, 1, .05, 24);
  const backdrop = hangar(T);
  stage.background = backdrop;
  stage.add(new T.HemisphereLight(0xd2e4ff, 0xbca894, 1.32));
  const light=(color,intensity,x,y,z)=>{
    const key=new T.DirectionalLight(color,intensity);
    key.position.set(x,y,z);
    stage.add(key);
  };
  light(0xffead1,4.1,2,4,3);
  light(0xffac57,4.3,2,1,-2);
  light(0x9ad7ff,4.7,-3,2,0);
  const rig = ctx.botCtx.createCharacter({ team: 0, ground: () => 0 });
  rig.root.traverse(o=>{ if(o.isMesh) { o.castShadow = o.receiveShadow = false; o.frustumCulled=false; } });
  stage.add(rig.root);
  const syncLoadout = lobbyLoadout(gh, rig, id => globalThis.GHProgress?.readLoadout()?.builds?.[id]);
  const idle = createIdlePose(rig, T);
  const dust = new Float32Array(3*95);
  for(let i=0;i<dust.length;i+=3){
    dust[i]=Math.random()*4-2;dust[i+1]=Math.random()*2.6;dust[i+2]=Math.random()*1.9-1.4;
  }
  const particles = new T.Points(new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(dust,3)),
    new T.PointsMaterial({ color:0xffcf84, size:.009, transparent:true, opacity:.55, depthWrite:false }));
  stage.add(particles);
  const render = gfx.render;
  let elapsed=0, last=0;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  gfx.render = function(dt) {
    if(G.state!=='menu' || G.freeCam) {
      syncLoadout(false);
      return render.call(this,dt);
    }
    const now=performance.now();
    const main = ctx.hud.menus.page==='main';
    if(now-last < (main && !reduced.matches ? 28 : 95)) return;
    // Account for frames skipped by the menu cap, but never time spent in a match.
    const step = reduced.matches ? 0 : Math.min(.1, (now-last)/1000);
    last=now;
    const aspect = renderer.domElement.width / renderer.domElement.height;
    const portrait=aspect<1;
    if(aspect!==camera.aspect || camera.position.z===0){
      camera.aspect=aspect;
      const shift = 0;
      camera.position.set(shift,1.27,portrait ? Math.max(3.6,1.48/aspect) : 3.3);
      camera.lookAt(shift,portrait ? 1.14 : 1.11,0);
      camera.updateProjectionMatrix();
      const sx=Math.min(1,aspect/(16/9)), sy=Math.min(1,(16/9)/aspect);
      backdrop.repeat.set(sx,sy);backdrop.offset.set((1-sx)*.5,(1-sy)*.5);
    }
    syncLoadout(true);
    elapsed+=step;
    idle(elapsed);
    particles.position.y=.11*Math.sin(elapsed*.39);
    particles.position.x=.12*Math.sin(elapsed*.52);
    renderer.info.reset();
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(stage,camera);
  };
}

// Display-only stance in the same joint order as the native bind pose.
// Keep both arms relaxed and show the equipped model across the back.
function createIdlePose(rig, T) {
  const slung = new T.Matrix4().makeRotationY(Math.PI / 2);
  slung.premultiply(new T.Matrix4().makeRotationZ(-1.04));
  slung.setPosition(.01,1.22,-.24);
  return elapsed => {
    const breath=Math.sin(elapsed*1.66);
    const sway=Math.sin(elapsed*.71);
    const lift=.005*breath;
    const shift=.014*sway;
    const yaw=-.18+.038*sway, c=Math.cos(yaw), s=Math.sin(yaw);
    const j=rig.joints;
    function joint(id,x,y,z) {
      j[id*3]=x*c+z*s; j[id*3+1]=y; j[id*3+2]=z*c-x*s;
    }
    joint(0,shift+.005,1.677+lift,.071);
    joint(1,shift,1.541+lift,.036);
    joint(2,shift,1.342+lift,.023);
    joint(3,shift,.999,0);
    for(let k=0;k<2;k++){
      const d=k?-1:1, a=4+3*k, b=10+3*k;
      joint(a,shift+d*.191,1.478+lift,.032);
      joint(a+1,shift+d*.276,1.193+lift,-.02+d*.019);
      joint(a+2,shift+d*.302,.895+lift,.06+d*.034+.009*breath);
      joint(b,shift+d*.10,.949,0);
      joint(b+1,d*.144,.514,.047+d*.041);
      joint(b+2,d*.186,.1,d*.066);
    }
    rig.renderFromJoints();
    if(rig.gun){
      const root=rig.gun.root;
      root.matrix.makeRotationY(yaw).multiply(slung);
      root.matrix.elements[12]+=shift;
      root.matrix.elements[13]+=lift;
      root.matrixWorldNeedsUpdate=true;
    }
  };
}
