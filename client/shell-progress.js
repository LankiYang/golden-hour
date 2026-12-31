import { isWeaponCamo, legacyCamoUnlocked } from './camo-catalog.js';
import { emptyProfile, loadout, profile } from './progress-ledger.js';
import { rankProgress } from './rank-progress.js';
import {
  ATTACHMENT_SLOTS, DEFAULT_PRIMARY_WEAPON, PRIMARY_WEAPON_IDS, WEAPON_ATTACHMENT_CHOICES,
  WEAPON_BY_ID, WEAPON_IDS, isKnownWeapon,
} from './weapon-catalog.js';
import { isWeaponGrowthUnlocked, sanitizeWeaponBuild, weaponCamoUnlocked } from './weapon-challenges.js';

const profileKey = 'golden-hour-profile-v1';
const buildKey = 'golden-hour-builds-v1';
const settingsKey = 'golden-hour-settings-v1';
const guestPrimaryKey = 'gh_guest_primary_v1_' + buildKey;

function browserStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

function isRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function readGuestProfile(raw) {
  if (!isRecord(raw.weapons)) throw Error('invalid weapons');
  const saved = profile(raw);
  // A missing entitlement or manifest tells installNativeProgress to migrate
  // this save once, including the equipment worn under the previous rules.
  if (raw.allAttachmentsUnlocked === undefined) delete saved.allAttachmentsUnlocked;
  if (raw.unlockedAttachments === undefined) delete saved.unlockedAttachments;
  return saved;
}

// The active profile and builds are replaceable snapshots. Only explicit
// edits persist. The existing progression adapter owns awards, identity,
// imports and all writes to the account ledger.
export function createShellProgress(runtime, { storage = browserStorage() } = {}) {
  const settings = runtime.ctx.settings;
  const unreadable = new Set();
  const guestStorage = {
    getItem(key) {
      try { return storage?.getItem(key); }
      catch { unreadable.add(key); }
    },
    setItem(key, value) {
      if (unreadable.has(key)) return;
      try { storage?.setItem(key, value); } catch { /* keep this session playable */ }
    },
  };
  function read(key, decode = value => value) {
    const raw = guestStorage.getItem(key);
    if (raw == null) return;
    try {
      const value = JSON.parse(raw);
      if (isRecord(value)) return decode(value);
    } catch { /* Never replace an unreadable save with a fresh profile. */ }
    unreadable.add(key);
  }

  const initial = read(profileKey, readGuestProfile);
  let current = initial ?? emptyProfile();
  let builds = read(buildKey) ?? {};
  const primary = guestStorage.getItem(guestPrimaryKey);
  if (PRIMARY_WEAPON_IDS.includes(primary)) settings.primary = primary;
  if (!PRIMARY_WEAPON_IDS.includes(settings.primary)) settings.primary = DEFAULT_PRIMARY_WEAPON;
  let account, persistence;
  let allowed = id => !WEAPON_BY_ID[id].unlock.social;
  function canEquip(id) {
    return PRIMARY_WEAPON_IDS.includes(id) && isWeaponGrowthUnlocked(current, id) && allowed(id) === true;
  }

  function buildFor(id, source, recovering = false) {
    const build = {};
    for (const slot of ATTACHMENT_SLOTS) {
      const choices = WEAPON_ATTACHMENT_CHOICES[id][slot];
      if (choices.length) build[slot] = choices.includes(source?.[slot]) ? source[slot] : choices[0];
    }
    const paint = source?.camo;
    build.camo = isWeaponCamo(paint) &&
      (weaponCamoUnlocked(current, id, paint) ?? legacyCamoUnlocked(current, id, paint)) ? paint : 'factory';
    return recovering ? build : sanitizeWeaponBuild(current, id, build);
  }
  function weaponBuild(id) {
    if (isKnownWeapon(id)) return buildFor(id, builds[id]);
  }
  function readLoadout() {
    // Leave only valid equipment IDs visible to the one-time migration.
    // Gameplay always reads weaponBuild(), including during startup.
    const recovering = current.unlockedAttachments === undefined;
    return { primary: settings.primary, builds: Object.fromEntries(
      WEAPON_IDS.map(id => [id, buildFor(id, builds[id], recovering)]),
    ) };
  }
  function writeLoadout(value) {
    const next = loadout(value);
    builds = next.builds;
    settings.primary = canEquip(next.primary) ? next.primary : DEFAULT_PRIMARY_WEAPON;
  }

  const bridge = {
    profileKey, buildKey, guestStorage, savedProfileAtStartup: !!initial,
    // Only explicit successful edits reach the ledger. Loading a snapshot
    // (including an identity switch) must never behave like a user action.
    bindPersistence(next) { persistence = next; },
    readProfile: () => structuredClone(current),
    writeProfile(value) { current = profile(value); },
    rank: () => rankProgress(current.xp),
    readLoadout, writeLoadout, weaponBuild,
    bindAccount(owner) {
      if (account === owner) return;
      if (account) throw Error('存档已经绑定账号服务。');
      account = owner;
      // Register before installNativeProgress. Its guest snapshot stays intact
      // for an explicit import or sign-out. With no cloud loadout, a new owner
      // starts with factory equipment, even on the very first signed-in edit.
      let identity = null;
      account.addEventListener('change', () => {
        const next = account.state.status === 'ready' ? account.identityKey ?? account.state.uid : null;
        if (next && next !== identity && !account.state.loadout)
          writeLoadout({ primary: DEFAULT_PRIMARY_WEAPON, builds: {} });
        identity = next;
      });
    },
    setWeaponPolicy(policy) {
      allowed = policy;
      if (!canEquip(settings.primary)) settings.primary = DEFAULT_PRIMARY_WEAPON;
    },
    equip(id) {
      if (account?.state.status === 'authorizing' || !canEquip(id)) return false;
      if (settings.primary === id) return true;
      settings.primary = id;
      // Never put a signed-in player's choice in shared device settings.
      if (account?.state.status !== 'ready') {
        const prefs = read(settingsKey) ?? {};
        guestStorage.setItem(settingsKey, JSON.stringify({ ...prefs, primary: id }));
      }
      persistence?.primaryChanged();
      return true;
    },
    saveBuild(id, patch) {
      if (account?.state.status === 'authorizing' || !isKnownWeapon(id) || !isRecord(patch)) return false;
      const before = weaponBuild(id);
      const next = buildFor(id, { ...before, ...patch });
      const keys = Object.keys(patch);
      if (!keys.length || keys.some(key => !Object.hasOwn(next, key) || patch[key] !== next[key])) return false;
      if (keys.every(key => before[key] === next[key])) return true;
      builds = { ...builds, [id]: next };
      // A single edit notifies the active session and updates the native
      // guest snapshot or account. Restores never call this hook.
      if (!persistence?.buildChanged() && account?.state.status !== 'ready' && !unreadable.has(profileKey)) {
        const saved = read(buildKey) ?? {};
        // Another tab may have edited a different weapon or slot.
        const previous = isRecord(saved[id]) ? saved[id] : {};
        guestStorage.setItem(buildKey, JSON.stringify({ ...saved, [id]: { ...previous, ...patch } }));
      }
      return true;
    },
  };
  return bridge;
}
