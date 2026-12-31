import { CAMO_CATALOG, camoName, legacyCamoUnlocked, legacyGoldRoster } from '../camo-catalog.js';
import { weaponCamoStatus, weaponCamoUnlocked } from '../weapon-challenges.js';
import { DEFAULT_PRIMARY_WEAPON, PRIMARY_WEAPON_IDS, WEAPON_DISPLAY_NAMES, isKnownWeapon } from '../weapon-catalog.js';
import { camoSwatch } from './camo-swatch.js';
import { el } from './primitives.js';

export function legacyStatus(profile, weapon, need) {
  if (need.allGold) {
    const roster = legacyGoldRoster(weapon);
    const count = roster.filter(id => legacyCamoUnlocked(profile, id, 'gold')).length;
    return { t: count / roster.length, text: `${roster.length} 把武器中 ${count} 把已镀金` };
  }
  const stats = profile.weapons?.[weapon];
  const parts = [];
  let sum = 0;
  for (const [key, goal] of Object.entries(need)) {
    const value = Math.min(stats?.[key] ?? 0, goal);
    parts.push(`${value}/${goal} 次${key === 'kills' ? '击杀' : '爆头'}`);
    sum += value / goal;
  }
  return { t: sum / parts.length, text: parts.join(' · ') };
}

function camoRow(doc, swatches, weapon, camo, badge, status) {
  const name = WEAPON_DISPLAY_NAMES[weapon] + ' · ' + (camoName(camo.id) || camo.name);
  const to = status ? status.t.toFixed(3) : '1';
  return el('div', { doc, className: status ? 'e-camo' : 'e-camo new' },
    camoSwatch(doc, camo.id, 64, swatches),
    el('div', { doc },
      el('div', { doc, className: 'cn' },
        el('b', { doc, text: name }),
        el('i', { doc, text: badge })),
      el('div', { doc, className: 'xpbar' }, el('i', { doc, dataset: { to } })),
      el('div', { doc, className: 'cr', text: status?.text ?? '挑战完成' })));
}

export function camoRows(doc, { profile, stat, primary, swatches, confirmedKills }) {
  if (!profile) return [];
  const rows = [];
  const main = PRIMARY_WEAPON_IDS.includes(primary) ? primary : DEFAULT_PRIMARY_WEAPON;
  // Keep the HUD's unlock order, including rewards from a gun swapped out mid-round.
  const unlocks = new Map([[main, new Set()], ['pistol', new Set()]]);
  for (const event of stat?.unlocked ?? []) {
    if (!isKnownWeapon(event?.w) || !event.camo?.id) continue;
    if (!unlocks.has(event.w)) unlocks.set(event.w, new Set());
    unlocks.get(event.w).add(event.camo.id);
  }
  for (const [weapon, ids] of unlocks) {
    const earned = id => weaponCamoUnlocked(profile, weapon, id) ?? legacyCamoUnlocked(profile, weapon, id);
    for (const id of ids) {
      const camo = CAMO_CATALOG.find(entry => entry.id === id);
      if (camo?.need && earned(camo.id)) rows.push(camoRow(doc, swatches, weapon, camo, '已解锁'));
    }
    if (weapon !== main && weapon !== 'pistol') continue;
    const next = CAMO_CATALOG.find(camo => !earned(camo.id));
    if (!next) continue;
    const status = weaponCamoStatus(profile, weapon, next.id) ?? legacyStatus(profile, weapon, next.need);
    const baseline = stat?.base?.[weapon]?.kills;
    // A profile can refresh from a different device while this match runs.
    // Only its confirmed combat events count as this round's contribution.
    const delta = confirmedKills ? confirmedKills[weapon] ?? 0 :
      Number.isSafeInteger(baseline) && baseline >= 0 ? (profile.weapons?.[weapon]?.kills ?? 0) - baseline : 0;
    rows.push(camoRow(doc, swatches, weapon, next, delta > 0 ? '+' + delta : '', status));
  }
  return rows;
}
