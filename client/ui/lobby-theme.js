// Modern Warfare II Hardcore Tactical Lobby Enhancer (V2).
// Desktop:
//   - Top command bar: concise brand lockup + utility nav (Mastery drawer, Ranks, Settings) + compact Operator Calling Card.
//   - Open 3D center stage with the selected operator and loadout.
//   - Bottom 3-card play dock: Featured Online Hero Card + Solo Training Card + Enlarged Armory Loadout Card (#loadcard).
// Mobile / Compact viewports:
//   - Preserves proven touch grids via CSS display:contents with zero missing buttons.

import { WEAPON_IDS } from "../weapon-catalog.js";
import { el } from "./primitives.js";

export const MAIN_CARD_META = Object.freeze({
  online: Object.freeze({
    tag: "ONLINE · 5V5",
    cta: "部署行动 ▸",
    art: new URL("../maps/previews/terminal.webp", import.meta.url).href,
    tone: "hero",
    subtitle: "快速加入 · 创建房间",
    live: true,
  }),
  training: Object.freeze({
    tag: "OFFLINE · TRAINING",
    cta: "选择战区 ▸",
    art: new URL("../maps/previews/hotel.webp", import.meta.url).href,
    tone: "mode",
    subtitle: "自由选图 · 人机战术演练",
  }),
  gunsmith: Object.freeze({
    tag: "ARMORY",
    tone: "tactical",
  }),
  difficulty: Object.freeze({
    tag: "BOT TIER",
    tone: "tactical",
  }),
  settings: Object.freeze({
    tag: "SYSTEM",
    tone: "utility",
  }),
  "toy-ranks": Object.freeze({
    tag: "LEADERBOARD",
    tone: "utility",
  }),
});

// CSS backgrounds on hidden controls otherwise start loading at reveal.
export function preloadLobbyCards(doc = document) {
  for (const { art } of Object.values(MAIN_CARD_META)) {
    if (!art) continue;
    const link = doc.createElement("link");
    link.rel = "preload";
    link.as = "image";
    link.fetchPriority = "low";
    link.href = art;
    doc.head.append(link);
  }
}

export function enhanceMainCard(button, doc = button?.ownerDocument ?? globalThis.document) {
  if (!button || button.dataset?.mwEnhanced === "1") return button;
  const act = button.dataset?.act ?? "";
  const meta = MAIN_CARD_META[act];
  button.dataset.mwEnhanced = "1";
  button.dataset.cardTone = meta?.tone ?? "utility";
  if (meta?.art) {
    button.classList?.add?.("has-art");
    button.prepend?.(el("span", {
      doc,
      className: "mw-card-art",
      attrs: { "aria-hidden": "true" },
      style: { backgroundImage: `url("${meta.art}")` },
    }));
  }
  if (meta?.tag) {
    const eyebrow = el("span", {
      doc,
      className: meta.live ? "mw-card-eyebrow is-live" : "mw-card-eyebrow",
      attrs: { "aria-hidden": "true" },
      text: meta.tag,
    });
    const titleEl = button.querySelector?.("b");
    if (titleEl && typeof button.insertBefore === "function") {
      button.insertBefore(eyebrow, titleEl);
    } else {
      button.prepend?.(eyebrow);
    }
  }
  if (meta?.subtitle) {
    const em = button.querySelector?.("em");
    if (em) em.textContent = meta.subtitle;
  }
  if (meta?.cta) {
    button.append?.(el("span", {
      doc,
      className: "mw-card-cta",
      attrs: { "aria-hidden": "true" },
      text: meta.cta,
    }));
  }
  return button;
}

