// The first choice in each slot is the factory configuration. Every later
// choice is earned with that weapon on a staggered weapon-mastery ladder
// (~1 attachment per 1-1.5 matches; never multiple slots popping on the same kill).
const CHOICES = Object.freeze({
  ar: { optic: ["reflex", "irons", "holo", "prism"], muzzle: ["none", "suppressor", "comp", "brake"], underbarrel: ["none", "vgrip", "angled", "laser"], magazine: ["std", "ext", "fast"], stock: ["std", "light", "heavy"] },
  smg: { optic: ["irons", "reflex", "holo"], muzzle: ["none", "suppressor", "comp"], underbarrel: ["none", "vgrip", "laser"], magazine: ["std", "ext", "fast"], stock: ["std", "light"] },
  shotgun: { optic: ["irons", "reflex"], muzzle: ["none", "choke", "brake"], underbarrel: ["none", "laser"], magazine: ["std", "ext"], stock: ["std", "heavy"] },
  pistol: { optic: ["irons", "reflex"], muzzle: ["none", "suppressor", "comp"], underbarrel: ["none", "laser"], magazine: ["std", "ext"], stock: [] },
  m200: { optic: ["m200scope", "m200prism", "m200long"], muzzle: ["none", "m200quiet", "m200brake"], underbarrel: ["m200bipod", "m200fold", "m200light"], magazine: ["std", "m200ext", "m200fast"], stock: ["std", "m200stocklight", "m200padded"] },
  rpk: { optic: ["irons", "rpkprism", "rpkscope"], muzzle: ["none", "rpkbrake", "rpkquiet"], underbarrel: ["rpkbipod", "rpkfold"], magazine: ["rpk40", "rpk75", "rpkfast"], stock: ["rpkwood", "rpkfoldstock"] },
  acr: { optic: ["irons", "acrreflex", "acrholo", "acrprism"], muzzle: ["none", "acrbrake", "acrquiet"], underbarrel: ["none", "acrvgrip", "acrangled"], magazine: ["acr30", "acr45", "acrfast"], stock: ["acrstd", "acrlight"] },
  vector: { optic: ["irons", "vecreflex", "vecholo"], muzzle: ["none", "veccomp", "vecquiet"], underbarrel: ["vecvgrip", "vecangled", "veclaser"], magazine: ["vec25", "vec40", "vecfast"], stock: ["vecfold", "vecstock"] },
  scar: { optic: ["irons", "scarholo", "scarprism", "scarscope"], muzzle: ["none", "scarbrake", "scarquiet"], underbarrel: ["none", "scarvgrip", "scarbipod"], magazine: ["scar20", "scar30", "scarfast"], stock: ["scarboot", "scarlight"] },
  mk14: { optic: ["irons", "mk14prism", "mk14scope"], muzzle: ["none", "mk14brake", "mk14quiet"], underbarrel: ["mk14bipod", "mk14vgrip", "mk14light"], magazine: ["mk1420", "mk1430", "mk14fast"], stock: ["mk14ebr", "mk14compact"] },
});

// Each slot & tier occupies a distinct kill milestone so players unlock roughly
// 1 attachment per 1-1.5 matches instead of popping 4-5 slots on match #1.
const SLOT_TIER_KILLS = Object.freeze({
  optic: Object.freeze([15, 62, 138]),
  underbarrel: Object.freeze([30, 98, 196]),
  muzzle: Object.freeze([45, 158, 208]),
  magazine: Object.freeze([80, 178]),
  stock: Object.freeze([118, 205]),
});

const KILL_SCALE = Object.freeze({
  ar: 1, smg: .95, shotgun: .85, pistol: .7, m200: .6, rpk: 1.05,
  acr: 1, vector: .95, scar: .9, mk14: .8,
});

const CQB_WEAPONS = new Set(["smg", "shotgun", "pistol", "vector"]);
const PRECISION_WEAPONS = new Set(["m200", "mk14"]);
const HEAVY_RIFLE_WEAPONS = new Set(["scar", "rpk"]);

// Veteran `allAttachmentsUnlocked` preserves legacy weapon loadouts only.
// Brand-new Arsenal v2 weapons always progress along the mastery ladder.
const LEGACY_ENTITLED_WEAPONS = new Set(["ar", "smg", "shotgun", "pistol", "m200", "rpk"]);

