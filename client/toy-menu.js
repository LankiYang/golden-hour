import {
  STANDARD_LEGEND, actionButton, el, navButton, pageShell, sectionHeader, splitLayout,
} from "./ui/primitives.js";
import { createMenuRouter } from "./ui/menu-router.js";

// Extend the native menu controller via shared UI primitives and the unified router.
export function installToyMenus({ account, engine, progression, access, localDev = false, router }) {
  const { ctx } = engine;
  const menus = ctx.hud.menus;
  const activeRouter = router ?? createMenuRouter(menus);
  let attempted = false, authorization = null, rankBusy = false;

  const profile = el("div", { className: "toy-profile" },
    el("span", { dataset: { toySaveState: "" }, role: "status", text: "本地试玩" }),
    actionButton({ act: "toy-profile-action", label: "同步 B站身份" }),
  );
  const career = el("div", { className: "toy-career" });
  const main = menus.pages.main;
  main.append(career);
  career.append(main.querySelector("#pcard"), main.querySelector("#mastery"));

  // Standalone fallback when configureMenuSlots has not already placed toy-ranks buttons.
  if (account.isToy) {
    for (const name of ["main", "pause"]) {
      const vnav = menus.pages[name]?.querySelector(".vnav");
      if (vnav && !vnav.querySelector('[data-act="toy-ranks"]')) {
        vnav.append(navButton({ act: "toy-ranks", label: "击杀排行榜", hint: "Toy · 跨局累计 ›" }));
      }
    }
  }

  const statItem = (label, key) => el("span", null, label, el("strong", { dataset: { [key]: "" }, text: "0" }));
  const page = pageShell({
    menus,
    id: "toy-ranks",
    title: "累计击杀排行榜",
    backAct: "toy-back",
    legend: STANDARD_LEGEND,
    body: splitLayout({
      className: "toy-rank-layout",
      left: [
        sectionHeader({ title: "TOY 干员档案", meta: "个人云存档" }),
        el("h3", { dataset: { toyName: "" }, text: "匿名干员" }),
        el("p", { dataset: { toySummary: "" }, text: "匿名试玩 · 不计入排行榜" }),
        el("div", { className: "toy-kill-stats" },
          statItem("累计击杀", "toyTotal"),
          statItem("联机", "toyOnline"),
          statItem("单人训练", "toyTraining"),
        ),
        el("p", { id: "toy-account-status", role: "status" }),
        navButton({ act: "toy-authorize", label: "同步 B站身份", hint: "自动使用 SDK 昵称" }),
        navButton({ act: "toy-sync", label: "同步成绩", hint: "云档 · 排行榜" }),
        navButton({ act: "toy-import-progress", label: "导入这台设备的旧进度", hint: "合并到当前 B站账号 · 不重复累加", hidden: true }),
        el("p", { text: "等级、总经验、场次、胜场、击杀、各枪精通和枪匠配置共用成长云档。旧本地进度尚未绑定账号，可在这里选择导入。" }),
        el("p", { text: "匿名试玩的击杀不计榜、不回填。登录后，单人与联机共享累计击杀榜；云档与榜单只在结算、离开或页面隐藏等节点同步。" }),
      ],
      right: [
        sectionHeader({
          title: "总榜 · 按累计击杀排序",
          className: "online-hall-heading",
          action: actionButton({ act: "toy-refresh", label: "刷新榜单" }),
        }),
        el("p", { id: "toy-my-rank", text: "授权后可查看自己的排名。" }),
        el("p", { id: "toy-rank-status", role: "status", text: "进入时读取一次，之后可手动刷新。" }),
        el("table", { className: "toy-rank-table" },
          el("thead", null, el("tr", null,
            el("th", { attrs: { scope: "col" }, text: "名次" }),
            el("th", { attrs: { scope: "col" }, text: "干员" }),
            el("th", { attrs: { scope: "col" }, text: "累计击杀" }),
          )),
          el("tbody", { id: "toy-rank-list" }),
        ),
      ],
    }),
  });
  const setText = (selector, value) => {
    for (const element of menus.root.querySelectorAll(selector)) element.textContent = value;
  };
  function render() {
    const state = account.state;
    const name = account.playerName;
    engine.player.name = name;
    setText("[data-toy-name]", name);
    setText("[data-toy-summary]", state.authenticated ? `Toy 身份 · 累计 ${state.total} 击杀` : localDev ? "本地开发模式 · 免登录试玩" : "未登录 · 可直接单人训练");
    for (const mode of ["total", "online", "training"]) setText(`[data-toy-${mode}]`, String(state[mode] || 0));
    setText("#toy-account-status", localDev ? "本地开发模式，可直接进入单人训练或本地联机测试。" : state.message || (state.authenticated ? "已读取 Toy 身份。" : "单人训练无需登录，联机对战需授权 B站身份。"));
    for (const button of menus.root.querySelectorAll('[data-act="toy-authorize"]')) button.disabled = authorization !== null || engine.active;
    for (const button of menus.root.querySelectorAll('[data-act="toy-sync"]')) button.disabled = !state.authenticated || state.sync === "syncing";
    setText("#pcard .pc-k", (account.isToy ? "TOY 干员 · " : localDev ? "本地测试 · " : "干员档案 · ") + name);
    const card = menus.pages.main.querySelector("#pcard");
    if (card && profile.parentNode !== card) card.append(profile);
    const labels = { loading: "正在恢复云档…", pending: "成长进度待同步", synced: "成长云档已同步", readonly: "当前环境只读", error: "云档同步失败" };
    setText("[data-toy-save-state]", state.missingContext ? "作者预览 · 仅本地存档" :
      !state.authenticated && state.status === "error" && !state.loginRequired ? "身份未确认 · 云档未同步" :
      state.authenticated ? (state.sync === "error" ? "云档同步失败，请重试" : labels[state.progressSync] || "正在读取成长云档…") : localDev ? "本地开发 · 免登录试玩" : "未登录 · 云档未同步");
    const button = profile.querySelector("button");
    button.hidden = !account.isToy;
    button.textContent = state.authenticated && state.status === "error" ? "重新读取" : state.authenticated ? "同步云档" : "同步 B站身份";
    button.disabled = authorization !== null || state.sync === "syncing" || engine.active;
    page.querySelector('[data-act="toy-import-progress"]').hidden = !state.authenticated || state.status !== "ready" || !progression?.hasLegacy;
  }
  function authorize({ explicit = false } = {}) {
    if (!account.isToy || engine.active) return Promise.resolve(account.state);
    if (authorization) return authorization;
    if (account.onlineIdentityKey && account.state.status === "ready") return Promise.resolve(account.state);
    if (!explicit && (attempted || account.state.authenticated)) return Promise.resolve(account.state);
    attempted = true;
    authorization = (async () => {
      await account.prepare();
      const result = await account.authorize();
      await access?.check();
      return result;
    })().finally(() => {
      authorization = null;
      render();
    });
    render();
    return authorization;
  }
  async function ranks(refresh = false) {
    if (rankBusy) return;
    rankBusy = true;
    const status = page.querySelector("#toy-rank-status");
    status.textContent = "正在读取 Toy 排行榜…";
    page.querySelector('[data-act="toy-refresh"]').disabled = true;
    try {
      const result = await account.ranks({ refresh });
      const body = page.querySelector("#toy-rank-list");
      body.replaceChildren();
      for (const item of result.list) {
        const row = el("tr", null, [item.rank, item.nickname, item.score].map(value => el("td", { text: String(value) })));
        body.append(row);
      }
      status.textContent = result.list.length ? "前 20 名 · 结算同步后可手动刷新。" : "暂时无人上榜。授权并完成击杀后，结算时上传。";
      page.querySelector("#toy-my-rank").textContent = result.mine
        ? result.mine.ranked ? `我的排名：第 ${result.mine.rank} 名 · ${result.mine.score} 击杀` : "你尚未上榜。"
        : "匿名可查看总榜，授权后可查看自己的排名。";
    } catch (error) {
      status.textContent = error.message || "排行榜暂时不可用，请稍后手动刷新。";
    } finally {
      rankBusy = false;
      page.querySelector('[data-act="toy-refresh"]').disabled = false;
    }
  }
  activeRouter.registerPage("toy-ranks", { element: page });
  activeRouter.registerActions({
    "toy-profile-action": () => void (account.state.authenticated ? account.retrySync() : authorize({ explicit: true })),
    "toy-import-progress": () => void progression?.importLegacy().then(render),
    "toy-authorize": {
      sound: "click",
      run: () => void authorize({ explicit: true }).then(() => menus.page === "toy-ranks" && ranks(true)),
    },
    "toy-ranks": () => {
      if (!account.isToy) return;
      menus.cb?.sound?.("click");
      const returnTo = ["pause", "end"].includes(menus.page) ? menus.page : "main";
      activeRouter.go("toy-ranks", { returnTo });
      void ranks();
    },
    "toy-back": () => menus.back(),
    "toy-refresh": () => void ranks(true),
    "toy-sync": () => void account.retrySync().then(render),
  });
  const originalRefresh = menus._refreshMain;
  menus._refreshMain = function (...args) {
    const result = originalRefresh.apply(this, args);
    render();
    return result;
  };
  account.addEventListener("change", render);
  void account.prepare().then(render);
  render();
  return { authorize, render };
}
