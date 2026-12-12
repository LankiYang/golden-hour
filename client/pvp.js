import { requestFullscreenElement } from "./screen-orientation.js";
import { installMenuScore } from "./menu-score.js";
import { Connection } from "./net.js";
import { Engine } from "./engine.js";
import { setTeamPerspective } from './allegiance.js';
import { installMenuPages } from './menu-layout.js';
import { loadApiConfig } from "./api-config.js";
import { RoomDirectory, joinHello } from "./lobby.js";
import { loadCatalog, loadMapData } from "./catalog.js";
import { filterClientCatalog, mapSceneAdapter, modeAdapter } from "./content-adapters.js";
import { RoomContent } from './room-content.js';
import { MatchLoading } from './match-loading.js';
import { MapPicker } from './maps/map-picker.js';
import { loadTrainingCatalog, loadTrainingMap } from './maps/training-catalog.js';
import { prepareTrainingWorld } from './maps/training-world.js';
import { ToyAccount } from "./toy-account.js";
import { autoAuthorizeToyIdentity, isLocalDevSession, requireToyIdentity, showBilibiliLoginPrompt } from "./toy-play-auth.js";
import { OnlineKills } from "./online-kills.js";
import { MatchReportGate } from "./online-results.js";
import { installToyMenus } from "./toy-menu.js";
import { installTrainingKills } from "./training-kills.js";
import { installTouchSettings } from "./touch-settings.js";
import { installInputSettings } from "./input-settings.js";
import { installNativeProgress } from "./native-progress.js";
import { installWeaponChallenges } from "./rpk-challenges.js";
import { ToyWeaponAccess, installWeaponGate } from "./toy-weapons.js";
import { DEFAULT_PRIMARY_WEAPON, WEAPON_DISPLAY_NAMES } from "./weapon-catalog.js";
import {
  STANDARD_LEGEND, actionButton, el, fieldRow, navButton, pageShell,
  sectionHeader, selectControl, splitLayout, stackLayout,
} from "./ui/primitives.js";
import { createMenuRouter } from "./ui/menu-router.js";
import { configureMenuSlots } from "./ui/menu-slots.js";
import { installMWLobby } from "./ui/lobby-theme.js";

const net = new Connection();
const engine = new Engine(net);
const account = new ToyAccount();
const localDev = isLocalDevSession({ account });
const onlineKills = new OnlineKills(account);
const reportGate = new MatchReportGate();
const query = new URLSearchParams(location.search);
const multiplayerEnabled = document.documentElement.dataset.apiOrigin !== "";
let lastRosterAt = 0;
let joinGeneration = 0;
let room = null,
  busy = false,
  identityAuthBusy = false;
let roomGeometryReady = false,
  latestSnapshot = null,
  roomSetupPromise = null,
  resolveRoomSetup = null,
  rejectRoomSetup = null;
const mapDataCache = new Map();
let clientCatalog = null;
let activeRoomAdapters = null;
const roomContent = new RoomContent();
await engine.ready();
const { ctx } = engine;
installMenuScore(ctx.audio);
// Shared by training and online physics: keep ejected cases, silence their
// floor impacts/bounces before they allocate any Web Audio voices.
ctx.audio.casing = () => {};
// Read-only diagnostics consumed by the local graphics settings report.
engine.debug.network = net.metrics;
const menus = ctx.hud.menus;
const router = createMenuRouter(menus);
let trainingRequest = null, activeTraining = null;
const matchLoading = new MatchLoading({ cancel: () => void leave() });
installTouchSettings({ menus, controls: globalThis.GHTouch, router });
installInputSettings({ menus, devices: globalThis.GHInput, controls: globalThis.GHTouch });
const $ = (id) => document.getElementById(id);
const visible = (id, value) => {
  $(id).hidden = !value;
};
const label = (id, value) => {
  $(id).textContent = value;
};
const inMatch = () => room && ["live", "countdown"].includes(room.phase);
const current = () => room?.players.find((p) => p.id === net.id);
const difficultyLabel = (value) => ({ recruit: "新兵", regular: "普通", normal: "普通", hardened: "强化", veteran: "老兵" }[value] || "普通");

function getMapData(id, version) {
  const key = `${id}@${version}`;
  if (!mapDataCache.has(key)) {
    const request = loadMapData(document.documentElement.dataset.apiOrigin, location.href, id, version)
      .then((data) => {
        while (mapDataCache.size >= 4) mapDataCache.delete(mapDataCache.keys().next().value);
        mapDataCache.set(key, Promise.resolve(data));
        return data;
      })
      .catch((error) => {
        mapDataCache.delete(key);
        throw error;
      });
    mapDataCache.set(key, request);
  }
  return mapDataCache.get(key);
}

