import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { applyCombatFeedback, shotFeedback } from './online-feedback.js';
import {
  createRemote, createRemoteSeat, pruneRemotes, removeRemote, renderRemoteFrame, syncActors,
} from './remote-actors.js';

const viewer = () => ({ id: 1, pos: new Vector3(), team: 1, alive: true });
const enemy = {
  id: 2, team: 0, alive: true, connected: true, hp: 80, kills: 3, deaths: 2, score: 320,
  x: .5, y: 0, z: -4, vx: 12, vz: -4, yaw: -Math.PI + .1, pitch: 0, crouch: true, weapon: 'ar',
};
const frame = (before, after) => ({
  a: { byId: new Map([[before.id, before]]) }, b: { players: [after] }, t: .5,
});

test('seats keep real teams, radar, stats, hit bounds and the interpolated prop collider', () => {
  const player = viewer(), seat = createRemoteSeat(enemy, player);
  const remotes = new Map([[enemy.id, seat]]);
  const map = { blips: [] }, ctx = { match: { actors: [] }, hud: { map } };
  const latest = { ...enemy, weapon: 'acr' };
  syncActors({ players: [player, latest] }, remotes, player, player.id, ctx, new Map([[2, { name: 'Bravo' }]]));
  assert.equal(seat.rig, undefined);
  assert.equal(seat.visualTeam, 1);
  assert.deepEqual(ctx.match.actors, [player, seat.actor]);
  const { actor } = seat;
  assert.deepEqual([actor.name, actor.team, actor.health, actor.kills, actor.deaths, actor.score],
    ['Bravo', 0, 80, 3, 2, 320]);
  assert.equal(actor.def.id, 'acr');
  assert.equal(actor.e.h, 1.2);

  const pushes = [];
  const before = { ...enemy, x: -.5, yaw: Math.PI - .1, vz: 2 };
  renderRemoteFrame(remotes, frame(before, latest), .016, { pushFrom: (...args) => pushes.push(args) });
  assert.equal(seat.weapon, 'acr');
  assert.deepEqual(actor.pos.toArray(), [0, 0, -4]);
  assert.equal(actor.yaw, Math.PI);
  assert.deepEqual(pushes, [[0, 0, 1.2, -4, .4, 7, -1]]);
  const tracers = [];
  ctx.fx = { tracer: (_, end) => tracers.push(end.z) };
  const eye = new Vector3(0, 1, 0), dir = new Vector3(0, 0, -1);
  const scene = { ctx, world: { raycast: () => null } };
  shotFeedback(scene, player, eye, dir, eye);
  shotFeedback(scene, player, eye.setY(1.5), dir, eye);
  assert.ok(Math.abs(tracers[0] - (-4 + Math.sqrt(.19 ** 2 - .03 ** 2))) < 1e-9);
  assert.equal(tracers[1], -140);
  assert.equal(actor.health, 80);

  let removed = 0;
  map.blips[1] = { el: { remove() { removed++; } } };
  pruneRemotes(remotes, new Map([[2, latest]]), 0, { forget: assert.fail });
  removeRemote(remotes, 2, { forget: assert.fail });
  assert.equal(remotes.size, 0);
  syncActors({ players: [player] }, remotes, player, player.id, ctx);
  assert.equal(removed, 1);
  assert.deepEqual(ctx.match.actors, [player]);
});

for (const native of [false, true]) test((native ? 'native' : 'standalone') +
  ' tracer and prop heights follow the drawn stance while health stays authoritative', () => {
  const player = viewer(), seat = createRemoteSeat(enemy, player), remotes = new Map([[2, seat]]);
  if (native) seat.rig = { root: { visible: true }, update() {} };
  const standing = { ...enemy, crouch: false, x: 0 }, sliding = { ...standing, sliding: true, hp: 40 };
  const heights = [], ends = [], ctx = {
    match: { actors: [] }, hud: {}, fx: { tracer: (_, end) => ends.push(end.z) },
  };
  syncActors({ players: [player, sliding] }, remotes, player, player.id, ctx);
  const scene = { ctx, world: { raycast: () => null } };
  const eye = new Vector3(0, 1.5, 0), dir = new Vector3(0, 0, -1);
  const physics = { pushFrom: (_x, y, top) => heights.push(top - y) };
  for (const sampled of [standing, sliding]) {
    renderRemoteFrame(remotes, frame(standing, sampled), .016, physics);
    assert.equal(seat.actor.e.h, heights.at(-1));
    assert.equal(seat.actor.health, 40);
    shotFeedback(scene, player, eye, dir, eye);
  }
  assert.deepEqual(heights, [1.8, .95]);
  assert.deepEqual(ends, [-3.7, -140]);
  syncActors({ players: [player, { ...standing, protected: true }] }, remotes, player, player.id, ctx);
  shotFeedback(scene, player, eye, dir, eye);
  assert.equal(ends.at(-1), -140, 'a newly spawned player does not absorb the trace');
});

