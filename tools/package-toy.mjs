import { buildFieldData, buildSolo } from "./build-solo.mjs";
import { rendererWeapons } from "./weapon-source/balance.mjs";
import { parseStartupPackHeader } from "../client/startup-pack.js";
import { checkWeaponCatalog } from "./sync-weapon-catalog.mjs";
import { MODEL_WEAPONS } from '../client/weapon-catalog.js';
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
const publicFiles = [
  "index.html", "i18n-zh.js", "dist/game.js", "assets/first-light.mp3", "client/menu-score.js", "assets/armoury.json", "client/packed-assets.js", "assets/grips.json", "assets/startup-pack.bin",
  "assets/hotel-wood-color.webp", "assets/hotel-wood-surface.webp", "client/maps/hotel-wood.js", "client/maps/hotel-baked.js", "client/maps/hotel-scene.js", "client/maps/scene-registry.js", "client/maps/operator-lobby.js", "client/maps/operator-stage.js",
  "assets/lobby-apron.webp", "client/maps/lobby-apron.js", "client/maps/lobby-operator.js", "client/maps/lobby-pose.js",
  "client/maps/lobby-head.js", "client/maps/lobby-kit.js", "client/maps/lobby-tailor.js",
  ...MODEL_WEAPONS.map(w => "assets/models/" + w.model.file), "client/combat-models.js", "client/first-person-grip.js", "client/operator-gloves.js", "client/operator-field-kit.js", "client/operator-motion.js", "client/m200-handling.js",
  "client/api-config.js", "client/audio-bake.js", "client/audio-bake-worker.js", "client/bench.js", "client/bootstrap.js", "client/catalog.js", "client/content-adapters.js", "client/desktop-input.js",
  "client/maps/map-picker.js", "client/maps/training-catalog.js", "client/maps/training-world.js",
  "client/maps/map-profiles.js",
  "client/maps/gltf-scene.js", "client/maps/scene-download.js", "client/maps/map-hud.js", "client/modes/teams.js", "client/modes/hardpoint.js", "client/modes/defusal.js", "client/modes/defusal-view.js", "client/modes/team-spectator.js", "client/modes/zombies.js", "client/modes/cordon-radar.js", "client/modes/cordon-motion.js", "client/modes/cordon-surface.js", "client/modes/cordon-hud.js", "client/maps/cordon-water.js", "client/room-content.js", "client/scene-layers.js", "client/match-loading.js",
  "training.html", "assets/models/hotel-operator.glb", "client/training.js", "client/training.css",
  "client/maps/hotel-standalone.js", "client/maps/hotel-standalone-materials.js",
  "client/modes/coop-summary.js", "client/modes/infected-view.js", "client/modes/cordon-supplies.js",
  "client/modes/cordon-training.js", "client/modes/cordon-training-hud.js", "client/modes/cordon-training-hud.css",
  "client/training-modes.js", "client/modes/hardpoint-view.js", "client/modes/hardpoint-view.css",
  "client/training-picker.js", "client/hosted-training.js", "client/hosted-training-game.js", "client/hosted-training-loadout.js",
  "client/report-clock.js", "client/ui/report-view.js", "client/ui/report-frame.js", "client/ui/report-tabs.js",
  "client/ui/report-animation.js", "client/ui/rank-timeline.js", "client/ui/rank-emblem.js",
  "client/ui/report-camos.js", "client/ui/camo-swatch.js", "client/ui/report-growth.js",
  "client/ui/report-performance.js", "client/ui/report-medals.js",
  "client/hosted-training-progress.js", "client/hosted-training-report.js", "client/shot-stats.js", "client/weapon-camo.js",
  "client/training-layout.js", "client/training-layout.css", "client/training-overlay.js",
  "client/training-audio.js", "client/training-feedback.js", "client/training-tactics.js", "client/maps/radar-plan.js",
  "client/training-keys.js", "client/training-keys.css", "client/training-settings.js", "client/training-input.js", "client/training-tactics.css",
  "client/training-scene.js", "client/training-controls.js", "client/training-fx.js", "client/training-hud.js", "client/render-surface.js",
  "client/combat-rigs.js", "client/weapon-presets.js", "client/attachment-profiles.js", "client/carbine-model.js", "client/gunsmith-preview.js", "client/m200-profile.js", "client/m200-view.js", "client/compact-model.js", "client/compact-view.js", "client/weapon-sockets.js", "client/training-loadouts.js", "client/training-loadout-menu.js", "client/rifle-model.js",
  "client/scene-disposer.js", "client/snapshot-codec.js", "client/join-hello.js", "client/match-core.js", "client/weapon-model.js", "client/training-session.js",
  "client/actor-pool.js", "client/actor-gear.js", "client/match-layer.js", "client/match-view.js", "client/match-pause-board.js",
  "client/standalone-match.js", "client/standalone-glass.js", "client/glass-state.js", "client/solo-connection.js", "client/actor-view.js", "client/actor-kit.js", "client/weapon-view.js", "client/view-arms.js", "client/weapon-balance.js",
  "renderer.html", "client/renderer.js", "client/renderer.css", "client/scene-viewer.js",
  "client/maps/map-materials.js", "client/maps/static-batch.js",
  "client/native-runtime.js", "client/maps/map-scene.js", "client/maps/map-registry.js", "client/maps/standalone.js", "client/three-runtime.js",
  "client/vendor/three-core-180.js", "client/vendor/three-module-180.js",
  "client/vendor/three-core.js", "client/vendor/gltf-loader.js", "client/vendor/buffer-geometry-utils.js", "client/vendor/LICENSE.txt",
  "client/vendor/meshopt-decoder.js", "client/vendor/meshopt-LICENSE.txt",
  "client/round-hud.js", "client/round-record.js", "client/match-medals.js", "client/native-report.js", "client/local-prediction.js", "client/remote-actors.js", "client/reload-sync.js", "client/weapon-recovery.js", "client/snapshot-stream.js", "client/online-feedback.js", "client/shot-pattern.js",
  "client/online-presentation.js", "client/online-actor-view.js",
  "client/online-game.js", "client/online-kit.js", "client/online-builds.js", "client/online-layer.js", "client/modes/cordon-spectator-view.js", "client/online-match-view.js",
  "client/network-match.js", "client/network-mode.js", "client/network-report.js",
  "client/online-viewmodel.js", "client/online-weapon-motion.js", "client/viewmodel-pass.js", "client/optic-mark.css",
  "client/connection-policy.js", "client/room-scene.js", "client/room-session.js", "client/solo-session.js", "client/solo-grenades.js", "client/solo-worker.js", "client/session-timing.js", "client/solo-clock.js", "client/online-lobby.js",
  "client/solo-map.js", "client/classic-training.js", "client/action-policy.js", "client/session-equipment.js", "client/native-room.js", "client/weapon-rigs.js",
  "client/engine.js", "client/lobby.js", "client/lobby-selection.js", "client/net.js", "client/socket-transport.js", "client/native-raycast.js", "client/performance-policy.js",
  "client/pointer-lock.js", "client/locomotion.js", "client/impact-surfaces.js", "client/glass.js", "client/allegiance.js",
  "client/touch-layout.js", "client/touch-settings.js", "client/gyro-aim.js", "client/screen-orientation.js",
  "client/input-devices.js", "client/input-settings.js", "client/aim-input.js", "client/gamepad-controls.js", "client/key-bindings.js", "client/key-binding-settings.js",
  "client/pvp.js", "client/simulation.js", "client/startup-cache.js", "client/startup-geometry.js", "client/startup-pack.js",
  "client/telemetry.js", "client/touch-controls.js", "client/touch-input.js", "client/menu-layout.js",
  "client/toy-account.js", "client/toy-container.js", "client/toy-menu.js", "client/toy-play-auth.js", "client/training-kills.js",
  "client/online-kills.js", "client/online-results.js", "client/runtime-diagnostics.js",
  "client/camo-catalog.js", "client/rank-progress.js", "client/combat-progress.js",
  "client/weapon-catalog.js", "client/progress-ledger.js", "client/native-progress.js", "client/weapon-challenges.js", "client/rpk-challenges.js", "client/toy-weapons.js",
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

export async function packageToy({
  root = projectRoot, field = false, rebuildSolo = false, out = "bin/toy", apiOrigin: configuredOrigin = (process.env.GH_API_ORIGIN ?? defaultApiOrigin).trim(), preferredTransport,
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
  const files = [...publicFiles, ...await mapPublicFiles(root)];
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
  const bundle = await fs.readFile(path.join(root, "dist/game.js"));
  const pack = await fs.readFile(path.join(root, "assets/startup-pack.bin"));
  const bundleHash = validateStartupAssets(bundle, pack);
  extras.set("assets/startup-pack.bin", pack);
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
      "cordon-field": { type: "boolean" }, help: { type: "boolean" },
    }, allowPositionals: false });
    if (values.help) console.log(help);
    else {
      console.log(JSON.stringify(await packageToy({
        field: values["cordon-field"], rebuildSolo: true, out: values.out, apiOrigin: values["api-origin"], preferredTransport: values["preferred-transport"],
      }), null, 2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
