import test from 'node:test';
import assert from 'node:assert/strict';
import { inputBuffer } from './training-controls.js';
import { clock } from './training-hud.js';

test('a click between frames fires once while held aim and motion persist', () => {
  const buffer = inputBuffer();
  buffer.press(2, 'ads');
  buffer.press('KeyW', 'forward');
  buffer.press(0, 'fire');
  buffer.release(0);
  buffer.look(12, -20);
  buffer.look(4, 5);
  const input = buffer.read(true);
  assert.equal(input.forward, 1);
  assert.equal(input.ads, true);
  assert.equal(input.fire, true);
  assert.ok(input.yawDelta < 0 && input.pitchDelta > 0);
  const next = buffer.read(true);
  assert.equal(next.fire, false);
  assert.equal(next.ads, true);
  assert.ok(!next.yawDelta && !next.pitchDelta);
  buffer.reset();
  assert.equal(buffer.read(false).forward, 0);
  assert.equal(buffer.read(false).ads, false);
});

test('multitouch, keyboard and slide edges do not cancel one another', () => {
  const buffer = inputBuffer();
  buffer.stick(-.33, -1);
  buffer.press('KeyC', 'crouch');
  buffer.press('touch3', 'crouch');
  buffer.press('touch2', 'grenade');
  buffer.release('touch2');
  const input = buffer.read(false);
  assert.equal(input.grenade, true);
  assert.equal(input.slide, true);
  assert.equal(input.sprint, true);
  assert.equal(input.right, -.33);
  buffer.release('KeyC');
  const next = buffer.read(false);
  assert.equal(next.grenade, false);
  assert.equal(next.slide, false);
  assert.equal(next.crouch, true);
  buffer.reset();
  assert.equal(buffer.read(false).sprint, false);
});

test('clock rounds toward the remaining match time', () => {
  assert.equal(clock(479.99), '08:00');
  assert.equal(clock(.002), '00:01');
  assert.equal(clock(-1), '00:00');
});

test('menu and viewer share the same pose for Go and authored spawns', async () => {
  const { mapCamera } = await import('./maps/map-registry.js');
  const map = { id: 'killhouse' };
  const camera = mapCamera(map, [{ pos: [-13, 0, 35], yaw: -.372472 }]);
  assert.deepEqual(camera, [-13, 1.65, 35, -.372472, 0, 70]);
  assert.deepEqual(mapCamera(map, [{ pos: { X: -13, Y: 0, Z: 35 }, yaw: -.372472 }]), camera);
  assert.throws(() => mapCamera(map, [{ pos: {} }]), /出生点/);
});

test('optical sensitivity follows the magnification including the return to 1× during cycling', () => {
  const buffer = inputBuffer();
  const pan = (ads, zoom) => {
    buffer.look(100, -60);
    const { yawDelta, pitchDelta } = buffer.read(ads, zoom);
    return [yawDelta, pitchDelta];
  };
  const hip = pan(false);
  for (const zoom of [1, 1.01, 2.34, 3, 4.65]) {
    pan(true, zoom).forEach((angle, i) => assert.ok(Math.abs(angle * zoom - hip[i]) < 1e-10));
  }
  // Fixed-sensitivity iron sights retain their previous feel.
  assert.ok(Math.abs(pan(true)[0] + .145) < 1e-10);
});

test('one swap per key or finger even across frame boundaries and a held press', () => {
  const b = inputBuffer();
  for (const [key, action] of [['Digit1', 'primary'], ['Digit2', 'secondary'], ['KeyQ', 'swap'], ['touch4', 'swap']]) {
    b.press(key, action);
    assert.equal(b.read(false).equip, action);
    b.press(key, action);
    assert.equal(b.read(false).equip, undefined);
    b.release(key);
    b.press(key, action);
    b.release(key);
    assert.equal(b.read(false).equip, action);
    assert.equal(b.read(false).equip, undefined);
  }
});
