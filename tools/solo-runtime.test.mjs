import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {decodeSnapshot} from '../client/net.js';
import { WEAPON_PROTOCOL_LIMITS } from '../client/weapon-catalog.js';
import {trainingByMap} from '../client/maps/training-catalog.js';
import {loadSoloFiles} from '../client/solo-map.js';
import '../assets/training/wasm_exec.js';

const asset = name => readFile(new URL('../assets/training/'+name, import.meta.url));
const registry = JSON.parse(await readFile(new URL('../assets/maps/catalog.json', import.meta.url)));
const {field,profiles} = JSON.parse(await asset('catalog.json'));
const release = {...registry, maps:[...registry.maps, field], training:profiles};
const fetcher = async url => url.pathname.endsWith('/maps/catalog.json')
  ? Response.json(release) : new Response(await readFile(url.pathname.includes('/assets/maps/cordon-field/')
    ? new URL('../content/cordon-field/1/manifest.json', import.meta.url) : url));

test('solo fetches only the requested release, with no embedded map fallback', async () => {
  const wasm = gunzipSync(await asset('solo.bin'));
  for (const ref of release.maps) {
    const {id,version} = ref;
    const files = await loadSoloFiles(id, version, fetcher);
    const root = 'maps/' + id + '/' + version + '/';
    const worlds = Object.keys(files).filter(name => name.endsWith('/world.json'));
    assert.deepEqual(worlds,[root+'world.json']);
    assert.ok(!wasm.includes(files[root+'world.json']), id);
    assert.ok(!wasm.includes(files[root+'gameplay.json']), id);
  }
  const {id,version} = registry.maps[0];
  await assert.rejects(loadSoloFiles('../bad', version, assert.fail), /版本/);
  await assert.rejects(loadSoloFiles(id, '..', assert.fail), /版本/);
  await assert.rejects(loadSoloFiles(id, '9999', fetcher), /版本/);
  await assert.rejects(loadSoloFiles(id, version, url =>
    url.pathname.endsWith('/world.json') ? new Response(null,{status:404}) : fetcher(url)), /地图资源/);
});

