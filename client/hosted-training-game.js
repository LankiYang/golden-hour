import { createTrainingSession } from './training-session.js';
import { createStandaloneMatch } from './standalone-match.js';
import { hostedTrainingLoadout } from './hosted-training-loadout.js';
import { createHostedTrainingProgress } from './hosted-training-progress.js';
import { createHostedTrainingReport } from './hosted-training-report.js';
import { showReportNotice, hideShotStats } from './round-hud.js';
import { createMatchView } from './match-view.js';
import { pausePage } from './match-pause-board.js';

export { hostedInput, restoreTrainingSurface, trainingFov } from './match-view.js';

export function createHostedTrainingGame({
  runtime, root, target, layer, loading, map, mode, difficulty, gate, router,
  signal, fail, presented, account, progression, createModeView, adapter, loadingRound, blurred = () => false,
}, { createView = createMatchView, openMatch = createStandaloneMatch, renderResult } = {}) {
  const { ctx, game, gfx, devices } = runtime;
  const { menus } = ctx.hud;
  const canvas = gfx.renderer.domElement;
  const { cooperative } = adapter;
  const addedCoopClass = cooperative && !document.body.classList.contains('coop-session');
  let session, view, lost = false, round, offPage, retryReport;
  const pause = pausePage(menus, map, mode, adapter);
  let prepared = false, waiting = false, disposed = false;
  const clock = { request: callback => requestAnimationFrame(callback),
    cancel: id => cancelAnimationFrame(id), now: () => performance.now() };

  function closeRound() {
    clearTimeout(retryReport);
    retryReport = null;
    const current = round;
    round = null;
    current?.progress?.dispose();
    current?.report?.dispose();
  }
  function hideAward(current) {
    if (current !== round || signal.aborted || !current.page ||
        menus.page !== 'end' || menus.pages.end !== current.page) return;
    if (cooperative) hideShotStats(current.page);
    else showReportNotice(current.page, true, menus);
  }
  function selection() {
    closeRound();
    const current = round = {};
    current.progress = createHostedTrainingProgress({
      account, progression, modeId: adapter.workerMode ?? mode.id, training: map.training,
      onOwnerChange(signed) {
        current.settlement = undefined;
        if (current === round) view?.hud?.clearUnlocks?.();
        if (current.started) return hideAward(current);
        // Never deploy a previous account's gear. A round already underway
        // or using the guest loadout can still finish without awards.
        if (!signed) return;
        queueMicrotask(() => {
          if (current === round && !signal.aborted) fail(Error('加载期间账号已切换，请重新选择配装。'));
        });
      },
    });
    const loadout = hostedTrainingLoadout(runtime, gate);
    current.report = createHostedTrainingReport({
      ctx, bridge: progression, cooperative, classic: adapter.classic, primary: loadout.weapon, swatches: runtime.swatches,
      heading: '单人训练 · ' + map.name, boardRule: adapter.pauseRule, renderResult,
      onUnlock(item) {
        if (current === round && !current.progress.changedAccount) view?.hud?.unlock?.(item);
      },
    });
    return loadout;
  }
  function displayReport(force = false) {
    if (!round || round.shown || session.stage !== 'over') return;
    const { state } = session;
    // The first over snapshot can precede the reliable final room. Wait for
    // the authoritative roster, without ever granting an award on a timeout.
    if (!force && state.room?.phase !== 'over') {
      retryReport ??= setTimeout(() => displayReport(true), 2000);
      return;
    }
    const current = round;
    current.shown = true;
    layer.hidden = true;
    try {
      // A fallback report is final too. Save confirmed kills before releasing
      // the reward listener, so a late roster cannot award XP or notify another HUD.
      current.progress.stopEvents();
      const changed = current.progress.changedAccount;
      if (!current.report.show(state, changed ? undefined : current.settlement, changed))
        return fail(Error('无法读取最终战绩，请重新部署。'));
      current.page = menus.pages.end;
      // HUD callbacks may themselves trigger an account refresh during show.
      if (!changed && current.progress.changedAccount) hideAward(current);
    }
    catch (error) { fail(error); }
  }
  function onEvent(event) {
    round.report.onEvent(event);
    const settlement = round.progress.onEvent(event);
    if (settlement) round.settlement = settlement;
    if (event.type === 'room' && event.phase === 'over') displayReport();
  }
  function refreshMenu() {
    if (session?.stage === 'paused' && menus.page === 'pause')
      pause.update(round.report.project(session.state));
    if (round?.page && menus.page === 'end' && round.progress.changedAccount) hideAward(round);
  }
  function screen(stage) {
    layer.dataset.stage = stage;
    const playing = stage === 'playing';
    if (round && (playing || stage === 'paused')) round.started = true;
    view.screen(stage, session?.state);
    if (playing) {
      presented();
    } else if (stage === 'paused') {
      presented();
      layer.hidden = true;
      game.state = 'paused';
      game.pausedAt = performance.now();
      ctx.hud.show('pause');
    } else if (stage === 'over') displayReport();
  }
  const obscured = () => document.hidden || blurred() || !!runtime.touch?.portrait;
  const suspended = () => lost || obscured();
  async function play(replay = false) {
    if (disposed || signal.aborted || obscured()) return;
    if (lost) {
      if (gfx.renderer.getContext().isContextLost()) return;
      view.scene.recover(session.inGame);
      lost = false;
    }
    // Keep the report usable if the tab or GPU cannot start another round.
    if (replay) loadingRound();
    view.configure();
    game.state = 'loading';
    menus.show(null);
    layer.hidden = false;
    view.enableAudio();
    return session.play(devices?.effective === 'touch', replay ? selection() : undefined);
  }
  function launch() {
    if (prepared && !waiting && !obscured() && !signal.aborted && session.stage === 'ready') {
      waiting = true;
      loading.present(() => { waiting = false; void play().catch(fail); });
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      closeRound();
      offPage?.();
      session?.dispose();
      pause.dispose();
    } finally {
      if (addedCoopClass) document.body.classList.remove('coop-session');
      view?.dispose();
    }
  }

  try {
    view = createView({ runtime, root, target, signal, adapter, createModeView,
      onProgress: step => loading.progress(step), onPause: () => session?.pause(), interact: () => session?.interact() });
    if (addedCoopClass) document.body.classList.add('coop-session');
    const { scene, hud, controls } = view;
    session = createTrainingSession({ openMatch, scene, controls, hud, clock, onEvent,
      suspended, visible: () => !loading.active && !layer.hidden,
      onScreen: screen, onError: fail });
    offPage = router.onVisibilityChange(refreshMenu);
    window.addEventListener('resize', () => {
      if (!lost && session.inGame) scene.redraw(true);
    }, { signal });
    window.addEventListener('pagehide', () => session.pause(), { signal });
    document.addEventListener('visibilitychange', launch, { signal });
    window.addEventListener('focus', launch, { signal });
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      lost = true;
      if (!session.inGame) return fail(Error('显卡连接已中断，请在画面恢复后重试。'));
      session.pause();
      scene.contextLost();
    }, { signal });
    return {
      async prepare() {
        if (disposed || signal.aborted) return;
        const { weapon, build, partner } = selection();
        await session.prepare({ map, modeId: mode.id, difficulty, weapon, build, partner });
        prepared = true;
        launch();
      },
      play, dispose,
      rotate(portrait) {
        if (portrait) session.pause();
        else launch(); // Start a prepared match, never resume a paused one.
      },
      get stage() { return session.stage; },
      stats() {
        const s = session.state;
        return { stage: session.stage, device: controls.device, ...scene.stats(), phase: s?.phase,
          mode: adapter.classic ? mode.id : s?.room?.modeId, objective: s?.room?.modeState?.hillIndex,
          ...(adapter.classic && { classic: s?.classic }),
          remaining: s?.timeLeft, deploying: s?.room?.deploying,
          tick: s?.tick, me: s?.me && { ...s.me }, scores: s?.scores.slice(),
          difficulty: s?.room?.difficulty, ads: s?.ads,
          ...(cooperative && { coop: s?.coop, zombies: s?.zombies }) };
      },
    };
  } catch (error) { dispose(); throw error; }
}