// Declaratively configure main & pause menu navigation slots and desktop rails.
const menuSlots = configureMenuSlots(menus, {
  main: [
    { key: "online", native: "deploy", act: "online", label: "联机对战", primary: true, visible: multiplayerEnabled },
    { key: "training", act: "training", label: "单人训练", hint: "离线 · 人机作战", primary: !multiplayerEnabled },
    { native: "gunsmith" },
    { native: "difficulty" },
    { native: "settings" },
    { key: "ranks", act: "toy-ranks", label: "击杀排行榜", hint: "Toy · 跨局累计 ›", visible: account.isToy },
  ],
  pause: [
    { native: "resume" },
    { key: "fullscreenResume", act: "fullscreen-resume", label: "全屏并继续", hint: "锁定鼠标 ›" },
    { native: "gunsmith" },
    { native: "settings" },
    { key: "online", act: "online", label: "查看房间", hint: "编队 · 当前对局", hidden: true },
    { key: "drag", act: "online-drag", label: "拖动瞄准", hint: "当前窗口的备用操作", hidden: true },
    { key: "ranks", act: "toy-ranks", label: "击杀排行榜", hint: "Toy · 跨局累计 ›", visible: account.isToy },
    { native: "quit" },
  ],
});
const training = menuSlots.main.training;
const roomButton = menuSlots.pause.online;
const dragButton = menuSlots.pause.drag;
const fullscreenResume = menuSlots.pause.fullscreenResume;
function syncFullscreenResume() {
  fullscreenResume.hidden = globalThis.GHInput?.effective !== "keyboard" ||
    !!(document.fullscreenElement || document.webkitFullscreenElement) ||
    document.fullscreenEnabled === false ||
    !(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
}
syncFullscreenResume();
document.addEventListener("fullscreenchange", syncFullscreenResume);
document.addEventListener("webkitfullscreenchange", syncFullscreenResume);
globalThis.GHInput?.addEventListener("change", syncFullscreenResume);

const page = pageShell({
  menus,
  id: "online",
  title: "联机作战",
  meta: "暮色酒店 · 团队死斗 · 先到 40 分",
  metaClass: "online-mode",
  backAct: "online-back",
  legend: STANDARD_LEGEND,
  body: splitLayout({
    className: "online-layout",
    leftClass: "online-commands",
    rightClass: "online-squad",
    leftTag: "div",
    rightTag: "div",
    header: el("div", { className: "map-briefing", id: "online-maps" },
      el("h3", { className: "sech", id: "online-map-heading", text: "选择地图" }),
      el("div", { id: "online-map", className: "map-grid", role: "radiogroup", "aria-labelledby": "online-map-heading" }),
      el("p", { className: "map-notice", id: "online-map-status", role: "status", text: "正在读取可用地图…" }),
    ),
    left: [
      sectionHeader({ title: "公共房间大厅", titleId: "online-section", meta: "房间规则", metaId: "online-members" }),
      el("div", { id: "online-connect" },
        fieldRow({
          label: "干员呼号",
          control: el("strong", { id: "online-name", dataset: { toyName: "" }, text: "匿名干员" }),
        }),
        el("div", { className: "mw-seg-field" },
          el("span", { className: "mw-seg-label", text: "作战模式" }),
          el("div", { id: "online-mode-tabs", className: "mw-seg-group", role: "radiogroup", "aria-label": "选择模式" }),
          selectControl({
            id: "online-mode-select",
            ariaLabel: "选择模式",
            options: [{ value: "tdm", label: "团队死斗" }],
          }),
        ),
        el("div", { id: "online-coop-difficulty", className: "mw-seg-field", hidden: true },
          el("span", { className: "mw-seg-label", text: "尸潮难度" }),
          el("div", { id: "online-coop-tabs", className: "mw-seg-group", role: "radiogroup", "aria-label": "僵尸难度" }),
          selectControl({
            id: "online-coop-select",
            ariaLabel: "僵尸难度",
            value: "normal",
            options: [
              { value: "recruit", label: "新兵" },
              { value: "normal", label: "普通", selected: true },
              { value: "veteran", label: "老兵" },
            ],
          }),
        ),
        navButton({ id: "online-quick", act: "online-quick", label: "快速加入", hint: "自动匹配 · 空位补齐人机 ▸", primary: true }),
        navButton({ id: "online-create", act: "online-create", label: "创建房间", hint: "自建编队 · 房主开战 ›" }),
        el("p", { className: "online-connect-hint", text: "优先加入所选地图的公开对局，没空位时自动建房开战。" }),
      ),
      el("div", { id: "online-room", hidden: true },
        navButton({ id: "online-next", act: "online-next", label: "再来一局", hint: "当前房间立即开战 ›", primary: true, hidden: true }),
        navButton({ id: "online-resume", act: "online-resume", label: "返回战场", hint: "›", hidden: true }),
      ),
      navButton({ act: "online-gunsmith", label: "枪匠", hint: "使用当前装备 ›", hintId: "online-loadout" }),
      navButton({ id: "online-leave", act: "online-leave", label: "退出房间", hint: "返回主菜单", hidden: true }),
      el("p", { id: "online-status", role: "status", text: "快速加入或在大厅选择房间，空位自动补齐人机。" }),
      el("p", { id: "online-error", role: "alert", hidden: true }),
    ],
    right: [
      el("div", { id: "online-hall" },
        el("div", { className: "kicker", text: "PUBLIC ROOMS · 公开战场" }),
        sectionHeader({
          title: "实时房间列表",
          className: "online-hall-heading",
          action: actionButton({ id: "online-refresh", act: "online-refresh", label: "刷新连接" }),
        }),
        el("p", { id: "online-directory-status", role: "status", text: "正在获取公开房间…" }),
        el("div", { id: "online-list", className: "online-room-list", "aria-label": "公开房间" }),
        el("p", { className: "online-fill", text: "真人加入接替人机。快速加入立即作战；自建房间由房主开战。可前往枪匠配置武器。" }),
      ),
      el("div", { id: "online-roster", hidden: true },
        sectionHeader({ title: "编队准备", titleId: "online-phase", meta: "真人优先 · 自动补位" }),
        el("h3", { id: "online-result", hidden: true }),
        el("div", { className: "tbl", id: "online-teams" }),
        el("div", { className: "online-team-actions" },
          actionButton({ id: "online-team-a", act: "online-team-a", label: "加入先锋" }),
          actionButton({ id: "online-team-b", act: "online-team-b", label: "加入余烬" }),
        ),
        el("p", { className: "online-fill", text: "人机自动就绪 · 真人加入时替换人机 · 断线后由人机暂时代打" }),
      ),
    ],
  }),
});

const trainingPage = pageShell({
  menus,
  id: "training",
  title: "单人训练",
  meta: "离线 · 人机作战",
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
        el("div", { className: "mw-training-diff" },
          el("span", { id: "training-difficulty", className: "mw-seg-label", text: "人机难度" }),
          el("div", { id: "training-difficulty-tabs", className: "mw-seg-group", role: "radiogroup", "aria-label": "人机难度" }),
        ),
        navButton({ id: "training-start", act: "training-start", label: "开始训练", hint: "部署演练 ▸", primary: true }),
      ),
    ],
  }),
});
const onlinePicker = new MapPicker($('online-map'), 'online-map');
const trainingPicker = new MapPicker($('training-map'), 'training-map');
const directory = new RoomDirectory({
  origin: document.documentElement.dataset.apiOrigin,
  pageURL: location.href,
  onChange: renderDirectory,
});
let catalogPromise;
const TRAINING_DIFFICULTIES = [
  { id: "recruit", label: "新兵" },
  { id: "regular", label: "普通" },
  { id: "hardened", label: "强化" },
  { id: "veteran", label: "老兵" },
];

function renderSelectTabs(containerId, selectId, { disabled = false } = {}) {
  const container = $(containerId);
  const select = $(selectId);
  if (!container || !select) return;
  const options = [...select.options];
  container.replaceChildren(...options.map(opt => {
    const active = opt.value === select.value;
    return el("button", {
      type: "button",
      className: active ? "mw-seg-btn is-active" : "mw-seg-btn",
      role: "radio",
      "aria-checked": String(active),
      disabled: disabled || select.disabled || opt.disabled,
      title: opt.disabled ? "当前地图不支持此模式" : "",
      text: opt.textContent,
      on: {
        click: () => {
          if (disabled || select.disabled || opt.disabled || select.value === opt.value) return;
          select.value = opt.value;
          menus.cb?.sound?.("click");
          select.dispatchEvent(new Event("change"));
        },
      },
    });
  }));
}

