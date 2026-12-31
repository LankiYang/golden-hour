import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoundRecord } from './round-record.js';

const stats = { shots: 8, hits: 7, head: 3 };
function start() {
  const record = new RoundRecord();
  const welcome = overrides => record.event({ type: 'welcome', room: 'a', id: 2, ...overrides }, 2);
  const roster = (phase, seat, overrides) => record.event({
    type: 'room', room: 'a', round: 1, phase, winner: 0,
    players: [{ id: 2, team: 0, kills: 0, deaths: 0, ...seat }], ...overrides,
  }, 2);
  const kill = (kills, overrides) => record.elimination({
    type: 'kill', room: 'a', round: 1, killer: 2, victim: 1, weapon: 'ar', kills, ...overrides,
  }, 2);
  const end = overrides => record.acceptRoundEvent({
    type: 'round-end', round: 1, room: 'a', id: 2, winner: 0, shotStats: stats, ...overrides,
  }, 2);
  welcome();
  roster('live');
  return { record, welcome, roster, kill, end };
}

test('real eliminations supply medals, a burst of head impacts alone does not', () => {
  const { record, roster, kill, end } = start();
  kill(1, { head: true });
  kill(1, { head: true });
  kill(2, { room: 'old', head: true });
  kill(2, { local: true, head: true });
  kill(2, { round: 2, head: true });
  kill(2, { multikill: true });
  assert.ok(end());
  kill(3, { head: true });
  assert.equal(end(), false);
  roster('over', { kills: 2 });
  assert.deepEqual(record.take(), { shots: stats, performance: {
    streak: 2, medals: { HEADSHOT: 1, 'DOUBLE KILL': 1 },
  } });
  assert.equal(record.take(), null);
});

test('a replacement player cannot advance the rifle chain, add medals or cross the round boundary', () => {
  const { record, welcome, roster, kill, end } = start();
  kill(1, { head: true });
  welcome();
  kill(2, { head: true });
  roster('live', { kills: 3, deaths: 1 });
  kill(4, { multikill: true });
  end();
  roster('over', { kills: 4, deaths: 1 });
  assert.deepEqual(record.take().performance, { streak: 1, medals: { HEADSHOT: 1 } });
  roster('countdown', {}, { round: 2 });
  assert.ok(end({ round: 2, shotStats: undefined }));
  roster('over', {}, { round: 2 });
  assert.deepEqual(record.take(), { shots: null, performance: { streak: 0, medals: {} } });
});

test('a resumed finish restores private shots once without replaying kills', () => {
  const { record, welcome, roster, kill } = start();
  kill(1, { weapon: 'frag' });
  welcome({ completedShots: { ...stats, round: 1 } });
  roster('over', { kills: 2 });
  assert.deepEqual(record.take(), { shots: stats, performance: { streak: 1, medals: { FRAGGED: 1 } } });
  roster('over', { kills: 2 });
  assert.equal(record.take(), null);
});

test('cooperative report reads this seat’s confirmed best chain and credits lethal headshots only', () => {
  const { record, roster, end } = start();
  const hit = { type: 'zombie-hit', attacker: 2, head: true, weapon: 'ar' };
  record.elimination(hit, 2);
  record.elimination({ ...hit, attacker: 3, kill: true }, 2);
  record.elimination({ ...hit, kill: true }, 2);
  end();
  roster('over', {}, { modeState: { personal: { 2: { bestChain: 8 }, 3: { bestChain: 12 } } } });
  assert.deepEqual(record.take().performance, { streak: 8, medals: { HEADSHOT: 1 } });
});
