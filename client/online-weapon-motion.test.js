import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineWeaponMotion } from './online-weapon-motion.js';
import { installM200Handling } from './m200-handling.js';
import { beginReload, advanceReload } from './reload-sync.js';
import { WEAPON_IDS } from './weapon-catalog.js';

function fixture(id = 'ar') {
  const motion = createOnlineWeaponMotion();
  const player = { alive: true, mode: 'normal', stance: 'stand', speed: 0, adsK: 0, e: { onGround: true } };
  const vm = { id }, slot = { def: { id, mag: 30 }, ammo: 12, reserve: 90 };
  const arsenal = { slot, get def() { return this.slot.def; }, state: 'ready', sinceFire: 9 };
  const ctx = { arsenal, vm, player };
  const engine = { player, ctx };
  const sample = (weapon = vm.id, dt = 1 / 60) => motion.sample(engine, dt, weapon);
  const play = (state, clipName, clipT = .2, clipDur = .8) =>
    Object.assign(arsenal, { state, clipName, clipT, clipDur });
  return { engine, player, vm, slot, arsenal, ctx, motion, sample, play };
}

test('motion reads the native camera aim and ground speed, and reuses one state without mutating the host', () => {
  const { engine, player, vm, slot, arsenal, ctx, sample } = fixture();
  Object.assign(player, { speed: 2.5, adsK: .15625, stance: 'crouch' });
  Object.assign(arsenal, { ads: .25, adsHeld: true });
  const first = sample();
  assert.deepEqual(first, { alive: true, ads: .15625, move: .5, sprint: false, slide: false, melee: 0,
    reloading: false, reloadProgress: 0, draw: 0, grenade: 0, shotAge: Infinity, fired: false });
  Object.assign(player, { speed: 7, adsK: 0, stance: 'stand', sprinting: true });
  arsenal.adsHeld = false;
  assert.equal(sample(), first);
  assert.ok(first.sprint && first.move === 1);
  arsenal.triggerDown = true;
  assert.equal(sample().sprint, false);
  arsenal.triggerDown = false;
  player.e.onGround = false;
  for (const object of [player.e, player, vm, slot.def, slot, arsenal, ctx, engine]) Object.freeze(object);
  assert.equal(sample().move, 0);
  assert.equal(first.sprint, false);
});

test('a standing slide replaces sprint but preserves the native shot, bolt, aim and reload clocks', () => {
  const { player, arsenal, motion, sample, play } = fixture('m200');
  Object.assign(player, { mode: 'slide', sprinting: true, speed: 8 });
  const pose = sample();
  assert.ok(pose.slide && !pose.sprint && pose.move === 1);
  player.adsK = .94;
  motion.fire('m200');
  assert.ok(sample().fired && pose.slide && pose.ads === .94 && pose.shotAge === 0);
  arsenal.sinceFire = .32;
  assert.ok(!sample().fired && pose.slide && pose.shotAge === .32);
  Object.assign(player, { mode: 'normal', stance: 'crouch', adsK: 0 });
  arsenal.sinceFire = .4;
  assert.ok(!sample().slide && !pose.sprint && pose.shotAge === .4);
  Object.assign(player, { mode: 'slide', stance: 'stand' });
  play('reload', 'reload');
  assert.ok(sample().slide && pose.reloading && pose.reloadProgress === .25);
  for (const stance of ['crouch', 'prone', 'slide', undefined]) {
    player.stance = stance;
    assert.equal(sample(), null);
  }
});

test('melee follows the host from wind-up through contact and recovery without firing or advancing the clip', () => {
  for (const id of WEAPON_IDS) {
    const { player, arsenal, motion, sample, play } = fixture(id);
    Object.assign(player, { sprinting: true, speed: 6 });
    motion.fire(id);
    for (const time of [0, .085, .185, .26, .45]) {
      play('melee', 'melee', time, .45);
      arsenal.did = time > .185;
      const pose = sample();
      assert.equal(pose.melee, time / .45);
      assert.equal(sample(id, .1).melee, time / .45);
      assert.ok(!pose.fired && !pose.sprint && !pose.reloading && !pose.grenade);
      assert.equal(pose.shotAge, Infinity);
      assert.equal(arsenal.clipT, time);
      assert.equal(arsenal.did, time > .185);
    }
    play('ready', 'melee', .45, .45);
    const ready = sample();
    assert.ok(ready.sprint && !ready.fired && ready.melee === 0);
    motion.fire(id);
    assert.ok(sample().fired);
    assert.equal(sample().fired, false);
  }
});

test('invalid melee clips return to the host and drop any pending shot, including during a slide', () => {
  const { player, motion, sample, play } = fixture();
  player.mode = 'slide';
  for (const [clip, t, duration] of [['inspect', .185, .45], ['melee', .185, .8],
    ['melee', -.1, .45], ['melee', .46, .45], ['melee', NaN, .45], ['melee', .185, 0]]) {
    motion.fire('ar');
    play('melee', clip, t, duration);
    assert.equal(sample(), null);
    play('ready', clip);
    assert.equal(sample().fired, false);
  }
});

