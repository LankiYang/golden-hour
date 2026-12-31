import { requestFullscreenElement } from "./screen-orientation.js";
import { installMenuScore } from "./menu-score.js";
import { Connection } from "./net.js";
import { Engine } from "./engine.js";
import { installMenuPages } from './menu-layout.js';
import { createNativeReports } from './native-report.js';
import { loadApiConfig } from "./api-config.js";
import { createOnlineLobby, difficultyLabel } from "./online-lobby.js";
import { createHostedTraining, usesTrainingEngine } from "./hosted-training.js";
import { createSoloSession } from "./solo-session.js";
import { prepareOnlineActors, prepareOnlinePresentation, previewOnlineActors, previewOnlineEngine } from "./online-presentation.js";
import { RoomSession } from "./room-session.js";
import { mapLoader } from "./room-scene.js";
import { MatchLoading } from './match-loading.js';
import { createTrainingPicker } from "./training-picker.js";
import { classicTraining, prepareClassicTraining } from './classic-training.js';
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
import { createMenuRouter } from "./ui/menu-router.js";
import { configureMenuSlots } from "./ui/menu-slots.js";
import { installMWLobby } from "./ui/lobby-theme.js";

export async function startGame(runtime) {
  const net = new Connection();
  const engine = new Engine(net, { runtime });
  const account = new ToyAccount();
  const localDev = isLocalDevSession({ account });
  const onlineKills = new OnlineKills(account);
  const query = new URLSearchParams(location.search);
  // A loopback QA server can still enforce Toy login for multiplayer.
  // Selecting a renderer is entirely separate from granting an identity.
  const trainingPreview = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  const multiplayerEnabled = document.documentElement.dataset.apiOrigin !== "";
  let identityAuthBusy = false;
  const { ctx, devices, touch, game } = runtime;
  installMenuScore(ctx.audio);
  runtime.configureSession(net.metrics);
  const menus = ctx.hud.menus;
  const router = createMenuRouter(menus);
  let trainingRequest = null, activeTraining = null;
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
  document.addEventListener("fullscreenchange", syncFullscreenResume);
  document.addEventListener("webkitfullscreenchange", syncFullscreenResume);
  devices?.addEventListener("change", syncFullscreenResume);


  const origin = document.documentElement.dataset.apiOrigin;
  const previewScene = previewOnlineActors(location.hostname, query.get("online"));
  const previewActors = previewScene || previewOnlineActors(location.hostname, query.get("actors"));
  // The independent client takes over only the combat part of this room.
  // Never give a renderer its own identity, transport, or progress account.
  const previewGame = multiplayerEnabled && previewOnlineEngine(location.hostname, query.get("online"));
  const online = previewGame ? new (await import('./online-game.js')).OnlineGame({
    net, runtime, account, router, getProgression: () => progression,
    changedAccount: () => onlineKills.changedAccount,
    gate: { canEquipWeapon: id => challenges.canEquipWeapon(id) },
    onError: error => session.fail(error),
  }) : engine;
  const matchActive = () => engine.active || online.active;
  const session = new RoomSession({
    preparePresentation: previewScene ? prepareOnlinePresentation : previewActors ? prepareOnlineActors : undefined,
    net, engine: online, account, onlineKills, loading: matchLoading, authorize: authorizePlayer,
    getMap: mapLoader(origin, location.href),
    async config() {
      if (online === engine) void nativeReports.prepare();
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
  if (previewGame && $("online-room")) $("online-room").matchStats = () => online.stats();
  else if (previewActors && $("online-room")) {
    $("online-room").actorStats = () => engine.onlineActorView?.stats() ?? null;
    if (previewScene) $("online-room").weaponStats = () => engine.onlineViewmodel?.stats() ?? null;
  }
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
  let solo = null, hosted = null;
  const inMatch = () => (solo ?? session).inMatch;
  const leave = () => (solo ?? session).leave();
  const command = value => session.command(value);
  const join = (...args) => session.join(...args);

  const trainingPicker = createTrainingPicker({
    router, fallbackMap: runtime.trainingMap, getDifficulty: () => ctx.settings.difficulty,
    difficultyLabel, onStart: startTraining,
    onBack() {
      if (hosted) return hosted.cancel();
      if (trainingRequest) { cancelTraining(); return; }
      if (solo) { void solo.leave(); return; }
      menus.go("main");
      training?.focus({ preventScroll: true });
    },
  });

  function cancelTraining() {
    const request = trainingRequest;
    if (!request) return;
    // Keep the controls disabled until a decoder that cannot be interrupted
    // has finished releasing its resources.
    request.abort();
    matchLoading.hide();
    engine.cancelDeployment();
    trainingPicker.status('已取消加载');
  }

  function releaseTraining() {
    activeTraining?.dispose();
    activeTraining = null;
  }

  async function startTraining({ map, mode, difficulty }) {
    if (solo || hosted || trainingRequest || session.room || session.busy) return;
    trainingPicker.status('');
    ctx.audio.init();
    if (runtime.borrowCanvas && usesTrainingEngine({
      map, mode, preview: trainingPreview, renderer: query.get('training'),
    })) {
      trainingPicker.setDisabled(true);
      hosted = createHostedTraining({
        runtime, account, progression, router, preview: trainingPreview, map, mode, difficulty, loading: matchLoading,
        gate: { canEquipWeapon: id => challenges?.canEquipWeapon?.(id) ?? access.canUse(id) },
        onExit(message, home) {
          hosted = null;
          trainingPicker.setDisabled(false);
          ctx.hud.show('menu');
          if (!home) menus.go('training', true);
          trainingPicker.status(message || '');
          toyMenus.render();
        },
      });
      return hosted.start();
    }
    void nativeReports.prepare();
    if (mode !== classicTraining) {
      solo = createSoloSession({
        engine, account, progression, loading: matchLoading, map, mode, difficulty,
        onExit(message) {
          solo = null;
          trainingPicker.setDisabled(false);
          dragButton.hidden = true;
          menus.go('training', true);
          trainingPicker.status(message || '');
        },
      });
      trainingPicker.setDisabled(true);
      return solo.join('quick');
    }
    const request = trainingRequest = new AbortController();
    const { signal } = request;
    trainingPicker.setDisabled(true);
    matchLoading.begin(map.name, classicTraining.name, { message: '正在读取地图配置', cancelLabel: '取消加载', onCancel: cancelTraining });
    // Reserve the user gesture for mouse capture like online deployment.
    engine.prepareDeployment();
    try {
      activeTraining = await prepareClassicTraining({
        engine, map, signal, loading:matchLoading,
      });
      signal.throwIfAborted();
      engine.deploymentRequested = false;
      router.act('deploy', 1);
      matchLoading.finish();
    } catch (failure) {
      releaseTraining();
      if (!signal.aborted) {
        engine.cancelDeployment();
        matchLoading.hide();
        ctx.hud.show('menu');
        menus.go('training', true);
        trainingPicker.status(failure.name === 'TimeoutError' ? '读取地图配置超时，请重试。' : failure.message || '加载失败，请重试。');
      }
    } finally {
      trainingRequest = null;
      trainingPicker.setDisabled(false);
      trainingPicker.focus();
    }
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

  const originalResume = menus.cb.onResume,
    originalQuit = menus.cb.onQuit,
    originalAgain = menus.cb.onAgain;
  menus.cb.onResume = () => hosted ? hosted.resume() : matchActive() ? resume() : originalResume();
  menus.cb.onQuit = () => {
    if (hosted) return hosted.quit();
    if (solo && menus.page === "end") return leave().then(() => menus.go("main"));
    if (matchActive()) return leave();
    try { originalQuit(); }
    finally {
      releaseTraining();
      engine.resetNativeScene();
    }
  };
  menus.cb.onAgain = () => {
    if (hosted) return hosted.again();
    if (solo) return solo.leave().then(trainingPicker.start);
    if (matchActive()) {
      openRoom();
      return;
    }
    originalAgain();
  };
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
  installWeaponGate({ access, engine, progression, authorize: toyMenus.authorize, router });
  const nativeReports = createNativeReports({
    runtime, engine, progression,
    classic: () => activeTraining && { mapName: activeTraining.mapName, confirmedKills: trainingKills.confirmedKills },
  });
  installMenuPages(menus, document, () => hosted?.mapName ?? activeTraining?.mapName, nativeReports);
  installMWLobby({ menus, account, router });
  const trainingKills = installTrainingKills({ runtime, account, progression, isOnline: () => matchActive() || !!hosted });
  function saveKills() {
    trainingKills.sample();
    void account.flush();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (solo?.inMatch && game.state === "playing") engine.pause();
      saveKills();
    }
  });
  addEventListener("pagehide", saveKills);

  function updateLoadout() {
    const canEquip = challenges?.canEquipWeapon?.(ctx.settings.primary) ?? access.canUse(ctx.settings.primary);
    if (!canEquip) {
      ctx.settings.primary = DEFAULT_PRIMARY_WEAPON;
    }
    label("online-loadout", (WEAPON_DISPLAY_NAMES[ctx.settings.primary] || WEAPON_DISPLAY_NAMES[DEFAULT_PRIMARY_WEAPON]) + " ›");
    session.updateLoadout(ctx.settings.primary);
  }
  function openRoom() {
    if (previewGame && online.active) online.showRoom();
    else if (engine.active) {
      engine.stopInput();
      engine.dragActive = false;
      engine.input.unlock();
      engine.input.keys.clear();
      game.state = inMatch() ? "paused" : "menu";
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
    if (!solo && !session.canResume) return;
    if (previewGame && !solo) return online.resume(drag);
    solo?.net.setPaused(false);
    engine.lastUpdateAt = null;
    game.state = "playing";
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
      if (menus.page !== "pause" || session.recovering) return;
      menus.cb.onResume();
      void requestFullscreenElement().then(result => {
        if (!result.entered) ctx.hud.hint("当前窗口不允许全屏，可继续使用窗口模式。", 5);
      });
    },
    training: () => {
      if (solo || session.room || session.busy) void leave().then(trainingPicker.open);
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
  engine.addEventListener("lockerror", () => {
    dragButton.hidden = false;
    if (!inMatch()) return;
    menus.pages.pause.querySelector('[data-act="resume"] em').textContent = "点击后锁定鼠标 ›";
    ctx.hud.hint("点击「继续」锁定鼠标并返回战场；受限窗口可选择「拖动瞄准」。", 7);
  });
  engine.addEventListener("lockneeded", () => {
    dragButton.hidden = false;
    if (!engine.active || game.state !== "playing") return;
    ctx.hud.hint("点击画面开始瞄准 · Esc 打开战术菜单", 10);
  });
  engine.addEventListener("lock", ({ detail: locked }) => {
    if (locked) menus.pages.pause.querySelector('[data-act="resume"] em').textContent = "›";
    if (!locked && inMatch() && game.state === "playing") engine.pause();
  });
  if (multiplayerEnabled) setInterval(() => {
    if (net.writer) net.send({ type: "ping", nonce: performance.now() }).catch(() => {});
  }, 1500);
  if (multiplayerEnabled && query.has("pvp")) void openOnlineLobby();
}
