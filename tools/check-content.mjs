// Verify real server metadata against all client adapters before release.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { validateCatalog } from "../client/catalog.js";
import { modeAdapter, mapSceneAdapter } from "../client/content-adapters.js";
import { trainingByMap } from "../client/maps/training-catalog.js";
import { WEAPON_IDS } from "../client/weapon-catalog.js";
import { balance, botWeaponStats } from "./weapon-source/balance.mjs";
import { checkWeaponCatalog } from "./sync-weapon-catalog.mjs";
import { trainingRelease, validateStartupAssets } from "./package-toy.mjs";
import { mapPublicFiles } from "./map-bundles.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = file => readFile(path.join(root, file));

export function verifyBotWeapons(weapons) {
  const expected = Object.fromEntries(WEAPON_IDS.map(id => [id, botWeaponStats(balance[id].stats)]));
  if (!isDeepStrictEqual(weapons, expected)) throw Error("Stale bot weapons. Run npm run export-bots");
}

export function verifyContent(server, training) {
  const { maps, modes } = validateCatalog(server);
  const byID = new Map(maps.map(m => [m.id, m]));
  for (const map of maps) {
    if (!mapSceneAdapter(map.clientScene)) throw Error("Missing scene adapter for " + map.id);
  }
  for (const mode of modes) {
    if (!modeAdapter(mode.clientAdapter)) throw Error("Missing mode adapter for " + mode.id);
    if (!maps.some(map => map.modes.includes(mode.id))) throw Error("No compatible map for " + mode.id);
  }
  if (server.weapons.length !== WEAPON_IDS.length ||
      server.weapons.some((weapon, i) => weapon.id !== WEAPON_IDS[i])) throw Error("Weapon wire order mismatch");
  if (!training) return;
  const field = training.field && byID.get(training.field.id);
  if (training.field && (!field || field.version !== training.field.version)) throw Error("Training stadium mismatch");
  const assigned = trainingByMap(training.profiles, byID);
  for (const [id, profile] of assigned) {
    const map = byID.get(id);
    for (const entry of profile.modes) {
      const mode = modes.find(mode => mode.id === entry.id);
      if (!map.modes.includes(entry.id) || entry.name !== mode.name ||
          !!modeAdapter(mode.clientAdapter).cooperative !== !!profile.cooperative)
        throw Error("Unsupported training mode " + entry.id + " on " + id);
    }
  }
  if (field && !assigned.has(field.id)) throw Error("Missing stadium training profile");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const {values} = parseArgs({options: {"cordon-field": {type:"boolean"}}});
  const field = values["cordon-field"];
  const args = ["run", "./cmd/contentcheck"];
  if (field) args.push("-cordon-field");
  await checkWeaponCatalog();
  await mapPublicFiles(root);
  const hash = validateStartupAssets(await read("dist/game.js"), await read("assets/startup-pack.bin"));
  for (const asset of ["internal/game/bot_profiles.json", "assets/grips.json", "assets/armoury.json"]) {
    const metadata = JSON.parse(await read(asset));
    if (asset.endsWith("bot_profiles.json")) verifyBotWeapons(metadata.weapons);
    if (metadata.source !== hash) throw Error("Stale renderer metadata: " + asset);
  }
  const catalog = JSON.parse(execFileSync("go", args, {cwd: root}));
  verifyContent(catalog, trainingRelease(JSON.parse(await read("assets/training/catalog.json")), field));
  for (const {id, version, modes} of catalog.maps) console.log(id + "@" + version, modes.join(", "));
  console.log("Verified", catalog.maps.length, "maps,", catalog.modes.length, "modes and", catalog.weapons.length, "weapon slots.");
}