function renderTrainingDifficultyTabs() {
  const container = $("training-difficulty-tabs");
  if (!container) return;
  const currentTier = ctx.settings.difficulty || "regular";
  label("training-difficulty", "人机难度 · " + difficultyLabel(currentTier));
  container.replaceChildren(...TRAINING_DIFFICULTIES.map((tier, targetIdx) => {
    const active = tier.id === currentTier;
    return el("button", {
      type: "button",
      className: active ? "mw-seg-btn is-active" : "mw-seg-btn",
      role: "radio",
      "aria-checked": String(active),
      disabled: Boolean(trainingRequest),
      text: tier.label,
      on: {
        click: () => {
          const curIdx = Math.max(0, TRAINING_DIFFICULTIES.findIndex(t => t.id === (ctx.settings.difficulty || "regular")));
          const delta = targetIdx - curIdx;
          if (delta !== 0) menus._act("difficulty", delta);
          renderTrainingDifficultyTabs();
        },
      },
    });
  }));
}

const isCordon = id => id === 'cordon' || id === 'cordon-relay';
const isCoop = id => id === 'zombie-coop' || isCordon(id);
function syncModeSelection() {
  if (!onlinePicker.selected || !clientCatalog) return;
  const select = $('online-mode-select');
  const supported = onlinePicker.selected.modes;
  for (const option of select.options) option.disabled = !isCordon(option.value) && !supported.includes(option.value);
  if (!supported.includes(select.value))
    select.value = supported.includes(clientCatalog.defaultMode) ? clientCatalog.defaultMode : supported[0];
  syncOnlineModeRules();
}

function syncOnlineModeRules() {
  const coop = isCoop($('online-mode-select').value);
  visible('online-coop-difficulty', coop);
  $('online-connect').classList.toggle('coop-connect', coop);
  if (!room) status(coop ? '选择难度，创建房间或快速开始行动。' : '选择地图与模式，快速加入或在大厅加入公开房。');
  page.querySelector('.online-connect-hint').textContent = coop
    ? '最多四人合作 · 中途加入将在下一轮整备入场。'
    : '优先加入所选地图的公开对局，没空位时自动建房开战。';
  if (isCordon($('online-mode-select').value)) {
    page.querySelector('.online-connect-hint').textContent = $('online-mode-select').value === 'cordon-relay'
      ? '3 分钟内依次守住 A、B、C。圈内有感染者时暂停上传，波间整备 3 秒。'
      : '1–4 人合作 · 尸潮随人数增强，清场后整备 5 秒。';
  }
  $('online-quick').querySelector('em').textContent = coop ? '进入行动 · 最多四人合作 ›' : '自动匹配 · 空位补齐人机 ▸';
  setJoinBusy();
}
$('online-mode-select').addEventListener('change', () => {
  if (isCordon($('online-mode-select').value) && !onlinePicker.selected?.modes.includes('cordon'))
    onlinePicker.select('cordon-halsey');
  syncModeSelection();
});
$('online-coop-select').addEventListener('change', () => renderSelectTabs('online-coop-tabs', 'online-coop-select', { disabled: busy }));
renderSelectTabs('online-mode-tabs', 'online-mode-select');
renderSelectTabs('online-coop-tabs', 'online-coop-select');

function ensureCatalog({ force = false } = {}) {
  if (!multiplayerEnabled) return Promise.resolve(null);
  if (force) catalogPromise = null;
  if (!catalogPromise) {
    label('online-map-status', '正在读取可用地图…');
    visible('online-map-status', true);
    catalogPromise = loadCatalog(document.documentElement.dataset.apiOrigin, location.href)
      .catch(error => {
        // A cold graphics startup can block the first response until its timeout.
        if (error?.name !== 'TimeoutError') throw error;
        return loadCatalog(document.documentElement.dataset.apiOrigin, location.href);
      })
      .then(filterClientCatalog)
      .then(catalog => {
        clientCatalog = catalog;
        const select = $('online-mode-select');
        const previousMode = select.value;
        select.replaceChildren(...catalog.modes.map(mode => new Option(mode.name, mode.id)));
        select.value = catalog.modes.some(mode => mode.id === previousMode) ? previousMode : catalog.defaultMode;
        onlinePicker.setMaps(catalog.maps, catalog.defaultMap);
        syncModeSelection();
        visible('online-map-status', false);
        return catalog;
      })
      .catch(failure => {
        catalogPromise = null;
        label('online-map-status', '地图列表加载失败，可点击「刷新连接」重试。');
        throw failure;
      });
  }
  return catalogPromise;
}

let trainingCatalog;
function openTraining() {
  if (!trainingPicker.selected)
    trainingPicker.setMaps([{ id: 'hotel', name: '暮色酒店', clientScene: 'hotel' }], 'hotel');
  renderTrainingDifficultyTabs();
  menus.go('training');
  if (trainingCatalog) return;
  label('training-status', '正在读取地图…');
  trainingCatalog = loadTrainingCatalog().then(catalog => {
    trainingPicker.setMaps(catalog.maps, catalog.defaultMap);
    if (!trainingRequest) label('training-status', '');
  }).catch(() => {
    trainingCatalog = null;
    if (!trainingRequest) label('training-status', '地图列表加载失败，仍可训练暮色酒店。返回后可重试。');
  });
}

function cancelTraining() {
  const request = trainingRequest;
  if (!request) return;
  // Keep the controls disabled until a decoder that cannot be interrupted
  // has finished releasing its resources.
  request.abort();
  matchLoading.hide();
  engine.cancelDeployment();
  label('training-status', '已取消加载');
}

function releaseTraining() {
  if (!activeTraining) return;
  const { scene, world } = activeTraining;
  activeTraining = null;
  try { disposeAdapter(world); } finally { disposeAdapter(scene); }
}