const LABELS = Object.freeze({
  kills: "击杀", headshots: "爆头", adsKills: "ADS 击杀", hipfireKills: "腰射击杀",
  longshots: "远距离击杀", multikills: "短时间连杀", wins: "胜利对局",
});
const SLOT_LABELS = Object.freeze({
  optic: "瞄具", muzzle: "枪口", underbarrel: "下挂", magazine: "弹匣", stock: "枪托",
});
const WEAPON_NAMES = Object.freeze({
  ar: "KR-7 突击步枪", smg: "VESPER 9 冲锋枪", shotgun: "M12 霰弹枪", pistol: "PX-9 手枪",
  m200: "M200 狙击枪", rpk: "RPK 轻机枪",
  acr: "ACR 6.8", vector: "KRISS Vector .45", scar: "FN SCAR-H", mk14: "Mk 14 EBR",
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
  acrreflex: "微光红点", acrholo: "EXPS3 全息镜", acrprism: "ACOG 2.5× 棱镜",
  acrbrake: "双腔制退器", acrquiet: "M4-2000 消音器",
  acrvgrip: "战术垂直握把", acrangled: "AFG 斜角握把",
  acr45: "45 发加长弹匣", acrfast: "30 发拉环快换匣", acrlight: "骨架轻型折叠托",
  vecreflex: "RMR 微型红点", vecholo: "XPS2 全息镜",
  veccomp: "方口补偿器", vecquiet: "Osprey .45 消音器",
  vecangled: "斜角挡块握把", veclaser: "战术激光指示器",
  vec40: "40 发加长棒匣", vecfast: "25 发快拔弹匣", vecstock: "无托尾盖组件",
  scarholo: "沙色全息镜", scarprism: "ELCAN 战地棱镜", scarscope: "1-6× 战术变倍镜",
  scarbrake: "7.62 重型制退器", scarquiet: "762-SDN 消音器",
  scarvgrip: "沙色垂直握把", scarbipod: "折叠战术脚架",
  scar30: "30 发扩容钢匣", scarfast: "20 发快换钢匣", scarlight: "骨架轻量化枪托",
  mk14prism: "ACOG 3.5× 棱镜", mk14scope: "Mk4 战术瞄准镜",
  mk14brake: "双室精密制退器", mk14quiet: "SOCOM 762 消音器",
  mk14vgrip: "前导轨垂直握把", mk14light: "轻量导轨护片",
  mk1430: "30 发加长钢匣", mk14fast: "20 发快换弹匣", mk14compact: "短缩近战伸缩托",
});

const CAMO_CHALLENGE_WEAPONS = new Set(["rpk", "acr", "vector", "scar", "mk14"]);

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
  if (profile?.allAttachmentsUnlocked === true && LEGACY_ENTITLED_WEAPONS.has(weapon)) {
    return { done: true, t: 1, text: "老玩家已解锁" };
  }
  const challenge = ATTACHMENTS[weapon]?.[id];
  return challenge ? status(profile, weapon, challenge.need) : { done: true, t: 1, text: "原厂配置" };
}

function unlockedAttachmentSet(profile) {
  const out = new Set();
  for (const [weapon, table] of Object.entries(ATTACHMENTS)) {
    for (const id of Object.keys(table)) {
      if (attachmentStatus(profile, weapon, id).done) out.add(`${weapon}:${id}`);
    }
  }
  return out;
}

