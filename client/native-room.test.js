import test from 'node:test';
import assert from 'node:assert/strict';
import { mountNativeRoom } from './native-room.js';
import { applyCombatFeedback } from './online-feedback.js';
import { BoundInput } from './key-bindings.js';
import { InputDevices } from './input-devices.js';
import { TouchInput } from './touch-input.js';

function fixture(t, entryPage = 'online') {
  const input = {
    el: new EventTarget(), unlock() {}, enabled: true,
    keys: new Set(), down: new Set(), up: new Set(),
    touchKeys: new Set(), touchDown: new Set(), touchUp: new Set(),
    held(code) { return this.enabled && (this.keys.has(code) || this.touchKeys.has(code)); },
    pressed(code) { return this.enabled && (this.down.has(code) || this.touchDown.has(code)); },
    endFrame() { this.down.clear(); this.up.clear(); this.touchDown.clear(); this.touchUp.clear(); },
  };
  const engine = {
    input, player: { alive: true }, game: {}, phase: 'live', resetArsenal() {},
    ctx: { arsenal: { def: { auto: true } }, settings: {}, combat: {},
      match: { bots: [], k9: { clear() {} } }, hud: { show() {}, menus: { go() {} } } },
  };
  const pad = { index: 0, id: 'pad', mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] };
  const devices = new InputDevices({ getPads: () => [pad] });
  devices.save({ mode: 'gamepad' });
  devices.bind(engine);
  const original = input.held;
  const room = mountNativeRoom(engine, 'ar', entryPage);
  engine.game.state = 'playing';
  engine.ctx.match.state = 'live';
  t.after(() => { room.dispose(); assert.equal(input.held, original); devices.dispose(); });
  return { engine, input, pad, devices };
}

test('the shared native training room keeps its own trigger behavior', t => {
  const { input } = fixture(t, 'training');
  input.down.add('Mouse0');
  assert.equal(input.held('Mouse0'), false);
});

test('automatic fire sees a short mouse, rebound key, touch or sampled trigger tap for one frame', t => {
  const { input, pad, devices } = fixture(t);
  const keys = new BoundInput(input, devices.keyBindings);
  const touch = new TouchInput(input);
  function checkTap() {
    assert.equal(input.keys.size + input.touchKeys.size, 0);
    assert.equal(input.held('Mouse0'), true);
    input.endFrame();
    assert.equal(input.held('Mouse0'), false);
  }
  keys.press('Mouse0'); keys.release('Mouse0');
  checkTap();
  devices.keyBindings.assign('fire', 0, 'KeyJ');
  keys.press('KeyJ'); keys.release('KeyJ');
  checkTap();
  touch.press('Mouse0'); touch.release('Mouse0');
  checkTap();
  devices.gamepad.poll(0);
  pad.buttons[7] = { pressed: true };
  devices.gamepad.poll(16);
  pad.buttons[7].pressed = false;
  devices.gamepad.poll(32);
  checkTap();
});

test('short taps respect input, player and round state and leave semi-auto and held controls alone', t => {
  const { engine, input } = fixture(t);
  input.down.add('Mouse0');
  input.down.add('KeyW');
  assert.equal(input.held('KeyW'), false);
  for (const [target, key, value] of [
    [input, 'enabled', false], [engine.game, 'state', 'paused'], [engine.game, 'state', 'menu'],
    [engine, 'phase', 'countdown'], [engine, 'ending', true], [engine.player, 'alive', false],
    [engine.ctx.arsenal.def, 'auto', false],
  ]) {
    const before = target[key];
    target[key] = value;
    assert.equal(input.held('Mouse0'), false, key);
    target[key] = before;
  }
  assert.equal(input.pressed('Mouse0'), true);
  input.keys.add('Mouse0');
  input.endFrame();
  assert.equal(input.held('Mouse0'), true);
  input.keys.delete('Mouse0');
  assert.equal(input.held('Mouse0'), false);
});

test('multi-pellet confirmations promote the marker within one frame and keep ordinary hits distinct', t => {
  const { engine } = fixture(t);
  const marks = [];
  engine.net = { id: 1 };
  engine.actor = () => null;
  engine.specs = [{ id: 'shotgun', pellets: 8 }, { id: 'ar', pellets: 1 }];
  engine.ctx.hud.hit = (head, kill) => marks.push([head, kill]);
  const body = { type: 'damage', attacker: 1, id: 2, weapon: 'shotgun', hp: 80, head: false };
  for (let i = 0; i < 8; ++i) applyCombatFeedback(engine, body);
  applyCombatFeedback(engine, { ...body, head: true });
  applyCombatFeedback(engine, body);
  applyCombatFeedback(engine, { type: 'kill', killer: 1, victim: 2, weapon: body.weapon, head: false });
  applyCombatFeedback(engine, { ...body, id: 3 });
  assert.deepEqual(marks, [[false, false], [true, false], [false, true]]);
  engine.ctx.hud.update(1 / 120);
  applyCombatFeedback(engine, body);
  for (let i = 0; i < 2; ++i) applyCombatFeedback(engine, { ...body, weapon: 'ar' });
  assert.deepEqual(marks.slice(3), Array(3).fill([false, false]));
  engine.ctx.hud.update(1 / 120);
  for (let i = 0; i < 4; ++i) applyCombatFeedback(engine, { ...body, type: 'zombie-hit', kill: true });
  assert.deepEqual(marks.slice(6), [[false, true]]);
});
