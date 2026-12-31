import { pairedLoadout, trainingLoadouts } from './training-loadouts.js';
import { standalonePreset } from './weapon-presets.js';
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';
import { partLabel, slotLabels } from './attachment-profiles.js';

function button(group, key, id, label) {
  const el = document.createElement('button');
  el.type = 'button';
  el.dataset[key] = id;
  el.textContent = label;
  group.append(el);
  return el;
}

// The two entry points (quick selection and detailed assembly) commit the
// same immutable preset, only after BOTH local views have been prepared.
export function mountLoadouts(panel, initial, select, signal, inspect) {
  let loadout = initial, slot = 'optic', opened = false, pointer, frame;
  const main = panel.closest('main'), $ = selector => main.querySelector(selector);
  const weapons = $('#weapons'), magazines = $('#magazines'), mode = $('#fire-mode');
  const paired = $('#paired-weapon'), optics = $('#optics'), toggle = $('#smith-open');
  const slots = $('#slots'), options = $('#parts'), metrics = $('#performance');
  const element = $('#turntable'), view = { element, yaw: -.16, roll: -.12 };
  const lastUsed = new Map([[loadout.weapon, loadout], [loadout.partner.weapon, loadout.partner]]);
  const listen = (el, event, handler) => el.addEventListener(event, handler, { signal });

  function paint() {
    if (frame || !opened) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (opened) inspect(view);
    });
  }
  function resetView() {
    view.yaw = -.16;
    view.roll = -.12;
    paint();
  }
  function turn(dx, dy) {
    view.yaw += dx;
    view.roll = Math.max(-1.5, Math.min(1.5, view.roll + dy));
    paint();
  }
  listen(element, 'pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    element.setPointerCapture(e.pointerId);
    pointer = e;
  });
  listen(element, 'lostpointercapture', () => { pointer = null; });
  listen(element, 'pointermove', e => {
    if (pointer?.pointerId !== e.pointerId) return;
    turn((e.clientX - pointer.clientX) * .012, (e.clientY - pointer.clientY) * .012);
    pointer = e;
  });
  listen(element, 'dblclick', resetView);
  listen(element, 'keydown', e => {
    if (e.key === 'Home') resetView();
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    turn(e.key === 'ArrowLeft' ? -.2 : e.key === 'ArrowRight' ? .2 : 0,
      e.key === 'ArrowUp' ? -.15 : e.key === 'ArrowDown' ? .15 : 0);
  });
  signal.addEventListener('abort', () => { opened = false; cancelAnimationFrame(frame); }, { once: true });

  const factory = () => standalonePreset(loadout.weapon);
  const replace = (key, id) => standalonePreset(loadout.weapon, { ...loadout.build, [key]: id });
  const available = () => WEAPON_ATTACHMENT_CHOICES[loadout.weapon];
  const previous = new Set();
  for (const preset of trainingLoadouts) {
    const { weapon, label } = preset;
    if (previous.has(weapon)) continue;
    previous.add(weapon);
    const el = button(weapons, 'weapon', weapon, label);
    listen(el, 'click', () => choose(lastUsed.get(weapon) ?? preset, el));
  }
  for (const key of ATTACHMENT_SLOTS) {
    const el = button(slots, 'slot', key, slotLabels[key]);
    listen(el, 'click', () => { slot = key; describe(); });
  }
  // Buttons in these groups are replaced on every successful selection.
  // Keep listeners on the stable containers, not on detached buttons.
  for (const [group, key] of [[optics, 'optic'], [magazines, 'magazine'], [options, 'part']]) {
    listen(group, 'click', e => {
      const el = e.target.closest('button');
      if (el?.parentElement === group) choose(replace(key === 'part' ? slot : key, el.dataset[key]), el);
    });
  }
  function quick(group, key, choices) {
    group.replaceChildren();
    group.hidden = !choices.length;
    for (const id of choices) {
      const choice = replace(key, id);
      const label = key === 'optic' ? choice.opticLabel + ' ' + Number(choice.zoom.toFixed(2)) + '×' : partLabel(key, choice);
      const el = button(group, key, id, label);
      el.dataset.owner = choice.weapon;
      el.setAttribute('aria-pressed', String(loadout.build[key] === id));
    }
  }
  function describe() {
    const base = factory(), { build, label, capacity, adsTime, reloadTime, kickScale } = loadout;
    const supported = ATTACHMENT_SLOTS.filter(key => available()[key].length);
    const count = supported.filter(key => build[key] !== base.build[key]).length;
    $('#smith-name').textContent = label;
    $('#smith-reset').disabled = count === 0;
    $('#slot-count').textContent = '改装 ' + count + ' / ' + supported.length;
    for (const el of slots.children) {
      const key = el.dataset.slot;
      el.hidden = !supported.includes(key);
      el.setAttribute('aria-pressed', String(key === slot));
      el.classList.toggle('modified', build[key] !== base.build[key]);
      el.title = slotLabels[key] + ' · ' + partLabel(key, loadout);
    }
    options.replaceChildren();
    for (const id of available()[slot]) {
      const choice = replace(slot, id);
      const el = button(options, 'part', id, partLabel(slot, choice));
      el.setAttribute('aria-pressed', String(id === build[slot]));
    }
    metrics.replaceChildren();
    function metric(title, value, direction) {
      const cell = document.createElement('div'), key = document.createElement('dt'), amount = document.createElement('dd');
      key.textContent = title;
      amount.textContent = value;
      if (Math.abs(direction) > .0001) amount.className = direction > 0 ? 'gain' : 'loss';
      cell.append(key, amount);
      metrics.append(cell);
    }
    metric('弹量', capacity + ' 发', capacity - base.capacity);
    metric('开镜', Math.round(adsTime * 1000) + ' ms', base.adsTime - adsTime);
    metric(loadout.pump ? '整管装填' : '整匣装填', Number(reloadTime.toFixed(3)) + ' s', base.reloadTime - reloadTime);
    metric('后坐动作', Math.round(kickScale * 100) + '%', base.kickScale - kickScale);
  }
  function highlight() {
    for (const el of weapons.children) el.setAttribute('aria-pressed', String(el.dataset.weapon === loadout.weapon));
    quick(magazines, 'magazine', available().magazine);
    quick(optics, 'optic', loadout.opticLabel ? available().optic : []);
    paired.textContent = '出场 ' + loadout.label + '　⇄　' + loadout.partner.label + ' · ' + loadout.partner.capacity + ' 发';
    const action = loadout.boltAction ? '栓动' : loadout.pump ? '泵动' : loadout.auto ? '全自动' : '半自动';
    mode.textContent = action + ' · ' + loadout.rpm + ' RPM';
    if (opened) { describe(); paint(); }
  }
  async function choose(choice, el) {
    if (choice.build === loadout.build || panel.disabled) return;
    const focus = el.matches(':focus-visible');
    const next = pairedLoadout(choice, loadout);
    if (await select(next)) {
      loadout = next;
      lastUsed.set(next.weapon, choice);
      highlight();
    }
    if (focus && document.activeElement === document.body) {
      const active = opened ? $('#parts [aria-pressed=true]') : el.isConnected ? el :
        el.dataset.optic ? $('#optics [aria-pressed=true]') : $('#magazines [aria-pressed=true]');
      active?.focus({ preventScroll: true });
    }
  }
  function setOpen(value) {
    if (opened === value || panel.disabled) return;
    opened = value;
    toggle.setAttribute('aria-expanded', String(value));
    main.classList.toggle('editing', value);
    for (const id of ['#inspection', '#workshop', '#smith-back']) $(id).hidden = !value;
    if (value) {
      slot = 'optic';
      describe();
      resetView();
      slots.firstElementChild.focus({ preventScroll: true });
    } else {
      pointer = null;
      inspect(null);
      toggle.focus({ preventScroll: true });
    }
  }
  const close = () => setOpen(false);
  const open = () => setOpen(true);
  listen(toggle, 'click', open);
  listen($('#smith-back'), 'click', close);
  listen($('#smith-reset'), 'click', e => choose(factory(), e.currentTarget));
  listen(document, 'keydown', e => { if (e.key === 'Escape' && opened) close(); });
  highlight();
  return { open, close };
}
