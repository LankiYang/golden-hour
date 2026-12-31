import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from './engine.js';
import { boltCycle } from './m200-profile.js';
import { createOnlineKit } from './online-kit.js';
import { secondaryWeapon, trainingBuildFields } from './training-loadouts.js';
import { ATTACHMENT_SLOTS, EXTENDED_WEAPON_IDS, PRIMARY_WEAPON_IDS, WEAPON_ATTACHMENT_CHOICES, WEAPON_IDS } from './weapon-catalog.js';
import { standalonePreset } from './weapon-presets.js';

function fixture(primary = 'ar', builds = {}, canEquipWeapon = () => true) {
  const calls = [];
  const runtime = {
    ctx: { settings: Object.freeze({ primary }), get arsenal() { throw Error('native arsenal accessed'); } },
    weaponBuild(id) { calls.push(id); return builds[id]; },
  };
  const kit = createOnlineKit({ runtime, gate: { canEquipWeapon } });
  return { kit, runtime, calls };
}

test('join and equip preserve the original network fields, read each build once and never send paint or stats', () => {
  const builds = Object.fromEntries(WEAPON_IDS.map(id => [id, Object.freeze({
    ...standalonePreset(id).build, camo: 'gold', mag: 999, private: 'omit',
  })]));
  const { kit, runtime, calls } = fixture('ar', builds);
  const engine = new Engine(null, { runtime });
  for (const id of PRIMARY_WEAPON_IDS) {
    assert.equal(kit.select(id), id);
    calls.length = 0;
    const fields = kit.joinBuilds();
    const legacy = EXTENDED_WEAPON_IDS.includes(id) ? [] : [id];
    assert.deepEqual(calls, [...legacy, ...EXTENDED_WEAPON_IDS]);
    assert.deepEqual(fields, engine.joinBuilds(id));
    assert.deepEqual(kit.loadoutCommand(id), engine.loadoutCommand(id));
    assert.deepEqual(kit.loadoutCommand(), { type: 'equip', weapon: id, ...fields });
    assert.doesNotMatch(JSON.stringify(fields), /camo|private|"mag":/);
    assert.equal(runtime.ctx.settings.primary, 'ar');
  }
});

test('menu commands honor unlocks, primary slots and server support without changing the menu', () => {
  const { kit, runtime } = fixture('scar', {}, id => id !== 'scar');
  for (const id of ['scar', 'pistol', '__proto__', 'missing', null, ['acr']]) {
    assert.equal(kit.select(id), 'ar');
    assert.equal(kit.loadoutCommand(id).weapon, 'ar');
  }
  assert.equal(kit.select('mk14'), 'mk14');
  kit.receive({ type: 'welcome', weapons: [{ id: 'ar' }, { id: 'pistol' }] });
  assert.equal(kit.selection().weapon, 'ar');
  assert.equal(kit.loadoutCommand('mk14').weapon, 'ar');
  assert.equal(runtime.ctx.settings.primary, 'scar');
  kit.reset();
  assert.equal(kit.supportedPrimary('mk14'), 'mk14');
  assert.equal(kit.selection().weapon, 'ar');
});

test('every catalog build uses the confirmed magazine, handling, bolt cycle and local paint in either hand', () => {
  let combinations = 0;
  for (const id of WEAPON_IDS) {
    const primary = id === secondaryWeapon ? 'ar' : id;
    const { kit } = fixture(primary, { [id]: { camo: 'carbon' } });
    kit.select(primary);
    const combinationsForGun = ATTACHMENT_SLOTS.reduce((all, slot) => {
      const choices = WEAPON_ATTACHMENT_CHOICES[id][slot];
      return all.flatMap(build => (choices.length ? choices : ['']).map(part => ({ ...build, [slot]: part })));
    }, [{}]);
    for (const build of combinationsForGun) {
      const expected = standalonePreset(id, { ...build, camo: 'carbon' });
      kit.receive({ type: 'welcome', ...trainingBuildFields(id, build),
        weapons: [{ id, mag: expected.capacity }, { id: id === secondaryWeapon ? primary : secondaryWeapon }] });
      const selected = kit.selection(id);
      assert.equal(selected.weapon, id);
      assert.equal(selected.build, expected.build);
      assert.deepEqual(selected.slots, { primary, secondary: secondaryWeapon });
      assert.deepEqual(selected.handling[id], { movement: expected.movement, cycle: expected.boltAction ? boltCycle : undefined });
      assert.equal(kit.selection(id), selected);
      assert.equal(kit.selection(selected.partner.weapon).partner, expected);
      combinations++;
    }
  }
  assert.equal(combinations, 1917);
});

