// Run from the project root against tools/qa-local/server.go. One tab, one
// in-memory profile, alternating manual WebRTC rooms and offline TDM training.
// node tools/qa-local/network-cycle.mjs --quick
// node tools/qa-local/network-cycle.mjs --engine --map=killhouse --repeat=3
// node tools/qa-local/network-cycle.mjs --engine --quick --warmup=2 --repeat=6 --heap-objects
// node tools/qa-local/network-cycle.mjs --map killhouse,hotel --repeat 4
// node tools/qa-local/network-cycle.mjs --repeat=6 --heap-sample --retainers
import assert from 'node:assert/strict';
import { mkdir, statfs, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { configureGraphics, readRoomDiagnostics, startRoom, waitForMenu } from './browser.mjs';
import { recordHeapObjects } from './heap-objects.mjs';

const { values } = parseArgs({ options: {
  quick: { type: 'boolean' }, engine: { type: 'boolean' }, map: { type: 'string' }, repeat: { type: 'string' },
  warmup: { type: 'string' },
  'heap-sample': { type: 'boolean' }, 'heap-objects': { type: 'boolean' }, retainers: { type: 'boolean' },
} });
// Exercise both the GLB adapter and the baked hotel without reloading the page.
const maps = (values.map ?? (values.quick ? 'killhouse' : 'killhouse,hotel')).split(',');
const repeat = Number(values.repeat ?? (values.quick ? 2 : 4));
assert.ok(Number.isSafeInteger(repeat) && repeat >= 1, '--repeat must be a positive integer');
// Additional *complete* rounds: still check teardown, retain raw readings and
// count every connection. No shader precompilation or synthetic allocation.
const warmup = Number(values.warmup ?? 0), total = warmup + repeat;
assert.ok(Number.isSafeInteger(total) && Number.isSafeInteger(warmup) && warmup >= 0,
  '--warmup must be a non-negative integer');
assert.ok(values.engine || !warmup, '--warmup requires --engine');
assert.ok(maps.every(id => /^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)), 'Expected comma-separated TDM map IDs');
assert.equal(new Set(maps).size, maps.length, 'Choose each map once, use --repeat for more rounds');
const base = 'http://127.0.0.1:18095';
const url = base + (values.engine ? '/?runtime=engine' : '/?online=engine') + '&transport=webrtc';
const out = '.local/integration/network-cycle-' + Date.now();
const report = { url, maps, repeat, started: new Date(), ok: false,
  samples: [], errors: [], blocked: [], warnings: [], issues: [], workers: [], trends: [] };
if (values.engine) Object.assign(report, { warmup, total });
const domKeys = ['documents', 'nodes', 'jsEventListeners'];
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2) + '\n');
let browser, page, cdp, step = 'launch';
const click = selector => page.locator(selector).first().click({ timeout: 12000 });
const wait = (fn, arg, timeout = 60000) =>
  page.waitForFunction(fn, arg, { timeout, polling: 65 }).then(handle => handle.dispose());
const workerName = worker => new URL(worker.url()).pathname.split('/').at(-1);
function check(value, reason) {
  if (value) return;
  report.issues.push([step, reason]);
  console.error(step, reason);
}
async function freeSpace() {
  const fs = await statfs(out);
  if (fs.bavail * fs.bsize < 120 * 1048576) throw Error('Low disk space, stopping test');
}

function fixtures(engine) {
  if (location.origin !== 'http://127.0.0.1:18095') return;
  const cloud = {};
  Object.defineProperty(document, 'referrer', { value: 'https://www.bilibilitoy.com/offline-qa' });
  window.toy = {
    isSupport: async () => true,
    getUserProfile: async () => ({ nickname: 'QA-Cycle', toyOpenId: 'toid_v1_k01_' + 'Y'.repeat(44) }),
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async fields => { Object.assign(cloud, fields); },
    getMyRank: async () => ({ ranked: false }), submitScore: async () => {}, getRankList: async () => [],
    getAuthorRelation: async () => ({ status: 'ok', data: { isFollowing: true, isAuthor: false } }),
    getVideoUserActions: async () => ({ status: 'ok', items: [] }), navigate: async () => {},
  };
  const qa = window.cycleQA = { opened: 0, closed: 0, losses: 0, protocol: null, refs: [] };
  if (engine) {
    // Count distinct WebGL contexts, including transient or detached canvas
    // elements. HUD swatches and icons legitimately create 2D contexts.
    const get = HTMLCanvasElement.prototype.getContext, seen = new WeakSet();
    qa.contexts = qa.previewFrames = 0;
    const programs = qa.glPrograms = { created: 0, deleted: 0 };
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      const context = get.call(this, type, ...args);
      if (context && /webgl/i.test(type) && !seen.has(context)) {
        seen.add(context);
        ++qa.contexts;
        // Browser heap graphs can still show native wrappers after delete.
        // Count the actual calls separately, without retaining GL handles.
        const live = new WeakSet(), { createProgram, deleteProgram } = context;
        context.createProgram = function() {
          const program = createProgram.call(this);
          if (program) { live.add(program); ++programs.created; }
          return program;
        };
        context.deleteProgram = function(program) {
          deleteProgram.call(this, program);
          if (live.delete(program)) ++programs.deleted;
        };
      }
      return context;
    };
  }
  document.addEventListener('webglcontextlost', () => ++qa.losses, true);
  window.WebTransport = undefined;
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(config) {
      if (config?.iceServers?.length) throw Error('Local transport only');
      super(config);
      ++qa.opened;
      this.counts = qa.protocol = { hello: 0, welcome: 0, start: 0, 'round-start': 0, 'scene-ready': 0,
        leave: 0, left: 0, error: 0, phases: [] };
    }
    setRemoteDescription(description) {
      const candidates = description.sdp.split(/\r?\n/).filter(line => line.startsWith('a=candidate:'));
      if ((engine && !candidates.length) || candidates.some(line => !['127.0.0.1', '::1'].includes(line.split(/\s+/)[4])))
        throw Error('Expected a loopback WebRTC answer');
      return super.setRemoteDescription(description);
    }
    createDataChannel(label, options) {
      const channel = super.createDataChannel(label, options);
      if (label !== 'reliable') return channel;
      const counts = this.counts, decoder = new TextDecoder();
      // Keep only counts, phase changes and the room key for the loopback test timer.
      const observe = data => {
        const text = typeof data === 'string' ? data : decoder.decode(data);
        for (const line of text.trim().split('\n')) {
          const { type, phase, room } = JSON.parse(line);
          if (engine && type === 'welcome') qa.room = room;
          if (typeof counts[type] === 'number') counts[type]++;
          if (type === 'room' && counts.phases.at(-1) !== phase) counts.phases.push(phase);
        }
      };
      channel.addEventListener('message', event => observe(event.data));
      const send = channel.send;
      channel.send = function(data) { send.call(this, data); observe(data); };
      return channel;
    }
    close() {
      const wasOpen = this.signalingState !== 'closed';
      super.close();
      if (wasOpen && this.signalingState === 'closed') ++qa.closed;
    }
  };
}

