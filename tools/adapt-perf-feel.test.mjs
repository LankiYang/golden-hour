import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { adaptPerfFeel, marker } from "./adapt-perf-feel.mjs";

test("shipped renderer includes perf & feel optimizations and is idempotent", () => {
  const source = fs.readFileSync(new URL("../dist/game.js", import.meta.url), "utf8");
  assert.ok(source.includes(marker), "marker present in dist/game.js");
  assert.equal(adaptPerfFeel(source), source, "adapter is idempotent");
  assert.match(source, /antialias:"auto".*renderVersion:3/, "defaults antialias to auto with renderVersion 3");
  assert.match(source, /renderVersion<3\)\{_s\.antialias==="enhanced"&&\(_s\.antialias="auto"\)/, "migrates saved enhanced AA to auto");
  assert.match(source, /if \(uEdgeAA > 0\.0\) \{[\s\S]{0,200}\}\s*if \(uSharpen > 0\.0\) \{/, "runs sharpen after edgeAA instead of skipping it");
  assert.match(source, /high:\{scale:1,samples:0,shadow:2048,shadowHz:20,reflectionHz:20,bloom:!0,sharpen:\.28,maxDpr:1\.25,ao:!1,/, "high tier avoids 4x MSAA, 4K@60Hz shadows, and 4th-pass GTAO");
  assert.match(source, /this\.time-this\._reflectAt>=1\/\(this\.q\.reflectionHz\|\|60\)/, "throttles reflections using reflectionHz");
  assert.match(source, /if\(document\.hidden\|\|Je\.state!=="playing"\)/, "uncaps active gameplay rAF cadence");
});
