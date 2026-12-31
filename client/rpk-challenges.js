// Compatibility entry for the original gunsmith. Simulations, account storage
// and report views can evaluate weapon rules without loading any menu hooks.
import {
  DEFAULT_PRIMARY_WEAPON, WEAPON_LABELS, mergeUnlockedAttachments, mergeUnlockedWeapons,
} from "./weapon-catalog.js";
import {
  attachmentName, camoRequirements, isWeaponGrowthUnlocked, resolveWeaponGate,
  sanitizeWeaponBuild, unlockedAttachmentSet, unlockedWeaponSet,
  weaponAttachmentStatus as attachmentStatus, weaponCamoStatus, weaponChallengeCatalog,
  weaponMasteryTrack, weaponUnlockStatus,
} from "./weapon-challenges.js";

export {
  WEAPON_UNLOCKS, rankForXP, xpForRank, weaponUnlockStatus, isWeaponGrowthUnlocked,
  resolveWeaponGate, legacyV1UnlockedAttachments, computeEarnedUnlocks, unlockedAttachmentSet,
  weaponChallengeCatalog, weaponAttachmentStatus, weaponCamoStatus, weaponCamoUnlocked,
  weaponMasteryTrack, sanitizeWeaponBuild, rpkChallengeCatalog, rpkAttachmentStatus, rpkCamoStatus,
} from "./weapon-challenges.js";

const { choices: CHOICES, attachments: ATTACHMENTS } = weaponChallengeCatalog();
const SLOT_LABELS = Object.freeze({
  optic: "瞄具", muzzle: "枪口", underbarrel: "下挂", magazine: "弹匣", stock: "枪托",
});

function installAttachmentToast(hud) {
  if (!hud || typeof hud._toast !== "function" || hud._attachmentToastHooked) return;
  hud._attachmentToastHooked = true;
  const baseToast = hud._toast.bind(hud);
  hud._toast = function (item) {
    if (!item?.attachment && !item?.weaponUnlock) return baseToast(item);
    const toast = this.e?.toast;
    if (!toast) return;
    const badge = document.createElement("span");
    badge.className = item.weaponUnlock ? "gh-att-toast-badge gh-wpn-toast-badge" : "gh-att-toast-badge";
    badge.textContent = item.weaponUnlock ? "武器" : (SLOT_LABELS[item.attachment.slot] ?? "配件");
    const info = document.createElement("div");
    const tk = document.createElement("div");
    tk.className = "tk";
    const gate = item.weaponUnlock ? globalThis.GHWeaponChallenges?.weaponGate?.(item.w) : null;
    const needSocial = item.weaponUnlock && (gate ? gate.reason === "social" : Boolean(globalThis.GHToyAccess && !globalThis.GHToyAccess.canUse(item.w)));
    tk.textContent = item.weaponUnlock ? (needSocial ? "成长任务已达标" : "新武器已解锁") : "配件已解锁";
    const tn = document.createElement("div");
    tn.className = "tn";
    tn.textContent = item.weaponUnlock ? (WEAPON_LABELS[item.w] ?? item.w) : item.attachment.name;
    const tw = document.createElement("div");
    tw.className = "tw";
    const silSrc = this.sil?.(item.w);
    if (silSrc) {
      const img = document.createElement("img");
      img.src = silSrc;
      img.alt = "";
      tw.append(img);
    }
    tw.append(item.weaponUnlock ? (needSocial ? "完成关注＋三连即可在枪匠装备" : "前往枪匠装备为主武器") : (WEAPON_LABELS[item.w] ?? item.w));
    info.append(tk, tn, tw);
    toast.replaceChildren(badge, info);
    toast.animate?.(
      [{ opacity: 0, transform: "translateX(3rem)" }, { opacity: 1, transform: "none", offset: .07 }, { opacity: 1, transform: "none", offset: .9 }, { opacity: 0, transform: "translateX(1.5rem)" }],
      { duration: item.weaponUnlock ? 4200 : 3600, easing: "ease-out" }
    );
    this.cb?.sound?.("unlock");
  };
}

