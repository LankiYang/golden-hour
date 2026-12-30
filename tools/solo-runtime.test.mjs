import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {decodeSnapshot} from '../client/net.js';
import { WEAPON_PROTOCOL_LIMITS } from '../client/weapon-catalog.js';
import '../assets/training/wasm_exec.js';

// Exercise the actual compressed browser binary without network or a GPU.
test('solo mode catalog matches the browser binary, team size and infected settlement', async () => {
  const asset = name => readFile(new URL('../assets/training/'+name, import.meta.url));
  const module = await WebAssembly.compile(gunzipSync(await asset('solo.bin')));
  const {field,profiles} = JSON.parse(await asset('catalog.json'));
  const registry = JSON.parse(await readFile(new URL('../assets/maps/catalog.json',import.meta.url)));
  for (const training of Object.values(profiles)) for (const id of training.maps) {
    const {version} = [...registry.maps, field].find(m => m.id === id);
    globalThis.soloMap = id;
    globalThis.soloVersion = version;
    for (const mode of training.modes.filter(m => !m.native)) {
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
        if (anchors['tdm-lanes']) {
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
        assert.equal(room.modeState?.grenadesPerLife, 2, id);
        const release = () => send('command',{type:'throw-grenade',round:room.round,pitch:-1.45});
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
  }
});
