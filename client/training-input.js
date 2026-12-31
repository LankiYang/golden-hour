import { aimPreferences } from './aim-input.js';
import { gamepadStick } from './gamepad-controls.js';
import { KeyBindings, KEY_ACTIONS } from './key-bindings.js';

// Standalone controls only read shared preferences. Menu edits stay local to the page.
export function trainingPreferences(storage) {
  let value;
  try { value = JSON.parse(storage?.getItem('gh-input-devices-v1')); } catch {}
  return normalize(value);
}

function normalize(value) {
  const number = (key, fallback, min, max) => Number.isFinite(value?.[key])
    ? Math.max(min, Math.min(max, value[key])) : fallback;
  return {
    mode: ['keyboard', 'touch', 'gamepad'].includes(value?.mode) ? value.mode : 'auto',
    sensitivity: number('sensitivity', 1, .25, 3), deadzone: number('deadzone', .18, .08, .35),
    invertY: value?.invertY === true, aim: aimPreferences(value?.aim),
  };
}

export function changePreferences(previous, patch) {
  const aim = {};
  for (const device of Object.keys(previous.aim))
    aim[device] = { ...previous.aim[device], ...patch.aim?.[device] };
  return normalize({ ...previous, ...patch, aim });
}

export const trainingActions = KEY_ACTIONS.filter(({ id }) => !['dive', 'inspect', 'interact', 'k9'].includes(id));

export function trainingBindings(storage, cooperative = false, classic = false) {
  const { bindings, byCode } = new KeyBindings({ storage });
  const result = new Map();
  for (const [code, action] of byCode) {
    if (trainingActions.includes(action) || (cooperative && action.id === 'interact') ||
        (classic && (action.id === 'dive' || action.id === 'k9'))) result.set(code, action.id);
  }
  // Q is the standalone swap shortcut. Preserve deliberate reassignments.
  if (bindings.grenade.join() === 'KeyG,KeyQ' && bindings.swap.join() === 'KeyE,WheelUp,WheelDown')
    result.set('KeyQ', 'swap');
  return result;
}

// Reuse the shared slot, duplicate and conflict rules. Only the current
// page's Map is updated, so input listeners never need to be reinstalled.
export class TrainingKeyBindings extends KeyBindings {
  constructor(current) {
    super();
    this.current = current;
    this.load(current);
  }
  load(mapping) {
    this.bindings = Object.fromEntries(KEY_ACTIONS.map(({ id }) => [id, []]));
    for (const [code, id] of mapping) this.bindings[id].push(code);
    this.reindex();
  }
  save() {
    this.reindex();
    this.current.clear();
    for (const [code, action] of this.byCode) this.current.set(code, action.id);
    this.dispatchEvent(new Event('change'));
    return { saved: true };
  }
  reset() {
    this.load(trainingBindings());
    return this.save();
  }
}

const mouseGain = .00235;

