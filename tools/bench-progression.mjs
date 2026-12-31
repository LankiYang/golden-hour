// Node 24: WARMUP=5 SAMPLES=21 node tools/bench-progression.mjs
// Requires the baseline commit locally. Only the synchronous guest kill is timed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { cpus } from 'node:os';
import { compileFunction } from 'node:vm';
import * as native from '../client/native-progress.js';
import * as challenges from '../client/rpk-challenges.js';
import * as catalog from '../client/weapon-catalog.js';
import { CAMO_CATALOG } from '../client/camo-catalog.js';

const baseline = '8f4305f1c2c4e3e8874051aa91da4ed22bbf66fb';
const warmup = Number(process.env.WARMUP ?? 5), samples = Number(process.env.SAMPLES ?? 21);
assert.equal(typeof process.threadCpuUsage, 'function', 'Use Node 24 with process.threadCpuUsage support');
assert.ok(Number.isSafeInteger(warmup) && warmup >= 0 && Number.isSafeInteger(samples) && samples > 0,
  'WARMUP must be a nonnegative integer and SAMPLES a positive integer');
function blob(file) {
  return execFileSync('git', ['--no-lazy-fetch', '--no-replace-objects', 'cat-file', 'blob', baseline + ':' + file], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', maxBuffer: 4 << 20,
  });
}

// The private URL scheme keeps every relative import on the same pinned revision.
async function loadBaseline() {
  const hooks = registerHooks({
    load(url, context, next) {
      if (!url.startsWith('baseline:/')) return next(url, context);
      const file = url.slice('baseline:/'.length);
      assert.match(file, /^client\/(native-progress|rpk-challenges|progress-ledger|weapon-catalog)\.js$/);
      return { format: 'module', source: blob(file), shortCircuit: true };
    },
  });
  try {
    return {
      native: await import('baseline:/client/native-progress.js'),
      challenges: await import('baseline:/client/rpk-challenges.js'),
      ledger: await import('baseline:/client/progress-ledger.js'),
      catalog: await import('baseline:/client/weapon-catalog.js'),
    };
  } finally { hooks.deregister(); }
}
const before = await loadBaseline(), after = { native, challenges };
const { WEAPON_IDS, CAMO_CHALLENGE_WEAPONS, WEAPON_UNLOCKABLE_ATTACHMENTS } = before.catalog;
assert.deepEqual(catalog.WEAPON_IDS, WEAPON_IDS);
assert.deepEqual(catalog.CAMO_CHALLENGE_WEAPONS, CAMO_CHALLENGE_WEAPONS);
assert.deepEqual(catalog.WEAPON_UNLOCKABLE_ATTACHMENTS, WEAPON_UNLOCKABLE_ATTACHMENTS);
assert.equal(WEAPON_IDS.length, 10);

// Both versions share the original bridge. Compile only its catalog, persistence
// and progression functions, without starting a renderer or touching a real save.
const source = readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
assert.ok(source === blob('dist/game.js'), 'Expected dist/game.js from ' + baseline);
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end);
  assert.ok(a >= 0 && b > a && a === source.lastIndexOf(start) && b === source.lastIndexOf(end),
    'Missing or ambiguous bridge section ' + start);
  return source.slice(a, b);
}
const renderer = compileFunction('"use strict"; let ' +
  section('yr=[{id:"factory"', 'function xI(') +
  section('function bI(o,t){', 'function Vb(') +
  section('function rR(){bI(gI,mi)}', 'function hZ(') +
  ';return {bridge:globalThis.GHProgress, snapshot:()=>mi, yr, Ol}', ['mi']);
const writes = [];
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => writes.findLast(([k]) => k === key)?.[1] ?? null,
  setItem: (key, value) => writes.push([key, value]),
} });
const reference = renderer(before.ledger.emptyProfile());
assert.deepEqual(reference.Ol, WEAPON_IDS);
assert.deepEqual(reference.yr, CAMO_CATALOG);

const scenarios = ['ordinary', 'obsidian', 'lastAttachment'];
const challenge = Object.freeze({ ads: true, hipfire: false, longshot: false, multikill: false });
const cases = [];
for (const scenario of scenarios) {
  for (const weapon of WEAPON_IDS) {
    const special = CAMO_CHALLENGE_WEAPONS.has(weapon);
    const last = before.challenges.weaponMasteryTrack(weapon).at(-1);
    if (scenario === 'lastAttachment' && (!special || last.kills <= 160)) continue;
    const ordinary = scenario === 'ordinary';
    const from = ordinary ? 43 : scenario === 'lastAttachment' ? last.kills - 1 : special ? 159 : 149;
    const p = Object.assign(before.ledger.emptyProfile(), ordinary
      ? { xp: 52000, matches: 34, wins: 13 } : { xp: 1100000, matches: 730, wins: 350 });
    for (const id of WEAPON_IDS) {
      const kills = id === weapon ? from : ordinary ? 43 : 220;
      p.weapons[id] = ordinary
        ? { kills, headshots: 11, adsKills: 25, hipfireKills: 18, longshots: 9, multikills: 6 }
        : { kills, headshots: 48, adsKills: 84, hipfireKills: 55, longshots: 40, multikills: 20 };
      p.kills += kills;
    }
    Object.assign(p, before.challenges.computeEarnedUnlocks(p));
    if (scenario === 'obsidian' && special) p.unlockedAttachments[weapon] = [...WEAPON_UNLOCKABLE_ATTACHMENTS[weapon]];
    const rewards = ordinary ? [] : special ? ['obsidian'] : ['gold', 'obsidian'];
    if (scenario === 'lastAttachment') rewards.push(last.id);
    cases.push({ scenario, weapon, from, rewards, seed: before.ledger.profile(p) });
  }
}

