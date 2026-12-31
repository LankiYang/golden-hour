import "./content-adapters.js";
import { prepareOnlineActors, prepareOnlinePresentation, previewOnlineActors, previewOnlineEngine } from "./online-presentation.js";
import { installMenuScore } from "./menu-score.js";
import { Engine } from "./engine.js";
import { createNativeReports } from './native-report.js';
import { createSoloSession } from "./solo-session.js";
import { classicTraining, prepareClassicTraining } from './classic-training.js';
import { installTrainingKills } from "./training-kills.js";

// Compatibility code is injected by bootstrap.js. The independent entry never
// imports the old engine, its simulation loop or its native report adapters.
export function createLegacyPlay({ runtime, account, net, router, matchLoading, dragButton, query, inMatch }) {
  const { ctx, game } = runtime;
  const previewScene = previewOnlineActors(location.hostname, query.get("online"));
  const previewActors = previewScene || previewOnlineActors(location.hostname, query.get("actors"));
  const menus = ctx.hud.menus;
  const engine = new Engine(net, { runtime });
  installMenuScore(ctx.audio);
  let trainingRequest = null, activeTraining = null, solo = null;
  let progression, trainingPicker, nativeReports, trainingKills;

  function bind(options) {
    ({ progression, trainingPicker } = options);
    trainingKills = installTrainingKills({ runtime, account, progression, isOnline: options.isOnline });
    nativeReports = createNativeReports({
      runtime, engine, progression,
      classic: () => activeTraining && { mapName: activeTraining.mapName, confirmedKills: trainingKills.confirmedKills },
    });
    return nativeReports;
  }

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

  function showRoom() {
    engine.stopInput();
    engine.dragActive = false;
    engine.input.unlock();
    engine.input.keys.clear();
    game.state = inMatch() ? "paused" : "menu";
  }

  function resume(drag) {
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

  return {
    engine, bind, showRoom, resume, startTraining,
    bindMenuActions(actions) {
      for (const [key, act] of Object.entries(actions)) {
        const fallback = menus.cb[key];
        menus.cb[key] = () => {
          const result = act();
          if (result !== false) return result;
          try { return fallback(); }
          finally { if (key === 'onQuit') { releaseTraining(); engine.resetNativeScene(); } }
        };
      }
    },
    useOnlineGame: previewOnlineEngine(location.hostname, query.get("online")),
    preparePresentation: previewScene ? prepareOnlinePresentation : previewActors ? prepareOnlineActors : undefined,
    attachPreview(room) {
      if (!room || !previewActors) return;
      room.actorStats = () => engine.onlineActorView?.stats() ?? null;
      if (previewScene) room.weaponStats = () => engine.onlineViewmodel?.stats() ?? null;
    },
    get solo() { return solo; },
    get trainingMapName() { return activeTraining?.mapName; },
    get busy() { return !!trainingRequest; },
    cancelTraining,
    prepareReport() { void nativeReports.prepare(); },
    sample() { trainingKills.sample(); },
    pauseIfHidden() { if (solo?.inMatch && game.state === "playing") engine.pause(); },
  };
}
