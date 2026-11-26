// Guarded renderer adapter: eliminates forced 4x RGBA16F MSAA on Low/Med/High,
// fixes the mutually-exclusive EdgeAA/Sharpen shader bug so Low/Medium stay crisp,
// rebalances High/Ultra tiers (removing the 4th full-scene GTAO G-buffer pass from High,
// throttling High/Ultra shadow & planar reflection rates, and protecting mobile),
// and uncaps playing framerate to native display refresh (120Hz/144Hz) for crisp aim feel.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { decodeOperators } from "../client/startup-geometry.js";
import { parseStartupPackHeader } from "../client/startup-pack.js";

export const marker = "/* golden-hour-perf-feel-v1 */";

function replaceOnce(source, target, replacement, label) {
  const parts = source.split(target);
  if (parts.length !== 2) {
    throw Error(`Expected exactly 1 match for ${label} (got ${parts.length - 1})`);
  }
  return parts[0] + replacement + parts[1];
}

export function adaptPerfFeel(source) {
  if (source.includes(marker)) return source;

  let out = source;

  // 1. Default antialias: "enhanced" -> "auto" (stops forcing 4x MSAA RGBA16F on Low/Med/High),
  //    migrate saved users via renderVersion: 3, and cap mobile enhanced MSAA to 2x.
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

  // 2. Fix final post shader: EdgeAA and Sharpen were mutually exclusive (`else if`),
  //    which disabled sharpening whenever antialias !== "off" and made Low/Medium blurry.
  out = replaceOnce(
    out,
    `      } else if (uEdgeAA > 0.0) {\n        vec3 sceneColor = texture2D(tDiffuse, uv).rgb;\n        col += smoothEdges(uv, sceneColor) - sceneColor;\n      } else if (uSharpen > 0.0) {\n        vec2 px = 1.0 / uRes;\n        vec3 n = texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb\n               + texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb + texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb;\n        vec3 d = col - n * 0.25;\n        col += clamp(d, -0.25, 0.25) * uSharpen;\n      }`,
    `      } else {\n        if (uEdgeAA > 0.0) {\n          vec3 sceneColor = texture2D(tDiffuse, uv).rgb;\n          col += smoothEdges(uv, sceneColor) - sceneColor;\n        }\n        if (uSharpen > 0.0) {\n          vec2 px = 1.0 / uRes;\n          vec3 n = texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb\n                 + texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb + texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb;\n          vec3 d = col - n * 0.25;\n          col += clamp(d, -0.25, 0.25) * uSharpen;\n        }\n      }`,
    "run sharpen after edgeAA in final shader",
  );

  // 3. Rebalance quality tiers (c9):
  //    - Low/Medium get stronger sharpening so lower render scales stay crisp.
  //    - High drops the redundant 4th full-scene GTAO G-buffer pass (Hotel already has
  //      baked vertex AO + 3D GI light volume), drops 4x MSAA -> 0 (uses EdgeAA+Sharpen),
  //      uses 2048@20Hz soft shadows instead of 4096@60Hz, and desktop 0.35@20Hz planar
  //      reflections (0 on mobile).
  //    - Ultra uses 2x desktop MSAA (0 mobile), 2048@30Hz shadows, 30Hz reflections,
  //      and lighter desktop-only GTAO.
  out = replaceOnce(
    out,
    'var c9={low:{scale:.7,samples:0,shadow:512,shadowHz:5,reflectionHz:0,bloom:!1,sharpen:.35,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:globalThis.GHBoot?.policy.mobile?1024:2048,fxK:.55,vmblur:0},medium:{scale:.85,samples:0,shadow:1024,shadowHz:10,reflectionHz:0,bloom:!1,sharpen:.3,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:2048,fxK:.7,vmblur:0},high:{scale:1,samples:4,shadow:4096,bloom:!0,sharpen:.22,maxDpr:1.25,ao:!0,refl:.5,rays:40,soft:!0,vol:20,distort:!0,mblur:8,dirt:.34,streak:.3,dof:1,atlas:4096,fxK:1,vmblur:9},ultra:{scale:1,samples:4,shadow:4096,bloom:!0,sharpen:.15,maxDpr:2,ao:!0,refl:.75,rays:56,soft:!0,vol:28,distort:!0,mblur:12,dirt:.34,streak:.3,dof:1,atlas:4096,fxK:1,vmblur:13}}',
    'var c9={low:{scale:.7,samples:0,shadow:512,shadowHz:5,reflectionHz:0,bloom:!1,sharpen:.44,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:globalThis.GHBoot?.policy.mobile?1024:2048,fxK:.55,vmblur:0},medium:{scale:.85,samples:0,shadow:1024,shadowHz:10,reflectionHz:0,bloom:!1,sharpen:.38,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:2048,fxK:.7,vmblur:0},high:{scale:1,samples:0,shadow:2048,shadowHz:20,reflectionHz:20,bloom:!0,sharpen:.28,maxDpr:1.25,ao:!1,refl:globalThis.GHBoot?.policy.mobile?0:.35,rays:16,soft:!0,vol:10,distort:!0,mblur:6,dirt:.28,streak:.25,dof:1,atlas:2048,fxK:.9,vmblur:0},ultra:{scale:1,samples:globalThis.GHBoot?.policy.mobile?0:2,shadow:2048,shadowHz:30,reflectionHz:30,bloom:!0,sharpen:.22,maxDpr:1.5,ao:!globalThis.GHBoot?.policy.mobile,refl:globalThis.GHBoot?.policy.mobile?.25:.5,rays:24,soft:!0,vol:14,distort:!0,mblur:8,dirt:.34,streak:.3,dof:1,atlas:4096,fxK:1,vmblur:6}}',
    "rebalanced c9 quality tiers",
  );

  // 4. Honor q.reflectionHz across all quality tiers (previously only throttled medium!).
  out = replaceOnce(
    out,
    '(this.quality!=="medium"||!this._reflectAt||this.time-this._reflectAt>=1/30)',
    '(!this._reflectAt||this.time-this._reflectAt>=1/(this.q.reflectionHz||60))',
    "honor reflectionHz on high/ultra",
  );

  // 5. Cut Ultra GTAO sample count in half (16+12 -> 8+6) so Ultra stays smooth too.
  out = replaceOnce(
    out,
    'u.updateGtaoMaterial({radius:.55,distanceExponent:1.6,thickness:1.4,distanceFallOff:1,scale:1.25,samples:16,screenSpaceRadius:!1}),u.updatePdMaterial({lumaPhi:10,depthPhi:2.2,normalPhi:3.2,radius:7,radiusExponent:1.6,rings:2,samples:12})',
    'u.updateGtaoMaterial({radius:.55,distanceExponent:1.6,thickness:1.4,distanceFallOff:1,scale:1.25,samples:8,screenSpaceRadius:!1}),u.updatePdMaterial({lumaPhi:10,depthPhi:2.2,normalPhi:3.2,radius:6,radiusExponent:1.6,rings:1,samples:6})',
    "lighter GTAO sampling on ultra",
  );

  // 6. Uncap active gameplay framerate to native display refresh (90/120/144/165Hz)
  //    instead of skipping rAF frames at 60Hz, eliminating input latency & micro-stutter.
  out = replaceOnce(
    out,
    'let ghInterval=1000/(document.hidden?5:Je.state==="playing"?60:Je.state==="paused"||Je.state==="over"?20:30);if(ghNow+.5<ghNextFrame)return;ghNextFrame=Math.max(ghNextFrame+ghInterval,ghNow+ghInterval*.2);',
    'if(document.hidden||Je.state!=="playing"){let ghInterval=1000/(document.hidden?5:Je.state==="paused"||Je.state==="over"?20:30);if(ghNow+.5<ghNextFrame)return;ghNextFrame=Math.max(ghNextFrame+ghInterval,ghNow+ghInterval*.2)}else ghNextFrame=ghNow;',
    "uncap active gameplay rAF cadence",
  );

  // 7. Update UI preset descriptions to match actual balanced presets.
  out = replaceOnce(
    out,
    'high:"Full resolution, 4\\xD7 MSAA, ambient occlusion and 4K sun shadows. Recommended.",ultra:"High, plus sharper reflections, denser light shafts and up to 2\\xD7 pixel density on high-DPI displays."',
    'high:"高档特效：2K柔和阴影(20Hz)、泛光与体积光束、PC端地面反射(20Hz)；兼顾画质与流畅帧率。",ultra:"极高特效：2K阴影(30Hz)、桌面端2×MSAA与环境光遮蔽、高清反射与密集光束。"',
    "update high/ultra preset descriptions",
  );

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
    console.log("Perf & feel renderer adapter already applied.");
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
  console.log("Applied perf & feel renderer adapter and rekeyed all startup assets.");
}
