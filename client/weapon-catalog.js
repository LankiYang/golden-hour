// Single source of truth for all frontend weapon metadata, display labels,
// unlock policies, and mastery groupings. Adding or tuning a weapon's UI
// presentation or unlock policy only requires editing WEAPON_CATALOG below.

// Wire slots are permanent. Presentation order may change without renumbering
// snapshots, cosmetic events or ordered progression data.
const m200Build = Object.freeze({ field: "m200Build", adapter: "m200Art" });
const rpkBuild = Object.freeze({ field: "rpkBuild", adapter: "rpkArt" });
const extendedBuild = Object.freeze({ field: "weaponBuilds", adapter: "rpkArt" });
const standardBuild = Object.freeze({ ...extendedBuild, stockMovementOnly: true });
// Imported rifles reuse a native animation shell. A null shell means that the
// native weapon itself receives replacement parts, retaining its own actions.
const model = (file, { shell = "ar", action = "rifle", key = null } = {}) =>
  Object.freeze({ file, shell, action, key });

export const WEAPON_CATALOG = Object.freeze([
  Object.freeze({
    wireId: 0, build: standardBuild, impulse: 7, model: model("hotel-carbine.glb", { shell: null, action: "overlay", key: "carbine" }),
    id: "ar", short: "KR-7", name: "KR-7 CARBINE", label: "KR-7 突击步枪",
    slot: "primary", legacy: true, isNew: false, role: "rifle", killScale: 1, camoChallenges: false,
    unlock: Object.freeze({ social: false, growth: null }),
  }),
  Object.freeze({
    wireId: 1, build: standardBuild, impulse: 5,
    id: "smg", short: "VESPER 9", name: "VESPER 9", label: "VESPER 9 冲锋枪",
    slot: "primary", legacy: true, isNew: false, role: "cqb", killScale: .95, camoChallenges: false,
    unlock: Object.freeze({ social: true, growth: null }),
  }),
  Object.freeze({
    wireId: 2, build: standardBuild, impulse: 6,
    id: "shotgun", short: "M12", name: "M12 BREACHER", label: "M12 霰弹枪",
    slot: "primary", legacy: true, isNew: false, role: "cqb", killScale: .85, camoChallenges: false,
    unlock: Object.freeze({ social: true, growth: null }),
  }),
  Object.freeze({
    wireId: 3, build: standardBuild, impulse: 6,
    id: "pistol", short: "STRIX 9", name: "STRIX 9", label: "STRIX 9 手枪",
    slot: "secondary", legacy: true, isNew: false, role: "cqb", killScale: .7, camoChallenges: false,
    unlock: Object.freeze({ social: false, growth: null }),
  }),
  Object.freeze({
    wireId: 4, impulse: 9, build: m200Build, model: model("m200.glb", { action: "m200" }),
    id: "m200", short: "M200", name: "M200 INTERVENTION", label: "M200 狙击枪",
    slot: "primary", legacy: true, isNew: false, role: "precision", killScale: .6, camoChallenges: false,
    unlock: Object.freeze({ social: false, growth: null }),
  }),
  Object.freeze({
    wireId: 5, impulse: 6, build: rpkBuild, model: model("rpk.glb"),
    id: "rpk", short: "RPK", name: "RPK LIGHT MACHINE GUN", label: "RPK 轻机枪",
    slot: "primary", legacy: true, isNew: false, role: "heavy", killScale: 1.05, camoChallenges: true,
    unlock: Object.freeze({ social: false, growth: null }),
  }),
  Object.freeze({
    wireId: 6, impulse: 7, build: extendedBuild, model: model("acr.glb"),
    id: "acr", short: "ACR 6.8", name: "ACR 6.8", label: "ACR 6.8",
    slot: "primary", legacy: false, isNew: true, role: "rifle", killScale: 1, camoChallenges: true,
    unlock: Object.freeze({ social: true, growth: Object.freeze({ rank: 4, kills: 50 }) }),
  }),
  Object.freeze({
    wireId: 7, impulse: 5, build: extendedBuild, model: model("vector.glb"),
    id: "vector", short: "Vector .45", name: "KRISS VECTOR .45", label: "KRISS Vector .45",
    slot: "primary", legacy: false, isNew: true, role: "cqb", killScale: .95, camoChallenges: true,
    unlock: Object.freeze({ social: true, growth: Object.freeze({ rank: 6, kills: 120 }) }),
  }),
  Object.freeze({
    wireId: 8, impulse: 8, build: extendedBuild, model: model("scar.glb"),
    id: "scar", short: "SCAR-H", name: "FN SCAR-H", label: "FN SCAR-H",
    slot: "primary", legacy: false, isNew: true, role: "heavy", killScale: .9, camoChallenges: true,
    unlock: Object.freeze({ social: true, growth: Object.freeze({ rank: 9, kills: 220, headshots: 35 }) }),
  }),
  Object.freeze({
    wireId: 9, impulse: 8, build: extendedBuild, model: model("mk14.glb"),
    id: "mk14", short: "Mk 14", name: "MK 14 EBR", label: "Mk 14 EBR",
    slot: "primary", legacy: false, isNew: true, role: "precision", killScale: .8, camoChallenges: true,
    unlock: Object.freeze({ social: true, growth: Object.freeze({ rank: 12, kills: 360, headshots: 65 }) }),
  }),
]);

