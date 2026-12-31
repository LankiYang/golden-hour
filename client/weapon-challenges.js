import {
  ATTACHMENT_SLOTS,
  CAMO_CHALLENGE_WEAPONS,
  CQB_WEAPONS,
  HEAVY_RIFLE_WEAPONS,
  KILL_SCALE,
  LEGACY_ENTITLED_WEAPONS,
  LEGACY_UNLOCKABLE_ATTACHMENTS,
  PRECISION_WEAPONS,
  WEAPON_ATTACHMENT_CHOICES,
  WEAPON_BY_ID,
  WEAPON_IDS,
  WEAPON_UNLOCKABLE_SET,
  WEAPON_UNLOCKS,
  mergeUnlockedAttachments,
  mergeUnlockedWeapons,
  normalizeUnlockedAttachments,
  normalizeUnlockedWeapons,
} from "./weapon-catalog.js";
import { rankForXP, xpForRank } from "./rank-progress.js";
export { WEAPON_UNLOCKS, rankForXP, xpForRank };

// The first choice in each slot is the factory configuration. Every later
// choice is earned with that weapon on a staggered weapon-mastery ladder
// (~1 attachment per 1-1.5 matches; never multiple slots popping on the same kill).
const CHOICES = WEAPON_ATTACHMENT_CHOICES;

// Each slot & tier occupies a distinct kill milestone so players unlock roughly
// 1 attachment per 1-1.5 matches instead of popping 4-5 slots on match #1.
const SLOT_TIER_KILLS = Object.freeze({
  optic: Object.freeze([15, 62, 138]),
  underbarrel: Object.freeze([30, 98, 196]),
  muzzle: Object.freeze([45, 158, 208]),
  magazine: Object.freeze([80, 178]),
  stock: Object.freeze([118, 205]),
});

function totalHeadshots(profile) {
  let sum = 0;
  for (const stats of Object.values(profile?.weapons ?? {})) {
    sum += Number(stats?.headshots) || 0;
  }
  return sum;
}

export function weaponUnlockStatus(profile, weapon) {
  const req = WEAPON_UNLOCKS[weapon];
  if (!req) return { done: true, t: 1, text: "已解锁", requirement: null, rankNeeded: 1 };
  if (Array.isArray(profile?.unlockedWeapons) && profile.unlockedWeapons.includes(weapon)) {
    return { done: true, t: 1, text: "已解锁", requirement: req, rankNeeded: req.rank ?? 1 };
  }
  const rank = rankForXP(profile?.xp ?? 0);
  const kills = Math.max(0, Number(profile?.kills) || 0);
  const headshots = totalHeadshots(profile);
  const parts = [];
  const ratios = [];
  if (req.rank) {
    const cur = Math.min(rank, req.rank);
    parts.push(`军衔 Lv.${cur}/${req.rank}`);
    ratios.push(Math.min(1, cur / req.rank));
  }
  if (req.kills) {
    const cur = Math.min(kills, req.kills);
    parts.push(`总击杀 ${cur}/${req.kills}`);
    ratios.push(Math.min(1, cur / req.kills));
  }
  if (req.headshots) {
    const cur = Math.min(headshots, req.headshots);
    parts.push(`总爆头 ${cur}/${req.headshots}`);
    ratios.push(Math.min(1, cur / req.headshots));
  }
  const done = ratios.every(v => v >= 1);
  const t = ratios.length ? ratios.reduce((s, v) => s + v, 0) / ratios.length : 1;
  return { done, t, text: parts.join(" · "), requirement: req, rankNeeded: req.rank ?? 1 };
}

export function isWeaponGrowthUnlocked(profile, weapon) {
  return weaponUnlockStatus(profile, weapon).done;
}

