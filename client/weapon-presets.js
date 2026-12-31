import { ATTACHMENT_SLOTS, DEFAULT_PRIMARY_WEAPON, WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID } from './weapon-catalog.js';
import { scopeProfiles } from './m200-profile.js';
import { isWeaponCamo } from './camo-catalog.js';
import { balance } from './weapon-balance.js';

import { rigs } from './weapon-sockets.js';
import { legacyModifiers, presentation } from './attachment-profiles.js';

// Warm the same factory rifles for both team renderers. Cooperative
// rooms have no bot seats and load only the weapons their squad carries.
export const teamActorWeapons = Object.freeze([DEFAULT_PRIMARY_WEAPON, 'rpk', 'smg', 'shotgun']);

// Cosmetic vocabulary only. The lobby decides which paint a weapon may wear.
export { isWeaponCamo };

function preset(weapon, build) {
  const { stats, attachments, reload } = balance[weapon];
  const catalog = WEAPON_BY_ID[weapon];
  const sight = scopeProfiles[build.optic];
  const stockOnly = catalog.build.stockMovementOnly;
  let mobility = stockOnly ? 1 : stats.mobility, adsMove = stockOnly ? 1 : stats.adsMove;
  let capacity = stats.mag, reloadTime = reload, adsTime = stats.adsTime, kickScale = 1;
  for (const slot of ATTACHMENT_SLOTS) {
    const id = build[slot];
    const mod = attachments?.[id] ?? legacyModifiers[id] ?? scopeProfiles[id];
    if (mod?.magScale) capacity = stats.pump ? stats.mag + 2 : Math.round(stats.mag * mod.magScale);
    capacity = mod?.mag ?? capacity;
    reloadTime = reloadTime * (mod?.reload ?? 1) + (mod?.reloadAdd ?? 0);
    mobility *= mod?.mobility ?? 1;
    adsMove *= mod?.adsMove ?? 1;
    adsTime *= mod?.adsTime ?? presentation[id]?.adsTime ?? 1;
    kickScale *= presentation[id]?.kick ?? 1;
  }
  const optic = presentation[build.optic];
  const reticle = rigs[weapon]?.sights[build.optic]?.reticle ?? optic?.reticle;
  const flashScale = presentation[build.muzzle]?.flash ?? 1;
  const laser = build.underbarrel === 'laser' || build.underbarrel === 'veclaser';
  return Object.freeze({ weapon, build: Object.freeze({ ...build, camo: 'factory' }), label: catalog.short,
    opticLabel: sight?.label, zoom: sight ? stats.zoom * sight.zoom : undefined,
    reticle, magnification: optic?.zoom ?? 1, kickScale, flashScale, laser,
    movement: Object.freeze({ mobility, adsMove }), reloadTime,
    fast: build.magazine.endsWith('fast'), pump: !!stats.pump, boltAction: catalog.model?.action === 'm200',
    capacity, extended: capacity > stats.mag, drum: build.magazine === 'rpk75',
    auto: stats.auto, rpm: stats.rpm, adsTime });
}

// Validate partial requests per slot, then intern only combinations actually
// used. No eager cartesian product or unvalidated URL/cache keys.
const cache = new Map();
// The lobby re-reads both builds on replay. Keep only the latest painted
// choice per weapon so unchanged rigs can be reused across fresh snapshots.
const painted = new Map();
export function standalonePreset(id, requested = {}) {
  if (typeof id !== 'string' || !Object.hasOwn(WEAPON_BY_ID, id)) throw Error('未适配的武器模型 ' + id);
  const choices = WEAPON_ATTACHMENT_CHOICES[id];
  if (!requested || typeof requested !== 'object' || Array.isArray(requested) ||
      Object.keys(requested).some(slot => slot !== 'camo' && !ATTACHMENT_SLOTS.includes(slot)))
    throw Error('未适配的武器配件组合 ' + id);
  const camo = Object.hasOwn(requested, 'camo') ? requested.camo : 'factory';
  const fields = ATTACHMENT_SLOTS.map(slot => Object.hasOwn(requested, slot) ? requested[slot] : choices[slot][0] ?? '');
  if (!isWeaponCamo(camo) || fields.some((value, i) => {
    const options = choices[ATTACHMENT_SLOTS[i]];
    return options.length ? !options.includes(value) : value !== '';
  })) throw Error('未适配的武器配件组合 ' + id);
  const key = [id, ...fields].join(':');
  if (!cache.has(key)) cache.set(key, preset(id, Object.fromEntries(ATTACHMENT_SLOTS.map((slot, i) => [slot, fields[i]]))));
  const base = cache.get(key);
  if (camo === 'factory') return base;
  const recent = painted.get(id);
  if (recent?.base === base && recent.choice.build.camo === camo) return recent.choice;
  const build = Object.freeze({ ...base.build, camo });
  const choice = Object.freeze({ ...base, build });
  painted.set(id, { base, choice });
  return choice;
}

export const weaponPresets = Object.freeze([
  standalonePreset('ar'),
  standalonePreset('rpk'),
  // Mirror internal/game/rpk.go for the menu label and visual ADS timing only.
  standalonePreset('rpk', { magazine: 'rpk75' }),
  ...['acr', 'scar', 'vector', 'mk14'].flatMap(weapon =>
    WEAPON_ATTACHMENT_CHOICES[weapon].magazine
      .filter((id, index) => !index || balance[weapon].attachments[id]?.mag > balance[weapon].stats.mag)
      .map(magazine => standalonePreset(weapon, { magazine }))),
  ...['smg', 'shotgun', 'pistol'].flatMap(weapon =>
    WEAPON_ATTACHMENT_CHOICES[weapon].magazine.map(magazine => standalonePreset(weapon, { magazine }))),
  ...WEAPON_ATTACHMENT_CHOICES.m200.optic.flatMap(optic =>
    WEAPON_ATTACHMENT_CHOICES.m200.magazine.map(magazine => standalonePreset('m200', { optic, magazine }))),
]);
