import fs from "node:fs";
const path = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(path, "utf8");
const marker = "/* golden-hour-loading-v3 */";
if (source.includes(marker)) {
  console.log("Loading optimizations already applied.");
  process.exit(0);
}
const before = "function aB(o){if(Zk[o])return Zk[o];let t=new gE";
const after = "function aB(o){if(Zk[o])return Zk[o];let ghOperator=globalThis.GHBoot?.restoreOperator(o,()=>new ne,(a,s,n)=>new Yt(a,s,n));if(ghOperator)return Zk[o]=ghOperator;let t=new gE";
if (!source.includes("/* golden-hour-loading-v1 */")) {
  if (source.split(before).length !== 2) throw Error(`Expected one match: ${before}`);
  source = source.replace(before, after);
  const prepare = "await q1();let E=new Qw";
  if (source.split(prepare).length !== 2) throw Error(`Expected one match: ${prepare}`);
  source = source.replace(prepare, "await q1();await globalThis.GHBoot?.prepareOperators();let E=new Qw");
}
if (!source.includes("/* golden-hour-loading-v2 */")) for (const [before, after] of [
  ["function YJ(o){let t=o.proxies", 'function YJ(o){if(!globalThis.GH_TUNE&&globalThis.GHBoot?.hydrateGrips("ar",o,()=>new a0,()=>new Ft))return;let t=o.proxies'],
  ["function m00(o){let t=o.proxies", 'function m00(o){if(!globalThis.GH_TUNE&&globalThis.GHBoot?.hydrateGrips("smg",o,()=>new a0,()=>new Ft))return;let t=o.proxies'],
  ["function at0(o){it0(o);let t=o.proxies", 'function at0(o){it0(o);if(!globalThis.GH_TUNE&&globalThis.GHBoot?.hydrateGrips("shotgun",o,()=>new a0,()=>new Ft))return;let t=o.proxies'],
]) {
  if (source.split(before).length !== 2) throw Error(`Expected one match: ${before}`);
  source = source.replace(before, after);
}
for (const [before, after] of [
  ["function ft0(){if(Bk)return Bk;let o=1024", 'function ft0(){if(Bk)return Bk;let ghTexture=globalThis.GHBoot?.restoreActorTexture("normal",r=>new Qs(r.data,r.width,r.height));if(ghTexture)return Bk=ghTexture;let o=1024'],
  ["function ut0(o,t){if(Uk[o])return Uk[o];let e=512", 'function ut0(o,t){if(Uk[o])return Uk[o];let ghTexture=globalThis.GHBoot?.restoreActorTexture("camo"+o,r=>new Qs(r.data,r.width,r.height));if(ghTexture)return Uk[o]=ghTexture;let e=512'],
]) {
  if (source.split(before).length !== 2) throw Error(`Expected one match: ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(path, marker + "\n" + source);
console.log("Applied guarded model, grip and actor texture hydration.");
