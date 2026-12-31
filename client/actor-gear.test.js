import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actorGearKey, readActorGear } from './actor-gear.js';
import { MAX_PLAYERS } from './snapshot-codec.js';
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES, WEAPON_IDS } from './weapon-catalog.js';
import { standalonePreset } from './weapon-presets.js';

const row = (id, patch) => ({ id, weapon: 'ar', deaths: 0, build: { magazine: 'ext' }, ...patch });
const message = actors => ({ type: 'actor-gear', room: 'mine', round: 9, actors });
const read = actors => readActorGear(message(actors), 'mine', 9);
const patch = (previous, seat, actors) => readActorGear({ ...message(actors), seat }, 'mine', 9, previous);

test('all ten held weapons resolve to frozen canonical builds and stable per-build keys', () => {
  const actors = WEAPON_IDS.map((weapon, index) => {
    const choices = WEAPON_ATTACHMENT_CHOICES[weapon];
    const build = Object.fromEntries(ATTACHMENT_SLOTS.filter(slot => choices[slot].length > 1)
      .map(slot => [slot, choices[slot].at(-1)]).reverse());
    return row(index + 1, { weapon, deaths: index, build });
  });
  const gear = read(actors), keys = new Set();
  assert.equal(gear.size, 10);
  for (const { id, weapon, build, deaths } of actors) {
    const entry = gear.get(id);
    const canonical = standalonePreset(weapon, build).build;
    assert.equal(entry.build, canonical);
    assert.deepEqual(entry, { weapon, deaths, build: canonical, key: actorGearKey(weapon, build) });
    assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.build));
    assert.equal(entry.build.camo, 'factory');
    assert.equal(typeof entry.key, 'string');
    assert.equal(entry.key, actorGearKey(weapon, { ...canonical }));
    assert.notEqual(entry.key, actorGearKey(weapon));
    keys.add(entry.key);
  }
  assert.equal(keys.size, actors.length);
});

test('every catalog combination has its own key, independent of omitted defaults', () => {
  const keys = new Set();
  for (const [weapon, choices] of Object.entries(WEAPON_ATTACHMENT_CHOICES)) {
    const builds = ATTACHMENT_SLOTS.reduce((rows, slot) => rows.flatMap(parts =>
      [parts, ...choices[slot].slice(1).map(id => ({ ...parts, [slot]: id }))]), [{}]);
    for (const build of builds) {
      const key = actorGearKey(weapon, build);
      assert.ok(key && !keys.has(key));
      keys.add(key);
      assert.equal(key, actorGearKey(weapon, standalonePreset(weapon, build).build));
      const gear = read([row(1, { weapon, build })]);
      if (Object.keys(build).length) assert.equal(gear.get(1).key, key);
      else assert.equal(gear.size, 0);
    }
  }
});

test('player and life changes share a key, switching and clearing replace the entire roster', () => {
  const first = read([row(1), row(2, { deaths: 3, build: { optic: 'reflex', magazine: 'ext' } })]);
  assert.equal(first.get(1).key, first.get(2).key);
  assert.equal(first.get(1).build, first.get(2).build);
  const next = read([row(1, { weapon: 'pistol', deaths: 1 })]);
  assert.notEqual(first.get(1).key, next.get(1).key);
  assert.equal(next.has(2), false);
  assert.deepEqual(read([]), new Map());
  assert.deepEqual(read([row(1, { build: {} }), row(2, { build: { optic: 'reflex' } })]), new Map());
});

test('single-seat updates preserve neighbors across additions, switches, removals and a new baseline', () => {
  const primary = row(1), side = row(1, { weapon: 'pistol', deaths: 1 });
  const baseline = read([primary]);
  const joined = patch(baseline, 2, [row(2)]);
  const third = patch(joined, 3, [row(3)]);
  const changed = patch(third, 1, [side]);
  const removed = patch(changed, 3, []);
  assert.deepEqual(baseline, read([primary]));
  assert.deepEqual(joined, read([primary, row(2)]));
  assert.deepEqual(third, read([primary, row(2), row(3)]));
  assert.deepEqual(changed, read([side, row(2), row(3)]));
  assert.deepEqual(removed, read([side, row(2)]));
  assert.equal(removed.get(2), joined.get(2));
  assert.ok(Object.isFrozen(changed.get(1)));
  assert.equal(changed.get(1).build, standalonePreset('pistol', side.build).build);
  const reset = readActorGear(message([row(4)]), 'mine', 9, removed);
  assert.deepEqual(reset, read([row(4)]));
  assert.deepEqual(patch(reset, 0xffffffff, [row(0xffffffff)]), read([row(4), row(0xffffffff)]));
  assert.deepEqual(readActorGear(message([]), 'mine', 9, reset), new Map());
});

