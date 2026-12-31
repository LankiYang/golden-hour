import { buildFieldData, buildSolo } from "./build-solo.mjs";
import { rendererWeapons } from "./weapon-source/balance.mjs";
import { parseStartupPackHeader } from "../client/startup-pack.js";
import { isArmouryImage as image } from "./armoury-icons.mjs";
import { checkWeaponCatalog } from "./sync-weapon-catalog.mjs";
import { MODEL_WEAPONS, WEAPON_IDS } from '../client/weapon-catalog.js';
import { previewFile } from '../client/maps/map-profiles.js';
import { gzipSync } from 'node:zlib';
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { apiOrigin } from "../client/api-config.js";
import { trainingByMap } from "../client/maps/training-catalog.js";
import { mapPublicFiles } from './map-bundles.mjs';

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const defaultApiOrigin = "";
// Only the dual-entry package can choose the legacy runtime. Keep these
// inputs separate so --engine can also build in a tree without dist/.
const legacyFiles = [
  "dist/game.js", "client/entry.js", "client/bootstrap.js", "client/legacy-play.js", "client/native-runtime.js", "client/native-room.js",
  "client/native-raycast.js", "client/audio-bake.js", "client/audio-bake-worker.js", "client/combat-models.js",
  "client/operator-gloves.js", "client/operator-motion.js", "client/m200-handling.js", "client/weapon-rigs.js",
  "client/engine.js", "client/locomotion.js", "client/impact-surfaces.js", "client/session-equipment.js",
  "client/online-feedback.js", "client/reload-sync.js", "client/weapon-recovery.js", "client/solo-session.js",
  "client/round-record.js", "client/native-report.js", "client/training-kills.js", "client/telemetry.js",
  "client/maps/operator-lobby.js", "client/maps/lobby-operator.js", "client/maps/lobby-pose.js",
  "client/maps/lobby-head.js", "client/maps/lobby-tailor.js",
  "assets/hotel-wood-color.webp", "assets/hotel-wood-surface.webp", "client/maps/hotel-wood.js",
  "client/maps/hotel-scene.js", "client/maps/scene-registry.js", "client/maps/training-world.js", "client/maps/gltf-scene.js",
  "client/bench.js", "client/classic-training.js", "client/content-adapters.js", "client/glass.js", "client/maps/map-hud.js",
  "client/modes/teams.js", "client/modes/cordon-hud.js", "client/modes/defusal-view.js", "client/modes/defusal.js",
  "client/modes/hardpoint.js", "client/modes/team-spectator.js", "client/modes/zombies.js", "client/scene-layers.js",
  "client/online-actor-view.js", "client/online-presentation.js", "client/online-viewmodel.js", "client/online-weapon-motion.js",
  "client/remote-actors.js", "client/viewmodel-pass.js",
];
// Shared with the same-origin Go server. Models and map releases come
// from their respective catalogs, never a recursive public directory.
const publicFiles = [
  ...JSON.parse(await fs.readFile(new URL("../internal/transport/engine-files.json", import.meta.url), "utf8")),
  ...MODEL_WEAPONS.map(w => "assets/models/" + w.model.file),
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

// Keep the browser playlists in sync with loadSoloStatic in the Go server.
export function trainingRelease({ field, profiles }, includeField) {
  if (includeField) return { field, profiles };
  return { profiles: Object.fromEntries(Object.entries(profiles).filter(([, profile]) => !profile.cooperative)) };
}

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
  assets.set(prefix + 'manifest.json', Buffer.from(JSON.stringify(scene)));
  assets.set('assets/training/field.bin', await buildFieldData(root));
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

export function validateStartupAssets(bundle, pack) {
  const hash = createHash("sha256").update(bundle).digest("hex");
  parseStartupPackHeader(pack.buffer.slice(pack.byteOffset, pack.byteOffset + pack.length), hash);
  const source = bundle.toString("utf8");
  for (const [id, definition] of Object.entries(rendererWeapons)) {
    if (!source.includes(definition)) throw Error("Renderer weapon balance is out of date: " + id);
  }
  return hash;
}

// shell-art.js looks up flat icons and shaded cards by weapon ID. Keep
// hydrateArmoury's two array fields, including an empty legacy card map.
export function engineArmoury(data, source) {
  const pack = JSON.parse(data);
  if (pack?.source !== source || !/^[a-f0-9]{64}$/.test(source))
    throw Error("Startup asset source mismatch: assets/armoury.json");
  if (pack.schema !== 1 || !pack.shaded || typeof pack.shaded !== 'object' || Array.isArray(pack.shaded) ||
      !Object.values(pack.shaded).every(image)) throw Error("Invalid armoury metadata.");
  const flat = [];
  for (const name of ['flat', 'cards', 'swatches']) {
    if (!Array.isArray(pack[name])) throw Error("Invalid armoury table: " + name);
    const seen = new Set();
    for (const pair of pack[name]) {
      if (!Array.isArray(pair) || pair.length !== 2) throw Error("Invalid armoury entry: " + name);
      const [key, value] = pair;
      if (typeof key !== 'string' || !key || seen.has(key)) throw Error("Invalid armoury key: " + name);
      seen.add(key);
      if (name === 'flat') {
        if (!image(value?.sil) || !image(value.line) || !Number.isFinite(value.aspect) || value.aspect <= 0)
          throw Error("Invalid armoury icon: " + key);
        if (!key.includes('|')) flat.push(pair);
      } else if (!image(value)) throw Error("Invalid armoury image: " + key);
    }
    if (name === 'flat') {
      for (const id of ['frag', ...WEAPON_IDS]) {
        if (!seen.has(id) || !Object.hasOwn(pack.shaded, id)) throw Error("Missing armoury artwork: " + id);
      }
    }
  }
  pack.flat = flat;
  pack.cards = [];
  // Match the Go encoder's ordering of the outer map, leaving each retained
  // record and the ordering of the engine-visible tables unchanged.
  return Buffer.from(JSON.stringify(Object.fromEntries(Object.keys(pack).sort().map(key => [key, pack[key]]))));
}

// Re-index the existing GHSP v1 chunks. The independent renderer consumes
// gloves, sleeves and weapon finishes, never the old operators or scenery.
// Preserve the artwork source id shared with armoury.json and grips.json.
export function engineStartupPack(pack) {
  const { header, dataStart } = parseStartupPackHeader(pack.buffer.slice(pack.byteOffset, pack.byteOffset + pack.length));
  const { source, arms } = header;
  const packs = header.camos?.packs;
  if (!/^[a-f0-9]{64}$/.test(source) || !arms?.geometry || !packs)
    throw Error("Missing independent startup assets.");
  const ids = new Map(), chunks = [];
  const align = n => Math.ceil(n / 8) * 8;
  let size = 0;
  function retain(ref) {
    if (!ref || typeof ref !== "object") return;
    if (!Object.hasOwn(ref, "chunk")) {
      for (const child of Object.values(ref)) retain(child);
      return;
    }
    const id = ref.chunk, chunk = header.chunks[id];
    if (!Number.isInteger(id) || !chunk) throw Error("Invalid startup chunk reference.");
    if (!ids.has(id)) {
      ids.set(id, chunks.length);
      chunks.push({ ...chunk, offset: size });
      size += align(chunk.byteLength);
    }
    ref.chunk = ids.get(id);
  }
  retain(arms);
  retain(packs);
  const json = Buffer.from(JSON.stringify({ schema: 1, source, chunks, arms, camos: { packs } }));
  const start = 8 + align(json.length);
  const bytes = Buffer.alloc(start + size);
  bytes.write("GHSP");
  bytes.writeUInt32LE(json.length, 4);
  json.copy(bytes, 8);
  for (const [original, id] of ids) {
    const from = dataStart + header.chunks[original].offset;
    pack.copy(bytes, start + chunks[id].offset, from, from + chunks[id].byteLength);
  }
  return { bytes, source };
}

export async function packageToy({
  root = projectRoot, field = false, rebuildSolo = false, engine = false, out = engine ? "bin/toy-engine" : "bin/toy",
  apiOrigin: configuredOrigin = (process.env.GH_API_ORIGIN ?? defaultApiOrigin).trim(), preferredTransport,
} = {}) {
  await checkWeaponCatalog();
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
  const files = [...publicFiles, ...(engine ? [] : legacyFiles), ...await mapPublicFiles(root)];
  const extras = field ? await fieldAssets(root) : new Map();
  // The default package uses the checked-in simulator, without requiring Go
  // or a restored cooperative map. Field releases rebuild it from source.
  const simulation = field && rebuildSolo ? await buildSolo() : null;
  for (const name of ['assets/training/solo.bin', 'assets/training/wasm_exec.js', 'assets/training/GO-LICENSE.txt']) {
    if (simulation) extras.set(name, simulation.get(name));
    else files.push(name);
  }
  // Include cards only for maps actually shipped, never every local preview.
  for (const file of [...files, ...extras.keys()]) {
    const match = /^assets\/maps\/([^/]+)\/[^/]+\/scene\.glb$/.exec(file);
    const preview = match && previewFile(match[1]);
    if (preview) files.push('client/maps/' + preview);
  }
  for (const name of files) {
    const source = path.join(root, name);
    if (!(await fs.lstat(source)).isFile() || path.relative(source, await fs.realpath(source)) !== "")
      throw Error(`Public input must be a regular, non-symlink file: ${name}`);
  }
  files.push(...extras.keys());
  const catalog = 'assets/maps/catalog.json';
  const registry = JSON.parse(await fs.readFile(path.join(root, catalog)));
  const solo = trainingRelease(JSON.parse(await fs.readFile(path.join(root, 'assets/training/catalog.json'))), field);
  if (field) registry.maps.push(solo.field);
  trainingByMap(solo.profiles, new Map(registry.maps.map(map => [map.id, map])), registry.teamVariants);
  registry.training = solo.profiles;
  registry.manifests = Object.fromEntries(await Promise.all(registry.maps.map(async ({ id, version }) => {
    const name = 'assets/maps/' + id + '/' + version + '/manifest.json';
    return [id, JSON.parse(extras.get(name) ?? await fs.readFile(path.join(root, name)))];
  })));
  extras.set(catalog, Buffer.from(JSON.stringify(registry)));
  const pack = await fs.readFile(path.join(root, "assets/startup-pack.bin"));
  let bundleHash;
  if (engine) {
    const { source, bytes } = engineStartupPack(pack);
    bundleHash = source;
    extras.set("assets/startup-pack.bin", bytes);
    const armoury = "assets/armoury.json", grips = "assets/grips.json";
    extras.set(armoury, engineArmoury(await fs.readFile(path.join(root, armoury)), source));
    const poses = await fs.readFile(path.join(root, grips));
    if (JSON.parse(poses).source !== source) throw Error("Startup asset source mismatch: " + grips);
    extras.set(grips, poses);
  } else {
    const bundle = await fs.readFile(path.join(root, "dist/game.js"));
    bundleHash = validateStartupAssets(bundle, pack);
    extras.set("dist/game.js", bundle);
    extras.set("assets/startup-pack.bin", pack);
  }
  let html = await fs.readFile(path.join(root, "index.html"), "utf8");
  if (!/<html\b[^>]*\bdata-bundle="[^"]*"/i.test(html)) throw Error("index.html is missing its data-bundle attribute.");
  if (engine) {
    if (!html.includes('src="./client/entry.js"') || /dist\/game\.js|client\/bootstrap\.js/.test(html))
      throw Error("index.html must boot through the runtime entry without legacy preloads.");
    html = html.replaceAll("./client/entry.js", "./client/boot-engine.js");
  }
  html = html.replace(/<html\b[^>]*>/i, tag => tag
    .replace(/\sdata-(?:api-origin|preferred-transport|share-url|local-dev|runtime)=(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\bdata-bundle="[^"]*"/i, `data-bundle="${bundleHash}"`)
    .replace(/>$/, ` data-api-origin="${escapeAttribute(origin)}"${transportAttribute}${engine ? ' data-runtime="engine"' : ""}>`));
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
Usage: node tools/package-toy.mjs [--engine] [--cordon-field] [--api-origin ORIGIN] [--preferred-transport webrtc] [--out DIRECTORY]

--engine      Build a standalone shell without the legacy runtime or dist/game.js.
              Defaults to bin/toy-engine so bin/toy is not replaced.
--cordon-field  Build the solo simulator and include the stadium for offline and cooperative play.
--api-origin  Backend Origin; HTTPS required except localhost HTTP development.
              Defaults to GH_API_ORIGIN when set, otherwise empty (solo-only).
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
      engine: { type: "boolean" }, "cordon-field": { type: "boolean" }, help: { type: "boolean" },
    }, allowPositionals: false });
    if (values.help) console.log(help);
    else {
      console.log(JSON.stringify(await packageToy({
        engine: values.engine, field: values["cordon-field"], rebuildSolo: true, out: values.out,
        apiOrigin: values["api-origin"], preferredTransport: values["preferred-transport"],
      }), null, 2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
