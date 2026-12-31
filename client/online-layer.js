import { createMatchLayer, overlayStyles } from './match-layer.js';
import { requestPointerLock } from './pointer-lock.js';

// A quick join can consume the initiating click well before the room tells
// us which map to load. Keep that gesture separate from borrowing the canvas.
export function createOnlineLayer({ runtime, onPause }) {
  const lifetime = new AbortController(), { signal } = lifetime;
  const screen = createMatchLayer(runtime, signal);
  const { layer, target, root } = screen;
  const doc = target.ownerDocument;
  let styles, addedCoop, pending, requested = false;

  function capture() {
    if (signal.aborted || runtime.devices?.effective !== 'keyboard' || runtime.touch?.enabled ||
        pending || doc.pointerLockElement || !screen.attach()) return;
    requested = true;
    const attempt = pending = new AbortController();
    // The controls can retry on a click or use drag aiming if denied.
    void requestPointerLock(target, { signal: attempt.signal }).catch(() => {}).finally(() => {
      if (pending === attempt) pending = null;
    });
  }
  function release() {
    requested = false;
    pending?.abort();
    pending = null;
    if (doc.pointerLockElement === target) doc.exitPointerLock();
  }
  doc.addEventListener('pointerlockchange', () => {
    // Cancelling the promise cannot cancel a browser grant already in flight.
    // Once visible the match controls own retries and device changes.
    if (!requested && layer.hidden && doc.pointerLockElement === target) doc.exitPointerLock();
  }, { signal });

  async function mount({ map, mode, adapter, signal: scene }) {
    signal.throwIfAborted();
    if (styles) return styles;
    try {
      scene.throwIfAborted();
      scene.addEventListener('abort', dispose, { once: true, signal });
      screen.borrow();
      if (!screen.attach()) throw Error('当前画面正在使用中。');
      screen.bindInput(portrait => { if (portrait) onPause(); });
      addedCoop = adapter.cooperative && !doc.body.classList.contains('coop-session');
      if (addedCoop) doc.body.classList.add('coop-session');
      target.setAttribute('aria-label', mode.name + ' · ' + map.name);
      styles = overlayStyles(root, signal, adapter.style, '联机界面加载失败，请重试。');
      await styles;
      signal.throwIfAborted();
    } catch (error) {
      dispose();
      throw error;
    }
  }
  function dispose() {
    if (signal.aborted) return;
    lifetime.abort();
    release();
    screen.dispose(() => {
      if (addedCoop) doc.body.classList.remove('coop-session');
    });
  }

  return { layer, target, root, capture, release, mount, dispose };
}