async function startTraining() {
  const map = trainingPicker.selected;
  if (!map || trainingRequest || room || busy || identityAuthBusy) return;
  if (!localDev) {
    label('training-status', '正在确认 B站登录状态并等待授权…');
    try {
      await authorizePlayer();
    } catch (failure) {
      label('training-status', failure.message);
      return;
    }
  }
  label('training-status', '');
  ctx.audio.init();
  if (map.clientScene === 'hotel') {
    menus._act('deploy', 1);
    return;
  }
  const request = trainingRequest = new AbortController();
  const { signal } = request;
  let scene, world;
  trainingPicker.setDisabled(true);
  $('training-start').disabled = true;
  matchLoading.begin(map.name, '单人训练', { message: '正在读取地图配置', cancelLabel: '取消加载', onCancel: cancelTraining });
  // Reserve the user gesture for mouse capture like online deployment.
  engine.prepareDeployment();
  try {
    const mapData = await loadTrainingMap(map, AbortSignal.any([signal, AbortSignal.timeout(12000)]));
    signal.throwIfAborted();
    scene = await mapSceneAdapter(map.clientScene).prepare({
      engine, mapData, signal, room: { mapName: map.name },
      onProgress: showMapProgress,
    });
    signal.throwIfAborted();
    matchLoading.update(90, '正在准备人机路线');
    world = prepareTrainingWorld(engine, mapData);
    activeTraining = { scene, world, mapName: map.name };
    engine.deploymentRequested = false;
    menus._act('deploy', 1);
    matchLoading.finish();
  } catch (failure) {
    activeTraining = null;
    disposeAdapter(world);
    disposeAdapter(scene);
    if (!signal.aborted) {
      engine.cancelDeployment();
      matchLoading.hide();
      ctx.hud.show('menu');
      menus.go('training', true);
      label('training-status', failure.name === 'TimeoutError' ? '读取地图配置超时，请重试。' : failure.message || '加载失败，请重试。');
    }
  } finally {
    trainingRequest = null;
    trainingPicker.setDisabled(false);
    $('training-start').disabled = false;
    if (menus.page === 'training') trainingPicker.focus();
  }
}

function showMapProgress(progress) {
  if (progress.stage === 'download') matchLoading.download(progress.loaded, progress.total);
  else if (progress.stage === 'verify') matchLoading.update(72, '正在校验地图资源');
  else if (progress.stage === 'parse') matchLoading.update(74, '正在解析地图场景');
  else if (progress.stage === 'geometry') matchLoading.update(75 + progress.ratio * 7, '正在解码地图模型', progress.detail);
  else if (progress.stage === 'lighting') matchLoading.update(86, '正在准备光照与阴影');
  else if (progress.stage === 'mount') matchLoading.update(88, '正在构建场景与小地图');
  else if (progress.stage === 'actors') matchLoading.update(89, '正在准备感染者模型与动作');
  else if (progress.stage === 'textures') matchLoading.update(84, '正在准备材质与画面');
}

function syncDirectory() {
  directory.setActive(multiplayerEnabled && menus.page === "online" && !menus.root.classList.contains("hidden") && !room && !busy && !document.hidden);
}
document.addEventListener("visibilitychange", syncDirectory);
router.onVisibilityChange(syncDirectory);

const originalKey = menus._key;
menus._key = function (event) {
  const picker = this.page === 'online' ? onlinePicker : this.page === 'training' ? trainingPicker : null;
  if (!event.altKey && !event.metaKey && !event.ctrlKey && picker &&
      ['ArrowLeft', 'ArrowRight'].includes(event.code) &&
      picker.move(document.activeElement, event.code === 'ArrowLeft' ? -1 : 1)) {
    if (picker === onlinePicker) syncModeSelection();
    this.cb.sound('hover');
    event.preventDefault();
    return;
  }
  return originalKey.call(this, event);
};

router.registerPage("online", {
  element: page,
  allowOpen: () => multiplayerEnabled,
  onEnter() {
    menus.root.dataset.bg = room ? "dim" : "menu";
    page.querySelector("[data-nav]:not([hidden]):not(:disabled)")?.focus({ preventScroll: true });
    updateLoadout();
  },
  onBack() {
    if (busy) { void leave(); return; }
    menus.go(inMatch() ? "pause" : "main");
  },
});

router.registerPage("training", {
  element: trainingPage,
  onEnter() { trainingPicker.focus(); },
  onBack() {
    if (trainingRequest) { cancelTraining(); return; }
    menus.go("main");
    training?.focus({ preventScroll: true });
  },
});

if (multiplayerEnabled) {
  router.registerPrefix("online-room:", roomId => {
    const entry = [...$("online-list").querySelectorAll("button[data-act]")]
      .find(button => button.dataset.act === "online-room:" + roomId);
    join("listed", roomId, ["countdown", "live"].includes(entry?.dataset.phase));
  }, { sound: "click" });
}
for (const picker of [onlinePicker, trainingPicker]) {
  router.registerPrefix(picker.action + ":", mapId => {
    if (picker.select(mapId)) {
      menus.cb.sound("click");
      if (picker === onlinePicker) syncModeSelection();
    }
  });
}

const originalResume = menus.cb.onResume,
  originalQuit = menus.cb.onQuit,
  originalAgain = menus.cb.onAgain;
menus.cb.onResume = () => (engine.active ? resume() : originalResume());
menus.cb.onQuit = () => {
  if (engine.active) return leave();
  try { originalQuit(); }
  finally {
    releaseTraining();
    engine.resetHotelState({ muteLounge: true });
  }
};
menus.cb.onAgain = () => {
  if (engine.active) {
    openRoom();
    return;
  }
  originalAgain();
};
const progression = installNativeProgress({ gh: engine.gh, account });
installWeaponChallenges({ gh: engine.gh, progression, account });
const access = new ToyWeaponAccess(account, undefined, { localDev });
onlineKills.progression = progression;
const toyMenus = installToyMenus({ account, engine, progression, access, localDev, router });
installWeaponGate({ access, engine, progression, authorize: toyMenus.authorize, router });
void autoAuthorizeToyIdentity({ account, authorize: toyMenus.authorize, promptLogin: showBilibiliLoginPrompt })
  .catch(() => {});
installMenuPages(menus, document, () => activeTraining?.mapName);
installMWLobby({ menus, account });
const trainingKills = installTrainingKills({ gh: engine.gh, account, progression, isOnline: () => engine.active });
function saveKills() {
  trainingKills.sample();
  void account.flush();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) saveKills();
});
addEventListener("pagehide", saveKills);

