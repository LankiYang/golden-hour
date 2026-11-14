// Expose the native save model without replacing its rank, XP or mastery rules.
import fs from "node:fs";
const file = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(file, "utf8");
const marker = "/* golden-hour-progression-v1 */";
if (source.includes(marker)) {
  console.log("Native progression bridge already applied.");
  process.exit(0);
}
const patches = [
  ['function bI(o,t){try{localStorage.setItem(o,JSON.stringify(t))}catch{}}',
   'function bI(o,t){try{if(globalThis.GHProgress?.persist?.(o,t))return;localStorage.setItem(o,JSON.stringify(t))}catch{}}'],
  ['function rR(){bI(gI,mi)}',
   'function rR(){bI(gI,mi)};globalThis.GHProgress={readProfile:()=>JSON.parse(JSON.stringify(mi)),writeProfile:p=>{mi=JSON.parse(JSON.stringify(p))},readLoadout:()=>({primary:_s.primary,builds:Object.fromEntries(Ol.map(w=>[w,Zi(w)]))}),writeLoadout:p=>{oR={};for(let w of Ol)Ww(w,p.builds[w]||{});_s.primary=p.primary;Pw()},recordKill:(w,h)=>{let u=yI(w,h);rR();return u},awardMatch:(s,w)=>vI(s,w),rank:()=>zg(),profileKey:gI,buildKey:mI};'],
];
for (const [before, after] of patches) {
  if (source.split(before).length !== 2) throw Error(`Expected unique progression bridge match: ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(file, marker + "\n" + source);
console.log(`Applied ${patches.length} guarded native progression patches.`);
