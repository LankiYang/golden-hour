import { test } from "node:test";
import assert from "node:assert/strict";
import { installRuntimeDiagnostics } from "./runtime-diagnostics.js";

test("local diagnostics retain bounded samples and coalesce an error storm across reloads", () => {
  const win = new EventTarget(), doc = new EventTarget();
  let time = 1000, raw = "", writes = 0;
  const storage = { getItem: () => raw, setItem(_key, value) { raw = value; writes++; } };
  const first = installRuntimeDiagnostics({ win, doc, version: "test", profile: "mobile", storage, now: () => time });
  for (let i = 0; i < 1000; i++) first.record("error", "same error");
  assert.equal(writes, 1, "error storms must not synchronously write every frame");
  assert.equal(first.report().current.events[0].count, 1000);
  for (let i = 0; i < 30; i++) {
    time += 15000;
    first.record("error", String(i));
    first.sample({ mode: "playing", textures: i, heapBytes: 5000, token: "never persist" });
  }
  win.dispatchEvent(new Event("pagehide"));
  assert.ok(raw.length < 16384);
  assert.ok(!raw.includes("token"));
  first.dispose();
  const second = installRuntimeDiagnostics({ win, doc, version: "next", storage, now: () => time });
  const report = second.report();
  assert.equal(report.previous.events.length, 12);
  assert.equal(report.previous.samples.length, 10);
  assert.equal(report.previous.lifecycle, "closed");
  assert.equal(report.previous.samples.at(-1).textures, 29);
  assert.ok(!("previous" in report.previous), "previous sessions must not nest without limit");
  second.dispose();
});

test("unavailable storage and corrupt previous diagnostics do not block gameplay", () => {
  const win = new EventTarget(), doc = new EventTarget();
  const diagnostics = installRuntimeDiagnostics({ win, doc, storage: {
    getItem() { throw Error("disabled"); }, setItem() { throw Error("quota"); },
  } });
  const error = new Event("error");
  Object.defineProperty(error, "message", { value: "x".repeat(10000) });
  win.dispatchEvent(error);
  doc.dispatchEvent(new Event("webglcontextlost"));
  assert.equal(diagnostics.report().current.events[0].detail.length, 240);
  assert.equal(diagnostics.report().current.events[1].type, "webgl-lost");
  assert.equal(diagnostics.report().previous, null);
  diagnostics.dispose();
});
