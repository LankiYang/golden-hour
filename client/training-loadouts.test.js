import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pairedLoadout, roundEquipment, selectedLoadout, selectedPair, trainingBuildFields, trainingLoadouts, writePair } from './training-loadouts.js';
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID } from './weapon-catalog.js';
import { partLabel } from './attachment-profiles.js';
import { standalonePreset } from './weapon-presets.js';

test('a training URL selects a supported preset, unknown IDs fall back to factory builds', () => {
  const pick = s => selectedLoadout(new URLSearchParams(s));
  assert.equal(pick('weapon=rpk&magazine=rpk75').capacity, 75);
  assert.equal(pick('weapon=rpk&magazine=std').capacity, 40);
  assert.equal(pick('weapon=unavailable&magazine=rpk75'), pick(''));
  assert.equal(pick('').weapon, 'ar');
  for (const { weapon, build } of trainingLoadouts) {
    assert.ok(Object.isFrozen(build));
    const parts = { magazine: build.magazine, optic: build.optic };
    assert.equal(standalonePreset(weapon, parts).build, build);
    assert.equal(pick(new URLSearchParams({ weapon, ...parts })).build, build);
    assert.equal(standalonePreset(weapon, { ...build }).build, build);
  }
});

test('the join payload contains only attachment IDs under the right weapon channel', () => {
  const { rpkBuild } = trainingBuildFields('rpk', { magazine: 'rpk75' });
  assert.deepEqual(rpkBuild, { optic: 'irons', muzzle: 'none', underbarrel: 'rpkbipod',
    magazine: 'rpk75', stock: 'rpkwood' });
  assert.equal(trainingBuildFields('ar').weaponBuilds.ar.optic, 'reflex');
  rpkBuild.magazine = 'rpk40';
  assert.equal(standalonePreset('rpk', { magazine: 'rpk75' }).build.magazine, 'rpk75');
  for (const invalid of [null, [], { magazine: 'std' }, { ammo: 75 }, { optic: 'scarscope' }])
    assert.throws(() => trainingBuildFields('rpk', invalid), /未适配/);
});

test('each new rifle has one factory and one extended preset with distinct timing and a scoped build', () => {
  for (const [weapon, base, extended, scale, auto, rpm] of [
    ['acr', 30, 45, 1.05, true, 680], ['scar', 20, 30, 1.06, true, 520],
    ['vector', 25, 40, 1.06, true, 1140], ['mk14', 20, 30, 1.06, false, 340],
  ]) {
    const presets = trainingLoadouts.filter(p => p.weapon === weapon);
    const stock = presets.find(p => p.capacity === base);
    const large = presets.find(p => p.capacity === extended);
    assert.equal(standalonePreset(weapon), stock);
    assert.equal(large.adsTime, stock.adsTime * scale);
    for (const choice of [stock, large]) {
      assert.equal(choice.auto, auto);
      assert.equal(choice.rpm, rpm);
      const { camo, ...parts } = choice.build;
      const url = new URLSearchParams({ weapon, magazine: parts.magazine });
      assert.equal(selectedLoadout(url), choice);
      assert.deepEqual(trainingBuildFields(weapon, choice.build), { weaponBuilds: { [weapon]: parts } });
    }
  }
  assert.throws(() => trainingBuildFields('acr', { magazine: 'scar30' }), /未适配/);
});

test('M200 pairs each optic with each magazine and transmits exactly the selected attachment IDs', () => {
  const from = query => selectedLoadout(new URLSearchParams('weapon=m200&' + query));
  const presets = trainingLoadouts.filter(p => p.weapon === 'm200');
  assert.equal(presets.length, 9);
  assert.equal(from('optic=m200prism').build.magazine, 'std');
  assert.equal(from('magazine=m200fast').build.optic, 'm200scope');
  assert.equal(from('optic=invalid&magazine=m200ext').capacity, 8);
  for (const [optic, zoom, time] of [['m200scope', 3, .93], ['m200prism', 2.34, .84], ['m200long', 4.65, 1.11]]) {
    for (const magazine of ['std', 'm200ext', 'm200fast']) {
      const choice = from('optic=' + optic + '&magazine=' + magazine);
      const extended = magazine === 'm200ext';
      assert.equal(choice, standalonePreset('m200', { optic, magazine }));
      assert.equal(choice.boltAction, true);
      assert.equal(choice.auto, false);
      assert.equal(choice.capacity, extended ? 8 : 5);
      assert.ok(Math.abs(choice.zoom - zoom) < 1e-10);
      assert.ok(Math.abs(choice.adsTime - .42 * time * (extended ? 1.04 : 1)) < 1e-10);
      assert.deepEqual(trainingBuildFields('m200', choice.build), {
        m200Build: { optic, magazine, muzzle: 'none', underbarrel: 'm200bipod', stock: 'std' },
      });
    }
  }
});

