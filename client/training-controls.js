import { bindingLabel } from './key-bindings.js';
import { requestPointerLock } from './pointer-lock.js';
import { GyroAim } from './gyro-aim.js';
import { LAYOUT_KEY, canStartLook, touchLookDelta } from './touch-layout.js';
import { stickVector } from './touch-input.js';
import { trainingLayout, mountTrainingLayout } from './training-layout.js';
import { changePreferences, inputBuffer, trainingBindings, trainingPad, trainingPreferences } from './training-input.js';

export { inputBuffer };

export function createControls(canvas, onPause, signal, onResume, {
  root = canvas.ownerDocument, bindings: overrideBindings, initialDevice, getSettings, cooperative = false, classic = false,
} = {}) {
  const doc = canvas.ownerDocument, win = doc.defaultView;
  const hosted = root !== doc;
  const touch = root.querySelector('#touch'), move = root.querySelector('#move');
  const tip = root.querySelector('#tip'), input = inputBuffer(cooperative, classic), pointers = new Map();
  const listen = (target, type, fn) => target.addEventListener(type, fn, { signal });
  // GyroAim normally persists changes. Standalone settings stay on this page.
  const storage = { getItem(key) { return win.localStorage?.getItem(key); }, setItem() {} };
  let bindings = overrideBindings ?? trainingBindings(storage, cooperative, classic);
  function storedLayout() {
    try { return JSON.parse(storage.getItem(LAYOUT_KEY)); } catch {}
  }
  let saved = storedLayout();
  let bounds = { left: 0, width: win.innerWidth || 844, height: win.innerHeight || 390 };
  let layout = trainingLayout(saved, bounds);
  const pad = trainingPad(() => win.navigator.getGamepads?.(), cooperative, classic);
  let preferences = trainingPreferences(storage), automatic = initialDevice ?? 'keyboard';
  const device = () => preferences.mode === 'auto' ? automatic : preferences.mode;
  let active = false, locked = false, stick, request, resumeFrame, live, aiming, scoreboard;
  let awaitingLobbyLock = hosted, drag = false;
  let resumingFromPad = false, lookOwner, sprintButton;
  const stickPos = {}, turn = {};
  const gyro = new GyroAim({ win, storage, look: input.rotate,
    canAim: mode => active && live && !scoreboard && (mode === 'always' || aiming) });
  const placement = root.querySelector('#hud') && mountTrainingLayout(root, signal, configureLayout);
  placement?.measure();

  function clearGestures() {
    for (const [id, { el }] of pointers) {
      if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
    }
    pointers.clear();
    stick = lookOwner = null;
    sprintButton?.setAttribute('aria-pressed', 'false');
    sprintButton = null;
    move.firstElementChild.style.transform = '';
    input.reset();
    gyro.reset();
  }
  function configureLayout(patch, viewport = bounds) {
    if (active && device() === 'touch') clearGestures();
    bounds = viewport;
    if (patch) saved = { ...(saved?.version === 1 ? saved : {}), ...patch, version: 1 };
    layout = trainingLayout(saved, bounds);
    placement?.paint(layout);
  }
  function syncSettings(settings = {}) {
    bindings = settings.bindings ?? overrideBindings ?? trainingBindings(storage, cooperative, classic);
    preferences = settings.preferences ? changePreferences(preferences, settings.preferences) : trainingPreferences(storage);
    if (settings.initialDevice) initialDevice = settings.initialDevice;
    if (settings.gyro) gyro.save(settings.gyro);
    saved = settings.layout ?? storedLayout();
    configureLayout();
  }
  function clear(releaseLock = true) {
    clearGestures();
    live = aiming = scoreboard = false;
    locked = false;
    request?.abort();
    request = null;
    if (releaseLock && doc.pointerLockElement === canvas) doc.exitPointerLock();
  }
  function lockMouse() {
    if (drag) return;
    if (doc.pointerLockElement === canvas) { locked = true; return; }
    if (doc.pointerLockElement) { tip.hidden = false; return; }
    if (request) return;
    const pending = request = new AbortController();
    requestPointerLock(canvas, { signal: pending.signal }).catch(err => {
      if (active && err.name !== 'AbortError' && !locked && device() === 'keyboard') tip.hidden = false;
    }).finally(() => { if (request === pending) request = null; });
  }
  function activate() {
    touch.hidden = device() !== 'touch';
    tip.hidden = true;
    gyro.setTouchSelected(!touch.hidden);
    if (device() !== 'keyboard' || drag) {
      locked = false;
      tip.hidden = device() !== 'keyboard';
      if (doc.pointerLockElement === canvas) doc.exitPointerLock();
      return;
    }
    lockMouse();
  }
  function choose(next) {
    if (device() === next) return true;
    if (preferences.mode !== 'auto') return false;
    clear();
    if (next !== 'gamepad') pad.reset();
    automatic = next;
    activate();
    return true;
  }
  function configure(patch) {
    preferences = changePreferences(preferences, patch);
    if (active) {
      clear();
      pad.reset();
      activate();
    }
  }
  function key(event) {
    if (!active) return;
    const { code } = event;
    const action = bindings.get(code) ?? (cooperative && code === 'KeyL' ? 'torch' : null);
    if (code === 'Escape' || (code === 'KeyP' && !action)) {
      // An earlier menu handler may just have resumed play on this same Esc.
      if (hosted && event.defaultPrevented) return;
      if (!event.repeat && event.type === 'keydown') onPause();
      return;
    }
    if (event.type === 'keyup') { input.release(code); return; }
    if (!action || event.altKey || event.metaKey ||
        event.target?.closest?.('input,textarea,select,[contenteditable=true]')) return;
    // Physical keys and touch can be held simultaneously on hybrid devices.
    if (device() === 'gamepad' && (event.repeat || !choose('keyboard'))) return;
    event.preventDefault();
    if (event.repeat) return;
    if (action === 'score' && device() === 'touch' && !scoreboard) {
      clearGestures();
      scoreboard = true;
    }
    input.press(code, action);
  }
  listen(win, 'keydown', key);
  listen(win, 'keyup', key);
  listen(doc, 'pointerlockchange', () => {
    const owned = doc.pointerLockElement === canvas;
    // Only a new deployment may pre-acquire a lock. A late grant after
    // pausing must leave the mouse free to use the menu.
    if (awaitingLobbyLock) return;
    if (owned && (!active || device() !== 'keyboard' || drag)) { doc.exitPointerLock(); return; }
    if (!owned && locked) onPause();
    locked = owned;
    tip.hidden = owned || !active || device() !== 'keyboard';
  });
  listen(win, 'blur', onPause);
  listen(doc, 'visibilitychange', () => { if (doc.hidden) onPause(); });
  listen(root.querySelector('#pause'), 'click', onPause);
  listen(canvas, 'contextmenu', e => e.preventDefault());
  listen(touch, 'contextmenu', e => e.preventDefault());
  // Mouse events preserve simultaneous left + right buttons under pointer lock.
  function mouse(e, code) {
    const action = bindings.get(code);
    if (!active || !action || e.sourceCapabilities?.firesTouchEvents || !choose('keyboard')) return;
    e.preventDefault();
    input.press(code, action);
    tip.hidden = true;
  }
  listen(canvas, 'mousedown', e => {
    if (active && !locked && device() === 'keyboard' && !e.sourceCapabilities?.firesTouchEvents) lockMouse();
    mouse(e, 'Mouse' + e.button);
  });
  listen(win, 'mouseup', e => {
    if (!e.sourceCapabilities?.firesTouchEvents) input.release('Mouse' + e.button);
  });
  listen(canvas, 'wheel', e => {
    if (!e.deltaY || e.ctrlKey) return;
    const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown';
    mouse(e, code);
    input.release(code);
  });
  listen(win, 'mousemove', e => {
    if (e.sourceCapabilities?.firesTouchEvents) return;
    if (active && device() === 'keyboard' && (locked || e.buttons)) input.look(e.movementX, e.movementY);
  });
  function moveStick(point, event) {
    const { left, top, width, height } = point.rect;
    const radius = Math.min(width, height) / 2 - 22;
    const v = stickVector(event.clientX - left - width / 2, event.clientY - top - height / 2, radius, stickPos);
    input.stick(v.right, -v.forward);
    move.firstElementChild.style.transform = 'translate(' + v.x + 'px,' + v.y + 'px)';
  }
  function toggleSprint(el) {
    sprintButton = sprintButton ? null : el;
    el.setAttribute('aria-pressed', String(!!sprintButton));
    if (sprintButton) input.press('touchSprint', 'sprint');
    else input.release('touchSprint', true);
  }
  function start(e) {
    // Only the initial contact selects the look zone. A long swipe may
    // cross the midpoint without losing capture or clamping the camera.
    const el = e.currentTarget, id = e.pointerId, action = el.dataset.key;
    if (!active || scoreboard || (e.pointerType === 'mouse' && (el === canvas || e.button !== 0))) return;
    if (el === canvas) {
      const x = layout.controls.stick.x > .5 ? 2 * bounds.left + bounds.width - e.clientX : e.clientX;
      if (!canStartLook(x, bounds, !!lookOwner)) return;
    }
    if (!choose('touch')) return;
    e.preventDefault();
    for (const p of pointers.values()) if (p.el === el) return;
    el.setPointerCapture(id);
    const point = { el, x: e.clientX, y: e.clientY, look: el === canvas || (action === 'fire' && layout.fireLook),
      tapAim: action === 'ads' && preferences.aim.touch.mode === 'toggle' };
    pointers.set(id, point);
    if (point.look && !lookOwner) lookOwner = point;
    if (el === move) {
      stick = point;
      point.rect = move.getBoundingClientRect();
      moveStick(point, e);
    } else if (action === 'sprint') toggleSprint(el);
    else if (action && !point.tapAim) input.press('touch' + id, action);
  }
  for (const el of [canvas, move, ...touch.querySelectorAll('button[data-key]')]) listen(el, 'pointerdown', start);
  listen(win, 'pointermove', e => {
    const point = pointers.get(e.pointerId);
    if (!point) return;
    const sample = e.getCoalescedEvents?.().at(-1) ?? e;
    if (point === stick) {
      moveStick(point, sample);
    } else if (point.look) {
      // Keep the second finger's last position current while the first
      // owns the camera. Lifting the first finger must not cause a jump.
      lookOwner ??= point;
      if (lookOwner === point) {
        touchLookDelta(sample.clientX - point.x, sample.clientY - point.y, layout.sensitivity, !!aiming, turn);
        input.look(turn.x, turn.y);
      }
      point.x = sample.clientX;
      point.y = sample.clientY;
    }
  });
  function end(e) {
    const point = pointers.get(e.pointerId);
    if (!point) return;
    if (point === lookOwner) lookOwner = null;
    if (point === stick) {
      input.stick(0, 0);
      stick = null;
      move.firstElementChild.style.transform = '';
    }
    pointers.delete(e.pointerId);
    const cancelled = e.type !== 'pointerup';
    if (cancelled && point.el.dataset.key === 'sprint') toggleSprint(point.el);
    if (point.tapAim && !cancelled) input.press('touch' + e.pointerId, 'ads');
    input.release('touch' + e.pointerId, cancelled);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(win, type, end);

  function enable(touchMode, dragMode = false) {
    if (signal.aborted) return;
    if (resumeFrame != null) win.cancelAnimationFrame(resumeFrame);
    if (hosted) {
      syncSettings(getSettings?.());
      const first = id => bindingLabel(Array.from(bindings).find(([, action]) => action === id)?.[0]).replace(/^鼠标/, '');
      const label = root.querySelector('.ammo kbd');
      if (label) label.textContent = first('grenade');
      tip.textContent = first('fire') + ' 射击 · ' + first('ads') + ' 瞄准 · 按住鼠标键拖动转向';
    }
    automatic = resumingFromPad ? 'gamepad' : touchMode ? 'touch' : initialDevice ?? 'keyboard';
    resumeFrame = null;
    awaitingLobbyLock = false;
    drag = dragMode;
    active = true;
    canvas.focus({ preventScroll: true });
    activate();
  }
  function disable() {
    active = false;
    if (resumeFrame != null) win.cancelAnimationFrame(resumeFrame);
    resumeFrame = null;
    clear(!awaitingLobbyLock || signal.aborted);
    pad.reset();
    gyro.setTouchSelected(false);
  }
  function pauseFromPad() {
    onPause();
    if (!onResume || signal.aborted) return;
    // Pausing stops the gameplay loop. Wait for a fresh Start edge only.
    let held = true;
    function resume() {
      const pressed = pad.startHeld();
      resumeFrame = win.requestAnimationFrame(resume);
      const fresh = pressed && !held;
      held = pressed;
      if (!fresh || doc.hidden || !doc.hasFocus() || doc.querySelector('dialog[open]')) return;
      resumingFromPad = true;
      try { onResume(); } finally { resumingFromPad = false; }
    }
    resumeFrame = win.requestAnimationFrame(resume);
  }
  function read(ads, zoom, dt = 1 / 60, playing = true, boardOpen = false) {
    if (active && (preferences.mode === 'auto' || device() === 'gamepad')) {
      const action = pad.poll(input, preferences, dt, meaningful => device() === 'gamepad' || (meaningful && choose('gamepad')));
      if (action === 'pause') pauseFromPad();
      else if (action === 'lost' && device() === 'gamepad') onPause();
    }
    // A held fire button or joystick may still own pointer capture
    // underneath a touch-opened board. Discard the entire old gesture.
    if (boardOpen && !scoreboard && device() === 'touch') clearGestures();
    live = active && playing;
    const result = input.read(ads, zoom, preferences.aim[device()], live);
    aiming = result.ads;
    scoreboard = boardOpen || result.scoreboard;
    if (device() === 'touch') gyro.sync();
    return result;
  }
  signal.addEventListener('abort', disable, { once: true });
  return { enable, disable, read, configure, gyro, syncSettings, get bindings() { return bindings; },
    rearm() { if (hosted && !active && !signal.aborted) awaitingLobbyLock = true; },
    configureLayout, get layout() { return layout; },
    get preferences() { return preferences; }, get device() { return device(); } };
}
