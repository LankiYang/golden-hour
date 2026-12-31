import {
  DEFAULT_PRIMARY_WEAPON,
  FREE_BASE_WEAPONS,
  SOCIAL_LOCKED_WEAPONS,
  SOCIAL_ONLY_WEAPONS,
  TWO_STEP_WEAPONS,
  WEAPON_CATALOG,
} from "./weapon-catalog.js";
import {
  actionButton, el, navButton, pageShell, sectionHeader, splitLayout,
} from "./ui/primitives.js";
import { createMenuRouter } from "./ui/menu-router.js";

export const WEAPON_CAMPAIGN = Object.freeze({
  bvid: "BV1drWB6wEyr", aid: 117609609626997, author: "49800433",
  title: "B站点开就能玩，随时随地 COD，使命在召唤！5V5射击实机",
  videos: Object.freeze([
    Object.freeze({ bvid: "BV1drWB6wEyr", aid: 117609609626997, title: "B站点开就能玩，随时随地 COD，使命在召唤！5V5射击实机" }),
    Object.freeze({ bvid: "BV1P5sb6XEJn", aid: 117641888925713, title: "浏览器就能玩的 COD 码头新图？24h 随时开一把！[bilibilitoy]" }),
  ]),
});

const NO_SOCIAL_WEAPONS = new Set(WEAPON_CATALOG.filter(w => !w.unlock.social).map(w => w.id));
const SOCIAL_WEAPONS = new Set(SOCIAL_LOCKED_WEAPONS.map(w => w.id));

const joinShorts = list => list.map(w => w.short).join(" / ");
const BASE_WEAPON_NOTE = `${FREE_BASE_WEAPONS.length} 把基础武器`;
const SOCIAL_ONLY_NAMES = joinShorts(SOCIAL_ONLY_WEAPONS);
const TWO_STEP_NAMES = joinShorts(TWO_STEP_WEAPONS);
const TWO_STEP_COUNT_LABEL = TWO_STEP_WEAPONS.length ? `${TWO_STEP_WEAPONS.length} 把新枪` : "";
const EXTENDED_SUMMARY = [SOCIAL_ONLY_NAMES, TWO_STEP_COUNT_LABEL].filter(Boolean).join(" / ");
const STEP1_REWARD_TEXT = [
  SOCIAL_ONLY_NAMES ? `直接解锁 ${SOCIAL_ONLY_NAMES}` : "",
  TWO_STEP_NAMES ? `开启 ${TWO_STEP_NAMES} 的第二步成长任务解锁资格` : "",
].filter(Boolean).join("，并");
const IDLE_MESSAGE = [
  "关注作者并为宣传视频点赞、投币、收藏",
  SOCIAL_ONLY_NAMES ? `可解锁 ${SOCIAL_ONLY_NAMES}` : "",
  TWO_STEP_COUNT_LABEL ? `并开启 ${TWO_STEP_COUNT_LABEL} 的成长解锁资格` : "",
].filter(Boolean).join("，") + "。";
const UNLOCKED_MESSAGE = [
  "关注与视频三连已核验",
  SOCIAL_ONLY_NAMES ? `${SOCIAL_ONLY_NAMES} 已解锁` : "",
  TWO_STEP_COUNT_LABEL ? `${TWO_STEP_COUNT_LABEL}已开启成长任务解锁` : "",
].filter(Boolean).join("，") + "。";

function campaignVideosOf(campaign) {
  if (Array.isArray(campaign?.videos) && campaign.videos.length) return campaign.videos;
  return [{ bvid: campaign.bvid, aid: campaign.aid }];
}

// A failed cloud sync can leave the same signed-in identity intact. Conversely
// the host can revoke a session without passing through "authorizing".
function verificationOwner(account) {
  if (!account.state.authenticated || account.state.status === "authorizing") return null;
  if ("onlineIdentityKey" in account) return account.onlineIdentityKey;
  return account.identityKey ?? account.state.uid ?? account;
}