function setup(version, seed) {
  writes.length = 0;
  globalThis.GHWeaponChallenges = globalThis.GHRPKChallenges = undefined;
  const { bridge, snapshot } = renderer(structuredClone(seed));
  bridge.readLoadout = () => ({ primary: 'ar', builds: {} });
  bridge.writeLoadout = () => assert.fail('Unexpected loadout edit');
  const hud = { menus: { page: 'match', _gsEquip() {}, _gsRender() {}, _gsPick() {} },
    toasts: [], unlock(w, camo) { this.toasts.push({ w, camo }); } };
  const runtime = { ctx: { hud }, game: { state: 'playing' }, progressBridge: bridge };
  const account = { state: { status: 'guest' }, addEventListener() {} };
  const progression = version.native.installNativeProgress({ runtime, account });
  version.challenges.installWeaponChallenges({ runtime, account, progression });
  writes.length = 0;
  return { bridge, snapshot, hud, progression };
}

// Run every equivalence check and instrumented count before collecting timings.
function verify(version, { weapon, seed, rewards }) {
  const { bridge, snapshot, hud, progression } = setup(version, seed);
  assert.deepEqual(snapshot(), seed);
  const calls = {};
  function count(object, key) {
    calls[key] = 0;
    const original = object[key];
    object[key] = function (...args) { calls[key]++; return original.apply(this, args); };
  }
  for (const key of ['readProfile', 'writeProfile', 'recordKill', 'persist']) count(bridge, key);
  const { parse, stringify } = JSON;
  count(JSON, 'parse');
  count(JSON, 'stringify');
  try { progression.kill(weapon, false, 1, challenge); }
  finally { Object.assign(JSON, { parse, stringify }); }
  calls.storageWrites = writes.length;
  assert.equal(calls.recordKill, version === before ? 1 : 0);
  const expected = structuredClone(seed);
  expected.kills++;
  expected.weapons[weapon].kills++;
  expected.weapons[weapon].adsKills++;
  Object.assign(expected, before.challenges.computeEarnedUnlocks(expected));
  const saves = writes.map(([key, value]) => {
    assert.equal(key, bridge.profileKey);
    return parse(value);
  });
  assert.deepEqual(snapshot(), expected);
  assert.deepEqual(progression.legacy, expected);
  assert.deepEqual(saves.at(-1), expected);
  assert.deepEqual(hud.toasts.map(t => [t.w, t.camo?.id ?? t.attachment?.id]), rewards.map(id => [weapon, id]));
  return { calls, saves, events: hud.toasts };
}
const rows = cases.map(c => {
  const a = verify(before, c), b = verify(after, c);
  assert.deepEqual(a.events, b.events);
  assert.deepEqual(a.saves, b.saves);
  return { scenario: c.scenario, weapon: c.weapon, from: c.from, unlocks: c.rewards,
    before: a.calls, after: b.calls, beforeUs: [], afterUs: [] };
});

for (let r = -warmup; r < samples; r++) {
  for (let j = 0; j < cases.length; j++) {
    const i = (j + r + warmup) % cases.length;
    const { weapon, seed } = cases[i];
    // Rotate the starting case and alternate which version runs first for each weapon.
    for (const version of (r + i) & 1 ? [before, after] : [after, before]) {
      const { progression } = setup(version, seed);
      const start = process.threadCpuUsage();
      progression.kill(weapon, false, 1, challenge);
      const { user, system } = process.threadCpuUsage(start);
      if (r >= 0) rows[i][version === before ? 'beforeUs' : 'afterUs'].push(user + system);
    }
  }
}

const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;
const round = x => Math.round(x * 100) / 100;
function median(values) {
  assert.equal(values.length, samples);
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((samples - 1) / 2)] + sorted[Math.floor(samples / 2)]) / 2;
}
for (const row of rows) {
  row.medianBeforeUs = median(row.beforeUs);
  row.medianAfterUs = median(row.afterUs);
}
function summary(items) {
  const a = mean(items.map(t => t.medianBeforeUs)), b = mean(items.map(t => t.medianAfterUs));
  const counts = key => Object.fromEntries(Object.keys(items[0][key]).map(k =>
    [k, round(mean(items.map(t => t[key][k])))]));
  return { weapons: items.length, beforeUs: round(a), afterUs: round(b), ratio: round(a / b),
    reductionPct: round((a - b) / a * 100), callsBefore: counts('before'), callsAfter: counts('after') };
}
const totals = {};
for (const name of scenarios) {
  const group = rows.filter(row => row.scenario === name);
  totals[name] = summary(group);
  if (name === 'lastAttachment') continue;
  for (const special of [false, true]) {
    totals[name + (special ? 'Challenge' : 'Legacy')] = summary(
      group.filter(row => CAMO_CHALLENGE_WEAPONS.has(row.weapon) === special));
  }
}
console.log(JSON.stringify({
  baseline, node: process.version, platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
  warmup, samples, verifiedCases: rows.length,
  metric: 'Main-thread CPU µs per synchronous guest kill. Median per weapon, equal-weight mean across weapons. Fresh setup outside timer. Counts from a separate pass.',
  totals, rows,
}, null, 2));
