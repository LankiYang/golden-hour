import { gzipSync } from 'node:zlib';
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { apiOrigin } from "../client/api-config.js";
import { mapPublicFiles } from './map-bundles.mjs';

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const defaultApiOrigin = "https://111.170.156.109:8008";
const publicFiles = [
  "index.html", "i18n-zh.js", "dist/game.js", "assets/first-light.mp3", "client/menu-score.js", "assets/armoury.json", "client/packed-assets.js", "assets/grips.json", "assets/startup-pack.bin",
  "assets/hotel-wood-color.webp", "assets/hotel-wood-surface.webp", "client/maps/hotel-wood.js", "client/maps/hotel-baked.js",
  "assets/models/hotel-carbine.glb", "assets/models/m200.glb", "assets/models/rpk.glb", "assets/models/acr.glb", "assets/models/vector.glb", "assets/models/scar.glb", "assets/models/mk14.glb", "client/combat-models.js", "client/m200-handling.js",
  "client/api-config.js", "client/bench.js", "client/bootstrap.js", "client/catalog.js", "client/content-adapters.js", "client/desktop-input.js",
  "client/maps/map-picker.js", "client/maps/training-catalog.js", "client/maps/training-world.js",
  "client/maps/previews/hotel.webp", "client/maps/previews/sublevel-07.webp", "client/maps/previews/shipment.webp", "client/maps/previews/terminal.webp", "client/maps/previews/nuketown.webp",
  "client/maps/gltf-scene.js", "client/maps/scene-download.js", "client/maps/map-hud.js", "client/modes/teams.js", "client/modes/hardpoint.js", "client/modes/defusal.js", "client/modes/defusal-view.js", "client/modes/zombies.js", "client/modes/cordon-radar.js", "client/modes/cordon-motion.js", "client/modes/cordon-surface.js", "client/modes/cordon-hud.js", "client/maps/cordon-water.js", "client/room-content.js", "client/scene-layers.js", "client/match-loading.js",
  "client/vendor/three-core.js", "client/vendor/gltf-loader.js", "client/vendor/buffer-geometry-utils.js", "client/vendor/LICENSE.txt",
  "client/vendor/meshopt-decoder.js", "client/vendor/meshopt-LICENSE.txt",
  "client/engine.js", "client/lobby.js", "client/net.js", "client/socket-transport.js", "client/native-raycast.js", "client/performance-policy.js",
  "client/pointer-lock.js", "client/locomotion.js", "client/impact-surfaces.js", "client/glass.js", "client/allegiance.js",
  "client/touch-layout.js", "client/touch-settings.js", "client/gyro-aim.js", "client/screen-orientation.js",
  "client/input-devices.js", "client/input-settings.js", "client/aim-input.js", "client/gamepad-controls.js", "client/key-bindings.js", "client/key-binding-settings.js",
  "client/pvp.js", "client/simulation.js", "client/startup-cache.js", "client/startup-geometry.js", "client/startup-pack.js",
  "client/telemetry.js", "client/touch-controls.js", "client/touch-input.js", "client/menu-layout.js",
  "client/toy-account.js", "client/toy-menu.js", "client/toy-play-auth.js", "client/training-kills.js",
  "client/online-kills.js", "client/online-results.js", "client/runtime-diagnostics.js",
  "client/weapon-catalog.js", "client/progress-ledger.js", "client/native-progress.js", "client/rpk-challenges.js", "client/toy-weapons.js",
  "client/ui/primitives.js", "client/ui/menu-router.js", "client/ui/menu-slots.js", "client/ui/lobby-theme.js", "client/ui/mw-lobby.css",
  "client/webgl-context.js", "client/webrtc.js",
  "client/pvp.css", "client/touch-controls.css", "client/menu-layout.css",
];
const inside = (parent, child) => {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
};
const escapeAttribute = value => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

async function canonicalDestination(destination) {
  let existing = destination;
  const missing = [];
  for (;;) {
    try {
      return path.join(await fs.realpath(existing), ...missing.reverse());
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      missing.push(path.basename(existing));
      const parent = path.dirname(existing);
      if (parent === existing) throw error;
      existing = parent;
    }
  }
}

// The cooperative map is advertised by the room server, never by the
// training catalog. Only these client assets may leave the local bake.
async function fieldAssets(root) {
  const prefix = 'assets/maps/cordon-field/1/';
  const assets = new Map();
  const read = async file => {
    const name = prefix + file;
    const source = path.join(root, '.local/cordon', name);
    if ((await fs.realpath(source)) !== source || !(await fs.lstat(source)).isFile())
      throw Error('Invalid field input ' + name);
    return fs.readFile(source);
  };
  const scene = JSON.parse(await read('manifest.json'));
  if (scene.id !== 'cordon-field' || scene.version !== '1' || scene.sceneAsset !== prefix + 'scene.glb')
    throw Error('Wrong cooperative map');
  const actors = await read('actors.json');
  const meta = JSON.parse(actors);
  assets.set(prefix + 'actors.json', actors);
  async function add(file, entry) {
    const data = await read(file);
    if (entry?.file !== file || entry.bytes !== data.length ||
        createHash('sha256').update(data).digest('hex') !== entry.sha256)
      throw Error('Invalid field asset ' + file);
    assets.set(prefix + file, data);
  }
  await add('scene.glb', { file: 'scene.glb', bytes: scene.sceneBytes, sha256: scene.sceneSHA256 });
  for (const kind of ['walker', 'brute', 'runner'])
    for (const lod of [1, 2, 3]) await add(kind + '-lod' + lod + '.glb', meta[kind][lod]);
  for (const prop of ['ammo', 'med', 'drone']) await add(prop + '.glb', meta.props[prop]);
  return assets;
}