// Pure Gunsmith weapon gate view-model derived entirely from WEAPON_CATALOG.
// Single place that decides tab badges, equip button state, and unlock steps.
export function resolveWeaponGate(weapon, { profile, socialUnlocked = true } = {}) {
  const meta = WEAPON_BY_ID[weapon];
  if (!meta) {
    return {
      allowed: false,
      reason: "unknown",
      tabBadge: null,
      tabBadgeTone: null,
      buttonText: "武器不可用",
      buttonLocked: true,
      steps: [],
      progress: 0,
      confirmError: "武器不可用",
    };
  }
  const needSocial = Boolean(meta.unlock?.social);
  const hasGrowth = Boolean(meta.unlock?.growth);
  const socialDone = !needSocial || Boolean(socialUnlocked);
  const growth = hasGrowth
    ? weaponUnlockStatus(profile, weapon)
    : { done: true, t: 1, text: "已解锁", requirement: null, rankNeeded: 1 };

  if (!socialDone) {
    return {
      allowed: false,
      reason: "social",
      tabBadge: "三连",
      tabBadgeTone: "lock",
      buttonText: hasGrowth ? "① 关注 ＋ 三连解锁" : "关注 ＋ 三连解锁",
      buttonLocked: false,
      steps: hasGrowth ? [
        { done: false, text: "○ ① 关注作者 ＋ 视频三连（点击下方核验）" },
        { done: growth.done, text: growth.done ? "✓ ② 成长任务：已达标" : `○ ② 成长任务：${growth.text}` },
      ] : [],
      progress: hasGrowth ? growth.t : 0,
      confirmError: null,
    };
  }

  if (!growth.done) {
    return {
      allowed: false,
      reason: "growth",
      tabBadge: `Lv.${growth.rankNeeded}`,
      tabBadgeTone: "lock",
      buttonText: needSocial
        ? `② 未解锁 · 需军衔 Lv.${growth.rankNeeded}`
        : `未解锁 · 需军衔 Lv.${growth.rankNeeded}`,
      buttonLocked: true,
      steps: needSocial ? [
        { done: true, text: "✓ ① 关注作者 ＋ 视频三连" },
        { done: false, text: `○ ② 成长任务：${growth.text}` },
      ] : [
        { done: false, text: `○ 成长任务：${growth.text}` },
      ],
      progress: growth.t,
      confirmError: `武器未解锁 · ${growth.text}`,
    };
  }

  return {
    allowed: true,
    reason: "ok",
    tabBadge: meta.isNew ? "新" : null,
    tabBadgeTone: meta.isNew ? "new" : null,
    buttonText: null,
    buttonLocked: false,
    steps: [],
    progress: 1,
    confirmError: null,
  };
}

export function unlockedWeaponSet(profile) {
  const out = new Set();
  for (const weapon of Object.keys(WEAPON_UNLOCKS)) {
    if (weaponUnlockStatus(profile, weapon).done) out.add(weapon);
  }
  return out;
}

const LABELS = Object.freeze({
  kills: "击杀", headshots: "爆头", adsKills: "ADS 击杀", hipfireKills: "腰射击杀",
  longshots: "远距离击杀", multikills: "短时间连杀", wins: "胜利对局",
});
const ATTACHMENT_NAMES = Object.freeze({
  // Legacy & M200 / RPK
  irons: "机械瞄具", reflex: "反射红点", holo: "全息瞄具", prism: "棱镜倍镜",
  suppressor: "战术消音器", comp: "枪口补偿器", brake: "枪口制退器", choke: "收束喉管",
  vgrip: "垂直握把", angled: "斜角握把", laser: "战术激光",
  ext: "扩容弹匣", fast: "快拔弹匣", light: "轻量枪托", heavy: "重型缓冲托",
  m200prism: "巡猎棱镜", m200long: "远望高倍率镜", m200quiet: "暮影消音器", m200brake: "三槽制退器",
  m200fold: "贴筒折叠脚架", m200light: "轻量护筒套环", m200ext: "八发加长弹匣", m200fast: "带拉环快换弹匣",
  m200stocklight: "镂空轻量枪托", m200padded: "缓冲重型枪托",
  rpkprism: "林隙棱镜", rpkscope: "远线瞄准镜", rpkbrake: "斜切制退器", rpkquiet: "短筒消音器",
  rpkfold: "轻型护手挡块", rpk75: "75 发弹鼓", rpkfast: "40 发快换弹匣", rpkfoldstock: "轻型折叠枪托",
  // Arsenal v2: ACR 6.8, KRISS Vector .45, FN SCAR-H, Mk 14 EBR
  acrreflex: "微光红点", acrholo: "EXPS3 全息镜", acrprism: "ACOG 轻型棱镜",
  acrbrake: "双腔制退器", acrquiet: "M4-2000 消音器",
  acrvgrip: "战术垂直握把", acrangled: "AFG 斜角握把",
  acr45: "45 发加长弹匣", acrfast: "30 发拉环快换匣", acrlight: "骨架轻型折叠托",
  vecreflex: "RMR 微型红点", vecholo: "XPS2 全息镜",
  veccomp: "方口补偿器", vecquiet: "Osprey .45 消音器",
  vecangled: "斜角挡块握把", veclaser: "战术激光指示器",
  vec40: "40 发加长棒匣", vecfast: "25 发快拔弹匣", vecstock: "无托尾盖组件",
  scarholo: "沙色全息镜", scarprism: "ELCAN 战地棱镜", scarscope: "战术定倍镜",
  scarbrake: "7.62 重型制退器", scarquiet: "762-SDN 消音器",
  scarvgrip: "沙色垂直握把", scarbipod: "折叠战术脚架",
  scar30: "30 发扩容钢匣", scarfast: "20 发快换钢匣", scarlight: "骨架轻量化枪托",
  mk14prism: "ACOG 战术棱镜", mk14scope: "Mk4 战术瞄准镜",
  mk14brake: "双室精密制退器", mk14quiet: "SOCOM 762 消音器",
  mk14vgrip: "前导轨垂直握把", mk14light: "轻量导轨护片",
  mk1430: "30 发加长钢匣", mk14fast: "20 发快换弹匣", mk14compact: "短缩近战伸缩托",
});