// Edges last until sampled even if a mouse or finger was already released.
// A toggle changes only on the first physical press of the action.
export function inputBuffer(cooperative = false, classic = false) {
  const down = new Map(), pending = new Set(), taps = new Set();
  let x = 0, y = 0, forward = 0, right = 0, autoSprint = false, latched = false;
  function press(id, action) {
    if (down.has(id)) return;
    if (action === 'ads' && ![...down.values()].includes('ads')) latched = !latched;
    down.set(id, action);
    pending.add(id);
  }
  function release(id, cancelled = false) {
    // A cancelled contact must not erase an earlier completed tap of the same action.
    if (pending.delete(id) && !cancelled) taps.add(down.get(id));
    down.delete(id);
  }
  function read(aiming, zoom, aim = {}, live = true) {
    const sensitivity = zoom >= 1 ? mouseGain / zoom : aiming ? .00145 : mouseGain;
    for (const id of pending) taps.add(down.get(id));
    pending.clear();
    const held = new Set(down.values());
    const scoreboard = held.has('score');
    for (const action of taps) held.add(action);
    const axis = (a, b, v) => Math.max(-1, Math.min(1, Number(held.has(a)) - Number(held.has(b)) + v));
    if (!live) latched = false;
    const input = {
      forward: axis('forward', 'back', forward), right: axis('right', 'left', right),
      sprint: held.has('sprint') || autoSprint, slide: taps.has('crouch'), scoreboard,
      yawDelta: -x * sensitivity, pitchDelta: -y * sensitivity,
      ads: live && ((aim.mode === 'toggle' ? latched : held.has('ads')) || (aim.auto === true && held.has('fire'))),
    };
    for (const key of ['fire', 'reload', 'grenade', 'jump', 'crouch', 'melee']) input[key] = held.has(key);
    input.equip = ['primary', 'secondary', 'swap'].find(key => taps.has(key));
    if (classic) {
      input.dive = live && taps.has('dive');
      input.k9 = live && taps.has('k9');
    }
    if (cooperative) {
      // The host can offer self-revival even while movement and aim are disabled.
      input.interact = taps.has('interact');
      input.torch = live && taps.has('torch');
    }
    taps.clear();
    x = y = 0;
    return input;
  }
  return {
    press, read, release,
    look(dx, dy) { x += dx; y += dy; },
    rotate(yaw, pitch) { x -= yaw / mouseGain; y -= pitch / mouseGain; },
    stick(dx, dy, sprint = -dy >= .93) { right = dx; forward = -dy; autoSprint = sprint; },
    reset() { down.clear(); pending.clear(); taps.clear(); x = y = forward = right = 0; autoSprint = latched = false; },
  };
}

const padActions = ['jump', 'crouch', 'reload', 'swap', 'grenade', 'melee', 'ads', 'fire',
  'score', null, null, 'melee', null, null, null, 'swap'];
const pressed = button => !!button?.pressed || button?.value > .5;

// A newly connected pad (or one used to dismiss a menu) must return to
// neutral before it can fire. Poll only from the host's existing frame loop.
export function trainingPad(getPads, cooperative = false, classic = false) {
  let identity, index, armed, sprint, stickHeld;
  function reset() { identity = index = null; armed = sprint = stickHeld = false; }
  reset();
  function current() {
    let pads;
    try { pads = Array.from(getPads() || []).filter(pad => pad?.mapping === 'standard' && pad.connected !== false); }
    catch { return; }
    return pads.find(pad => pad.index === index) || pads[0];
  }
  function poll(input, prefs, dt, choose) {
    const pad = current();
    const id = pad ? pad.index + ':' + pad.id : null;
    if (id !== identity) {
      const lost = identity !== null;
      reset();
      identity = id;
      index = pad?.index;
      if (lost) return 'lost';
    }
    if (!pad) return;
    const left = gamepadStick(pad.axes[0], pad.axes[1], prefs.deadzone);
    const right = gamepadStick(pad.axes[2], pad.axes[3], prefs.deadzone);
    if (!armed) {
      armed = !pad.buttons.some(pressed) && !left.x && !left.y && !right.x && !right.y;
      return;
    }
    if (!choose(pad.buttons.some(pressed) || Math.hypot(left.x, left.y) > .35 || Math.hypot(right.x, right.y) > .35)) return;
    if (pressed(pad.buttons[9])) return 'pause';
    for (let i = 0; i < padActions.length; i++) {
      const action = cooperative && i === 4 ? 'interact' :
        classic && i === 13 ? 'dive' : classic && i === 14 ? 'k9' : padActions[i];
      if (!action) continue;
      if (pressed(pad.buttons[i])) input.press(i, action);
      else input.release(i);
    }
    const click = pressed(pad.buttons[10]);
    if (click && !stickHeld) sprint = !sprint;
    stickHeld = click;
    if (Math.hypot(left.x, left.y) < .1 || pressed(pad.buttons[6]) || pressed(pad.buttons[7])) sprint = false;
    input.stick(left.x, left.y, sprint);
    const speed = 2.8 * prefs.sensitivity * Math.min(.1, Math.max(0, dt));
    input.rotate(-right.x * Math.abs(right.x) * speed,
      right.y * Math.abs(right.y) * speed * (prefs.invertY ? 1 : -1));
  }
  return { poll, reset, startHeld: () => pressed(current()?.buttons[9]) };
}