function updateLoadout() {
  const canEquip = globalThis.GHWeaponChallenges?.canEquipWeapon?.(ctx.settings.primary) ?? access.canUse(ctx.settings.primary);
  if (!canEquip) {
    ctx.settings.primary = DEFAULT_PRIMARY_WEAPON;
  }
  label("online-loadout", (WEAPON_DISPLAY_NAMES[ctx.settings.primary] || WEAPON_DISPLAY_NAMES[DEFAULT_PRIMARY_WEAPON]) + " ›");
  const loadout = engine.equipCommand(ctx.settings.primary);
  const loadoutKey = JSON.stringify(loadout);
  if (engine.active && room && net.writer && !busy && engine.loadoutKey !== loadoutKey) {
    engine.loadoutKey = loadoutKey;
    engine.primary = engine.supportedPrimary(ctx.settings.primary);
    if (!inMatch()) {
      ctx.arsenal.reset(engine.primary);
      engine.applySpecs();
    }
    if (!inMatch()) command(loadout);
    else command({ type: "loadout", m200Build: loadout.m200Build, rpkBuild: loadout.rpkBuild, weaponBuilds: loadout.weaponBuilds });
  }
}
function openRoom() {
  if (engine.active) {
    engine.stopInput();
    engine.dragActive = false;
    engine.input.unlock();
    engine.input.keys.clear();
    engine.gh.G.state = inMatch() ? "paused" : "menu";
  }
  ctx.hud.show(inMatch() ? "pause" : "menu");
  menus.go("online");
  renderRoom();
  void ensureCatalog().catch(() => {});
}
async function authorizePlayer() {
  identityAuthBusy = true;
  setJoinBusy();
  if (!trainingRequest) {
    trainingPicker.setDisabled(true);
    $('training-start').disabled = true;
  }
  try {
    return await requireToyIdentity({ account, authorize: toyMenus.authorize, promptLogin: showBilibiliLoginPrompt, localDev });
  } finally {
    identityAuthBusy = false;
    setJoinBusy();
    if (!trainingRequest) {
      trainingPicker.setDisabled(false);
      $('training-start').disabled = false;
    }
  }
}
async function openOnlineLobby() {
  if (room || engine.active) return openRoom();
  openRoom();
  visible("online-error", false);
  if (localDev) {
    status("本地开发模式（免 Toy 登录），可直接快速加入或创建房间。");
    return;
  }
  status("正在确认 B站登录状态并等待授权…");
  try {
    await authorizePlayer();
    visible("online-error", false);
    status("B站身份已确认。请选择房间、快速加入或创建房间。");
  } catch (failure) {
    error(failure.message);
    status("登录并授权 B站身份后才能进入联机房间。点击加入或创建可再次授权。");
  }
}
function resume(drag = false) {
  if (!inMatch()) return openRoom();
  engine.lastUpdateAt = null;
  engine.gh.G.state = "playing";
  ctx.hud.show(null);
  if (drag) engine.enableDrag();
  else {
    engine.dragMode = false;
    engine.dragActive = false;
    engine.releaseDrag();
    engine.lock();
  }
}
function status(value) {
  const transport = { webrtc: "WebRTC", webtransport: "WebTransport", websocket: "兼容连接" }[net.metrics.transport];
  label("online-status", value + (net.writer && transport ? ` · ${transport}` : ""));
}
function friendlyError(err) {
  const msg = String(err?.message || err || "").trim();
  if (!msg || /^(failed to fetch|load failed|networkerror|fetch failed|the operation was aborted)/i.test(msg)) {
    return "无法连接到联机服务器，请检查网络后重试。";
  }
  return msg;
}
function error(value) {
  label("online-error", value);
  visible("online-error", true);
}
async function command(value) {
  try {
    await net.send(value);
  } catch (e) {
    matchLoading.hide();
    if (!engine.roundStarted) engine.cancelDeployment();
    error(friendlyError(e));
  }
}
function setJoinBusy() {
  for (const id of ['online-quick', 'online-create'])
    $(id).disabled = busy || identityAuthBusy || !onlinePicker.selected;
  $('online-refresh').disabled = busy;
  $('online-coop-select').disabled = busy;
  $('online-mode-select').disabled = busy || $('online-mode-select').options.length < 2;
  renderSelectTabs('online-mode-tabs', 'online-mode-select', { disabled: busy });
  renderSelectTabs('online-coop-tabs', 'online-coop-select', { disabled: busy });
  onlinePicker.setDisabled(busy);
  for (const button of $("online-list").querySelectorAll("button"))
    button.disabled = busy || identityAuthBusy || button.dataset.joinable !== "true";
}
function disposeAdapter(cleanup) {
  if (typeof cleanup !== "function") return;
  try { cleanup(); } catch {}
}
function disposeRoomAdapters() {
  roomContent.reset();
  disposeAdapter(activeRoomAdapters?.modeCleanup);
  disposeAdapter(activeRoomAdapters?.sceneCleanup);
  activeRoomAdapters = null;
}
async function prepareRoomAdapters(value, mapData, generation, signal) {
  let catalog = clientCatalog || await ensureCatalog();
  let map = catalog.maps.find((entry) => entry.id === value.mapId && entry.version === value.mapVersion && entry.clientScene === value.clientScene);
  if (!map || mapData.clientScene !== map.clientScene || mapData.sceneAsset !== map.sceneAsset || mapData.sceneSHA256 !== map.sceneSHA256) {
    catalog = await ensureCatalog({ force: true });
    if (signal.aborted || generation !== joinGeneration) return false;
    map = catalog.maps.find((entry) => entry.id === value.mapId && entry.version === value.mapVersion && entry.clientScene === value.clientScene);
  }
  const mode = catalog.modes.find((entry) => entry.id === value.modeId && entry.clientAdapter === value.modeAdapter);
  const sceneAdapter = map && mapSceneAdapter(map.clientScene);
  const gameModeAdapter = mode && modeAdapter(mode.clientAdapter);
  if (!map || !mode || !map.modes.includes(mode.id) || !sceneAdapter || !gameModeAdapter)
    throw Error("当前客户端不支持该房间的地图或模式，请刷新大厅后选择其他房间。");

  const sceneKey = `${map.id}@${map.version}:${map.clientScene}`;
  const modeKey = `${mode.id}:${mode.clientAdapter}`;
  if (activeRoomAdapters?.sceneKey === sceneKey && activeRoomAdapters?.modeKey === modeKey) return true;
  if (signal.aborted || generation !== joinGeneration) return false;
  if (mapData.clientScene !== map.clientScene || mapData.sceneAsset !== map.sceneAsset || mapData.sceneSHA256 !== map.sceneSHA256)
    throw Error('客户端地图目录与碰撞数据版本不一致，请刷新大厅。');
  const context = { engine, room: value, map, mapData, signal, onProgress(progress) {
    if (signal.aborted || generation !== joinGeneration) return;
    showMapProgress(progress);
  } };
  let sceneCleanup, modeCleanup;
  try {
    // Retire the old visual scene first; its restore must never run after the
    // replacement has hidden the native hotel and installed its environment.
    disposeAdapter(activeRoomAdapters?.modeCleanup);
    disposeAdapter(activeRoomAdapters?.sceneCleanup);
    activeRoomAdapters = null;
    sceneCleanup = await sceneAdapter.prepare(context);
    signal.throwIfAborted();
    modeCleanup = await gameModeAdapter.prepare(context);
    matchLoading.update(90, '正在准备对局');
  } catch (failure) {
    disposeAdapter(modeCleanup);
    disposeAdapter(sceneCleanup);
    throw failure;
  }
  if (signal.aborted || generation !== joinGeneration) {
    disposeAdapter(modeCleanup);
    disposeAdapter(sceneCleanup);
    return false;
  }
  activeRoomAdapters = { sceneKey, modeKey, sceneCleanup, modeCleanup };
  return true;
}
function setupRoomWorld(value, generation) {
  room = value;
  roomGeometryReady = false;
  const key = `${generation}:${value.room}:${value.mapId}@${value.mapVersion}:${value.modeId}`;
  const request = roomContent.prepare(key, async (signal) => {
    matchLoading.update(10, '正在读取地图配置');
    const mapData = await getMapData(value.mapId, value.mapVersion);
    signal.throwIfAborted();
    if (!room || room.room !== value.room || room.mapId !== value.mapId || room.mapVersion !== value.mapVersion) return;
    return prepareRoomAdapters(value, mapData, generation, signal).then(ready => ready ? mapData : null);
  }).then((mapData) => {
    if (!mapData) return;
    const ready = generation === joinGeneration;
    if (!ready || generation !== joinGeneration || !room || room.room !== value.room || room.mapId !== value.mapId || room.mapVersion !== value.mapVersion) return;
    if (engine.mapId === value.mapId && engine.mapVersion === value.mapVersion) engine.setRoom(room);
    else engine.setRoom(room, mapData);
    roomGeometryReady = true;
    matchLoading.update(96, '正在同步出生位置');
    renderRoom();
    if (latestSnapshot) {
      const snapshot = latestSnapshot;
      latestSnapshot = null;
      engine.snapshot(snapshot);
    }
    finishMatchLoading();
    resolveRoomSetup?.();
  }).catch((failure) => {
    if (generation === joinGeneration && room?.room === value.room && room.mapVersion === value.mapVersion && failure.name !== 'AbortError') {
      rejectRoomSetup?.(failure);
      matchLoading.hide();
      engine.cancelDeployment();
      error(`地图资源加载失败：${failure.message}`);
    }
    throw failure;
  });
  request.catch(() => {});
  return request;
}
let deploymentKey = '';
function finishMatchLoading() {
  if (!roomGeometryReady || !room) return;
  const key = `${joinGeneration}:${room.room}:${room.round}`;
  if (room.deploying && room.phase === 'countdown') {
    if (!engine.roundStarted || engine.phase !== 'countdown' || deploymentKey === key) return;
    deploymentKey = key;
    const round = room.round;
    matchLoading.present(() => {
      if (deploymentKey !== key || !room?.deploying || room.round !== round || !net.writer) return;
      void net.send({ type: 'scene-ready', round }).catch(() => {
        if (deploymentKey === key) deploymentKey = '';
      });
    });
    return;
  }
  if (deploymentKey === key && inMatch()) {
    deploymentKey = '';
    matchLoading.hide();
  } else if (!inMatch() || engine.roundStarted) {
    matchLoading.finish();
  }
}
function renderDirectory({ state, rooms, message }) {
  label("online-directory-status", state === "loading"
    ? message || "正在获取公开房间…"
    : state === "offline" ? message
      : rooms.length ? `${rooms.length} 个公开房间 · 实时更新` : "暂无公开房间。点击快速加入，自动创建并立即开战。");
  const list = $("online-list");
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  list.replaceChildren();
  const phases = { lobby: "房间准备", countdown: "开战倒计时", live: "对局进行中", over: "等待再战" };
  if (!rooms.length) {
    list.append(el("div", { className: "mw-empty-rooms" },
      el("strong", { text: state === "loading" ? "正在扫描活跃战区…" : state === "offline" ? "服务器连接受限" : "当前暂无公开房间" }),
      el("span", { text: state === "offline" ? "点击右上角「刷新连接」重试，或先进入单人训练。" : "点击左侧「快速加入」即可开启所选模式。" }),
    ));
  }
  for (const summary of rooms) {
    const entry = document.createElement("section");
    entry.className = "online-room-entry";
    const info = document.createElement("div");
    const host = document.createElement("b");
    host.textContent = summary.hostName + " 的房间";
    const details = document.createElement("span");
    const roster = isCoop(summary.modeId) ? difficultyLabel(summary.difficulty) : `${difficultyLabel(summary.difficulty)}人机 · ${summary.humans} 真人 / ${summary.bots} 人机`;
    details.textContent = `${summary.mapName || "暮色酒店"} · ${summary.modeName || "团队死斗"} · ${phases[summary.phase]} · ${roster} · ${summary.humans}/${summary.capacity} 席`;
    info.append(host, details);
    const button = actionButton({
      act: "online-room:" + summary.room,
      label: summary.joinable ? "加入战场 ›" : "真人已满",
      disabled: busy || identityAuthBusy || !summary.joinable,
      dataset: { joinable: String(summary.joinable), phase: summary.phase },
    });
    entry.append(info, button);
    list.append(entry);
  }
  if (focused) {
    const next = [...list.querySelectorAll("button")].find((button) => button.dataset.act === focused && !button.disabled);
    (next || $("online-quick")).focus({ preventScroll: true });
  }
}
async function join(mode, roomID, deploying = mode === "quick") {
  if (!multiplayerEnabled || busy || room) return;
  busy = true;
  const generation = ++joinGeneration;
  setJoinBusy();
  syncDirectory();
  visible("online-error", false);
  status("正在连接战场…");
  try {
    net.checkSupport();
    // Do not capture the pointer over a Toy authorization dialog.
    if (deploying && (!account.isToy || account.state.authenticated)) engine.prepareDeployment();
    const uid = await authorizePlayer();
    if (generation !== joinGeneration) return;
    matchLoading.begin(mode === 'listed' ? '正在获取房间地图' : onlinePicker.selected?.name,
      mode === 'listed' ? '' : $('online-mode-select').selectedOptions[0]?.textContent);
    if (deploying && !engine.deploymentRequested) engine.prepareDeployment();
    const config = await loadApiConfig(document.documentElement.dataset.apiOrigin, location.href);
    if (generation !== joinGeneration) return;
    if (query.get("transport") === "webrtc" || document.documentElement.dataset.preferredTransport === "webrtc")
      config.preferredTransport = "webrtc";
    const catalog = await ensureCatalog();
    if (generation !== joinGeneration) return;
    const selection = mode === "listed" ? {} : {
      mapId: onlinePicker.value,
      modeId: $("online-mode-select").value || "tdm",
    };
    if (mode !== "listed" && (!catalog.maps.some((map) => map.id === selection.mapId && map.modes.includes(selection.modeId))))
      throw Error("所选地图与模式当前不可用，请重新选择。");
    await engine.enter(ctx.settings.primary);
    if (generation !== joinGeneration) return;
    roomGeometryReady = false;
    latestSnapshot = null;
    roomSetupPromise = new Promise((resolve, reject) => {
      resolveRoomSetup = resolve;
      rejectRoomSetup = reject;
    });
    roomSetupPromise.catch(() => {});
    const name = account.playerName;
    const hello = joinHello(mode, name, roomID, selection, { uid });
    hello.sceneSync = true;
    hello.m200Build = engine.equipCommand(ctx.settings.primary).m200Build;
    hello.rpkBuild = engine.equipCommand(ctx.settings.primary).rpkBuild;
    hello.weaponBuilds = engine.allExtendedBuilds();
    if (mode !== "listed") hello.difficulty = isCoop(selection.modeId)
      ? $('online-coop-select').value : ctx.settings.difficulty;
    await net.connect(hello, config);
    if (generation !== joinGeneration) return;
    let setupTimer;
    try {
      await Promise.race([
        roomSetupPromise,
        new Promise((_, reject) => {
          setupTimer = setTimeout(() => reject(Error("等待地图与房间状态超时，请重试。")), 45000);
        }),
      ]);
    } finally {
      clearTimeout(setupTimer);
    }
    // A listed round may have ended while we were connecting.
    if (mode === "listed" && engine.deploymentRequested && !inMatch()) engine.cancelDeployment();
    const initialLoadout = engine.equipCommand(ctx.settings.primary);
    engine.loadoutKey = JSON.stringify(initialLoadout);
    engine.primary = ctx.settings.primary;
    await command(initialLoadout);
    if (generation !== joinGeneration) return;
    roomButton.hidden = false;
    menus.pages.pause.querySelector("h1").textContent = "战术菜单";
  } catch (e) {
    if (generation !== joinGeneration) return;
    matchLoading.hide();
    roomContent.reset();
    rejectRoomSetup?.(e);
    resolveRoomSetup = rejectRoomSetup = null;
    error(friendlyError(e));
    status("连接未完成");
    await net.leave();
    if (generation !== joinGeneration) return;
    disposeRoomAdapters();
    engine.exit();
    engine.loadoutKey = null;
    room = null;
    renderRoom();
    openRoom();
  } finally {
    if (generation === joinGeneration) {
      busy = false;
      setJoinBusy();
      renderRoom();
      syncDirectory();
    }
  }
}
async function leave() {
  const generation = ++joinGeneration;
  matchLoading.hide();
  rejectRoomSetup?.(new DOMException('已取消进入战场', 'AbortError'));
  engine.cancelDeployment();
  roomContent.reset();
  busy = true;
  setJoinBusy();
  syncDirectory();
  await net.leave();
  if (generation !== joinGeneration) return;
  onlineKills.reset();
  void account.flush();
  disposeRoomAdapters();
  engine.exit();
  engine.loadoutKey = null;
  engine.resetHotelState({ muteLounge: true });
  toyMenus.render();
  room = null;
  roomGeometryReady = false;
  latestSnapshot = null;
  roomSetupPromise = null;
  resolveRoomSetup = rejectRoomSetup = null;
  busy = false;
  setJoinBusy();
  router.clearReturn("gunsmith");
  reportGate.reset();
  roomButton.hidden = dragButton.hidden = true;
  menus.pages.pause.querySelector("h1").textContent = "已暂停";
  visible("online-error", false);
  renderRoom();
  menus.go("main");
  status("已退出房间。空位由人机接替。");
}
router.registerActions({
  "fullscreen-resume": () => {
    // Request lock first. Fullscreen may consume the click's activation.
    if (menus.page !== "pause") return;
    menus.cb.onResume();
    void requestFullscreenElement().then(result => {
      if (!result.entered) ctx.hud.hint("当前窗口不允许全屏，可继续使用窗口模式。", 5);
    });
  },
  training: () => {
    if (room || busy) void leave().then(openTraining);
    else openTraining();
  },
  "training-back": () => menus.back(),
  "training-start": startTraining,
  ...(multiplayerEnabled ? {
    online: () => void openOnlineLobby(),
    "online-back": () => menus.back(),
    "online-quick": () => join("quick"),
    "online-create": () => join("create"),
    "online-refresh": () => {
      directory.retry();
      void ensureCatalog().catch(() => {});
    },
    "online-next": () => {
      if (!room || inMatch() || current()?.id !== room.host || !net.writer || !roomGeometryReady) return;
      engine.prepareDeployment();
      matchLoading.begin(room.mapName || room.mapId, room.modeName || room.modeId);
      matchLoading.update(94, "正在等待服务器开战");
      void command({ type: "start" });
    },
    "online-team-a": () => { if (room && !inMatch() && net.writer) void command({ type: "team", team: 0 }); },
    "online-team-b": () => { if (room && !inMatch() && net.writer) void command({ type: "team", team: 1 }); },
    "online-leave": leave,
    "online-resume": () => resume(),
    "online-drag": () => resume(true),
    "online-gunsmith": () => router.go("gunsmith", { returnTo: "online", onReturn: updateLoadout }),
  } : {}),
}, { sound: "click" });
function renderRoom() {
  setTeamPerspective(page, current()?.team);
  const coop = isCoop(room?.modeId);
  const difficulty = difficultyLabel(room?.difficulty || ctx.settings.difficulty);
  page.querySelector(".online-mode").textContent = room
    ? `${room.mapName || room.mapId} · ${room.modeName || room.modeId} · ${difficulty}${coop ? "" : "人机"}`
    : "选择地图与模式，创建或快速加入";
  visible("online-connect", !room);
  visible('online-maps', !room);
  setJoinBusy();
  visible("online-hall", !room);
  syncDirectory();
  for (const id of ["online-room", "online-roster", "online-leave"])
    visible(id, !!room);
  if (!room) {
    label("online-section", "公共房间大厅");
    label("online-members", "房间规则");
    status(isCoop($("online-mode-select").value) ? "选择难度，创建房间或快速开始行动。" : "快速加入或在大厅选择房间，空位自动补齐人机。");
    return;
  }
  const me = current(),
    active = inMatch();
  if (menus.page === "online") menus.root.dataset.bg = "dim";
  const humans = room.players.filter((p) => !p.bot).length;
  label("online-section", active ? "公开战场" : "房间编队");
  label("online-members", coop ? `${humans} / ${room.capacity} 干员` : `${humans} 真人 / ${room.players.filter(p => p.bot).length} 人机`);
  page.querySelector('#online-roster .sech span:last-child').textContent = coop ? '最多四人合作' : '真人优先 · 自动补位';
  page.querySelector('.online-fill').textContent = coop ? '中途加入将在下一轮整备入场。' : '人机自动就绪 · 真人加入时替换人机 · 断线后由人机暂时代打';
  label(
    "online-phase",
    active ? "对局进行中" : room.phase === "over" ? "对局战绩" : "编队准备",
  );
  const table = $("online-teams");
  table.replaceChildren();
  const teams = modeAdapter(room.modeAdapter)?.lobby?.(room) ||
    Array.from({ length: room.teamCount }, (_, id) => ({ id, name: `队伍 ${id + 1}`, capacity: room.teamSize }));
  for (const { id: team, name: teamName, capacity } of teams) {
    const section = document.createElement("section");
    section.className = "t" + team;
    const heading = document.createElement("div");
    heading.className = "th";
    const title = document.createElement("b");
    title.textContent = teamName;
    const score = document.createElement("em");
    score.textContent =
      active || room.phase === "over" ? room.scores[team] : `${room.players.filter(p => p.team === team).length} / ${capacity}`;
    heading.append(title, score);
    section.append(heading);
    for (const [index, p] of room.players
      .filter((p) => p.team === team)
      .entries()) {
      const row = document.createElement("div");
      row.className = "rw online-member" + (p.id === net.id ? " me" : "");
      const n = document.createElement("span");
      n.textContent = String(index + 1).padStart(2, "0");
      const name = document.createElement("span");
      name.textContent = p.name + (p.id === net.id ? "（你）" : "");
      const state = document.createElement("span");
      state.textContent =
        active || room.phase === "over"
          ? p.kills + " / " + p.deaths
          : p.bot
            ? "人机 · 就绪"
            : !p.connected
              ? coop ? "已断线" : "人机代打"
              : "在线";
      const role = document.createElement("small");
      role.textContent =
        p.id === room.host ? "房主" : p.bot ? "自动补位" : "真人干员";
      name.append(role);
      row.append(n, name, state);
      section.append(row);
    }
    table.append(section);
  }
  const isHost = me?.id === room.host;
  visible("online-next", !active && isHost);
  $("online-next").querySelector("b").textContent = room.phase === "over" ? "再来一局" : "开始对局";
  $("online-next").querySelector("em").textContent = coop ? "房主开始 · 进入行动 ›" : "房主开战 · 空位人机补齐 ›";
  $("online-next").disabled = busy || !roomGeometryReady;
  visible("online-resume", active);
  for (const [index, id] of ["online-team-a", "online-team-b"].entries()) {
    const team = teams[index];
    visible(id, !coop && !!team);
    $(id).disabled = active;
    if (team) $(id).textContent = `加入${team.name}`;
  }
  visible("online-result", room.phase === "over");
  if (room.phase === "over")
    label(
      "online-result",
      coop ? room.modeState?.result || "行动结束" : room.winner < 0
        ? "平局"
        : room.winner === me?.team
          ? "任务完成 · 胜利"
          : "任务结束 · 再战",
    );
  status(
    coop ? active ? "行动进行中。" : isHost ? "准备好后，点击开始对局。" : "等待房主开始对局。" : active
      ? "战场持续运行，空位由人机补齐。"
      : isHost ? "等待编队完成后，点击开始对局；空位由人机补齐。" : "等待房主开始对局；空位由人机补齐。",
  );
}
net.addEventListener("status", ({ detail }) => {
  status(detail);
  if (matchLoading.active && matchLoading.value < 10 && !detail.includes("中断"))
    matchLoading.update(matchLoading.value, detail);
  if (detail.includes("中断")) matchLoading.hide();
  if (detail.includes("中断") && inMatch()) engine.pause();
});
net.addEventListener("error", ({ detail }) => error(friendlyError(detail)));
net.addEventListener("event", ({ detail: e }) => {
  engine.event(e);
  const coopEvent = isCoop(e.modeId) || isCoop(room?.modeId);
  const settlement = coopEvent ? undefined : onlineKills.event(e, net.id);
  if (e.type === "error") {
    matchLoading.hide();
    if (!engine.roundStarted) engine.cancelDeployment();
    return error(friendlyError(e.message));
  }
  if (e.type === "welcome") {
    deploymentKey = '';
    visible("online-error", false);
  }
  if (e.type === "room") {
    room = e;
    if (matchLoading.active || (inMatch() && !engine.roundStarted))
      matchLoading.begin(room.mapName || room.mapId, room.modeName || room.modeId);
    void setupRoomWorld(e, joinGeneration);
    renderRoom();
    const me = room.players.find((player) => player.id === net.id);
    if (engine.active && me && (room.modeId !== "defusal" || room.modeState?.matchFinished) && reportGate.claim(room)) {
      const match = ctx.match;
      match.scores = room.scores;
      match.scoreLimit = room.scoreLimit || 40;
      for (const player of room.players) {
        const actor = engine.actor(player.id);
        if (!actor) continue;
        Object.assign(actor, {
          name: player.name,
          team: player.team,
          kills: player.kills,
          deaths: player.deaths,
          score: player.score,
        });
      }
      const outcome = room.winner < 0 ? -1 : room.winner === me.team ? 0 : 1;
      engine.finishRound(outcome, settlement?.award, room.modeState);
    }
  }
});
net.addEventListener("snapshot", ({ detail: s }) => {
  if (!roomGeometryReady) {
    latestSnapshot = s;
    return;
  }
  engine.snapshot(s);
  finishMatchLoading();
  if (room) {
    room.scores = s.scores;
    for (const p of s.players) {
      const member = room.players.find((q) => q.id === p.id);
      if (member) {
        member.kills = p.kills;
        member.deaths = p.deaths;
        member.score = p.score;
      }
    }
    if (performance.now() - lastRosterAt > 500) {
      lastRosterAt = performance.now();
      if (menus.page === "online") renderRoom();
      if (menus.page === "pause") menus._refreshPause();
    }
  }
});
engine.addEventListener("lockerror", () => {
  dragButton.hidden = false;
  if (!inMatch()) return;
  menus.pages.pause.querySelector('[data-act="resume"] em').textContent = "点击后锁定鼠标 ›";
  ctx.hud.hint("点击「继续」锁定鼠标并返回战场；受限窗口可选择「拖动瞄准」。", 7);
});
engine.addEventListener("lockneeded", () => {
  dragButton.hidden = false;
  if (!engine.active || engine.gh.G.state !== "playing") return;
  ctx.hud.hint("点击画面开始瞄准 · Esc 打开战术菜单", 10);
});
engine.addEventListener("lock", ({ detail: locked }) => {
  if (locked) menus.pages.pause.querySelector('[data-act="resume"] em').textContent = "›";
  if (!locked && inMatch() && engine.gh.G.state === "playing") engine.pause();
});
if (multiplayerEnabled) setInterval(() => {
  if (net.writer) net.send({ type: "ping", nonce: performance.now() }).catch(() => {});
}, 1500);
if (multiplayerEnabled && query.has("pvp")) void openOnlineLobby();
