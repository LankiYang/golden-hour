import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { adaptPerfFeel, marker } from "./adapt-perf-feel.mjs";

test("shipped renderer includes perf & feel v2 optimizations, prop stability fixes, and is idempotent", () => {
  const source = fs.readFileSync(new URL("../dist/game.js", import.meta.url), "utf8");
  assert.ok(source.includes(marker), "v2 marker present in dist/game.js");
  assert.equal(adaptPerfFeel(source), source, "adapter is idempotent");
  assert.match(source, /antialias:"auto".*renderVersion:4/, "defaults antialias to auto with renderVersion 4");
  assert.match(source, /renderVersion<3\)\{_s\.antialias==="enhanced"&&\(_s\.antialias="auto"\)/, "migrates saved enhanced AA to auto");
  assert.match(source, /renderVersion<4\)\{_s\.quality==="auto"&&\(_s\.renderScale=globalThis\.GHBoot\?\.defaultRenderScale\?\.\(\)\?\?\.85\)/, "migrates auto renderScale on renderVersion 4");
  assert.match(source, /if \(uEdgeAA > 0\.0\) \{[\s\S]{0,200}\}\s*if \(uSharpen > 0\.0\) \{/, "runs sharpen after edgeAA instead of skipping it");
  assert.match(source, /low:\{scale:\.7,samples:0,shadow:512,shadowHz:2,reflectionHz:0,bloom:!1,sharpen:\.46,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:1024,fxK:\.42,vmblur:0\}/, "low tier uses lightweight 2Hz shadow and 1024 atlas");
  assert.match(source, /medium:\{scale:\.85,samples:0,shadow:1024,shadowHz:6,reflectionHz:0,bloom:!1,sharpen:\.4,maxDpr:1,ao:!1,refl:0,rays:0,soft:!1,vol:0,distort:!1,mblur:0,dirt:0,streak:0,dof:0,atlas:1024,fxK:\.58,vmblur:0\}/, "medium tier uses balanced 6Hz shadow and 1024 atlas");
  assert.match(source, /high:\{scale:1,samples:0,shadow:2048,shadowHz:20,reflectionHz:20,bloom:!0,sharpen:\.28,maxDpr:1\.25,ao:!1,/, "high tier avoids 4x MSAA, 4K@60Hz shadows, and 4th-pass GTAO");
  assert.match(source, /this\.time-this\._reflectAt>=1\/\(this\.q\.reflectionHz\|\|60\)/, "throttles reflections using reflectionHz");
  assert.match(source, /if\(document\.hidden\|\|Je\.state!=="playing"\)/, "uncaps active gameplay rAF cadence");
  assert.match(source, /g\.onQuality&&g\.onQuality\(f0,n\.quality\)/, "notifies hotel quality callback");
  assert.match(source, /iters:5,damp:\.984,fric:\.18,/, "props use realistic damping and contact friction");
  assert.match(source, /Math\.max\(\.5,Math\.min\(1\.05,s\/\(this\.hPrev\|\|s\)\)\)/, "clamps Verlet dt ratio against frame hitches");
  assert.match(source, /ghMax=12\*e/, "caps prop vertex displacement speed");
  assert.match(source, /ghLin=t\.type==="box"\?Math\.hypot\(t\.pvx\|\|0,t\.pvy\|\|0,t\.pvz\|\|0\)\/e:99/, "puts corner-wedged spinning props to sleep");
  assert.match(source, /du\.lengthSq\(\)>1e-6&&pu\.lengthSq\(\)>1e-6/, "guards _syncBox against degenerate orthonormal basis");
  assert.match(source, /ghVx=Math\.max\(-6,Math\.min\(6,a\|\|0\)\)/, "clamps pushFrom player velocity and impulse");
  assert.match(source, /n\.name="body",n\.castShadow=!globalThis\.__ghLowShadow,n\.receiveShadow=!0,n\.frustumCulled=!0/, "enables operator frustum culling and low-tier shadow skip");
  assert.match(source, /this\.body\.boundingSphere\.center\.copy\(a\)/, "updates operator boundingSphere from live pelvis");
  assert.match(source, /_simSingles\(t,e,s,n\)\{if\(!t\.live\)\{e\.visible=!1;return\}e\.visible=!0;/, "hides idle physics debris and casing pools");
});
