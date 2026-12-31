import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { DirectionalLight, Scene, Texture, WebGLRenderTarget } from "three";
import { createWebGLContext, contextDiagnostics, installWebGLRecovery } from "./webgl-context.js";

class Canvas extends EventTarget {
  constructor(select) {
    super();
    this.select = select;
    this.requests = 0;
  }
  getContext(type, attributes) {
    this.requests++;
    return this.select(type, attributes, this);
  }
}

function context({ renderer = "ANGLE (Intel, Intel UHD Graphics, D3D11)", exposed = true, powerPreference = "default" } = {}) {
  return {
    lost: false,
    RENDERER: 0x1f01,
    isContextLost() { return this.lost; },
    getContextAttributes() { return { powerPreference }; },
    getExtension() { return exposed ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null; },
    getParameter(parameter) { return parameter === 0x9246 ? renderer : "WebKit WebGL"; },
  };
}

function emit(canvas, name, statusMessage) {
  const event = new Event(name, { cancelable: true });
  if (statusMessage) Object.defineProperty(event, "statusMessage", { value: statusMessage });
  canvas.dispatchEvent(event);
  return event;
}

test("hardware preference falls back to default hardware without weakening framebuffer requirements", () => {
  const gl = context();
  const canvas = new Canvas((_type, options) => {
    assert.equal(options.depth, false);
    assert.equal(options.stencil, true);
    assert.equal(options.alpha, false);
    assert.equal(options.antialias, true);
    assert.equal(options.preserveDrawingBuffer, true);
    if (options.powerPreference === "high-performance") throw Error("Discrete adapter unavailable");
    return options.failIfMajorPerformanceCaveat ? gl : null;
  });
  assert.equal(createWebGLContext(canvas, "webgl2", {
    depth: false, stencil: true, alpha: false, antialias: true, preserveDrawingBuffer: true,
  }), gl);
  const diagnostic = contextDiagnostics(canvas);
  assert.equal(diagnostic.strategy, "default-hardware");
  assert.equal(diagnostic.powerPreference, "default");
  assert.equal(diagnostic.status, "ready");
  assert.equal(diagnostic.software, false);
  assert.match(diagnostic.renderer, /Intel UHD/);
  assert.equal(diagnostic.attempts.length, 2);
  assert.match(diagnostic.attempts[0].reason, /Discrete adapter unavailable/);
});

test("strict hardware rejection still permits a software WebGL2 context", () => {
  const gl = context({ renderer: "ANGLE (Google, Vulkan SwiftShader Device (Subzero))" });
  const canvas = new Canvas((_type, options, target) => {
    if (options.failIfMajorPerformanceCaveat) {
      emit(target, "webglcontextcreationerror", "Major performance caveat");
      return null;
    }
    return gl;
  });
  assert.equal(createWebGLContext(canvas, "webgl2", { failIfMajorPerformanceCaveat: true }), gl);
  const diagnostic = contextDiagnostics(canvas);
  assert.equal(diagnostic.strategy, "compatible");
  assert.equal(diagnostic.software, true);
  assert.deepEqual(diagnostic.attempts.map(({ strategy }) => strategy), [
    "high-performance-hardware", "default-hardware", "compatible",
  ]);
  assert.equal(diagnostic.attempts[0].reason, "Major performance caveat");
});

test("privacy-restricted renderer disclosure remains unknown, even after strict hardware selection", () => {
  const gl = context({ exposed: false, powerPreference: "high-performance" });
  const canvas = new Canvas(() => gl);
  createWebGLContext(canvas, "webgl2");
  const diagnostic = contextDiagnostics(canvas);
  assert.equal(diagnostic.software, null);
  assert.equal(diagnostic.powerPreference, "high-performance");
});

test("all failures remain explicit and bounded across Three diagnostic calls", () => {
  const canvas = new Canvas((_type, _options, target) => {
    emit(target, "webglcontextcreationerror", "x".repeat(1000));
    return null;
  });
  for (let i = 0; i < 8; i++) assert.equal(createWebGLContext(canvas, "webgl2"), null);
  const diagnostic = contextDiagnostics(canvas);
  assert.equal(canvas.requests, 3);
  assert.equal(diagnostic.status, "failed");
  assert.equal(diagnostic.strategy, null);
  assert.equal(diagnostic.software, null);
  assert.match(diagnostic.error, /WebGL 2 creation failed/);
});

test("successful canvas reuse returns its one existing context without changing strategy", () => {
  const gl = context();
  const canvas = new Canvas(() => gl);
  assert.equal(createWebGLContext(canvas, "webgl2"), gl);
  assert.equal(createWebGLContext(canvas, "webgl2", { antialias: true }), gl);
  assert.equal(canvas.requests, 1);
  assert.equal(createWebGLContext(canvas, "webgl"), null);
});

test("WebGL1 is not claimed as a usable fallback", () => {
  const canvas = new Canvas(() => { throw Error("Must not request WebGL1"); });
  assert.equal(createWebGLContext(canvas, "webgl"), null);
  assert.equal(canvas.requests, 0);
  assert.match(contextDiagnostics(canvas).error, /requires WebGL 2/);
  assert.equal(contextDiagnostics(new Canvas(() => null)), null);
});

