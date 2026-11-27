export function installLobbyMenu(menus, { multiplayerEnabled }) {
  const main = menus.pages.main;
  const nav = main.querySelector(".vnav");
  const online = nav.querySelector('[data-act="deploy"]');
  online.dataset.act = "online";
  online.querySelector("b").textContent = "联机对战";
  nav.setAttribute("aria-label", "大厅");
  main.querySelectorAll(".lockup :is(.kicker, .mode), .ver").forEach(node => node.remove());
  menus.pages.pause.querySelector(".lockup .kicker").remove();
  main.querySelector("h1").setAttribute("aria-label", "Golden Hour");
  main.querySelector(".legend").innerHTML = "<span><kbd>↑</kbd><kbd>↓</kbd> 移动</span><span><kbd>Enter</kbd> 确认</span>";

  const graphicsHelp = menus.pages.settings.querySelector('[data-tab="graphics"] .st-side');
  const help = document.createElement("details");
  help.className = "settings-help";
  help.innerHTML = "<summary data-nav>画面选项说明</summary>";
  graphicsHelp.replaceWith(help);
  help.append(graphicsHelp);

  const difficulty = nav.querySelector('[data-act="difficulty"]');
  const training = document.createElement("div");
  training.className = "lobby-training";
  training.innerHTML = `
    <button type="button" class="nv ${multiplayerEnabled ? "" : "primary"}" data-nav data-act="deploy">
      <b>单人训练</b><em>离线人机</em>
    </button>
    <div class="lobby-difficulty" role="group" aria-label="人机难度">
      <span class="lobby-difficulty-label">难度</span>
      <button type="button" data-nav data-act="difficulty" aria-label="降低人机难度"></button>
      <span class="lobby-difficulty-value" role="status"></span>
      <button type="button" data-nav data-act="difficulty" aria-label="提高人机难度"></button>
    </div>`;
  const arrows = difficulty.querySelectorAll(".arr");
  training.querySelectorAll('[data-act="difficulty"]').forEach((button, index) => {
    button.className = "arr";
    button.dataset.d = arrows[index].dataset.d;
    button.append(...arrows[index].childNodes);
  });
  training.querySelector(".lobby-difficulty-value").append(difficulty.querySelector("#diffv"));
  difficulty.remove();
  online.after(training);
  if (!multiplayerEnabled) online.remove();

  const loadout = main.querySelector("#loadcard");
  const gunsmith = nav.querySelector('[data-act="gunsmith"]');
  gunsmith.classList.add("lobby-gunsmith");
  gunsmith.querySelector("b").textContent = "枪匠";
  const weapon = document.createElement("span");
  weapon.className = "lobby-weapon";
  weapon.append(loadout.querySelector("#lc-img"), loadout.querySelector("#lc-n"));
  gunsmith.querySelector("em").replaceWith(weapon);
  // The native controller still updates these fields when the equipped weapon changes.
  loadout.hidden = true;
  nav.querySelector('[data-act="settings"] em').remove();
  nav.insertAdjacentHTML("beforeend", '<button type="button" class="nv" data-nav data-act="career"><b>干员档案</b></button>');

  const career = menus._page("career", `
    <header class="topbar">
      <button type="button" class="backb" data-nav data-act="career-back">返回</button>
      <h2>干员档案</h2>
    </header>
    <div class="career-content"></div>`);
  career.querySelector(".career-content").append(main.querySelector("#pcard"), main.querySelector("#mastery"));

  function enableMasteryButtons() {
    for (const row of career.querySelectorAll(".ms:not(button)")) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = row.className;
      button.dataset.nav = "";
      button.dataset.w = row.dataset.w;
      button.append(...row.childNodes);
      row.replaceWith(button);
    }
  }
  enableMasteryButtons();
  const refresh = menus._refreshMain;
  menus._refreshMain = function (...args) {
    const focusedWeapon = document.activeElement?.closest("#mastery [data-w]")?.dataset.w;
    const result = refresh.apply(this, args);
    enableMasteryButtons();
    if (focusedWeapon) career.querySelector(`[data-w="${focusedWeapon}"]`)?.focus({ preventScroll: true });
    return result;
  };

  let archiveWeapon = null;
  const go = menus.go;
  menus.go = function (name, force) {
    go.call(this, name, force);
    if (name === "career") {
      const target = [...career.querySelectorAll("[data-w]")].find(button => button.dataset.w === archiveWeapon);
      (target || career.querySelector(".backb")).focus();
    }
    if (name !== "gunsmith") archiveWeapon = null;
  };
  const back = menus.back;
  menus.back = function () {
    if (this.page === "career") {
      this.go("main");
      nav.querySelector('[data-act="career"]').focus();
      return;
    }
    if (this.page === "gunsmith" && this.gs.mode !== "camo" && archiveWeapon) {
      this.go("career");
      return;
    }
    return back.call(this);
  };
  const act = menus._act;
  menus._act = function (action, direction) {
    if (action === "career") return this.go("career");
    if (action === "career-back") return this.back();
    return act.call(this, action, direction);
  };
  career.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (button?.dataset.w) {
      archiveWeapon = button.dataset.w;
      menus.gs.w = archiveWeapon;
      menus.go("gunsmith");
    } else if (button?.dataset.act) {
      menus._act(button.dataset.act);
    }
  });
  menus.root.addEventListener("focusin", ({ target }) => {
    if (target.matches(".page.on :focus-visible")) target.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  if (menus.page === "main") nav.querySelector(".nv.primary:not([hidden])").focus();
  return career;
}
