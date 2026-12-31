import { carbineSockets } from './carbine-model.js';
import { compactRig } from './compact-model.js';
import { createGunsmithPreview } from './gunsmith-preview.js';
import { releaseLostContext } from './scene-disposer.js';
import { createWeaponCamos } from './weapon-camo.js';
import { loadWeaponModel } from './weapon-model.js';
import { standalonePreset } from './weapon-presets.js';
import { rigs } from './weapon-sockets.js';

// The menu labels put the stock on the left. The training bench faces the
// other way. Keep the same two-axis inspection around the receiver and bore.
const home = { yaw: -Math.PI + .16, roll: -.12 };

// Anchor the guides on the actual part when it differs from the wrist
// socket or eye line. Coordinates are (height, depth) in receiver metres.
const mounts = {
  ar: { stockY: .042, rail: [.026, -.27], laser: [.005, -.362] },
  smg: { stockY: .031, rail: [.018, -.232], laser: [-.002, -.301], irons: [.0865, .031] },
  shotgun: { stockY: -.026, rail: [.007, -.384], laser: [-.016, -.531], irons: [.079, -.077] },
  pistol: { rail: [-.006, -.11], laser: [-.026, -.114], irons: [.038, .035] },
  rpk: { irons: [.121, .104] },
};
const supports = {
  rpkbipod: [-.052, -.534], rpkfold: [-.019, -.275],
  m200bipod: [-.045, -.328], m200fold: [.026, -.382],
  scarbipod: [-.010, -.479], mk14bipod: [-.006, -.527],
  vecvgrip: [-.063, -.246], veclaser: [-.036, -.246], mk14vgrip: [-.045, -.397],
};