export function indexWeaponCatalog(entries) {
  const ids = new Set(), keys = new Set(["operator"]), files = new Set();
  const slots = new Array(entries.length);
  for (const { id, wireId, model } of entries) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9_]*$/.test(id) || ids.has(id)) throw Error("Invalid or duplicate weapon ID: " + id);
    if (!Number.isInteger(wireId) || wireId < 0 || wireId > 255 || wireId >= slots.length || slots[wireId])
      throw Error("Invalid or duplicate weapon slot: " + wireId);
    ids.add(id);
    slots[wireId] = id;
    if (!model) continue;
    const key = model.key ?? id;
    if (!/^[a-z0-9_-]+\.glb$/.test(model.file) || files.has(model.file) || keys.has(key))
      throw Error("Invalid or duplicate model: " + id);
    files.add(model.file);
    keys.add(key);
  }
  return Object.freeze(slots);
}

export const WEAPON_IDS = indexWeaponCatalog(WEAPON_CATALOG);
// Each published revision freezes the supported prefix of the wire table.
export const WEAPON_PROTOCOL_LIMITS = Object.freeze([4, 6, 10]);
if (WEAPON_PROTOCOL_LIMITS[WEAPON_PROTOCOL_LIMITS.length - 1] !== WEAPON_IDS.length)
  throw Error("Append a weapon protocol revision for the new slots");
export const MODEL_WEAPONS = Object.freeze(WEAPON_CATALOG.filter(w => w.model));
export const EXTENDED_WEAPON_IDS = Object.freeze(WEAPON_CATALOG.filter(w => w.build?.field === "weaponBuilds").map(w => w.id));
export const WEAPON_ID_SET = new Set(WEAPON_IDS);
export const PRIMARY_WEAPON_IDS = Object.freeze(WEAPON_CATALOG.filter(w => w.slot === "primary").map(w => w.id));
export const WEAPON_BY_ID = Object.freeze(Object.fromEntries(WEAPON_CATALOG.map(w => [w.id, w])));
export const WEAPON_DISPLAY_NAMES = Object.freeze(Object.fromEntries(WEAPON_CATALOG.map(w => [w.id, w.name])));
export const WEAPON_LABELS = Object.freeze(Object.fromEntries(WEAPON_CATALOG.map(w => [w.id, w.label])));
export const KILL_SCALE = Object.freeze(Object.fromEntries(WEAPON_CATALOG.map(w => [w.id, w.killScale])));

