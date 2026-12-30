import { requestFullscreenElement } from "./screen-orientation.js";
import { installMenuScore } from "./menu-score.js";
import { Connection } from "./net.js";
import { Engine } from "./engine.js";
import { installMenuPages } from './menu-layout.js';
import { loadApiConfig } from "./api-config.js";
import { createOnlineLobby, difficultyLabel } from "./online-lobby.js";
import { createSoloSession } from "./solo-session.js";
import { prepareTeamHud } from "./modes/teams.js";
import { RoomSession } from "./room-session.js";
import { disposeAdapter, mapLoader } from "./room-scene.js";
import { nativeScene, mapSceneAdapter } from "./content-adapters.js";
import { MatchLoading } from './match-loading.js';
import { MapPicker } from './maps/map-picker.js';
import { prepareTrainingFlight } from './maps/training-world.js';
import { loadTrainingCatalog, loadTrainingMap } from './maps/training-catalog.js';
import { ToyAccount } from "./toy-account.js";
import { isLocalDevSession, requireToyIdentity, showBilibiliLoginPrompt } from "./toy-play-auth.js";
import { OnlineKills } from "./online-kills.js";
import { installToyMenus } from "./toy-menu.js";
import { installTrainingKills } from "./training-kills.js";
import { installTouchSettings } from "./touch-settings.js";
import { installInputSettings } from "./input-settings.js";
import { installNativeProgress } from "./native-progress.js";
import { installWeaponChallenges } from "./rpk-challenges.js";
import { ToyWeaponAccess, installWeaponGate } from "./toy-weapons.js";
import { DEFAULT_PRIMARY_WEAPON, WEAPON_DISPLAY_NAMES } from "./weapon-catalog.js";
import { el, navButton, pageShell, stackLayout } from "./ui/primitives.js";
import { createMenuRouter } from "./ui/menu-router.js";
import { configureMenuSlots } from "./ui/menu-slots.js";
import { installMWLobby } from "./ui/lobby-theme.js";

