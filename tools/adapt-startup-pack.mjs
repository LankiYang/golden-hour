// Guarded renderer adapter: hydrates 38%/47%/80% startup assets from
// assets/startup-pack.bin + assets/grips.json (including pistol) +
// assets/armoury.json (including m200/rpk) and defers Armoury Studio (F7)
// WebGLRenderer creation until actually needed.
// Falls back cleanly to procedural synthesis if startup-pack.bin is absent.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { decodeOperators } from "../client/startup-geometry.js";
import { parseStartupPackHeader } from "../client/startup-pack.js";

export const marker = "/* golden-hour-startup-pack-v1 */";

function replaceOnce(source, target, replacement, label) {
  const parts = source.split(target);
  if (parts.length !== 2) {
    throw Error(`Expected exactly 1 match for ${label} (got ${parts.length - 1})`);
  }
  return parts[0] + replacement + parts[1];
}

function patchAoStyleFunction(source, fnName, cacheVar) {
  const fnHead = `function ${fnName}(){if(${cacheVar})return ${cacheVar};`;
  const start = source.indexOf(fnHead);
  if (start < 0) throw Error(`Cannot find ${fnName}`);
  const yMarker = "let y=(L,A,O,H,F,P,z={})=>{";
  const yIdx = source.indexOf(yMarker, start);
  const markStartMarker = 'let T=we(1024,512),S=T.getContext("2d");';
  const markStartIdx = source.indexOf(markStartMarker, yIdx);
  const markEndMarker = "M.mark=new $e({map:C,";
  const markEndIdx = source.indexOf(markEndMarker, markStartIdx);
  if (yIdx < 0 || markStartIdx < 0 || markEndIdx < 0) {
    throw Error(`Cannot locate texture/mark blocks in ${fnName}`);
  }

  const origTexBlock = source.slice(start + fnHead.length, yIdx);
  const origMarkBlock = source.slice(markStartIdx, markEndIdx);

  const patchedTexBlock =
    `let i,a,r,l,c,h,m,v,ghAo=globalThis.GHBoot?.restoreAoTextures?.(im=>new Es(im),{Bs,ts});` +
    `if(ghAo){({i,a,r,l,c,h,m,v}=ghAo)}else{` +
    origTexBlock
      .replace("let o=_n(4107),t=Re(99),e=256,s=new Float32Array(e*e);", "let o=_n(4107),t=Re(99),e=256,s=new Float32Array(e*e);")
      .replace("let i=", "i=")
      .replace(";let m=new Es(f);", ";m=new Es(f);")
      .replace(";let v=new Es(p);", ";v=new Es(p);") +
    `}`;

  const patchedMarkBlock =
    `let E,C,ghMark=ghAo&&globalThis.GHBoot?.restoreAoMark?.(im=>new Es(im),{ts});` +
    `if(ghMark){({C,E}=ghMark)}else{` +
    origMarkBlock
      .replace("let E={},_=", "E={};let _=")
      .replace(";let C=new Es(T);return C.anisotropy=8,C.colorSpace=ts,", ";C=new Es(T);C.anisotropy=8,C.colorSpace=ts;}") +
    `return `;

  return (
    source.slice(0, start + fnHead.length) +
    patchedTexBlock +
    source.slice(yIdx, markStartIdx) +
    patchedMarkBlock +
    source.slice(markEndIdx)
  );
}

