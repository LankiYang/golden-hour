// Bound retained mobile textures before uploading them; keep the desktop path.
// Native bundle changes remain guarded and replayable like the other adapters.
import fs from "node:fs";
const file = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(file, "utf8");
const marker = "/* golden-hour-mobile-memory-v1 */";
if (source.includes(marker)) {
  console.log("Mobile memory adaptation already applied.");
  process.exit(0);
}
const patches = [
  [
    'this.quality="medium",this.q=c9.medium',
    'this.quality=globalThis.GHBoot?.policy.mobile?"low":"medium",this.q=c9[this.quality]',
  ],
  [
    't==="auto"&&(t=matchMedia("(pointer: coarse)").matches?"low":"medium")',
    't==="auto"&&(t=globalThis.GHBoot?.policy.mobile?"low":"medium")',
  ],
  [
    'n.setQuality(_s.quality),n.setMotionBlur(_s.motionBlur)',
    'n.setQuality(globalThis.GHBoot?.policy.mobile?"low":_s.quality),n.setMotionBlur(_s.motionBlur)',
  ],
  [
    'dof:0,atlas:2048,fxK:.55',
    'dof:0,atlas:globalThis.GHBoot?.policy.mobile?1024:2048,fxK:.55',
  ],
  [
    'function Dd(o,t,e,s,n){let i=new Qs(new Uint8Array(o.buffer),t,e,Ls,Ho);',
    'function Dd(o,t,e,s,n){let ghPixels=globalThis.GHBoot?.limitTextureData(o,t,e);if(ghPixels){o=ghPixels.data;t=ghPixels.width;e=ghPixels.height}let i=new Qs(new Uint8Array(o.buffer),t,e,Ls,Ho);',
  ],
  [
    'Es=class extends Ea{constructor(t,e,s,n,i,a,r,l,c){super(t,e,s,n,i,a,r,l,c),this.isCanvasTexture=!0,this.needsUpdate=!0}}',
    'Es=class extends Ea{constructor(t,e,s,n,i,a,r,l,c){t=globalThis.GHBoot?.limitTextureCanvas(t)||t;super(t,e,s,n,i,a,r,l,c),this.isCanvasTexture=!0,this.needsUpdate=!0}}',
  ],
  [
    'let a=new Qs(new Uint8Array(n.buffer),e.N,e.N,Ls,Ho);',
    'let ghPixels=globalThis.GHBoot?.limitTextureData(n,e.N,e.N),a=new Qs(ghPixels?.data||new Uint8Array(n.buffer),ghPixels?.width||e.N,ghPixels?.height||e.N,Ls,Ho);',
  ],
  [
    'function gB(o,t,e=!1){let s=new Qs(o,t,t,Ls);',
    'function gB(o,t,e=!1){let ghPixels=globalThis.GHBoot?.limitTextureData(o,t,t);if(ghPixels){o=ghPixels.data;t=ghPixels.width}let s=new Qs(o,t,t,Ls);',
  ],
  [
    'let f0=new bm(256,{type:Yn,generateMipmaps:!1});try{let _0=new xm(.1,2600,f0);',
    'let f0=new bm(globalThis.GHBoot?.policy.cubeSize||256,{type:Yn,generateMipmaps:!1});try{let _0=new xm(.1,2600,f0);',
  ],
];
for (const [before, after] of patches) {
  if (source.split(before).length !== 2)
    throw Error(`Expected one mobile memory adaptation match: ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(file, marker + "\n" + source);
console.log(`Applied ${patches.length} guarded mobile memory patches.`);
