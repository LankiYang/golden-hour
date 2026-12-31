import { classicTraining } from "./training-modes.js";
import { MapPicker } from "./maps/map-picker.js";
import { loadTrainingCatalog, teamTraining } from "./maps/training-catalog.js";
import { el, navButton, pageShell, stackLayout } from "./ui/primitives.js";

export function createTrainingPicker({
  router, fallbackMap, getDifficulty, difficultyLabel, onStart, onBack, loadCatalog = loadTrainingCatalog,
}) {
  const { menus } = router;
  const page = pageShell({
    menus,
    id: "training",
    title: "单人训练",
    meta: "离线 · 单人作战",
    backAct: "training-back",
    legend: [
      { keys: ["↑", "↓"], label: "导航" },
      { keys: ["←", "→"], label: "选择地图" },
      { keys: ["ENTER"], label: "确认" },
      { keys: ["ESC"], label: "返回" },
    ],
    body: stackLayout({
      className: "training-layout",
      children: [
        el("h3", { className: "sech", id: "training-map-heading", text: "选择地图" }),
        el("div", { id: "training-map", className: "map-grid", role: "radiogroup", "aria-labelledby": "training-map-heading" }),
        el("p", { className: "map-notice", id: "training-status", role: "status" }),
        el("div", { className: "training-actions" },
          el("div", { id: "training-mode", className: "mw-training-diff", hidden: true },
            el("span", { className: "mw-seg-label", text: "作战模式" }),
            el("div", { id: "training-mode-tabs", className: "mw-seg-group", role: "radiogroup", "aria-label": "作战模式" })),
          el("div", { className: "mw-training-diff" },
            el("span", { id: "training-difficulty", className: "mw-seg-label", text: "人机难度" }),
            el("div", { id: "training-difficulty-tabs", className: "mw-seg-group", role: "radiogroup", "aria-label": "人机难度" }),
          ),
          navButton({ id: "training-start", act: "training-start", label: "开始训练", hint: "部署演练 ▸", primary: true }),
        ),
      ],
    }),
  });
  const maps = new MapPicker(page.querySelector("#training-map"), "training-map");
  const notice = page.querySelector("#training-status");
  const startButton = page.querySelector("#training-start");
  const modeGroup = page.querySelector("#training-mode");
  const modeTabs = page.querySelector("#training-mode-tabs");
  const difficultyTitle = page.querySelector("#training-difficulty");
  const difficultyTabs = page.querySelector("#training-difficulty-tabs");
  let catalogPromise, mode, coopTier = "normal";

  function tab(text, active, choose) {
    return el("button", {
      type: "button", role: "radio", text, disabled: maps.disabled, "aria-checked": String(active),
      className: active ? "mw-seg-btn is-active" : "mw-seg-btn",
      on: { click() {
        if (maps.disabled) return;
        choose();
        render();
      } },
    });
  }

  function render() {
    const profile = maps.selected?.training;
    if (!profile) return;
    const modes = profile.classic ? [...profile.modes, classicTraining] : profile.modes;
    mode = modes.find(item => item.id === mode?.id) ?? modes[0];
    modeGroup.hidden = !modes.length;
    modeTabs.replaceChildren(...modes.map(item =>
      tab(item.name, item === mode, () => { mode = item; })));

    // Cooperative tiers are local to this picker. Team matches use the native menu setting.
    if (profile.cooperative && !profile.difficulties.includes(coopTier)) coopTier = profile.defaultDifficulty;
    const current = profile.cooperative ? coopTier : getDifficulty() || teamTraining.defaultDifficulty;
    difficultyTitle.textContent = profile.difficultyLabel + " · " + difficultyLabel(current);
    difficultyTabs.replaceChildren(...profile.difficulties.map(id =>
      tab(difficultyLabel(id), id === current, () => {
        if (profile.cooperative) { coopTier = id; return; }
        const order = teamTraining.difficulties;
        const delta = order.indexOf(id) - Math.max(0, order.indexOf(current));
        if (delta !== 0) router.act("difficulty", delta);
      })));
  }

  function setDisabled(disabled) {
    maps.setDisabled(disabled);
    startButton.disabled = disabled;
    render();
  }

  function status(message) { notice.textContent = message; }
  function focus() { if (menus.page === "training") maps.focus(); }

  function open() {
    router.go("training");
    if (catalogPromise) {
      render();
      return catalogPromise;
    }
    setDisabled(true);
    status("正在读取地图…");
    catalogPromise = loadCatalog().then(result => {
      mode = null;
      maps.setMaps(result.maps, result.defaultMap);
      status("");
    }).catch(() => {
      catalogPromise = null;
      // A renderer without an embedded map cannot invent a playable
      // classic map when the local catalog is incomplete.
      if (!fallbackMap) {
        status('地图列表加载失败，返回后可重试。');
        return;
      }
      const fallback = { ...fallbackMap, training: { ...teamTraining, modes: [classicTraining] } };
      maps.setMaps([fallback], fallback.id);
      status(`地图列表加载失败，仅可在${fallback.name}进行经典训练。返回后可重试。`);
    }).finally(() => {
      setDisabled(!maps.selected);
      focus();
    });
    return catalogPromise;
  }

  function move(focused, delta) {
    if (!maps.move(focused, delta)) return false;
    render();
    return true;
  }

  function start() {
    const map = maps.selected;
    if (maps.disabled || !map || !mode) return;
    const difficulty = map.training.cooperative ? coopTier : getDifficulty() || map.training.defaultDifficulty;
    // Deployment must request pointer lock in the original user gesture.
    return onStart({ map, mode, difficulty });
  }

  router.registerPage("training", { element: page, onEnter: focus, onBack });
  router.registerHorizontal("training", move);
  router.registerPrefix(maps.action + ":", id => {
    if (!maps.select(id)) return;
    menus.cb?.sound?.("click");
    render();
  });
  router.registerActions({
    "training-back": router.back,
    "training-start": start,
  }, { sound: "click" });

  return { open, move, start, status, focus, setDisabled };
}