// Grants come only from a fresh official SDK response in the current session.
// Saved booleans, clicked links and cloud loadouts never grant weapon access.
export class ToyWeaponAccess extends EventTarget {
  constructor(account, campaign = WEAPON_CAMPAIGN, { localDev = false } = {}) {
    super(); this.account = account; this.campaign = campaign; this.generation = 0; this._localDev = !!(localDev && !account?.isToy);
    this.state = this._localDev
      ? Object.freeze({ status: "unlocked", unlocked: true, following: true, liked: true, coined: true, favorited: true, author: true, message: `本地开发模式已放行关注三连校验${TWO_STEP_COUNT_LABEL ? `（${TWO_STEP_COUNT_LABEL}仍需成长解锁）` : ""}。` })
      : Object.freeze({ status: "idle", unlocked: false, message: IDLE_MESSAGE });
    if (this._localDev) return;
    this.owner = verificationOwner(account);
    account.addEventListener("change", () => {
      const status = account.state.status;
      const owner = verificationOwner(account);
      if (this.owner !== owner) {
        this.owner = owner;
        this.generation++; this.request = null;
        this.change({ status: "idle", unlocked: false, following: false, liked: false, coined: false, favorited: false, author: false,
          message: status === "authorizing" ? "正在切换 Toy 身份…" : owner ? IDLE_MESSAGE : "请重新同步 B站身份后校验解锁条件。" });
      }
      if (owner && status === "ready" && this.state.status === "idle") void this.check();
    });
    if (account.state.status === "ready") void this.check();
  }
  change(patch) { this.state = Object.freeze({ ...this.state, ...patch }); this.dispatchEvent(new Event("change")); }
  canUse(weapon) {
    return NO_SOCIAL_WEAPONS.has(weapon) || (SOCIAL_WEAPONS.has(weapon) && this.state.unlocked &&
      (this._localDev || this.owner === verificationOwner(this.account)));
  }
  check({ refresh = false } = {}) {
    if (this.request) return this.request;
    if (!refresh && !["idle", "login", "unavailable"].includes(this.state.status)) return Promise.resolve(this.state);
    if (!this.owner || this.owner !== verificationOwner(this.account) || !this.account.sdk) {
      this.change({ status: "login", unlocked: false, message: `请先在正式 B站 Toy 页面同步 B站身份，再校验解锁条件。${BASE_WEAPON_NOTE}可直接使用。` });
      return Promise.resolve(this.state);
    }
    const token = this.generation, sdk = this.account.sdk;
    const current = () => token === this.generation && this.owner === verificationOwner(this.account);
    const targets = campaignVideosOf(this.campaign);
    this.change({ status: "checking", message: "正在通过 Toy 校验关注与视频三连状态…" });
    const operation = (async () => {
      try {
        const supported = await Promise.all([sdk.isSupport("getAuthorRelation"), sdk.isSupport("getVideoUserActions")]);
        if (!current()) return this.state;
        if (supported.some(value => value !== true)) throw Error("unsupported");
        const [relation, videos] = await Promise.all([
          sdk.getAuthorRelation(),
          sdk.getVideoUserActions({ videos: targets.map(video => ({ bvid: video.bvid })) }),
        ]);
        if (!current()) return this.state;
        if (relation?.status !== "ok" || typeof relation.data?.isFollowing !== "boolean") throw Error(relation?.status || "unavailable");
        const author = relation.data.isAuthor === true;
        const validItems = ["ok", "partial"].includes(videos?.status)
          ? (videos.items ?? []).filter(item =>
              targets.some(target => item?.bvid === target.bvid && item?.aid === target.aid) &&
              item?.status === "ok" &&
              typeof item.liked === "boolean" &&
              Number.isInteger(item.coinCount) && item.coinCount >= 0 &&
              typeof item.favorited === "boolean"
            )
          : [];
        if (!author && !validItems.length) throw Error(videos?.status || "unavailable");
        const scoreOf = item => (item.liked ? 1 : 0) + (item.coinCount > 0 ? 1 : 0) + (item.favorited ? 1 : 0);
        const best = validItems.reduce((pick, item) => (!pick || scoreOf(item) > scoreOf(pick) ? item : pick), null);
        const following = relation.data.isFollowing;
        const liked = best?.liked === true, coined = (best?.coinCount ?? 0) > 0, favorited = best?.favorited === true;
        // Require a single bound campaign video to have all three actions (never mix across videos).
        // An SDK-verified creator cannot follow/coin their own video; allow the owner to test.
        const unlocked = author || (following && liked && coined && favorited);
        this.change({ status: unlocked ? "unlocked" : "locked", unlocked, following, liked, coined, favorited, author,
          message: author
            ? `Toy 已核验作者本人，已开启全部扩展武器资格${TWO_STEP_COUNT_LABEL ? "（新枪仍按成长任务解锁）" : ""}。`
            : unlocked
              ? UNLOCKED_MESSAGE
              : "完成下方条件后，返回点击「重新校验」。仅打开页面不会解锁。" });
      } catch (error) {
        if (!current()) return this.state;
        const status = String(error?.message || error?.type || "");
        this.change({ status: "unavailable", unlocked: false, message: status.includes("unsupported")
          ? `当前容器不支持互动状态校验，请在 B站 App 或桌面正式 Toy 页面重试。${BASE_WEAPON_NOTE}仍可使用。`
          : status.includes("denied")
            ? `未同意读取互动关系，请点击「重新校验」并在确认窗口中同意。${BASE_WEAPON_NOTE}仍可使用。`
            : `暂时无法核验互动状态，请确认已登录并稍后手动重试。${BASE_WEAPON_NOTE}仍可使用。` });
      }
      return this.state;
    })();
    this.request = operation;
    operation.finally(() => { if (this.request === operation) this.request = null; });
    return operation;
  }
  navigate(type) {
    const sdk = this.account.sdk;
    if (!sdk?.navigate) { this.change({ message: "请在 B站 Toy 页面打开作者或视频。" }); return Promise.resolve(false); }
    // Invoke immediately in the user's click turn; never perform social actions.
    let promise;
    try { promise = sdk.navigate({ type: type === "author" ? "space" : "video", id: type === "author" ? this.campaign.author : this.campaign.bvid }); }
    catch (error) { promise = Promise.reject(error); }
    return Promise.resolve(promise).then(() => true, () => { this.change({ message: "页面打开失败，请在 B站 App 内重试。" }); return false; });
  }
}