// Observe the real main-pass scenes. A weak reference lets the next GC reclaim
// a disposed level, and excludes HUD/viewmodel draws and off-screen passes.
function watchRenderer() {
  const qa = window.cycleQA, host = qa.runtime ?? GH.debug, r = host.gfx.renderer, render = r.render;
  Object.assign(qa, { r, gl: r.getContext(), canvas: r.domElement, homeFrames: 0, worldFrames: 0 });
  r.render = function(scene, camera) {
    const onScreen = !this.getRenderTarget() && scene.isScene && camera.isPerspectiveCamera;
    const result = render.call(this, scene, camera);
    if (onScreen && camera.far > 100) {
      if (qa.world?.deref() !== scene) qa.world = new WeakRef(scene);
      qa.worldFrames++;
    } else if (onScreen && host.ctx.hud.menus.page === 'main' && camera.far > 5) {
      if (qa.home?.deref() !== scene) qa.home = new WeakRef(scene);
      qa.homeFrames++;
    } else if (qa.runtime?.menus.page === 'gunsmith' && scene.isScene && camera.isOrthographicCamera &&
        !this.getRenderTarget() && document.querySelector('#gs-view[data-preview=ready]')) {
      const mesh = scene.getObjectByProperty('isMesh', true);
      if (mesh && this.info.render.triangles) {
        if (qa.preview?.deref() !== scene) {
          qa.preview = new WeakRef(scene);
          qa.refs.push(['preview-' + qa.previewFrames, qa.preview]);
        }
        if (qa.previewMesh?.deref() !== mesh) {
          qa.previewMesh = new WeakRef(mesh);
          qa.refs.push(['mesh-' + qa.previewFrames, qa.previewMesh]);
        }
        qa.previewWeapon = qa.runtime.menus.gs.w;
        ++qa.previewFrames;
      }
    }
    return result;
  };
}

// Optional main-thread diagnostics. Sample the cache after real draws, including
// the viewmodel. Never request compilation or inspect a GL handle.
function watchPrograms() {
  const qa = window.cycleQA, r = qa.r, render = r.render;
  const known = new WeakMap(), tracked = new Set();
  let observed = 0, materialSamples = 0, uniformSamples = 0;
  function capture() {
    for (const program of r.info.programs) {
      if (known.has(program)) continue;
      const shader = String(program.type || '?').slice(0, 48) + '/' + String(program.name || '-').slice(0, 48);
      const entry = { program: new WeakRef(program), shader };
      known.set(program, entry);
      tracked.add(entry);
      observed++;
    }
  }
  capture();
  r.render = function(scene, camera) {
    const result = render.call(this, scene, camera);
    capture();
    return result;
  };
  // One representative material and parsed uniform per program in the live
  // world. properties.get can create a record and getUniforms can touch GL.
  function inspect(material) {
    if (!material || !r.properties?.has?.(material)) return;
    const { currentProgram, uniformsList } = r.properties.get(material);
    const entry = known.get(currentProgram);
    if (!entry || entry.material) return;
    entry.material = new WeakRef(material);
    if (uniformsList?.[0]) entry.uniform = new WeakRef(uniformsList[0]);
  }
  qa.sampleMaterials = world => world?.traverseVisible(({ material }) => {
    if (Array.isArray(material)) material.forEach(inspect);
    else inspect(material);
  });
  qa.afterGC = () => {
    capture();
    const cache = r.info.programs;
    const counts = { observed, cached: cache.length, removed: observed - cache.length, newlyRemoved: 0,
      wrappersAlive: 0, newWrappersAlive: 0, materialsAlive: 0, uniformsAlive: 0 };
    const groups = new Map(), byType = new Map(), growth = [];
    counts.usedTimes = 0;
    for (const entry of tracked) {
      const program = entry.program.deref();
      if (program && cache.includes(program)) {
        // A cached program can acquire more material references without
        // increasing the number of programs. Compare the same wrapper only.
        const type = String(program.type || '?').slice(0, 48), used = program.usedTimes;
        const totals = byType.get(type) ?? { programs: 0, usedTimes: 0 };
        totals.programs++;
        totals.usedTimes += used;
        counts.usedTimes += used;
        byType.set(type, totals);
        entry.firstUses ??= used;
        if (used > entry.firstUses) growth.push({
          id: program.id, shader: entry.shader, usedTimes: used,
          deltaFromFirst: used - entry.firstUses, deltaFromPrevious: used - entry.lastUses,
        });
        entry.lastUses = used;
        continue;
      }
      if (!entry.removed) {
        counts.newlyRemoved++;
        if (program) counts.newWrappersAlive++;
        if (entry.material) materialSamples++;
        if (entry.uniform) uniformSamples++;
        entry.removed = true;
      }
      const material = entry.material?.deref(), uniform = entry.uniform?.deref();
      if (!program && !material && !uniform) { tracked.delete(entry); continue; }
      const group = groups.get(entry.shader) ?? { shader: entry.shader, wrappers: 0, materials: 0, uniforms: 0 };
      groups.set(entry.shader, group);
      if (program) { counts.wrappersAlive++; group.wrappers++; }
      if (material) { counts.materialsAlive++; group.materials++; }
      if (uniform) { counts.uniformsAlive++; group.uniforms++; }
    }
    counts.byShader = [...groups.values()].sort((a, b) => b.wrappers - a.wrappers || b.uniforms - a.uniforms).slice(0, 6);
    counts.byType = Object.fromEntries(byType);
    counts.usageGrowth = growth.sort((a, b) => b.deltaFromFirst - a.deltaFromFirst).slice(0, 5);
    return { ...counts, materialSamples, uniformSamples };
  };
}

