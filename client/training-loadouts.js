import { ATTACHMENT_SLOTS, DEFAULT_PRIMARY_WEAPON, WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID, WEAPON_CATALOG } from './weapon-catalog.js';
import { standalonePreset, weaponPresets as trainingLoadouts } from './weapon-presets.js';

export { trainingLoadouts };

export function selectedLoadout(query, prefix = '') {
  const id = query.get(prefix + 'weapon');
  if (!Object.hasOwn(WEAPON_BY_ID, id)) return standalonePreset(DEFAULT_PRIMARY_WEAPON);
  const parts = {};
  for (const slot of ATTACHMENT_SLOTS) {
    const part = query.get(prefix + slot);
    if (WEAPON_ATTACHMENT_CHOICES[id][slot].includes(part)) parts[slot] = part;
  }
  return standalonePreset(id, parts);
}

// Keep both guns in a shareable training URL. Drop stale parameters when
// changing weapons, especially a previously selected magnified scope.
export function writePair(query, loadout) {
  for (const [prefix, choice] of [['', loadout], ['other-', loadout.partner]]) {
    const { weapon, build } = choice;
    query.set(prefix + 'weapon', weapon);
    for (const slot of ATTACHMENT_SLOTS) {
      const key = prefix + slot;
      if (slot === 'magazine' || (slot === 'optic' && choice.opticLabel) ||
          build[slot] !== standalonePreset(weapon).build[slot]) query.set(key, build[slot]);
      else query.delete(key);
    }
  }
}

// Send attachment IDs only. The Go host determines ammo, reserve, reload
// duration and damage and returns the active specs in the welcome event.
export function trainingBuildFields(weapon, build) {
  const selected = standalonePreset(weapon, build).build;
  const { field } = WEAPON_BY_ID[weapon].build;
  const ids = Object.fromEntries(ATTACHMENT_SLOTS.map(slot => [slot, selected[slot]]));
  return { [field]: field === 'weaponBuilds' ? { [weapon]: ids } : ids };
}

export const secondaryWeapon = WEAPON_CATALOG.find(w => w.slot === 'secondary').id;

// Keep both slots when switching which gun starts in hand. The other gun
// is always a validated preset, never arbitrary URL fields or account data.
export function pairedLoadout(choice, previous) {
  const active = standalonePreset(choice.weapon, choice.build);
  const slot = WEAPON_BY_ID[active.weapon].slot;
  const partner = [previous, previous?.partner].find(p => p && WEAPON_BY_ID[p.weapon]?.slot !== slot);
  return { ...active, partner: partner ? standalonePreset(partner.weapon, partner.build)
    : standalonePreset(slot === 'primary' ? secondaryWeapon : DEFAULT_PRIMARY_WEAPON) };
}

export function selectedPair(query) {
  return pairedLoadout(selectedLoadout(query), selectedLoadout(query, 'other-'));
}

export function roundEquipment({ weapon, build, partner }) {
  const active = standalonePreset(weapon, build);
  const pair = pairedLoadout(active, partner);
  const [primary, secondary] = WEAPON_BY_ID[weapon].slot === 'primary' ?
    [active, pair.partner] : [pair.partner, active];
  const fields = trainingBuildFields(primary.weapon, primary.build);
  const sidearm = trainingBuildFields(secondary.weapon, secondary.build);
  return { primary, secondary,
    fields: { ...fields, weaponBuilds: { ...fields.weaponBuilds, ...sidearm.weaponBuilds } } };
}