function scaledCount(base, scale, min = 1) {
  return Math.max(min, Math.ceil(base * scale));
}

function challengeFor(weapon, slot, variant) {
  const scale = KILL_SCALE[weapon] ?? 1;
  const tierTable = SLOT_TIER_KILLS[slot] ?? [15, 60, 140];
  const baseKills = tierTable[variant - 1] ?? (tierTable[tierTable.length - 1] + (variant - tierTable.length) * 30);
  const kills = scaledCount(baseKills, scale, 6);
  const need = { kills };
  const isCqb = CQB_WEAPONS.has(weapon);
  const isPrecision = PRECISION_WEAPONS.has(weapon);
  const isHeavyRifle = HEAVY_RIFLE_WEAPONS.has(weapon);

  if (slot === "optic") {
    if (isPrecision) {
      need.longshots = scaledCount(variant === 1 ? 6 : 16, scale, 4);
      if (variant >= 2) need.headshots = scaledCount(15, scale, 8);
    } else if (variant === 1) {
      need.adsKills = scaledCount(isCqb ? 7 : 8, scale, 5);
    } else if (variant === 2) {
      need.adsKills = scaledCount(28, scale, 16);
    } else {
      need.adsKills = scaledCount(55, scale, 32);
      need.longshots = scaledCount(18, scale, 10);
    }
  } else if (slot === "underbarrel") {
    if (isPrecision) {
      need.headshots = scaledCount(variant === 1 ? 12 : variant === 2 ? 24 : 36, scale, 6);
    } else if (isHeavyRifle) {
      if (variant === 1) need.adsKills = scaledCount(15, scale, 10);
      else need.longshots = scaledCount(14, scale, 8);
    } else {
      need.hipfireKills = scaledCount(variant === 1 ? 10 : variant === 2 ? 24 : 42, scale, 6);
    }
  } else if (slot === "muzzle") {
    if (variant === 1) {
      if (isPrecision) need.longshots = scaledCount(10, scale, 6);
      else need.multikills = scaledCount(3, scale, 2);
    } else if (variant === 2) {
      need.headshots = scaledCount(28, scale, 16);
      if (isPrecision) need.longshots = scaledCount(22, scale, 12);
      else need.multikills = scaledCount(6, scale, 4);
    } else {
      need.headshots = scaledCount(38, scale, 20);
      need.multikills = scaledCount(8, scale, 5);
    }
  } else if (slot === "magazine") {
    if (variant === 1) {
      if (weapon === "shotgun") need.hipfireKills = scaledCount(24, scale, 14);
      else need.headshots = scaledCount(16, scale, 10);
    } else {
      need.headshots = scaledCount(35, scale, 20);
      need.wins = 3;
    }
  } else if (slot === "stock") {
    if (isCqb) {
      need.hipfireKills = scaledCount(variant === 1 ? 28 : 44, scale, 16);
      need.multikills = scaledCount(variant === 1 ? 5 : 8, scale, 3);
    } else if (variant === 1) {
      need.longshots = scaledCount(isPrecision ? 18 : 14, scale, 8);
    } else {
      need.longshots = scaledCount(25, scale, 14);
      need.wins = 4;
    }
  }
  return Object.freeze({ weapon, slot, tier: variant, kills, need: Object.freeze(need) });
}