export const FREE_BASE_WEAPONS = Object.freeze(WEAPON_CATALOG.filter(w => !w.unlock.social && !w.unlock.growth));
export const DEFAULT_PRIMARY_WEAPON = FREE_BASE_WEAPONS.find(w => w.slot === "primary")?.id ?? WEAPON_IDS[0];
export const SOCIAL_LOCKED_WEAPONS = Object.freeze(WEAPON_CATALOG.filter(w => w.unlock.social));
export const SOCIAL_ONLY_WEAPONS = Object.freeze(WEAPON_CATALOG.filter(w => w.unlock.social && !w.unlock.growth));
export const TWO_STEP_WEAPONS = Object.freeze(WEAPON_CATALOG.filter(w => w.unlock.social && w.unlock.growth));
export const WEAPON_UNLOCKS = Object.freeze(Object.fromEntries(
  WEAPON_CATALOG.filter(w => w.unlock.growth).map(w => [w.id, w.unlock.growth])
));

export const LEGACY_ENTITLED_WEAPONS = new Set(WEAPON_CATALOG.filter(w => w.legacy).map(w => w.id));
export const CAMO_CHALLENGE_WEAPONS = new Set(WEAPON_CATALOG.filter(w => w.camoChallenges).map(w => w.id));
export const CQB_WEAPONS = new Set(WEAPON_CATALOG.filter(w => w.role === "cqb").map(w => w.id));
export const PRECISION_WEAPONS = new Set(WEAPON_CATALOG.filter(w => w.role === "precision").map(w => w.id));
export const HEAVY_RIFLE_WEAPONS = new Set(WEAPON_CATALOG.filter(w => w.role === "heavy").map(w => w.id));

export const isKnownWeapon = id => WEAPON_ID_SET.has(id);

