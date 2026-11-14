// Effects-first renderer adaptation. Run after optimize-renderer and adapt-mobile-memory.
// Each patch requires one exact match in the current distributed bundle.
import fs from "node:fs";
const file = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(file, "utf8");
const marker = "/* golden-hour-effects-v1 */";
if (source.includes(marker)) {
  console.log("Effects-first renderer adaptation already applied.");
  process.exit(0);
}
const patches = [
  [
    "low:{scale:.7,samples:0,shadow:1024,bloom:!1,sharpen:.35,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:globalThis.GHBoot?.policy.mobile?1024:2048,fxK:.55,vmblur:0}",
    "low:{scale:.7,samples:0,shadow:512,shadowHz:5,reflectionHz:0,bloom:!1,sharpen:.35,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:globalThis.GHBoot?.policy.mobile?1024:2048,fxK:.55,vmblur:0}",
  ],
  [
    "medium:{scale:.85,samples:2,shadow:2048,bloom:!0,sharpen:.3,maxDpr:1,ao:!1,refl:.25,rays:16,soft:!0,vol:8,distort:!1,mblur:0,dirt:.26,streak:0,dof:0,atlas:2048,fxK:.7,vmblur:0}",
    "medium:{scale:.85,samples:0,shadow:1024,shadowHz:10,reflectionHz:0,bloom:!1,sharpen:.3,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:2048,fxK:.7,vmblur:0}",
  ],
  [
    'this.quality=globalThis.GHBoot?.policy.mobile?"low":"medium",this.q=c9[this.quality],this.composer=null',
    'this.quality=globalThis.GHBoot?.policy.mobile?"low":"medium",this._renderScale=1,this.q=c9[this.quality],this.q.scale=this._renderScale,this.renderer.shadowMap.type=this.q.soft?gx:sz,this.composer=null',
  ],
  [
    's=Math.min(window.devicePixelRatio||1,t.maxDpr)*t.scale',
    's=this._renderScale',
  ],
  [
    'setQuality(t){t==="auto"&&(t=globalThis.GHBoot?.policy.mobile?"low":"medium");if(t===this.quality&&this.q===c9[t]&&this.composer)return;c9[t]&&(this.quality=t,this.q=c9[t],this._build(),this.onQuality&&this.onQuality(this.q))}',
    'setQuality(t){t==="auto"&&(t=globalThis.GHBoot?.policy.mobile?"low":"medium");if(t===this.quality&&this.q===c9[t]&&this.composer)return;c9[t]&&(this.quality=t,this.q=c9[t],this.q.scale=this._renderScale,this._build(),this.onQuality&&this.onQuality(this.q))}setRenderScale(t){t=Number.isFinite(Number(t))?Math.max(.5,Math.min(1,Number(t))):1;if(t===this._renderScale)return!1;this._renderScale=t,this.q.scale=t,this.resize();return!0}',
  ],
  [
    'e.shadowMap.needsUpdate=e.shadowMap.needsUpdate||!this._shadowAt||this.time-this._shadowAt>=(this.quality==="low"?.1:this.quality==="medium"?.05:1/60)',
    'e.shadowMap.needsUpdate=e.shadowMap.needsUpdate||!this._shadowAt||this.time-this._shadowAt>=1/(this.q.shadowHz||60)',
  ],
  [
    'this.preRender&&(this.quality!=="medium"||!this._reflectAt||this.time-this._reflectAt>=1/30)',
    'this.preRender&&this.q.refl>0&&(this.quality!=="medium"||!this._reflectAt||this.time-this._reflectAt>=1/30)',
  ],
  [
    'this.q=c9[t],this.q.scale=this._renderScale,this._build()',
    'this.q=c9[t],this.q.scale=this._renderScale,this.renderer.shadowMap.type=this.q.soft?gx:sz,this._build()',
  ],
  [
    'motionBlur:"off",renderVersion:1,difficulty:',
    'motionBlur:"off",renderScale:1,renderVersion:1,difficulty:',
  ],
  [
    'Object.assign(_s,ghSaved);if(!ghSaved.renderVersion)',
    'Object.assign(_s,ghSaved);_s.renderScale=Number.isFinite(_s.renderScale)?Math.max(.5,Math.min(1,_s.renderScale)):1;if(!ghSaved.renderVersion)',
  ],
  [
    'side:"quality"},{k:"motionBlur",label:"MOTION BLUR"',
    'side:"quality"},{k:"renderScale",label:"渲染分辨率",type:"range",min:.5,max:1,step:.05,fmt:o=>Math.round(o*100)+"%",desc:"独立于特效质量调整渲染分辨率；降低此值可提升性能，但画面会更柔和。"},{k:"motionBlur",label:"MOTION BLUR"',
  ],
  [
    'One switch for resolution scale, anti-aliasing, shadows, ambient occlusion, reflections and light shafts.',
    'Effects preset for shadow quality and costly lighting, reflection, and post-processing work. Render resolution is adjusted separately.',
  ],
  [
    'low:"70% 分辨率、1K 阴影；关闭泛光、环境光遮蔽和地面反射，适合低配设备。"',
    'low:"低档特效：512px阴影、5Hz刷新、保留重点照明；关闭MSAA、泛光、反射和光束/体积光。"',
  ],
  [
    'medium:"85% 分辨率、2× MSAA、低分辨率反射；关闭景深与运动模糊通道。"',
    'medium:"中档特效：1024px阴影、10Hz刷新、保留重点照明；关闭MSAA、泛光、反射和光束/体积光。"',
  ],
  [
    '自动根据对局帧率降低画质与分辨率，优先保持操作流畅。可随时手动选择画质。',
    '自动优先降低阴影、光照等特效，保持当前分辨率；低特效仍持续掉帧时才小步降低分辨率，自动最低70%。',
  ],
  [
    'f0==="quality"&&n.setQuality(_s.quality),f0==="motionBlur"',
    'f0==="quality"&&n.setQuality(_s.quality),f0==="renderScale"&&n.setRenderScale(_s.renderScale),f0==="motionBlur"',
  ],
  [
    'n.setQuality(globalThis.GHBoot?.policy.mobile?"low":_s.quality),n.setMotionBlur(_s.motionBlur)',
    'n.setQuality(globalThis.GHBoot?.policy.mobile?"low":_s.quality),n.setRenderScale(_s.renderScale),n.setMotionBlur(_s.motionBlur)',
  ],
  [
    'n.onQuality=f0=>{y.setSize(n.size.x,n.size.y,f0.refl),M()}',
'n.onQuality=f0=>{y.setSize(n.size.x,n.size.y,f0.refl),M();let ghReduced=n.quality==="low"||n.quality==="medium";for(let[ghName,ghLight]of Object.entries(g.lights))ghLight.light&&(ghLight.light.visible=!ghReduced||ghName==="bounce"||ghName==="chandelier"||ghName==="reception"||ghName==="bar"||ghName==="service"||ghName==="kitchen"||ghName==="fire")}',
  ],
];
for (const [before, after] of patches) {
  const matches = source.split(before).length - 1;
  if (matches !== 1) throw Error(`Expected exactly one effects adaptation match (${matches}): ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(file, marker + "\n" + source);
console.log(`Applied ${patches.length} guarded effects-first renderer patches.`);
