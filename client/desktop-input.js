import { requestPointerLock } from "./pointer-lock.js";
import { KeyBindings, BoundInput } from "./key-bindings.js";

function editable(event) {
  return (event.composedPath?.() || [event.target]).some((target) =>
    target?.isContentEditable || target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox']"),
  );
}

function browserEscape(event) {
  return event.altKey || event.metaKey || event.code === "F11" || event.code === "F12" ||
    (event.ctrlKey && ["KeyW", "KeyT", "KeyN", "KeyL", "KeyR"].includes(event.code));
}

// Clear edges as well as holds: a down edge surviving a pause can fire on resume.
export function clearInputState(input) {
  input.boundInput?.reset();
  input.aim?.reset();
  for (const field of ["keys", "down", "up", "touchKeys", "touchDown", "touchUp"])
    input[field]?.clear();
  for (const field of ["mx", "my", "wheel", "touchForward", "touchRight", "touchMx", "touchMy"])
    input[field] = 0;
  input.touchActive = false;
}

export function installDesktopInput(runtime, bindings = runtime.devices?.keyBindings || new KeyBindings()) {
  const input = runtime.input;
  const canvas = input.el;
  const doc = canvas.ownerDocument;
  const win = doc.defaultView;
  const playing = () => runtime.game.state === "playing";
  // The replay patch consults this before the prototype records keyboard state.
  input.acceptKeyboard = (event) => playing() && !editable(event) && !browserEscape(event);
  const bound = input.boundInput = new BoundInput(input, bindings);
  input.handleKeyboard = (event, down) => {
    if (!down) bound.release(event.code);
    else if (input.acceptKeyboard(event) && !event.repeat && !bindings.capturing) bound.press(event.code);
  };
  input.handleMouse = (event, down) => {
    const code = "Mouse" + event.button;
    if (!down) bound.release(code);
    else if (playing() && !bindings.capturing && !editable(event)) bound.press(code);
  };
  input.handleWheel = (event) => {
    if (playing() && !bindings.capturing && event.deltaY) bound.pulse(event.deltaY < 0 ? "WheelUp" : "WheelDown");
  };
  input.finishBindings = () => {
    bound.endFrame();
    input.aim?.endFrame();
  };
  const refreshHints = () => {
    const { hud, match } = runtime.ctx;
    if (hud.c) hud.c.cue = "";
    if (match.k9?.view) match.k9.view.key = bindings.label("k9");
    const key = doc.querySelector?.("#loadcard .lc-fu kbd");
    if (key) key.textContent = bindings.label("k9");
  };
  bindings.addEventListener("change", () => { clearInputState(input); refreshHints(); });
  refreshHints();
  let suspending = false, pending = null;
  function suspend() {
    if (suspending) return;
    suspending = true;
    try {
      const wasPlaying = playing();
      pending?.abort();
      pending = null;
      runtime.touch?.deactivate();
      input.allowLock = false;
      input.lockAttempt = (input.lockAttempt || 0) + 1;
      clearInputState(input);
      input.enabled = false;
      if (wasPlaying) {
        input.onLockChange?.(false);
        // Native ?nolock mode deliberately ignores lock loss; it must still pause
        // on blur, Escape and renderer loss rather than silently resume firing.
        if (playing()) {
          runtime.game.state = "paused";
          runtime.game.pausedAt = performance.now();
          runtime.ctx.hud.show("pause");
          runtime.ctx.audio?.slideStop?.();
          runtime.ctx.match.k9?.pause();
        }
      }
      input.unlock();
      clearInputState(input);
    } finally {
      suspending = false;
    }
  }
  // Native offline play otherwise swallows both lock failures. Use the
  // same event-aware request as multiplayer, including Safari's void API.
  const nativeLock = input.lock, nativeUnlock = input.unlock;
  let drag = null, canvasClick = false;
  // The native game calls lock() with no arguments for both deploy and canvas clicks.
  canvas.addEventListener("click", (event) => {
    if (!event.isTrusted || !playing()) return;
    canvasClick = true;
    setTimeout(() => { canvasClick = false; }, 0);
  }, { capture: true });
  input.unlock = function(...args) {
    if (drag) {
      drag.controller.abort();
      releaseDragAim(input, drag);
      drag = null;
    }
    return nativeUnlock.apply(this, args);
  };
  const resumeHint = () => runtime.ctx.hud.menus?.pages?.pause?.querySelector('[data-act="resume"] em');
  const retryText = "点击重试锁定鼠标 ›";
  input.lock = function(...args) {
    if (runtime.touch?.enabled || runtime.devices?.effective === "gamepad")
      return nativeLock?.apply(this, args);
    if (drag || pending) return;
    const resuming = runtime.game.state === "paused";
    const retry = canvasClick && playing();
    if (doc.pointerLockElement === canvas) {
      if (resuming) input.onLockChange?.(true);
      return;
    }
    input.allowLock = true;
    const attempt = input.lockAttempt = (input.lockAttempt || 0) + 1;
    const controller = pending = new AbortController();
    return requestPointerLock(canvas, { signal: controller.signal }).then(() => {
      const hint = resumeHint();
      if (hint?.textContent === retryText) hint.textContent = "›";
    }, () => {
      if (attempt !== input.lockAttempt || !input.allowLock) return;
      if (((resuming && runtime.game.state === "paused") || (retry && playing())) && !doc.hidden && doc.hasFocus()) {
        clearInputState(input);
        drag = { controller: new AbortController(), dragActive: true };
        bindDragAim(input, drag, drag.controller.signal, suspend);
        // Resume the native simulation without claiming browser pointer ownership.
        if (resuming) input.onLockChange?.(true);
        runtime.ctx.hud.hint?.(dragHint, 9);
        return;
      }
      // Native deploy calls lock after asynchronous scene loading. Failure
      // to acquire the first lock is not a loss of an existing lock.
      if (playing() && !doc.hidden) {
        clearInputState(input);
        runtime.ctx.hud.hint?.("点击画面锁定鼠标 · Esc 打开战术菜单", 10);
        return;
      }
      if (playing()) suspend();
      if (runtime.game.state === "paused") {
        const hint = resumeHint();
        if (hint) hint.textContent = retryText;
      }
    }).finally(() => { if (pending === controller) pending = null; });
  };
  win.addEventListener("keydown", (event) => {
    if (!playing() || editable(event)) return;
    if (event.code === "Escape") {
      suspend();
      return; // Preserve the browser's pointer-lock/fullscreen escape.
    }
    if (!browserEscape(event) && bindings.byCode.has(event.code)) event.preventDefault();
  }, { capture: true });
  win.addEventListener("blur", suspend);
  win.addEventListener("pagehide", suspend);
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) suspend();
  });
  doc.addEventListener("pointerlockchange", () => {
    if (doc.pointerLockElement !== canvas && playing() && (input.locked || !input.touchActive)) suspend();
  }, { capture: true });
  for (const type of ["mousedown", "auxclick", "contextmenu", "dragstart", "selectstart", "wheel"])
    canvas.addEventListener(type, (event) => {
      if (playing()) event.preventDefault();
    }, { passive: false });
  canvas.style.userSelect = "none";
  canvas.style.touchAction = "none";
  return { suspend };
}


