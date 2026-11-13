// Keep changes to the shipped prototype reproducible and reject contract drift.
import fs from "node:fs";
const file = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(file, "utf8");
const marker = "/* golden-hour-desktop-input-v1 */";
if (source.includes(marker)) {
  console.log("Desktop input bridge already applied.");
  process.exit(0);
}
const patches = [
  [
    'let e=i=>{if(i.repeat){this.locked&&i.preventDefault();return}this.keys.add(i.code),this.down.add(i.code),this.locked&&(i.code==="Tab"||i.code==="Space"||i.code.startsWith("Arrow")||i.code==="Quote"||i.code==="Slash"||i.code.startsWith("F")&&i.code.length<=3&&i.code!=="F"&&i.code!=="F11"&&i.code!=="F12")&&i.preventDefault()},s=i=>{this.keys.delete(i.code),this.up.add(i.code)};',
    'let e=i=>{if(!this.acceptKeyboard?.(i)||i.repeat)return;this.keys.add(i.code),this.down.add(i.code)},s=i=>{this.keys.delete(i.code),this.acceptKeyboard?.(i)&&this.up.add(i.code)};',
  ],
  [
    'this.locked=document.pointerLockElement===t,this.locked||this.keys.clear(),this.onLockChange&&this.onLockChange(this.locked||this.touchActive)',
    'this.locked=document.pointerLockElement===t;if(this.locked&&(!this.allowLock||document.hidden||!document.hasFocus())){document.exitPointerLock();return}this.locked||this.keys.clear(),this.onLockChange&&this.onLockChange(this.locked||this.touchActive)',
  ],
  [
    'lock(){if(globalThis.GHTouch?.enabled){globalThis.GHTouch.activate();return}if(!this.locked)try{let t=this.el.requestPointerLock({unadjustedMovement:!0});t&&t.catch&&t.catch(()=>{try{this.el.requestPointerLock()}catch{}})}catch{try{this.el.requestPointerLock()}catch{}}}',
    'lock(){if(globalThis.GHTouch?.enabled){globalThis.GHTouch.activate();return}if(this.locked)return;this.allowLock=!0;const a=this.lockAttempt=(this.lockAttempt||0)+1,valid=()=>this.allowLock&&this.lockAttempt===a&&!document.hidden&&document.hasFocus(),fallback=()=>{if(valid())try{Promise.resolve(this.el.requestPointerLock()).catch(()=>{})}catch{}};try{Promise.resolve(this.el.requestPointerLock({unadjustedMovement:!0})).catch(fallback)}catch{fallback()}}',
  ],
  [
    'let f0=Math.max(0,1300-(performance.now()-(Je.pausedAt||0)));setTimeout(()=>{Je.state==="paused"&&l.lock()},f0),setTimeout(()=>{Je.state==="paused"&&!l.locked&&l.lock()},f0+500)',
    'l.lock()',
  ],
  [
    '_key(t){if(!this.page||this.root.classList.contains("hidden")||t.ctrlKey||t.altKey||t.metaKey)return;',
    '_key(t){if(!this.page||this.root.classList.contains("hidden")||t.ctrlKey||t.altKey||t.metaKey||(t.composedPath?.()||[t.target]).some(n=>n?.isContentEditable||n?.matches?.("input,textarea,select,[role=textbox]")))return;',
  ],
  [
    'addEventListener("contextmenu",i=>i.preventDefault()),',
    '',
  ],
];
for (const [before, after] of patches) {
  if (source.split(before).length !== 2)
    throw Error(`Expected one desktop input bridge match: ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(file, marker + "\n" + source);
console.log(`Applied ${patches.length} guarded desktop input patches.`);