test('queued edits never reach the active pair before loadout, including a weapon change while holding the pistol', () => {
  const builds = { m200: { optic: 'm200long', magazine: 'm200ext', camo: 'gold' }, pistol: { magazine: 'ext' } };
  const { kit } = fixture('m200', builds);
  kit.select();
  assert.equal(kit.selection().build.magazine, 'm200ext');
  kit.receive({ type: 'welcome', m200Build: { magazine: 'std' }, weaponBuilds: { pistol: { magazine: 'std' } },
    weapons: [{ id: 'm200', mag: 5 }, { id: 'pistol', mag: 15 }, { id: 'rpk', mag: 40 }] });
  const main = kit.selection('m200');
  assert.equal(main.build, standalonePreset('m200', { camo: 'gold' }).build);
  assert.equal(main.partner.capacity, 15);
  assert.equal(kit.loadoutCommand().m200Build.magazine, 'm200ext');
  kit.select('rpk');
  assert.equal(kit.selection().weapon, 'rpk');
  assert.equal(kit.selection('pistol').partner.build, main.build);
  kit.receive({ type: 'loadout', m200Build: { magazine: 'm200ext', optic: 'm200long' } });
  const side = kit.selection('pistol');
  assert.equal(side.partner.capacity, 8);
  assert.equal(side.partner.build.camo, 'gold');
  assert.equal(side.build.magazine, 'std');
  kit.receive({ type: 'loadout', weaponBuilds: { pistol: { magazine: 'ext' } } });
  assert.equal(kit.selection('m200').partner.capacity, 23);
  assert.equal(kit.selection('m200').build.magazine, 'm200ext');
  assert.equal(main.partner.capacity, 15);
  assert.equal(main.build.magazine, 'std');
});

test('a fresh welcome drops stale attachments, retains the seat primary, and resolves old hosts by capacity', () => {
  const { kit } = fixture('rpk', { rpk: { magazine: 'rpkfast', camo: 'unknown' }, pistol: { magazine: 'ext' } });
  kit.select();
  kit.receive({ type: 'welcome', weaponBuilds: { ar: { stock: 'light', optic: 'prism' } } });
  const rifle = kit.selection('ar');
  assert.equal(rifle.handling.ar.movement.mobility, 1.03);
  kit.receive({ type: 'loadout', weaponBuilds: { pistol: { magazine: 'ext' } } });
  assert.equal(kit.selection('pistol').partner.build, rifle.build);
  kit.receive({ type: 'welcome', weapons: [{ id: 'ar', mag: 45 }, { id: 'rpk', mag: 75 }, { id: 'pistol', mag: 15 }] });
  const side = kit.selection('pistol');
  assert.equal(side.partner.build, standalonePreset('ar', { magazine: 'ext' }).build);
  assert.equal(side.build.magazine, 'std');
  kit.receive({ type: 'equipped', weapon: 'rpk' });
  assert.equal(kit.selection('pistol').partner.build, standalonePreset('rpk', { magazine: 'rpk75' }).build);
  kit.receive({ type: 'equip-rejected', requested: 'rpk', primary: 'ar', weapon: 'pistol' });
  assert.equal(kit.selection('pistol').slots.primary, 'ar');
  kit.reset();
  assert.equal(kit.selection('pistol').partner.build, standalonePreset('rpk', { magazine: 'rpkfast' }).build);
});

test('malformed parts default per gun and a conflicting magazine follows the confirmed capacity', () => {
  const { kit } = fixture('shotgun', { shotgun: { camo: 'dune', stock: 'heavy' } });
  kit.receive({ type: 'welcome', weapons: [{ id: 'shotgun', mag: 8 }, { id: 'pistol', mag: 15 }],
    weaponBuilds: { shotgun: { optic: '__proto__', stock: 'light', magazine: 'std', camo: 'obsidian' },
      pistol: { magazine: 'ext', stock: 'heavy' } } });
  assert.equal(kit.selection('shotgun').build, standalonePreset('shotgun', { magazine: 'ext', camo: 'dune' }).build);
  assert.equal(kit.selection('shotgun').partner.build, standalonePreset('pistol').build);
});

test('a first snapshot with a pistol keeps its original primary through subsequent menu changes', () => {
  const { kit } = fixture('acr');
  kit.select();
  kit.receive({ type: 'welcome' });
  assert.equal(kit.selection('pistol').slots.primary, 'acr');
  kit.select('vector');
  assert.equal(kit.selection('pistol').slots.primary, 'acr');
  assert.equal(kit.loadoutCommand().weapon, 'vector');
  kit.receive({ type: 'equipped', weapon: 'vector' });
  assert.equal(kit.selection('pistol').slots.primary, 'vector');
});
