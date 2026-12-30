import { WEAPON_BY_ID } from "../../client/weapon-catalog.js";
import { balance } from "../../client/weapon-balance.js";
export { balance };

// Preserve the original renderer's compact spelling and field order. A no-op
// rebuild must leave every baked geometry and AI fingerprint intact.
function literal(value) {
  if (typeof value === "number") return String(value).replace(/^0\./, ".");
  if (typeof value === "boolean") return value ? "!0" : "!1";
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(literal).join(",") + "]";
  return "{" + Object.entries(value).map(([key, v]) => key + ":" + literal(v)).join(",") + "}";
}

// The four native slots live inside the initial object. New slots are
// statements after it and must have an installer in the renderer.
export const rendererWeapons = Object.fromEntries(Object.entries(balance).map(([id, {stats}]) => [
  id, !WEAPON_BY_ID[id]?.model?.shell ? id + ":" + literal(stats) : "Ya." + id + "=" + literal(stats) + ";",
]));

// Bot profiles are exported from the running renderer, then checked against
// the authored weapon data. Both directions use the same simulation fields.
export function botWeaponStats(stats) {
  return Object.fromEntries(["id", "auto", "rpm", "dmg", "range", "head", "mag", "pellets", "hip"]
    .map(key => [key, stats[key]]));
}
