// Guarded, replayable changes to the shipped prototype; never patch a second
// renderer copy or silently accept an incompatible upstream bundle.
import fs from "node:fs";
const file = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(file, "utf8");
const marker = "/* golden-hour-webgl-v1 */";
if (source.includes(marker)) {
  console.log("WebGL context adaptation already applied.");
  process.exit(0);
}
const patches = [
  [
    "function S0(g0,G0){return e.getContext(g0,G0)}",
    "function S0(g0,G0){return globalThis.GHBoot.createWebGLContext(e,g0,G0)}",
  ],
  [
    'this.compileAsync=function(g0,G0,K0=null){let it=this.compile(g0,G0,K0);return new Promise(ft=>{function gt(){if(it.forEach(function(rt){H0.get(rt).currentProgram.isReady()&&it.delete(rt)}),it.size===0){ft(g0);return}setTimeout(gt,10)}T0.get("KHR_parallel_shader_compile")!==null?gt():setTimeout(gt,10)})}',
    'this.compileAsync=function(g0,G0,K0=null){let ghProperties=H0,it=M?null:this.compile(g0,G0,K0);return new Promise((ft,ghReject)=>{function gt(){try{if(M){setTimeout(gt,50);return}if(it===null||ghProperties!==H0){ghProperties=H0;it=y.compile(g0,G0,K0)}it.forEach(function(rt){H0.get(rt).currentProgram.isReady()&&it.delete(rt)});if(it.size===0){ft(g0);return}setTimeout(gt,10)}catch(ghError){ghReject(ghError)}}setTimeout(gt,10)})}',
  ],
  [
    'async function VC(o,t,e,s){let n=o.getRenderTarget();try{o.setRenderTarget(s),await o.compileAsync(t,e)}catch(i){console.warn("[boot] shader warm-up skipped",i)}o.setRenderTarget(n)}',
    'async function VC(o,t,e,s){let n=o.getRenderTarget();try{o.setRenderTarget(s),await o.compileAsync(t,e)}finally{o.setRenderTarget(n)}}',
  ],
  [
    '{let f0=new bm(256,{type:Yn,generateMipmaps:!1}),_0=new xm(.1,2600,f0);',
    'n.restoreEnvironment=async()=>{let ghPMREM,ghEmpty,ghEnvIn,ghEnvOut,ghCommitted=!1;let f0=new bm(256,{type:Yn,generateMipmaps:!1});try{let _0=new xm(.1,2600,f0);',
  ],
  [
    'let F0=new ou(r),m0=F0.fromScene(new zr).texture,',
    'let F0=ghPMREM=new ou(r),m0=F0.fromScene(new zr).texture,',
  ],
  [
    'm0=F0.fromScene(new zr).texture,S0=[c.marbleFloor',
    'm0=(ghEmpty=F0.fromScene(new zr)).texture,S0=[c.marbleFloor',
  ],
  [
    'let T0=F0.fromCubemap(f0.texture).texture;',
    'let T0=(ghEnvIn=F0.fromCubemap(f0.texture)).texture;',
  ],
  [
    'Je.envOut=F0.fromCubemap(f0.texture).texture,',
    'Je.envOut=(ghEnvOut=F0.fromCubemap(f0.texture)).texture,',
  ],
  [
    'f0.dispose(),F0.dispose(),m0.dispose()}t.loading(.37,"MAPPING ROUTES")',
    'for(let ghTarget of n._environmentTargets||[])ghTarget.dispose();n._environmentTargets=[ghEnvIn,ghEnvOut];ghCommitted=!0}finally{f0.dispose();ghPMREM?.dispose();ghEmpty?.dispose();if(!ghCommitted){ghEnvIn?.dispose();ghEnvOut?.dispose()}}};await n.restoreEnvironment();t.loading(.37,"MAPPING ROUTES")',
  ],
];
for (const [before, after] of patches) {
  if (source.split(before).length !== 2)
    throw Error(`Expected one WebGL adaptation match: ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(file, marker + "\n" + source);
console.log(`Applied ${patches.length} guarded WebGL context patches.`);