const ATTACHMENTS = Object.freeze(Object.fromEntries(Object.entries(CHOICES).map(([weapon, slots]) => [
  weapon,
  Object.freeze(Object.fromEntries(Object.entries(slots).flatMap(([slot, choices]) =>
    choices.slice(1).map((id, index) => [id, challengeFor(weapon, slot, index + 1)])))),
])));

// Exact historical Era 1 (Nov 24 – Dec 6, pre-Arsenal-v2) thresholds on the 6
// legacy weapons. Used strictly during one-time migration of pre-manifest saves
// so players who unlocked attachments under the earlier ladder never lose them.
const LEGACY_V1_KILL_SCALE = Object.freeze({ ar: 1, smg: .95, shotgun: .8, pistol: .9, m200: .55, rpk: 1.05 });
function legacyV1ChallengeFor(weapon, slot, variant) {
  const kills = Math.ceil((8 + (variant - 1) * 8) * (LEGACY_V1_KILL_SCALE[weapon] ?? 1));
  const need = { kills };
  if (slot === "optic") {
    if (weapon === "m200") need.longshots = 3 + (variant - 1) * 3;
    else need.adsKills = 4 + (variant - 1) * 4;
  } else if (slot === "muzzle") {
    if (variant % 2) need.multikills = 2 + Math.floor((variant - 1) / 2) * 2;
    else need.headshots = 4 + (variant - 1) * 3;
  } else if (slot === "underbarrel") {
    need.hipfireKills = 4 + (variant - 1) * 3;
  } else if (slot === "magazine") {
    need.headshots = 3 + (variant - 1) * 3;
    if (variant > 1) need.wins = 1;
  } else if (slot === "stock") {
    need.longshots = 3 + (variant - 1) * 3;
  }
  return Object.freeze({ weapon, slot, need: Object.freeze(need) });
}
const LEGACY_V1_ATTACHMENTS = Object.freeze(Object.fromEntries(
  [...LEGACY_ENTITLED_WEAPONS].map(weapon => [
    weapon,
    Object.freeze(Object.fromEntries(Object.entries(CHOICES[weapon] ?? {}).flatMap(([slot, choices]) =>
      choices.slice(1).map((id, index) => [id, legacyV1ChallengeFor(weapon, slot, index + 1)])))),
  ])
));

const CAMOS = Object.freeze({
  dune: { kills: 5 },
  timberline: { kills: 15, hipfireKills: 5 },
  fracture: { kills: 25, adsKills: 8 },
  tigerstripe: { kills: 25, headshots: 8 },
  topo: { kills: 45, headshots: 12, longshots: 8 },
  carbon: { kills: 60, hipfireKills: 10, multikills: 8 },
  damascus: { kills: 90, longshots: 18, multikills: 10 },
  gold: { kills: 120, headshots: 25, adsKills: 30 },
  obsidian: { kills: 160, allAttachments: true, gold: true, wins: 5 },
});

function metrics(profile, weapon) { return profile?.weapons?.[weapon] ?? {}; }
function attachmentCount(profile, weapon) {
  const ids = Object.keys(ATTACHMENTS[weapon] ?? {});
  const unlocked = ids.filter(id => attachmentStatus(profile, weapon, id).done).length;
  return { unlocked, total: ids.length };
}