async function setup() {
  const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
  browser = await chromium.launch({ headless: true, executablePath: process.env.GH_CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-background-timer-throttling',
      '--disable-gpu-shader-disk-cache', '--disk-cache-size=1048576',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 720 } });
  await ctx.route('**/*', async route => {
    const target = new URL(route.request().url());
    if (values.engine && target.origin === base) {
      const path = decodeURIComponent(target.pathname);
      if (/\/(?:dist\/game|client\/bootstrap)\.js$/i.test(path)) {
        report.blocked.push([step, path]);
        return route.abort();
      }
      // Capture only this fixture's boot result, without modifying the
      // application or installing a legacy host on the runtime path.
      if (path.endsWith('/client/boot-engine.js')) {
        const response = await route.fetch({ maxRedirects: 0 });
        const source = await response.text();
        const body = source.replace('await bootEngine();', 'window.cycleQA.runtime = await bootEngine();');
        if (!response.ok() || body === source) {
          report.errors.push([step, 'Unable to observe bootEngine']);
          return route.abort();
        }
        return route.fulfill({ response, body });
      }
    }
    if (target.origin === base) return route.continue();
    report.blocked.push([step, target.origin]);
    return route.abort();
  });
  await ctx.routeWebSocket('**/*', socket => { report.blocked.push([step, 'ws']); return socket.close(); });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  page.on('worker', worker => {
    const name = workerName(worker);
    report.workers.push([step, '+', name]);
    worker.on('close', () => report.workers.push([step, '-', name]));
  });
  page.on('pageerror', error => report.errors.push([step, String(error.stack || error).slice(0, 700)]));
  page.on('crash', () => report.errors.push([step, 'crash']));
  page.on('console', message => {
    const text = message.text().slice(0, 400);
    if (message.type() === 'error' || /WebGL.*(INVALID|error|out.of.memory|context.lost)|shader error|GPU process.*crash/i.test(text))
      report.errors.push([step, text]);
    else if (message.type() === 'warning' && report.warnings.length < 20) report.warnings.push([step, text]);
  });
  await page.addInitScript(configureGraphics);
  await page.addInitScript(fixtures, !!values.engine);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (values.engine) {
    step = 'engine-boot';
    await wait(() => {
      if (!document.querySelector('#startup-error').hidden) throw Error('Engine startup failed');
      if (window.firstMenuReady === false || typeof window.GH !== 'undefined') throw Error('Unexpected startup path');
      return window.firstMenuReady && cycleQA.runtime?.stage?.scene.getObjectByName('Lobby primary') !== undefined &&
        cycleQA.runtime?.independent && document.documentElement.dataset.runtime === 'engine';
    });
    step = 'engine-profile';
  } else await (await waitForMenu(page)).dispose();
  assert.equal(page.url(), url);
  await click('#pg-main [data-act=toy-profile-action]');
  if (values.engine) await wait(() => document.querySelector('#pcard .pc-k')?.textContent.includes('QA-Cycle') &&
    !document.querySelector('#pg-main [data-act=toy-profile-action]').disabled);
  else await wait(() => GHToyAccess.account.state.status === 'ready');
  report.bundle = await page.evaluate(() => document.documentElement.dataset.bundle);
  await page.evaluate(watchRenderer);
  if (values.retainers) await page.evaluate(watchPrograms);
  await wait(() => cycleQA.homeFrames > 1, null, 6000);
}