export async function packageToy({
  root = projectRoot, field = false, out = "bin/toy", apiOrigin: configuredOrigin = defaultApiOrigin, preferredTransport,
} = {}) {
  root = await fs.realpath(root);
  const origin = configuredOrigin === "" ? "" : apiOrigin(configuredOrigin, "https://www.bilibilitoy.com/");
  if (preferredTransport !== undefined && preferredTransport !== "webrtc")
    throw Error("--preferred-transport must be webrtc or omitted.");
  const transportAttribute = preferredTransport === "webrtc" ? ' data-preferred-transport="webrtc"' : "";
  const destination = path.resolve(root, out);
  const canonical = await canonicalDestination(destination);
  const bin = path.join(root, "bin");
  // Only generated bin children may be replaced inside the source tree. Also
  // inspect real paths so a symlink cannot turn an output into a source folder.
  for (const candidate of [destination, canonical]) {
    if (inside(candidate, root) || (inside(root, candidate) && (!inside(bin, candidate) || candidate === bin)))
      throw Error("--out must not replace source files, the repository, or bin itself; use a bin subdirectory or an external directory.");
  }
  try {
    if ((await fs.lstat(destination)).isSymbolicLink()) throw Error("--out must not be a symbolic link.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  // Validate every input before touching an existing output.
  const files = [...publicFiles, ...await mapPublicFiles(root)];
  if (field) files.push("client/maps/previews/cordon-field.webp");
  for (const name of files) {
    const source = path.join(root, name);
    if (!(await fs.lstat(source)).isFile() || path.relative(source, await fs.realpath(source)) !== "")
      throw Error(`Public input must be a regular, non-symlink file: ${name}`);
  }
  const extras = field ? await fieldAssets(root) : new Map();
  files.push(...extras.keys());
  const bundle = await fs.readFile(path.join(root, "dist/game.js"));
  const bundleHash = createHash("sha256").update(bundle).digest("hex");
  let html = await fs.readFile(path.join(root, "index.html"), "utf8");
  if (!/<html\b[^>]*\bdata-bundle="[^"]*"/i.test(html)) throw Error("index.html is missing its data-bundle attribute.");
  html = html.replace(/<html\b[^>]*>/i, tag => tag
    .replace(/\sdata-(?:api-origin|preferred-transport|share-url|local-dev)=(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\bdata-bundle="[^"]*"/i, `data-bundle="${bundleHash}"`)
    .replace(/>$/, ` data-api-origin="${escapeAttribute(origin)}"${transportAttribute}>`));
  if (html.includes("__GH_BUNDLE_VERSION__")) throw Error("Unresolved bundle hash placeholder.");

  await fs.mkdir(path.dirname(destination), { recursive: true });
  const staging = await fs.mkdtemp(path.join(path.dirname(destination), ".toy-package-"));
  try {
    const packed = {};
    for (const name of files) {
      if (name === 'client/packed-assets.js') continue;
      const target = path.join(staging, name);
      await fs.mkdir(path.dirname(target), { recursive: true });
      if (name === "index.html") await fs.writeFile(target, html);
      else if (name === "dist/game.js") await fs.writeFile(target, bundle);
      else if (name.endsWith('.glb')) {
        const raw = extras.get(name) ?? await fs.readFile(path.join(root, name));
        const hash = createHash('sha256').update(raw).digest('hex').slice(0, 16);
        packed[name] = name.slice(0, -4) + '.' + hash + '.bin';
        await fs.writeFile(path.join(staging, packed[name]), gzipSync(raw, { level: 9 }));
      }
      else if (extras.has(name)) await fs.writeFile(target, extras.get(name));
      else await fs.copyFile(path.join(root, name), target);
    }
    const module = 'client/packed-assets.js';
    const source = await fs.readFile(path.join(root, module), 'utf8');
    const marker = '/* toy-assets */ {}';
    if (!source.includes(marker)) throw Error('Missing packed asset table');
    await fs.writeFile(path.join(staging, module), source.replace(marker, () => JSON.stringify(packed)));
    await fs.rm(destination, { recursive: true, force: true });
    await fs.rename(staging, destination);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
  return { out: destination, bundleHash, apiOrigin: origin, files: files.length };
}

const help = `Build the public-only Golden Hour Toy package (no upload or review submission).
Usage: node tools/package-toy.mjs [--cordon-field] [--api-origin ORIGIN] [--preferred-transport webrtc] [--out DIRECTORY]

--cordon-field  Include the stadium for cooperative rooms, without local-only maps.
--api-origin  Backend Origin; HTTPS required except localhost HTTP development.
              Default: ${defaultApiOrigin}; pass an empty string to disable.
--preferred-transport webrtc
              Use WebRTC first when the HTTPS origin only forwards signaling.
--out         Fresh output directory. Default: bin/toy (relative to the repo).
              Inside the repo only bin subdirectories are allowed. Existing output
              is replaced, so stale/private files cannot survive a rebuild.
--help        Show this help.

Only the explicit public entry, renderer, i18n, browser modules/CSS and startup assets
are copied. The existing renderer is not rebuilt or re-baked. Relative resources
continue to work below /toy/<slug>/<version>/index.html.
`;

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: {
      "api-origin": { type: "string" }, "preferred-transport": { type: "string" }, out: { type: "string" },
      "cordon-field": { type: "boolean" }, help: { type: "boolean" },
    }, allowPositionals: false });
    if (values.help) console.log(help);
    else console.log(JSON.stringify(await packageToy({
      field: values["cordon-field"], out: values.out, apiOrigin: values["api-origin"], preferredTransport: values["preferred-transport"],
    }), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
