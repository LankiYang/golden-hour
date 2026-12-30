import { requestPointerLock } from './pointer-lock.js';

const bindings = {
  KeyW: 'forward', KeyS: 'back', KeyD: 'right', KeyA: 'left', ShiftLeft: 'sprint', ShiftRight: 'sprint',
  Space: 'jump', KeyC: 'crouch', ControlLeft: 'crouch', KeyR: 'reload', KeyG: 'grenade', KeyV: 'melee',
};

// Events can start and end between two frames. Keep the down edge until
// sampled, and identify each physical key/finger independently.
export function inputBuffer() {
  const down = new Map(), taps = new Set();
  let x = 0, y = 0, forward = 0, right = 0;
  function press(id, action) {
    if (down.has(id)) return;
    down.set(id, action);
    taps.add(action);
  }
  function read(aiming) {
    const sensitivity = aiming ? .00145 : .00235;
    const held = new Set([...down.values(), ...taps]);
    const axis = (a, b, v) => Math.max(-1, Math.min(1, Number(held.has(a)) - Number(held.has(b)) + v));
    const input = {
      forward: axis('forward', 'back', forward), right: axis('right', 'left', right),
      sprint: held.has('sprint') || forward >= .93, slide: taps.has('crouch'),
      yawDelta: -x * sensitivity, pitchDelta: -y * sensitivity,
    };
    for (const key of ['fire', 'ads', 'reload', 'grenade', 'jump', 'crouch', 'melee']) input[key] = held.has(key);
    taps.clear();
    x = y = 0;
    return input;
  }
  return {
    press, read, release(id) { down.delete(id); },
    look(dx, dy) { x += dx; y += dy; },
    stick(dx, dy) { right = dx; forward = -dy; },
    reset() { down.clear(); taps.clear(); x = y = forward = right = 0; },
  };
}

export function createControls(canvas, onPause, signal) {
  const touch = document.querySelector('#touch'), move = document.querySelector('#move');
  const tip = document.querySelector('#tip'), input = inputBuffer(), pointers = new Map();
  const listen = (target, type, fn) => target.addEventListener(type, fn, { signal });
  let active = false, locked = false, stick, request;
  function key(event) {
    if (!active) return;
    if (event.code === 'Escape' || event.code === 'KeyP') {
      if (!event.repeat && event.type === 'keydown') onPause();
      return;
    }
    const action = bindings[event.code];
    if (!action) return;
    event.preventDefault();
    if (event.type === 'keyup') input.release(event.code);
    else if (!event.repeat) input.press(event.code, action);
  }
  listen(window, 'keydown', key);
  listen(window, 'keyup', key);
  listen(document, 'pointerlockchange', () => {
    const owned = document.pointerLockElement === canvas;
    if (owned && !active) { document.exitPointerLock(); return; }
    if (!owned && locked) onPause();
    locked = owned;
    tip.hidden = owned || !active || !touch.hidden;
  });
  listen(window, 'blur', onPause);
  listen(document, 'visibilitychange', () => { if (document.hidden) onPause(); });
  listen(document.querySelector('#pause'), 'click', onPause);
  listen(canvas, 'contextmenu', e => e.preventDefault());
  // Mouse events preserve simultaneous left + right buttons under pointer lock.
  listen(canvas, 'mousedown', e => {
    if (!active || !touch.hidden || (e.button !== 0 && e.button !== 2)) return;
    input.press(e.button, e.button === 0 ? 'fire' : 'ads');
    tip.hidden = true;
  });
  listen(window, 'mouseup', e => input.release(e.button));
  listen(window, 'mousemove', e => {
    if (active && touch.hidden && (locked || (e.buttons & 3))) input.look(e.movementX, e.movementY);
  });
  function start(e) {
    if (!active || e.pointerType === 'mouse' || touch.hidden) return;
    const el = e.currentTarget, id = e.pointerId;
    if (el === move && stick) return;
    e.preventDefault();
    el.setPointerCapture(id);
    const point = { x: e.clientX, y: e.clientY, look: el === canvas || el.dataset.key === 'fire' };
    pointers.set(id, point);
    if (el === move) stick = point;
    if (el.dataset.key) input.press('touch' + id, el.dataset.key);
  }
  for (const el of [canvas, move, ...touch.querySelectorAll('button')]) listen(el, 'pointerdown', start);
  listen(window, 'pointermove', e => {
    const point = pointers.get(e.pointerId);
    if (!point) return;
    const dx = e.clientX - point.x, dy = e.clientY - point.y;
    if (point === stick) {
      const d = Math.max(36, Math.hypot(dx, dy));
      input.stick(dx / d, dy / d);
      move.firstElementChild.style.transform = 'translate(' + dx * 33 / d + 'px,' + dy * 33 / d + 'px)';
    } else if (point.look) {
      input.look(dx * 2, dy * 2);
      point.x = e.clientX;
      point.y = e.clientY;
    }
  });
  function end(e) {
    if (!pointers.has(e.pointerId)) return;
    if (pointers.get(e.pointerId) === stick) {
      input.stick(0, 0);
      stick = null;
      move.firstElementChild.style.transform = '';
    }
    pointers.delete(e.pointerId);
    input.release('touch' + e.pointerId);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(window, type, end);
  function enable(touchMode) {
    active = true;
    touch.hidden = !touchMode;
    tip.hidden = true;
    canvas.focus({ preventScroll: true });
    if (touchMode) return;
    request = new AbortController();
    requestPointerLock(canvas, { signal: request.signal }).catch(err => {
      if (active && err.name !== 'AbortError' && !locked) tip.hidden = false;
    });
  }
  function disable() {
    active = locked = false;
    request?.abort();
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    pointers.clear();
    stick = null;
    move.firstElementChild.style.transform = '';
    input.reset();
  }
  signal.addEventListener('abort', disable, { once: true });
  return { enable, disable, read: input.read };
}