function probe(name) {
  const qa = window.cycleQA;
  const { gfx, network, ctx } = qa.runtime ?? GH.debug;
  const { renderer: r, vmPass: pass } = gfx;
  const q = selector => document.querySelector(selector), count = selector => document.querySelectorAll(selector).length;
  const visible = element => !!element?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const room = q('#online-room'), layer = q('#training-layer'), overlay = q('.training-overlay')?.shadowRoot;
  const online = room?.matchStats?.();
  const summarize = state => state && ({
    active: state.active, stage: state.stage, phase: state.phase, ready: state.ready, round: state.round,
    map: state.map, mode: state.mode, frames: state.frames, tick: state.tick, weapon: state.me?.weapon,
    model: state.weaponModel, players: state.players?.length ?? state.players, device: state.device,
    actors: state.remoteActors?.length ?? state.actors?.length ?? state.actors,
  });
  function lights(scene) {
    if (!scene) return null;
    const kit = [];
    scene.traverseVisible(node => {
      if (node.isLight && node.intensity > 0) kit.push([node.type, node.color.getHex(), node.intensity, node.castShadow]);
    });
    return { id: scene.uuid, kit, environment: !!scene.environment, intensity: scene.environmentIntensity };
  }
  const world = qa.world?.deref();
  if (name?.endsWith('-live')) {
    qa.sampleMaterials?.(world);
    for (const [label, ref] of Object.entries({ layer, overlay, world }))
      if (ref) qa.refs.push([name + '-' + label, new WeakRef(ref)]);
  }
  return {
    state: qa.runtime ? qa.runtime.game.state : GH.G.state, page: ctx.hud.menus.page, transport: network?.transport ?? null,
    queued: network?.queuedCommands, opened: qa.opened, closed: qa.closed, protocol: qa.protocol,
    online: summarize(online), layer: summarize(layer?.stats?.()), layerVisible: visible(layer),
    hud: visible(overlay?.querySelector('#hud')), oldHud: ['#hud', '#mag', '#cross', '#m200-scope'].filter(s => visible(q(s))),
    loading: !q('#match-loading').hidden, lock: document.pointerLockElement ?
      document.pointerLockElement.id || document.pointerLockElement.tagName : null,
    layers: count('#training-layer'), overlays: count('#training-input,.training-overlay'),
    sessions: [...document.body.classList].filter(c => /-session$/.test(c)),
    legacy: !!(room?.weaponStats?.() || room?.actorStats?.() || gfx.scene.getObjectByName('online-actors') ||
      q('.gh-online-optic,#hud.gh-aim-mark,#gh-hardpoint')),
    nativePass: qa.runtime ? null : { scene: pass.scene === gfx.vmScene, camera: pass.camera === gfx.vmCamera,
      enabled: pass.enabled, blur: gfx.vmBlurPass?.enabled ?? null },
    contexts: qa.contexts, borrowed: qa.runtime?.stage.borrowed, previewFrames: qa.previewFrames,
    glPrograms: qa.glPrograms,
    preview: q('#gs-view')?.dataset.preview,
    contextStable: qa.r === r && qa.canvas === r.domElement && qa.canvas.isConnected &&
      (!qa.runtime || (qa.contexts === 1 && qa.canvas === q('#c') && count('canvas#c') === 1 &&
        typeof window.GH === 'undefined' && qa.runtime.stage.scene === gfx.scene)) &&
      qa.gl === r.getContext() && !qa.gl.isContextLost() && !qa.losses,
    canvas: { count: count('canvas'), width: r.domElement.width, height: r.domElement.height, ratio: r.getPixelRatio() },
    settings: { autoReset: r.info.autoReset, shadows: r.shadowMap.enabled, shadowType: r.shadowMap.type,
      autoUpdate: r.shadowMap.autoUpdate, toneMapping: r.toneMapping, exposure: r.toneMappingExposure,
      colorSpace: r.outputColorSpace },
    homeFrames: qa.homeFrames, worldFrames: qa.worldFrames,
    homeLights: lights(qa.home?.deref()), worldLights: lights(world),
    ...r.info.memory, programs: r.info.programs.length,
    weakAlive: qa.refs.filter(([, ref]) => ref.deref()).map(([label]) => label),
    diagnostics: (qa.runtime?.diagnostics ?? window.GHDiagnostics)?.report?.().current.events.map(e => [e.type, e.count]) ?? [],
    error: q('#online-error:not([hidden])')?.textContent, training: q('#training-status')?.textContent,
  };
}

