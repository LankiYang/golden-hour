// Guarded renderer adapter (v2):
// - Eliminates forced 4x RGBA16F MSAA on Low/Med/High, fixes EdgeAA/Sharpen shader bug,
//   rebalances Low/Medium/High/Ultra tiers (lighter shadowHz/atlas/lights on Low & Medium),
//   migrates Auto/Default users to lighter renderScale via renderVersion: 4,
//   uncaps active gameplay rAF cadence (120/144Hz),
// - Stabilizes _w Verlet prop physics (clamps s/hPrev ratio so hitches cannot amplify velocity,
//   caps prop vertex speed, raises damping/friction, adds contact spin damping + corner sleep,
//   guards degenerate _syncBox basis, and stabilizes pushFrom against multi-frame stacking).
import fs from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { decodeOperators } from "../client/startup-geometry.js";
import { parseStartupPackHeader } from "../client/startup-pack.js";

export const markerV1 = "/* golden-hour-perf-feel-v1 */";
export const marker = "/* golden-hour-perf-feel-v2 */";

function replaceOnce(source, target, replacement, label) {
  const parts = source.split(target);
  if (parts.length !== 2) {
    throw Error(`Expected exactly 1 match for ${label} (got ${parts.length - 1})`);
  }
  return parts[0] + replacement + parts[1];
}

