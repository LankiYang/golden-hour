import { renderPixelRatio } from './performance-policy.js';
import { assertMatchCanvasReady } from './match-layer.js';
import { borrowRenderSurface } from './render-surface.js';
import { createTrainingScene } from './training-scene.js';
import { mountTrainingOverlay } from './training-overlay.js';
import { createTrainingHud } from './training-hud.js';
import { withTacticalDisplay } from './training-tactics.js';
import { createControls } from './training-controls.js';
import { createEffectsAudio } from './training-audio.js';
import { hostedWeaponCamo } from './hosted-training-loadout.js';

// Project the native menu preferences into a round. No writes back from the
// independent engine, even if the device changes in the middle of a match.
export function hostedInput({ devices, touch }) {
  const byCode = devices?.keyBindings?.byCode;
  return {
    bindings: byCode && new Map(Array.from(byCode, ([code, action]) => [code, action.id])),
    layout: touch?.customLayout ? touch.layout : undefined, gyro: touch?.gyro?.preferences,
    preferences: devices?.preferences, initialDevice: devices?.effective,
  };
}

// Match the host's current post-processing targets. A native resize
// releases GPU targets, so only ask for one if the canvas no longer fits.
export function restoreTrainingSurface({ three, gfx, policy, ctx }, viewport = globalThis) {
  const { renderer } = gfx;
  if (gfx.q) renderer.shadowMap.type = gfx.q.soft ? three.PCFSoftShadowMap : three.BasicShadowMap;
  const { innerWidth: width, innerHeight: height, devicePixelRatio } = viewport;
  if (!(width > 0 && height > 0)) return;
  const ratio = renderPixelRatio({ scale: gfx._renderScale ?? ctx.settings.renderScale, width, height,
    devicePixelRatio, mobile: policy.mobile, pixelBudget: policy.renderPixelBudget });
  const canvas = renderer.domElement;
  if (renderer.getPixelRatio() !== ratio || canvas.width !== Math.floor(width * ratio) ||
      canvas.height !== Math.floor(height * ratio) || canvas.width !== gfx.size.x || canvas.height !== gfx.size.y)
    gfx.resize();
}

export function trainingFov(degrees, aspect) {
  const horizontal = Number.isFinite(degrees) ? degrees : 100;
  return 360 / Math.PI * Math.atan(Math.tan(horizontal * Math.PI / 360) / Math.max(1, aspect));
}

// The host owns the round, menu and frame clock. Both game types borrow
// the same canvas and use the same HUD, controls, sound and mode visuals.
export function createMatchView({
  runtime, root, target, signal, adapter, createModeView, onProgress, onPause, interact, networked = false,
}) {
  assertMatchCanvasReady(runtime);
  const { ctx, three: THREE, gfx, policy, devices } = runtime;
  const { cooperative, classic } = adapter;
  const progress = step => { if (!signal.aborted) onProgress?.(step); };
  const scale = () => gfx._renderScale ?? ctx.settings.renderScale;
  let modeView, scene, surface, disposed = false;
  mountTrainingOverlay(root, classic);
  const overlay = root.querySelector('#hud'), standings = root.querySelector('#standings');
  const hud = withTacticalDisplay(createTrainingHud(root), signal, root, {
    cooperative, observer: () => scene?.watching,
    radar: (state, mark, observer) => modeView?.radar?.(state, mark, observer),
  });
  const input = createControls(target, onPause, signal, null, {
    root, cooperative, classic, getSettings: () => hostedInput(runtime),
  });
  const controls = {
    enable: input.enable, disable: input.disable, rearm: input.rearm,
    get device() { return input.device; },
    read(ads, zoom, dt, live, board) {
      const value = input.read(ads, zoom, dt, live, board);
      if (input.device === 'keyboard') {
        const { sens = 1, adsSens = .9, invertY } = ctx.settings;
        const gain = sens * (ads ? adsSens / .9 : 1);
        value.yawDelta *= gain;
        value.pitchDelta *= invertY ? -gain : gain;
      }
      return value;
    },
  };
  const audio = createEffectsAudio({ sharedContext: ctx.audio._engine?.ctx,
    volume: () => (ctx.settings.master ?? 1) * (ctx.settings.sfx ?? 1) });
  function dispose() {
    if (disposed) return;
    disposed = true;
    try { audio.dispose(); }
    finally {
      if (surface?.filters) {
        surface.filters.dispose();
        surface.filters = null;
      }
      overlay.remove();
      standings.remove();
      if (scene) scene.dispose();
      else { try { modeView?.dispose(); } finally { surface?.dispose(); } }
    }
  }
  try {
    surface = borrowRenderSurface({ THREE, renderer: gfx.renderer, policy, quality: gfx.quality,
      scale, restore: () => restoreTrainingSurface(runtime) });
    modeView = createModeView?.({
      THREE, gfx: surface.gfx, root: overlay, policy, signal, onProgress: progress, interact,
      device: () => controls.device,
      bindingLabel: id => devices?.keyBindings?.label(id),
      interactLabel: () => controls.device === 'gamepad' ? 'LB' :
        controls.device === 'touch' ? '点按' : devices?.keyBindings?.label('interact') ?? 'H',
    });
    scene = createTrainingScene({ THREE, surface, policy, audio, signal, weaponCamo: hostedWeaponCamo(runtime),
      modeView, teamActors: !cooperative, networked,
      viewFov: aspect => trainingFov(ctx.settings.fov, aspect), onProgress: progress });
    let appliedScale = scale();
    // Native settings and automatic quality changes can rebuild shadow
    // passes or change the pixel ratio even when the viewport is unchanged.
    function configure() {
      surface.configure();
      if (surface.gfx.quality !== gfx.quality) scene.quality(gfx.quality);
      surface.resize();
      appliedScale = scale();
    }
    return {
      scene, controls, hud, configure, dispose,
      syncGraphics() {
        if (surface.gfx.quality !== gfx.quality || appliedScale !== scale()) configure();
      },
      enableAudio() { audio.enable(true); },
      screen(stage, state) {
        const playing = stage === 'playing';
        overlay.hidden = !playing;
        if (playing) runtime.applyHudSettings?.(overlay, surface);
        hud.screen(stage, state);
        audio.setActive(playing);
      },
    };
  } catch (error) { dispose(); throw error; }
}
