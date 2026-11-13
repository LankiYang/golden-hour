// The native prototype is distributed as a bundle. Keep the touch input bridge
// reproducible and reject an upstream build whose input contract has changed.
import fs from "node:fs";
const file = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(file, "utf8");
const marker = "/* golden-hour-touch-v1 */";
if (source.includes(marker)) {
  console.log("Touch input bridge already applied.");
  process.exit(0);
}
const patches = [
  [
    "this.wheel=0,this.locked=!1,this.onLockChange=null",
    "this.wheel=0,this.touchKeys=new Set,this.touchDown=new Set,this.touchUp=new Set,this.touchForward=0,this.touchRight=0,this.touchMx=0,this.touchMy=0,this.touchActive=!1,this.locked=!1,this.onLockChange=null",
  ],
  [
    "this.onLockChange&&this.onLockChange(this.locked)",
    "this.onLockChange&&this.onLockChange(this.locked||this.touchActive)",
  ],
  [
    "lock(){if(!this.locked)try{let t=this.el.requestPointerLock",
    "lock(){if(globalThis.GHTouch?.enabled){globalThis.GHTouch.activate();return}if(!this.locked)try{let t=this.el.requestPointerLock",
  ],
  [
    "unlock(){document.pointerLockElement&&document.exitPointerLock()}",
    "unlock(){globalThis.GHTouch?.deactivate();document.pointerLockElement&&document.exitPointerLock()}",
  ],
  [
    "held(t){return this.enabled&&this.keys.has(t)}pressed(t){return this.enabled&&this.down.has(t)}released(t){return this.up.has(t)}",
    "held(t){return this.enabled&&(this.keys.has(t)||this.touchKeys.has(t))}pressed(t){return this.enabled&&(this.down.has(t)||this.touchDown.has(t))}released(t){return this.up.has(t)||this.touchUp.has(t)}",
  ],
  [
    "endFrame(){this.down.clear(),this.up.clear(),this.mx=0,this.my=0,this.wheel=0}",
    "endFrame(){globalThis.GHTouch?.update();this.down.clear(),this.up.clear(),this.touchDown.clear(),this.touchUp.clear(),this.mx=0,this.my=0,this.touchMx=0,this.touchMy=0,this.wheel=0}",
  ],
  [
    "this.yaw-=s.mx*l,this.pitch=Zt(this.pitch-s.my*l*(_s.invertY?-1:1),-1.5,1.5)",
    "this.yaw-=(s.mx+s.touchMx)*l,this.pitch=Zt(this.pitch-(s.my+s.touchMy)*l*(_s.invertY?-1:1),-1.5,1.5)",
  ],
  [
    "let c=(s.any(Ri.forward)?1:0)-(s.any(Ri.back)?1:0),h=(s.any(Ri.right)?1:0)-(s.any(Ri.left)?1:0),f=Math.hypot(c,h)",
    "let c=(s.any(Ri.forward)?1:0)-(s.any(Ri.back)?1:0)+(s.enabled?s.touchForward:0),h=(s.any(Ri.right)?1:0)-(s.any(Ri.left)?1:0)+(s.enabled?s.touchRight:0),f=Math.hypot(c,h)",
  ],
  [
    "showBoard:l.keys.has(\"Tab\")&&_0",
    "showBoard:(l.keys.has(\"Tab\")||l.touchKeys.has(\"Tab\"))&&_0",
  ],
  [
    "function P(){if(Y7){Je.state=\"playing\"",
    "function P(){if(globalThis.GHTouch?.enabled){l.lock();return}if(Y7){Je.state=\"playing\"",
  ],
  [
    "setQuality(t){t===\"auto\"&&(t=\"medium\");",
    "setQuality(t){t===\"auto\"&&(t=matchMedia(\"(pointer: coarse)\").matches?\"low\":\"medium\");",
  ],
];
for (const [before, after] of patches) {
  if (source.split(before).length !== 2)
    throw Error(`Expected one touch bridge match: ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(file, marker + "\n" + source);
console.log(`Applied ${patches.length} guarded touch input patches.`);
