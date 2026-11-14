import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { apiOrigin } from "../client/api-config.js";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
// Temporarily paused; restore this address to enable multiplayer again.
// export const defaultApiOrigin = "https://114.66.0.56:8008";
export const defaultApiOrigin = "";
export const defaultShareURL = "https://www.bilibili.com/toy/golden-hour/index.html";
const publicFiles = [
  "index.html", "i18n-zh.js", "dist/game.js", "assets/armoury.json",
  "client/api-config.js", "client/bootstrap.js", "client/desktop-input.js",
  "client/engine.js", "client/lobby.js", "client/net.js", "client/performance-policy.js",
  "client/pvp.js", "client/simulation.js", "client/startup-cache.js",
  "client/telemetry.js", "client/touch-controls.js", "client/touch-input.js",
  "client/toy-account.js", "client/toy-menu.js", "client/training-kills.js",
  "client/online-kills.js",
  "client/webgl-context.js", "client/webrtc.js",
  "client/pvp.css", "client/touch-controls.css",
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

export async function packageToy({ root = projectRoot, out = "bin/toy", apiOrigin: configuredOrigin = defaultApiOrigin, shareURL = defaultShareURL } = {}) {
  root = await fs.realpath(root);
  const origin = configuredOrigin === "" ? "" : apiOrigin(configuredOrigin, "https://www.bilibilitoy.com/");
  const share = new URL(shareURL);
  if (share.protocol !== "https:" || share.username || share.password || share.search || share.hash ||
      share.origin !== "https://www.bilibili.com" || !/^\/toy\/[^/]+\/index\.html$/.test(share.pathname))
    throw Error("--share-url must be an official https://www.bilibili.com/toy/<slug>/index.html URL without query or fragment.");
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
  for (const name of publicFiles) {
    const source = path.join(root, name);
    if (!(await fs.lstat(source)).isFile() || path.relative(source, await fs.realpath(source)) !== "")
      throw Error(`Public input must be a regular, non-symlink file: ${name}`);
  }
  const bundle = await fs.readFile(path.join(root, "dist/game.js"));
  const bundleHash = createHash("sha256").update(bundle).digest("hex");
  let html = await fs.readFile(path.join(root, "index.html"), "utf8");
  if (!/<html\b[^>]*\bdata-bundle="[^"]*"/i.test(html)) throw Error("index.html is missing its data-bundle attribute.");
  html = html.replace(/<html\b[^>]*>/i, tag => tag
    .replace(/\sdata-(?:api-origin|share-url)=(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\bdata-bundle="[^"]*"/i, `data-bundle="${bundleHash}"`)
    .replace(/>$/, ` data-api-origin="${escapeAttribute(origin)}" data-share-url="${escapeAttribute(share.href)}">`));
  if (html.includes("__GH_BUNDLE_VERSION__")) throw Error("Unresolved bundle hash placeholder.");

  await fs.mkdir(path.dirname(destination), { recursive: true });
  const staging = await fs.mkdtemp(path.join(path.dirname(destination), ".toy-package-"));
  try {
    for (const name of publicFiles) {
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
  return { out: destination, bundleHash, apiOrigin: origin, shareURL: share.href, files: publicFiles.length };
}

const help = `Build the public-only Golden Hour Toy package (no upload or review submission).
Usage: node tools/package-toy.mjs [--api-origin ORIGIN] [--out DIRECTORY] [--share-url URL]

--api-origin  Backend Origin; HTTPS required except localhost HTTP development.
              Default: disabled (empty Origin); pass an Origin to re-enable.
--out         Fresh output directory. Default: bin/toy (relative to the repo).
              Inside the repo only bin subdirectories are allowed. Existing output
              is replaced, so stale/private files cannot survive a rebuild.
--share-url   Official Toy link copied alongside the room code, without pretending
              the wrapper forwards room queries. Default: ${defaultShareURL}
--help        Show this help.

Only the explicit public entry, renderer, i18n, browser modules/CSS and armoury
are copied. The existing renderer is not rebuilt or re-baked. Relative resources
continue to work below /toy/<slug>/<version>/index.html.
`;

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: {
      "api-origin": { type: "string" }, out: { type: "string" },
      "share-url": { type: "string" }, help: { type: "boolean" },
    }, allowPositionals: false });
    if (values.help) console.log(help);
    else console.log(JSON.stringify(await packageToy({ out: values.out, apiOrigin: values["api-origin"], shareURL: values["share-url"] }), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
