import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID, WEAPON_IDS, WEAPON_PROTOCOL_LIMITS } from "../client/weapon-catalog.js";
import { validateWeaponRigs } from "../client/weapon-rigs.js";
import { balance } from "./weapon-source/balance.mjs";

const target = new URL("../internal/game/weapon_catalog_gen.go", import.meta.url);

// Only permit effects consumed by the server for each slot. Requiring an
// explicit entry even for cosmetic parts catches misspelled or omitted IDs.
const effectFields = {
  optic: ["adsTime", "adsMove", "mobility"],
  muzzle: ["adsTime", "falloff"],
  underbarrel: ["adsTime", "adsMove", "mobility", "hip"],
  magazine: ["adsTime", "reload", "mag", "reserve"],
  stock: ["adsTime", "adsMove", "mobility"],
};

function validateAttachments(weapon, { hipBloom, attachments }) {
  const { id, build } = weapon;
  const extended = build?.field === "weaponBuilds" && !build.stockMovementOnly;
  if (!extended) {
    if (attachments || hipBloom !== undefined) throw Error("Unexpected attachment effects: " + id);
    return;
  }
  if (!Number.isFinite(hipBloom) || hipBloom < 0 || !attachments)
    throw Error("Missing attachment effects: " + id);
  const choices = WEAPON_ATTACHMENT_CHOICES[id];
  const expected = new Set();
  for (const slot of ATTACHMENT_SLOTS) {
    for (const part of choices[slot].slice(1)) {
      const effect = attachments[part];
      if (!Object.hasOwn(attachments, part) || !effect || typeof effect !== "object" ||
          Array.isArray(effect) || expected.has(part) || (effect.mag === undefined) !== (effect.reserve === undefined))
        throw Error("Invalid attachment effects: " + id + "/" + part);
      expected.add(part);
      for (const [key, value] of Object.entries(effect)) {
        if (!effectFields[slot].includes(key) || !Number.isFinite(value) || value <= 0 ||
            (["mag", "reserve"].includes(key) && (!Number.isInteger(value) || value > 65535)))
          throw Error("Invalid attachment modifier: " + id + "/" + part + "/" + key);
      }
    }
  }
  if (Object.keys(attachments).length !== expected.size) throw Error("Unknown attachment effects: " + id);
}

export function validateBalance(entries, catalog = WEAPON_BY_ID) {
  if (Object.keys(entries).length !== Object.keys(catalog).length)
    throw Error("Weapon balance and catalog have different lengths");
  for (const [id, item] of Object.entries(catalog)) {
    const { stats: s, reach, reload, spread, botDistance } = entries[id] ?? {};
    if (!s || s.id !== id || s.name !== item.name || s.impulse !== item.impulse)
      throw Error("Weapon balance metadata mismatch: " + id);
    const pair = v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
    if (!pair(s.dmg) || !pair(s.range) || s.dmg[0] < s.dmg[1] || s.dmg[1] <= 0 ||
        s.range[0] < 0 || s.range[1] <= s.range[0] || s.range[1] > reach ||
        !pair(s.hip) || s.hip[0] < 0 || s.hip[0] > s.hip[1] || !Number.isFinite(s.ads) || s.ads < 0 ||
        botDistance > reach || ![s.rpm, s.head, s.adsTime, s.mobility, s.adsMove, reach, reload, botDistance].every(n => Number.isFinite(n) && n > 0) ||
        !Number.isFinite(spread) || spread < 0 ||
        !Number.isSafeInteger(s.pellets) || s.pellets < 1 || s.pellets > 255 ||
        ![s.mag, s.reserve].every(n => Number.isSafeInteger(n) && n > 0 && n <= 65535))
      throw Error("Invalid weapon balance: " + id);
    validateAttachments(item, entries[id]);
  }
}

function renderEffects(id) {
  const { hipBloom, attachments } = balance[id];
  const parts = Object.entries(attachments);
  const width = Math.max(...parts.map(([part]) => part.length));
  const rows = parts.map(([part, effect]) => {
    const fields = Object.entries(effect).map(([k, value]) => k + ": " + value).join(", ");
    const key = (JSON.stringify(part) + ":").padEnd(width + 3);
    return `\t\t${key} {${fields}},`;
  });
  return `\t"${id}": {hipBloom: ${hipBloom}, effects: map[string]attachmentEffect{
${rows.join("\n")}
\t}},`;
}

function renderCatalog() {
  validateBalance(balance);
  validateWeaponRigs();
  const weapons = WEAPON_IDS.map(id => {
    const {stats: s, reach, reload, spread} = balance[id];
    return `\t{ID: "${id}", Damage: ${s.dmg[0]}, MinDamage: ${s.dmg[1]}, FalloffStart: ${s.range[0]}, FalloffEnd: ${s.range[1]}, Head: ${s.head}, Range: ${reach}, Interval: 60.0 / ${s.rpm}, Reload: ${reload}, Mag: ${s.mag}, Reserve: ${s.reserve}, Pellets: ${s.pellets}, Spread: ${spread}},`;
  });
  const rows = WEAPON_IDS.map((id, slot) => {
    const { model, build } = WEAPON_BY_ID[id];
    const { stats: s, botDistance } = balance[id];
    return `\t${slot}: {"${id}", "${model?.file ?? ""}", "${build?.field ?? ""}", ${s.adsTime}, ${s.mobility}, ${s.adsMove}, ${s.hip[0]}, ${s.hip[1]}, ${s.ads}, ${botDistance}},`;
  });
  const choices = WEAPON_IDS.flatMap(id => {
    const slots = WEAPON_ATTACHMENT_CHOICES[id];
    if (!slots) throw Error("Missing attachment choices for " + id);
    const channel = WEAPON_BY_ID[id].build?.field;
    if (!channel) throw Error("Missing attachment channel for " + id);
    const fields = ATTACHMENT_SLOTS.map(slot => {
      const values = slots[slot].map(value => JSON.stringify(value)).join(", ");
      return "[]string{" + values + "}";
    });
    return `\t"${id}": {${fields.join(", ")}},`;
  });
  return `// Code generated by node tools/sync-weapon-catalog.mjs; DO NOT EDIT.

package game

var weaponProtocolLimits = [...]int{${WEAPON_PROTOCOL_LIMITS.join(", ")}}

var weaponCatalog = [...]weaponRegistration{
${rows.join("\n")}
}

var Weapons = registerWeapons([]Weapon{
${weapons.join("\n")}
})

var buildChoices = map[string]attachmentChoices{
${choices.join("\n")}
}

var extendedSpecs = map[string]extendedWeaponSpec{
${WEAPON_IDS.filter(id => balance[id].attachments).map(renderEffects).join("\n")}
}
`;
}

export async function checkWeaponCatalog() {
  if (await readFile(target, "utf8") !== renderCatalog())
    throw Error("Go weapon catalog is out of date. Run node tools/sync-weapon-catalog.mjs");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await writeFile(target, renderCatalog());
}
