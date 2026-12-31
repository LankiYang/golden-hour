import { bindingLabel, MAX_BINDINGS } from './key-bindings.js';
import { trainingActions, TrainingKeyBindings } from './training-input.js';

const labels = { jump: '跳跃', crouch: '蹲下／滑铲', score: '查看战绩' };
const title = action => labels[action.id] || action.label;

function refreshHints(keys) {
  const label = id => keys.label(id).replace(/^鼠标/, '');
  const walk = ['forward', 'left', 'back', 'right'].map(label).join(' ');
  const hints = [walk, ...['fire', 'ads', 'reload', 'swap', 'grenade', 'jump', 'crouch', 'sprint'].map(label)];
  const footer = document.querySelectorAll('main footer kbd');
  hints.forEach((hint, index) => { footer[index].textContent = hint; });
  document.querySelector('.ammo kbd').textContent = label('grenade');
  document.querySelector('#keys-help').textContent = label('primary') + ' 主武器 · ' + label('secondary') +
    ' 副武器 · ' + label('swap') + ' 切枪 · ' + label('grenade') + ' 手雷 · ' + label('melee') +
    ' 近战 · ' + (keys.bindings.score.length ? '按住 ' + label('score') + ' 查看战绩' : '战绩未绑定') + ' · Esc 暂停';
  document.querySelector('#tip').textContent = label('fire') + ' 射击 · ' + label('ads') + ' 瞄准 · 按住鼠标键拖动转向';
}