function status(profile, weapon, need) {
  const stats = metrics(profile, weapon), parts = [], ratios = [];
  for (const [key, amount] of Object.entries(need)) {
    if (key === "allAttachments") {
      const { unlocked, total } = attachmentCount(profile, weapon);
      parts.push(`${unlocked}/${total} 个配件`); ratios.push(total ? unlocked / total : 1);
    } else if (key === "gold") {
      const gold = status(profile, weapon, CAMOS.gold);
      parts.push(gold.done ? "黄金迷彩已解锁" : "先解锁黄金迷彩"); ratios.push(gold.done ? 1 : 0);
    } else {
      const current = Math.min((key === "wins" ? profile?.wins : stats[key]) ?? 0, amount);
      parts.push(`${current}/${amount} ${LABELS[key]}`);
      ratios.push(Math.min(1, current / amount));
    }
  }
  return { done: ratios.every(value => value >= 1), t: ratios.length ? ratios.reduce((sum, value) => sum + value, 0) / ratios.length : 1, text: parts.join(" · ") };
}

function attachmentStatus(profile, weapon, id) {
  if (Array.isArray(profile?.unlockedAttachments?.[weapon]) && profile.unlockedAttachments[weapon].includes(id)) {
    return { done: true, t: 1, text: "已解锁" };
  }
  if (profile?.allAttachmentsUnlocked === true && LEGACY_ENTITLED_WEAPONS.has(weapon)) {
    return { done: true, t: 1, text: "老玩家已解锁" };
  }
  const challenge = ATTACHMENTS[weapon]?.[id];
  return challenge ? status(profile, weapon, challenge.need) : { done: true, t: 1, text: "原厂配置" };
}

export function legacyV1UnlockedAttachments(profile) {
  const out = {};
  if (!profile || typeof profile !== "object") return out;
  for (const [weapon, table] of Object.entries(LEGACY_V1_ATTACHMENTS)) {
    const earned = [];
    for (const [id, entry] of Object.entries(table)) {
      if (status(profile, weapon, entry.need).done) earned.push(id);
    }
    if (earned.length > 0) out[weapon] = earned;
  }
  return normalizeUnlockedAttachments(out);
}

export function computeEarnedUnlocks(profile, { includeLegacyV1 = false, loadouts = [] } = {}) {
  let unlockedWeapons = normalizeUnlockedWeapons(profile?.unlockedWeapons);
  let unlockedAttachments = normalizeUnlockedAttachments(profile?.unlockedAttachments);

  // 1. Pre-Nov-24 veteran entitlement explicitly archived for the 6 legacy weapons.
  if (profile?.allAttachmentsUnlocked === true) {
    unlockedAttachments = mergeUnlockedAttachments(unlockedAttachments, LEGACY_UNLOCKABLE_ATTACHMENTS);
  }

  // 2. Currently satisfied growth weapon unlocks.
  const earnedWeapons = [];
  for (const weapon of Object.keys(WEAPON_UNLOCKS)) {
    if (weaponUnlockStatus(profile, weapon).done) earnedWeapons.push(weapon);
  }
  if (earnedWeapons.length) unlockedWeapons = mergeUnlockedWeapons(unlockedWeapons, earnedWeapons);

  // 3. Currently satisfied attachment unlocks on all weapons.
  const currentAtt = {};
  for (const [weapon, table] of Object.entries(ATTACHMENTS)) {
    const earned = [];
    for (const [id, entry] of Object.entries(table)) {
      if (status(profile, weapon, entry.need).done) earned.push(id);
    }
    if (earned.length) currentAtt[weapon] = earned;
  }
  unlockedAttachments = mergeUnlockedAttachments(unlockedAttachments, currentAtt);

  // 4. One-time Era 1 recovery (Nov 24 – Dec 6 8/16/24-kill ladder) for existing pre-manifest saves.
  if (includeLegacyV1 && profile && (profile.xp > 0 || profile.kills > 0 || profile.matches > 0)) {
    unlockedAttachments = mergeUnlockedAttachments(unlockedAttachments, legacyV1UnlockedAttachments(profile));
  }

  // 5. Recover any valid non-factory attachment already equipped in saved cloud/local loadouts.
  if (Array.isArray(loadouts) && loadouts.length) {
    const fromLoadouts = {};
    for (const saved of loadouts) {
      const builds = saved?.builds;
      if (!builds || typeof builds !== "object") continue;
      for (const weapon of WEAPON_IDS) {
        const build = builds[weapon];
        if (!build || typeof build !== "object") continue;
        const allowed = WEAPON_UNLOCKABLE_SET[weapon];
        for (const slot of ATTACHMENT_SLOTS) {
          const choice = build[slot];
          if (typeof choice === "string" && allowed.has(choice)) {
            (fromLoadouts[weapon] ??= []).push(choice);
          }
        }
      }
    }
    unlockedAttachments = mergeUnlockedAttachments(unlockedAttachments, normalizeUnlockedAttachments(fromLoadouts));
  }

  return { unlockedWeapons, unlockedAttachments };
}

