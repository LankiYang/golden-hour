import {
  LEGACY_UNLOCKABLE_ATTACHMENTS,
  PRIMARY_WEAPON_IDS,
  WEAPON_IDS,
  decodeUnlocksCompact,
  diffUnlockedAttachments,
  diffUnlockedWeapons,
  emptyUnlocks,
  encodeUnlocksCompact,
  isEmptyUnlocks,
  mergeUnlockedAttachments,
  mergeUnlockedWeapons,
  normalizeUnlockedAttachments,
  normalizeUnlockedWeapons,
} from "./weapon-catalog.js";
import { computeEarnedUnlocks } from "./weapon-challenges.js";

// Toy's cloud has no compare-and-swap. Each browser owns a grow-only component;
// aggregate counters add components, while the one-time legacy baseline takes max
// and explicit weapon/attachment unlocks merge by monotonic set union.
export const GROWTH_PREFIX = "gh_growth_v1_";
export const LEGACY_KEY = "gh_growth_legacy_v1";
export const LOADOUT_KEY = "gh_loadout_v1";
export const LEGACY_PREFIX = "gh_legacy_v1_";
export const LOADOUT_PREFIX = "gh_loadout_v1_";
export const UNLOCKS_PREFIX = "gh_unlocks_v1_";
const KILLS_PREFIX = "gh_kills_v1_";
export { WEAPON_IDS };
const PRIMARY_IDS = PRIMARY_WEAPON_IDS;
const COUNTERS = ["xp", "matches", "wins", "kills"];
const PARTS = ["optic", "muzzle", "underbarrel", "magazine", "stock", "camo"];
const ATTACHMENT_COUNTERS = ["adsKills", "hipfireKills", "longshots", "multikills"];
const WEAPON_FIELDS = ["kills", "headshots", ...ATTACHMENT_COUNTERS];
const clone = value => JSON.parse(JSON.stringify(value));
const number = value => {
  if (!Number.isSafeInteger(value) || value < 0) throw Error("invalid progress counter");
  return value;
};
export function emptyProfile() {
  const weapons = Object.fromEntries(WEAPON_IDS.map(id => [id, {
    kills: 0, headshots: 0, ...Object.fromEntries(ATTACHMENT_COUNTERS.map(field => [field, 0])),
  }]));
  return {
    xp: 0, matches: 0, wins: 0, kills: 0,
    allAttachmentsUnlocked: false,
    unlockedWeapons: [],
    unlockedAttachments: {},
    weapons,
  };
}
export function profile(value, { legacyWhenMissing = false } = {}) {
  if (!value || typeof value !== "object" || !value.weapons) throw Error("invalid progress");
  const out = emptyProfile();
  for (const field of COUNTERS) out[field] = number(value[field]);
  if (value.allAttachmentsUnlocked !== undefined && typeof value.allAttachmentsUnlocked !== "boolean") throw Error("invalid attachment entitlement");
  out.allAttachmentsUnlocked = value.allAttachmentsUnlocked ?? legacyWhenMissing;
  out.unlockedWeapons = normalizeUnlockedWeapons(value.unlockedWeapons);
  out.unlockedAttachments = normalizeUnlockedAttachments(value.unlockedAttachments);
  for (const id of WEAPON_IDS) {
    const raw = value.weapons[id];
    if (Array.isArray(raw)) {
      if (raw.length > WEAPON_FIELDS.length) throw Error("invalid progress");
      const entry = {};
      for (let i = 0; i < WEAPON_FIELDS.length; i++) entry[WEAPON_FIELDS[i]] = number(raw[i] ?? 0);
      out.weapons[id] = entry;
    } else {
      const weapon = raw ?? { kills: 0, headshots: 0 };
      out.weapons[id] = {
        kills: number(weapon?.kills), headshots: number(weapon?.headshots),
        ...Object.fromEntries(ATTACHMENT_COUNTERS.map(field => [field, number(weapon?.[field] ?? 0)])),
      };
    }
    if (out.weapons[id].headshots > out.weapons[id].kills) throw Error("invalid headshots");
  }
  if (out.wins > out.matches || WEAPON_IDS.reduce((n, id) => n + out.weapons[id].kills, 0) > out.kills) throw Error("inconsistent progress");
  return out;
}
function mergeUnlocks(a, b) {
  return {
    unlockedWeapons: mergeUnlockedWeapons(a?.unlockedWeapons, b?.unlockedWeapons),
    unlockedAttachments: mergeUnlockedAttachments(a?.unlockedAttachments, b?.unlockedAttachments),
  };
}
function diffUnlocks(after, before) {
  return {
    unlockedWeapons: diffUnlockedWeapons(after?.unlockedWeapons, before?.unlockedWeapons),
    unlockedAttachments: diffUnlockedAttachments(after?.unlockedAttachments, before?.unlockedAttachments),
  };
}
function stripUnlocks(p) {
  return { ...p, unlockedWeapons: [], unlockedAttachments: {} };
}
function combine(a, b, operation) {
  const out = emptyProfile();
  for (const field of COUNTERS) out[field] = operation(a[field], b[field]);
  out.allAttachmentsUnlocked = a.allAttachmentsUnlocked || b.allAttachmentsUnlocked;
  out.unlockedWeapons = mergeUnlockedWeapons(a.unlockedWeapons, b.unlockedWeapons);
  out.unlockedAttachments = mergeUnlockedAttachments(a.unlockedAttachments, b.unlockedAttachments);
  for (const id of WEAPON_IDS) for (const field of WEAPON_FIELDS) out.weapons[id][field] = operation(a.weapons[id][field], b.weapons[id][field]);
  return profile(out);
}
export const addProfile = (a, b) => combine(a, b, (x, y) => number(x + y));
export const maxProfile = (a, b) => {
  // Divergent legacy saves can contain kills earned with different weapons.
  // Preserve both mastery high-water marks and keep the aggregate consistent.
  const totalKills = WEAPON_IDS.reduce((n, id) => n + Math.max(a.weapons[id].kills, b.weapons[id].kills), 0);
  return combine({ ...a, kills: Math.max(a.kills, totalKills) }, b, Math.max);
};
export const profileDelta = (after, before) => {
  const delta = combine(stripUnlocks(after), stripUnlocks(before), (x, y) => Math.max(0, x - y));
  delta.allAttachmentsUnlocked = after.allAttachmentsUnlocked && !before.allAttachmentsUnlocked;
  delta.unlockedWeapons = diffUnlockedWeapons(after.unlockedWeapons, before.unlockedWeapons);
  delta.unlockedAttachments = diffUnlockedAttachments(after.unlockedAttachments, before.unlockedAttachments);
  return delta;
};
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function loadout(value) {
  if (!value || !PRIMARY_IDS.includes(value.primary) || !value.builds || typeof value.builds !== "object") throw Error("invalid loadout");
  const builds = {};
  for (const id of WEAPON_IDS) {
    const build = {};
    const raw = value.builds[id];
    if (Array.isArray(raw)) {
      if (raw.length > PARTS.length) throw Error("invalid attachment");
      for (let i = 0; i < raw.length; i++) {
        const choice = raw[i];
        if (choice !== "" && choice !== null && choice !== undefined) {
          if (typeof choice !== "string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(choice)) throw Error("invalid attachment");
          build[PARTS[i]] = choice;
        }
      }
    } else {
      for (const part of PARTS) {
        const choice = raw?.[part];
        if (choice !== undefined) {
          if (typeof choice !== "string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(choice)) throw Error("invalid attachment");
          build[part] = choice;
        }
      }
    }
    builds[id] = build;
  }
  return { primary: value.primary, builds };
}
function pack(value) {
  const text = JSON.stringify(value);
  if (new TextEncoder().encode(text).length > 1024) throw Error("progress exceeds Toy value limit");
  return text;
}
function compactProfile(p, arrayForm = false) {
  const weapons = {};
  for (const id of WEAPON_IDS) {
    const w = p.weapons[id];
    if (WEAPON_FIELDS.every(f => !w[f])) continue;
    if (arrayForm) {
      const tuple = WEAPON_FIELDS.map(f => w[f]);
      while (tuple.length > 1 && tuple[tuple.length - 1] === 0) tuple.pop();
      weapons[id] = tuple;
    } else {
      const entry = { kills: w.kills, headshots: w.headshots };
      for (const f of ATTACHMENT_COUNTERS) if (w[f]) entry[f] = w[f];
      weapons[id] = entry;
    }
  }
  return { xp: p.xp, matches: p.matches, wins: p.wins, kills: p.kills, allAttachmentsUnlocked: p.allAttachmentsUnlocked, weapons };
}
function packProfile(p) {
  const sparse = { v: 1, p: compactProfile(p, false) };
  if (new TextEncoder().encode(JSON.stringify(sparse)).length <= 1024) return pack(sparse);
  return pack({ v: 1, p: compactProfile(p, true) });
}
function compactLoadout(revision, arrayForm = false) {
  const builds = {};
  for (const id of WEAPON_IDS) {
    const b = revision.value.builds[id];
    if (!b || !Object.keys(b).length) continue;
    if (arrayForm) {
      const tuple = PARTS.map(part => b[part] ?? "");
      while (tuple.length > 0 && tuple[tuple.length - 1] === "") tuple.pop();
      if (tuple.length) builds[id] = tuple;
    } else {
      builds[id] = b;
    }
  }
  return { v: 1, at: revision.at, device: revision.device, value: { primary: revision.value.primary, builds } };
}
function packLoadout(revision) {
  const sparse = compactLoadout(revision, false);
  if (new TextEncoder().encode(JSON.stringify(sparse)).length <= 1024) return pack(sparse);
  return pack(compactLoadout(revision, true));
}
function packUnlocks(unlocks) {
  return pack(encodeUnlocksCompact(unlocks));
}
function readProfile(raw) {
  const data = JSON.parse(raw);
  if (data.v !== 1) throw Error("unsupported progress schema");
  return profile(data.p, { legacyWhenMissing: true });
}
function readUnlocks(raw) {
  return decodeUnlocksCompact(JSON.parse(raw));
}
function readKillCount(raw) {
  if (typeof raw !== "string") return 0;
  try {
    const parsed = JSON.parse(raw);
    const online = Number.isSafeInteger(parsed?.online) && parsed.online >= 0 ? parsed.online : 0;
    const training = Number.isSafeInteger(parsed?.training) && parsed.training >= 0 ? parsed.training : 0;
    return online + training;
  } catch {
    return 0;
  }
}
function readLoadout(raw) {
  if (raw === undefined) return null;
  const data = JSON.parse(raw);
  if (data.v !== 1 || !Number.isSafeInteger(data.at) || data.at < 0 || typeof data.device !== "string") throw Error("invalid loadout revision");
  return { v: 1, at: data.at, device: data.device, value: loadout(data.value) };
}
function newest(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return a.at > b.at || a.at === b.at && a.device >= b.device ? a : b;
}

export class ProgressLedger {
  constructor(storage) {
    this.storage = storage;
    // Some embedded browsers deny local writes. A login refresh must not
    // throw away unsent changes or transfer them to a different user.
    this.unsaved = new Map();
    this.reset();
  }
  reset() {
    this.ready = false;
    this.key = this.localKey = this.unlocksKey = null;
    this.own = emptyProfile();
    this.legacyOwn = emptyProfile();
    this.legacyCloud = emptyProfile();
    this.unlocksOwn = emptyUnlocks();
    this.unlocksCloud = new Map();
    this.hasCloudUnlocks = false;
    this.manifestKnown = false;
    this.preGrowthVeteran = false;
    this.recoveredUnlocks = emptyUnlocks();
    this.components = new Map();
    this.loadouts = new Map();
    this.preferencesOwn = null;
    this.data = {};
    this.warning = "";
  }
  open({ identity, component, data }) {
    this.reset();
    this.component = component;
    this.key = GROWTH_PREFIX + component;
    this.legacyKey = LEGACY_PREFIX + component;
    this.loadoutKey = LOADOUT_PREFIX + component;
    this.unlocksKey = UNLOCKS_PREFIX + component;
    this.localKey = identity ? `gh_growth_pending_v1_${encodeURIComponent(identity)}_${component}` : null;
    const cloudProfile = this.mergeCloud(data);
    const pending = this.unsaved.get(this.localKey);
    if (pending) this.mergeSnapshot(pending);
    const oldPending = this.mergeLocal();
    // A partial upload can leave only the leaderboard count in the cloud.
    // Check both migration markers before applying any historical rules.
    // Only a pre-manifest pending save can contribute local progress here.
    if (!this.manifestKnown) this.recoverUnmarkedProfile(oldPending ? this.total() : cloudProfile, oldPending);
    this.ready = true;
    this.persist();
  }
  recoverUnmarkedProfile(baseline, oldPending) {
    // Players could earn leaderboard kills before growth saves existed.
    // Another device may already have a newer, locked growth component.
    let kills = 0;
    for (const [key, raw] of Object.entries(this.data)) {
      if (!key.startsWith(KILLS_PREFIX)) continue;
      const count = readKillCount(raw);
      kills += count;
      const growthKey = GROWTH_PREFIX + key.slice(KILLS_PREFIX.length);
      const pendingComponent = oldPending && growthKey === this.key && this.own.kills >= count;
      if (count && !this.components.has(growthKey) && !pendingComponent) {
        this.preGrowthVeteran = true;
        break;
      }
    }
    this.preGrowthVeteran ||= kills > baseline.kills;
    const veteran = baseline.allAttachmentsUnlocked || this.preGrowthVeteran;
    const loadouts = [...this.loadouts.values()].map(rev => rev.value);
    if (oldPending?.loadout) loadouts.push(oldPending.loadout);
    if (veteran || baseline.xp || baseline.kills || baseline.matches || loadouts.length) {
      this.recoveredUnlocks = computeEarnedUnlocks({ ...baseline, allAttachmentsUnlocked: veteran }, {
        includeLegacyV1: true, loadouts,
      });
    }
  }
  mergeLocal() {
    let raw;
    try { raw = this.localKey && this.storage?.getItem(this.localKey); } catch { this.warning = "本地待同步存档读取失败。"; }
    if (raw) return this.mergeSnapshot(raw);
  }
  mergeSnapshot(raw) {
    const saved = JSON.parse(raw);
    if (saved.v !== 1) throw Error("unsupported pending progress");
    const savedOwn = profile(saved.own, { legacyWhenMissing: true });
    const savedLegacy = profile(saved.legacy, { legacyWhenMissing: true });
    this.own = maxProfile(this.own, stripUnlocks(savedOwn));
    this.legacyOwn = maxProfile(this.legacyOwn, stripUnlocks(savedLegacy));
    if (saved.unlocks) {
      this.unlocksOwn = mergeUnlocks(this.unlocksOwn, {
        unlockedWeapons: normalizeUnlockedWeapons(saved.unlocks.unlockedWeapons),
        unlockedAttachments: normalizeUnlockedAttachments(saved.unlocks.unlockedAttachments),
      });
    }
    this.unlocksOwn = mergeUnlocks(this.unlocksOwn, savedOwn);
    this.unlocksOwn = mergeUnlocks(this.unlocksOwn, savedLegacy);
    const localPreferences = saved.preferences ? readLoadout(JSON.stringify(saved.preferences)) : null;
    this.preferencesOwn = newest(this.preferencesOwn, localPreferences);
    if (saved.manifestKnown === true && !this.hasCloudUnlocks) {
      // Do not run the old unlock ladder again after a partial upload.
      this.manifestKnown = true;
      this.recoveredUnlocks = emptyUnlocks();
    } else if (!this.ready && !this.manifestKnown && saved.manifestKnown === undefined &&
        saved.unlocks === undefined && [saved.own, saved.legacy].every(p =>
          p.unlockedAttachments === undefined && p.unlockedWeapons === undefined)) {
      // The old client evaluated challenges against the combined profile.
      // Its counters have already merged with this device's cloud high-water mark.
      return { loadout: localPreferences?.value };
    }
  }
  mergeCloud(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("invalid cloud progress");
    const components = new Map(), loadouts = new Map(), unlocksCloud = new Map();
    let legacy = data[LEGACY_KEY] === undefined ? emptyProfile() : readProfile(data[LEGACY_KEY]);
    for (const [key, raw] of Object.entries(data)) {
      if (key.startsWith(GROWTH_PREFIX)) components.set(key, readProfile(raw));
      if (key.startsWith(LEGACY_PREFIX)) legacy = maxProfile(legacy, readProfile(raw));
      if (key.startsWith(LOADOUT_PREFIX)) loadouts.set(key, readLoadout(raw));
      if (key.startsWith(UNLOCKS_PREFIX)) unlocksCloud.set(key, readUnlocks(raw));
    }
    if (data[LOADOUT_KEY]) loadouts.set(LOADOUT_KEY, readLoadout(data[LOADOUT_KEY]));
    const own = maxProfile(this.own, components.get(this.key) ?? emptyProfile());
    const legacyOwn = maxProfile(this.legacyOwn, data[this.legacyKey] === undefined ? emptyProfile() : readProfile(data[this.legacyKey]));
    const unlocksOwn = mergeUnlocks(this.unlocksOwn, unlocksCloud.get(this.unlocksKey));
    let total = addProfile(maxProfile(legacy, legacyOwn), own);
    for (const [key, value] of components) if (key !== this.key) total = addProfile(total, value);

    // Commit only after validating the whole restored aggregate. A later bad
    // cloud read must not corrupt the last usable in-page/pending snapshot.
    this.components = components;
    this.loadouts = loadouts;
    this.unlocksCloud = unlocksCloud;
    this.hasCloudUnlocks = unlocksCloud.size > 0;
    this.manifestKnown ||= this.hasCloudUnlocks;
    if (this.hasCloudUnlocks) this.recoveredUnlocks = emptyUnlocks();
    this.own = stripUnlocks(own);
    this.legacyCloud = stripUnlocks(legacy);
    this.legacyOwn = stripUnlocks(legacyOwn);
    this.unlocksOwn = unlocksOwn;
    this.preferencesOwn = newest(this.preferencesOwn, loadouts.get(this.loadoutKey));
    this.data = data;
    return total;
  }
  get legacy() { return maxProfile(this.legacyCloud, this.legacyOwn); }
  get preferences() {
    let selected = this.preferencesOwn;
    for (const value of this.loadouts.values()) selected = newest(selected, value);
    return selected;
  }
  total(own = this.own, legacyOwn = this.legacyOwn, unlocksOwn = this.unlocksOwn) {
    let out = addProfile(maxProfile(this.legacyCloud, legacyOwn), own);
    for (const [key, value] of this.components) if (key !== this.key) out = addProfile(out, value);
    if (this.preGrowthVeteran) out.allAttachmentsUnlocked = true;
    let unlocks = mergeUnlocks(this.recoveredUnlocks, unlocksOwn);
    for (const [key, value] of this.unlocksCloud) {
      if (key !== this.unlocksKey) unlocks = mergeUnlocks(unlocks, value);
    }
    out.unlockedWeapons = unlocks.unlockedWeapons;
    out.unlockedAttachments = unlocks.unlockedAttachments;
    return out;
  }
  record(delta) {
    if (!this.ready) return false;
    this.mergeLocal();
    const clean = profile(delta);
    const counterDelta = stripUnlocks(clean);
    const nextOwn = addProfile(this.own, counterDelta);
    let nextUnlocks = mergeUnlocks(this.unlocksOwn, clean);
    if (clean.allAttachmentsUnlocked) {
      nextUnlocks = mergeUnlocks(nextUnlocks, { unlockedWeapons: [], unlockedAttachments: LEGACY_UNLOCKABLE_ATTACHMENTS });
    }
    this.total(nextOwn, this.legacyOwn, nextUnlocks);
    if (!isEmptyUnlocks(nextUnlocks)) packUnlocks(nextUnlocks);
    this.own = nextOwn;
    this.unlocksOwn = nextUnlocks;
    this.persist();
    return true;
  }
  recordUnlocks(unlocks) {
    if (!this.ready) return false;
    this.mergeLocal();
    const clean = {
      unlockedWeapons: normalizeUnlockedWeapons(unlocks?.unlockedWeapons),
      unlockedAttachments: normalizeUnlockedAttachments(unlocks?.unlockedAttachments),
    };
    const nextUnlocks = mergeUnlocks(this.unlocksOwn, clean);
    if (same(nextUnlocks, this.unlocksOwn)) return false;
    packUnlocks(nextUnlocks);
    this.unlocksOwn = nextUnlocks;
    this.persist();
    return true;
  }
  archiveRecoveredUnlocks() {
    if (!this.ready || this.hasCloudUnlocks) return false;
    this.mergeLocal();
    if (!this.includeRecoveredUnlocks()) return false;
    this.manifestKnown = true;
    this.persist();
    return true;
  }
  includeRecoveredUnlocks() {
    let changed = false;
    const missing = diffUnlocks(this.recoveredUnlocks, this.unlocksOwn);
    if (!isEmptyUnlocks(missing)) {
      const nextUnlocks = mergeUnlocks(this.unlocksOwn, missing);
      packUnlocks(nextUnlocks);
      this.unlocksOwn = nextUnlocks;
      changed = true;
    }
    if (this.preGrowthVeteran && !this.legacy.allAttachmentsUnlocked && !this.own.allAttachmentsUnlocked) {
      this.legacyOwn = { ...this.legacyOwn, allAttachmentsUnlocked: true };
      changed = true;
    }
    return changed;
  }
  importLegacy(value) {
    this.mergeLocal();
    const clean = profile(value);
    const next = maxProfile(this.legacyOwn, stripUnlocks(clean));
    let nextUnlocks = mergeUnlocks(this.unlocksOwn, clean);
    if (clean.allAttachmentsUnlocked) {
      nextUnlocks = mergeUnlocks(nextUnlocks, { unlockedWeapons: [], unlockedAttachments: LEGACY_UNLOCKABLE_ATTACHMENTS });
    }
    this.total(this.own, next, nextUnlocks);
    if (!isEmptyUnlocks(nextUnlocks)) packUnlocks(nextUnlocks);
    this.legacyOwn = next;
    this.unlocksOwn = nextUnlocks;
    this.persist();
  }
  saveLoadout(value, now = Date.now()) {
    this.mergeLocal();
    const next = loadout(value);
    if (same(next, this.preferences?.value)) return;
    const revision = { v: 1, at: Math.max(now, (this.preferences?.at ?? 0) + 1), device: this.component, value: next };
    packLoadout(revision);
    this.preferencesOwn = revision;
    this.persist();
  }
  writes() {
    if (!this.ready) return {};
    const writes = {};
    if (!same(this.own, stripUnlocks(this.components.get(this.key) ?? emptyProfile()))) writes[this.key] = packProfile(this.own);
    const legacy = this.data[this.legacyKey] === undefined ? emptyProfile() : stripUnlocks(readProfile(this.data[this.legacyKey]));
    if (!same(this.legacyOwn, legacy)) writes[this.legacyKey] = packProfile(this.legacyOwn);
    if (this.preferencesOwn && !same(this.preferencesOwn, this.loadouts.get(this.loadoutKey) ?? null)) writes[this.loadoutKey] = packLoadout(this.preferencesOwn);
    const cloudUnlocksOwn = this.unlocksCloud.get(this.unlocksKey) ?? emptyUnlocks();
    const retryManifest = this.manifestKnown && !this.hasCloudUnlocks &&
      (this.preferencesOwn || !same(this.own, emptyProfile()) || !same(this.legacyOwn, emptyProfile()));
    if (retryManifest || !same(this.unlocksOwn, cloudUnlocksOwn)) {
      writes[this.unlocksKey] = packUnlocks(this.unlocksOwn);
    }
    return writes;
  }
  pending() { return Object.keys(this.writes()).length > 0; }
  persist() {
    // An edit can precede the automatic archive. Save any proven legacy
    // entitlement along with the first v1 marker, even if the bitset is empty.
    if (!this.manifestKnown && this.pending()) {
      this.includeRecoveredUnlocks();
      this.manifestKnown = true;
    }
    if (!this.localKey) return;
    const saved = JSON.stringify({
      v: 1,
      manifestKnown: this.manifestKnown || undefined,
      own: this.own,
      legacy: this.legacyOwn,
      unlocks: this.unlocksOwn,
      preferences: this.preferencesOwn,
    });
    if (this.storage) {
      try {
        this.storage.setItem(this.localKey, saved);
        this.unsaved.delete(this.localKey);
        return;
      } catch { /* retain only the unacknowledged component until the next sync */ }
    }
    this.warning = "本地存储不可用，未同步进度仅在当前页面保留，请在离开前同步云档。";
    if (this.pending()) this.unsaved.set(this.localKey, saved);
    else this.unsaved.delete(this.localKey);
  }
  snapshot() { return clone(this.total()); }
}
