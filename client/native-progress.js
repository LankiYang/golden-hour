import { emptyProfile, profile, profileDelta, same, loadout, maxProfile } from "./progress-ledger.js";
import { computeEarnedUnlocks } from "./weapon-challenges.js";
import { recordCombatChallenge, recordCombatKill } from "./combat-progress.js";
import { awardCombatMatch } from "./rank-progress.js";
import {
  DEFAULT_PRIMARY_WEAPON, LEGACY_UNLOCKABLE_ATTACHMENTS, PRIMARY_WEAPON_IDS,
  isEmptyUnlocks, isKnownWeapon, mergeUnlockedAttachments, mergeUnlockedWeapons,
} from "./weapon-catalog.js";

// The original renderer does not expose a notification for primary changes.
// Only its compatibility path has to observe the old menu action.
function attachLegacyStorage(bridge, menus, persist, primaryChanged) {
  bridge.persist = persist;
  const equip = menus._gsEquip;
  if (typeof equip !== "function") return;
  menus._gsEquip = function (...args) {
    const before = bridge.readLoadout().primary;
    const result = equip.apply(this, args);
    if (before !== bridge.readLoadout().primary) primaryChanged();
    return result;
  };
}

// The shared rules calculate growth. This adapter publishes the resulting
// profile to the original menu, guest storage and the authenticated ledger.
// Authenticated saves go to account-scoped pending components, never the guest key.
export function installNativeProgress({ runtime, account, onLoadoutChange, bridge = runtime?.progressBridge }) {
  if (!bridge) throw Error("原型缺少成长存档接入，请重新运行 optimize。");
  const menus = runtime.ctx.hud.menus;
  // Independent hosts can protect unreadable guest saves and provide isolated
  // storage. Resolve the browser fallback lazily inside each guarded operation.
  const guestStorage = () => bridge.guestStorage === undefined ? globalThis.localStorage : bridge.guestStorage;
  let applying = false, pending = 0, epoch = 0, wasReady = false;
  const initialProfile = bridge.readProfile();
  let guestLoadout = loadout(bridge.readLoadout());
  // The original menu saves its selected primary with shared device settings
  // even for a cloud profile. Keep the guest preference separate across reloads.
  const guestPrimaryKey = bridge.buildKey && "gh_guest_primary_v1_" + bridge.buildKey;
  function rememberGuestPrimary() {
    try {
      if (guestPrimaryKey) guestStorage()?.setItem(guestPrimaryKey, guestLoadout.primary);
    } catch { /* still isolated in this session */ }
  }
  function captureGuestLoadout() {
    if (account.state.status === "ready" || wasReady) return;
    // Read again after installing weapon-specific camo rules. An early read
    // can reject a valid finish using the original rifle's requirements.
    guestLoadout = loadout(bridge.readLoadout());
    let primary;
    try { primary = guestPrimaryKey && guestStorage()?.getItem(guestPrimaryKey); } catch {}
    if (!PRIMARY_WEAPON_IDS.includes(primary) || primary === guestLoadout.primary) return;
    guestLoadout = { ...guestLoadout, primary };
    applying = true;
    try { bridge.writeLoadout(guestLoadout); }
    finally { applying = false; }
  }
  const oldProfileHasProgress = initialProfile.xp > 0 || initialProfile.kills > 0 || initialProfile.matches > 0 ||
    Object.values(initialProfile.weapons ?? {}).some(weapon => (weapon?.kills ?? 0) > 0);
  const legacyWhenMissing = initialProfile.allAttachmentsUnlocked === undefined &&
    (bridge.savedProfileAtStartup === true || oldProfileHasProgress);
  let baseline = profile(initialProfile, { legacyWhenMissing });
  // One-time local migration for existing saves created before explicit unlock persistence.
  if (initialProfile.unlockedAttachments === undefined && (legacyWhenMissing || oldProfileHasProgress || baseline.allAttachmentsUnlocked)) {
    const recovered = computeEarnedUnlocks(baseline, {
      includeLegacyV1: true,
      loadouts: [guestLoadout],
    });
    baseline = profile({
      ...baseline,
      unlockedWeapons: mergeUnlockedWeapons(baseline.unlockedWeapons, recovered.unlockedWeapons),
      unlockedAttachments: mergeUnlockedAttachments(baseline.unlockedAttachments, recovered.unlockedAttachments),
    });
  }
  if (!same(initialProfile, baseline)) {
    bridge.writeProfile(baseline);
    try {
      if (bridge.profileKey && typeof guestStorage()?.setItem === "function" &&
          (bridge.savedProfileAtStartup === true || oldProfileHasProgress)) {
        guestStorage().setItem(bridge.profileKey, JSON.stringify(baseline));
      }
    } catch {}
  }
  let legacy = structuredClone(baseline), restoringGuest = false;
  let allowWeapon = () => true;
  let archivedIdentity = null;
  let challenges, appliedIdentity;
  const owner = () => account.identityKey ?? account.state.uid ?? "__ready__";
  const sameOwner = (identity, token) => token === epoch && account.state.status === "ready" && identity === owner();
  function onProfileApplied() { challenges?.restored(); }
  function onChallengesChanged(snapshot) { challenges?.earned(snapshot); }
  function refreshMenus() {
    if (!menus.root?.classList.contains("hidden")) {
      if (menus.page === "main") menus._refreshMain();
      if (menus.page === "gunsmith") menus._gsRender(false);
    }
  }
  function apply() {
    if (applying || pending || account.state.status !== "ready" || !account.state.progress) return;
    const identity = owner();
    applying = true;
    try {
      // Signed-in edits are already visible. Their account acknowledgement
      // should not rebuild the page or reset a preview a second time.
      baseline = profile(account.state.progress);
      let changed = !runtime.independent || appliedIdentity !== identity || !same(bridge.readProfile(), baseline);
      if (changed) bridge.writeProfile(baseline);
      if (account.state.loadout) {
        const saved = loadout(account.state.loadout);
        const effective = { ...saved, primary: allowWeapon(saved.primary) ? saved.primary : DEFAULT_PRIMARY_WEAPON };
        const current = bridge.readLoadout();
        if (!same(effective, current)) {
          bridge.writeLoadout(effective);
          // Legacy saves can omit factory parts. Compare the normalized
          // result so refreshing the same partial save is silent too.
          changed ||= !same(current, bridge.readLoadout());
        }
      }
      appliedIdentity = identity;
      if (changed) {
        onProfileApplied();
        refreshMenus();
      }
    } finally { applying = false; }
    // Persist recovered veteran/Era-1/loadout unlocks into Toy cloud gh_unlocks_v1_*
    // once per account so they can never be revoked by future updates or new weapons.
    if (archivedIdentity !== identity && account.progress?.ready && !account.progress.hasCloudUnlocks &&
        typeof account.archiveRecoveredUnlocks === "function") {
      archivedIdentity = identity;
      const hadPending = account.progress.pending(), token = epoch;
      void account.archiveRecoveredUnlocks().then(archived => {
        if (archived && sameOwner(identity, token) && !hadPending && account.progress.pending()) return account.flush?.();
      }).catch(() => {});
    }
  }
  function track(operation) {
    const token = epoch;
    pending++;
    Promise.resolve(operation).catch(() => {}).finally(() => {
      if (token !== epoch) return;
      pending--;
      apply();
    });
  }
  // Importing progress and its accompanying loadout is one menu action.
  // Authorization can change during either account operation.
  let importing;
  function importLegacy() {
    if (account.state.status !== "ready") return Promise.resolve();
    const token = epoch, identity = owner();
    if (importing?.token === token) return importing.promise;
    const request = importing = { token };
    request.promise = importGuest(identity, token).finally(() => {
      if (importing === request) importing = undefined;
    });
    return request.promise;
  }
  async function importGuest(identity, token) {
    pending++;
    try {
      if (await account.importLegacy(legacy) === false || !sameOwner(identity, token)) return;
      await account.saveLoadout(guestLoadout);
    } finally {
      if (token === epoch) {
        pending--;
        apply();
      }
    }
    if (sameOwner(identity, token)) await account.flush();
  }
  function writeProfileEdit(next) {
    bridge.writeProfile(next);
    // Direct edits bypass the renderer's local-storage fallback. Only a
    // guest write declined by the persistence hook needs that fallback here.
    const store = runtime.independent ? persist : bridge.persist ?? persist;
    if (store(bridge.profileKey, next) !== false || account.state.status === "ready") return;
    try {
      if (bridge.profileKey) guestStorage()?.setItem(bridge.profileKey, JSON.stringify(legacy));
    } catch {}
  }
  // Never publish an overflowing counter to the active menu or abort the
  // report. The last valid profile remains available for the next sync.
  function updateGrowth(change) {
    const token = epoch;
    const next = profile(bridge.readProfile());
    let result;
    try { result = change(next); }
    catch (error) {
      if (error instanceof RangeError) return undefined;
      throw error;
    }
    if (result !== false) writeProfileEdit(next);
    if (token === epoch) return { next, result };
  }
  function recordUnlocks(unlocks) {
    if (!unlocks || typeof unlocks !== "object") return false;
    const current = profile(bridge.readProfile());
    const nextWeapons = mergeUnlockedWeapons(current.unlockedWeapons, unlocks.unlockedWeapons ?? []);
    const nextAttachments = mergeUnlockedAttachments(current.unlockedAttachments, unlocks.unlockedAttachments ?? {});
    if (same(nextWeapons, current.unlockedWeapons) && same(nextAttachments, current.unlockedAttachments)) return false;
    const next = profile({ ...current, unlockedWeapons: nextWeapons, unlockedAttachments: nextAttachments });
    if (account.state.status === "ready") {
      bridge.writeProfile(next);
      baseline = next;
      if (typeof account.recordUnlocks === "function") {
        track(account.recordUnlocks({ unlockedWeapons: nextWeapons, unlockedAttachments: nextAttachments }));
      } else {
        const delta = profileDelta(next, current);
        track(account.recordProgress(delta));
      }
    } else writeProfileEdit(next);
    return true;
  }
  // The renderer persists attachments before invalidating its stats cache.
  // Notify once after a complete edit, never during a cloud restore.
  let queued;
  function loadoutChanged() {
    if (!onLoadoutChange) return;
    const identity = account.state.status === "ready" ? owner() : null;
    if (queued?.epoch === epoch && queued.identity === identity) return;
    const change = queued = { epoch, identity };
    queueMicrotask(() => {
      if (queued !== change) return;
      queued = null;
      if (change.epoch !== epoch || account.state.status === "authorizing" ||
          identity !== (account.state.status === "ready" ? owner() : null)) return;
      onLoadoutChange();
    });
  }
  function saveLoadout(primary) {
    if (applying) return true;
    loadoutChanged();
    const next = bridge.readLoadout();
    if (account.state.status === "ready") {
      track(account.saveLoadout(next));
      return true;
    }
    guestLoadout = loadout(next);
    if (primary) rememberGuestPrimary();
    return false;
  }
  function persist(key, value) {
    if (applying) return true;
    if (key !== bridge.profileKey) return key === bridge.buildKey ? saveLoadout(false) : false;
    if (account.state.status !== "ready") {
      baseline = profile(value);
      legacy = structuredClone(baseline);
      return false;
    }
    // Only a successfully restored identity owns new cloud progress. Failed
    // authorization/baseline reads continue as a separately importable guest save.
    const next = profile(value), delta = profileDelta(next, baseline);
    baseline = next;
    if (!same(delta, emptyProfile())) track(account.recordProgress(delta));
    return true;
  }
  const primaryChanged = () => saveLoadout(true);
  if (bridge.bindPersistence) bridge.bindPersistence({ primaryChanged, buildChanged: () => saveLoadout(false) });
  else if (!runtime.independent) attachLegacyStorage(bridge, menus, persist, primaryChanged);
  function restoreGuest(authorizing) {
    archivedIdentity = null;
    appliedIdentity = null;
    epoch++;
    pending = 0;
    wasReady = false;
    restoringGuest = authorizing;
    applying = true;
    try {
      baseline = structuredClone(legacy);
      bridge.writeProfile(baseline);
      const primary = !authorizing && allowWeapon(guestLoadout.primary) ? guestLoadout.primary : DEFAULT_PRIMARY_WEAPON;
      bridge.writeLoadout({ ...guestLoadout, primary });
      onProfileApplied();
      refreshMenus();
    } finally { applying = false; }
  }
  account.addEventListener("change", () => {
    if (account.state.status === "authorizing") {
      archivedIdentity = null;
      if (wasReady) restoreGuest(true);
    } else if (account.state.status === "ready") {
      // A host can replace the owner without first emitting authorizing.
      // Completion of an old owner's write may not delay or reapply it.
      if (wasReady && appliedIdentity != null && appliedIdentity !== owner()) {
        epoch++;
        pending = 0;
        archivedIdentity = null;
      }
      if (!wasReady) rememberGuestPrimary();
      wasReady = true;
      restoringGuest = false;
      apply();
    } else if (wasReady || restoringGuest) restoreGuest(false);
  });
  // Only one match owns presentation at a time. Let the new renderer
  // collect confirmed rewards without borrowing the old HUD's stat arrays.
  let matchEvents;
  function notifyUnlock(item) {
    if (matchEvents) matchEvents.unlock(item);
    else if (item.camo) runtime.ctx.hud.unlock?.(item.w, item.camo);
    else runtime.ctx.hud.toasts?.push(item);
  }
  return {
    bindMatchEvents(events) {
      matchEvents = events;
      return () => { if (matchEvents === events) matchEvents = undefined; };
    },
    get hasMatchEvents() { return !!matchEvents; },
    notifyUnlock,
    // Combat views never receive identity, pending deltas or saved loadouts.
    readProfile: () => ({ weapons: bridge.readProfile().weapons }),
    reportProfile() {
      // Obsidian counts archived and veteran attachments as well as current mastery.
      const { matches, wins, kills, xp, weapons, allAttachmentsUnlocked, unlockedAttachments } = bridge.readProfile();
      return { matches, wins, kills, xp, weapons, allAttachmentsUnlocked, unlockedAttachments };
    },
    get legacy() { return structuredClone(legacy); },
    get hasLegacy() {
      // A saved pre-challenge profile can own attachments before its first match.
      if (!legacy.xp && !legacy.kills && !legacy.matches && !legacy.allAttachmentsUnlocked && isEmptyUnlocks(legacy)) return false;
      if (!account.progress.ready) return true;
      // Counters compare with the imported baseline. Unlocks can already be
      // covered by any device, including the original six-weapon entitlement.
      const total = account.progress.total();
      const covered = {
        ...account.progress.legacy,
        allAttachmentsUnlocked: total.allAttachmentsUnlocked,
        unlockedWeapons: total.unlockedWeapons,
        unlockedAttachments: total.allAttachmentsUnlocked
          ? mergeUnlockedAttachments(total.unlockedAttachments, LEGACY_UNLOCKABLE_ATTACHMENTS)
          : total.unlockedAttachments,
      };
      return !same(maxProfile(legacy, covered), covered);
    },
    bindWeaponChallenges(observer) { challenges = observer; },
    onProfileApplied,
    onChallengesChanged,
    importLegacy,
    setWeaponPolicy(policy) { allowWeapon = policy; apply(); },
    refresh: apply,
    captureGuestLoadout,
    recordUnlocks,
    kill(weapon, head, delta = 1, challenge = null) {
      const edit = updateGrowth(next => recordCombatKill(next, weapon, head, delta, challenge));
      if (!edit) return;
      // A cumulative gap may cover several weapons. The rule credits only
      // the final confirmed weapon, even when overall kills jump by more.
      if (isKnownWeapon(weapon)) matchEvents?.credit(weapon);
      for (const camo of edit.result) notifyUnlock({ w: weapon, camo });
      // Grenade and melee eliminations count toward global weapon goals too.
      onChallengesChanged(edit.next);
    },
    challengeKill(weapon, challenge) {
      if (isKnownWeapon(weapon)) {
        const edit = updateGrowth(next => recordCombatChallenge(next, weapon, challenge));
        if (edit) onChallengesChanged(edit.next);
      }
    },
    finish(score, won) {
      const edit = updateGrowth(next => awardCombatMatch(next, score, won));
      if (edit) onChallengesChanged(edit.next);
      return edit?.result;
    },
  };
}
