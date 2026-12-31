import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodeStartupPack, parseStartupPackHeader } from "../client/startup-pack.js";
import { hydrateArmoury } from "../client/startup-cache.js";
import { WEAPON_IDS } from "../client/weapon-catalog.js";
import { engineArmoury, engineStartupPack, packageToy } from "./package-toy.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
async function temporary(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "gh-toy-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}
async function files(directory, prefix = "") {
  const result = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) result.push(...await files(path.join(directory, entry.name), name + "/"));
    else result.push(name);
  }
  return result.sort();
}

async function checkOnlinePreview(base) {
  const { previewOnlineEngine } = await import(new URL('client/online-presentation.js', base));
  for (const host of ['www.bilibilitoy.com', 'localhost.example.com', '192.168.1.2', ''])
    assert.equal(previewOnlineEngine(host, 'engine'), false, host + ' must not enable the preview');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    for (const renderer of [null, 'native', 'standalone'])
      assert.equal(previewOnlineEngine(host, renderer), false);
    assert.equal(previewOnlineEngine(host, 'engine'), true);
  }
}

async function checkTraining(base) {
  const { loadTrainingCatalog } = await import(new URL('client/maps/training-catalog.js', base));
  const { usesTrainingEngine } = await import(new URL('client/hosted-training.js', base));
  const { trainingAdapter } = await import(new URL('client/training-modes.js', base));
  const catalog = await loadTrainingCatalog(async url => {
    assert.equal(url.href, new URL('assets/maps/catalog.json', base).href);
    return new Response(await fs.readFile(url));
  });
  for (const map of catalog.maps) {
    for (const mode of map.training.modes) {
      assert.equal(usesTrainingEngine({ map, mode, preview: true }), true, map.id + '/' + mode.id);
      assert.equal(usesTrainingEngine({ map, mode }), false, 'production rollout requires opt-in');
      assert.equal(usesTrainingEngine({ map, mode, preview: true, renderer: 'native' }), false);
      const adapter = trainingAdapter(mode.id, map.training);
      if (adapter.style) await fs.access(new URL('client/' + adapter.style + '.css', base));
      if (adapter.view) assert.equal(typeof await adapter.view(), 'function');
    }
    assert.equal(usesTrainingEngine({ map, mode: { id: 'classic' }, preview: true }), false);
    assert.equal(usesTrainingEngine({ map, mode: { id: 'classic' }, independent: true }), !!map.training.classic);
    if (map.training.classic) {
      const classic = trainingAdapter('classic', map.training);
      await fs.access(new URL('client/' + classic.style + '.css', base));
      assert.equal(typeof await classic.view(), 'function');
    }
  }
  for (const id of ['hotel', 'nuketown', 'sublevel-07', 'shipment', 'terminal', 'killhouse', 'rust', 'crash', 'favela']) {
    const map = catalog.maps.find(entry => entry.id === id);
    assert.deepEqual(map.training.modes[0], { id: 'tdm', name: '团队死斗' }, id);
    assert.equal(map.training.defaultDifficulty, 'regular');
    assert.equal(!!map.training.classic, ['hotel', 'nuketown', 'sublevel-07', 'shipment', 'terminal'].includes(id));
  }
  for (const id of ['hotel', 'nuketown', 'terminal']) {
    const map = catalog.maps.find(entry => entry.id === id);
    const modes = map.training.modes.map(mode => mode.id);
    assert.deepEqual(modes.slice(0, 2), ['tdm', 'hardpoint']);
    // The documented teamVariants example appends a release-specific mode.
    for (const extra of modes.slice(2)) {
      assert.equal(trainingAdapter(extra), undefined);
      assert.equal(trainingAdapter(extra, map.training)?.clientAdapter, 'teams');
    }
  }
  return catalog;
}

