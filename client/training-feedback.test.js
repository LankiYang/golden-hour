import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrainingFeedback, incomingBearing } from './training-feedback.js';

const me = { id: 1, life: 1, x: 2, z: 3, yaw: 0 };
const shot = { type: 'damage', attacker: 1, id: 2, weapon: 'm200' };
const kill = { type: 'kill', killer: 1, victim: 2, weapon: 'm200' };

test('local fire and other actors cannot confirm a hit; pellets keep the strongest marker', () => {
  const fx = createTrainingFeedback();
  fx.event({ type: 'shot', id: 1, local: true }, me);
  fx.event({ ...shot, attacker: 3 }, me);
  fx.event({ ...kill, killer: 3 }, me);
  assert.equal(fx.hit, 0);
  assert.equal(fx.notice, 0);
  fx.event(shot, me);
  assert.equal(fx.marker, 'hit');
  assert.equal(fx.head, false);
  fx.event({ ...shot, head: true }, me);
  fx.event(shot, me);
  assert.equal(fx.head, true);
  fx.event({ ...kill, head: true }, me);
  fx.event({ ...shot, id: 3 }, me);
  assert.equal(fx.marker, 'kill');
  assert.equal(fx.head, true);
  fx.update(.4, me);
  assert.equal(fx.hit, 0);
  assert.ok(fx.notice > 0);
  fx.update(1.5, me);
  assert.equal(fx.notice, 0);
});

test('go multikill flags control independent weapon chains; death clears prior counts', () => {
  const fx = createTrainingFeedback();
  const again = { ...kill, multikill: true };
  fx.event(kill, me);
  assert.equal(fx.chain, 1);
  fx.event(again, me);
  assert.equal(fx.chain, 2);
  fx.event({ ...kill, weapon: 'ar' }, me);
  assert.equal(fx.chain, 1);
  fx.event(again, me);
  assert.equal(fx.chain, 3);
  fx.event({ ...kill, multikill: false }, me);
  assert.equal(fx.chain, 1);
  fx.event(again, me);
  fx.event({ ...kill, killer: 2, victim: 1 }, me);
  fx.update(0, { ...me, life: 2 });
  assert.equal(fx.chain, 0);
  assert.equal(fx.notice, 0);
  fx.event(kill, { ...me, life: 2 });
  assert.equal(fx.chain, 1);
});

test('incoming bearings reverse the projectile, including grenade blasts, and fall back for melee', () => {
  const players = [{ id: 2, x: -1, z: 3 }];
  const attack = { type: 'damage', id: 1, attacker: 2 };
  for (const [x, z, angle] of [[0, 1, 0], [-1, 0, Math.PI / 2], [1, 0, -Math.PI / 2], [0, -1, -Math.PI]]) {
    const bearing = incomingBearing({ ...attack, dir: [x, .2, z] }, me, players);
    assert.ok(Math.abs(bearing - angle) < 1e-6);
  }
  assert.equal(incomingBearing({ ...attack, weapon: 'melee' }, me, players), -Math.PI / 2);
  assert.equal(incomingBearing({ ...attack, weapon: 'frag', dir: [0, 1, 0] }, me, players), undefined);
  assert.equal(incomingBearing({ ...attack, weapon: 'frag', dir: [-1, 0, 0] }, me, players), Math.PI / 2);
  assert.equal(incomingBearing(attack, me), undefined);
});

test('incoming damage never awards self-hits and cannot leave stale arcs after respawn or reset', () => {
  const fx = createTrainingFeedback();
  const incoming = { ...shot, weapon: 'frag', id: 1, dir: [1, 0, 0] };
  fx.event(incoming, me);
  assert.equal(fx.hit, 0);
  assert.ok(fx.wound > 0);
  fx.update(.6, me);
  for (const attacker of [2, 2, 3, 4, 2]) fx.event({ ...incoming, attacker }, me);
  assert.deepEqual(fx.incoming.map(a => a.id), [2, 4, 3]);
  fx.update(.9, me);
  assert.equal(fx.incoming.length, 0);
  fx.event(incoming, me);
  fx.update(0, { ...me, life: 2 });
  assert.equal(fx.incoming.length, 0);
  assert.equal(fx.wound, 0);
  fx.event(shot, me);
  fx.reset();
  assert.equal(fx.hit, 0);
});

test('infected impact, elimination, and incoming bearing use the separate actor IDs and no player chain', () => {
  const fx = createTrainingFeedback();
  const hit = { type: 'zombie-hit', id: 5, attacker: 7, weapon: 'ar' };
  fx.event(hit, me);
  assert.equal(fx.hit, 0);
  fx.event({ ...hit, attacker: me.id }, me);
  assert.equal(fx.marker, 'hit');
  fx.event({ ...hit, attacker: me.id, head: true, kill: true }, me);
  fx.event({ ...hit, attacker: me.id }, me);
  assert.equal(fx.marker, 'kill');
  assert.equal(fx.head, true);
  assert.equal(fx.chain, 0);
  assert.ok(fx.notice > 0);
  fx.event({ type: 'damage', attacker: 5, id: me.id, weapon: 'zombie' }, me,
    { players: [{ id: 5, x: 2, z: 1 }], zombies: [{ id: 5, x: 1, z: 3 }] });
  assert.equal(fx.incoming[0].angle, -Math.PI / 2);
});