// Canonical per-weapon attachment choices (index 0 in each slot is factory stock).
// IMPORTANT: Existing attachment order is used for compact cloud bitmask serialization;
// future updates must only append new weapons or append new choices to a slot's end.
export const ATTACHMENT_SLOTS = Object.freeze(["optic", "muzzle", "underbarrel", "magazine", "stock"]);
export const WEAPON_ATTACHMENT_CHOICES = Object.freeze({
  ar: Object.freeze({ optic: Object.freeze(["reflex", "irons", "holo", "prism"]), muzzle: Object.freeze(["none", "suppressor", "comp", "brake"]), underbarrel: Object.freeze(["none", "vgrip", "angled", "laser"]), magazine: Object.freeze(["std", "ext", "fast"]), stock: Object.freeze(["std", "light", "heavy"]) }),
  smg: Object.freeze({ optic: Object.freeze(["irons", "reflex", "holo"]), muzzle: Object.freeze(["none", "suppressor", "comp"]), underbarrel: Object.freeze(["none", "vgrip", "laser"]), magazine: Object.freeze(["std", "ext", "fast"]), stock: Object.freeze(["std", "light"]) }),
  shotgun: Object.freeze({ optic: Object.freeze(["irons", "reflex"]), muzzle: Object.freeze(["none", "choke", "brake"]), underbarrel: Object.freeze(["none", "laser"]), magazine: Object.freeze(["std", "ext"]), stock: Object.freeze(["std", "heavy"]) }),
  pistol: Object.freeze({ optic: Object.freeze(["irons", "reflex"]), muzzle: Object.freeze(["none", "suppressor", "comp"]), underbarrel: Object.freeze(["none", "laser"]), magazine: Object.freeze(["std", "ext"]), stock: Object.freeze([]) }),
  m200: Object.freeze({ optic: Object.freeze(["m200scope", "m200prism", "m200long"]), muzzle: Object.freeze(["none", "m200quiet", "m200brake"]), underbarrel: Object.freeze(["m200bipod", "m200fold", "m200light"]), magazine: Object.freeze(["std", "m200ext", "m200fast"]), stock: Object.freeze(["std", "m200stocklight", "m200padded"]) }),
  rpk: Object.freeze({ optic: Object.freeze(["irons", "rpkprism", "rpkscope"]), muzzle: Object.freeze(["none", "rpkbrake", "rpkquiet"]), underbarrel: Object.freeze(["rpkbipod", "rpkfold"]), magazine: Object.freeze(["rpk40", "rpk75", "rpkfast"]), stock: Object.freeze(["rpkwood", "rpkfoldstock"]) }),
  acr: Object.freeze({ optic: Object.freeze(["irons", "acrreflex", "acrholo", "acrprism"]), muzzle: Object.freeze(["none", "acrbrake", "acrquiet"]), underbarrel: Object.freeze(["none", "acrvgrip", "acrangled"]), magazine: Object.freeze(["acr30", "acr45", "acrfast"]), stock: Object.freeze(["acrstd", "acrlight"]) }),
  vector: Object.freeze({ optic: Object.freeze(["irons", "vecreflex", "vecholo"]), muzzle: Object.freeze(["none", "veccomp", "vecquiet"]), underbarrel: Object.freeze(["vecvgrip", "vecangled", "veclaser"]), magazine: Object.freeze(["vec25", "vec40", "vecfast"]), stock: Object.freeze(["vecfold", "vecstock"]) }),
  scar: Object.freeze({ optic: Object.freeze(["irons", "scarholo", "scarprism", "scarscope"]), muzzle: Object.freeze(["none", "scarbrake", "scarquiet"]), underbarrel: Object.freeze(["none", "scarvgrip", "scarbipod"]), magazine: Object.freeze(["scar20", "scar30", "scarfast"]), stock: Object.freeze(["scarboot", "scarlight"]) }),
  mk14: Object.freeze({ optic: Object.freeze(["irons", "mk14prism", "mk14scope"]), muzzle: Object.freeze(["none", "mk14brake", "mk14quiet"]), underbarrel: Object.freeze(["mk14bipod", "mk14vgrip", "mk14light"]), magazine: Object.freeze(["mk1420", "mk1430", "mk14fast"]), stock: Object.freeze(["mk14ebr", "mk14compact"]) }),
});

export const WEAPON_UNLOCKABLE_ATTACHMENTS = Object.freeze(Object.fromEntries(
  WEAPON_IDS.map(weapon => {
    const slots = WEAPON_ATTACHMENT_CHOICES[weapon] ?? {};
    const ids = ATTACHMENT_SLOTS.flatMap(slot => (slots[slot] ?? []).slice(1));
    return [weapon, Object.freeze(ids)];
  })
));

export const WEAPON_UNLOCKABLE_SET = Object.freeze(Object.fromEntries(
  WEAPON_IDS.map(weapon => [weapon, new Set(WEAPON_UNLOCKABLE_ATTACHMENTS[weapon] ?? [])])
));

export const LEGACY_UNLOCKABLE_ATTACHMENTS = Object.freeze(Object.fromEntries(
  [...LEGACY_ENTITLED_WEAPONS].map(weapon => [weapon, WEAPON_UNLOCKABLE_ATTACHMENTS[weapon] ?? Object.freeze([])])
));

export function emptyUnlocks() {
  return { unlockedWeapons: [], unlockedAttachments: {} };
}

export function normalizeUnlockedWeapons(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw Error("invalid unlocked weapons");
  const seen = new Set();
  for (const id of value) {
    if (typeof id !== "string" || !WEAPON_ID_SET.has(id)) throw Error("invalid unlocked weapon");
    seen.add(id);
  }
  return WEAPON_IDS.filter(id => seen.has(id));
}