export function installMWLobby({ menus, account, doc = globalThis.document } = {}) {
  const main = menus?.pages?.main;
  if (!main || main.dataset?.mwLobby === "1") return null;
  const ownerDoc = doc ?? main.ownerDocument ?? globalThis.document;
  main.dataset.mwLobby = "1";
  main.classList?.add?.("mw-lobby");

  // 1. Online and training catalogs can differ across deployments.
  const kicker = main.querySelector?.(".lockup .kicker");
  if (kicker) kicker.textContent = "TACTICAL OPS · 60HZ LIVE";
  const modeLine = main.querySelector?.(".lockup .mode");
  if (modeLine) modeLine.textContent = "团队死斗 · 热点争夺 · 单人训练";

  // 2. Build desktop Top Utility Nav (Mastery drawer, optional Toy Ranks, Settings)
  const lockup = main.querySelector?.(".lockup");
  const mastery = main.querySelector?.("#mastery");
  let masteryShell = null;
  let masteryToggle = null;
  let setMasteryOpen = () => {};

  const topNav = el("nav", {
    doc: ownerDoc,
    className: "mw-top-nav",
    attrs: { "aria-label": "快捷导航" },
  });

  if (mastery && !main.querySelector?.(".mw-mastery-shell")) {
    masteryShell = el("div", { doc: ownerDoc, className: "mw-mastery-shell" });
    const count = WEAPON_IDS.length;
    const arrow = el("span", { doc: ownerDoc, className: "mw-nav-pill-arrow", text: "▾" });
    masteryToggle = el("button", {
      doc: ownerDoc,
      type: "button",
      className: "mw-top-btn",
      attrs: { "aria-expanded": "false", "aria-controls": "mastery" },
    },
      el("span", { doc: ownerDoc, text: `武器精通 · ${count} 枪` }),
      arrow,
    );
    mastery.parentNode?.insertBefore?.(masteryShell, mastery);
    masteryShell.append(mastery);

    setMasteryOpen = open => {
      const next = Boolean(open);
      masteryShell.classList?.toggle?.("is-open", next);
      masteryToggle.classList?.toggle?.("is-active", next);
      masteryToggle.setAttribute?.("aria-expanded", String(next));
      arrow.textContent = next ? "▴" : "▾";
    };
    masteryToggle.addEventListener?.("click", event => {
      event?.stopPropagation?.();
      setMasteryOpen(!masteryShell.classList?.contains?.("is-open"));
    });
    mastery.addEventListener?.("click", event => {
      if (event?.target?.closest?.(".ms")) setMasteryOpen(false);
    });
    main.addEventListener?.("click", event => {
      if (!masteryShell.classList?.contains?.("is-open")) return;
      if (masteryShell.contains?.(event.target) || masteryToggle.contains?.(event.target)) return;
      setMasteryOpen(false);
    });
    topNav.append(masteryToggle);
  }

  const hasRanks = Boolean(account?.isToy || main.querySelector?.('.vnav [data-act="toy-ranks"]'));
  if (hasRanks) {
    topNav.append(el("button", {
      doc: ownerDoc,
      type: "button",
      className: "mw-top-btn",
      dataset: { act: "toy-ranks" },
      text: "排行榜",
      on: { click: () => { setMasteryOpen(false); menus._act?.("toy-ranks"); } },
    }));
  }
  topNav.append(el("button", {
    doc: ownerDoc,
    type: "button",
    className: "mw-top-btn",
    dataset: { act: "settings" },
    text: "系统设置",
    on: { click: () => { setMasteryOpen(false); menus._act?.("settings"); } },
  }));

  if (lockup && !main.querySelector?.(".mw-top-header")) {
    const header = el("div", { doc: ownerDoc, className: "mw-top-header" });
    lockup.parentNode?.insertBefore?.(header, lockup);
    header.append(lockup, topNav);
  }

  // 3. Group bottom .vnav + enlarged Armory #loadcard into a 3-card horizontal dock
  const vnav = main.querySelector?.(".vnav");
  const loadcard = main.querySelector?.("#loadcard");
  if (vnav && loadcard && !main.querySelector?.(".mw-dock")) {
    const dock = el("div", { doc: ownerDoc, className: "mw-dock" });
    vnav.parentNode?.insertBefore?.(dock, vnav);
    dock.append(vnav, loadcard);
  }

  if (vnav) {
    for (const button of vnav.querySelectorAll?.(".nv") ?? []) {
      enhanceMainCard(button, ownerDoc);
    }
  }

  // Upgrade #loadcard into a full keyboard-navigable Armory showcase card
  if (loadcard && loadcard.dataset?.mwEnhanced !== "1") {
    loadcard.dataset.mwEnhanced = "1";
    loadcard.tabIndex = 0;
    loadcard.setAttribute?.("role", "button");
    loadcard.setAttribute?.("aria-label", "军械库与枪匠改装");
    loadcard.append?.(el("span", {
      doc: ownerDoc,
      className: "mw-card-cta",
      attrs: { "aria-hidden": "true" },
      text: "枪匠改装 ▸",
    }));
    loadcard.addEventListener?.("keydown", event => {
      if (event.code === "Enter" || event.code === "Space") {
        event.preventDefault?.();
        menus._act?.("gunsmith");
      }
    });
  }

  // 4. Desktop horizontal ←/→ navigation across the 3 active bottom cards (Online, Training, Armory #loadcard)
  if (typeof menus._key === "function" && !menus._mwKeyBound) {
    menus._mwKeyBound = true;
    const prevKey = menus._key;
    menus._key = function (event) {
      const compact = ownerDoc?.body?.classList?.contains?.("compact-menu");
      if (
        this.page === "main" && !compact &&
        !event.altKey && !event.metaKey && !event.ctrlKey &&
        ["ArrowLeft", "ArrowRight", "KeyA", "KeyD"].includes(event.code)
      ) {
        const dockCards = [];
        for (const btn of vnav?.querySelectorAll?.(".nv:not([hidden]):not(:disabled)") ?? []) {
          if (["online", "training"].includes(btn.dataset?.act)) dockCards.push(btn);
        }
        if (loadcard && !loadcard.hidden) dockCards.push(loadcard);
        if (dockCards.length > 0) {
          const active = ownerDoc?.activeElement;
          const idx = dockCards.indexOf(active);
          const delta = (event.code === "ArrowRight" || event.code === "KeyD") ? 1 : -1;
          const next = idx < 0
            ? (delta > 0 ? 0 : dockCards.length - 1)
            : (idx + delta + dockCards.length) % dockCards.length;
          dockCards[next].focus?.({ preventScroll: true });
          this.cb?.sound?.("hover");
          event.preventDefault?.();
          return;
        }
      }
      return prevKey.call(this, event);
    };
  }

  // 5. Clean conflict-free desktop legend (remove duplicate ← → adjust hint)
  const legend = main.querySelector?.(".legend");
  if (legend && legend.children?.length >= 1) {
    const first = legend.children[0];
    const kbds = first?.querySelectorAll?.("kbd");
    if (kbds?.length === 2) {
      kbds[0].textContent = "←";
      kbds[1].textContent = "→";
    }
    if (legend.children.length >= 3) {
      legend.children[2].classList?.add?.("mw-legend-adjust");
    }
  }

  return { setMasteryOpen, masteryShell, masteryToggle, topNav };
}
