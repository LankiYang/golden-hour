import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { installM200Handling, m200EffectiveZoom, prepareM200Gun } from './m200-handling.js';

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

test('M200 stages magnification smoothly and avoids ads_in foley spam while holding ADS through bolt cycle', () => {
  for (const zoom of [2.34, 3, 4.65]) {
    let prevMag = 1;
    for (let i = 1; i <= 100; i++) {
      const k = i / 100;
      const eff = m200EffectiveZoom(zoom, k);
      const mag = 1 + (eff - 1) * k;
      assert.ok(mag >= prevMag - 1e-9, `magnification must be monotonic at k=${k}`);
      prevMag = mag;
    }
    assert.ok(Math.abs(1 + (m200EffectiveZoom(zoom, .35) - 1) * .35) < 1.15, 'early hip-to-shoulder lift avoids premature world zoom');
    assert.ok(Math.abs(m200EffectiveZoom(zoom, 1) - zoom) < 1e-9, 'full ADS reaches exact authored zoom');
  }

  const foley = [];
  const slot = { def: { id: 'm200', adsTime: .4, zoom: 3 }, ammo: 5 };
  const player = { alive: true, adsK: 1, zoom: 3 };
  const arsenal = {
    slot, get def() { return this.slot.def; },
    state: 'ready', sinceFire: 9, ads: 1, adsHeld: true,
    _fire(round) { round.ammo--; this.sinceFire = 0; },
    _eject() {},
    update(dt) {
      this.sinceFire += dt;
      const prev = this.ads;
      this.ads = Math.max(0, Math.min(1, this.ads + (this.adsHeld ? 1 : -1.25) * dt / this.def.adsTime));
      if (this.adsHeld && prev === 0) foley.push('ads_in');
      player.adsK = this.ads * this.ads * (3 - 2 * this.ads);
      player.zoom = this.def.zoom;
    },
    startReload() {},
    reset() {},
  };
  installM200Handling({ debug: { arsenal, ctx: { player, audio: { reload() {} } } } });
  arsenal._fire(slot, slot.def, 1);
  for (let step = 0; step < 80; step++) arsenal.update(1 / 60);
  assert.equal(foley.length, 1, 'holding RMB across the bolt cycle should trigger ads_in exactly once upon re-scoping');
  assert.ok(arsenal.ads > .5, 'holding RMB smoothly re-enters ADS after chambering');
});

test('M200 bolt action moves the animated wrist and releases the knob without accumulating offsets', () => {
  const root = new Group(), bolt = new Group(), gripR = new Group();
  bolt.name = 'Bolt';
  root.add(bolt);
  const pos = gripR.position.set(.012, -.023, .204).clone();
  const hand = { pos: pos.clone(), pose: new Float32Array(22), life: 1 };
  const rest = { pos, pose: new Float32Array(22) };
  const clip = { duration: .1, events: [], apply() {} };
  const gun = {
    root, anchors: { gripR }, arms: { rest: { R: rest }, clip: { R: hand } },
    clips: { fire: clip, reload: clip, reloadEmpty: clip },
    resetPose() { hand.pos.copy(rest.pos); hand.pose.set(rest.pose); },
  };
  prepareM200Gun(gun);
  for (const t of [.23, .47, .47, .95, 1.25]) {
    gun.clips.fire.apply(t, {});
    assert.ok(hand.pos.equals(gripR.position));
    if (t === .47) {
      assert.ok(Math.abs(hand.pos.z - pos.z - .113) < 1e-6);
      assert.ok(hand.pose[0] > 30);
    }
  }
  assert.ok(hand.pos.equals(pos));
  assert.deepEqual(hand.pose, rest.pose);
  gun.clips.fire.apply(.5, {});
  gun.resetPose();
  assert.ok(hand.pos.equals(pos) && gripR.position.equals(pos));
});