test('seats skip absent players and snap to the same new life as the actor view', () => {
  const seat = createRemoteSeat(enemy, viewer()), remotes = new Map([[2, seat]]);
  const pushes = [], physics = { pushFrom: (...args) => pushes.push(args) };
  for (const change of [{ alive: false }, { connected: false }]) {
    renderRemoteFrame(remotes, frame(enemy, { ...enemy, ...change }), .016, physics);
  }
  assert.equal(pushes.length, 0);
  for (const change of [{ alive: false }, { connected: false }, { deaths: 1 }, { team: 1 }]) {
    renderRemoteFrame(remotes, frame({ ...enemy, ...change, x: 20 }, enemy), .016, physics);
    assert.equal(seat.actor.pos.x, enemy.x);
    assert.equal(seat.actor.yaw, enemy.yaw);
  }
});

const shot = { type: 'shot', id: '2', x: 0, y: 1, z: -4, dx: 0, dy: 0, dz: 1, weapon: 'ar' };
function combatScene(player, remote, calls) {
  return {
    net: { id: player.id }, player, remotes: new Map([[2, remote]]),
    ctx: {
      time: () => 42,
      audio: { gunshot: weapon => calls.push(['audio', weapon]) },
      fx: { muzzle: () => calls.push('muzzle') },
    },
    specs: [{ id: 'ar', range: 96 }],
    shotFeedback: (actor, pos, dir, muzzle, range, opts) =>
      calls.push(['trace', actor.id, pos.toArray(), dir.toArray(), muzzle === pos, range, opts.weaponId]),
  };
}
const trace = ['trace', 2, [0, 1, -4], [0, 0, 1], true, 96, 'ar'];

test('remote shots flash once, retain audio and tracers, and never replay the local shot', () => {
  const player = viewer(), seat = createRemoteSeat(enemy, player), calls = [];
  const scene = combatScene(player, seat, calls);
  for (const result of [true, false, 'error']) {
    scene.onlineActorView = { fire(id) {
      calls.push(['view', id]);
      if (result === 'error') throw Error('unavailable');
      return result;
    } };
    applyCombatFeedback(scene, { ...shot, id: '1' });
    applyCombatFeedback(scene, shot);
    assert.equal(seat.actor.lastShot, 42);
    assert.deepEqual(calls, [['view', 2], ['audio', 'ar'], ...(result === true ? [] : ['muzzle']), trace]);
    calls.length = 0;
  }
  // A reliable shot can precede both the seat and the first visible model.
  scene.remotes.clear();
  scene.onlineActorView = { fire: () => false };
  applyCombatFeedback(scene, shot);
  assert.deepEqual(calls, [['audio', 'ar'], 'muzzle']);
});

test('reliable damage and kills confirm independently of the actor view and leave scoring to snapshots', () => {
  const player = viewer(), seat = createRemoteSeat(enemy, player), calls = [];
  const scene = combatScene(player, seat, calls);
  scene.onlineActorView = { fire: () => calls.push('view') };
  scene.actor = id => id === 1 ? player : seat.actor;
  player.addShake = () => calls.push('shake');
  scene.runtime = { damageFlash: () => calls.push('damage') };
  scene.ctx.audio.hurt = () => calls.push('hurt');
  scene.ctx.hud = {
    hit: (head, kill) => calls.push(['hit', head, kill]),
    kill: victim => calls.push(['kill', victim.id]),
    killfeed: (killer, victim) => calls.push(['feed', killer.id, victim.id]),
  };
  scene.ctx.match = { actors: [] };
  syncActors({ players: [player, enemy] }, scene.remotes, player, 1, scene.ctx);
  applyCombatFeedback(scene, { type: 'damage', id: 1, attacker: 1, hp: 60 });
  assert.equal(player.health, 60);
  assert.deepEqual(calls.splice(0), ['shake', 'damage', 'hurt']);
  applyCombatFeedback(scene, { type: 'damage', id: 2, attacker: 1, head: true, hp: 0 });
  applyCombatFeedback(scene, { type: 'kill', victim: 2, killer: 1, head: true });
  assert.deepEqual(calls, [['hit', true, false], ['hit', true, true], ['kill', 2], ['feed', 1, 2]]);
  assert.equal(seat.actor.alive, false);
  assert.equal(seat.actor.score, enemy.score);
});

test('native remote keeps recoil, muzzle particles and ownership of its own rig', () => {
  const player = viewer(), calls = [], root = new Group(), world = new Group();
  const layers = { share: node => calls.push(node), forget: node => calls.push(node) };
  const remote = createRemote(enemy, player, {
    scene: world, createCharacter: () => ({
      root, setWeapon() {}, kick: () => calls.push('kick'), dispose: () => calls.push('dispose'),
    }),
  }, layers);
  assert.deepEqual(calls.splice(0), [root]);
  const scene = combatScene(player, remote, calls);
  applyCombatFeedback(scene, shot);
  assert.deepEqual(calls.splice(0), ['kick', ['audio', 'ar'], 'muzzle', trace]);
  removeRemote(scene.remotes, 2, layers);
  removeRemote(scene.remotes, 2, layers);
  assert.deepEqual(calls, ['dispose', root]);
  assert.equal(world.children.length, 0);
});
