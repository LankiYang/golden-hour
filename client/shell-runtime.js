import { presentInitialMenu, installMenuLayout } from './menu-layout.js';
import { preloadLobbyCards } from './ui/lobby-theme.js';
import { startupPolicy } from './performance-policy.js';
import { loadStandaloneThree } from './three-runtime.js';
import { installToyContainer } from './toy-container.js';
import { installRuntimeDiagnostics } from './runtime-diagnostics.js';
import { createShellSettings, installShellSettings } from './shell-settings.js';
import { createShellProgress } from './shell-progress.js';
import { createShellArt } from './shell-art.js';
import { createShellFinishes } from './shell-finishes.js';
import { createShellAudio } from './shell-audio.js';
import { createShellMenus } from './shell-menus.js';
import { createShellInput } from './shell-input.js';
import { installShellProfile } from './shell-profile.js';
import { installShellGunsmith } from './shell-gunsmith.js';
import { installGunsmithPreview } from './shell-preview.js';
import { createShellStage } from './shell-stage.js';
import { startGame } from './pvp.js';

function startup(doc, progress, text) {
  doc.getElementById('ltxt').textContent = text;
  doc.getElementById('lpct').textContent = progress + '%';
  doc.querySelector('#lbar b').style.transform = 'scaleX(' + progress / 100 + ')';
}

// Both match types own their HUD while they borrow the surface. Only the
// currently presented pause or report page may give focus back to the menu.
export function createShellHud(game, doc) {
  let timer;
  const hud = {
    show(screen) { hud.menus.show(screen); },
    hint(message, seconds = 4) {
      const hint = doc.getElementById('hint');
      hint.textContent = message;
      hint.classList.add('on');
      clearTimeout(timer);
      timer = setTimeout(() => hint.classList.remove('on'), seconds * 1000);
    },
    cb: {
      onMatchEnd() {
        game.state = 'over';
        hud.show('end');
      },
    },
  };
  return hud;
}

export async function bootEngine(doc = document) {
  const win = doc.defaultView, { navigator } = win;
  const policy = startupPolicy({
    coarse: win.matchMedia('(pointer: coarse)').matches, mobile: navigator.userAgentData?.mobile,
    userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints,
    devicePixelRatio: win.devicePixelRatio,
  });
  const version = doc.documentElement.dataset.bundle;
  const game = { state: 'menu' }, player = { name: '干员' };
  const hud = createShellHud(game, doc);
  const ctx = { hud, player, settings: createShellSettings({ policy }) };
  const runtime = {
    independent: true, game, player, policy, ctx,
    configureSession(metrics) { runtime.network = metrics; },
  };
  const cleanups = [];
  function dispose() {
    while (cleanups.length) cleanups.pop()();
  }
  try {
    cleanups.push(installMenuLayout(win, doc));
    // The fullscreen service and diagnostics are shared with the platform.
    // Neither owns an engine, a player profile or a game session.
    runtime.container = installToyContainer({ win, doc });
    cleanups.push(runtime.container.stop);
    runtime.diagnostics = installRuntimeDiagnostics({ win, doc, version, profile: policy.mobile ? 'mobile' : 'desktop' });
    cleanups.push(runtime.diagnostics.dispose);
    await presentInitialMenu(async () => {
      startup(doc, 15, '正在准备大厅');
      const three = loadStandaloneThree();
      preloadLobbyCards();
      runtime.art = createShellArt(runtime, { doc });
      runtime.swatches = runtime.art.swatches;
      hud.sil = runtime.art.sil;
      runtime.progressBridge = createShellProgress(runtime);
      runtime.weaponBuild = runtime.progressBridge.weaponBuild;
      runtime.weaponCamo = createShellFinishes();
      cleanups.push(runtime.weaponCamo.dispose);
      ctx.audio = createShellAudio(runtime, { doc });
      cleanups.push(ctx.audio.dispose);
      runtime.menus = hud.menus = createShellMenus(runtime, { doc });
      cleanups.push(runtime.menus.dispose);
      const controls = createShellInput(runtime, { doc });
      cleanups.push(controls.dispose);
      installShellSettings(runtime, { doc });
      installShellProfile(runtime, { doc });
      installShellGunsmith(runtime, { doc });
      startup(doc, 45, '正在初始化画面');
      runtime.three = await three;
      hud.show('menu');
      // Authorize and constrain the saved kit before the lobby asks for a
      // weapon. No match can start while presentInitialMenu still owns focus.
      cleanups.push(await startGame(runtime));
      startup(doc, 72, '正在准备干员');
      runtime.stage = await createShellStage(runtime, { doc });
      cleanups.push(runtime.stage.dispose);
      runtime.gunsmithPreview = installGunsmithPreview(runtime, { doc });
      cleanups.push(runtime.gunsmithPreview.dispose);
      startup(doc, 100, '准备就绪');
    }, doc);
    win.addEventListener('pagehide', event => { if (!event.persisted) dispose(); });
    return runtime;
  } catch (error) {
    dispose();
    throw error;
  }
}
