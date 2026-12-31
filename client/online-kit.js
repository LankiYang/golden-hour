import { boltCycle } from './m200-profile.js';
import { appliedBuild, appliedBuildFields, joinBuildFields } from './online-builds.js';
import { secondaryWeapon } from './training-loadouts.js';
import { ATTACHMENT_SLOTS, DEFAULT_PRIMARY_WEAPON, PRIMARY_WEAPON_IDS, WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';
import { isWeaponCamo, standalonePreset } from './weapon-presets.js';

function activePreset(id, local, fields, capacity) {
  // Only a pre-join preview reads local attachments. From welcome until
  // reset, the menu may describe a different build queued for next spawn.
  const saved = fields ? appliedBuild(fields, id) : local;
  const choices = WEAPON_ATTACHMENT_CHOICES[id];
  const build = {};
  for (const slot of ATTACHMENT_SLOTS) {
    if (choices[slot].includes(saved?.[slot])) build[slot] = saved[slot];
  }
  if (isWeaponCamo(local?.camo)) build.camo = local.camo;
  const preset = standalonePreset(id, build);
  if (!capacity || capacity === preset.capacity) return preset;
  // Older hosts can send an individualized capacity without a magazine ID.
  // Derive a matching visual from the catalog. The core owns actual ammo.
  const magazine = choices.magazine.find(part => standalonePreset(id, { magazine: part }).capacity === capacity);
  return magazine ? standalonePreset(id, { ...build, magazine }) : preset;
}

export function createOnlineKit({ runtime, gate }) {
  const capacities = new Map();
  let pending, equipped, fields, current;

  function supportedPrimary(primary = pending ?? runtime.ctx.settings.primary) {
    return PRIMARY_WEAPON_IDS.includes(primary) && (!capacities.size || capacities.has(primary)) &&
      gate?.canEquipWeapon?.(primary) === true ? primary : DEFAULT_PRIMARY_WEAPON;
  }
  function select(primary = runtime.ctx.settings.primary) {
    current = null;
    pending = supportedPrimary(primary);
    return pending;
  }
  function joinBuilds(primary) {
    return joinBuildFields(runtime, supportedPrimary(primary));
  }
  function loadoutCommand(primary) {
    const weapon = supportedPrimary(primary);
    return { type: 'equip', weapon, ...joinBuildFields(runtime, weapon) };
  }
  function receive(event) {
    if (event.type === 'equipped' || event.type === 'equip-rejected') {
      const id = event.type === 'equipped' ? event.weapon : event.primary;
      if (PRIMARY_WEAPON_IDS.includes(id)) equipped = id;
      return;
    }
    if (event.type !== 'welcome' && event.type !== 'loadout') return;
    fields = appliedBuildFields(fields, event);
    if (event.type === 'welcome') capacities.clear();
    // A legacy patch can replace a gun's parts without refreshing its spec.
    for (const id of capacities.keys()) {
      if (appliedBuild(event, id)) capacities.set(id, undefined);
    }
    for (const spec of event.weapons ?? []) capacities.set(spec.id, spec.mag);
    if (capacities.size && !capacities.has(equipped)) equipped = undefined;
    current = null;
  }
  function choice(id) {
    return activePreset(id, runtime.weaponBuild(id), fields, capacities.get(id));
  }
  function selection(heldWeapon) {
    // Welcome has no primary ID. Retain the last confirmed primary when
    // swapping to a pistol, even across a same-seat reconnect.
    if (PRIMARY_WEAPON_IDS.includes(heldWeapon)) equipped = heldWeapon;
    const primary = heldWeapon && equipped ? equipped : supportedPrimary();
    const weapon = heldWeapon === secondaryWeapon ? secondaryWeapon : primary;
    if (weapon === secondaryWeapon) equipped = primary;
    if (current?.weapon === weapon && current.slots.primary === primary) return current;
    const main = choice(primary), side = choice(secondaryWeapon);
    const [active, partner] = weapon === primary ? [main, side] : [side, main];
    const handling = Object.fromEntries([main, side].map(p => [p.weapon,
      { movement: p.movement, cycle: p.boltAction ? boltCycle : undefined }]));
    current = { weapon, build: active.build, partner, slots: { primary, secondary: secondaryWeapon }, handling };
    return current;
  }
  function reset() {
    capacities.clear();
    pending = equipped = fields = current = undefined;
  }

  return { select, supportedPrimary, joinBuilds, loadoutCommand, receive, selection, reset,
    get deployedPrimary() { return equipped; } };
}