const net = new Connection();
const engine = new Engine(net, { nativeScene });
const account = new ToyAccount();
const localDev = isLocalDevSession({ account });
const onlineKills = new OnlineKills(account);
const query = new URLSearchParams(location.search);
const multiplayerEnabled = document.documentElement.dataset.apiOrigin !== "";
let identityAuthBusy = false;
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
const label = (id, value) => {
  $(id).textContent = value;
};
// Declaratively configure main & pause menu navigation slots and desktop rails.
const menuSlots = configureMenuSlots(menus, {
  main: [
    { key: "online", native: "deploy", act: "online", label: "联机对战", primary: true, visible: multiplayerEnabled },
    { key: "training", act: "training", label: "单人训练", hint: "离线 · 单人作战", primary: !multiplayerEnabled },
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


const origin = document.documentElement.dataset.apiOrigin;
const session = new RoomSession({
  net, engine, account, onlineKills, loading: matchLoading, authorize: authorizePlayer,
  getMap: mapLoader(origin, location.href),
  async config() {
    const config = await loadApiConfig(origin, location.href);
    if (query.get("transport") === "webrtc" || document.documentElement.dataset.preferredTransport === "webrtc")
      config.preferredTransport = "webrtc";
    return config;
  },
  createUI(session) {
    return {
      ...createOnlineLobby({ menus, router, ctx, net, multiplayerEnabled, session, authorizing: () => identityAuthBusy }),
      joined: onJoined, left: onLeft,
    };
  },
});
const lobby = session.ui;
const { page, onlinePicker, syncModeSelection, setJoinBusy, status, error, render: renderRoom, catalog: ensureCatalog } = lobby;
function onJoined() {
  roomButton.hidden = false;
  menus.pages.pause.querySelector("h1").textContent = "战术菜单";
}
function onLeft(failure) {
  toyMenus.render();
  router.clearReturn("gunsmith");
  roomButton.hidden = dragButton.hidden = true;
  menus.pages.pause.querySelector("h1").textContent = "已暂停";
  lobby.clearError();
  if (failure) {
    openRoom();
    error(failure);
    status("连接未完成");
  } else {
    renderRoom();
    menus.go("main");
    status("已退出房间。空位由人机接替。");
  }
}
let solo = null;
const inMatch = () => (solo ?? session).inMatch;
const leave = () => (solo ?? session).leave();
const command = value => session.command(value);
const join = (...args) => session.join(...args);

const trainingPage = pageShell({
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
const trainingPicker = new MapPicker($('training-map'), 'training-map');
const TRAINING_DIFFICULTIES = [
  { id: "recruit", label: "新兵" },
  { id: "regular", label: "普通" },
  { id: "hardened", label: "强化" },
  { id: "veteran", label: "老兵" },
];

let selectedMode, soloTier = "normal";
function renderTrainingDifficultyTabs() {
  const profile = trainingPicker.selected?.training;
  $("training-mode").hidden = !profile;
  if (profile) {
    selectedMode = profile.modes.find(m => m.id === selectedMode?.id) ?? profile.modes[0];
    if (profile.cooperative && !profile.difficulties.includes(soloTier)) soloTier = profile.defaultDifficulty;
    $("training-mode-tabs").replaceChildren(...profile.modes.map(mode => el("button", {
      type:"button", role:"radio", text:mode.name, "aria-checked":String(mode === selectedMode),
      className:mode === selectedMode ? "mw-seg-btn is-active" : "mw-seg-btn",
      on:{click:() => { selectedMode = mode; renderTrainingDifficultyTabs(); }},
    })));
  }
  const container = $("training-difficulty-tabs");
  if (!container) return;
  const survival = profile?.cooperative;
  const currentTier = survival ? soloTier : ctx.settings.difficulty || "regular";
  const tiers = profile ? profile.difficulties.map(id => ({id, label:difficultyLabel(id)})) : TRAINING_DIFFICULTIES;
  label("training-difficulty", (profile?.difficultyLabel ?? "人机难度") + " · " + difficultyLabel(currentTier));
  container.replaceChildren(...tiers.map((tier, targetIdx) => {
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
          if (survival) { soloTier = tier.id; renderTrainingDifficultyTabs(); return; }
          const curIdx = Math.max(0, TRAINING_DIFFICULTIES.findIndex(t => t.id === (ctx.settings.difficulty || "regular")));
          const delta = targetIdx - curIdx;
          if (delta !== 0) menus._act("difficulty", delta);
          renderTrainingDifficultyTabs();
        },
      },
    });
  }));
}

let trainingCatalog;
function openTraining() {
  if (!trainingPicker.selected)
    trainingPicker.setMaps([nativeScene.trainingMap], nativeScene.trainingMap.id);
  renderTrainingDifficultyTabs();
  menus.go('training');
  if (trainingCatalog) return;
  label('training-status', '正在读取地图…');
  trainingCatalog = loadTrainingCatalog().then(catalog => {
    trainingPicker.setMaps(catalog.maps, catalog.defaultMap);
    renderTrainingDifficultyTabs();
    if (!trainingRequest) label('training-status', '');
  }).catch(() => {
    trainingCatalog = null;
    if (!trainingRequest) label('training-status', `地图列表加载失败，仍可训练${nativeScene.trainingMap.name}。返回后可重试。`);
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
  const { scene, world, presentation, flight } = activeTraining;
  activeTraining = null;
  disposeAdapter(presentation);
  disposeAdapter(flight);
  try { disposeAdapter(world); } finally { disposeAdapter(scene); }
}

async function startTraining() {
  const map = trainingPicker.selected;
  if (!map || solo || trainingRequest || session.room || session.busy) return;
  label('training-status', '');
  ctx.audio.init();
  if (map.training && !selectedMode.native) {
    solo = createSoloSession({engine, account, progression, loading:matchLoading, map, mode:selectedMode,
      difficulty: map.training.cooperative ? soloTier : ctx.settings.difficulty || map.training.defaultDifficulty,
      onExit(message) {
        solo = null;
        dragButton.hidden = true;
        menus.go('training', true);
        label('training-status', message || '');
      },
    });
    return solo.join('quick');
  }
  const adapter = mapSceneAdapter(map.clientScene);
  const request = trainingRequest = new AbortController();
  const { signal } = request;
  let scene, world, presentation, flight;
  trainingPicker.setDisabled(true);
  $('training-start').disabled = true;
  matchLoading.begin(map.name, '单人训练', { message: '正在读取地图配置', cancelLabel: '取消加载', onCancel: cancelTraining });
  // Reserve the user gesture for mouse capture like online deployment.
  engine.prepareDeployment();
  try {
    const mapData = adapter === nativeScene ? null : await loadTrainingMap(map, AbortSignal.any([signal, AbortSignal.timeout(12000)]));
    signal.throwIfAborted();
    // A cancelled room's decoder may still be releasing the shared world.
    await session.scene.mount;
    signal.throwIfAborted();
    scene = await adapter.prepare({
      engine, mapData, signal, room: { mapName: map.name },
      onProgress: progress => matchLoading.progress(progress),
    });
    signal.throwIfAborted();
    matchLoading.update(90, '正在准备人机路线');
    world = adapter.prepareTrainingWorld?.(engine, mapData);
    flight = prepareTrainingFlight(engine.debug);
    // Native training has no room event to install the map's pause and board labels.
    presentation = prepareTeamHud({ engine, room: {
      mapId: map.id, mapName: map.name, modeName: "团队死斗", scoreLimit: ctx.match.scoreLimit || 40,
    } }, { nativeTraining: true });
    activeTraining = { scene, world, presentation, flight, mapName: map.name };
    engine.deploymentRequested = false;
    menus._act('deploy', 1);
    matchLoading.finish();
  } catch (failure) {
    activeTraining = null;
    disposeAdapter(presentation);
    disposeAdapter(flight);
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

const originalKey = menus._key;
menus._key = function (event) {
  const picker = this.page === 'online' ? onlinePicker : this.page === 'training' ? trainingPicker : null;
  if (!event.altKey && !event.metaKey && !event.ctrlKey && picker &&
      ['ArrowLeft', 'ArrowRight'].includes(event.code) &&
      picker.move(document.activeElement, event.code === 'ArrowLeft' ? -1 : 1)) {
    if (picker === onlinePicker) syncModeSelection(); else renderTrainingDifficultyTabs();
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
    menus.root.dataset.bg = session.room ? "dim" : "menu";
    page.querySelector("[data-nav]:not([hidden]):not(:disabled)")?.focus({ preventScroll: true });
    updateLoadout();
  },
  onBack() {
    if (session.busy) { void leave(); return; }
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
      if (picker === onlinePicker) syncModeSelection(); else renderTrainingDifficultyTabs();
    }
  });
}

const originalResume = menus.cb.onResume,
  originalQuit = menus.cb.onQuit,
  originalAgain = menus.cb.onAgain;
menus.cb.onResume = () => (engine.active ? resume() : originalResume());
menus.cb.onQuit = () => {
  if (solo && menus.page === "end") return leave().then(() => menus.go("main"));
  if (engine.active) return leave();
  try { originalQuit(); }
  finally {
    releaseTraining();
    engine.resetNativeScene();
  }
};
menus.cb.onAgain = () => {
  if (solo) return solo.leave().then(startTraining);
  if (engine.active) {
    openRoom();
    return;
  }
  originalAgain();
};
const progression = installNativeProgress({
  gh: engine.gh, account,
  onLoadoutChange() {
    if (engine.active && session.room) updateLoadout();
  },
});
installWeaponChallenges({ gh: engine.gh, progression, account });
const access = new ToyWeaponAccess(account, undefined, { localDev });
onlineKills.progression = progression;
const toyMenus = installToyMenus({ account, engine, progression, access, localDev, router });
installWeaponGate({ access, engine, progression, authorize: toyMenus.authorize, router });
installMenuPages(menus, document, () => activeTraining?.mapName);
installMWLobby({ menus, account });
const trainingKills = installTrainingKills({ gh: engine.gh, account, progression, isOnline: () => engine.active });
function saveKills() {
  trainingKills.sample();
  void account.flush();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (solo?.inMatch && engine.gh.G.state === "playing") engine.pause();
    saveKills();
  }
});
addEventListener("pagehide", saveKills);

function updateLoadout() {
  const canEquip = globalThis.GHWeaponChallenges?.canEquipWeapon?.(ctx.settings.primary) ?? access.canUse(ctx.settings.primary);
  if (!canEquip) {
    ctx.settings.primary = DEFAULT_PRIMARY_WEAPON;
  }
  label("online-loadout", (WEAPON_DISPLAY_NAMES[ctx.settings.primary] || WEAPON_DISPLAY_NAMES[DEFAULT_PRIMARY_WEAPON]) + " ›");
  const loadout = engine.loadoutCommand(ctx.settings.primary);
  const loadoutKey = JSON.stringify(loadout);
  if (engine.active && session.room && net.writer && !session.busy && engine.loadoutKey !== loadoutKey) {
    engine.loadoutKey = loadoutKey;
    engine.primary = engine.supportedPrimary(ctx.settings.primary);
    if (!inMatch()) {
      engine.resetArsenal(engine.primary);
      engine.applySpecs();
    }
    if (!inMatch()) command(loadout);
    else {
      const { type, weapon, ...fields } = loadout;
      command({ type: "loadout", ...fields });
    }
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
  try {
    return await requireToyIdentity({ account, authorize: toyMenus.authorize, promptLogin: () => { if (menus.page === "online") showBilibiliLoginPrompt(); }, localDev });
  } finally {
    identityAuthBusy = false;
    setJoinBusy();
  }
}
async function openOnlineLobby() {
  if (session.room || engine.active) return openRoom();
  openRoom();
  lobby.clearError();
  if (localDev) {
    status("本地开发模式（免 Toy 登录），可直接快速加入或创建房间。");
    return;
  }
  status("正在确认 B站登录状态并等待授权…");
  try {
    await authorizePlayer();
    lobby.clearError();
    status("B站身份已确认。请选择房间、快速加入或创建房间。");
  } catch (failure) {
    error(failure.message);
    status("登录并授权 B站身份后才能进入联机房间。点击加入或创建可再次授权。");
  }
}
function resume(drag = false) {
  if (!inMatch()) return openRoom();
  solo?.net.setPaused(false);
  engine.lastUpdateAt = null;
  engine.gh.G.state = "playing";
  ctx.hud.show(null);
  if (drag) engine.enableDrag();
  else {
    engine.dragMode = false;
    engine.dragActive = false;
    engine.releaseDrag();
    engine.lock({ fallbackToDrag: true });
  }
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
    if (solo || session.room || session.busy) void leave().then(openTraining);
    else openTraining();
  },
  "training-back": () => menus.back(),
  "training-start": startTraining,
  ...(multiplayerEnabled ? {
    online: () => void openOnlineLobby(),
    "online-back": () => menus.back(),
    "online-quick": () => join("quick"),
    "online-create": () => join("create"),
    "online-refresh": lobby.refresh,
    "online-next": () => session.start(),
    "online-team-a": () => { if (session.room && !inMatch() && net.writer) void command({ type: "team", team: 0 }); },
    "online-team-b": () => { if (session.room && !inMatch() && net.writer) void command({ type: "team", team: 1 }); },
    "online-leave": leave,
    "online-resume": () => resume(),
    "online-drag": () => resume(true),
    "online-gunsmith": () => router.go("gunsmith", { returnTo: "online", onReturn: updateLoadout }),
  } : {}),
}, { sound: "click" });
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