function game(restoreEnvironment = async () => {}, models) {
  const gl = context();
  const canvas = new Canvas(() => gl);
  createWebGLContext(canvas, "webgl2");
  const input = { fire: true };
  const gh = {
    G: { state: "playing" },
    debug: {
      ctx: { hud: { menus: { cb: { onResume() { gh.G.state = "playing"; } } } } },
      gfx: {
        renderer: { domElement: canvas, shadowMap: {}, setRenderTarget() {} },
        scene: { traverse() {} }, vmScene: { traverse() {} },
        _build() {}, resize() {}, snapExposure() {}, render() {}, restoreEnvironment,
      },
    },
  };
  const suspend = () => { input.fire = false; gh.G.state = "paused"; };
  const recovery = installWebGLRecovery({ ...gh.debug, game: gh.G, models }, suspend);
  return { gl, canvas, gh, input, recovery, resume: () => gh.debug.ctx.hud.menus.cb.onResume() };
}

test("native passes, lobby and world release old GPU handles before the restored context rebuilds", async () => {
  const lobbyScene = new Scene();
  const { gl, gh, canvas, recovery } = game(undefined, { lobbyScene });
  const { gfx } = gh.debug;
  gfx.scene = new Scene();
  gfx.vmScene = new Scene();
  const light = new DirectionalLight();
  light.shadow.autoUpdate = false;
  lobbyScene.add(light);
  const released = [];
  const record = name => released.push([name, gl.lost]);
  const target = name => {
    const rt = new WebGLRenderTarget(4, 4);
    rt.addEventListener("dispose", () => record(name));
    return rt;
  };
  gfx.composer = { passes: [{ dispose: () => record("pass") }], dispose: () => record("composer") };
  const environment = target("environment");
  gfx._environmentTargets = [environment, target("outside")];
  gfx.scene.environment = gfx.vmScene.environment = environment.texture;
  gfx.fx = { atlas: { rt: target("atlas"), ready: true } };
  lobbyScene.background = new Texture({ close: () => record("closed") });
  lobbyScene.background.addEventListener("dispose", () => record("backdrop"));
  light.shadow.map = target("shadow");
  light.shadow.mapPass = target("blur");
  gfx._build = () => record(gfx.fx.atlas.ready ? "stale atlas" : "rebuild");
  gl.lost = true;
  emit(canvas, "webglcontextlost");
  const expected = ["pass", "composer", "environment", "outside", "atlas", "backdrop", "shadow", "blur"];
  assert.deepEqual(released.slice().sort(), expected.map(name => [name, true]).sort());
  assert.equal(light.shadow.needsUpdate, true);
  assert.equal(light.shadow.map, null);
  assert.equal(light.shadow.mapPass, null);
  gl.lost = false;
  emit(canvas, "webglcontextrestored");
  await setImmediate();
  assert.deepEqual(released.slice(expected.length), [["rebuild", false]]);
  assert.equal(contextDiagnostics(canvas).status, "restored");
  recovery.dispose();
});

test("context loss pauses local play, blocks resume until restored, and never resumes fire automatically", async () => {
  let finish;
  const state = game(() => new Promise((resolve) => { finish = resolve; }));
  state.gl.lost = true;
  assert.equal(emit(state.canvas, "webglcontextlost").defaultPrevented, true);
  assert.equal(state.gh.G.state, "paused");
  assert.equal(state.input.fire, false);
  state.resume();
  assert.equal(state.gh.G.state, "paused");
  assert.equal(contextDiagnostics(state.canvas).status, "lost");
  state.gl.lost = false;
  emit(state.canvas, "webglcontextrestored");
  await setImmediate();
  assert.equal(contextDiagnostics(state.canvas).status, "restoring");
  state.resume();
  assert.equal(state.gh.G.state, "paused");
  finish();
  await setImmediate();
  assert.equal(contextDiagnostics(state.canvas).status, "restored");
  assert.equal(contextDiagnostics(state.canvas).startupLoss, false);
  assert.equal(state.gh.G.state, "paused");
  assert.equal(state.input.fire, false);
  state.resume();
  assert.equal(state.gh.G.state, "playing");
  assert.equal(state.input.fire, false);
  state.recovery.dispose();
});

test("a second loss during asynchronous recovery cannot publish an obsolete successful restore", async () => {
  let finish;
  const state = game(() => new Promise((resolve) => { finish = resolve; }));
  state.gl.lost = true;
  emit(state.canvas, "webglcontextlost");
  state.gl.lost = false;
  emit(state.canvas, "webglcontextrestored");
  await setImmediate();
  state.gl.lost = true;
  emit(state.canvas, "webglcontextlost");
  finish();
  await setImmediate();
  assert.equal(contextDiagnostics(state.canvas).status, "lost");
  assert.equal(state.gh.G.state, "paused");
  state.recovery.dispose();
});

test("resource rebuild failure is explicit and does not enable resume", async () => {
  const state = game(async () => { throw Error("Environment capture failed"); });
  state.gl.lost = true;
  emit(state.canvas, "webglcontextlost");
  state.gl.lost = false;
  emit(state.canvas, "webglcontextrestored");
  await setImmediate();
  assert.equal(contextDiagnostics(state.canvas).status, "failed");
  assert.equal(contextDiagnostics(state.canvas).error, "Environment capture failed");
  state.resume();
  assert.equal(state.gh.G.state, "paused");
  state.recovery.dispose();
});

test("loss before recovery installation is visible to bootstrap diagnostics", () => {
  const gl = context();
  const canvas = new Canvas(() => gl);
  createWebGLContext(canvas, "webgl2");
  gl.lost = true;
  emit(canvas, "webglcontextlost", "GPU reset during shader compilation");
  assert.equal(contextDiagnostics(canvas).startupLoss, true);
  assert.equal(contextDiagnostics(canvas).lossCount, 1);
  gl.lost = false;
  emit(canvas, "webglcontextrestored");
  assert.equal(contextDiagnostics(canvas).status, "restored");
  assert.equal(contextDiagnostics(canvas).startupLoss, true);
});
