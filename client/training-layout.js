import { CONTROL_DEFS, controlRect, normalizeLayout, overlappingControls } from './touch-layout.js';

// Keep the lobby's normalized centres and CSS-pixel sizes, including partial
// layouts. Only adjust defaults that would collide on a narrow viewport.
export function trainingLayout(saved, { width, height }) {
  const layout = normalizeLayout(saved, width, height);
  function place(id, x, y) {
    const item = saved?.version === 1 && saved.controls?.[id];
    if (!Number.isFinite(item?.x)) layout.controls[id].x = x / width;
    if (!Number.isFinite(item?.y)) layout.controls[id].y = y / height;
  }
  if (width < 576) {
    place('score', width - 134, 30);
    place('pause', width - 84, 30);
  }
  if (width < 390) {
    place('stick', 68, height - 80);
    place('grenade', width - 36, height - 202);
    place('melee', width - 94, height - 202);
    place('upgrade', width - 164, height - 150);
    place('dive', width - 164, height - 202);
  }
  return layout;
}

function position(element, item, bounds) {
  const { left, top, size } = controlRect(item, bounds.width, bounds.height);
  const { style } = element;
  style.setProperty('--touch-x', left + 'px');
  style.setProperty('--touch-y', top + 'px');
  style.setProperty('--touch-size', size + 'px');
  style.setProperty('--touch-opacity', item.opacity);
}

