import { clearInputState } from './desktop-input.js';
import { createInputDevices } from './input-devices.js';
import { GyroAim } from './gyro-aim.js';
import { createOrientationOverlay, toggleTouchFullscreen } from './touch-controls.js';
import { defaultLayout, normalizeLayout, saveLayout, LAYOUT_KEY } from './touch-layout.js';

// The match layer owns pointer lock, combat gestures and aiming. The lobby
// supplies editable preferences and a single orientation gate across both.
function createMenuTouch(runtime, devices) {
  const { doc, win, storage, handheld, events: { signal } } = devices;
  const overlay = createOrientationOverlay(doc, resize, () => runtime.ctx.hud.menus.cb.onQuit(), runtime.container);
  const { rotate, rotateQuitButton, rotateStatus, safeBounds } = overlay;
  const utility = doc.createElement('div'), fullscreen = doc.createElement('button');
  utility.className = 'touch-utility';
  fullscreen.type = 'button';
  fullscreen.className = 'touch-button';
  fullscreen.dataset.action = 'fullscreen';
  fullscreen.textContent = '全屏';
  fullscreen.hidden = !(doc.documentElement.requestFullscreen || doc.documentElement.webkitRequestFullscreen);
  fullscreen.addEventListener('click', () => toggleTouchFullscreen(doc, runtime), { signal });
  utility.append(fullscreen);
  doc.body.append(safeBounds, utility, rotate);

  // The settings page can request permission and probe the sensor. Only the
  // currently running match may use motion samples to turn the camera.
  const gyro = new GyroAim({ win, storage, canAim: () => false });
  let saved, matchOrientation;
  try { saved = JSON.parse(storage?.getItem(LAYOUT_KEY)); } catch {}
  const touch = {
    ...overlay, gyro, handheld, viewport, setDevice, watchMatchOrientation,
    customLayout: saved?.version === 1,
    layout: normalizeLayout(saved, Math.max(win.innerWidth, win.innerHeight), Math.min(win.innerWidth, win.innerHeight)),
    setLayout(value) {
      const { width, height } = viewport();
      touch.layout = normalizeLayout(value, width, height);
      touch.customLayout = true;
      return saveLayout(storage, touch.layout);
    },
    deactivate: () => gyro.stop(), suspend: () => gyro.stop(),
  };
  function viewport() {
    const rect = safeBounds.getBoundingClientRect();
    return rect.width && rect.height ? rect : { left: 0, top: 0, width: win.innerWidth, height: win.innerHeight };
  }
  function resize() {
    if (signal.aborted) return;
    const portrait = (touch.enabled || handheld) && win.innerHeight > win.innerWidth;
    const changed = portrait !== touch.portrait;
    touch.portrait = portrait;
    doc.body.classList.toggle('touch-portrait', portrait);
    rotate.hidden = !portrait;
    rotateQuitButton.hidden = !matchOrientation;
    utility.hidden = !touch.enabled || portrait || !!matchOrientation;
    if (!portrait) rotateStatus.textContent = '';
    if (!touch.customLayout) {
      const { width, height } = viewport();
      touch.layout = defaultLayout(Math.max(width, height), Math.min(width, height));
    }
    if (!changed) return;
    if (portrait) void touch.tryAutoLandscape({ interactive: false });
    matchOrientation?.(portrait);
  }
  function setDevice() {
    touch.enabled = devices.effective === 'touch';
    doc.body.classList.toggle('touch-device', touch.enabled || handheld);
    gyro.setTouchSelected(touch.enabled && !matchOrientation);
    resize();
  }
  function watchMatchOrientation(listener, lifetime) {
    lifetime.throwIfAborted();
    matchOrientation = listener;
    gyro.setTouchSelected(false);
    resize();
    lifetime.addEventListener('abort', () => {
      if (matchOrientation !== listener) return;
      matchOrientation = null;
      setDevice();
    }, { once: true, signal });
  }
  for (const type of ['resize', 'orientationchange', 'gh-container-change'])
    win.addEventListener(type, resize, { signal });
  win.visualViewport?.addEventListener('resize', resize, { signal });
  win.screen?.orientation?.addEventListener?.('change', resize, { signal });
  doc.addEventListener('fullscreenchange', resize, { signal });
  doc.addEventListener('visibilitychange', () => gyro.sync(), { signal });
  signal.addEventListener('abort', () => {
    gyro.setTouchSelected(false);
    for (const element of [rotate, safeBounds, utility]) element.remove();
    doc.body.classList.remove('touch-device', 'touch-portrait');
  }, { once: true });
  setDevice();
  return touch;
}

export function createShellInput(runtime, { doc = document } = {}) {
  const devices = createInputDevices(doc);
  const touch = createMenuTouch(runtime, devices);
  // Keep the same release boundary as createMatchLayer. No gameplay handlers
  // on the lobby canvas, and never unlock another surface's pointer here.
  const input = {
    keys: new Set(), down: new Set(), up: new Set(),
    touchKeys: new Set(), touchDown: new Set(), touchUp: new Set(),
    unlock() { clearInputState(input); },
  };
  input.unlock();
  Object.assign(runtime, { input, devices, touch });
  devices.bind(runtime, input.unlock, { menuOnly: true });
  function dispose() {
    if (devices.events.signal.aborted) return;
    devices.dispose();
    input.unlock();
    delete doc.body.dataset.inputMode;
    doc.body.classList.remove('input-keyboard', 'input-touch', 'input-gamepad');
  }
  return { input, devices, touch, dispose };
}