async function sample(name, home = false) {
  step = name;
  let heap, dom;
  if (home) {
    await page.waitForTimeout(650);
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(200);
    // A dereference keeps its target alive through the current JS job. Leave
    // a task boundary between GCs, and inspect removed entries only afterwards.
    if (values.retainers || values.engine) {
      await cdp.send('HeapProfiler.collectGarbage');
      await page.waitForTimeout(65);
    }
    // Read both counters before evaluating the page probe allocates any objects.
    [heap, dom] = await Promise.all([cdp.send('Runtime.getHeapUsage'), cdp.send('Memory.getDOMCounters')]);
  }
  const s = { name, ...await page.evaluate(probe, name), workers: page.workers().map(workerName) };
  const baseline = report.samples[0] ?? s;
  report.samples.push(s);
  check(s.contextStable && page.url() === url, 'renderer, canvas, context or document changed');
  if (values.engine && !name.endsWith('-lobby'))
    check(s.borrowed === !home && !s.preview, 'canvas ownership or preview leaked');
  check(!s.loading && !s.legacy && !s.oldHud.length, 'unexpected loading or old combat HUD');
  check(!s.diagnostics.some(([key]) => /error|fallback|context-lost/.test(key)), 'runtime diagnostics');
  check(!s.protocol?.error && !s.error, 'room error');
  if (home) {
    s.heapMB = +(heap.usedSize / 1048576).toFixed(2);
    s.buffersMB = +(heap.backingStorageSize / 1048576).toFixed(2);
    s.dom = dom;
    if (values.engine) {
      Object.assign(s, { heapBytes: heap.usedSize, buffersBytes: heap.backingStorageSize });
      check(s.glPrograms.created - s.glPrograms.deleted === s.programs, 'unreleased WebGL programs');
      if (name.endsWith('-exit'))
        check(!s.weakAlive.length, 'disposed room or preview retained: ' + s.weakAlive.join(', '));
    }
    if (values.retainers) {
      const data = s.retainers = await page.evaluate(() => cycleQA.afterGC());
      console.log(name, 'removed programs still alive', data.newWrappersAlive + '/' + data.newlyRemoved,
        'cumulative', data.wrappersAlive + '/' + data.removed, 'material samples', data.materialsAlive,
        'uniform samples', data.uniformsAlive, 'cached usedTimes', data.usedTimes);
    }
    check(domKeys.every(key => Number.isInteger(dom[key]) && dom[key] >= 0), 'DOM counters unavailable');
    check(s.page === 'main' && s.state === 'menu' && !s.lock && !s.sessions.length, 'menu or pointer lock');
    check(!s.layers && !s.overlays && !s.layer && !s.online?.active &&
      (!s.online || s.online.stage === 'idle'), 'session layers or online state remained');
    const workers = s.workers.filter(worker => name !== 'baseline' || worker !== 'audio-bake-worker.js');
    check(!workers.length && !s.transport && s.opened === s.closed && !s.queued, 'worker or connection remained');
    check(s.homeLights?.kit.length > 0 && JSON.stringify(s.homeLights) === JSON.stringify(baseline.homeLights),
      'lobby lights changed');
    for (const key of ['canvas', 'settings', 'nativePass'])
      check(JSON.stringify(s[key]) === JSON.stringify(baseline[key]), key + ' changed on exit');
    check(Number.isFinite(s.heapMB) && Number.isFinite(s.buffersMB), 'heap counters unavailable');
  }
  console.log(name, 'geometries', s.geometries, 'textures', s.textures, 'programs', s.programs,
    'workers', s.workers.join(',') || '-', 'open RTC', s.opened - s.closed,
    home ? 'after GC (MiB) heap ' + s.heapMB + ' buffers ' + s.buffersMB + ' ' +
      domKeys.map(key => key + ' ' + dom[key]).join(' ') : '');
  await save();
  return s;
}

async function createRoom(tag, map, previousConnections) {
  step = tag + '-create';
  await click('#pg-main [data-act=online]');
  await click('#online-map [data-map="' + map + '"]');
  await wait(id => document.querySelector('#online-map [aria-checked=true]')?.dataset.map === id &&
    document.querySelector('#online-mode-select').value === 'tdm', map, 5000);
  await click('#online-create');
  await wait(previous => {
    const message = document.querySelector('#online-error:not([hidden])')?.textContent;
    if (message) throw Error(message);
    // A slow join can still expose the last room's counters on the first poll.
    if (cycleQA.opened <= previous) return false;
    if (cycleQA.protocol?.['round-start']) throw Error('Room started before the host clicked Start');
    const start = document.querySelector('#online-next');
    return !start.disabled && !start.hidden && !document.querySelector('#online-room').hidden &&
      document.querySelector('#match-loading').hidden;
  }, previousConnections, 90000);
  await page.waitForTimeout(650);
  const lobby = await sample(tag + '-lobby'), wire = lobby.protocol;
  assert.ok(lobby.online?.stage === 'lobby' && lobby.page === 'online' && !lobby.layerVisible && !lobby.lock,
    'Manual room must remain in the original lobby');
  assert.deepEqual(wire?.phases, ['lobby']);
  assert.deepEqual([wire.hello, wire.welcome, wire.start, wire['round-start'], wire['scene-ready']], [1, 1, 0, 0, 0]);
  check(!lobby.workers.length && lobby.opened === lobby.closed + 1 && lobby.transport === 'webrtc', 'room connection');
  step = tag + '-start';
  await startRoom(page);
}

async function startTraining(tag, map) {
  step = tag + '-start';
  await click('#pg-main [data-act=training]');
  await click('#training-map [data-map="' + map + '"]');
  await click('#training-mode-tabs [role=radio]:has-text("团队死斗")');
  await click('#training-start');
}

// Inspect without equipping. Both the initial and switched weapons must be
// visible in a real orthographic pass, including while a match owns #c.
async function inspectWeapon(tag, paused) {
  step = tag + '-gunsmith';
  const before = await page.evaluate(() => cycleQA.previewFrames);
  await click(paused ? '#pg-pause [data-act=gunsmith]' : '#loadcard');
  async function painted(previous, id) {
    await wait(({ previous, id }) => {
      const preview = document.querySelector('#gs-view')?.dataset.preview;
      if (preview === 'error') throw Error('Weapon preview failed');
      return preview === 'ready' && cycleQA.runtime.menus.page === 'gunsmith' &&
        cycleQA.previewFrames > previous && (!id || cycleQA.previewWeapon === id);
    }, { previous, id }, 15000);
  }
  await painted(before);
  const visit = await page.evaluate(() => ({ frames: cycleQA.previewFrames,
    next: cycleQA.runtime.menus.gs.w === 'rpk' ? 'm200' : 'rpk' }));
  await click('#gs-tabs [data-w="' + visit.next + '"]');
  await painted(visit.frames, visit.next);
  const frame = await page.evaluate(probe);
  assert.ok(frame.contextStable && frame.borrowed === paused && !frame.lock);
  assert.equal(frame.layers, Number(paused));
  assert.equal(frame.page, 'gunsmith');
  (report.previews ??= []).push({ tag, weapon: visit.next, frames: frame.previewFrames - before,
    contexts: frame.contexts, borrowed: frame.borrowed, ...frame.canvas });
  await click('#pg-gunsmith [data-act=back]');
  await wait(target => cycleQA.runtime.menus.page === target &&
    !document.querySelector('#gs-view')?.dataset.preview, paused ? 'pause' : 'main');
}