export function mountTrainingKeys(controls, signal) {
  const keys = new TrainingKeyBindings(controls.bindings);
  const dialog = document.createElement('dialog');
  dialog.id = 'key-options';
  dialog.setAttribute('aria-labelledby', 'keys-title');
  dialog.innerHTML = `
    <div class="control-title"><h2 id="keys-title">键鼠按键</h2>
      <button type="button" data-key-reset>恢复默认</button><button type="button" data-key-done>完成</button>
    </div>
    <div class="key-list"></div>
    <div class="key-feedback"><span role="status"></span>
      <button type="button" data-key-replace hidden>替换原绑定</button>
      <button type="button" data-key-cancel hidden>取消</button>
    </div>`;
  document.body.append(dialog);
  const list = dialog.querySelector('.key-list'), status = dialog.querySelector('[role=status]');
  const cancel = dialog.querySelector('[data-key-cancel]'), replace = dialog.querySelector('[data-key-replace]');
  const reset = dialog.querySelector('[data-key-reset]'), done = dialog.querySelector('[data-key-done]');
  const instructions = '选中键位后按键、点击鼠标或滚动滚轮。仅本页生效，刷新后还原。';
  let selected, conflict, resetting, swallowClick;
  function render() {
    list.replaceChildren();
    for (const action of trainingActions) {
      const { id } = action, codes = keys.bindings[id];
      const row = document.createElement('div'), name = document.createElement('span');
      row.dataset.keyAction = id;
      name.textContent = title(action);
      row.append(name);
      for (let i = 0; i < Math.min(MAX_BINDINGS, codes.length + 1); i++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.keySlot = i;
        const current = selected?.id === id && selected.slot === i;
        button.setAttribute('aria-pressed', String(current));
        button.textContent = current ? '按键…' : codes[i] ? bindingLabel(codes[i]) : i ? '+' : '未绑定';
        button.setAttribute('aria-label', title(action) + '，' + (i ? '备用键 ' + i : '主键') + '，' +
          (button.textContent === '+' ? '添加' : button.textContent));
        row.append(button);
      }
      list.append(row);
    }
    replace.hidden = !conflict;
    cancel.hidden = !selected && !resetting;
    reset.textContent = resetting ? '确认恢复默认' : '恢复默认';
  }
  function focusSlot({ id, slot }) {
    const index = Math.min(slot, keys.bindings[id].length);
    list.querySelector('[data-key-action="' + id + '"] [data-key-slot="' + index + '"]')?.focus({ preventScroll: true });
  }
  function finish(message) {
    const previous = selected;
    selected = conflict = resetting = null;
    status.textContent = message;
    render();
    if (previous) focusSlot(previous);
  }
  function cancelChange() { finish('已取消，原键位未修改。'); }
  function assign(code, confirmed = false) {
    const { id, slot, label } = selected;
    if (id === 'score' && code?.startsWith('Wheel')) {
      status.textContent = '查看战绩需要按住，换一个键或按 Esc 取消。';
      return;
    }
    const result = keys.assign(id, slot, code, { replace: confirmed });
    if (result.conflict) {
      conflict = code;
      status.textContent = bindingLabel(code) + ' 已用于「' + title(result.conflict) + '」。替换后将从该操作移除。';
      render();
      cancel.focus();
    } else if (result.error) {
      status.textContent = '此键不可用，换一个键或按 Esc 取消。';
    } else {
      finish(code ? label + ' 已设为 ' + bindingLabel(code) + '。' : '已清除「' + label + '」的这个键位。');
    }
  }
  const listen = (node, type, fn, options) => node.addEventListener(type, fn, { signal, ...options });
  listen(keys, 'change', () => refreshHints(keys));
  refreshHints(keys);
  listen(document.querySelector('#edit-keys'), 'click', () => {
    finish(instructions);
    dialog.showModal();
    list.scrollTop = 0;
  });
  listen(document.querySelector('#control-options'), 'close', () => dialog.close());
  listen(dialog, 'close', () => { selected = conflict = resetting = null; });
  listen(done, 'click', () => dialog.close());
  listen(cancel, 'click', cancelChange);
  listen(replace, 'click', () => assign(conflict, true));
  listen(reset, 'click', () => {
    if (resetting) {
      keys.reset();
      finish('已恢复训练默认按键。');
    } else {
      selected = conflict = null;
      resetting = true;
      status.textContent = '再次点击确认，将本页所有键鼠按键恢复为训练默认值。';
      render();
    }
  });
  listen(list, 'click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const id = button.parentElement.dataset.keyAction;
    selected = { id, slot: Number(button.dataset.keySlot), label: title(trainingActions.find(action => action.id === id)) };
    conflict = resetting = null;
    status.textContent = '正在设置「' + selected.label + '」，请按新键。Delete 清空，Esc 取消。';
    render();
    focusSlot(selected);
  });
  listen(window, 'keydown', event => {
    if (!dialog.open) return;
    if (event.code === 'Escape') {
      event.stopPropagation();
      if (!selected && !resetting) return;
      event.preventDefault();
      cancelChange();
      return;
    }
    if (!selected || conflict) return;
    if (event.metaKey || event.altKey) { cancelChange(); return; }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.code === 'Backspace' || event.code === 'Delete') assign(null);
    else assign(event.code);
  }, { capture: true });
  const capturing = () => dialog.open && selected && !conflict;
  for (const type of ['mousedown', 'mouseup']) listen(dialog, type, event => {
    if (!capturing() || event.target.closest('.key-feedback,.control-title')) return;
    event.preventDefault();
    if (type === 'mouseup') {
      // Suppress the synthetic click following a successful mouse binding.
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
      assign('Mouse' + event.button);
    }
  }, { capture: true });
  for (const type of ['click', 'auxclick', 'contextmenu']) listen(dialog, type, event => {
    if (!swallowClick && type === 'click') return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });
  listen(dialog, 'wheel', event => {
    if (!capturing() || !event.deltaY || event.ctrlKey) return;
    event.preventDefault();
    assign(event.deltaY < 0 ? 'WheelUp' : 'WheelDown');
  }, { passive: false });
  listen(window, 'blur', () => { if (dialog.open && (selected || resetting)) cancelChange(); });
  signal.addEventListener('abort', () => dialog.remove(), { once: true });
}
