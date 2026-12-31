import { requestPointerLock } from './pointer-lock.js';
import { mapProfile } from './maps/map-profiles.js';
import { standaloneSceneSupported } from './maps/standalone.js';
import { trainingAdapter } from './training-modes.js';
import { createMatchLayer, overlayStyles } from './match-layer.js';

// Roll out by capability and by entry point, not by a list of map names.
// Release pages require explicit opt-in until the device matrix is complete.
export function usesTrainingEngine({ map, mode, preview, renderer, independent = false }) {
  const adapter = trainingAdapter(mode?.id, map?.training);
  if (!adapter || (adapter.classic && !independent)) return false;
  if (!independent && !(renderer === 'standalone' || (renderer == null && preview === true))) return false;
  if (!map?.training || !standaloneSceneSupported(map)) return false;
  return !adapter.actorSet || mapProfile(map.id, map.version).actorSet === adapter.actorSet;
}

// Some embedded pages report hasFocus() as false even when accepting input.
// Only defer deployment after an actual loss of focus since the start gesture.
export function watchTrainingFocus(win, signal) {
  let blurred = false;
  win.addEventListener('blur', () => { blurred = true; }, { signal });
  win.addEventListener('focus', () => { blurred = false; }, { signal });
  return () => blurred;
}

// A small launcher is loaded with the original menu. Acquire the gesture here,
// before importing the scene, and keep a single owner until teardown completes.
export function createHostedTraining(options) {
  const { runtime, loading, map, mode, onExit } = options;
  const { ctx, game, devices } = runtime;
  const controller = new AbortController(), { signal } = controller;
  const screen = createMatchLayer(runtime, signal);
  const { layer, target, root } = screen;
  target.setAttribute('aria-label', mode.name + ' · ' + map.name);
  let gameView, watchdog, captured = false, started = false;
  if (options.preview) layer.stats = () => gameView?.stats();

  function close(message, home = false) {
    if (signal.aborted) return;
    controller.abort();
    clearTimeout(watchdog);
    // A cancelled or refused launcher never owned the host's controls or overlay.
    if (!screen.borrowed) return onExit(message, home);
    try {
      gameView?.dispose();
    } finally {
      if (document.pointerLockElement === target) document.exitPointerLock();
      screen.dispose(() => { game.state = 'menu'; });
      loading.hide();
      ctx.audio.music.menu(true);
      onExit(message, home);
    }
  }
  function fail(error) {
    if (!signal.aborted) {
      console.warn('单人训练加载失败', error);
      close(error?.name === 'TimeoutError' ? '加载训练超时，请重试。' :
        /[一-龥]/.test(error?.message) ? error.message : '进入训练失败，请重新部署。');
    }
  }
  function loadingRound() {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => fail(new DOMException('timeout', 'TimeoutError')), 90000);
    loading.begin(map.name, mode.name, { message: '正在准备单人训练', cancelLabel: '取消加载',
      onCancel: () => close('已取消加载') });
    game.state = 'loading';
    ctx.hud.menus.show(null);
    ctx.audio.music.menu(false);
    layer.hidden = false;
  }
  async function start() {
    if (started || signal.aborted) return;
    started = true;
    try {
      // Claim the shared canvas before changing any native state, including input.
      screen.borrow();
      const blurred = watchTrainingFocus(window, signal);
      screen.bindInput(portrait => gameView?.rotate(portrait));
      if (!screen.attach()) throw Error('当前画面正在使用中。');
      document.addEventListener('pointerlockchange', () => {
        const held = document.pointerLockElement === target;
        if (loading.active && !loading.finishing) {
          if (held) loading.cancelButton.textContent = '按 Esc 取消加载';
          else if (captured && !document.hidden && document.hasFocus() && devices?.effective === 'keyboard') {
            // Esc may be consumed by the browser when leaving pointer lock.
            close('已取消加载');
          }
        }
        captured = held;
      }, { signal });
      loadingRound();
      if (devices?.effective === 'keyboard') {
        // Mouse capture can be denied by the embedding page. The same scene
        // then offers a retry on click and drag aiming, without opening pause.
        void requestPointerLock(target, { signal }).catch(() => {});
      }
      const adapter = trainingAdapter(mode.id, map.training);
      const [engine, createModeView] = await Promise.all([
        import('./hosted-training-game.js'), adapter.view?.(),
        overlayStyles(root, signal, adapter.style, '训练界面加载失败，请重试。'),
      ]).catch(cause => {
        if (cause instanceof TypeError)
          throw Error('训练模块加载失败，请重试。若问题持续，请刷新页面。', { cause });
        throw cause;
      });
      if (signal.aborted) return;
      gameView = engine.createHostedTrainingGame({
        ...options, root, target, layer, signal, fail, createModeView, adapter, blurred, loadingRound,
        presented() { clearTimeout(watchdog); loading.finish(); },
      });
      await gameView.prepare();
      // The map is ready. Waiting for focus or landscape is user time, not
      // a stalled download. The match manages its own join timeout.
      if (gameView.stage === 'ready') clearTimeout(watchdog);
    } catch (error) { fail(error); }
  }
  function play(replay) {
    if (signal.aborted || gameView?.stage !== (replay ? 'over' : 'paused')) return;
    return gameView.play(replay).catch(fail);
  }
  return { mapName: map.name, start, resume: () => play(false), again: () => play(true),
    quit: () => close('', true), cancel: () => close('已取消加载') };
}
