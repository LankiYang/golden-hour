import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { installM200Handling, prepareM200Gun } from './m200-handling.js';

test('M200 reloads finish at the authoritative duration and bolt poses restore the grip', () => {
  const root = new Group(), bolt = new Group(), gripR = new Group();
  bolt.name = 'Bolt';
  bolt.position.set(0, .04, .111);
  root.add(bolt);
  gripR.position.set(.014, -.044, .13);
  const home = gripR.position.clone();
  let sampled = 0;
  const clip = { duration: 1.9, events: [{ type: 'ammo', t: 1.22 }], apply: time => { sampled = time; } };
  const gun = { root, anchors: { gripR }, clips: { fire: clip, reload: clip, reloadEmpty: clip }, resetPose() {} };
  prepareM200Gun(gun);
  assert.equal(gun.clips.reload.events[0].t, 2.8);
  gun.clips.reload.apply(2.8, {});
  assert.equal(sampled, 1.9);
  gun.clips.fire.apply(.5, {});
  assert.ok(bolt.position.z > .18 && gripR.position.y > home.y);
  gun.resetPose();
  assert.deepEqual(gripR.position.toArray(), home.toArray());
  assert.deepEqual(bolt.position.toArray(), [0, .04, .111]);
  assert.equal(bolt.rotation.z, 0);
});

test('M200 ejects one case during the bolt cycle and switching cancels pending effects', () => {
  const effects = [];
  const slot = { def: { id: 'm200', adsTime: .4 }, ammo: 5 };
  const arsenal = {
    slot, get def() { return this.slot.def; },
    state: 'ready', sinceFire: 9, ads: 1,
    _fire(round) { round.ammo--; this.sinceFire = 0; this._eject(); },
    _eject() { effects.push(['case', this.def.id]); },
    update(dt) { this.sinceFire += dt; },
    startReload() { this.state = 'reload'; },
    reset() { this.sinceFire = 9; },
  };
  installM200Handling({ debug: { arsenal, ctx: { player: { alive: true }, audio: { reload: (...args) => effects.push(args) } } } });
  arsenal._fire(slot, slot.def, 1);
  arsenal.startReload();
  assert.equal(arsenal.state, 'ready');
  assert.equal(effects.length, 0);
  arsenal.update(.2);
  assert.ok(arsenal.ads < 1);
  arsenal.update(.13);
  arsenal.update(.1);
  assert.equal(effects.filter(event => event[0] === 'case').length, 1);
  arsenal.update(.6);
  assert.deepEqual(effects.at(-1), ['m200', 'pump_fwd']);
  arsenal.update(.23);
  assert.equal(arsenal.state, 'reload');
  arsenal.state = 'ready';
  arsenal._fire(slot, slot.def, 0);
  arsenal.slot = { def: { id: 'pistol' }, ammo: 15 };
  arsenal.update(.5);
  assert.equal(effects.filter(event => event[0] === 'case').length, 1);
  arsenal._fire(arsenal.slot, arsenal.slot.def, 0);
  assert.deepEqual(effects.at(-1), ['case', 'pistol']);
});