test('seat updates require a baseline and a matching, unambiguous row or explicit removal', () => {
  const prior = read([row(1), row(2)]);
  for (const missing of [undefined, null, [], {}, new Set()]) {
    assert.equal(patch(missing, 1, []), null);
    assert.equal(patch(missing, 1, [row(1)]), null);
  }
  for (const seat of [undefined, null, '1', -1, 0, 1.5, NaN, Infinity, 2 ** 32]) {
    assert.equal(patch(prior, seat, []), null);
    assert.equal(patch(prior, seat, [row(1)]), null);
  }
  for (const actors of [null, {}, [null], [Object.create(row(1))], [row(2)], [row('1')],
    [row(1), row(2)], [row(1), row(1)], [row(1, { deaths: -1 })],
    [row(1, { build: { magazine: 'ext', camo: 'gold' } })], [row(1, { weapon: 'missing' })]])
    assert.equal(patch(prior, 1, actors), null);
  const clear = { ...message([]), seat: 1 };
  assert.equal(readActorGear(clear, 'other', 9, prior), null);
  assert.equal(readActorGear(clear, 'mine', 10, prior), null);
  assert.deepEqual(prior, read([row(1), row(2)]));
});

test('a full roster can switch in place but only add another seat after removal', () => {
  const full = read(Array.from({ length: MAX_PLAYERS }, (_, i) => row(i + 1)));
  const spare = MAX_PLAYERS + 1;
  assert.equal(patch(full, spare, [row(spare)]), null);
  const switched = patch(full, 1, [row(1, { weapon: 'smg' })]);
  assert.equal(switched.size, MAX_PLAYERS);
  assert.equal(switched.get(1).weapon, 'smg');
  assert.equal(full.get(1).weapon, 'ar');
  const next = patch(patch(switched, 1, []), spare, [row(spare)]);
  assert.equal(next.size, MAX_PLAYERS);
  assert.equal(next.has(1), false);
  assert.equal(next.has(spare), true);
  assert.equal(patch(new Map(full).set(spare, full.get(1)), 1, [row(1)]), null);
});

test('only complete envelopes for the current room and round can replace gear', () => {
  const valid = message([row(1)]);
  for (const event of [undefined, null, [], {}, Object.create(valid), { ...valid, type: 'room' },
    { ...valid, room: 'elsewhere' }, { ...valid, round: 8 }, { ...valid, round: 10 },
    { ...valid, round: '9' }, message(undefined), message(null), message({}), message('')])
    assert.equal(readActorGear(event, 'mine', 9), null);
  for (const round of [undefined, '9', -1, 0, 2.5, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(readActorGear({ ...valid, round }, 'mine', round), null);
  for (const room of [undefined, '', null, 1])
    assert.equal(readActorGear({ ...valid, room }, room, 9), null);
  const full = Array.from({ length: MAX_PLAYERS }, (_, i) => row(i + 1));
  assert.equal(read(full).size, MAX_PLAYERS);
  assert.equal(read([...full, row(MAX_PLAYERS + 1)]), null);
});

test('invalid seats and foreign fields cannot leak into a valid neighbor or select a model', () => {
  const invalid = [
    null, undefined, [], {}, Object.create(row(1)), { id: 1 }, row(1, { damage: 999 }),
    row(1, { camo: 'gold' }), row(1, { alive: false }),
    ...[null, '1', 0, -1, 1.5, 2 ** 32, Infinity].map(id => row(id)),
    ...[undefined, null, '0', -1, 1.5, 2 ** 16, NaN].map(deaths => row(1, { deaths })),
    ...[null, 'unknown', 'constructor', '__proto__', ['ar'], 'https://example.com/a.glb']
      .map(weapon => row(1, { weapon })),
    ...[null, undefined, [], 'ext', { magazine: 'rpk75' }, { magazine: ['ext'] }, { muzzle: 1 },
      { optic: 'https://example.com/scope' }, { __proto__: { magazine: 'ext' }, optic: 'holo' },
      ...[{ camo: 'factory' }, { camo: 'gold' }, { damage: 999 }, { capacity: 99 }, { slot: 'ext' },
        { url: '/assets/model.glb' }, JSON.parse('{"__proto__":{}}')].map(extra => ({ magazine: 'ext', ...extra })),
    ].map(build => row(1, { build })),
    row(1, { weapon: 'pistol', build: { magazine: 'ext', stock: '' } }),
  ];
  for (const bad of invalid) assert.deepEqual([...read([bad, row(2)]).keys()], [2]);
  assert.equal(read([row(1, { deaths: 65535 })]).get(1).deaths, 65535);
  assert.equal(actorGearKey('bad'), null);
  for (const bad of [{ camo: 'gold' }, { ammo: 10 }, { optic: '/external.glb' }])
    assert.equal(actorGearKey('ar', bad), null);
});

test('duplicate player IDs always revert to factory, regardless of row order or validity', () => {
  const other = row(1, { weapon: 'smg' }), bad = row(1, { weapon: 'missing' });
  for (const actors of [[row(1), other], [bad, row(1)], [row(1), bad], [row(1), other, row(1)]])
    assert.deepEqual([...read([...actors, row(2)]).keys()], [2]);
});

test('gear owns no mutable input or save state', () => {
  const source = row(1), copy = structuredClone(source);
  const gear = read([source]);
  assert.deepEqual(source, copy);
  source.build.magazine = 'fast';
  source.deaths = 2;
  const entry = gear.get(1);
  assert.equal(entry.build.magazine, 'ext');
  assert.equal(entry.deaths, 0);
  assert.throws(() => { entry.build.magazine = 'fast'; }, TypeError);
  assert.throws(() => { entry.weapon = 'pistol'; }, TypeError);
  assert.equal(standalonePreset('ar').build.magazine, 'std');
});
