import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTrainingCatalog } from '../client/maps/training-catalog.js';
import { verifyBotWeapons, verifyContent } from './check-content.mjs';
import { validateBalance } from './sync-weapon-catalog.mjs';
import { balance } from './weapon-source/balance.mjs';
import { validateStartupAssets } from './package-toy.mjs';
import { adaptM200 } from './adapt-m200.mjs';
import { adaptWeaponBalance } from './adapt-weapon-balance.mjs';
import { WEAPON_IDS } from '../client/weapon-catalog.js';

const catalog = {
  defaultMap: 'arena', defaultMode: 'blitz',
  maps: [{id:'arena', name:'Arena', version:'1', clientScene:'hotel', modes:['blitz']}],
  modes: [{id:'blitz', name:'速战', clientAdapter:'teams'}],
  weapons: WEAPON_IDS.map(id => ({id})),
};
const training = {
  field: {id:'arena', version:'1'},
  profiles: {team: {maps:['arena'], difficulties:['normal'], defaultDifficulty:'normal', difficultyLabel:'难度', modes:[{id:'blitz',name:'速战'}]}},
};

test('engine content checks read capabilities alone, while compatibility packages require native mounts', async () => {
  verifyContent(catalog, training);
  assert.throws(() => verifyContent(catalog, training, { requireMounts: true }), /Missing scene adapter/);
  await import('../client/maps/scene-registry.js');
  assert.throws(() => verifyContent(catalog, training, { requireMounts: true }), /Missing mode adapter/);
  await import('../client/content-adapters.js');
  verifyContent(catalog, training, { requireMounts: true });
});

test('release checks require compatible map, mode, training and wire definitions', () => {
  verifyContent(catalog, training);
  for (const [key, field, value, error] of [
    ['maps','clientScene','unknown',/scene adapter/],
    ['modes','clientAdapter','unknown',/mode adapter/],
    ['weapons','id','unknown',/wire order/],
  ]) {
    const bad = structuredClone(catalog);
    bad[key][0][field] = value;
    assert.throws(() => verifyContent(bad, training), error);
  }
  const bad = structuredClone(training);
  bad.profiles.team.modes[0].native = true;
  assert.throws(() => verifyContent(catalog, bad), /训练模式/);
  const classic = structuredClone(training);
  classic.profiles.team.classic = true;
  assert.throws(() => verifyContent(catalog, classic), /训练模式/);
  const incomplete = structuredClone(training);
  delete incomplete.profiles.team.difficulties;
  assert.throws(() => verifyContent(catalog, incomplete), /训练模式/);
  bad.profiles.team.modes[0] = {id:'missing', name:'missing'};
  assert.throws(() => verifyContent(catalog, bad), /训练模式与地图不兼容/);
});

test('shared weapon tuning rejects invalid simulation parameters', () => {
  validateBalance(balance);
  for (const change of [{mag:0}, {rpm:NaN}, {dmg:[10,11]}, {range:[24,23]}, {pellets:1.5}, {hip:[2,1]}, {adsMove:0}]) {
    const bad = structuredClone(balance);
    Object.assign(bad.ar.stats, change);
    assert.throws(() => validateBalance(bad), /Invalid weapon balance/);
  }
  assert.throws(() => validateBalance({...balance, newGun: balance.ar}), /lengths/);
});

test('replaying weapon adapters preserves the exact shipped renderer and refuses stale packs', async () => {
  const bundle = await readFile(new URL('../dist/game.js', import.meta.url));
  const pack = await readFile(new URL('../assets/startup-pack.bin', import.meta.url));
  const source = bundle.toString();
  assert.equal(adaptWeaponBalance(adaptM200(source)), source);
  validateStartupAssets(bundle, pack);
  assert.throws(() => validateStartupAssets(Buffer.concat([bundle, Buffer.of(32)]), pack), /Obsolete startup pack/);
});

test('unlisted TDM maps default to room simulation and online-only playlists stay hidden', async () => {
  const online = {id:'arena', version:'1', modes:['blitz']};
  const native = {id:'home', version:'1', modes:['tdm']};
  const registry = {schema:1, maps:[online, native], defaultMap:online.id};
  const fetcher = async url => {
    const id = url.pathname.split('/').at(-3);
    return {ok:true, json: async () => url.pathname.endsWith('catalog.json') ? registry : {
      schema:1, id, version:'1', clientScene:'hotel', name:id, worldAsset:'world.json', gameplayAsset:'gameplay.json',
    }};
  };
  const result = await loadTrainingCatalog(fetcher);
  assert.equal(result.defaultMap, native.id);
  assert.deepEqual(result.maps[0].training.modes, [{id:'tdm',name:'团队死斗'}]);
  assert.ok(!result.maps[0].training.classic);
  assert.deepEqual(result.maps.map(m => m.id), [native.id]);
  registry.training = training.profiles;
  assert.deepEqual((await loadTrainingCatalog(fetcher)).maps.map(m => m.id), [online.id, native.id]);
  online.modes = ['tdm'];
  await assert.rejects(loadTrainingCatalog(fetcher), /训练模式与地图不兼容/);
});

test('bot profiles must match shared stats even with a matching renderer fingerprint', async () => {
  const profile = JSON.parse(await readFile(new URL('../internal/game/bot_profiles.json', import.meta.url)));
  verifyBotWeapons(profile.weapons);
  profile.weapons.ar.rpm++;
  assert.throws(() => verifyBotWeapons(profile.weapons), /Stale bot weapons/);
  const invalid = structuredClone(balance);
  invalid.ar.botDistance = 0;
  assert.throws(() => validateBalance(invalid), /Invalid weapon balance/);
});
