import { requestFullscreenElement } from "./screen-orientation.js";
import { Connection } from "./net.js";
import { installMenuPages } from './menu-layout.js';
import { loadApiConfig } from "./api-config.js";
import { createOnlineLobby, difficultyLabel } from "./online-lobby.js";
import { createHostedTraining, usesTrainingEngine } from "./hosted-training.js";
import { RoomSession } from "./room-session.js";
import { mapLoader } from "./room-scene.js";
import { MatchLoading } from './match-loading.js';
import { createTrainingPicker } from "./training-picker.js";
import { ToyAccount } from "./toy-account.js";
import { isLocalDevSession, requireToyIdentity, showBilibiliLoginPrompt } from "./toy-play-auth.js";
import { OnlineKills } from "./online-kills.js";
import { installToyMenus } from "./toy-menu.js";
import { installTouchSettings } from "./touch-settings.js";
import { installInputSettings } from "./input-settings.js";
import { installNativeProgress } from "./native-progress.js";
import { installWeaponChallenges } from "./rpk-challenges.js";
import { ToyWeaponAccess, installWeaponGate } from "./toy-weapons.js";
import { DEFAULT_PRIMARY_WEAPON, WEAPON_DISPLAY_NAMES } from "./weapon-catalog.js";
import { createMenuRouter } from "./ui/menu-router.js";
import { configureMenuSlots } from "./ui/menu-slots.js";
import { installMWLobby } from "./ui/lobby-theme.js";

