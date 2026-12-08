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
  "index.html", "i18n-zh.js", "dist/game.js", "assets/armoury.json", "assets/operators.bin", "assets/grips.json", "assets/startup-pack.bin",
  "assets/hotel-wood-color.webp", "assets/hotel-wood-surface.webp", "client/maps/hotel-wood.js", "client/maps/hotel-baked.js",
  "assets/models/hotel-carbine.glb", "assets/models/m200.glb", "assets/models/rpk.glb", "assets/models/acr.glb", "assets/models/vector.glb", "assets/models/scar.glb", "assets/models/mk14.glb", "client/combat-models.js", "client/m200-handling.js",
  "client/api-config.js", "client/bench.js", "client/bootstrap.js", "client/catalog.js", "client/content-adapters.js", "client/desktop-input.js",
  "client/maps/map-picker.js", "client/maps/training-catalog.js", "client/maps/training-world.js",
  "client/maps/previews/hotel.webp", "client/maps/previews/sublevel-07.webp", "client/maps/previews/shipment.webp", "client/maps/previews/terminal.webp",
  "client/maps/gltf-scene.js", "client/maps/scene-download.js", "client/maps/map-hud.js", "client/modes/teams.js", "client/modes/hardpoint.js", "client/modes/zombies.js", "client/room-content.js", "client/scene-layers.js", "client/match-loading.js",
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

export async function packageToy({
  root = projectRoot, out = "bin/toy", apiOrigin: configuredOrigin = defaultApiOrigin, preferredTransport,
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
  for (const name of files) {
    const source = path.join(root, name);
    if (!(await fs.lstat(source)).isFile() || path.relative(source, await fs.realpath(source)) !== "")
      throw Error(`Public input must be a regular, non-symlink file: ${name}`);
  }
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
    for (const name of files) {
      const target = path.join(staging, name);
      await fs.mkdir(path.dirname(target), { recursive: true });
      if (name === "index.html") await fs.writeFile(target, html);
      else if (name === "dist/game.js") await fs.writeFile(target, bundle);
      else await fs.copyFile(path.join(root, name), target);
    }
    await fs.rm(destination, { recursive: true, force: true });
    await fs.rename(staging, destination);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
  return { out: destination, bundleHash, apiOrigin: origin, files: files.length };
}

const help = `Build the public-only Golden Hour Toy package (no upload or review submission).
Usage: node tools/package-toy.mjs [--api-origin ORIGIN] [--preferred-transport webrtc] [--out DIRECTORY]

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
      help: { type: "boolean" },
    }, allowPositionals: false });
    if (values.help) console.log(help);
    else console.log(JSON.stringify(await packageToy({
      out: values.out, apiOrigin: values["api-origin"], preferredTransport: values["preferred-transport"],
    }), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