// Check sources without building a package, then apply the same checks to the
// shipped files. Follow static imports, re-exports, lazy imports and worker URLs.
async function checkBrowserModules(directory, names, engineOnly = false) {
  const modules = new Map();
  const scripts = names ?? await files(path.join(directory, 'client'), 'client/');
  for (const name of scripts) {
    if (!name.startsWith('client/') || !name.endsWith('.js') || name.endsWith('.test.js')) continue;
    const source = await fs.readFile(path.join(directory, name), 'utf8');
    const imports = [];
    modules.set(name, { source, imports });
    const dependencies = source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'`](\.[^"'`]+)["'`]/g);
    const workers = source.matchAll(/\bnew URL\(\s*["'`](\.[^"'`]+\.js)(?:[?#][^"'`]*)?["'`]\s*,\s*import\.meta\.url/g);
    for (const [, dependency] of [...dependencies, ...workers]) {
      const target = path.posix.join(path.posix.dirname(name), dependency.split(/[?#]/)[0]);
      // The runtime selector preloads a classic script on the legacy path.
      if (target.endsWith('.js') && target !== 'dist/game.js') imports.push(target);
      if (names) assert.ok(names.includes(target), `${name} imports missing public resource ${target}`);
    }
  }
  function dependenciesOf(...entries) {
    const seen = new Set(entries);
    for (const entry of seen) {
      if (entry === 'assets/training/wasm_exec.js') continue;
      assert.ok(modules.has(entry), 'Missing entry ' + entry);
      for (const dep of modules.get(entry).imports) seen.add(dep);
    }
    return seen;
  }

  const home = await fs.readFile(path.join(directory, 'index.html'), 'utf8');
  assert.doesNotMatch(home, /dist\/game\.js|\bonline=engine\b|\bclient\/(?:bootstrap|online-game|network-match)\.js\b/i);
  if (engineOnly) {
    assert.match(home, /<script\b[^>]*src=["']\.\/client\/boot-engine\.js["']/);
    assert.match(home, /<html\b[^>]*data-runtime="engine"/);
    assert.doesNotMatch(home, /client\/entry\.js/);
  } else {
    assert.match(home, /<script\b[^>]*src=["']\.\/client\/entry\.js["']/);
    assert.doesNotMatch(home, /data-runtime="engine"/);
    const entries = dependenciesOf('client/entry.js');
    for (const name of ['boot-engine', 'bootstrap', 'legacy-play', 'content-adapters', 'maps/hotel-scene',
      'online-presentation', 'classic-training', 'maps/training-world'])
      assert.ok(entries.has('client/' + name + '.js'), 'Entry missing ' + name);
  }
  const menu = dependenciesOf('client/boot-engine.js');
  for (const name of ['shell-runtime', 'shell-filters', 'pvp', 'content-capabilities', 'modes/team-lobby',
    'hosted-training', 'hosted-training-game', 'online-game', 'network-match'])
    assert.ok(menu.has('client/' + name + '.js'), 'Menu missing ' + name);
  assert.ok(!menu.has('client/training.js') && !menu.has('client/renderer.js'));
  for (const name of menu) {
    if (name === 'assets/training/wasm_exec.js') continue;
    assert.doesNotMatch(name, /^client\/(?:entry|bootstrap|legacy-play|native-runtime|audio-bake|combat-models)\.js$/);
    assert.doesNotMatch(name, /^client\/(?:content-adapters|classic-training|online-presentation|online-viewmodel|online-actor-view|maps\/(?:scene-registry|hotel-scene|gltf-scene|map-hud|training-world)|modes\/(?:teams|zombies|hardpoint|defusal))\.js$/);
    const { source } = modules.get(name);
    assert.doesNotMatch(source, /["'`][^"'\n`]*(?:dist\/game\.js|assets\/operators\.bin)|\b(?:window|globalThis)\.GH\b/, name);
    assert.doesNotMatch(source, /\bimport\s*\((?!\s*["'`][^"'`$]+["'`]\s*\))/, name + ' has a computed import');
  }
  const reachable = new Set(menu);

  const report = dependenciesOf('client/ui/report-view.js', 'client/ui/report-animation.js');
  for (const file of report) {
    assert.doesNotMatch(file, /^client\/(?:native-|hosted-training|network-|online-|toy-|progress-ledger|rpk-challenges|bootstrap|pvp|net\.)/,
      'Report rendering must not import a launcher, account, network or gunsmith installer');
  }
  assert.ok(report.has('client/weapon-challenges.js'));
  const hostOnly = new Set(['engine', 'entry', 'boot-engine', 'bootstrap', 'legacy-play', 'pvp', 'net', 'api-config', 'webrtc', 'socket-transport',
    'match-view', 'match-pause-board',
    'connection-policy', 'glass', 'weapon-recovery', 'training-kills', 'progress-ledger', 'telemetry']);
  for (const page of ['training', 'renderer']) {
    const html = await fs.readFile(path.join(directory, page + '.html'), 'utf8');
    const entries = [];
    for (const [tag] of html.matchAll(/<(?:script\b|link\b(?=[^>]*\b(?:modulepreload|script)\b))[^>]*>/gi)) {
      const entry = tag.match(/\b(?:src|href)\s*=\s*["']\.\/([^"']+\.js)(?:[?#][^"']*)?["']/);
      assert.ok(entry, page + '.html has an untracked script ' + tag);
      entries.push(entry[1]);
    }
    assert.ok(entries.includes('client/' + page + '.js'));
    const deps = dependenciesOf(...entries);
    for (const name of deps) {
      reachable.add(name);
      if (name === 'assets/training/wasm_exec.js') continue;
      const message = page + '.html depends on ' + name;
      assert.doesNotMatch(name, /^client\/(?:shell-|native-|hosted-training|online-|network-|toy-|room-|menu-|lobby|ui\/|maps\/(?:lobby-|operator-))/, message);
      assert.ok(!hostOnly.has(path.posix.basename(name, '.js')), message);
      const { source } = modules.get(name);
      // A computed specifier would bypass the dependency traversal above.
      assert.doesNotMatch(source, /\bimport\s*\((?!\s*["'`][^"'`$]+["'`]\s*\))/, name + ' has a computed import');
      assert.doesNotMatch(source, /["'`][^"'\n`]*dist\/game\.js|\b(?:window|globalThis)\.(?:GH|toy)\b|\bnew (?:WebSocket|WebTransport|RTCPeerConnection)\b/, message);
    }
    assert.ok(deps.has('client/maps/hotel-standalone.js'));
    if (page === 'training') {
      assert.ok(!deps.has('client/renderer.js'));
      for (const dep of ['solo-worker', 'modes/cordon-training', 'modes/hardpoint-view'])
        assert.ok(deps.has('client/' + dep + '.js'), 'Training missing ' + dep);
    } else {
      for (const name of deps) assert.doesNotMatch(name, /^client\/(?:solo-|training\.js|standalone-match\.js|match-core\.js)/);
    }
  }
  if (engineOnly) {
    const unused = [...modules.keys()].filter(name => !reachable.has(name));
    assert.deepEqual(unused, [], 'Only ship scripts reachable from the three engine pages');
  }
  for (const name of dependenciesOf('client/match-core.js', 'client/training-session.js')) {
    assert.doesNotMatch(name, /\/(?:maps|vendor)\/|\/(?:solo-.+|three-runtime|.*-view|training-(?:hud|scene|controls))\.js$/);
  }
  for (const name of dependenciesOf('client/actor-view.js', 'client/weapon-model.js'))
    assert.doesNotMatch(name, /\/maps\/|\/(?:weapon-view|view-arms|first-person-grip|training-.+)\.js$/);
}

test('standalone pages stay independent of the original menu, accounts and real transports', async () => {
  await checkBrowserModules(root);
});

const arrayBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
test('the engine keeps every plain armoury icon and the exact cards used by the shell', async () => {
  const input = await fs.readFile(path.join(root, 'assets/armoury.json'));
  const original = JSON.parse(input);
  const bytes = engineArmoury(input, original.source);
  const slim = JSON.parse(bytes);
  assert.deepEqual(slim, { ...original, cards: [], flat: original.flat.filter(([id]) => !id.includes('|')) });
  assert.ok(bytes.length < input.length);
  assert.deepEqual(engineArmoury(bytes, original.source), bytes);
  const studio = {}, full = {};
  assert.ok(hydrateArmoury(studio, slim) && hydrateArmoury(full, original));
  assert.equal(studio.cards.size, 0);
  for (const id of ['frag', ...WEAPON_IDS]) {
    assert.ok(studio.flat.has(id) && studio.shaded[id], id);
    assert.deepEqual(studio.flat.get(id), full.flat.get(id), id);
    assert.equal(studio.shaded[id], full.shaded[id], id);
  }
});

test('engine armoury validation rejects mixed art and malformed entries before discarding aliases', async () => {
  const input = await fs.readFile(path.join(root, 'assets/armoury.json'));
  const { source } = JSON.parse(input);
  assert.throws(() => engineArmoury(input.subarray(0, 50), source));
  for (const edit of [
    pack => { pack.schema = 2; }, pack => { pack.source = '0'.repeat(64); },
    pack => { pack.flat = null; }, pack => { pack.cards = {}; }, pack => { delete pack.swatches; },
    pack => { pack.flat.push(['invalid']); }, pack => { pack.flat.push([7, {}]); },
    pack => { pack.flat.push(pack.flat[0]); }, pack => { pack.flat.push(['bad|alias', null]); },
    pack => { pack.flat = pack.flat.filter(([id]) => id !== 'frag'); },
    pack => { pack.flat = pack.flat.filter(([id]) => id !== 'rpk'); },
    pack => { pack.flat[0][1].aspect = 'wide'; }, pack => { delete pack.shaded.pistol; },
    pack => { pack.cards.push(['bad', null]); }, pack => { pack.swatches[0][1] = ''; },
  ]) {
    const pack = JSON.parse(input);
    edit(pack);
    assert.throws(() => engineArmoury(Buffer.from(JSON.stringify(pack)), source), /armoury/i, edit.toString());
  }
});

test('the independent pack retains the decoded arms and camo maps, without unrelated startup chunks', async () => {
  const original = await fs.readFile(path.join(root, 'assets/startup-pack.bin'));
  const { source, bytes } = engineStartupPack(original);
  const data = arrayBuffer(bytes);
  assert.ok(bytes.length < original.length / 2);
  const { header } = parseStartupPackHeader(data, source);
  assert.deepEqual(Object.keys(header).sort(), ['arms', 'camos', 'chunks', 'schema', 'source']);
  assert.deepEqual(Object.keys(header.camos), ['packs']);
  const full = await decodeStartupPack(arrayBuffer(original), source);
  const reduced = await decodeStartupPack(data, source);
  assert.deepEqual(reduced.arms, full.arms);
  assert.deepEqual(reduced.camos.packs, full.camos.packs);
  assert.throws(() => engineStartupPack(original.subarray(0, 100)), /Invalid startup pack/);
});

// Exercise the package as a static host would, including a versioned Toy prefix.
async function serve(t, directory) {
  const prefix = "/toy/golden-hour/version-7/";
  const instance = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (!pathname.startsWith(prefix)) { res.writeHead(404).end(); return; }
    try { res.end(await fs.readFile(path.join(directory, pathname.slice(prefix.length)))); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => instance.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { instance.close(resolve); instance.closeAllConnections(); }));
  return `http://127.0.0.1:${instance.address().port}${prefix}index.html`;
}

test('the engine-only Toy package boots directly without reading or shipping the legacy runtime', async t => {
  const out = path.join(await temporary(t), 'engine');
  const forbidden = /(?:^|\/)(?:dist\/|assets\/hotel-wood-|client\/(?:bootstrap|legacy-play|entry|native-runtime|audio-bake-worker|content-adapters|online-presentation|maps\/hotel-scene)\.js$)/;
  for (const method of ['readFile', 'lstat', 'copyFile']) {
    const original = fs[method];
    t.mock.method(fs, method, (file, ...args) => {
      assert.doesNotMatch(String(file).replaceAll('\\', '/'), forbidden);
      return original(file, ...args);
    });
  }
  const result = await packageToy({ root, out, engine: true, apiOrigin: '' });
  t.mock.restoreAll();
  const names = await files(out);
  assert.equal(names.length, result.files);
  for (const name of names) assert.doesNotMatch(name, forbidden);
  await checkBrowserModules(out, names, true);
  const page = await serve(t, out);
  const html = await (await fetch(page)).text();
  assert.match(html, /data-api-origin=""/);
  assert.doesNotMatch(html, /data-local-dev|data-share-url|__GH_BUNDLE_VERSION__/);
  assert.equal(html.match(/data-bundle="([^"]*)"/)[1], result.bundleHash);
  for (const [, url] of html.matchAll(/(?:src|href)="(\.\/[^"#]*)"/g))
    assert.equal((await fetch(new URL(url, page))).status, 200, url);
  for (const name of ['dist/game.js', 'client/entry.js', 'client/bootstrap.js', 'assets/operators.bin'])
    assert.equal((await fetch(new URL(name, page))).status, 404, name);
  const data = await (await fetch(new URL('assets/startup-pack.bin', page))).arrayBuffer();
  const { header } = parseStartupPackHeader(data, result.bundleHash);
  assert.ok(header.arms && header.camos.packs && !header.operators);
  for (const name of ['assets/armoury.json', 'assets/grips.json']) {
    const pack = await (await fetch(new URL(name, page))).json();
    assert.equal(pack.source, result.bundleHash, name);
  }
  assert.deepEqual(await fs.readFile(path.join(out, 'assets/armoury.json')),
    engineArmoury(await fs.readFile(path.join(root, 'assets/armoury.json')), result.bundleHash));
  const base = pathToFileURL((await fs.realpath(out)) + path.sep);
  const { bootEngine } = await import(new URL('client/shell-runtime.js', base));
  const { OnlineGame } = await import(new URL('client/online-game.js', base));
  assert.equal(typeof bootEngine, 'function');
  assert.equal(typeof OnlineGame, 'function');
  await checkTraining(base);
});

test("Toy package serves complete public resources below a versioned path with a real renderer hash", async t => {
  const directory = await temporary(t);
  const out = path.join(directory, "public");
  const result = await packageToy({ root, out, apiOrigin: "https://203.0.113.10:8008" });
  const pageURL = await serve(t, out);
  const response = await fetch(pageURL);
  assert.equal(response.status, 200);
  const html = await response.text();
  const bundle = await fs.readFile(path.join(root, "dist/game.js"));
  const hash = createHash("sha256").update(bundle).digest("hex");
  assert.equal(html.match(/data-bundle="([^"]*)"/)[1], hash);
  assert.equal(result.bundleHash, hash);
  assert.equal(html.match(/data-api-origin="([^"]*)"/)[1], "https://203.0.113.10:8008");
  assert.ok(!html.includes("data-share-url"));
  assert.ok(!html.includes("data-local-dev"));
  assert.ok(!html.includes("__GH_BUNDLE_VERSION__"));
  for (const resource of ["./client/pointer-lock.js", "./client/locomotion.js", "./client/startup-geometry.js", "./client/packed-assets.js", "./assets/grips.json", "./client/progress-ledger.js", "./client/native-progress.js", "./client/toy-weapons.js"])
    assert.equal((await fetch(new URL(resource, pageURL))).status, 200, resource);
  const trainingPage = await (await fetch(new URL("./training.html", pageURL))).text();
  assert.match(trainingPage, /src="\.\/client\/training\.js"/);
  assert.doesNotMatch(trainingPage, /dist\/game\.js|bootstrap\.js/);
  const viewer = await (await fetch(new URL("./renderer.html", pageURL))).text();
  assert.match(viewer, /src="\.\/client\/renderer\.js"/);
  assert.doesNotMatch(viewer, /dist\/game\.js|bootstrap\.js/);
  assert.doesNotMatch(html, /three-(?:module|core)-180\.js/);
  const resources = Array.from((html + viewer + trainingPage).matchAll(/(?:src|href)="(\.\/[^"#]*)"/g), match => match[1]);
  assert.ok(resources.length >= 4);
  for (const resource of [...resources, "./dist/game.js", "./assets/armoury.json", "./client/api-config.js", "./client/engine.js", "./client/net.js", "./client/webrtc.js", "./client/pvp.js", "./client/simulation.js", "./client/startup-cache.js", "./client/telemetry.js", "./client/desktop-input.js", "./client/webgl-context.js", "./client/performance-policy.js", "./client/touch-controls.js", "./client/touch-input.js", "./client/touch-layout.js", "./client/touch-settings.js"]) {
    const asset = await fetch(new URL(resource, pageURL));
    assert.equal(asset.status, 200, resource);
    assert.ok((await asset.arrayBuffer()).byteLength > 0, resource);
  }
  assert.deepEqual(await fs.readFile(path.join(out, "dist/game.js")), bundle);
  assert.deepEqual(await fs.readFile(path.join(out, "assets/armoury.json")), await fs.readFile(path.join(root, "assets/armoury.json")));
  const names = await files(out);
  assert.equal(names.length, result.files);
  await checkBrowserModules(out, names);
  for (const name of ['client/hosted-training.js', 'client/hosted-training-game.js',
    'client/actor-pool.js', 'client/match-view.js', 'client/match-pause-board.js',
    'client/online-game.js', 'client/online-kit.js', 'client/online-builds.js', 'client/online-layer.js', 'client/online-match-view.js',
    'client/network-match.js', 'client/network-mode.js', 'client/network-report.js',
    'client/online-presentation.js', 'client/online-actor-view.js',
    'client/online-viewmodel.js', 'client/online-weapon-motion.js', 'client/viewmodel-pass.js', 'client/optic-mark.css',
    'client/actor-kit.js', 'client/maps/hotel-standalone.js', 'client/maps/hotel-standalone-materials.js',
    'client/training.css', 'client/training-tactics.css', 'client/training-layout.css'])
    assert.ok(names.includes(name), name);
  for (const name of names) {
    assert.ok(/^(?:(?:index|renderer|training)\.html|i18n-zh\.js|dist\/game\.js|assets\/(?:first-light\.mp3|armoury\.json|grips\.json|startup-pack\.bin|lobby-apron\.webp|hotel-wood-(?:color|surface)\.webp|models\/(?:hotel-operator|hotel-carbine|m200|rpk|acr|vector|scar|mk14)\.[0-9a-f]{16}\.bin)|assets\/training\/(?:solo\.bin|wasm_exec\.js|GO-LICENSE\.txt)|assets\/maps\/(?:catalog\.json|[a-z0-9-]+\/[A-Za-z0-9._-]+\/(?:manifest\.json|world\.json|gameplay\.json|scene\.[0-9a-f]{16}\.bin|build\.json|LICENSE\.txt))|client\/maps\/previews\/(?:hotel|sublevel-07|shipment|terminal|nuketown|killhouse|rust|crash|favela)\.webp|client\/(?:(?:maps|modes|ui|vendor)\/)?(?:[a-z0-9-]+\.(?:js|css)|(?:meshopt-)?LICENSE\.txt))$/.test(name), name);
    assert.ok(!/(?:test|\.pem|\.key|\.git|ops|internal|\.go$)/.test(name), name);
  }
  assert.ok(names.includes('assets/first-light.mp3'));
  assert.ok(names.includes('assets/lobby-apron.webp'));
  assert.ok(!names.includes('assets/operators.bin'));
  const { fetchAsset, packedBuild } = await import(pathToFileURL(path.join(out, 'client/packed-assets.js')));
  assert.equal(packedBuild, true);
  const base = pathToFileURL((await fs.realpath(out)) + path.sep);
  await checkOnlinePreview(base);
  const training = await checkTraining(base);
  assert.ok(!training.maps.some(map => map.id === 'cordon-field'));
  for (const name of ['assets/training/solo.bin', 'assets/training/wasm_exec.js', 'assets/training/GO-LICENSE.txt', 'client/solo-worker.js']) {
    const asset = await fetch(new URL(name, pageURL));
    assert.equal(asset.status, 200, name);
    assert.deepEqual(Buffer.from(await asset.arrayBuffer()), await fs.readFile(path.join(root, name)));
  }
  // Import the built entry so a missing transitive engine module fails packaging tests.
  const { Engine } = await import(new URL("client/engine.js", base));
  assert.equal(typeof Engine, "function");
  const { RoomSession } = await import(new URL("client/room-session.js", base));
  const { createOnlineLobby } = await import(new URL("client/online-lobby.js", base));
  assert.equal(typeof RoomSession, "function");
  assert.equal(typeof createOnlineLobby, "function");
  const decode = async name => {
    const result = await fetchAsset(new URL(name, base), {}, url => {
      assert.match(url.href, /\.[0-9a-f]{16}\.bin$/);
      return fetch(new URL(url.href.slice(base.href.length), pageURL));
    });
    return Buffer.from(await result.arrayBuffer());
  };
  for (const id of ['hotel-operator', 'hotel-carbine', 'm200', 'rpk', 'acr', 'vector', 'scar', 'mk14']) {
    const name = 'assets/models/' + id + '.glb';
    assert.deepEqual(await decode(name), await fs.readFile(path.join(root, name)));
  }
  const registry = await (await fetch(new URL('./assets/maps/catalog.json', pageURL))).json();
  assert.deepEqual(registry.maps.map(map => map.id), ['hotel', 'sublevel-07', 'shipment', 'terminal', 'nuketown', 'killhouse', 'rust', 'crash', 'favela']);
  assert.ok(!names.some(name => /^assets\/maps\/(?:port|dust2)\//.test(name)), 'unlisted maps must stay outside the package');
  assert.ok(names.includes('client/modes/defusal.js'));
  const displayNames = await Promise.all(registry.maps.map(async map =>
    (await (await fetch(new URL('./assets/maps/' + map.id + '/' + map.version + '/manifest.json', pageURL))).json()).name));
  assert.deepEqual(displayNames, ['暮色酒店', '地下变电站', '装卸货场', '国际航站楼', '核弹小镇', '训练仓库', '锈蚀地带', '坠机之地', '贫民窟']);
  const prefix = `./assets/maps/sublevel-07/${registry.maps.find(ref => ref.id === 'sublevel-07').version}`;
  for (const { id, version } of registry.maps) {
    const manifest = await (await fetch(new URL('./assets/maps/' + id + '/' + version + '/manifest.json', pageURL))).json();
    const model = await decode(manifest.sceneAsset);
    assert.equal(model.length, manifest.sceneBytes);
    assert.equal(createHash('sha256').update(model).digest('hex'), manifest.sceneSHA256);
  }
  assert.equal((await fetch(new URL('./tools/map-source/sublevel-07.js', pageURL))).status, 404);
  assert.equal((await fetch(new URL(prefix + '/props.glb', pageURL))).status, 404);
  for (const secret of [".local/dev-key.pem", ".git/config", "Dockerfile", "client/net.test.js", "cmd/server/main.go", "package.json"]) {
    const denied = await fetch(new URL(secret, pageURL));
    assert.equal(denied.status, 404, secret);
  }
});

test("default Toy package disables online backend unless GH_API_ORIGIN is configured", async t => {
  const prev = process.env.GH_API_ORIGIN;
  t.after(() => {
    if (prev === undefined) delete process.env.GH_API_ORIGIN;
    else process.env.GH_API_ORIGIN = prev;
  });
  delete process.env.GH_API_ORIGIN;
  const directory = await temporary(t);
  const out = path.join(directory, "public");
  const emptyResult = await packageToy({ root, out });
  assert.equal(emptyResult.apiOrigin, "");
  let html = await fs.readFile(path.join(out, "index.html"), "utf8");
  assert.equal(html.match(/data-api-origin="([^"]*)"/)[1], "");

  process.env.GH_API_ORIGIN = "https://203.0.113.10:8008";
  const envResult = await packageToy({ root, out });
  assert.equal(envResult.apiOrigin, "https://203.0.113.10:8008");
  html = await fs.readFile(path.join(out, "index.html"), "utf8");
  assert.equal(html.match(/data-api-origin="([^"]*)"/)[1], "https://203.0.113.10:8008");

  const overrideResult = await packageToy({ root, out, apiOrigin: "" });
  assert.equal(overrideResult.apiOrigin, "");
});

test("rebuilding replaces the whole output and removes stale private files", async t => {
  const directory = await temporary(t);
  const out = path.join(directory, "public");
  await packageToy({ root, out });
  await fs.mkdir(path.join(out, ".local"));
  await fs.writeFile(path.join(out, ".local", "private.pem"), "must disappear");
  await fs.writeFile(path.join(out, "stale.js"), "must disappear");
  await packageToy({ root, out });
  await assert.rejects(fs.access(path.join(out, ".local")), { code: "ENOENT" });
  await assert.rejects(fs.access(path.join(out, "stale.js")), { code: "ENOENT" });
  assert.deepEqual(await fs.readdir(directory), ["public"]);
});

test("unsafe output paths never delete source, and incomplete inputs preserve existing output", async t => {
  const directory = await temporary(t);
  const source = path.join(directory, "source");
  await fs.mkdir(path.join(source, "client"), { recursive: true });
  const marker = path.join(source, "client", "keep.js");
  await fs.writeFile(marker, "source stays intact");
  for (const out of [source, directory, path.join(source, "client"), path.join(source, "dist"), path.join(source, "bin")])
    await assert.rejects(packageToy({ root: source, out }), /must not replace source/);
  assert.equal(await fs.readFile(marker, "utf8"), "source stays intact");
  const out = path.join(directory, "public");
  await fs.mkdir(out);
  await fs.writeFile(path.join(out, "keep"), "previous output");
  await assert.rejects(packageToy({ root: source, out }), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(out, "keep"), "utf8"), "previous output");
});

test("invalid backends fail before creating output", async t => {
  const directory = await temporary(t);
  const out = path.join(directory, "public");
  await assert.rejects(packageToy({ root, out, apiOrigin: "http://203.0.113.10:8008" }), /HTTPS/);
  await assert.rejects(fs.access(out), { code: "ENOENT" });
});

test("output aliases cannot redirect a rebuild into source directories", async t => {
  const directory = await temporary(t);
  const source = path.join(directory, "source");
  await fs.mkdir(path.join(source, "client"), { recursive: true });
  await fs.mkdir(path.join(source, "bin"));
  const marker = path.join(source, "client", "keep.js");
  await fs.writeFile(marker, "do not delete");
  const alias = path.join(source, "bin", "alias");
  await fs.symlink(path.join(source, "client"), alias, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(packageToy({ root: source, out: path.join(alias, "toy") }), /must not replace source/);
  assert.equal(await fs.readFile(marker, "utf8"), "do not delete");
});

test('field candidate serves hashed actor URLs without exposing the second map', {timeout: 60000}, async t => {
  try { await fs.access(path.join(root, '.local/cordon/assets/maps/cordon-field/1/manifest.json')); }
  catch (e) { if (e.code === 'ENOENT') return t.skip('requires baked field'); throw e; }
  const out = path.join(await temporary(t), 'public');
  await packageToy({ root, out, field: true });
  const names = await files(out);
  assert.ok(!names.some(name => /cordon-halsey|dust2|grayharbor|\.local/.test(name)));
  assert.ok(names.includes('client/maps/previews/cordon-field.webp'));
  const base = pathToFileURL((await fs.realpath(out)) + path.sep);
  const { fetchAsset } = await import(new URL('client/packed-assets.js', base));
  await checkOnlinePreview(base);
  const catalog = await checkTraining(base);
  const field = catalog.maps.find(map => map.id === 'cordon-field');
  assert.ok(field);
  assert.deepEqual(field.training.modes.map(mode => mode.id), ['cordon','cordon-relay']);
  assert.ok(names.includes('assets/training/solo.bin'));
  assert.ok(names.includes('client/solo-worker.js'));
  assert.ok(!names.includes('assets/maps/cordon-field/1/gameplay.json'));
  assert.ok(names.includes('assets/training/field.bin'));
  const { loadSoloFiles } = await import(new URL('client/solo-map.js', base));
  const simulation = await loadSoloFiles(field.id,field.version, async url => new Response(await fs.readFile(url)));
  assert.deepEqual(simulation['maps/cordon-field/1/world.json'], new Uint8Array(
    await fs.readFile(path.join(root,'content/cordon-field/1/world.json'))));
  const prefix = 'assets/maps/cordon-field/1/';
  const actors = JSON.parse(await fs.readFile(path.join(out, prefix, 'actors.json')));
  const manifest = JSON.parse(await fs.readFile(path.join(root, '.local/cordon', prefix, 'manifest.json')));
  const entries = Object.values(actors).flatMap(group => Object.values(group));
  entries.push({file:'scene.glb', bytes:manifest.sceneBytes, sha256:manifest.sceneSHA256});
  assert.equal(entries.length, 13);
  for (const entry of entries) {
    const url = new URL(prefix + entry.file + '?v=' + entry.sha256, base);
    const response = await fetchAsset(url, {}, async file => {
      assert.ok(file.href.endsWith('.' + entry.sha256.slice(0,16) + '.bin'));
      return new Response(await fs.readFile(file));
    });
    const data = Buffer.from(await response.arrayBuffer());
    assert.equal(data.length, entry.bytes);
    assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256);
  }
});
