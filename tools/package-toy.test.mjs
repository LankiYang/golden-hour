import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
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
  const result = await packageToy({ root, out, apiOrigin: "https://114.66.0.56:8008" });
  const pageURL = await serve(t, out);
  const response = await fetch(pageURL);
  assert.equal(response.status, 200);
  const html = await response.text();
  const bundle = await fs.readFile(path.join(root, "dist/game.js"));
  const hash = createHash("sha256").update(bundle).digest("hex");
  assert.equal(html.match(/data-bundle="([^"]*)"/)[1], hash);
  assert.equal(result.bundleHash, hash);
  assert.equal(html.match(/data-api-origin="([^"]*)"/)[1], "https://114.66.0.56:8008");
  assert.ok(!html.includes("data-share-url"));
  assert.ok(!html.includes("__GH_BUNDLE_VERSION__"));
  for (const resource of ["./client/pointer-lock.js", "./client/locomotion.js", "./client/startup-geometry.js", "./assets/operators.bin", "./assets/grips.json", "./client/progress-ledger.js", "./client/native-progress.js", "./client/toy-weapons.js"])
    assert.equal((await fetch(new URL(resource, pageURL))).status, 200, resource);
  const resources = Array.from(html.matchAll(/(?:src|href)="(\.\/[^"#]*)"/g), match => match[1]);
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
    assert.ok(/^(?:index\.html|i18n-zh\.js|dist\/game\.js|assets\/(?:armoury\.json|operators\.bin|grips\.json|startup-pack\.bin|hotel-wood-(?:color|surface)\.webp|models\/(?:hotel-carbine|m200|rpk|acr|vector|scar|mk14)\.glb)|assets\/maps\/(?:catalog\.json|[a-z0-9-]+\/[A-Za-z0-9._-]+\/(?:manifest\.json|world\.json|gameplay\.json|scene\.glb|build\.json|LICENSE\.txt))|client\/maps\/previews\/(?:hotel|sublevel-07|shipment|terminal)\.webp|client\/(?:(?:maps|modes|ui|vendor)\/)?(?:[a-z0-9-]+\.(?:js|css)|(?:meshopt-)?LICENSE\.txt))$/.test(name), name);
    assert.ok(!/(?:test|\.pem|\.key|\.git|ops|internal|\.go$)/.test(name), name);
  }
  assert.ok(names.includes('assets/models/hotel-carbine.glb'));
  assert.ok(names.includes('assets/models/m200.glb'));
  assert.ok(names.includes('assets/models/rpk.glb'));
  for (const extra of ['acr', 'vector', 'scar', 'mk14']) {
    assert.ok(names.includes(`assets/models/${extra}.glb`));
  }
  assert.ok(!names.includes('assets/models/hotel-operator.glb'), 'native characters must not download the retired overlay');
  const registry = await (await fetch(new URL('./assets/maps/catalog.json', pageURL))).json();
  assert.deepEqual(registry.maps.map(map => map.id), ['hotel', 'sublevel-07', 'shipment', 'terminal']);
  assert.ok(!names.some(name => /^(?:assets\/maps\/(?:port|dust2|sublevel-07-defusal)\/|client\/modes\/defusal\.js$)/.test(name)), 'unshipped maps and defusal assets must not ship');
  const displayNames = await Promise.all(registry.maps.map(async map =>
    (await (await fetch(new URL('./assets/maps/' + map.id + '/' + map.version + '/manifest.json', pageURL))).json()).name));
  assert.deepEqual(displayNames, ['暮色酒店', '地下变电站', '装卸货场', '国际航站楼']);
  const prefix = `./assets/maps/sublevel-07/${registry.maps.find(ref => ref.id === 'sublevel-07').version}`;
  const manifest = await (await fetch(new URL(prefix + '/manifest.json', pageURL))).json();
  const model = Buffer.from(await (await fetch(new URL('./' + manifest.sceneAsset, pageURL))).arrayBuffer());
  assert.equal(model.length, manifest.sceneBytes);
  assert.equal(createHash('sha256').update(model).digest('hex'), manifest.sceneSHA256);
  assert.equal((await fetch(new URL('./tools/map-source/sublevel-07.js', pageURL))).status, 404);
  assert.equal((await fetch(new URL(prefix + '/props.glb', pageURL))).status, 404);
  for (const secret of [".local/dev-key.pem", ".git/config", "ops/golden-hour.service", "client/net.test.js", "cmd/server/main.go", "package.json"]) {
    const denied = await fetch(new URL(secret, pageURL));
    assert.equal(denied.status, 404, secret);
  }
});

test("default Toy package points at the live multiplayer backend", async t => {
  const directory = await temporary(t);
  const out = path.join(directory, "public");
  const result = await packageToy({ root, out });
  assert.equal(result.apiOrigin, "https://111.170.156.109:8008");
  const html = await fs.readFile(path.join(out, "index.html"), "utf8");
  assert.equal(html.match(/data-api-origin="([^"]*)"/)[1], "https://111.170.156.109:8008");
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
  await assert.rejects(packageToy({ root, out, apiOrigin: "http://114.66.0.56:8008" }), /HTTPS/);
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