function controls(element, signal, view, invalidate) {
  let drag, tap;
  const listen = (name, handler) => element.addEventListener(name, handler, { signal });
  const reset = () => { Object.assign(view, home); invalidate(); };
  function turn(dx, dy) {
    view.yaw += dx;
    view.roll = Math.max(-1.5, Math.min(1.5, view.roll + dy));
    invalidate();
  }
  element.tabIndex = 0;
  element.setAttribute('aria-label', '武器预览，拖动或按方向键旋转，双击或按 Home 复位');
  element.style.touchAction = 'none';
  element.style.cursor = 'grab';
  listen('pointerdown', e => {
    if (e.target !== element || !e.isPrimary || e.button !== 0) return;
    element.setPointerCapture(e.pointerId);
    element.style.cursor = 'grabbing';
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, distance: 0 };
  });
  listen('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.distance += Math.hypot(dx, dy);
    drag.x = e.clientX;
    drag.y = e.clientY;
    turn(dx * .012, dy * .012);
  });
  function finish(e) {
    if (drag?.id !== e.pointerId) return;
    if (e.type === 'pointerup' && e.pointerType === 'touch' && drag.distance < 7) {
      if (tap && e.timeStamp - tap.time < 350 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 30) {
        reset();
        tap = null;
      } else tap = { x: e.clientX, y: e.clientY, time: e.timeStamp };
    } else tap = null;
    drag = null;
    element.style.cursor = 'grab';
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(name, finish);
  listen('dblclick', reset);
  listen('keydown', e => {
    if (e.key === 'Home') reset();
    else if (e.key.startsWith('Arrow')) turn(
      e.key === 'ArrowLeft' ? -.2 : e.key === 'ArrowRight' ? .2 : 0,
      e.key === 'ArrowUp' ? -.15 : e.key === 'ArrowDown' ? .15 : 0);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  signal.addEventListener('abort', () => {
    if (drag && element.hasPointerCapture(drag.id)) element.releasePointerCapture(drag.id);
    element.style.cursor = '';
    element.style.touchAction = '';
  }, { once: true });
}

// Measure the moving magazine on the assembled batch (including drums).
// Sight and muzzle heights come from the same sockets as the playable gun.
function attachmentPoints(T, { id, build, mesh }) {
  const rig = rigs[id] ?? compactRig(id, build) ?? carbineSockets(build);
  const sight = rig.sights?.[build.optic] ?? rig.sight;
  const mount = mounts[id];
  const rear = build.optic === 'irons' && mount?.irons;
  const optic = rear ? [0, ...rear] : sight.line;
  const bore = rig.muzzleY ?? rig.muzzle[1];
  const { position, movingPart } = mesh.geometry.attributes;
  const magazine = new T.Box3(), point = new T.Vector3();
  for (let i = 0; i < position.count; i++) {
    if (movingPart.getX(i)) magazine.expandByPoint(point.fromBufferAttribute(position, i));
  }
  const { min, max } = mesh.geometry.boundingBox;
  const length = max.z - min.z;
  const accessory = build.underbarrel === 'none' ? mount?.rail : mount?.[build.underbarrel];
  const support = accessory ?? supports[build.underbarrel] ?? [bore - .045, rig.gripL?.[2] ?? -.27];
  return {
    stock: new T.Vector3(0, mount?.stockY ?? bore - .025, max.z - length * .08),
    optic: new T.Vector3(...optic),
    muzzle: new T.Vector3(0, bore, min.z + length * .03),
    magazine: magazine.getCenter(point),
    underbarrel: new T.Vector3(0, ...support),
  };
}

function drawLines(doc, session, { mesh, camera }, canvas) {
  const { svg, stage, lines } = session;
  const bounds = svg?.getBoundingClientRect();
  if (!bounds?.width || !bounds.height || stage.classList.contains('camo')) return;
  session.points ??= attachmentPoints(session.T, session.model);
  for (const slot of stage.querySelectorAll('.slot[data-slot]')) {
    const key = slot.dataset.slot;
    const point = session.points[key];
    if (!point) continue;
    if (!lines.has(key)) {
      const make = name => doc.createElementNS('http://www.w3.org/2000/svg', name);
      const path = make('path'), dot = make('circle');
      dot.setAttribute('r', 3.5);
      dot.style.transitionProperty = 'none';
      svg.append(path, dot);
      lines.set(key, { path, dot });
    }
    const { path, dot } = lines.get(key);
    const box = slot.getBoundingClientRect();
    const visible = box.width && box.height && !slot.hidden;
    path.style.display = dot.style.display = visible ? '' : 'none';
    if (!visible) continue;
    const projection = point.clone().applyMatrix4(mesh.matrixWorld).project(camera);
    const x = (projection.x + 1) * canvas.clientWidth / 2 - bounds.left;
    const y = (1 - projection.y) * canvas.clientHeight / 2 - bounds.top;
    const fromX = box.left + box.width / 2 - bounds.left;
    const fromY = (box.top > bounds.top + bounds.height / 2 ? box.top : box.bottom) - bounds.top;
    const elbow = fromY + Math.sign(y - fromY) * 12;
    path.setAttribute('d', 'M' + fromX + ' ' + fromY + ' V' + elbow + ' L' + x + ' ' + y);
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    for (const node of [path, dot]) node.classList.toggle('on', slot.classList.contains('on'));
  }
}

function frame({ element, stage }, compact) {
  const { left, top, width, height } = element.getBoundingClientRect();
  if (!compact) {
    const paint = stage.classList.contains('camo');
    const space = height * (paint ? .68 : .38), margin = width * (paint ? .05 : .09);
    return { left: left + margin, top: top + (height - space) / 2, width: width - 2 * margin, height: space };
  }
  // On short landscape phones the preview shares a scroller with the slots.
  // Keep the gun inside the visible part, even though #c spans the viewport.
  const clip = stage.getBoundingClientRect();
  const start = Math.max(clip.top, top);
  return { left, top: start, width, height: Math.max(0, Math.min(top + height, clip.bottom) - start) };
}

// The shell stage owns the frame loop, renderer and canvas. Each visit has
// one live model and one cancellation scope per gun.
export function installGunsmithPreview(runtime, { doc = document, loadModel = loadWeaponModel } = {}) {
  const T = runtime.three, renderer = runtime.gfx.renderer;
  const camos = createWeaponCamos(T, runtime.weaponCamo);
  const win = doc.defaultView;
  let session, disposed = false;

  // A paused match or waiting room can still hold the canvas while both
  // frame loops are stopped. Recheck ownership after a resume or deployment.
  function matchMenu() {
    return runtime.stage?.borrowed && (runtime.game.state === 'paused' || runtime.game.state === 'menu') &&
      runtime.menus.page === 'gunsmith' &&
      !doc.hidden && !renderer.getContext().isContextLost();
  }
  function invalidate(current) {
    current.dirty = true;
    if (current !== session || current.frame != null || !matchMenu()) return;
    current.frame = win.requestAnimationFrame(now => {
      current.frame = null;
      if (current === session && matchMenu()) current.paintedBorrowed = draw(now);
    });
  }

  function mount(element) {
    const stage = element.parentElement;
    const svg = stage.querySelector('#gs-lines');
    const lifetime = new AbortController(), { signal } = lifetime;
    const notice = doc.createElement('button');
    notice.type = 'button';
    notice.style.cssText = 'position:absolute;inset:0;margin:auto;width:max-content;height:fit-content;max-width:95%;padding:.65em 1em;background:#120f0dee;border:1px solid var(--line);z-index:1';
    element.append(notice);
    const current = { T, element, stage, svg, notice, lifetime, view: { ...home }, lines: new Map(),
      table: createGunsmithPreview(T, renderer, { background: 0x251f1b, light: 1.9 }) };
    const refresh = () => invalidate(current);
    controls(element, signal, current.view, refresh);
    stage.addEventListener('scroll', refresh, { signal });
    stage.addEventListener('animationend', refresh, { signal });
    stage.parentElement?.addEventListener('transitionend', refresh, { signal });
    renderer.domElement.addEventListener('webglcontextlost', () => {
      if (current.model) releaseLostContext(current.model.mesh);
      current.dirty = true;
    }, { signal });
    renderer.domElement.addEventListener('webglcontextrestored', refresh, { signal });
    if (runtime.stage?.borrowed) {
      win.addEventListener('resize', refresh, { signal });
      doc.addEventListener('visibilitychange', refresh, { signal });
    }
    const Observer = win?.ResizeObserver;
    if (Observer) {
      current.observer = new Observer(refresh);
      current.observer.observe(element);
      current.observer.observe(stage);
    }
    notice.addEventListener('click', () => render(current.id, current.build, element), { signal });
    return current;
  }

  function release(current) {
    current.table.clear();
    current.model?.dispose();
    current.model = current.points = null;
    current.lines.clear();
    current.svg?.replaceChildren();
    invalidate(current);
  }

  function clear() {
    if (!session) return;
    const current = session;
    const { element, lifetime, observer, source, notice } = current;
    session = null;
    if (current.frame != null) win.cancelAnimationFrame(current.frame);
    if (current.paintedBorrowed && matchMenu()) renderer.clear();
    lifetime.abort();
    observer?.disconnect();
    source?.abort();
    release(current);
    notice.remove();
    delete element.dataset.preview;
  }

  async function render(weapon, build, element) {
    if (disposed) return false;
    if (session?.element !== element) clear();
    const current = session ??= mount(element);
    const id = typeof weapon === 'string' ? weapon : weapon?.id;
    invalidate(current);
    let preset;
    try { preset = standalonePreset(id, build); } catch {
      current.request = null;
      release(current);
      element.dataset.preview = 'error';
      current.notice.hidden = false;
      current.notice.disabled = true;
      current.notice.textContent = '无法预览此配置';
      return false;
    }
    if (current.request?.preset === preset) return current.request.promise;
    if (current.id !== id) {
      current.source?.abort();
      current.source = new AbortController();
      Object.assign(current.view, home);
      release(current);
    }
    current.id = id;
    current.build = preset.build;
    const request = current.request = { preset };
    element.dataset.preview = 'loading';
    current.notice.hidden = false;
    current.notice.disabled = true;
    current.notice.textContent = '正在加载武器…';
    return request.promise = load(current, request);
  }

  async function load(current, request) {
    const { element, id, build } = current;
    try {
      // Keep the previous lease while building a new variant. Changes to
      // attachments and finishes then share one GLB and one set of bitmaps.
      const model = await loadModel({ THREE: T, id, build, signal: current.source.signal, camos });
      if (current !== session || request !== current.request) {
        model.dispose();
        return false;
      }
      release(current);
      current.model = model;
      current.notice.hidden = true;
      element.dataset.preview = 'ready';
      return true;
    } catch {
      if (current !== session || request !== current.request) return false;
      current.request = null;
      release(current);
      element.dataset.preview = 'error';
      current.notice.hidden = false;
      current.notice.disabled = false;
      current.notice.textContent = '武器预览加载失败，点击重试';
      return false;
    }
  }

  function draw(now, force = false) {
    if (session?.element.isConnected === false) clear();
    if (!session) return false;
    if (session.dirty || force) {
      session.dirty = false;
      const compact = doc.body.classList.contains('compact-menu');
      const rect = frame(session, compact);
      const visible = rect.width && rect.height ? session.model : null;
      const result = session.table.render(visible, { ...session.view, rect, tilt: compact ? 0 : .065 });
      if (result) drawLines(doc, session, result, renderer.domElement);
    }
    return true;
  }

  return { render, draw, clear, dispose() { disposed = true; clear(); } };
}
