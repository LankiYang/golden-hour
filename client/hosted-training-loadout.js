import { ATTACHMENT_SLOTS, DEFAULT_PRIMARY_WEAPON, WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID } from './weapon-catalog.js';
import { pairedLoadout, secondaryWeapon } from './training-loadouts.js';
import { isWeaponCamo } from './weapon-presets.js';

// The lobby's weaponBuild already enforces the gunsmith's attachment and
// per-weapon paint rules. Copy just IDs, never raw saves, stats or entitlements.
export function hostedTrainingLoadout(runtime, gate) {
  const selected = runtime.ctx.settings.primary;
  const primary = typeof selected === 'string' && Object.hasOwn(WEAPON_BY_ID, selected) &&
    WEAPON_BY_ID[selected].slot === 'primary' && gate?.canEquipWeapon?.(selected) === true
    ? selected : DEFAULT_PRIMARY_WEAPON;
  function choice(weapon) {
    const active = runtime.weaponBuild(weapon);
    const build = {};
    for (const slot of ATTACHMENT_SLOTS) {
      if (WEAPON_ATTACHMENT_CHOICES[weapon][slot].includes(active?.[slot])) build[slot] = active[slot];
    }
    if (isWeaponCamo(active?.camo)) build.camo = active.camo;
    return { weapon, build };
  }
  return Object.freeze(pairedLoadout(choice(primary), choice(secondaryWeapon)));
}

// Read only the approved finish's pixels. The original renderer keeps its
// materials, texture objects and ownership of the backing bitmaps.
export function hostedWeaponCamo(runtime) {
  if (runtime.weaponCamo) return runtime.weaponCamo;
  const art = runtime.models?.m200Art;
  return id => {
    if (!isWeaponCamo(id) || id === 'factory') return;
    const finish = art?.camo?.(id, 'metal');
    if (!finish?.map?.image) return;
    return {
      image: finish.map.image, orm: finish.roughnessMap?.image, repeat: finish.map.repeat.x,
      emissive: finish.emissiveMap?.image,
    };
  };
}