export function adaptStartupPack(source) {
  if (source.includes(marker)) return source;

  let out = source;

  // 1. Pistol grips hydration (U00) + ImageBitmap support for actor textures (ft0, ut0)
  out = replaceOnce(
    out,
    "function U00(o){let t=B00(o)",
    'function U00(o){if(!globalThis.GH_TUNE&&globalThis.GHBoot?.hydrateGrips("pistol",o,()=>new a0,()=>new Ft))return;let t=B00(o)',
    "U00 pistol grips",
  );
  out = replaceOnce(
    out,
    'restoreActorTexture("normal",r=>new Qs(r.data,r.width,r.height))',
    'restoreActorTexture("normal",r=>r.image?new Es(r.image):new Qs(r.data,r.width,r.height))',
    "ft0 ImageBitmap support",
  );
  out = replaceOnce(
    out,
    'restoreActorTexture("camo"+o,r=>new Qs(r.data,r.width,r.height))',
    'restoreActorTexture("camo"+o,r=>r.image?new Es(r.image):new Qs(r.data,r.width,r.height))',
    "ut0 ImageBitmap support",
  );

  // 2. First-person hands & arms ($R: jI(CQ), ZI, XI)
  out = replaceOnce(
    out,
    ",d=jI(CQ),m=new Float32Array(Kg*3);",
    ",d=globalThis.GHBoot?.restoreArmsGeo?.(()=>new ne,(a,s,n)=>new Yt(a,s,n))||jI(CQ),m=new Float32Array(Kg*3);",
    "$R jI(CQ)",
  );
  out = replaceOnce(
    out,
    'typeof document<"u"&&(x=ZI(d.geometry,d.info),g=performance.now(),Object.assign(x,XI()));',
    'typeof document<"u"&&(x=globalThis.GHBoot?.restoreArmsAtlas?.(im=>new Es(im),{ts,hi,Ln,Ki})||ZI(d.geometry,d.info),g=performance.now(),Object.assign(x,globalThis.GHBoot?.restoreArmsSleeve?.((a,w,h)=>new Qs(a,w,h,Ls),im=>new Es(im),{Bs,ls,Ln})||XI()));',
    "$R ZI/XI",
  );

  // 3. Shared weapon material textures (ao, tp, TJ, _J, u00)
  out = patchAoStyleFunction(out, "ao", "QR");
  out = patchAoStyleFunction(out, "tp", "xR");
  out = replaceOnce(
    out,
    "function TJ(){let t=_n(7707)",
    "function TJ(){let gh=globalThis.GHBoot?.restoreP4Wear?.(im=>new Es(im),{Bs,ls,Ln});if(gh)return gh;let t=_n(7707)",
    "TJ P4 wear",
  );
  out = replaceOnce(
    out,
    "function _J(){let e=we(2048,1024)",
    "function _J(){let gh=globalThis.GHBoot?.restoreP4Mark?.(im=>new Es(im),{ts,Mat:$e,Dt});if(gh)return gh;let e=we(2048,1024)",
    "_J P4 marks",
  );
  out = replaceOnce(
    out,
    "function u00(){let t=_n(9109)",
    "function u00(){let gh=globalThis.GHBoot?.restoreBkWear?.(im=>new Es(im),{Bs,ls,Ln});if(gh)return gh;let t=_n(9109)",
    "u00 bk wear",
  );

  // 4. Bot camo textures (nJ) & detail maps (iJ)
  out = replaceOnce(
    out,
    "function nJ(o){let t=fA(o);if(t.tex)return t.tex;",
    "function nJ(o){let t=fA(o);if(t.tex)return t.tex;let gh=globalThis.GHBoot?.restoreCamo?.(o,im=>new Es(im),{Bs,ls,Ln,ts,hi});if(gh)return t.tex=gh;",
    "nJ camo",
  );
  out = replaceOnce(
    out,
    "function iJ(o){if(cA[o])return cA[o];",
    "function iJ(o){if(cA[o])return cA[o];let gh=globalThis.GHBoot?.restoreCamoDetail?.(o,im=>new Es(im),{Bs,ls,Ln});if(gh)return cA[o]=gh;",
    "iJ camo detail",
  );

  // 5. FX 3D noise (zL), sprites (UY), decal atlas (qY)
  out = replaceOnce(
    out,
    "function zL(o=64){if(x9)return x9;",
    "function zL(o=64){if(x9)return x9;let gh=o===64&&globalThis.GHBoot?.restoreNoise3D?.((d,s)=>new Y1(d,s,s,s),{Ls,Ho,ls,Bs,hi});if(gh)return x9=gh;",
    "zL 3D noise",
  );
  out = replaceOnce(
    out,
    "function UY(o){let t=we(o)",
    "function UY(o){let gh=globalThis.GHBoot?.restoreFxSprites?.(im=>new Es(im),{ls,hi});if(gh)return gh;let t=we(o)",
    "UY FX sprites",
  );
  out = replaceOnce(
    out,
    "function qY(o){let t=o/gb",
    "function qY(o){let gh=globalThis.GHBoot?.restoreDecalAtlas?.(im=>new Es(im),{ts,hi});if(gh)return gh;let t=o/gb",
    "qY decal atlas",
  );

  // 6. K9 dog textures (f7) & geometry (EB)
  out = replaceOnce(
    out,
    "function f7(){if(c7)return c7;",
    "function f7(){if(c7)return c7;let gh=globalThis.GHBoot?.restoreK9Textures?.(im=>new Es(im),{Bs,Ln,ls,ts,hi});if(gh)return c7=gh;",
    "f7 K9 textures",
  );
  out = replaceOnce(
    out,
    "function EB(o){if(mC)return mC;",
    "function EB(o){if(mC)return mC;let gh=globalThis.GHBoot?.restoreK9Geo?.(()=>new ne,(a,s,n)=>new Yt(a,s,n));if(gh)return mC=gh;",
    "EB K9 geometry",
  );

  // 7. Default AR viewmodel static mesh (GJ)
  out = replaceOnce(
    out,
    'function GJ(o,t){let e=o.muzzle==="none",s=`${e?1:0}|${o.stock}|${t?1:0}`,n=vO.get(s);if(!n){',
    'function GJ(o,t){let e=o.muzzle==="none",s=`${e?1:0}|${o.stock}|${t?1:0}`,n=vO.get(s);if(!n){let gh=globalThis.GHBoot?.restoreArGeo?.(s,()=>new ne,(a,i,r)=>new Yt(a,i,r));if(gh){vO.set(s,gh);return gh}',
    "GJ AR geometry",
  );

  // 8. Hotel HUD Minimap pre-baked floor plans
  out = replaceOnce(
    out,
    "this.cv=[c(),c()],this._plan(this.cv[0],t,e,0,null),this._plan(this.cv[1],t,e,3.8,this.cv[0]),",
    "this.cv=[c(),c()],globalThis.GHBoot?.restoreMinimap?.(this,t,e)||(this._plan(this.cv[0],t,e,0,null),this._plan(this.cv[1],t,e,3.8,this.cv[0])),",
    "Minimap prebaked floor plans",
  );

  // 9. Armoury Studio (F7) lazy WebGL2 renderer init
  out = replaceOnce(
    out,
    'let s=this.renderer=new Hm({canvas:this.canvas,alpha:!0,antialias:!0,powerPreference:"high-performance"});s.setPixelRatio(1),s.setClearColor(0,0),s.toneMapping=Tx,s.toneMappingExposure=1.5;let n=this.scene=new zr,i=new ou(s);n.environment=i.fromScene(new L7,.04).texture,i.dispose(),n.environmentIntensity=.95,',
    "this.renderer=null;let n=this.scene=new zr;n.environmentIntensity=.95,",
    "F7 lazy constructor",
  );
  out = replaceOnce(
    out,
    "_bakeFlat(t){let e=this.renderer,",
    '_ensureRenderer(){if(this.renderer)return this.renderer;let s=this.renderer=new Hm({canvas:this.canvas,alpha:!0,antialias:!0,powerPreference:"high-performance"});s.setPixelRatio(1),s.setClearColor(0,0),s.toneMapping=Tx,s.toneMappingExposure=1.5;let i=new ou(s);return this.scene.environment=i.fromScene(new L7,.04).texture,i.dispose(),s}_bakeFlat(t){let e=this._ensureRenderer(),',
    "F7 _bakeFlat lazy renderer",
  );
  out = replaceOnce(
    out,
    "_bakeShaded(t){let e=this.renderer,",
    "_bakeShaded(t){let e=this._ensureRenderer(),",
    "F7 _bakeShaded lazy renderer",
  );
  out = replaceOnce(
    out,
    "(r!==this.w||l!==this.h)&&(this.w=r,this.h=l,this.renderer.setSize(r,l,!1)),",
    "this._ensureRenderer(),(r!==this.w||l!==this.h)&&(this.w=r,this.h=l,this.renderer.setSize(r,l,!1)),",
    "F7 frame lazy renderer",
  );

  const firstLine = out.indexOf("\n");
  if (firstLine < 0) return marker + "\n" + out;
  return out.slice(0, firstLine + 1) + marker + "\n" + out.slice(firstLine + 1);
}

export function rekeyBinaryHeader(buf, magicExpected, oldSource, newSource) {
  const isGHSP = magicExpected === 0x50534847;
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
  const after = adaptStartupPack(before);
  if (before === after) {
    console.log("Startup pack renderer hooks already applied.");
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
  rekeyBinaryHeader(operators, 0, previous, next);
  decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);

  const startupPackURL = new URL("assets/startup-pack.bin", root);
  if (fs.existsSync(startupPackURL)) {
    const startupPack = fs.readFileSync(startupPackURL);
    parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), previous);
    rekeyBinaryHeader(startupPack, 0x50534847, previous, next);
    parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), next);
    updates.push([startupPackURL, startupPack]);
  }

  for (const [file, contents] of [...updates, [operatorsURL, operators], [target, after]]) {
    fs.writeFileSync(file, contents);
  }
  console.log("Applied startup-pack renderer hooks and rekeyed all startup assets.");
}
