import { emptyProfile, profile, profileDelta, same, loadout, maxProfile } from "./progress-ledger.js";
import { computeEarnedUnlocks } from "./rpk-challenges.js";
import { isKnownWeapon, mergeUnlockedAttachments, mergeUnlockedWeapons } from "./weapon-catalog.js";

// Native rR/yI/vI remain the source of rank, XP, weapon mastery and camo rules.
// Authenticated saves go to account-scoped pending components, never the guest key.
export function installNativeProgress({ runtime, account, onLoadoutChange, bridge = globalThis.GHProgress }) {
  if (!bridge) throw Error("原型缺少成长存档接入，请重新运行 optimize。");
  const menus = runtime.ctx.hud.menus;
  let applying = false, pending = 0, epoch = 0, wasReady = false;
  const initialProfile = bridge.readProfile();
  let guestLoadout = loadout(bridge.readLoadout());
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
      if (bridge.profileKey && typeof globalThis.localStorage?.setItem === "function" &&
          (bridge.savedProfileAtStartup === true || oldProfileHasProgress)) {
        globalThis.localStorage.setItem(bridge.profileKey, JSON.stringify(baseline));
      }
    } catch {}
  }
  let legacy = structuredClone(baseline), restoringGuest = false;
  let allowWeapon = () => true;
  let archivedIdentity = null;
  let onProfileApplied = null;
  function refreshMenus() {
    if (!menus.root?.classList.contains("hidden")) {
      if (menus.page === "main") menus._refreshMain();
      if (menus.page === "gunsmith") menus._gsRender(false);
    }
  }
  function apply() {
    if (applying || pending || account.state.status !== "ready" || !account.state.progress) return;
    applying = true;
    try {
      baseline = profile(account.state.progress);
      bridge.writeProfile(baseline);
      if (account.state.loadout) {
        const saved = loadout(account.state.loadout);
        const effective = { ...saved, primary: allowWeapon(saved.primary) ? saved.primary : "ar" };
        if (!same(effective, bridge.readLoadout())) bridge.writeLoadout(effective);
      }
      refreshMenus();
    } finally { applying = false; }
    onProfileApplied?.();
    // Persist recovered veteran/Era-1/loadout unlocks into Toy cloud gh_unlocks_v1_*
    // once per account so they can never be revoked by future updates or new weapons.
    const identity = account.identityKey ?? account.state.uid ?? "__ready__";
    if (archivedIdentity !== identity && account.progress?.ready && !account.progress.hasCloudUnlocks &&
        typeof account.archiveRecoveredUnlocks === "function") {
      archivedIdentity = identity;
      const hadPending = account.progress.pending();
      void account.archiveRecoveredUnlocks().then(archived => {
        if (archived && !hadPending && account.progress.pending()) return account.flush?.();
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
  function recordWeaponChallenges(weapon, challenge) {
    if (!challenge || typeof challenge !== "object") return false;
    const next = profile(bridge.readProfile());
    const stats = next.weapons[weapon];
    if (!stats) return false;
    let changed = false;
    for (const [field, key] of [["adsKills", "ads"], ["hipfireKills", "hipfire"], ["longshots", "longshot"], ["multikills", "multikill"]]) {
      if (challenge[key] === true) { stats[field]++; changed = true; }
    }
    if (!changed) return false;
    bridge.writeProfile(next);
    bridge.persist?.(bridge.profileKey, next);
    return true;
  }
  function recordUnlocks(unlocks) {
    if (!unlocks || typeof unlocks !== "object") return false;
    const current = profile(bridge.readProfile());
    const nextWeapons = mergeUnlockedWeapons(current.unlockedWeapons, unlocks.unlockedWeapons ?? []);
    const nextAttachments = mergeUnlockedAttachments(current.unlockedAttachments, unlocks.unlockedAttachments ?? {});
    if (same(nextWeapons, current.unlockedWeapons) && same(nextAttachments, current.unlockedAttachments)) return false;
    const next = profile({ ...current, unlockedWeapons: nextWeapons, unlockedAttachments: nextAttachments });
    bridge.writeProfile(next);
    if (account.state.status === "ready") {
      baseline = next;
      if (typeof account.recordUnlocks === "function") {
        track(account.recordUnlocks({ unlockedWeapons: nextWeapons, unlockedAttachments: nextAttachments }));
      } else {
        const delta = profileDelta(next, current);
        track(account.recordProgress(delta));
      }
      return true;
    }
    baseline = next;
    legacy = structuredClone(baseline);
    try {
      if (bridge.profileKey && typeof globalThis.localStorage?.setItem === "function") {
        globalThis.localStorage.setItem(bridge.profileKey, JSON.stringify(baseline));
      }
    } catch {}
    return true;
  }
  // The renderer persists attachments before invalidating its stats cache.
  // Notify once after a complete edit, never during a cloud restore.
  let queued = false;
  function loadoutChanged() {
    if (!onLoadoutChange || queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      onLoadoutChange();
    });
  }
  bridge.persist = (key, value) => {
    if (applying) return true;
    if (key !== bridge.profileKey && key !== bridge.buildKey) return false;
    if (key === bridge.buildKey) loadoutChanged();
    if (account.state.status !== "ready") {
      if (key === bridge.profileKey) { baseline = profile(value); legacy = structuredClone(baseline); }
      else guestLoadout = loadout(bridge.readLoadout());
      return false;
    }
    // Only a successfully restored identity owns new cloud progress. Failed
    // authorization/baseline reads continue as a separately importable guest save.
    if (key === bridge.profileKey) {
      const next = profile(value), delta = profileDelta(next, baseline);
      baseline = next;
      if (!same(delta, emptyProfile())) track(account.recordProgress(delta));
    } else track(account.saveLoadout(bridge.readLoadout()));
    return true;
  };
  account.addEventListener("change", () => {
    if (account.state.status === "authorizing") {
      archivedIdentity = null;
      if (wasReady) {
        epoch++; pending = 0; wasReady = false; restoringGuest = true;
        applying = true;
        try { baseline = structuredClone(legacy); bridge.writeProfile(baseline); bridge.writeLoadout({ ...guestLoadout, primary: "ar" }); refreshMenus(); }
        finally { applying = false; }
      }
      return;
    }
    if (account.state.status === "ready") { wasReady = true; restoringGuest = false; apply(); }
    else if (account.state.status !== "authorizing" && (wasReady || restoringGuest)) {
      archivedIdentity = null;
      epoch++; pending = 0; wasReady = false; restoringGuest = false;
      applying = true;
      try { baseline = structuredClone(legacy); bridge.writeProfile(baseline); bridge.writeLoadout({ ...guestLoadout, primary: "ar" }); refreshMenus(); }
      finally { applying = false; }
    }
  });
  const equip = menus._gsEquip;
  menus._gsEquip = function (...args) {
    const before = bridge.readLoadout().primary;
    const result = equip.apply(this, args);
    if (before !== bridge.readLoadout().primary) {
      loadoutChanged();
      if (account.state.status === "ready") track(account.saveLoadout(bridge.readLoadout()));
      else guestLoadout = loadout(bridge.readLoadout());
    }
    return result;
  };
  return {
    get legacy() { return structuredClone(legacy); },
    get hasLegacy() {
      if (!(legacy.xp > 0 || legacy.kills > 0 || legacy.matches > 0)) return false;
      if (!account.progress.ready) return true;
      const strippedLegacy = { ...legacy, unlockedWeapons: [], unlockedAttachments: {} };
      if (!same(maxProfile(strippedLegacy, account.progress.legacy), account.progress.legacy)) return true;
      const total = account.progress.total();
      return !same(mergeUnlockedWeapons(total.unlockedWeapons, legacy.unlockedWeapons), total.unlockedWeapons) ||
        !same(mergeUnlockedAttachments(total.unlockedAttachments, legacy.unlockedAttachments), total.unlockedAttachments);
    },
    get onProfileApplied() { return onProfileApplied; },
    set onProfileApplied(fn) { onProfileApplied = fn; },
    importLegacy: async () => { await account.importLegacy(legacy); await account.saveLoadout(guestLoadout); apply(); await account.flush(); },
    setWeaponPolicy(policy) { allowWeapon = policy; apply(); },
    refresh: apply,
    recordUnlocks,
    kill(weapon, head, delta = 1, challenge = null) {
      // A gap's missing kills cannot truthfully be attributed to the last weapon.
      if (delta > 1) {
        const next = profile(bridge.readProfile()); next.kills += delta - 1;
        bridge.writeProfile(next); bridge.persist(bridge.profileKey, next);
      }
      if (isKnownWeapon(weapon)) {
        const beforeChallenges = structuredClone(bridge.readProfile().weapons[weapon]);
        const unlocked = bridge.recordKill(weapon, !!head, delta === 1 ? challenge : null);
        for (const camo of unlocked) runtime.ctx.hud.unlock?.(weapon, camo);
        const afterChallenges = bridge.readProfile().weapons[weapon];
        const handled = challenge && ["adsKills", "hipfireKills", "longshots", "multikills"].some(key => afterChallenges[key] !== beforeChallenges[key]);
        if (!handled && delta === 1) recordWeaponChallenges(weapon, challenge);
        this.onChallengesChanged?.();
      } else {
        const next = profile(bridge.readProfile()); next.kills++;
        bridge.writeProfile(next); bridge.persist(bridge.profileKey, next);
      }
    },
    challengeKill(weapon, challenge) {
      if (isKnownWeapon(weapon)) {
        recordWeaponChallenges(weapon, challenge);
        this.onChallengesChanged?.();
      }
    },
    finish(score, won) {
      const result = bridge.awardMatch(score, won);
      this.onChallengesChanged?.();
      return result;
    },
  };
}