export function installWeaponGate({ access, engine, progression, challenges, authorize, router, publish = true }) {
  const { menus } = engine.ctx.hud;
  const activeRouter = router ?? createMenuRouter(menus);
  const page = pageShell({
    menus,
    id: "toy-unlock",
    title: "武器解锁",
    meta: `基础武器直接用${TWO_STEP_COUNT_LABEL ? " · 新枪需三连＋成长" : ""}`,
    backAct: "unlock-back",
    body: splitLayout({
      className: "toy-unlock-layout",
      left: [
        sectionHeader({ title: "扩展军械", meta: EXTENDED_SUMMARY }),
        el("h3", { text: "第一步：关注作者 ＋ 视频三连" }),
        el("p", { text: `关注本作品作者，并为《随时随地 COD》任意绑定宣传视频点赞、投币、收藏，即可${STEP1_REWARD_TEXT}。` }),
        el("p", { dataset: { unlockStatus: "" }, role: "status" }),
        navButton({ act: "unlock-author", label: "去关注作者", hint: "B站主页 ›" }),
        navButton({ act: "unlock-video", label: "打开宣传视频", hint: "点赞 · 投币 · 收藏 ›" }),
        navButton({ act: "unlock-check", label: "重新校验", hint: "完成后返回点击 ›", primary: true }),
        actionButton({ act: "unlock-login", label: "同步 B站身份" }),
      ],
      right: [
        sectionHeader({ title: "解锁条件", meta: "TOY 官方校验" }),
        el("div", { className: "toy-unlock-checks", dataset: { unlockChecks: "" } }),
        el("p", { text: "不替你自动关注、点赞或投币；请在 B站页面亲自完成。解锁适用于当前 B站账号，本次校验结果不会从其他账号继承。" }),
      ],
    }),
  });
  const render = () => {
    const state = access.state;
    page.querySelector("[data-unlock-status]").textContent = state.message;
    const list = page.querySelector("[data-unlock-checks]");
    list.replaceChildren();
    for (const [key, text] of [["following", "已关注作者"], ["liked", "宣传视频已点赞"], ["coined", "宣传视频已投币"], ["favorited", "宣传视频已收藏"]]) {
      list.append(el("p", {
        className: state[key] ? "complete" : "",
        text: `${state[key] ? "✓" : "○"} ${text}`,
      }));
    }
    page.querySelector('[data-act="unlock-check"]').disabled = state.status === "checking";
    if (menus.page === "gunsmith") menus._gsRender(false);
  };
  function open() {
    const returnTo = menus.page === "gunsmith" ? "gunsmith" : "main";
    activeRouter.go("toy-unlock", { returnTo });
    render();
    void access.check();
  }
  activeRouter.registerPage("toy-unlock", { element: page });
  activeRouter.registerActions({
    "unlock-back": () => menus.back(),
    "unlock-author": () => void access.navigate("author"),
    "unlock-video": () => void access.navigate("video"),
    "unlock-check": () => void access.check({ refresh: true }),
    "unlock-login": () => void authorize({ explicit: true }).then(() => access.check({ refresh: true })),
  });
  if (publish) globalThis.GHToyAccess = access;

  // Register social gate with the unified Gunsmith presenter when available,
  // avoiding stacked _gsRender / _gsEquip / arsenal.reset monkey-patches.
  const growthApi = challenges ?? globalThis.GHWeaponChallenges;
  if (typeof growthApi?.setSocialGate === "function") {
    growthApi.setSocialGate({ isUnlocked: weapon => access.canUse(weapon), onOpen: open });
  } else {
    const equip = menus._gsEquip;
    menus._gsEquip = function (...args) { if (!access.canUse(this.gs.w)) return open(); return equip.apply(this, args); };
    const renderGun = menus._gsRender;
    menus._gsRender = function (...args) {
      const result = renderGun.apply(this, args);
      const gsPage = this.pages.gunsmith;
      if (gsPage?.querySelectorAll) {
        for (const tab of gsPage.querySelectorAll("#gs-tabs .tab[data-w]")) {
          if (!access.canUse(tab.dataset?.w)) {
            tab.classList?.add?.("gh-wlocked");
            tab.dataset.badge = "三连";
            tab.dataset.badgeTone = "lock";
          }
        }
      }
      if (!access.canUse(this.gs.w)) {
        const button = gsPage.querySelector("#gs-equip");
        button.classList?.remove?.("gh-equip-locked");
        button.disabled = false;
        button.textContent = "关注 ＋ 三连解锁";
      }
      return result;
    };
    const arsenal = engine.ctx.arsenal, reset = arsenal.reset;
    arsenal.reset = function (primary, ...args) {
      if (!access.canUse(primary)) { primary = DEFAULT_PRIMARY_WEAPON; engine.ctx.settings.primary = DEFAULT_PRIMARY_WEAPON; }
      return reset.call(this, primary, ...args);
    };
  }

  const canEquipWeapon = weapon => growthApi?.canEquipWeapon?.(weapon) ?? access.canUse(weapon);
  progression.setWeaponPolicy(weapon => canEquipWeapon(weapon));
  access.addEventListener("change", () => { progression.refresh(); render(); });
  if (!canEquipWeapon(engine.ctx.settings.primary)) engine.ctx.settings.primary = DEFAULT_PRIMARY_WEAPON;
  if (menus.page === "main") menus._refreshMain();
  render();
  return { open };
}
