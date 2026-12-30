import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageToy } from "./package-toy.mjs";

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

async function checkTraining(base) {
  const { loadTrainingCatalog } = await import(new URL('client/maps/training-catalog.js', base));
  const catalog = await loadTrainingCatalog(async url => {
    assert.equal(url.href, new URL('assets/maps/catalog.json', base).href);
    return new Response(await fs.readFile(url));
  });
  for (const id of ['hotel', 'nuketown', 'sublevel-07', 'shipment', 'terminal', 'killhouse', 'rust', 'crash', 'favela']) {
    const map = catalog.maps.find(entry => entry.id === id);
    assert.deepEqual(map.training.modes[0], { id: 'tdm', name: '团队死斗' }, id);
    assert.equal(map.training.defaultDifficulty, 'regular');
    assert.equal(!!map.training.classic, ['hotel', 'nuketown', 'sublevel-07', 'shipment', 'terminal'].includes(id));
  }
  for (const id of ['hotel', 'nuketown', 'terminal']) {
    const map = catalog.maps.find(entry => entry.id === id);
    assert.deepEqual(map.training.modes.map(mode => mode.id), ['tdm', 'hardpoint']);
  }
  return catalog;
}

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
  // Every relative module dependency must ship too; otherwise the menu can
  // disappear at module evaluation while the 3D canvas keeps rendering.
  for (const name of names.filter(name => name.startsWith("client/") && name.endsWith(".js"))) {
    const source = await fs.readFile(path.join(out, name), "utf8");
    const dependencies = [...source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.[^"']+)["']/g)];
    for (const [, dependency] of dependencies) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(name), dependency));
      assert.ok(names.includes(target), `${name} imports missing public resource ${target}`);
    }
  }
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
