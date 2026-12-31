import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordCombatKill } from '../combat-progress.js';
import { camoRows } from './report-camos.js';

const doc = {
  createElement(tag) {
    return {
      tag, children: [], dataset: {}, getContext() { return null; },
      append(child) { this.children.push(child); },
    };
  },
};

function readRow(row) {
  const [canvas, details] = row.children;
  assert.deepEqual([canvas.tag, canvas.width, canvas.height], ['canvas', 64, 64]);
  const [name, bar, description] = details.children;
  assert.deepEqual(details.children.map(node => node.className), ['cn', 'xpbar', 'cr']);
  assert.deepEqual(name.children.map(node => node.tag), ['b', 'i']);
  assert.equal(bar.children[0].tag, 'i');
  return [row.className, ...name.children.map(node => node.textContent),
    bar.children[0].dataset.to, description.textContent];
}

test('report groups unlocks in HUD order before each weapon’s next unfinished challenge', () => {
  const profile = { kills: 28, weapons: {
    pistol: { kills: 4, headshots: 0 },
    rpk: { kills: 24, headshots: 7, adsKills: 7, hipfireKills: 5, longshots: 0 },
  } };
  const stat = { base: structuredClone(profile.weapons), unlocked: [] };
  for (const w of ['pistol', 'rpk']) {
    const unlocked = recordCombatKill(profile, w, true, 1, { ads: true });
    for (const camo of unlocked) stat.unlocked.push({ w, camo });
  }
  const before = structuredClone({ profile, stat });
  const rows = camoRows(doc, { profile, stat, primary: 'rpk' });
  assert.deepEqual(rows.map(readRow), [
    ['e-camo new', 'RPK LIGHT MACHINE GUN · 虎纹', '已解锁', '1', '挑战完成'],
    ['e-camo new', 'RPK LIGHT MACHINE GUN · 碎裂', '已解锁', '1', '挑战完成'],
    ['e-camo', 'RPK LIGHT MACHINE GUN · 余烬等高线', '+1', '0.407', '25/45 击杀 · 8/12 爆头 · 0/8 远距离击杀'],
    ['e-camo new', 'STRIX 9 · 沙丘', '已解锁', '1', '挑战完成'],
    ['e-camo', 'STRIX 9 · 林线', '+1', '0.333', '5/15 次击杀'],
  ]);
  assert.deepEqual({ profile, stat }, before);
});

test('legacy Gold averages capped kills and headshots, and no kill gain leaves the badge blank', () => {
  const profile = { weapons: { ar: { kills: 176, headshots: 20 }, pistol: { kills: 40, headshots: 2 } } };
  const stat = { base: { ar: { kills: 173 }, pistol: { kills: 40 } } };
  assert.deepEqual(camoRows(doc, { profile, stat, primary: 'ar' }).map(readRow), [
    ['e-camo', 'KR-7 CARBINE · 至日金', '+3', '0.833', '150/150 次击杀 · 20/30 次爆头'],
    ['e-camo', 'STRIX 9 · 虎纹', '', '0.400', '2/5 次爆头'],
  ]);
});

test('Obsidian counts the four base weapons for pistols and includes M200 for the sniper', () => {
  const gold = { kills: 150, headshots: 30 };
  const profile = { weapons: { ar: gold, pistol: gold, m200: gold, rpk: gold } };
  const stat = { base: structuredClone(profile.weapons) };
  const rows = () => camoRows(doc, { profile, stat, primary: 'm200' }).map(readRow);
  assert.deepEqual(rows(), [
    ['e-camo', 'M200 INTERVENTION · 熔岩黑曜石', '', '0.600', '5 把武器中 3 把已镀金'],
    ['e-camo', 'STRIX 9 · 熔岩黑曜石', '', '0.500', '4 把武器中 2 把已镀金'],
  ]);
  Object.assign(profile.weapons, { shotgun: gold, smg: gold });
  assert.deepEqual(rows(), []);
  stat.unlocked = [{ w: 'pistol', camo: { id: 'obsidian' } }];
  assert.deepEqual(rows(), [['e-camo new', 'STRIX 9 · 熔岩黑曜石', '已解锁', '1', '挑战完成']]);
});