// The game HUD can be in a shadow root and can be hidden while loading.
// Keep the measuring element outside it, in the same safe area as the editor.
export function mountTrainingLayout(root, signal, configure) {
  const hud = root.querySelector('#hud'), doc = hud.ownerDocument, win = doc.defaultView;
  const touch = root.querySelector('#touch'), score = root.querySelector('#score-toggle');
  const safe = doc.createElement('div');
  safe.className = 'training-safe';
  safe.setAttribute('aria-hidden', 'true');
  (root.body ?? root).append(safe);
  const actions = new Map([['stick', root.querySelector('#move')], ['pause', root.querySelector('#pause')], ['score', score]]);
  for (const button of touch.querySelectorAll('button[data-key]')) {
    const key = button.dataset.key;
    actions.set(key === 'ads' ? 'aim' : key === 'k9' ? 'upgrade' : key, button);
  }
  const enter = doc.documentElement.requestFullscreen || doc.documentElement.webkitRequestFullscreen;
  if (enter && (doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled)) {
    const button = doc.createElement('button');
    button.type = 'button';
    touch.append(button);
    actions.set('fullscreen', button);
    button.addEventListener('click', async () => {
      try {
        if (doc.fullscreenElement || doc.webkitFullscreenElement)
          await (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
        else await enter.call(doc.documentElement);
      } catch { button.textContent = '受限'; }
    }, { signal });
    const sync = () => { button.textContent = doc.fullscreenElement || doc.webkitFullscreenElement ? '退出' : '全屏'; };
    for (const event of ['fullscreenchange', 'webkitfullscreenchange']) doc.addEventListener(event, sync, { signal });
    signal.addEventListener('abort', () => button.remove(), { once: true });
  }
  for (const [id, label] of CONTROL_DEFS) {
    const element = actions.get(id);
    if (!element) continue;
    element.dataset.control = id;
    if (!element.hasAttribute('aria-label')) element.setAttribute('aria-label', label);
    if (element.tagName === 'BUTTON' && touch.contains(element)) element.textContent = label;
  }
  // The score strip remains a tap target even with a relocated utility key.
  score.parentElement.addEventListener('click', event => {
    if (!touch.hidden && !score.contains(event.target)) {
      event.stopPropagation();
      score.click();
    }
  }, { signal });

  let bounds;
  function measure() {
    const { width, height, left, top } = safe.getBoundingClientRect();
    if (!width || !height || (bounds && bounds.width === width && bounds.height === height &&
        bounds.left === left && bounds.top === top)) return;
    bounds = { width, height, left, top };
    configure(null, bounds);
  }
  const observer = new win.ResizeObserver(measure);
  observer.observe(safe);
  for (const event of ['resize', 'gh-container-change']) win.addEventListener(event, measure, { signal });
  signal.addEventListener('abort', () => { observer.disconnect(); safe.remove(); }, { once: true });
  function paint(layout) {
    if (!bounds) return;
    for (const [id, element] of actions) position(element, layout.controls[id], bounds);
    hud.dataset.stick = layout.controls.stick.x > .5 ? 'right' : 'left';
    hud.dataset.fit = bounds.width < 480 ? 'narrow' : bounds.width < 680 ? 'compact' : 'wide';
    hud.toggleAttribute('data-short', bounds.height < 410);
  }
  return { measure, paint };
}

// The development page edits a draft in the existing settings dialog. The
// hosted game uses the lobby editor and never mounts another settings UI.
export function mountLayoutEditor(dialog, controls, signal, refresh) {
  const doc = dialog.ownerDocument, win = doc.defaultView;
  const defs = CONTROL_DEFS.filter(([id]) => doc.querySelector('#hud [data-control="' + id + '"]'));
  const open = dialog.querySelector('#edit-layout'), editor = doc.createElement('div');
  editor.id = 'layout-editor';
  editor.hidden = true;
  editor.innerHTML = `
    <div class="layout-preview"></div>
    <div class="layout-tools">
      <div class="layout-bar">
        <select aria-label="调整按键" data-touch-select>${defs.map(([id, label]) =>
          '<option value="' + id + '">' + label + '</option>').join('')}</select>
        <button type="button" data-touch-toggle-panel aria-expanded="false">属性</button>
        <button type="button" data-touch-dock>移到底部</button>
        <button type="button" data-touch-mirror>左右互换</button>
        <button type="button" data-touch-reset>重置</button>
        <button type="button" data-touch-cancel>取消</button>
        <button type="button" data-touch-apply>应用</button>
      </div>
      <div class="layout-props" hidden>
        ${[['size','大小',44,120,2],['opacity','透明度',.25,1,.05],['x','水平',0,1,.01],['y','垂直',0,1,.01]]
          .map(([key,label,min,max,step]) => '<label>' + label + '<input aria-label="控件' + label +
            '" type="range" data-touch-prop="' + key + '" min="' + min + '" max="' + max + '" step="' + step +
            '"><output></output></label>').join('')}
      </div>
      <div role="status"></div>
    </div>`;
  dialog.append(editor);
  const $ = selector => editor.querySelector(selector);
  const listen = (el, type, fn) => el.addEventListener(type, fn, { signal });
  const preview = $('.layout-preview'), select = $('[data-touch-select]'), props = $('.layout-props');
  const sliders = [...props.querySelectorAll('input')], dock = $('[data-touch-dock]'), toggle = $('[data-touch-toggle-panel]');
  const keys = new Map();
  for (const [id, label] of defs) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset.control = id;
    button.textContent = id === 'stick' ? '摇杆' : label;
    button.setAttribute('aria-label', '调整' + label + '位置');
    preview.append(button);
    keys.set(id, button);
  }
  let draft, drag, dirty, reset;
  function render() {
    if (!draft) return;
    const box = editor.getBoundingClientRect(), selected = select.value;
    preview.classList.toggle('mirrored', draft.controls.stick.x > .5);
    for (const [id, button] of keys) {
      position(button, draft.controls[id], box);
      button.setAttribute('aria-pressed', String(id === selected));
    }
    for (const input of sliders) {
      const key = input.dataset.touchProp, value = draft.controls[selected][key];
      if (key === 'size') {
        input.min = selected === 'stick' ? 80 : 44;
        input.max = selected === 'stick' ? 180 : 120;
      }
      input.value = value;
      input.nextElementSibling.value = key === 'size' ? Math.round(value) + 'px' : Math.round(value * 100) + '%';
    }
    const conflicts = overlappingControls(draft, selected, box.width, box.height)
      .filter(name => defs.some(([, label]) => label === name));
    $('[role=status]').textContent = conflicts.length ? '与' + conflicts.join('、') + '重叠，可能误触' :
      '拖动按键调整位置 · ' + (draft.controls.stick.x > .5 ? '左' : '右') + '半屏转向 · 仅本页生效';
  }
  function release(event) {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    const { button, id } = drag;
    drag = null;
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
  }
  function close() {
    if (!draft) return;
    release();
    draft = null;
    dialog.classList.remove('editing-layout');
    editor.hidden = true;
    dialog.removeAttribute('aria-label');
    dialog.setAttribute('aria-labelledby', 'controls-title');
    refresh();
    if (dialog.open) open.focus();
  }
  function setDock(bottom) {
    editor.classList.toggle('bottom', bottom);
    dock.textContent = bottom ? '移到顶部' : '移到底部';
  }
  function expand(value) {
    props.hidden = !value;
    toggle.textContent = value ? '收起' : '属性';
    toggle.setAttribute('aria-expanded', String(value));
  }
  listen(open, 'click', () => {
    draft = normalizeLayout(controls.layout);
    dirty = reset = false;
    dialog.classList.add('editing-layout');
    dialog.setAttribute('aria-label', '触屏按键布局');
    dialog.removeAttribute('aria-labelledby');
    editor.hidden = false;
    setDock(false);
    expand(false);
    render();
    select.focus({ preventScroll: true });
  });
  listen(dock, 'click', () => setDock(!editor.classList.contains('bottom')));
  listen(toggle, 'click', () => expand(props.hidden));
  listen(select, 'change', () => { release(); render(); });
  listen(props, 'input', ({ target }) => {
    draft.controls[select.value][target.dataset.touchProp] = target.valueAsNumber;
    dirty = true;
    render();
  });
  listen(preview, 'pointerdown', event => {
    const button = event.target.closest('[data-control]');
    if (!button || drag || event.button !== 0) return;
    event.preventDefault();
    select.value = button.dataset.control;
    const rect = button.getBoundingClientRect();
    drag = { button, id: event.pointerId, dx: rect.left + rect.width / 2 - event.clientX,
      dy: rect.top + rect.height / 2 - event.clientY, bounds: editor.getBoundingClientRect() };
    button.setPointerCapture(event.pointerId);
    render();
  });
  listen(preview, 'pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const { bounds, dx, dy } = drag, item = draft.controls[select.value];
    item.x = Math.min(1, Math.max(0, (event.clientX + dx - bounds.left) / bounds.width));
    item.y = Math.min(1, Math.max(0, (event.clientY + dy - bounds.top) / bounds.height));
    dirty = true;
    render();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(preview, type, release);
  listen(preview, 'click', event => {
    if (event.detail === 0 && event.target.dataset.control) { select.value = event.target.dataset.control; render(); }
  });
  listen($('[data-touch-mirror]'), 'click', () => {
    release();
    for (const [id] of defs) draft.controls[id].x = 1 - draft.controls[id].x;
    dirty = true;
    render();
  });
  listen($('[data-touch-reset]'), 'click', () => {
    release();
    draft = trainingLayout(null, editor.getBoundingClientRect());
    reset = true;
    dirty = false;
    render();
  });
  listen($('[data-touch-cancel]'), 'click', close);
  listen($('[data-touch-apply]'), 'click', () => {
    if (dirty || reset) controls.configureLayout({ controls: dirty ? draft.controls : {} });
    close();
  });
  listen(dialog, 'cancel', event => { if (draft) { event.preventDefault(); close(); } });
  listen(dialog, 'close', close);
  listen(win, 'blur', () => release());
  const observer = new win.ResizeObserver(() => {
    if (!draft) return;
    release();
    if (!dirty) draft = reset ? trainingLayout(null, editor.getBoundingClientRect()) : normalizeLayout(controls.layout);
    render();
  });
  observer.observe(editor);
  signal.addEventListener('abort', () => { observer.disconnect(); release(); editor.remove(); }, { once: true });
}
