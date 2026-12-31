import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNativeReports } from './native-report.js';
import { cooperativeRules } from './round-hud.js';

function fixture({ load } = {}) {
  const accuracy = { textContent: '0%' }, shots = { textContent: '15' };
  const menus = { pages: { end: { querySelector: s => s.includes('child(5)') ? accuracy : shots } } };
  const player = Object.freeze({ team: 1, score: 178, kills: 1, deaths: 3, stats: { shots: 15, hits: 0, head: 0 } });
  const match = Object.freeze({ player, actors: [player], scoreLimit: 40, scores: [2, 4] });
  const stat = { medals: {}, streak: 0, unlocked: [{ w: 'ar', camo: { id: 'dune' } }] };
  const award = { gained: 700 };
  const runtime = { ctx: { hud: { menus }, match, settings: { primary: 'ar' } }, swatches: {} };
  const engine = {
    active: true, primary: 'vector', room: { mapName: '训练仓库', modeName: '团队死斗' },
    ending: { result: { score: 100 }, shotStats: { shots: 10, hits: 3, head: 2 },
      performance: { medals: { HEADSHOT: 1 }, streak: 1 }, progress: { confirmedKills: { vector: 1 } } },
  };
  let loads = 0, reads = 0;
  const mounted = [], fallbacks = [];
  const view = createNativeReports({
    runtime, engine,
    classic: () => ({ mapName: '暮色酒店', confirmedKills: { ar: 1 } }),
    progression: { reportProfile: () => ({ xp: ++reads }) },
    load: load ?? (async () => {
      loads++;
      return { mountReport(host, data) { assert.equal(host, menus); mounted.push(data); } };
    }),
  });
  const args = [0, match, award, stat];
  function show(host = menus, values = args) {
    return view.show(host, values, callbackArgs => { fallbacks.push(callbackArgs); return 'built'; });
  }
  return { prepare: view.prepare, show, engine, player, stat, args, mounted, fallbacks, accuracy, shots,
    get reads() { return reads; }, get loads() { return loads; } };
}

test('loading the native report is deferred, shared and does not take over other menus', async () => {
  const f = fixture();
  assert.equal(f.loads, 0);
  await Promise.all([f.prepare(), f.prepare()]);
  assert.equal(f.loads, 1);
  assert.equal(f.show({}), 'built');
  assert.equal(f.show(undefined, [0, {}, {}, {}]), 'built');
  assert.deepEqual([f.reads, f.mounted.length, f.fallbacks.length], [0, 0, 2]);
});

test('the native HUD uses verified shots, medals and earned score without changing the live player', async () => {
  const f = fixture();
  await f.prepare();
  f.show();
  const data = f.mounted[0];
  assert.deepEqual([data.primary, data.heading, data.score], ['vector', '团队死斗 · 训练仓库', 100]);
  assert.deepEqual(data.match.player.stats, { shots: 10, hits: 3, head: 2 });
  assert.deepEqual([data.stat.medals, data.stat.streak, data.stat.unlocked], [{ HEADSHOT: 1 }, 1, f.stat.unlocked]);
  assert.deepEqual(data.confirmedKills, { vector: 1 });
  assert.equal(data.match.player.score, 178);
  assert.equal(f.player.stats.shots, 15);
  assert.equal(f.stat.streak, 0);
  assert.deepEqual([f.reads, f.fallbacks.length], [1, 0]);
});

test('cooperative results with no private stats or award never read the owner profile', async () => {
  const f = fixture();
  f.engine.roundHud = cooperativeRules;
  f.engine.ending = { shotStats: null };
  f.args[2] = undefined;
  await f.prepare();
  f.show();
  const data = f.mounted[0];
  assert.ok(data.match.cooperative);
  assert.equal(data.match.player.stats, undefined);
  assert.equal(f.reads, 0);
});

test('a classic match uses its own stats and map even after a network session', async () => {
  const f = fixture();
  f.engine.active = false;
  await f.prepare();
  f.show();
  const data = f.mounted[0];
  assert.deepEqual([data.primary, data.heading, data.score], ['ar', '单人训练 · 暮色酒店', undefined]);
  assert.deepEqual(data.match.player.stats, f.player.stats);
  assert.deepEqual(data.confirmedKills, { ar: 1 });
  assert.equal(data.stat.streak, 0);
});

test('an unavailable view still allows a result, hides missing counts and retries on next deployment', async () => {
  let attempts = 0, calls = 0;
  const f = fixture({ async load() {
    if (!attempts++) throw Error('offline');
    return { mountReport() { calls++; } };
  } });
  await f.prepare();
  f.engine.ending.shotStats = null;
  assert.equal(f.show(), 'built');
  assert.equal(f.fallbacks[0][1].player.stats, undefined);
  assert.deepEqual([f.accuracy.textContent, f.shots.textContent], ['—', '—']);
  await f.prepare();
  f.show();
  assert.deepEqual([attempts, calls, f.fallbacks.length], [2, 1, 1]);
});