export function installWeaponChallenges({ runtime, progression, bridge = runtime?.progressBridge, account = null }) {
  if (!bridge) throw Error("缺少成长存档接入，无法安装武器配件挑战。");
  const hud = runtime.ctx.hud;
  const menus = hud.menus;
  installAttachmentToast(hud);

  let socialGate = { isUnlocked: () => true, onOpen: null };

  function renderWeaponUnlockCard(noteEl, gate) {
    if (!noteEl) return;
    if (!gate?.steps?.length) {
      noteEl.querySelector?.(".gh-weapon-unlock")?.remove?.();
      return;
    }
    if (typeof document !== "undefined") {
      const box = document.createElement("div");
      box.className = "gh-weapon-unlock";
      for (const step of gate.steps) {
        const row = document.createElement("div");
        row.className = step.done ? "gh-step-row is-done" : "gh-step-row";
        row.textContent = step.text;
        box.append(row);
      }
      const bar = document.createElement("div");
      bar.className = "gh-prog";
      const fill = document.createElement("i");
      fill.className = "gh-prog-fill";
      fill.style.width = `${Math.round(Math.max(0, Math.min(1, gate.progress ?? 0)) * 100)}%`;
      bar.append(fill);
      box.append(bar);
      noteEl.replaceChildren?.(box);
    } else {
      noteEl.textContent = gate.steps.map(step => step.text).join(" | ");
    }
  }

  const challengeAPI = {
    attachmentStatus(weapon, id) { return attachmentStatus(bridge.readProfile(), weapon, id); },
    attachment(weapon, id) { return ATTACHMENTS[weapon]?.[id] ?? null; },
    canUseAttachment(weapon, id) { return attachmentStatus(bridge.readProfile(), weapon, id).done; },
    weaponUnlockStatus(weapon) { return weaponUnlockStatus(bridge.readProfile(), weapon); },
    canUseWeapon(weapon) { return isWeaponGrowthUnlocked(bridge.readProfile(), weapon); },
    weaponGate(weapon) {
      return resolveWeaponGate(weapon, {
        profile: bridge.readProfile(),
        socialUnlocked: Boolean(socialGate.isUnlocked(weapon)),
      });
    },
    canEquipWeapon(weapon) { return challengeAPI.weaponGate(weapon).allowed; },
    setSocialGate({ isUnlocked, onOpen } = {}) {
      socialGate = {
        isUnlocked: typeof isUnlocked === "function" ? isUnlocked : () => true,
        onOpen: typeof onOpen === "function" ? onOpen : null,
      };
      if (menus.page === "gunsmith") menus._gsRender(false);
    },
    renderWeaponUnlockCard,
    masteryTrack(weapon) { return weaponMasteryTrack(weapon); },
    camo(weapon, id) {
      // The bridge clones the whole profile, so skip it for factory and fallback camos.
      const profile = camoRequirements(weapon, id) ? bridge.readProfile() : null;
      return weaponCamoStatus(profile, weapon, id);
    },
    sanitize(weapon, build = {}) {
      return sanitizeWeaponBuild(bridge.readProfile(), weapon, build);
    },
  };
  globalThis.GHWeaponChallenges = challengeAPI;
  globalThis.GHRPKChallenges = challengeAPI;
  progression?.captureGuestLoadout?.();

  // Imported builds/loadouts may come from another device or an older version.
  // Sanitize locked primary weapons and locked attachments ONLY once cloud sync
  // is settled (or in standalone/local play) so Toy boot never wipes a veteran's
  // cached loadout before getCloudStorage() restores their unlocks.
  function sanitizeCurrentLoadout() {
    if (account?.isToy && account.state?.status !== "ready") return;
    const saved = bridge.readLoadout();
    const builds = { ...saved.builds };
    let primary = saved.primary;
    let changed = false;
    if (!challengeAPI.canUseWeapon(primary)) {
      primary = DEFAULT_PRIMARY_WEAPON;
      changed = true;
    }
    for (const weapon of Object.keys(CHOICES)) {
      if (!builds[weapon]) continue;
      const safe = challengeAPI.sanitize(weapon, builds[weapon]);
      if (JSON.stringify(safe) !== JSON.stringify(builds[weapon])) changed = true;
      builds[weapon] = safe;
    }
    if (changed) bridge.writeLoadout({ ...saved, primary, builds });
  }
  sanitizeCurrentLoadout();

  const arsenal = runtime.ctx?.arsenal;
  if (arsenal && typeof arsenal.reset === "function") {
    const baseReset = arsenal.reset;
    arsenal.reset = function (wantedPrimary, ...args) {
      if (!challengeAPI.canEquipWeapon(wantedPrimary)) {
        wantedPrimary = DEFAULT_PRIMARY_WEAPON;
        if (runtime.ctx?.settings) runtime.ctx.settings.primary = DEFAULT_PRIMARY_WEAPON;
      }
      return baseReset.call(this, wantedPrimary, ...args);
    };
  }

  const render = menus._gsRender;
  menus._gsRender = function (...args) {
    const result = render.apply(this, args);
    const gsPage = this.pages?.gunsmith;
    const weapon = this.gs?.w;

    // 1. Data-driven weapon tab grid & badges (single presenter via resolveWeaponGate)
    if (gsPage?.querySelectorAll) {
      const tabs = [...gsPage.querySelectorAll("#gs-tabs .tab[data-w]")];
      const tabsEl = gsPage.querySelector?.("#gs-tabs");
      if (tabsEl?.style?.setProperty && tabs.length > 0) {
        const cols = tabs.length <= 6 ? tabs.length : Math.ceil(tabs.length / 2);
        tabsEl.style.setProperty("--gs-cols", String(cols));
      }
      for (const tab of tabs) {
        const gate = challengeAPI.weaponGate(tab.dataset?.w);
        tab.classList?.toggle?.("gh-wlocked", !gate.allowed);
        if (gate.tabBadge) {
          tab.dataset.badge = gate.tabBadge;
          tab.dataset.badgeTone = gate.tabBadgeTone ?? "lock";
        } else {
          delete tab.dataset.badge;
          delete tab.dataset.badgeTone;
        }
      }
    }

    // 2. Active weapon equip CTA & multi-step unlock card (both att and camo tabs)
    const currentGate = challengeAPI.weaponGate(weapon);
    const equipBtn = gsPage?.querySelector?.("#gs-equip");
    const noteEl = gsPage?.querySelector?.("#gs-note");
    if (equipBtn) {
      equipBtn.classList?.toggle?.("gh-equip-locked", currentGate.buttonLocked);
      if (!currentGate.allowed && currentGate.buttonText) {
        equipBtn.disabled = false;
        equipBtn.textContent = currentGate.buttonText;
      }
    }
    if (noteEl) renderWeaponUnlockCard(noteEl, currentGate);

    if (!ATTACHMENTS[weapon] || this.gs.mode !== "att") return result;
    const options = gsPage.querySelector("#gs-opts");
    for (const button of options.querySelectorAll(".opt[data-id]")) {
      const challenge = challengeAPI.attachment(weapon, button.dataset.id);
      const detail = button.querySelector(".gh-challenge");
      const bar = button.querySelector(".gh-prog");
      if (!challenge) {
        button.classList.remove("gh-locked");
        detail?.remove();
        bar?.remove();
        continue;
      }
      const progress = challengeAPI.attachmentStatus(weapon, button.dataset.id);
      button.classList.toggle("gh-locked", !progress.done);
      button.setAttribute("aria-label", `${button.querySelector(".on-n")?.textContent ?? "配件"}；${progress.done ? "已解锁" : `未解锁：${progress.text}`}`);
      const equipped = button.querySelector(".eqd");
      if (equipped) equipped.textContent = button.classList.contains("on") ? "已装备" : progress.done ? "已解锁" : "未解锁";
      let challengeDetail = detail;
      let progressBar = bar;
      if (!progress.done) {
        if (!challengeDetail) { challengeDetail = document.createElement("div"); challengeDetail.className = "gh-challenge"; button.append(challengeDetail); }
        challengeDetail.textContent = `解锁挑战（${WEAPON_LABELS[weapon] ?? weapon}）：${progress.text}`;
        if (!progressBar) {
          progressBar = document.createElement("div");
          progressBar.className = "gh-prog";
          const fill = document.createElement("i");
          fill.className = "gh-prog-fill";
          progressBar.append?.(fill);
          button.append(progressBar);
        }
        const fill = progressBar.querySelector?.(".gh-prog-fill") ?? progressBar.firstChild;
        if (fill?.style) fill.style.width = `${Math.round(Math.max(0, Math.min(1, progress.t)) * 100)}%`;
      } else {
        challengeDetail?.remove();
        progressBar?.remove();
      }
    }
    return result;
  };

  const baseEquip = menus._gsEquip;
  if (typeof baseEquip === "function") {
    menus._gsEquip = function (...args) {
      const gate = challengeAPI.weaponGate(this.gs?.w);
      if (gate.reason === "social" && typeof socialGate.onOpen === "function") {
        return socialGate.onOpen();
      }
      if (!gate.allowed) {
        this.cb?.sound?.("error");
        this._gsConfirm?.(gate.confirmError ?? "武器未解锁");
        this.pages?.gunsmith?.querySelector?.("#gs-equip")?.animate?.(
          [{ transform: "translateX(-.6rem)" }, { transform: "translateX(.5rem)" }, { transform: "translateX(-.25rem)" }, { transform: "none" }],
          { duration: 260 }
        );
        return;
      }
      return baseEquip.apply(this, args);
    };
  }

  const pick = menus._gsPick;
  menus._gsPick = function (id, ...args) {
    const weapon = this.gs?.w;
    const challenge = challengeAPI.attachment(weapon, id);
    if (challenge) {
      const progress = challengeAPI.attachmentStatus(weapon, id);
      if (!progress.done) {
        this.cb.sound("error");
        this._gsConfirm(`配件未解锁 · ${progress.text}`);
        return;
      }
    }
    return pick.call(this, id, ...args);
  };

  const initial = bridge.readProfile();
  let knownUnlocked = unlockedAttachmentSet(initial);
  let knownUnlockedWeapons = unlockedWeaponSet(initial);
  const announce = item => {
    if (progression.notifyUnlock) progression.notifyUnlock(item);
    else hud?.toasts?.push(item);
  };
  const syncAndNotify = (currentProfile = bridge.readProfile()) => {
    const nextUnlocked = unlockedAttachmentSet(currentProfile);
    const nextWeapons = unlockedWeaponSet(currentProfile);
    const inMatch = progression.hasMatchEvents || runtime.game?.state === "playing";
    const inMatchOrEnd = inMatch || runtime.game?.state === "over";
    const freshWeapons = [];
    for (const w of nextWeapons) {
      if (!knownUnlockedWeapons.has(w)) freshWeapons.push(w);
    }
    if (inMatchOrEnd && freshWeapons.length > 0 && freshWeapons.length <= 2) {
      for (const w of freshWeapons) {
        announce({ w, weaponUnlock: true });
      }
    }
    const fresh = [];
    for (const token of nextUnlocked) {
      if (!knownUnlocked.has(token)) fresh.push(token);
    }
    if (freshWeapons.length > 0 || fresh.length > 0) {
      const freshAttachments = {};
      for (const token of fresh) {
        const [weapon, id] = token.split(":");
        if (!weapon || !id) continue;
        (freshAttachments[weapon] ??= []).push(id);
      }
      if (typeof progression?.recordUnlocks === "function") {
        progression.recordUnlocks({ unlockedWeapons: freshWeapons, unlockedAttachments: freshAttachments });
      } else if (typeof bridge.writeProfile === "function") {
        const p = bridge.readProfile();
        p.unlockedWeapons = mergeUnlockedWeapons(p.unlockedWeapons ?? [], freshWeapons);
        p.unlockedAttachments = mergeUnlockedAttachments(p.unlockedAttachments ?? {}, freshAttachments);
        bridge.writeProfile(p);
        bridge.persist?.(bridge.profileKey, p);
      }
    }
    if (inMatch && fresh.length > 0 && fresh.length <= 4) {
      for (const token of fresh) {
        const [weapon, id] = token.split(":");
        const entry = ATTACHMENTS[weapon]?.[id];
        if (!entry) continue;
        announce({
          w: weapon,
          attachment: { id, slot: entry.slot, name: attachmentName(id) },
        });
      }
    }
    knownUnlocked = nextUnlocked;
    knownUnlockedWeapons = nextWeapons;
    if (menus.page === "gunsmith") menus._gsRender(false);
  };

  const onProgress = progression.onChallengesChanged;
  progression.onChallengesChanged = profile => {
    onProgress?.();
    // A previous observer may change the profile. Otherwise reuse the
    // committed snapshot instead of serializing every weapon a second time.
    syncAndNotify(onProgress ? undefined : profile);
  };
  const onApplied = () => {
    sanitizeCurrentLoadout();
    const p = bridge.readProfile();
    knownUnlocked = unlockedAttachmentSet(p);
    knownUnlockedWeapons = unlockedWeaponSet(p);
  };
  const prevOnApplied = progression.onProfileApplied;
  progression.onProfileApplied = () => { prevOnApplied?.(); onApplied(); };
  const baseRefresh = progression.refresh;
  if (typeof baseRefresh === "function") {
    progression.refresh = (...args) => {
      const res = baseRefresh.apply(progression, args);
      // Sync baseline without firing stale toasts after cloud profile sync/login,
      // and sanitize locked builds only after cloud unlocks have been restored.
      onApplied();
      return res;
    };
  }
  if (menus.page === "gunsmith") menus._gsRender(false);
  return challengeAPI;
}

export const installRPKChallenges = installWeaponChallenges;