async function pause(isOnline) {
  await page.keyboard.press('p');
  await wait(online => {
    const state = online ? document.querySelector('#online-room')?.matchStats?.() :
      document.querySelector('#training-layer')?.stats?.();
    const host = cycleQA.runtime ?? GH.debug;
    return host.ctx.hud.menus.page === 'pause' && state?.stage === 'paused' && !document.pointerLockElement;
  }, isOnline, 8000);
}

async function resumeAndReplay(tag, live, online) {
  await inspectWeapon(tag, true);
  step = tag + '-resume';
  await click('#pg-pause [data-act=resume]');
  await wait(({ online, before }) => {
    const s = online ? document.querySelector('#online-room').matchStats() :
      document.querySelector('#training-layer').stats();
    return s.stage === 'playing' && cycleQA.worldFrames > before && !cycleQA.runtime.menus.page;
  }, { online, before: live.worldFrames }, 12000);
  const resumed = await sample(tag + '-resumed');
  assert.equal(resumed.worldLights?.id, live.worldLights.id);
  assert.ok(resumed.hud && resumed.layerVisible && resumed.homeFrames === live.homeFrames);
  if (online) {
    // Ask only the loopback QA controller to advance the timer. Go through
    // the actual report, room and deployment buttons for the next round.
    step = tag + '-again';
    const Room = await page.evaluate(() => cycleQA.room);
    assert.ok(Room);
    const response = await fetch('http://127.0.0.1:18096/control', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ Room, Action: 'timeout' }),
    });
    assert.equal(response.status, 200, await response.text());
    await wait(() => document.querySelector('#online-room').matchStats().stage === 'over' &&
      document.querySelector('#pg-end[aria-busy=false] [data-act=again]')?.checkVisibility(), null, 45000);
    await click('#pg-end [data-act=again]');
    await wait(() => document.querySelector('#online-result')?.checkVisibility());
    await startRoom(page);
    await wait(previous => {
      const s = document.querySelector('#online-room').matchStats();
      return s.round === previous + 1 && s.stage === 'playing' && s.phase === 'live' &&
        s.me?.alive && document.querySelector('#match-loading').hidden;
    }, live.online.round);
    const replay = await sample(tag + '-again');
    assert.equal(replay.worldLights?.id, live.worldLights.id);
    assert.ok(replay.hud && replay.layers === 1 && replay.opened === live.opened && replay.closed === live.closed);
    const wire = replay.protocol;
    assert.deepEqual([wire.welcome, wire.start, wire['round-start'], wire['scene-ready']], [1, 2, 2, 2]);
  }
  await pause(online);
}

async function play(kind, map, index) {
  const online = kind === 'online', tag = [index, map, kind].join('-');
  const before = report.samples.at(-1);
  if (online) await createRoom(tag, map, before.opened);
  else await startTraining(tag, map);
  await wait(isOnline => {
    const layer = document.querySelector('#training-layer');
    const error = isOnline ? document.querySelector('#online-error:not([hidden])')?.textContent :
      !layer && document.querySelector('#training-status')?.textContent;
    if (error) throw Error(error);
    const state = isOnline ? document.querySelector('#online-room')?.matchStats?.() : layer?.stats?.();
    return state?.stage === 'playing' && state.phase === 'live' && state.me?.alive && state.frames > 2 &&
      document.querySelector('#match-loading').hidden;
  }, online, 90000);
  const live = await sample(tag + '-live');
  const state = online ? live.online : live.layer;
  check(!live.page && live.layers === 1 && live.overlays === 2 && live.layerVisible && live.hud, 'match overlay');
  check(state?.map === map && state.mode === 'tdm' && state.device === 'keyboard' &&
    state.actors === 9 && !!state.weapon && state.model === state.weapon, 'map, device, weapon or roster');
  check(live.worldFrames > before.worldFrames && live.worldLights?.kit.length > 0 &&
    live.worldLights.id !== live.homeLights?.id && live.settings.shadows, 'game scene or lighting missing');
  if (online) {
    const wire = live.protocol;
    check(state?.active && state.players === 9 && live.transport === 'webrtc' &&
      live.opened === before.opened + 1 && live.closed === before.closed && !live.workers.length,
      'expected one online match and no worker');
    check(wire.hello === 1 && wire.welcome === 1 && wire.start === 1 && wire['round-start'] === 1 &&
      wire['scene-ready'] === 1, 'unexpected handshake, start or scene-ready count');
  } else {
    check(!live.online?.active && !live.transport && live.opened === before.opened &&
      live.workers.length === 1 && live.workers[0] === 'solo-worker.js', 'expected only the local training worker');
  }

  step = tag + '-pause';
  await pause(online);
  if (values.engine) await resumeAndReplay(tag, live, online);
  step = tag + '-quit';
  await click('#pg-pause [data-act=quit]');
  await click('#pg-pause [data-act=quit][data-armed]');
  await wait(frames => (cycleQA.runtime ?? GH.debug).ctx.hud.menus.page === 'main' && cycleQA.homeFrames > frames &&
    !document.querySelector('#training-layer') && document.querySelector('#match-loading').hidden &&
    !document.pointerLockElement, live.homeFrames, 12000);
  const exit = await sample(tag + '-exit', true);
  check(exit.opened === live.opened, 'unexpected connection on exit');
  if (online) check(exit.protocol?.leave === 1 && exit.protocol?.left === 1, 'missing leave or server acknowledgement');
}

