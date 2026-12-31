import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostedTrainingLoadout, hostedWeaponCamo } from './hosted-training-loadout.js';
import { pairedLoadout, roundEquipment, selectedPair, writePair } from './training-loadouts.js';
import { ATTACHMENT_SLOTS, PRIMARY_WEAPON_IDS, WEAPON_BY_ID, WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';
import { standalonePreset } from './weapon-presets.js';
import { weaponChallengeCatalog } from './rpk-challenges.js';

function lobby(primary, builds) {
  const calls = [];
  return { ctx: { settings: Object.freeze({ primary }) }, calls,
    weaponBuild(id) { calls.push(id); return builds[id]; } };
}

test('lobby transfers effective primary and pistol IDs, retaining paint through replay and swaps only on the client', () => {
  const paint = Object.keys(weaponChallengeCatalog().camos);
  const last = id => Object.fromEntries(ATTACHMENT_SLOTS.filter(k => WEAPON_ATTACHMENT_CHOICES[id][k].length)
    .map(k => [k, WEAPON_ATTACHMENT_CHOICES[id][k].at(-1)]));
  for (const [i, id] of PRIMARY_WEAPON_IDS.entries()) {
    const selected = Object.freeze({ ...last(id), camo: paint[i], capacity: 999, private: 'discard' });
    const sidearm = Object.freeze({ ...last('pistol'), camo: 'gold' });
    const runtime = lobby(id, { [id]: selected, pistol: sidearm });
    const pair = hostedTrainingLoadout(runtime, { canEquipWeapon: weapon => weapon === id });
    assert.deepEqual(runtime.calls, [id, 'pistol']);
    assert.deepEqual(pair.build, { ...last(id), camo: paint[i] });
    assert.deepEqual(pair.partner.build, { ...sidearm, stock: '' });
    assert.equal(pair.capacity, standalonePreset(id, last(id)).capacity);
    assert.ok(Object.isFrozen(pair) && Object.isFrozen(pair.build) && Object.isFrozen(pair.partner.build));
    assert.equal(standalonePreset(id, pair.build).build, pair.build);
    const replay = hostedTrainingLoadout(runtime, { canEquipWeapon: () => true });
    assert.equal(replay.build, pair.build);
    assert.equal(replay.partner.build, pair.partner.build);
    const swapped = pairedLoadout(pair.partner, pair);
    assert.equal(swapped.partner.build, pair.build);
    const round = roundEquipment(swapped);
    assert.equal(round.primary.build, pair.build);
    assert.equal(round.secondary.build, pair.partner.build);
    assert.deepEqual(round.fields, roundEquipment(structuredClone(pair)).fields);
    const field = WEAPON_BY_ID[id].build.field;
    const primary = field === 'weaponBuilds' ? round.fields.weaponBuilds[id] : round.fields[field];
    assert.deepEqual(primary, last(id));
    assert.deepEqual(round.fields.weaponBuilds.pistol, { ...last('pistol'), stock: '' });
    assert.ok(!JSON.stringify(round.fields).includes('camo'));
    assert.ok(!JSON.stringify(pair).includes('discard'));
  }
});

test('invalid or blocked primaries never invoke their build accessor, and the lobby selection stays unchanged', () => {
  for (const id of ['scar', 'pistol', 'toString', '__proto__', null, ['acr']]) {
    const runtime = lobby(id, { ar: { optic: 'prism', stock: 'rpkwood', camo: 'unknown' },
      pistol: { magazine: 'ext', stock: 'heavy' } });
    const pair = hostedTrainingLoadout(runtime, { canEquipWeapon: weapon => {
      assert.equal(weapon, 'scar');
      return false;
    } });
    assert.deepEqual(runtime.calls, ['ar', 'pistol']);
    assert.equal(runtime.ctx.settings.primary, id);
    assert.equal(pair.build, standalonePreset('ar', { optic: 'prism' }).build);
    assert.equal(pair.partner.build, standalonePreset('pistol', { magazine: 'ext' }).build);
  }
  assert.equal(hostedTrainingLoadout(lobby('vector', {})).weapon, 'ar');
});

test('public URL selection remains factory-painted and cannot request or persist a lobby finish', () => {
  const query = new URLSearchParams('weapon=m200&optic=m200long&camo=gold&other-weapon=pistol&other-camo=obsidian');
  const pair = selectedPair(query);
  assert.equal(pair.build.camo, 'factory');
  assert.equal(pair.partner.build.camo, 'factory');
  const out = new URLSearchParams();
  writePair(out, hostedTrainingLoadout(lobby('m200', { m200: { optic: 'm200long', camo: 'gold' },
    pistol: { camo: 'obsidian' } }), { canEquipWeapon: () => true }));
  assert.ok(!out.has('camo') && !out.has('other-camo'));
  assert.deepEqual(selectedPair(out), pair);
  for (const camo of ['__proto__', 'toString', 'missing', null, ['gold']])
    assert.throws(() => standalonePreset('ar', { camo }), /未适配/);
});

test('the lobby paint adapter borrows only image data with the authored repeat frequency', () => {
  const image = {}, orm = {}, emissive = {}, calls = [];
  const read = hostedWeaponCamo({ models: { m200Art: { camo(id, surface) {
    calls.push([id, surface]);
    return { map: { image, repeat: { x: 5 } }, roughnessMap: { image: orm }, emissiveMap: { image: emissive } };
  } } } });
  for (const id of ['factory', '__proto__', 'fake']) assert.equal(read(id), undefined);
  const paint = read('obsidian');
  assert.deepEqual(calls, [['obsidian', 'metal']]);
  assert.deepEqual(paint, { image, orm, emissive, repeat: 5 });
  assert.equal(paint.image, image);
});
