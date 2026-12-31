function camo(id, name, tier, need, desc) {
  return Object.freeze({ id, name, tier, need: need && Object.freeze(need), desc });
}

// Menu and unlock notifications share the original order and display text.
export const CAMO_CATALOG = Object.freeze([
  camo('factory', 'FACTORY', 0, null, 'As issued.'),
  camo('dune', 'DUNE', 1, { kills: 5 }, 'Flat dark earth with worn edges.'),
  camo('timberline', 'TIMBERLINE', 1, { kills: 15 }, 'Hand-sprayed woodland through netting.'),
  camo('fracture', 'FRACTURE', 1, { kills: 30 }, 'Urban shards in three greys.'),
  camo('tigerstripe', 'TIGERSTRIPE', 2, { headshots: 5 }, 'Black brushstrokes over olive and tan.'),
  camo('topo', 'EMBER TOPO', 2, { headshots: 15 }, 'Burnt-orange contour lines on matte black.'),
  camo('carbon', 'CARBON WEAVE', 2, { kills: 60 }, 'Twill-weave carbon under clear coat.'),
  camo('damascus', 'DAMASCUS', 3, { kills: 100 }, 'Folded-steel waves, acid etched.'),
  camo('gold', 'SOLSTICE GOLD', 3, { kills: 150, headshots: 30 }, 'Polished gold with engraved scrollwork.'),
  camo('obsidian', 'MOLTEN OBSIDIAN', 4, { allGold: true }, 'Black glass with a slow ember glow in the cracks.'),
]);

const names = {
  factory: '原厂',
  dune: '沙丘', timberline: '林线', fracture: '碎裂', tigerstripe: '虎纹',
  topo: '余烬等高线', carbon: '碳纤维', damascus: '大马士革',
  gold: '至日金', obsidian: '熔岩黑曜石',
};

export function camoName(id) {
  return Object.hasOwn(names, id) ? names[id] : '';
}

const byId = new Map(CAMO_CATALOG.map(entry => [entry.id, entry]));
export const isWeaponCamo = id => byId.has(id);

// Keep each generation's Obsidian requirements stable as the arsenal grows.
const original = ['ar', 'smg', 'shotgun', 'pistol'];
const goldRosters = new Map([
  ...original.map(weapon => [weapon, original]),
  ['m200', [...original, 'm200']],
]);

export function legacyGoldRoster(weapon) {
  return goldRosters.get(weapon)?.slice() ?? [];
}

export function legacyCamoUnlocked(profile, weapon, id) {
  const roster = goldRosters.get(weapon);
  const entry = byId.get(id);
  if (!roster || !entry) return false;
  const { need } = entry;
  if (!need) return true;
  if (need.allGold) return roster.every(gun => legacyCamoUnlocked(profile, gun, 'gold'));
  const stats = profile?.weapons?.[weapon];
  return (!need.kills || stats?.kills >= need.kills) &&
    (!need.headshots || stats?.headshots >= need.headshots);
}