test('dual slots preserve both builds, including a handgun with no stock and independent M200 fields', () => {
  const smg = standalonePreset('smg', { magazine: 'fast' });
  const pistol = standalonePreset('pistol', { magazine: 'ext' });
  const pick = query => selectedPair(new URLSearchParams(query));
  const initial = pick('weapon=smg&magazine=fast&other-weapon=pistol&other-magazine=ext');
  assert.equal(initial.partner, pistol);
  const first = pairedLoadout(pistol, initial);
  assert.equal(first.partner, smg);
  const { primary, secondary, fields } = roundEquipment(first);
  assert.equal(primary, smg);
  assert.equal(secondary, pistol);
  assert.equal(fields.weaponBuilds.pistol.stock, '');
  assert.equal(fields.weaponBuilds.pistol.magazine, 'ext');
  assert.equal(fields.weaponBuilds.smg.magazine, 'fast');
  assert.deepEqual(fields, roundEquipment(initial).fields);
  const scoped = pick('weapon=pistol&magazine=ext&other-weapon=m200&other-magazine=m200ext&other-optic=m200long');
  assert.equal(scoped.partner.build.optic, 'm200long');
  const rifle = roundEquipment(scoped);
  assert.equal(rifle.fields.m200Build.magazine, 'm200ext');
  assert.equal(rifle.fields.weaponBuilds.pistol.magazine, 'ext');
  assert.equal(pick('weapon=pistol&other-weapon=pistol').partner.weapon, 'ar');
  assert.equal(pick('weapon=smg&other-weapon=shotgun').partner.weapon, 'pistol');
  assert.throws(() => trainingBuildFields('pistol', { stock: 'light' }), /未适配/);
});

test('every catalog build survives URL round trips, weapon switching and the Go join payload', () => {
  const joined = new Set(), query = new URLSearchParams('map=favela&optic=stale&other-stock=bad');
  for (const [weapon, choices] of Object.entries(WEAPON_ATTACHMENT_CHOICES)) {
    const slots = ATTACHMENT_SLOTS.reduce((rows, slot) => {
      const options = choices[slot].length ? choices[slot] : [''];
      return rows.flatMap(row => options.map(id => ({ ...row, [slot]: id })));
    }, [{}]);
    for (const build of slots) {
      const preset = standalonePreset(weapon, build);
      assert.ok(!joined.has(preset));
      joined.add(preset);
      assert.deepEqual(preset.build, { ...build, camo: 'factory' });
      assert.ok(Object.isFrozen(preset) && Object.isFrozen(preset.build));
      for (const key of ATTACHMENT_SLOTS) if (build[key]) assert.notEqual(partLabel(key, preset), '—', build[key]);
      for (const value of [preset.adsTime, preset.reloadTime, preset.capacity, preset.kickScale, preset.flashScale,
        preset.movement.mobility, preset.movement.adsMove, preset.magnification])
        assert.ok(Number.isFinite(value) && value > 0, weapon);
      if (build.optic !== 'irons') assert.ok(preset.reticle || preset.boltAction, build.optic);
      const first = pairedLoadout(preset);
      writePair(query, first);
      const round = selectedPair(query);
      assert.equal(round.build, preset.build);
      writePair(query, pairedLoadout(round.partner, round));
      assert.equal(query.get('map'), 'favela');
      const reverse = selectedPair(new URLSearchParams(query.toString()));
      assert.equal(reverse.partner, preset);
      const { fields } = roundEquipment(reverse);
      const field = WEAPON_BY_ID[weapon].build.field;
      assert.deepEqual(field === 'weaponBuilds' ? fields.weaponBuilds[weapon] : fields[field], build);
    }
  }
  assert.equal(joined.size, 1917);
});

test('invalid slots do not erase valid attachments and never cross weapon boundaries', () => {
  const q = new URLSearchParams('weapon=scar&magazine=scar30&optic=rpkscope&muzzle=scarquiet&other-weapon=pistol&other-stock=heavy&other-optic=reflex');
  const pair = selectedPair(q);
  assert.equal(pair.build, standalonePreset('scar', { magazine: 'scar30', muzzle: 'scarquiet' }).build);
  assert.equal(pair.partner, standalonePreset('pistol', { optic: 'reflex' }));
  writePair(q, pair);
  assert.ok(!q.has('optic') && !q.has('other-stock'));
  assert.equal(q.get('other-optic'), 'reflex');
  for (const invalid of [{ stock: 'light' }, { magazine: 'ext' }, { muzzle: 'm200quiet' }, { capacity: 100 }, { camo: 'new' }])
    assert.throws(() => standalonePreset('scar', invalid), /未适配/);
});