export const dragHint = "当前窗口未锁定鼠标 · 按住右键拖动瞄准 · Esc 暂停后可重试锁定";

export function bindDragAim(input, state, signal, onCancel) {
  const opts = { signal: signal };
  const canvas = input.el;
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (!state.dragActive || e.pointerType === "touch") return;
      state.dragging = true;
      state.lastPointer = { x: e.clientX, y: e.clientY };
      state.dragPointer = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
    },
    opts,
  );
  canvas.addEventListener(
    "mousedown",
    (e) => {
      if (!state.dragActive) return;
      e.preventDefault();
      if (input.handleMouse) input.handleMouse(e, true);
      else {
        input.keys.add("Mouse" + e.button);
        input.down.add("Mouse" + e.button);
      }
    },
    opts,
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (state.dragActive && state.dragging && e.pointerId === state.dragPointer) {
        input.mx += e.clientX - state.lastPointer.x;
        input.my += e.clientY - state.lastPointer.y;
        state.lastPointer = { x: e.clientX, y: e.clientY };
      }
    },
    opts,
  );
  canvas.addEventListener("pointerup", (e) => {
    if (e.pointerId === state.dragPointer) releaseDragAim(input, state);
  }, opts);
  canvas.addEventListener("mouseup", (e) => {
    if (!state.dragActive) return;
    if (input.handleMouse) { input.handleMouse(e, false); return; }
    const key = "Mouse" + e.button;
    if (input.keys.delete(key)) input.up.add(key);
  }, opts);
  canvas.addEventListener("wheel", (e) => {
    if (state.dragActive) { e.preventDefault(); input.handleWheel?.(e); }
  }, { ...opts, passive: false });
  for (const type of ["pointercancel", "lostpointercapture"])
    canvas.addEventListener(type, (e) => {
      if (e.pointerId === state.dragPointer) onCancel();
    }, opts);
}

export function releaseDragAim(input, state) {
  state.dragging = false;
  state.lastPointer = null;
  const pointer = state.dragPointer;
  state.dragPointer = null;
  if (pointer !== null && pointer !== undefined &&
      input.el.hasPointerCapture(pointer))
    input.el.releasePointerCapture(pointer);
  input.boundInput?.releaseMouse();
  for (let button = 0; !input.boundInput && button <= 4; button++) {
    const key = "Mouse" + button;
    if (input.keys.delete(key)) input.up.add(key);
  }
}