test('only the active displayed slot can consume a fire cue, once, even when snapshots lead the swap', () => {
  for (const id of WEAPON_IDS) {
    const { player, motion, sample, vm, arsenal, play } = fixture(id);
    player.def = { id: 'pistol' };
    motion.fire(id);
    assert.equal(sample().fired, true);
    assert.equal(sample().fired, false);
    motion.fire(id);
    motion.reset();
    assert.equal(sample().fired, false);
    motion.fire(id);
    play('holster', 'holster');
    assert.equal(sample().draw, .25);
    assert.equal(sample().fired, false);
    const next = id === 'pistol' ? 'ar' : 'pistol';
    motion.fire(id);
    arsenal.slot = { def: { id: next } };
    assert.equal(sample(next), null);
    vm.id = next;
    assert.equal(sample(id), null);
    for (const clip of ['first', 'draw']) {
      play('draw', clip);
      assert.equal(sample().draw, .75);
      assert.equal(sample().fired, false);
    }
    play('ready', 'draw');
    motion.fire(id);
    assert.equal(sample().fired, false);
    assert.equal(sample().draw, 0);
  }
});

test('reload progress follows the adjusted native clip, independent of magazine counts and reload rate', () => {
  const { slot, arsenal, play, sample } = fixture();
  slot.def.reloadRate = .8;
  for (const clip of ['reload', 'reloadEmpty']) {
    play('reload', clip, .6 * slot.def.reloadRate, 2);
    const request = beginReload(arsenal, { reload: 2.4 }, 0, 1);
    advanceReload(request, arsenal);
    const pose = sample();
    assert.equal(pose.reloading, true);
    assert.equal(pose.reloadProgress, .25);
    assert.equal(sample().reloadProgress, .25, 'sampling cannot advance a clip');
    assert.equal(slot.ammo, 12);
    play('ready', clip);
    assert.equal(sample().reloadProgress, 0);
    assert.equal(pose.reloading, false);
  }
});

test('M12 reload start and finish never insert an extra shell, pump does not repeat the shot', () => {
  const { motion, sample, play } = fixture('shotgun');
  motion.fire('shotgun');
  assert.equal(sample().fired, true);
  play('pump', 'pump');
  assert.equal(sample().fired, false);
  assert.equal(sample().reloading, false);
  for (const [clip, time, expected] of [['reloadStart', .2, 0], ['reloadShell', .2, .5],
    ['reloadShell', .1, .25], ['reloadEnd', .2, 1]]) {
    play('reload', clip, time, .4);
    const pose = sample();
    assert.equal(pose.reloading, true);
    assert.equal(pose.reloadProgress, expected);
  }
});

test('M200 unscopes and re-aims on the native clock, with no dry-fire or respawn bolt replay', () => {
  const { motion, player, ctx, sample, slot, arsenal, play } = fixture('m200');
  Object.assign(slot.def, { zoom: 3, adsTime: .4 });
  Object.assign(arsenal, {
    ads: 1, adsHeld: true, _fire() { this.sinceFire = 0; motion.fire('m200'); },
    _eject() {}, startReload() {}, reset() {},
    update(dt) {
      this.sinceFire += dt;
      this.ads = Math.min(1, this.ads + dt / this.def.adsTime);
      player.adsK = this.ads * this.ads * (3 - 2 * this.ads);
    },
  });
  ctx.audio = { reload() {} };
  installM200Handling({ arsenal, ctx });
  player.adsK = 1;
  arsenal._fire(slot, slot.def, 1);
  const first = sample();
  assert.ok(first.fired && first.shotAge === 0 && first.ads === 1);
  for (let i = 1; i <= 90; i++) {
    arsenal.update(1 / 60);
    const pose = sample();
    assert.equal(pose.fired, false);
    assert.equal(pose.ads, player.adsK);
    if (i === 30) assert.ok(pose.ads < .001);
    if (i === 90) assert.equal(pose.ads, 1);
    assert.equal(pose.shotAge, arsenal.sinceFire < 1.25 ? arsenal.sinceFire : Infinity);
  }
  arsenal.sinceFire = .1;
  assert.equal(sample().shotAge, Infinity);
  arsenal._fire(slot, slot.def, 0);
  sample();
  arsenal.slot = { ...slot };
  assert.equal(sample().shotAge, Infinity);
  motion.fire('m200');
  sample();
  play('reload', 'reload');
  assert.equal(sample().shotAge, Infinity);
});

test('grenade follow-through starts only at release and other actions stay native', () => {
  const { motion, player, arsenal, sample, play } = fixture();
  play('throw', 'throw', .2, .75);
  arsenal.clip = { releaseT: .25 };
  assert.equal(sample(), null);
  arsenal.did = true;
  arsenal.clipT = .5;
  assert.equal(sample().grenade, .5);
  arsenal.clipT = .75;
  assert.equal(sample().grenade, 0);
  for (const [state, clip] of [['throw', 'k9'], ['inspect', 'inspect'], ['reload', 'melee'],
    ['pump', 'pump'], ['reload', 'reloadShell'], ['unknown', 'unknown']]) {
    play(state, clip);
    assert.equal(sample(), null);
  }
  play('draw', 'draw', 1, 0);
  assert.equal(sample(), null);
  play('ready', 'draw');
  for (const mode of ['dive', 'bellyslide', 'mantle', 'other']) {
    player.mode = mode;
    assert.equal(sample(), null);
  }
  player.mode = 'normal';
  player.stance = 'prone';
  assert.equal(sample(), null);
  player.stance = 'stand';
  motion.fire('ar');
  player.alive = false;
  assert.equal(sample(), null);
  player.alive = true;
  assert.equal(sample().fired, false);
  assert.equal(fixture('unknown').sample(), null);
});