export async function startGame(runtime, createLegacyPlay) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const net = new Connection();
  const account = new ToyAccount();
  const localDev = isLocalDevSession({ account });
  const onlineKills = new OnlineKills(account);
  const query = new URLSearchParams(location.search);
  // A loopback QA server can still enforce Toy login for multiplayer.
  // Selecting a renderer is entirely separate from granting an identity.
  const trainingPreview = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  const multiplayerEnabled = document.documentElement.dataset.apiOrigin !== "";
  let identityAuthBusy = false;
  const { ctx, devices, touch } = runtime;
  runtime.progressBridge?.bindAccount?.(account);
  runtime.configureSession(net.metrics);
  const menus = ctx.hud.menus;
  const router = menus._router ?? createMenuRouter(menus);
  const matchLoading = new MatchLoading({ cancel: () => void leave() });
  installTouchSettings({ menus, controls: touch, router });
  installInputSettings({ menus, devices, controls: touch });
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
      { key: "resume", native: "resume" },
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
  const resumeButton = menuSlots.pause.resume;
  const pauseActions = [resumeButton, fullscreenResume, dragButton];
  const resumeLabel = resumeButton.querySelector("b");
  let resumeText;
  function showRecovery(active) {
    for (const item of pauseActions) item.disabled = active;
    if (active) resumeText = resumeLabel.textContent;
    resumeLabel.textContent = active ? "正在重连…" : resumeText;
  }
  function syncFullscreenResume() {
    fullscreenResume.hidden = devices?.effective !== "keyboard" ||
      !!(document.fullscreenElement || document.webkitFullscreenElement) ||
      document.fullscreenEnabled === false ||
      !(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  }
  syncFullscreenResume();
  document.addEventListener("fullscreenchange", syncFullscreenResume, { signal });
  document.addEventListener("webkitfullscreenchange", syncFullscreenResume, { signal });
  devices?.addEventListener("change", syncFullscreenResume, { signal });


  const origin = document.documentElement.dataset.apiOrigin;
  const legacy = createLegacyPlay?.({ runtime, account, net, router, matchLoading, dragButton, query, inMatch: () => inMatch() });
  // The renderer is a client of this session, never a second owner of
  // authentication, transport or progress.
  const useOnlineGame = !legacy || (multiplayerEnabled && legacy.useOnlineGame);
  const online = useOnlineGame ? new (await import('./online-game.js')).OnlineGame({
    net, runtime, account, router, getProgression: () => progression,
    changedAccount: () => onlineKills.changedAccount,
    gate: { canEquipWeapon: id => challenges.canEquipWeapon(id) },
    onError: error => session.fail(error),
  }) : legacy.engine;
  let hosted = null;
  const matchActive = () => !!(legacy?.engine.active || online.active || hosted);
  const session = new RoomSession({
    preparePresentation: legacy?.preparePresentation,
    net, engine: online, account, onlineKills, loading: matchLoading, authorize: authorizePlayer,
    getMap: mapLoader(origin, location.href),
    async config() {
      if (!useOnlineGame) legacy.prepareReport();
      const config = await loadApiConfig(origin, location.href);
      if (query.get("transport") === "webrtc" || document.documentElement.dataset.preferredTransport === "webrtc")
        config.preferredTransport = "webrtc";
      return config;
    },
    createUI(session) {
      return {
        ...createOnlineLobby({ menus, router, ctx, net, multiplayerEnabled, session, authorizing: () => identityAuthBusy }),
        joined: onJoined, left: onLeft, recovery: showRecovery,
      };
    },
  });
  const lobby = session.ui;
  if (useOnlineGame && $("online-room")) $("online-room").matchStats = () => online.stats();
  else legacy?.attachPreview($("online-room"));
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
      if (menus.page !== "main") menus.go("main");
      status("已退出房间。空位由人机接替。");
    }
  }
  const inMatch = () => (legacy?.solo ?? session).inMatch;
  const leave = () => (legacy?.solo ?? session).leave();
  const command = value => session.command(value);
  const join = (...args) => session.join(...args);

  const trainingPicker = createTrainingPicker({
    router, fallbackMap: runtime.trainingMap, getDifficulty: () => ctx.settings.difficulty,
    difficultyLabel, onStart: startTraining,
    onBack() {
      if (hosted) return hosted.cancel();
      if (legacy?.busy) { legacy.cancelTraining(); return; }
      if (legacy?.solo) { void legacy.solo.leave(); return; }
      menus.go("main");
      training?.focus({ preventScroll: true });
    },
  });

  async function startTraining({ map, mode, difficulty }) {
    if (legacy?.solo || hosted || legacy?.busy || session.room || session.busy) return;
    trainingPicker.status('');
    ctx.audio.init();
    if (runtime.borrowCanvas && usesTrainingEngine({
      map, mode, preview: trainingPreview, renderer: query.get('training'), independent: runtime.independent,
    })) {
      trainingPicker.setDisabled(true);
      hosted = createHostedTraining({
        runtime, account, progression, router, preview: trainingPreview, map, mode, difficulty, loading: matchLoading,
        gate: { canEquipWeapon: id => challenges?.canEquipWeapon?.(id) ?? access.canUse(id) },
        onExit(message, home) {
          hosted = null;
          trainingPicker.setDisabled(false);
          if (home || legacy) ctx.hud.show('menu');
          if (!home) menus.go('training', true);
          trainingPicker.status(message || '');
          toyMenus.render();
        },
      });
      return hosted.start();
    }
    if (legacy) return legacy.startTraining({ map, mode, difficulty });
    trainingPicker.status('当前地图或模式尚未就绪，请返回重试。');
  }

  router.registerHorizontal("online", (focused, delta) => {
    if (!onlinePicker.move(focused, delta)) return false;
    syncModeSelection();
    return true;
  });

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

  if (multiplayerEnabled) {
    router.registerPrefix("online-room:", roomId => {
      const entry = [...$("online-list").querySelectorAll("button[data-act]")]
        .find(button => button.dataset.act === "online-room:" + roomId);
      join("listed", roomId, ["countdown", "live"].includes(entry?.dataset.phase));
    }, { sound: "click" });
  }
  router.registerPrefix(onlinePicker.action + ":", mapId => {
    if (onlinePicker.select(mapId)) {
      menus.cb?.sound?.("click");
      syncModeSelection();
    }
  });

  const actions = {
    onResume() {
      if (hosted) return hosted.resume();
      if (matchActive()) return resume();
      return false;
    },
    onQuit() {
      if (hosted) return hosted.quit();
      if (legacy?.solo && menus.page === "end") return leave().then(() => menus.go("main"));
      if (matchActive()) return leave();
      return false;
    },
    onAgain() {
      if (hosted) return hosted.again();
      if (legacy?.solo) return legacy.solo.leave().then(trainingPicker.start);
      if (matchActive()) return openRoom();
      return false;
    },
  };
  if (legacy) legacy.bindMenuActions(actions);
  else menus.bindSession(actions);
  const progression = installNativeProgress({
    runtime, account,
    onLoadoutChange() {
      if (online.active && session.room) updateLoadout();
    },
  });
  const challenges = installWeaponChallenges({ runtime, progression, account });
  const access = new ToyWeaponAccess(account, undefined, { localDev });
  onlineKills.progression = progression;
  const toyMenus = installToyMenus({
    account, engine: { ctx, player: runtime.player, get active() { return matchActive(); } },
    progression, access, localDev, router,
  });
  installWeaponGate({ access, engine: legacy?.engine ?? { ctx }, progression, challenges, authorize: toyMenus.authorize, router, publish: !runtime.independent });
  runtime.progressBridge?.setWeaponPolicy?.(id => challenges.canEquipWeapon(id));
  const reports = legacy?.bind({ trainingPicker, progression, isOnline: matchActive });
  installMenuPages(menus, document, () => hosted?.mapName ?? legacy?.trainingMapName, reports);
  installMWLobby({ menus, account, router });
  function saveKills() {
    legacy?.sample();
    void account.flush();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      legacy?.pauseIfHidden();
      saveKills();
    }
  }, { signal });
  addEventListener("pagehide", saveKills, { signal });

  function updateLoadout() {
    const canEquip = challenges?.canEquipWeapon?.(ctx.settings.primary) ?? access.canUse(ctx.settings.primary);
    if (!canEquip) {
      ctx.settings.primary = DEFAULT_PRIMARY_WEAPON;
    }
    label("online-loadout", (WEAPON_DISPLAY_NAMES[ctx.settings.primary] || WEAPON_DISPLAY_NAMES[DEFAULT_PRIMARY_WEAPON]) + " ›");
    session.updateLoadout(ctx.settings.primary);
  }
  function openRoom() {
    if (useOnlineGame && online.active) online.showRoom();
    else if (legacy?.engine.active) legacy.showRoom();
    // Only the old HUD requires an intermediate host screen to restore
    // input. Enter the destination directly so the home page never paints
    // over the report or the room, even for a single transition frame.
    if (legacy) ctx.hud.show(inMatch() ? "pause" : "menu");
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
    if (session.room || online.active) return openRoom();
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
    // Keyboard, controller and touch shortcuts can bypass disabled buttons.
    if (!legacy?.solo && !session.canResume) return;
    if (useOnlineGame && !legacy?.solo) return online.resume(drag);
    legacy.resume(drag);
  }
  router.registerActions({
    "fullscreen-resume": () => {
      // Request lock first. Fullscreen may consume the click's activation.
      if (menus.page !== "pause" || session.recovering) return;
      menus.cb.onResume();
      void requestFullscreenElement().then(result => {
        if (!result.entered) ctx.hud.hint("当前窗口不允许全屏，可继续使用窗口模式。", 5);
      });
    },
    training: () => {
      if (legacy?.solo || session.room || session.busy) void leave().then(trainingPicker.open);
      else trainingPicker.open();
    },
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
  const ping = multiplayerEnabled && setInterval(() => {
    if (net.writer) net.send({ type: "ping", nonce: performance.now() }).catch(() => {});
  }, 1500);
  if (multiplayerEnabled && query.has("pvp")) void openOnlineLobby();
  return function releaseSession() {
    lifetime.abort();
    if (ping) clearInterval(ping);
  };
}