export function normalizeUnlockedAttachments(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw Error("invalid unlocked attachments");
  const out = {};
  for (const weapon of WEAPON_IDS) {
    const list = value[weapon];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) throw Error("invalid unlocked weapon attachments");
    const allowed = WEAPON_UNLOCKABLE_SET[weapon];
    const seen = new Set();
    for (const id of list) {
      if (typeof id !== "string") throw Error("invalid unlocked attachment");
      if (allowed.has(id)) seen.add(id);
    }
    if (seen.size > 0) {
      out[weapon] = WEAPON_UNLOCKABLE_ATTACHMENTS[weapon].filter(id => seen.has(id));
    }
  }
  return out;
}

export function mergeUnlockedWeapons(a = [], b = []) {
  const seen = new Set([...a, ...b]);
  return WEAPON_IDS.filter(id => seen.has(id));
}

export function mergeUnlockedAttachments(a = {}, b = {}) {
  const out = {};
  for (const weapon of WEAPON_IDS) {
    const la = a?.[weapon];
    const lb = b?.[weapon];
    if (!la?.length && !lb?.length) continue;
    const seen = new Set([...(la ?? []), ...(lb ?? [])]);
    const ordered = WEAPON_UNLOCKABLE_ATTACHMENTS[weapon].filter(id => seen.has(id));
    if (ordered.length > 0) out[weapon] = ordered;
  }
  return out;
}

export function diffUnlockedWeapons(after = [], before = []) {
  const prev = new Set(before ?? []);
  return (after ?? []).filter(id => !prev.has(id));
}

export function diffUnlockedAttachments(after = {}, before = {}) {
  const out = {};
  for (const weapon of WEAPON_IDS) {
    const list = after?.[weapon];
    if (!list?.length) continue;
    const prev = new Set(before?.[weapon] ?? []);
    const added = list.filter(id => !prev.has(id));
    if (added.length > 0) out[weapon] = added;
  }
  return out;
}

export function isEmptyUnlocks(unlocks) {
  if (!unlocks) return true;
  if (unlocks.unlockedWeapons?.length) return false;
  return !Object.keys(unlocks.unlockedAttachments ?? {}).length;
}

export function encodeUnlocksCompact(unlocks) {
  const w = normalizeUnlockedWeapons(unlocks?.unlockedWeapons);
  const att = normalizeUnlockedAttachments(unlocks?.unlockedAttachments);
  const a = {};
  for (const [weapon, ids] of Object.entries(att)) {
    const table = WEAPON_UNLOCKABLE_ATTACHMENTS[weapon];
    let mask = 0;
    for (const id of ids) {
      const bit = table.indexOf(id);
      if (bit >= 0 && bit < 30) mask |= (1 << bit);
    }
    if (mask > 0) a[weapon] = mask;
  }
  const payload = { v: 1 };
  if (w.length) payload.w = w;
  if (Object.keys(a).length) payload.a = a;
  return payload;
}

export function decodeUnlocksCompact(data) {
  if (!data || typeof data !== "object" || Array.isArray(data) || data.v !== 1) {
    throw Error("unsupported unlock schema");
  }
  const unlockedWeapons = data.w === undefined ? [] : normalizeUnlockedWeapons(data.w);
  const unlockedAttachments = {};
  if (data.a !== undefined) {
    if (!data.a || typeof data.a !== "object" || Array.isArray(data.a)) throw Error("invalid unlock masks");
    for (const [weapon, mask] of Object.entries(data.a)) {
      if (!WEAPON_ID_SET.has(weapon)) continue;
      if (!Number.isSafeInteger(mask) || mask < 0) throw Error("invalid unlock mask");
      const table = WEAPON_UNLOCKABLE_ATTACHMENTS[weapon];
      const maxMask = (1 << table.length) - 1;
      if (mask > maxMask) throw Error("invalid unlock mask bits");
      const ids = [];
      for (let i = 0; i < table.length; i++) {
        if ((mask & (1 << i)) !== 0) ids.push(table[i]);
      }
      if (ids.length > 0) unlockedAttachments[weapon] = ids;
    }
  }
  return { unlockedWeapons, unlockedAttachments };
}