test('missing and replaced profiles never reuse the previous report’s unlocks or totals', () => {
  const stat = { base: { ar: { kills: 4 } }, unlocked: [
    { w: 'ar', camo: { id: 'dune', name: 'private label' } },
    { w: 'ar', camo: { id: 'unknown' } }, { w: 'pistol' }, { w: 'smg', camo: { id: 'dune' } },
  ] };
  const rows = profile => camoRows(doc, { profile, stat, primary: 'ar' }).map(readRow);
  assert.deepEqual(rows({ weapons: { ar: { kills: 5 }, smg: { kills: 5 } } })[0],
    ['e-camo new', 'KR-7 CARBINE · 沙丘', '已解锁', '1', '挑战完成']);
  assert.deepEqual(rows(null), []);
  assert.deepEqual(rows({ weapons: {} }), [
    ['e-camo', 'KR-7 CARBINE · 沙丘', '', '0.000', '0/5 次击杀'],
    ['e-camo', 'STRIX 9 · 沙丘', '', '0.000', '0/5 次击杀'],
  ]);
});

test('switching weapons keeps genuine unlocks once per gun and limits next goals to the selected pair', () => {
  const profile = { weapons: { ar: { kills: 8 }, smg: { kills: 7 }, pistol: { kills: 5 }, rpk: { kills: 20 } } };
  const stat = { base: { ar: { kills: 4 }, smg: { kills: 4 }, pistol: { kills: 4 } }, unlocked: [
    { w: 'smg', camo: { id: 'dune' } }, { w: 'smg', camo: { id: 'dune' } },
    { w: 'rpk', camo: { id: 'timberline' } }, { w: 'unknown', camo: { id: 'dune' } },
    { w: 'ar', camo: { id: 'dune' } }, { w: 'ar', camo: { id: 'dune' } },
    { w: 'pistol', camo: { id: 'dune' } },
  ] };
  assert.deepEqual(camoRows(doc, { profile, stat, primary: 'ar' }).map(readRow), [
    ['e-camo new', 'KR-7 CARBINE · 沙丘', '已解锁', '1', '挑战完成'],
    ['e-camo', 'KR-7 CARBINE · 林线', '+4', '0.533', '8/15 次击杀'],
    ['e-camo new', 'STRIX 9 · 沙丘', '已解锁', '1', '挑战完成'],
    ['e-camo', 'STRIX 9 · 林线', '+1', '0.333', '5/15 次击杀'],
    ['e-camo new', 'VESPER 9 · 沙丘', '已解锁', '1', '挑战完成'],
  ]);
});

test('missing baseline hides the delta instead of showing career kills as this round’s gain', () => {
  const profile = { weapons: { ar: { kills: 7 }, pistol: { kills: 2 } } };
  for (const base of [null, {}, { ar: { kills: -1 } }, { pistol: { kills: 4 } }]) {
    const rows = camoRows(doc, { profile, stat: { base }, primary: 'ar' });
    assert.deepEqual(rows.map(row => readRow(row)[2]), ['', '']);
  }
  const rows = camoRows(doc, { profile, stat: { base: { pistol: { kills: 0 } } }, primary: 'ar' });
  assert.deepEqual(rows.map(row => readRow(row)[2]), ['', '+2']);
});

test('a cloud refresh changes lifetime mastery without adding to this round', () => {
  const profile = { weapons: { ar: { kills: 13 }, pistol: { kills: 4 } } };
  const stat = { base: { ar: { kills: 3 }, pistol: { kills: 1 } }, unlocked: [] };
  const entries = confirmedKills => camoRows(doc, { profile, stat, primary: 'ar', confirmedKills }).map(readRow);
  assert.deepEqual(entries({}).map(row => row[2]), ['', '']);
  assert.deepEqual(entries({ ar: 1 }).map(row => row[2]), ['+1', '']);
  assert.match(entries({ ar: 1 })[0][4], /13\/15/);
});