function applyV1(source) {
  if (source.includes(markerV1)) return source;
  let out = source;

  out = replaceOnce(
    out,
    'motionBlur:"off",antialias:"enhanced",filmGrain:"off",adsEdgeBlur:"off",renderScale:globalThis.GHBoot?.defaultRenderScale?.()??1,renderVersion:2,',
    'motionBlur:"off",antialias:"auto",filmGrain:"off",adsEdgeBlur:"off",renderScale:globalThis.GHBoot?.defaultRenderScale?.()??1,renderVersion:3,',
    "default antialias auto + renderVersion 3",
  );
  out = replaceOnce(
    out,
    'if(!ghSaved.renderVersion||ghSaved.renderVersion<2){globalThis.GHBoot?.policy.mobile&&(_s.renderScale=globalThis.GHBoot.defaultRenderScale());_s.renderVersion=2;localStorage.setItem(QD,JSON.stringify(_s))}',
    'if(!ghSaved.renderVersion||ghSaved.renderVersion<2){globalThis.GHBoot?.policy.mobile&&(_s.renderScale=globalThis.GHBoot.defaultRenderScale());_s.renderVersion=2;localStorage.setItem(QD,JSON.stringify(_s))}if(!ghSaved.renderVersion||ghSaved.renderVersion<3){_s.antialias==="enhanced"&&(_s.antialias="auto");_s.renderVersion=3;localStorage.setItem(QD,JSON.stringify(_s))}',
    "renderVersion 3 antialias migration",
  );
  out = replaceOnce(
    out,
    'const target=_s.antialias==="enhanced"?4:this.q.samples;',
    'const target=_s.antialias==="enhanced"?(globalThis.GHBoot?.policy.mobile?2:4):this.q.samples;',
    "cap mobile enhanced MSAA to 2x",
  );
  out = replaceOnce(
    out,
    `      } else if (uEdgeAA > 0.0) {\n        vec3 sceneColor = texture2D(tDiffuse, uv).rgb;\n        col += smoothEdges(uv, sceneColor) - sceneColor;\n      } else if (uSharpen > 0.0) {\n        vec2 px = 1.0 / uRes;\n        vec3 n = texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb\n               + texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb + texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb;\n        vec3 d = col - n * 0.25;\n        col += clamp(d, -0.25, 0.25) * uSharpen;\n      }`,
    `      } else {\n        if (uEdgeAA > 0.0) {\n          vec3 sceneColor = texture2D(tDiffuse, uv).rgb;\n          col += smoothEdges(uv, sceneColor) - sceneColor;\n        }\n        if (uSharpen > 0.0) {\n          vec2 px = 1.0 / uRes;\n          vec3 n = texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb\n                 + texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb + texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb;\n          vec3 d = col - n * 0.25;\n          col += clamp(d, -0.25, 0.25) * uSharpen;\n        }\n      }`,
    "run sharpen after edgeAA in final shader",
  );
  out = replaceOnce(
    out,
    'var c9={low:{scale:.7,samples:0,shadow:512,shadowHz:5,reflectionHz:0,bloom:!1,sharpen:.35,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:globalThis.GHBoot?.policy.mobile?1024:2048,fxK:.55,vmblur:0},medium:{scale:.85,samples:0,shadow:1024,shadowHz:10,reflectionHz:0,bloom:!1,sharpen:.3,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:2048,fxK:.7,vmblur:0},high:{scale:1,samples:4,shadow:4096,bloom:!0,sharpen:.22,maxDpr:1.25,ao:!0,refl:.5,rays:40,soft:!0,vol:20,distort:!0,mblur:8,dirt:.34,streak:.3,dof:1,atlas:4096,fxK:1,vmblur:9},ultra:{scale:1,samples:4,shadow:4096,bloom:!0,sharpen:.15,maxDpr:2,ao:!0,refl:.75,rays:56,soft:!0,vol:28,distort:!0,mblur:12,dirt:.34,streak:.3,dof:1,atlas:4096,fxK:1,vmblur:13}}',
    'var c9={low:{scale:.7,samples:0,shadow:512,shadowHz:5,reflectionHz:0,bloom:!1,sharpen:.44,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:globalThis.GHBoot?.policy.mobile?1024:2048,fxK:.55,vmblur:0},medium:{scale:.85,samples:0,shadow:1024,shadowHz:10,reflectionHz:0,bloom:!1,sharpen:.38,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:2048,fxK:.7,vmblur:0},high:{scale:1,samples:0,shadow:2048,shadowHz:20,reflectionHz:20,bloom:!0,sharpen:.28,maxDpr:1.25,ao:!1,refl:globalThis.GHBoot?.policy.mobile?0:.35,rays:16,soft:!0,vol:10,distort:!0,mblur:6,dirt:.28,streak:.25,dof:1,atlas:2048,fxK:.9,vmblur:0},ultra:{scale:1,samples:globalThis.GHBoot?.policy.mobile?0:2,shadow:2048,shadowHz:30,reflectionHz:30,bloom:!0,sharpen:.22,maxDpr:1.5,ao:!globalThis.GHBoot?.policy.mobile,refl:globalThis.GHBoot?.policy.mobile?.25:.5,rays:24,soft:!0,vol:14,distort:!0,mblur:8,dirt:.34,streak:.3,dof:1,atlas:4096,fxK:1,vmblur:6}}',
    "rebalanced c9 quality tiers",
  );
  out = replaceOnce(
    out,
    '(this.quality!=="medium"||!this._reflectAt||this.time-this._reflectAt>=1/30)',
    '(!this._reflectAt||this.time-this._reflectAt>=1/(this.q.reflectionHz||60))',
    "honor reflectionHz on high/ultra",
  );
  out = replaceOnce(
    out,
    'u.updateGtaoMaterial({radius:.55,distanceExponent:1.6,thickness:1.4,distanceFallOff:1,scale:1.25,samples:16,screenSpaceRadius:!1}),u.updatePdMaterial({lumaPhi:10,depthPhi:2.2,normalPhi:3.2,radius:7,radiusExponent:1.6,rings:2,samples:12})',
    'u.updateGtaoMaterial({radius:.55,distanceExponent:1.6,thickness:1.4,distanceFallOff:1,scale:1.25,samples:8,screenSpaceRadius:!1}),u.updatePdMaterial({lumaPhi:10,depthPhi:2.2,normalPhi:3.2,radius:6,radiusExponent:1.6,rings:1,samples:6})',
    "lighter GTAO sampling on ultra",
  );
  out = replaceOnce(
    out,
    'let ghInterval=1000/(document.hidden?5:Je.state==="playing"?60:Je.state==="paused"||Je.state==="over"?20:30);if(ghNow+.5<ghNextFrame)return;ghNextFrame=Math.max(ghNextFrame+ghInterval,ghNow+ghInterval*.2);',
    'if(document.hidden||Je.state!=="playing"){let ghInterval=1000/(document.hidden?5:Je.state==="paused"||Je.state==="over"?20:30);if(ghNow+.5<ghNextFrame)return;ghNextFrame=Math.max(ghNextFrame+ghInterval,ghNow+ghInterval*.2)}else ghNextFrame=ghNow;',
    "uncap active gameplay rAF cadence",
  );
  out = replaceOnce(
    out,
    'high:"Full resolution, 4\\xD7 MSAA, ambient occlusion and 4K sun shadows. Recommended.",ultra:"High, plus sharper reflections, denser light shafts and up to 2\\xD7 pixel density on high-DPI displays."',
    'high:"高档特效：2K柔和阴影(20Hz)、泛光与体积光束、PC端地面反射(20Hz)；兼顾画质与流畅帧率。",ultra:"极高特效：2K阴影(30Hz)、桌面端2×MSAA与环境光遮蔽、高清反射与密集光束。"',
    "update high/ultra preset descriptions",
  );
  return out;
}