// One continuous sampling session. Collapse the surviving allocations by their
// nearest local JavaScript frame and keep only compact estimates in the report.
const samplingInterval = 32 * 1024;
const profiles = [], execProfiles = [];
function sampledSites(head, execSites) {
  const sites = new Map();
  function visit({ callFrame, selfSize, children }, caller) {
    const { functionName, url, lineNumber, columnNumber } = callFrame;
    const label = (functionName || '(anonymous)').slice(0, 80);
    const site = url.startsWith(base + '/') ?
      label + ' ' + new URL(url).pathname + ':' + (lineNumber + 1) + ':' + (columnNumber + 1) : caller;
    if (selfSize > 0) {
      const key = site || label;
      sites.set(key, (sites.get(key) ?? 0) + selfSize);
      // Keep source-less exec frames included in their caller's total while
      // reporting their contribution separately for the top growth site.
      if (caller && !url && /(^|\.)exec$/.test(label))
        execSites.set(key, (execSites.get(key) ?? 0) + selfSize);
    }
    for (const child of children ?? []) visit(child, site);
  }
  visit(head);
  return sites;
}

async function recordHeapProfile(final = false) {
  const { profile } = await cdp.send(final ? 'HeapProfiler.stopSampling' : 'HeapProfiler.getSamplingProfile');
  const execSites = new Map(), sites = sampledSites(profile.head, execSites);
  profiles.push(sites);
  execProfiles.push(execSites);
  // Compare identical points at the end of each playlist. Use the final
  // settled reading to exclude objects released just after the last exit.
  const summary = report.heapSampling ??= { intervalBytes: samplingInterval, checkpoints: [] };
  summary.checkpoints.push({ name: step, estimatedLiveBytes: [...sites.values()].reduce((a, b) => a + b, 0) });
  if (!final) return;
  summary.growthSites = [...sites].map(([site, size]) => {
    const estimatedBytes = profiles.map(p => p.get(site) ?? 0);
    const increases = estimatedBytes.slice(1, -1).filter((bytes, i) => bytes > estimatedBytes[i]).length;
    return { site, estimatedBytes, increases, deltaAfterFirstRound: size - estimatedBytes[0] };
  }).filter(row => row.deltaAfterFirstRound > 0)
    .sort((a, b) => b.increases - a.increases || b.deltaAfterFirstRound - a.deltaAfterFirstRound).slice(0, 12);
  const leading = summary.growthSites[0];
  if (leading) {
    const estimatedBytes = execProfiles.map(p => p.get(leading.site) ?? 0);
    summary.leadingExecFrames = { site: leading.site, estimatedBytes,
      deltaAfterFirstRound: estimatedBytes.at(-1) - estimatedBytes[0] };
  }
  console.log('heap sampling', JSON.stringify(summary));
}

