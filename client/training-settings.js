import { mountTrainingKeys } from './training-keys.js';
import { mountLayoutEditor } from './training-layout.js';

// Local overrides last only as long as this training page. The device
// manager and progression store in the original game remain independent.
export function mountControlSettings(controls, signal) {
  const open = document.querySelector('#controls-open'), dialog = document.querySelector('#control-options');
  const $ = id => dialog.querySelector('#' + id);
  const device = $('input-device'), profile = $('input-profile'), mode = $('aim-mode'), auto = $('aim-auto');
  const { gyro } = controls;
  mountTrainingKeys(controls, signal);
  $('touch-controls').insertAdjacentHTML('afterbegin', `
    <label>转向灵敏度 <output id="touch-value"></output>
      <input id="touch-sensitivity" aria-label="触屏转向灵敏度" type="range" min=".25" max="3" step=".05"></label>
    <label class="check"><input type="checkbox" id="touch-fire-look">开火键可拖动瞄准</label>
    <button id="edit-layout" type="button">自定义摇杆与按键布局</button>`);
  mountLayoutEditor(dialog, controls, signal, refresh);
  const guide = document.querySelector('.touch-guide');
  function refreshGyro() {
    const status = gyro.unavailable || gyro.status;
    const hint = { unsupported: '此设备未提供运动传感器。', denied: '未获得运动权限，可重新选择开启。',
      blocked: '当前页面不允许运动传感器。', https: '需要安全连接才能使用陀螺仪。',
      'no-data': '未收到传感器数据，请检查设备的运动权限。', requesting: '等待运动权限…' };
    $('gyro-mode').disabled = !!gyro.unavailable || status === 'requesting';
    $('gyro-mode').value = !gyro.unavailable && gyro.preferences.enabled ? gyro.preferences.mode : 'off';
    $('gyro-sensitivity').disabled = !!gyro.unavailable;
    $('gyro-sensitivity').value = gyro.preferences.sensitivity;
    $('gyro-value').textContent = gyro.preferences.sensitivity.toFixed(2);
    $('gyro-status').textContent = hint[status] || '滑动转向，轻转设备微调准星。';
  }
  function refresh() {
    const p = controls.preferences, selected = profile.value;
    device.value = p.mode;
    mode.value = p.aim[selected].mode;
    auto.checked = p.aim[selected].auto;
    $('keys-help').hidden = $('edit-keys').hidden = selected !== 'keyboard';
    $('pad-controls').hidden = selected !== 'gamepad';
    $('touch-controls').hidden = selected !== 'touch';
    $('touch-sensitivity').value = controls.layout.sensitivity;
    $('touch-value').textContent = controls.layout.sensitivity.toFixed(2);
    $('touch-fire-look').checked = controls.layout.fireLook;
    guide.textContent = controls.layout.controls.stick.x > .5
      ? '右手移动 · 左手滑动转向 · 横屏体验更佳' : '左手移动 · 右手滑动转向 · 横屏体验更佳';
    $('pad-sensitivity').value = p.sensitivity;
    $('pad-value').textContent = p.sensitivity.toFixed(2);
    $('pad-deadzone').value = p.deadzone;
    $('pad-dead-value').textContent = Math.round(p.deadzone * 100) + '%';
    $('pad-invert').checked = p.invertY;
    refreshGyro();
  }
  refresh();
  open.addEventListener('click', e => {
    profile.value = controls.preferences.mode === 'auto' && e.pointerType === 'touch' ? 'touch' : controls.device;
    refresh();
    dialog.showModal();
  }, { signal });
  dialog.addEventListener('input', ({ target: node }) => {
    if (node.closest('#layout-editor')) return;
    if (node.id === 'touch-sensitivity' || node.id === 'touch-fire-look') {
      controls.configureLayout({ sensitivity: $('touch-sensitivity').valueAsNumber, fireLook: $('touch-fire-look').checked });
    } else if (node === device) {
      controls.configure({ mode: device.value });
      if (device.value !== 'auto') profile.value = device.value;
    } else if (node === mode || node === auto) {
      controls.configure({ aim: { [profile.value]: { mode: mode.value, auto: auto.checked } } });
    } else if (node.closest('#pad-controls')) {
      controls.configure({ sensitivity: $('pad-sensitivity').valueAsNumber,
        invertY: $('pad-invert').checked, deadzone: $('pad-deadzone').valueAsNumber });
    } else if (node.id === 'gyro-sensitivity') {
      gyro.save({ sensitivity: node.valueAsNumber });
    } else if (node.id === 'gyro-mode') {
      const selected = node.value;
      if (selected === 'off') gyro.disable();
      else {
        gyro.save({ mode: selected });
        if (!gyro.preferences.enabled || gyro.status === 'no-data') void gyro.enable();
      }
    }
    refresh();
  }, { signal });
  gyro.addEventListener('change', refreshGyro, { signal });
  return { screen(stage) {
    open.disabled = !['ready', 'paused', 'over'].includes(stage);
    if (open.disabled && dialog.open) dialog.close();
  } };
}