export function adaptPerfFeel(source) {
  if (source.includes(marker)) return source;
  let out = applyV1(source);

  // 1. Lighter Low/Medium tiers (used by Auto & Default): fewer shadow passes, 1024 particle atlas, crisp sharpen.
  out = replaceOnce(
    out,
    'var c9={low:{scale:.7,samples:0,shadow:512,shadowHz:5,reflectionHz:0,bloom:!1,sharpen:.44,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:globalThis.GHBoot?.policy.mobile?1024:2048,fxK:.55,vmblur:0},medium:{scale:.85,samples:0,shadow:1024,shadowHz:10,reflectionHz:0,bloom:!1,sharpen:.38,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:2048,fxK:.7,vmblur:0},',
    'var c9={low:{scale:.7,samples:0,shadow:512,shadowHz:2,reflectionHz:0,bloom:!1,sharpen:.46,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:1024,fxK:.42,vmblur:0},medium:{scale:.85,samples:0,shadow:1024,shadowHz:6,reflectionHz:0,bloom:!1,sharpen:.4,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:1024,fxK:.58,vmblur:0},',
    "lighter low/medium c9 presets",
  );

  // 2. Allow mobile renderScale down to 0.40 (for 1.2x CSS px on 3x DPR phones) and migrate Auto users via renderVersion: 4.
  out = replaceOnce(
    out,
    'setRenderScale(t){t=Number.isFinite(Number(t))?Math.max(.5,Math.min(globalThis.GHBoot?.policy.mobile?1:1.25,Number(t))):1;',
    'setRenderScale(t){t=Number.isFinite(Number(t))?Math.max(globalThis.GHBoot?.policy.mobile?.4:.5,Math.min(globalThis.GHBoot?.policy.mobile?1:1.25,Number(t))):(globalThis.GHBoot?.defaultRenderScale?.()??.85);',
    "setRenderScale mobile floor 0.4",
  );
  out = replaceOnce(
    out,
    'renderScale:globalThis.GHBoot?.defaultRenderScale?.()??1,renderVersion:3,',
    'renderScale:globalThis.GHBoot?.defaultRenderScale?.()??.85,renderVersion:4,',
    "default renderVersion 4",
  );
  out = replaceOnce(
    out,
    '_s.renderScale=Number.isFinite(_s.renderScale)?Math.max(.5,Math.min(globalThis.GHBoot?.policy.mobile?1:1.25,_s.renderScale)):(globalThis.GHBoot?.defaultRenderScale?.()??1);',
    '_s.renderScale=Number.isFinite(_s.renderScale)?Math.max(globalThis.GHBoot?.policy.mobile?.4:.5,Math.min(globalThis.GHBoot?.policy.mobile?1:1.25,_s.renderScale)):(globalThis.GHBoot?.defaultRenderScale?.()??.85);',
    "saved renderScale mobile floor 0.4",
  );
  out = replaceOnce(
    out,
    'if(!ghSaved.renderVersion||ghSaved.renderVersion<3){_s.antialias==="enhanced"&&(_s.antialias="auto");_s.renderVersion=3;localStorage.setItem(QD,JSON.stringify(_s))}',
    'if(!ghSaved.renderVersion||ghSaved.renderVersion<3){_s.antialias==="enhanced"&&(_s.antialias="auto");_s.renderVersion=3;localStorage.setItem(QD,JSON.stringify(_s))}if(!ghSaved.renderVersion||ghSaved.renderVersion<4){_s.quality==="auto"&&(_s.renderScale=globalThis.GHBoot?.defaultRenderScale?.()??.85);_s.renderVersion=4;localStorage.setItem(QD,JSON.stringify(_s))}',
    "renderVersion 4 auto renderScale migration",
  );

  // 3. Reduce point light count on Low (2 lights vs 7) and Medium (4 lights vs 7) and notify hotel.onQuality.
  out = replaceOnce(
    out,
    'c9[t]&&(this.quality=t,this.q=c9[t],this.q.scale=this._renderScale,this.renderer.shadowMap.type=this.q.soft?gx:sz,this._build(),this.onQuality&&this.onQuality(this.q))',
    'c9[t]&&(this.quality=t,globalThis.__ghLowShadow=t==="low",this.q=c9[t],this.q.scale=this._renderScale,this.renderer.shadowMap.type=this.q.soft?gx:sz,this._build(),this.onQuality&&this.onQuality(this.q))',
    "track low-quality shadow flag in setQuality",
  );
  out = replaceOnce(
    out,
    'n.onQuality=f0=>{y&&y.setSize(n.size.x,n.size.y,f0.refl),M();let ghReduced=n.quality==="low"||n.quality==="medium";for(let[ghName,ghLight]of Object.entries(g.lights))ghLight.light&&(ghLight.light.visible=!ghReduced||ghName==="bounce"||ghName==="chandelier"||ghName==="reception"||ghName==="bar"||ghName==="service"||ghName==="kitchen"||ghName==="fire")}',
    'n.onQuality=f0=>{y&&y.setSize(n.size.x,n.size.y,f0.refl),M();let ghLow=n.quality==="low",ghMed=n.quality==="medium";for(let[ghName,ghLight]of Object.entries(g.lights))ghLight.light&&(ghLight.light.visible=ghLow?ghName==="chandelier"||ghName==="fire":ghMed?ghName==="chandelier"||ghName==="reception"||ghName==="bar"||ghName==="fire":!0);g.onQuality&&g.onQuality(f0,n.quality)}',
    "baked hotel onQuality point-light & subsystem scaling",
  );
  out = replaceOnce(
    out,
    'n.onQuality=f0=>{y.setSize(n.size.x,n.size.y,f0.refl),M();let ghReduced=n.quality==="low"||n.quality==="medium";for(let[ghName,ghLight]of Object.entries(g.lights))ghLight.light&&(ghLight.light.visible=!ghReduced||ghName==="bounce"||ghName==="chandelier"||ghName==="reception"||ghName==="bar"||ghName==="service"||ghName==="kitchen"||ghName==="fire")}',
    'n.onQuality=f0=>{y.setSize(n.size.x,n.size.y,f0.refl),M();let ghLow=n.quality==="low",ghMed=n.quality==="medium";for(let[ghName,ghLight]of Object.entries(g.lights))ghLight.light&&(ghLight.light.visible=ghLow?ghName==="chandelier"||ghName==="fire":ghMed?ghName==="chandelier"||ghName==="reception"||ghName==="bar"||ghName==="fire":!0);g.onQuality&&g.onQuality(f0,n.quality)}',
    "procedural hotel onQuality point-light scaling",
  );

  // 3b. Operator SkinnedMesh live pelvis frustum culling (~180k-250k tris saved/frame)
  //     + disable heavy 33k-tri actor shadow casting on Low (Mobile/weak PC Auto).
  out = replaceOnce(
    out,
    'n.name="body",n.castShadow=!0,n.receiveShadow=!0,n.frustumCulled=!1,n.matrixAutoUpdate=!1,n.bind(new Xh(this._bones,gt0().map(i=>i.clone())),xt0),this.root.add(n)',
    'n.name="body",n.castShadow=!globalThis.__ghLowShadow,n.receiveShadow=!0,n.frustumCulled=!0,n.matrixAutoUpdate=!1,n.bind(new Xh(this._bones,gt0().map(i=>i.clone())),xt0),n.computeBoundingSphere(),n.boundingSphere&&(n.boundingSphere.radius=2.5),this.root.add(n)',
    "enable frustum culling on operator SkinnedMesh",
  );
  out = replaceOnce(
    out,
    'r.root.traverse(l=>{l.isMesh&&(l.castShadow=!0,l.frustumCulled=!1)})',
    'r.root.traverse(l=>{l.isMesh&&(l.castShadow=!globalThis.__ghLowShadow,l.frustumCulled=l.name==="body"||!l.isSkinnedMesh)})',
    "preserve frustum culling and low shadow skip on bot rigs",
  );
  out = replaceOnce(
    out,
    'let i=this.hit,a=Wr(t,ba.pelvis,At.a0),r=Wr(t,ba.neck,At.a1),l=Wr(t,ba.head,At.v0);',
    'let i=this.hit,a=Wr(t,ba.pelvis,At.a0),r=Wr(t,ba.neck,At.a1),l=Wr(t,ba.head,At.v0);this.body.boundingSphere&&(this.body.boundingSphere.center.copy(a),this.body.boundingSphere.radius=2.5),this.body._ghShadow!==!1&&(this.body.castShadow=!globalThis.__ghLowShadow);',
    "update operator boundingSphere from pelvis in renderFromJoints",
  );

  // 3c. Skip drawing idle debris/casing InstancedMeshes when live === 0 and disable tiny casing shadows.
  out = replaceOnce(
    out,
    'a.frustumCulled=!1,a.castShadow=!0,a.receiveShadow=!0,t.add(a)',
    'a.frustumCulled=!1,a.castShadow=!1,a.receiveShadow=!0,a.visible=!1,t.add(a)',
    "hide idle physics chunks/cases and disable shadows",
  );
  out = replaceOnce(
    out,
    '_simSingles(t,e,s,n){if(!t.live)return;',
    '_simSingles(t,e,s,n){if(!t.live){e.visible=!1;return}e.visible=!0;',
    "toggle chunk/case mesh visibility by live count",
  );

  // 4. Stabilize _w Verlet prop physics: fix spinning-in-place & flying-wildly bugs.
  //    a) Realistic prop damping & contact friction (was damp:.999, fric:.035 = ice-skating perpetual spin).
  out = replaceOnce(
    out,
    'iters:5,damp:.999,fric:.035,',
    'iters:5,damp:.984,fric:.18,',
    "prop damping and friction",
  );
  //    b) Guard _syncBox against degenerate/inverted vertex basis so thin props never NaN-flip.
  out = replaceOnce(
    out,
    'du.normalize(),pu.addScaledVector(du,-pu.dot(du)).normalize(),_g.crossVectors(du,pu),K9.makeBasis(du,pu,_g),t.obj.quaternion.setFromRotationMatrix(K9),',
    'du.lengthSq()>1e-6&&pu.lengthSq()>1e-6&&(du.normalize(),pu.addScaledVector(du,-pu.dot(du)),pu.lengthSq()>1e-6&&(pu.normalize(),_g.crossVectors(du,pu),K9.makeBasis(du,pu,_g),t.obj.quaternion.setFromRotationMatrix(K9))),',
    "guard _syncBox degenerate basis",
  );
  //    c) Stabilize pushFrom: clamp player velocity, clamp per-call displacement, 0.94 old-pos tracking, rate-independent impulse.
  out = replaceOnce(
    out,
    'pushFrom(t,e,s,n,i,a,r){let l=this.props;for(let c=0;c<l.length;c++){let h=l[c];if(h.dead)continue;let f=h.cx-t,u=h.cz-n,d=i+h.radius;if(f*f+u*u>d*d||h.cy-h.radius>s||h.cy+h.radius<e)continue;let m=h.x,p=!1;for(let x=0;x<8;x++){let g=x*3;if(m[g+1]<e-.05||m[g+1]>s)continue;let b=m[g]-t,v=m[g+2]-n,y=Math.hypot(b,v),M=i+.04;if(y<M){let w=y>1e-4?(M-y)/y:0;m[g]+=b*w,m[g+2]+=v*w,h.o[g]+=b*w*.8-a*.003,h.o[g+2]+=v*w*.8-r*.003,p=!0}}p&&(h.sleeping&&this.time-(h.lastPush||-9)>.5&&this.hooks.audio.propHit(xr.set(h.cx,h.cy,h.cz),h.mat,.3),h.lastPush=this.time,this.wake(h))}}',
    'pushFrom(t,e,s,n,i,a,r){let ghVx=Math.max(-6,Math.min(6,a||0)),ghVz=Math.max(-6,Math.min(6,r||0)),ghK=Math.min(this.h||1/60,1/60)*.22,l=this.props;for(let c=0;c<l.length;c++){let h=l[c];if(h.dead)continue;let f=h.cx-t,u=h.cz-n,d=i+h.radius;if(f*f+u*u>d*d||h.cy-h.radius>s||h.cy+h.radius<e)continue;let m=h.x,p=!1;for(let x=0;x<8;x++){let g=x*3;if(m[g+1]<e-.05||m[g+1]>s)continue;let b=m[g]-t,v=m[g+2]-n,y=Math.hypot(b,v),M=i+.04;if(y<M){let ghD=Math.min(.045,M-y),w=y>1e-4?ghD/y:0;m[g]+=b*w,m[g+2]+=v*w,h.o[g]+=b*w*.94-ghVx*ghK,h.o[g+2]+=v*w*.94-ghVz*ghK,p=!0}}p&&(h.sleeping&&this.time-(h.lastPush||-9)>.5&&this.hooks.audio.propHit(xr.set(h.cx,h.cy,h.cz),h.mat,.3),h.lastPush=this.time,this.wake(h))}}',
    "stabilize pushFrom",
  );
  //    d) Clamp Verlet dt ratio s/hPrev so frame-time hitches cannot multiply velocity by 2-5x!
  out = replaceOnce(
    out,
    'let a=s/this.hPrev;this.h=s;',
    'let a=Math.max(.5,Math.min(1.05,s/(this.hPrev||s)));this.h=s;',
    "clamp Verlet timestep ratio",
  );
  //    e) Strictly dissipative Verlet step + 12 m/s corner speed cap for props.
  out = replaceOnce(
    out,
    'let n=t.x,i=t.o,a=t.n,r=t.r,l=DD*e*e*t.gScale,c=t.damp*s,h=1e9,f=-1e9,u=1e9,d=-1e9,m=t.cx,p=t.cy,x=t.cz;for(let L=0;L<a;L++){let A=L*3,O=(n[A]-i[A])*c,H=(n[A+1]-i[A+1])*c,F=(n[A+2]-i[A+2])*c;i[A]=n[A],i[A+1]=n[A+1],i[A+2]=n[A+2],n[A]+=O,n[A+1]+=H-l,n[A+2]+=F,',
    'let n=t.x,i=t.o,a=t.n,r=t.r,l=DD*e*e*t.gScale,c=Math.min(t.damp,t.damp*s),ghMax=12*e,h=1e9,f=-1e9,u=1e9,d=-1e9,m=t.cx,p=t.cy,x=t.cz;for(let L=0;L<a;L++){let A=L*3,O=(n[A]-i[A])*c,H=(n[A+1]-i[A+1])*c,F=(n[A+2]-i[A+2])*c;if(t.type==="box"){let ghSp=Math.hypot(O,H,F);if(ghSp>ghMax){let ghK=ghMax/ghSp;O*=ghK,H*=ghK,F*=ghK}}i[A]=n[A],i[A+1]=n[A+1],i[A+2]=n[A+2],n[A]+=O,n[A+1]+=H-l,n[A+2]+=F,',
    "dissipative Verlet integration with prop speed cap",
  );
  //    f) Contact spin damping around centroid + anti-stuck corner sleep so props never spin in place.
  out = replaceOnce(
    out,
    'let C=0;for(let L=0;L<a;L++){let A=L*3,O=Math.abs(n[A]-i[A])+Math.abs(n[A+1]-i[A+1])+Math.abs(n[A+2]-i[A+2]);O>C&&(C=O)}if(C/e<.16&&T){if((t.still+=e)>.7&&t.type!=="nade"){t.sleeping=!0;for(let L=0;L<a*3;L++)i[L]=n[L]}}else t.still=0;',
    'if(t.type==="box"&&T){let ghCx=t.pvx||0,ghCy=t.pvy||0,ghCz=t.pvz||0;for(let L=0;L<a;L++){let A=L*3;i[A]=n[A]-(ghCx+(n[A]-i[A]-ghCx)*.72);i[A+1]=n[A+1]-(ghCy+(n[A+1]-i[A+1]-ghCy)*.72);i[A+2]=n[A+2]-(ghCz+(n[A+2]-i[A+2]-ghCz)*.72)}}let C=0;for(let L=0;L<a;L++){let A=L*3,O=Math.abs(n[A]-i[A])+Math.abs(n[A+1]-i[A+1])+Math.abs(n[A+2]-i[A+2]);O>C&&(C=O)}let ghLin=t.type==="box"?Math.hypot(t.pvx||0,t.pvy||0,t.pvz||0)/e:99;if(T&&(C/e<(t.type==="box"?.26:.16)||ghLin<.09)){if((t.still+=e)>(t.type==="box"?.45:.7)&&t.type!=="nade"){t.sleeping=!0;for(let L=0;L<a*3;L++)i[L]=n[L]}}else t.still=0;',
    "contact spin damping and corner sleep",
  );

  if (out.includes(markerV1)) {
    return out.replace(markerV1, marker);
  }
  const firstLine = out.indexOf("\n");
  if (firstLine < 0) return marker + "\n" + out;
  return out.slice(0, firstLine + 1) + marker + "\n" + out.slice(firstLine + 1);
}