function summarizeRun() {
  const starts = report.workers.filter(([, action, name]) => action === '+' && name === 'solo-worker.js');
  check(starts.length === total * maps.length && starts.every(([name]) => name.endsWith('-solo-start')),
    'training worker created outside a solo launch or more than once');
  // Three.js reports live resource counts. CDP measures heap and buffers in bytes.
  const glKeys = ['geometries', 'textures', 'programs'];
  const baseline = report.samples[0], settled = report.samples.at(-1);
  const afterGC = report.samples.filter(s => s.dom);
  const firstRound = afterGC.find(s => s.name === '1-' + maps.at(-1) + '-solo-exit');
  report.memory = {
    dom: Object.fromEntries(domKeys.map(key => [key, {
      baseline: baseline.dom[key], firstRound: firstRound.dom[key],
      peakSample: Math.max(...afterGC.map(s => s.dom[key])), settled: settled.dom[key],
      delta: settled.dom[key] - baseline.dom[key], deltaAfterFirstRound: settled.dom[key] - firstRound.dom[key],
    }])),
    webgl: Object.fromEntries(glKeys.map(key => [key, {
      baseline: baseline[key], peakSample: Math.max(...report.samples.map(s => s[key])),
      settled: settled[key], delta: settled[key] - baseline[key],
    }])),
    heapMiB: { baseline: baseline.heapMB, settled: settled.heapMB, delta: +(settled.heapMB - baseline.heapMB).toFixed(2) },
    buffersMiB: { baseline: baseline.buffersMB, settled: settled.buffersMB, delta: +(settled.buffersMB - baseline.buffersMB).toFixed(2) },
  };
  if (values.retainers) {
    report.memory.retainers = {
      gcPasses: 2, peakWrappersAlive: Math.max(...afterGC.map(s => s.retainers.wrappersAlive)),
      usedTimes: { baseline: baseline.retainers.usedTimes, firstRound: firstRound.retainers.usedTimes,
        settled: settled.retainers.usedTimes, deltaAfterFirstRound: settled.retainers.usedTimes - firstRound.retainers.usedTimes },
      settled: settled.retainers,
    };
  }
  if (values.engine) {
    assert.equal(report.previews.length, 1 + 2 * total * maps.length);
    // Without an explicit warm-up, compare against the original first pass.
    // With it, all --repeat rounds follow the reference sample.
    const reference = afterGC.find(s => s.name === (warmup || 1) + '-' + maps.at(-1) + '-solo-exit');
    report.memory.reference = reference.name;
    report.memory.glPrograms = { ...settled.glPrograms,
      live: settled.glPrograms.created - settled.glPrograms.deleted };
    if (report.heapObjects?.length > 1) {
      // Heap graph counts and Runtime.getHeapUsage are sampled at separate
      // instants. Keep the original values, never subtract code from the gate.
      const a = report.heapObjects[0], b = report.heapObjects.at(-1);
      report.memory.classification = { rounds: [a.round, b.round],
        usedDeltaBytes: b.usedSize - a.usedSize, codeDeltaBytes: b.codeBytes - a.codeBytes,
        backingDeltaBytes: b.backingStorageSize - a.backingStorageSize };
    }
    Object.assign(report.memory.heapMiB, { firstRound: firstRound.heapMB,
      deltaAfterFirstRound: +(settled.heapMB - firstRound.heapMB).toFixed(2), reference: reference.heapMB,
      deltaFromReference: +((settled.heapBytes - reference.heapBytes) / 1048576).toFixed(2) });
    Object.assign(report.memory.buffersMiB, { firstRound: firstRound.buffersMB,
      deltaAfterFirstRound: +(settled.buffersMB - firstRound.buffersMB).toFixed(2), reference: reference.buffersMB,
      deltaFromReference: +((settled.buffersBytes - reference.buffersBytes) / 1048576).toFixed(2) });
    for (const key of glKeys) check(settled[key] === firstRound[key], 'post-warmup GPU count changed: ' + key);
    check(settled.dom.documents === firstRound.dom.documents, 'extra documents after warm-up');
    check(settled.dom.nodes <= firstRound.dom.nodes + 16, 'DOM node growth after warm-up');
    check(settled.dom.jsEventListeners <= firstRound.dom.jsEventListeners + 4, 'listener growth after warm-up');
    check(settled.heapBytes - reference.heapBytes < 2 * 1048576, 'retained JS heap after warm-up');
    check(settled.buffersBytes - reference.buffersBytes < 2 * 1048576, 'retained backing stores after warm-up');
  }
  console.log('memory', JSON.stringify(report.memory));
  for (const map of maps) for (const kind of ['online', 'solo']) {
    const exits = report.samples.filter(s => s.name.replace(/^\d+-/, '') === map + '-' + kind + '-exit');
    const trends = { map, kind, dom: Object.fromEntries(domKeys.map(key => [key, exits.map(s => s.dom[key])])) };
    for (const key of [...glKeys, 'heapMB', 'buffersMB']) {
      const series = trends[key] = exits.map(s => s[key]);
      // First pass loads both engines, map caches and audio. Compare like-for-like
      // exits after warm-up, including a coarse large-retention check on short runs.
      if (key === 'heapMB' || key === 'buffersMB') {
        const start = series.length > 2 ? 1 : 0;
        const allowance = key === 'heapMB' ? 8 : 16;
        if (maps.length === 1 || series.length > 2)
          check(series.at(-1) - series[start] <= allowance, map + ' ' + kind + ' retained ' + key);
      } else if (series.length >= 4) {
        check(!series.slice(2).every((value, i) => value > series[i + 1]), map + ' ' + kind + ' rising ' + key);
      }
    }
    report.trends.push(trends);
    console.log(JSON.stringify(trends));
  }
}

await mkdir(out, { recursive: true });
if (warmup) console.log(warmup, 'extra full warm-up rounds, recorded in all trends');
console.log('network-cycle', maps.join(','), repeat, 'rounds', out + '/report.json');
try {
  await freeSpace();
  await setup();
  if (values.engine) await inspectWeapon('home', false);
  await sample('baseline', true);
  if (values['heap-sample']) await cdp.send('HeapProfiler.startSampling', { samplingInterval });
  for (let index = 1; index <= total; ++index) {
    for (const map of maps) {
      await freeSpace();
      await play('online', map, index);
      await play('solo', map, index);
    }
    if (values['heap-sample']) await recordHeapProfile();
    if (values['heap-objects']) await recordHeapObjects(cdp, report, index, total);
  }
  await page.waitForTimeout(1400);
  const settled = await sample('settled', true);
  if (values['heap-sample']) await recordHeapProfile(true);
  check(!settled.weakAlive.length, 'disposed scene or HUD retained: ' + settled.weakAlive.join(', '));
  summarizeRun();
} catch (error) {
  report.failure = [step, String(error.stack || error)];
  if (page) report.diagnostics = await readRoomDiagnostics(page);
  report.state = await page?.evaluate(probe).catch(() => null);
  console.error(step, error.message, report.state);
} finally {
  await browser?.close();
  report.finished = new Date();
  report.ok = !report.failure && !report.issues.length && !report.errors.length && !report.blocked.length;
  if (!report.ok) process.exitCode = 1;
  await save();
  if (!report.ok) console.error('issues', report.issues, 'errors', report.errors, 'blocked', report.blocked);
  console.log(report.ok ? 'PASS' : 'FAIL', out + '/report.json');
}