// Precompute numeric requirements once. Kill notifications only need a boolean,
// not localized labels and progress bars for every attachment in the game.
const attachmentChecks = Object.entries(ATTACHMENTS).map(([weapon, table]) => ({
  weapon, legacy: LEGACY_ENTITLED_WEAPONS.has(weapon),
  checks: Object.entries(table).map(([id, entry]) => ({ id, token: weapon + ":" + id, need: Object.entries(entry.need) })),
}));
export function unlockedAttachmentSet(profile) {
  const out = new Set();
  for (const { weapon, legacy, checks } of attachmentChecks) {
    const archived = profile?.unlockedAttachments?.[weapon];
    const granted = profile?.allAttachmentsUnlocked === true && legacy;
    const stats = metrics(profile, weapon);
    for (const { id, token, need } of checks) {
      if (granted || (Array.isArray(archived) && archived.includes(id)) ||
          need.every(([key, amount]) => ((key === "wins" ? profile?.wins : stats[key]) ?? 0) >= amount))
        out.add(token);
    }
  }
  return out;
}

export function weaponChallengeCatalog() { return { choices: CHOICES, attachments: ATTACHMENTS, camos: CAMOS, weapons: WEAPON_UNLOCKS }; }
export function weaponAttachmentStatus(profile, weapon, id) { return attachmentStatus(profile, weapon, id); }

export function camoRequirements(weapon, id) {
  return CAMO_CHALLENGE_WEAPONS.has(weapon) ? CAMOS[id] : null;
}
export function weaponCamoStatus(profile, weapon, id) {
  // A null result leaves the base game's camo rules in charge.
  if (id === "factory" && CAMO_CHALLENGE_WEAPONS.has(weapon)) return { done: true, t: 1, text: "原厂涂装" };
  const need = camoRequirements(weapon, id);
  return need ? status(profile, weapon, need) : null;
}
export function weaponCamoUnlocked(profile, weapon, id) {
  // Skip building progress text and counting attachments on kills below the threshold.
  const need = camoRequirements(weapon, id);
  if (need && (metrics(profile, weapon).kills ?? 0) < need.kills) return false;
  return weaponCamoStatus(profile, weapon, id)?.done ?? null;
}

export function attachmentName(id) { return ATTACHMENT_NAMES[id] ?? id; }

export function weaponMasteryTrack(weapon) {
  const table = ATTACHMENTS[weapon] ?? {};
  return Object.entries(table)
    .map(([id, entry]) => ({ id, slot: entry.slot, name: attachmentName(id), kills: entry.kills, need: entry.need }))
    .sort((a, b) => a.kills - b.kills || a.slot.localeCompare(b.slot));
}
export function sanitizeWeaponBuild(profile, weapon, build = {}) {
  const next = { ...build };
  for (const [slot, choices] of Object.entries(CHOICES[weapon] ?? {})) {
    const fallback = choices[0];
    if (ATTACHMENTS[weapon]?.[next[slot]] && !attachmentStatus(profile, weapon, next[slot]).done) next[slot] = fallback;
  }
  return next;
}
export function rpkChallengeCatalog() { return { attachments: ATTACHMENTS.rpk, camos: CAMOS }; }
export function rpkAttachmentStatus(profile, id) { return attachmentStatus(profile, "rpk", id); }
export function rpkCamoStatus(profile, id) { return weaponCamoStatus(profile, "rpk", id); }