function rekeyBinaryHeader(buf, isGHSP, oldSource, newSource) {
  const hdrOffset = 8;
  const hdrLenOffset = isGHSP ? 4 : 0;
  const length = buf.readUInt32LE(hdrLenOffset);
  const header = JSON.parse(buf.subarray(hdrOffset, hdrOffset + length).toString("utf8"));
  if (header.source !== oldSource) throw Error("Binary header source mismatch");
  header.source = newSource;
  const encoded = Buffer.from(JSON.stringify(header), "utf8");
  if (encoded.length !== length) throw Error("Binary header length changed during rekey");
  encoded.copy(buf, hdrOffset);
  return buf;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL("../", import.meta.url);
  const target = new URL("dist/game.js", root);
  const before = fs.readFileSync(target, "utf8");
  const after = adaptPerfFeel(before);
  if (before === after) {
    console.log("Perf & feel v2 renderer adapter already applied.");
    process.exit(0);
  }
  const hash = contents => createHash("sha256").update(contents).digest("hex");
  const previous = hash(before), next = hash(after);
  const updates = [];

  for (const name of ["armoury.json", "grips.json"]) {
    const url = new URL("assets/" + name, root);
    const pack = JSON.parse(fs.readFileSync(url, "utf8"));
    if (pack.source !== previous) throw Error("Startup pack is obsolete: " + name);
    pack.source = next;
    updates.push([url, JSON.stringify(pack)]);
  }
  for (const name of ["internal/game/bot_profiles.json", "internal/game/testdata/native-bot-aim.json"]) {
    const url = new URL(name, root);
    const fixture = JSON.parse(fs.readFileSync(url, "utf8"));
    if (fixture.source !== previous) throw Error("Bot fixture is obsolete: " + name);
    fixture.source = next;
    updates.push([url, JSON.stringify(fixture, null, name.endsWith("bot_profiles.json") ? 2 : 0) + "\n"]);
  }

  const operatorsURL = new URL("assets/operators.bin", root);
  const operators = fs.readFileSync(operatorsURL);
  decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previous);
  rekeyBinaryHeader(operators, false, previous, next);
  decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);

  const startupPackURL = new URL("assets/startup-pack.bin", root);
  if (fs.existsSync(startupPackURL)) {
    const startupPack = fs.readFileSync(startupPackURL);
    parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), previous);
    rekeyBinaryHeader(startupPack, true, previous, next);
    parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), next);
    updates.push([startupPackURL, startupPack]);
  }

  for (const [file, contents] of [...updates, [operatorsURL, operators], [target, after]]) {
    fs.writeFileSync(file, contents);
  }
  console.log("Applied perf & feel v2 renderer adapter and rekeyed all startup assets.");
}