// Exercise the actual compressed browser binary without network or a GPU.
test('solo mode catalog matches the browser binary, team size and infected settlement', async () => {
  const module = await WebAssembly.compile(gunzipSync(await asset('solo.bin')));
  const played = new Set();
  const refs = new Map(release.maps.map(ref => [ref.id, ref]));
  for (const [id, training] of trainingByMap(profiles, refs)) {
    const {version} = refs.get(id);
    globalThis.soloMap = id;
    globalThis.soloVersion = version;
    for (const mode of training.modes) {
      globalThis.soloFiles = await loadSoloFiles(id, version, fetcher);
      const go = new Go();
      let ready, room, last, infected = false, ended = false;
      const flights = [], stock = [];
      globalThis.postMessage = message => {
        if (message instanceof Uint8Array) {
          last = decodeSnapshot(message);
          infected ||= !!last.zombies?.length;
          return;
        }
        const event = JSON.parse(message);
        if (event.type === 'failed' || event.type === 'error') throw Error(event.message);
        if (event.type === 'grenade') flights.push(event);
        if (event.type === 'grenade-stock') stock.push(event.remaining);
        if (event.type === 'ready') ready = event;
        if (event.type === 'room') room = event;
        if (event.type === 'round-end') ended = true;
      };
      void go.run(await WebAssembly.instantiate(module,go.importObject));
      assert.equal(ready.map.mapId,id);
      assert.equal(ready.map.version,version);
      const supported = ready.catalog.maps.find(map => map.id === id).modes;
      if (mode.id === 'tdm') {
        const mapFile = async file => JSON.parse(await readFile(
          new URL('../assets/maps/' + id + '/' + version + '/' + file, import.meta.url)));
        const {spawns, anchors} = await mapFile('gameplay.json');
        const point = ({X, Y, Z}) => [X, Y, Z];
        assert.deepEqual(ready.map.spawns.map(({team, pos, yaw}) => ({team, pos:point(pos), yaw})),
          spawns.map(({team,pos,yaw=0}) => ({team,pos,yaw})));
        if (anchors?.['tdm-lanes']) {
          assert.deepEqual(ready.map.anchors['tdm-lanes'].map(point), anchors['tdm-lanes']);
        }
        assert.equal(ready.map.sceneSHA256, (await mapFile('manifest.json')).sceneSHA256);
      }
      for (const entry of training.modes) assert.ok(supported.includes(entry.id), entry.id);
      const send = (kind,value) => globalThis.soloCommand(kind,JSON.stringify(value));
      send('join',{quick:true,name:'solo',modeId:mode.id,mapId:id,sceneSync:true,primary:'vector',
        weaponProtocol:WEAPON_PROTOCOL_LIMITS.length,shotAcks:true});
      assert.equal(room.modeName,mode.name);
      assert.equal(room.players.length,training.cooperative ? 1 : 10);
      send('command',{type:'scene-ready',round:room.round});
      if (mode.id === 'tdm') {
        // Exercise the shipped WASM and its actual room commands, not a
        // mock HUD. The old worker silently lacked the training loadout.
        played.add(id);
        assert.deepEqual(room.modeState?.equipment,[{id:'frag',perLife:2}],id);
        assert.equal(room.modeState?.grenadesPerLife, 2, id);
        const release = () => send('command',{type:'use-equipment', equipment:'frag',round:room.round,pitch:-1.45});
        release();
        assert.equal(flights.length,0, 'countdown');
        for (let i=0; i<360 && room.phase !== 'live'; i++) globalThis.soloStep();
        assert.equal(room.phase,'live');
        release();
        assert.deepEqual(stock,[1]);
        for (let i=0;i<138;i++) globalThis.soloStep();
        assert.ok(flights.some(e=>e.bounce),id);
        assert.ok(flights.every(e=>e.pos.every(Number.isFinite)),id);
        assert.equal(flights.filter(e=>e.explode).length,1,id);
      } else {
        assert.equal(room.modeState?.equipment,undefined);
        assert.equal(room.modeState?.grenadesPerLife,undefined);
      }
      for (let i=0; i<600; i++) globalThis.soloStep();
      assert.equal(last.phase,'live');
      if (!training.cooperative) {
        assert.equal(last.players.length,10);
        if (mode.id === 'hardpoint') assert.equal(room.scoreLimit,180);
        if (mode.id === 'tdm') {
          assert.equal(last.players.filter(p => p.bot).length, 9);
          for (const side of [0,1]) assert.equal(last.players.filter(p => p.team === side).length, 5);
          // No synthetic damage. Observe both teams scoring and
          // an actual respawn through the worker's decoded snapshots.
          const fought = () => last.scores.every(score => score > 0) &&
            last.players.some(p => p.bot && p.alive && p.deaths > 0);
          for (let i = 0; i < 60*75 && !fought(); i++) globalThis.soloStep();
          assert.ok(fought(), id + ' training stalled at ' + last.scores.join('-'));
          for (const side of [0,1]) assert.ok(last.players.some(p => p.bot && p.team === side && p.kills));
        }
        const variant = registry.teamVariants?.find(v => v.id === mode.id);
        if (variant) {
          assert.equal(room.scoreLimit,variant.scoreLimit);
          assert.equal(room.timeLimit,variant.timeLimit);
        }
        assert.equal(infected,false);
        continue;
      }
      assert.equal(last.players.length,1);
      assert.equal(last.players[0].weapon,'vector');
      assert.ok(infected);
      const start = last.players[0];
      for (let i=1; i<=18; i++) {
        send('input',{seq:i,forward:1,yaw:start.yaw});
        globalThis.soloStep();
      }
      assert.ok(last.players[0].ack>0);
      for (let i=0; i<12000 && !ended; i++) globalThis.soloStep();
      assert.ok(ended);
      assert.equal(room.phase,'over');
    }
    delete globalThis.postMessage;
    delete globalThis.soloCommand;
    delete globalThis.soloStep;
    delete globalThis.soloInput;
  }
  for (const {id,modes} of registry.maps)
    if (!modes || modes.includes('tdm')) assert.ok(played.has(id), id + ' missing solo TDM');
});