export function weaponChallengeCatalog() { return { choices: CHOICES, attachments: ATTACHMENTS, camos: CAMOS }; }
export function weaponAttachmentStatus(profile, weapon, id) { return attachmentStatus(profile, weapon, id); }
export function weaponMasteryTrack(weapon) {
  const table = ATTACHMENTS[weapon] ?? {};
  return Object.entries(table)
    .map(([id, entry]) => ({ id, slot: entry.slot, name: ATTACHMENT_NAMES[id] ?? id, kills: entry.kills, need: entry.need }))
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
export function rpkCamoStatus(profile, id) {
  if (id === "factory") return { done: true, t: 1, text: "原厂涂装" };
  return CAMOS[id] ? status(profile, "rpk", CAMOS[id]) : null;
}

function installAttachmentToast(hud) {
  if (!hud || typeof hud._toast !== "function" || hud._attachmentToastHooked) return;
  hud._attachmentToastHooked = true;
  const baseToast = hud._toast.bind(hud);
  hud._toast = function (item) {
    if (!item?.attachment) return baseToast(item);
    const toast = this.e?.toast;
    if (!toast) return;
    const badge = document.createElement("span");
    badge.className = "gh-att-toast-badge";
    badge.textContent = SLOT_LABELS[item.attachment.slot] ?? "配件";
    const info = document.createElement("div");
    const tk = document.createElement("div");
    tk.className = "tk";
    tk.textContent = "配件已解锁";
    const tn = document.createElement("div");
    tn.className = "tn";
    tn.textContent = item.attachment.name;
    const tw = document.createElement("div");
    tw.className = "tw";
    const silSrc = this.sil?.(item.w);
    if (silSrc) {
      const img = document.createElement("img");
      img.src = silSrc;
      img.alt = "";
      tw.append(img);
    }
    tw.append(WEAPON_NAMES[item.w] ?? item.w);
    info.append(tk, tn, tw);
    toast.replaceChildren(badge, info);
    toast.animate?.(
      [{ opacity: 0, transform: "translateX(3rem)" }, { opacity: 1, transform: "none", offset: .07 }, { opacity: 1, transform: "none", offset: .9 }, { opacity: 0, transform: "translateX(1.5rem)" }],
      { duration: 3600, easing: "ease-out" }
    );
    this.cb?.sound?.("unlock");
  };
}

export function installWeaponChallenges({ gh, progression, bridge = globalThis.GHProgress }) {
  if (!bridge) throw Error("缺少成长存档接入，无法安装武器配件挑战。");
  const hud = gh.debug.ctx.hud;
  const menus = hud.menus;
  installAttachmentToast(hud);

  const challengeAPI = {
    attachmentStatus(weapon, id) { return attachmentStatus(bridge.readProfile(), weapon, id); },
    attachment(weapon, id) { return ATTACHMENTS[weapon]?.[id] ?? null; },
    canUseAttachment(weapon, id) { return attachmentStatus(bridge.readProfile(), weapon, id).done; },
    masteryTrack(weapon) { return weaponMasteryTrack(weapon); },
    camo(weapon, id) {
      if (!CAMO_CHALLENGE_WEAPONS.has(weapon)) return null;
      if (id === "factory") return { done: true, t: 1, text: "原厂涂装" };
      return CAMOS[id] ? status(bridge.readProfile(), weapon, CAMOS[id]) : null;
    },
    sanitize(weapon, build = {}) {
      return sanitizeWeaponBuild(bridge.readProfile(), weapon, build);
    },
  };
  globalThis.GHWeaponChallenges = challengeAPI;
  globalThis.GHRPKChallenges = challengeAPI;

  // Imported builds may come from another device or an older version. Check
  // every gun before the renderer can equip or send one to the match server.
  const saved = bridge.readLoadout();
  const builds = { ...saved.builds };
  let changed = false;
  for (const weapon of Object.keys(CHOICES)) {
    const safe = challengeAPI.sanitize(weapon, builds[weapon]);
    if (JSON.stringify(safe) !== JSON.stringify(builds[weapon])) changed = true;
    builds[weapon] = safe;
  }
  if (changed) bridge.writeLoadout({ ...saved, builds });

  const render = menus._gsRender;
  menus._gsRender = function (...args) {
    const result = render.apply(this, args);
    const weapon = this.gs?.w;
    if (!ATTACHMENTS[weapon] || this.gs.mode !== "att") return result;
    const options = this.pages.gunsmith.querySelector("#gs-opts");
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
        challengeDetail.textContent = `解锁挑战（${WEAPON_NAMES[weapon]}）：${progress.text}`;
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

  let knownUnlocked = unlockedAttachmentSet(bridge.readProfile());
  const syncAndNotify = () => {
    const currentProfile = bridge.readProfile();
    const nextUnlocked = unlockedAttachmentSet(currentProfile);
    const inMatch = gh.G?.state === "playing";
    const fresh = [];
    for (const token of nextUnlocked) {
      if (!knownUnlocked.has(token)) fresh.push(token);
    }
    if (inMatch && Array.isArray(hud?.toasts) && fresh.length > 0 && fresh.length <= 4) {
      for (const token of fresh) {
        const [weapon, id] = token.split(":");
        const entry = ATTACHMENTS[weapon]?.[id];
        if (!entry) continue;
        hud.toasts.push({
          w: weapon,
          attachment: { id, slot: entry.slot, name: ATTACHMENT_NAMES[id] ?? id },
        });
      }
    }
    knownUnlocked = nextUnlocked;
    if (menus.page === "gunsmith") menus._gsRender(false);
  };

  const onProgress = progression.onChallengesChanged;
  progression.onChallengesChanged = () => { onProgress?.(); syncAndNotify(); };
  const baseRefresh = progression.refresh;
  if (typeof baseRefresh === "function") {
    progression.refresh = (...args) => {
      const res = baseRefresh.apply(progression, args);
      // Sync baseline without firing stale toasts after cloud profile sync/login.
      knownUnlocked = unlockedAttachmentSet(bridge.readProfile());
      return res;
    };
  }
  if (menus.page === "gunsmith") menus._gsRender(false);
  return challengeAPI;
}

export const installRPKChallenges = installWeaponChallenges;
