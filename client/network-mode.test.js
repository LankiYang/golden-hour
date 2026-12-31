import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { getEventListeners } from 'node:events';
import * as THREE from 'three';
import { validateCatalog } from './catalog.js';
import { networkMode } from './network-mode.js';
import { trainingAdapter } from './training-modes.js';
import { ONLINE_TIMING } from './session-timing.js';
import { createCordonSpectator } from './modes/cordon-spectator-view.js';

function map(id, modes) {
  return {
    id, name: id, version: '1', modes, dataRevision: 'a'.repeat(16), clientScene: 'gltf',
    sceneAsset: 'assets/maps/' + id + '/1/scene.glb', sceneSHA256: 'b'.repeat(64), sceneBytes: 300,
    environment: { background: '17202b', fogColor: '283746', fogDensity: .009 },
  };
}
const tdm = { id: 'tdm', name: '团队死斗', clientAdapter: 'teams' };
const blitz = { id: 'blitz', name: '速战', clientAdapter: 'teams' };
const hardpoint = { id: 'hardpoint', name: '热点争夺', clientAdapter: 'hardpoint' };
const cordon = { id: 'cordon', name: '无尽尸潮', clientAdapter: 'zombies' };
const relay = { id: 'cordon-relay', name: '限时守点', clientAdapter: 'zombies' };
const field = map('cordon-field', [cordon.id, relay.id]);

test('team variants follow the current server map list without registering a training mode', () => {
  const catalog = validateCatalog({
    defaultMap: 'arena', defaultMode: 'tdm', catalogRevision: 'c'.repeat(16),
    maps: [map('arena', ['tdm', 'blitz']), map('yard', ['tdm'])], modes: [tdm, blitz],
  });
  const [arena, yard] = catalog.maps;
  for (const mode of catalog.modes) {
    const adapter = networkMode(arena, mode);
    assert.equal(adapter.clientAdapter, 'teams');
    assert.equal(adapter.name, mode.name);
    assert.equal(adapter.cooperative, false);
    assert.equal(adapter.teamProgress, true);
    assert.equal(adapter.view, undefined);
  }
  assert.throws(() => networkMode(yard, blitz), /不支持/);
  assert.equal(trainingAdapter('blitz'), undefined);
  assert.equal(trainingAdapter('tdm').name, tdm.name);
});

test('the hotel uses the shared hardpoint view and a server-supplied title', async () => {
  const hotel = JSON.parse(await readFile(new URL('../assets/maps/hotel/3/manifest.json', import.meta.url)));
  const adapter = networkMode({ ...hotel, modes: ['hardpoint'] }, { ...hardpoint, name: '轮换热点' });
  assert.equal(adapter.name, '轮换热点');
  assert.equal(adapter.style, 'modes/hardpoint-view');
  assert.equal(adapter.cooperative, false);
  assert.equal(adapter.teamProgress, true);
  assert.equal(await adapter.view(), await trainingAdapter('hardpoint').view());
});

test('both stadium modes load cooperative controls and preserve their own pause rules', async () => {
  for (const mode of [cordon, relay]) {
    const adapter = networkMode(field, mode);
    assert.equal(adapter.cooperative, true);
    assert.equal(adapter.teamProgress, false);
    assert.equal(adapter.style, 'modes/cordon-training-hud');
    assert.equal(adapter.pauseRule, trainingAdapter(mode.id).pauseRule);
    assert.equal(typeof await adapter.view(), 'function');
  }
});

test('unsupported scenes, missing playlist entries and mismatched objectives fail before mounting', () => {
  const arena = map('arena', ['tdm', 'hardpoint', 'cordon', 'defusal', 'zombie-coop', 'classic']);
  for (const bad of [
    { ...arena, clientScene: 'unknown' }, { ...arena, sceneSHA256: 'bad' },
    { ...arena, modes: undefined, training: { modes: [tdm] } }, null,
  ]) assert.throws(() => networkMode(bad, tdm), /不支持/);
  for (const mode of [
    { ...hardpoint, clientAdapter: 'teams' }, { ...tdm, clientAdapter: 'hardpoint' },
    { ...tdm, id: 'classic' }, { ...cordon, id: 'zombie-coop' },
    { id: 'defusal', name: '爆破', clientAdapter: 'defusal' }, cordon, undefined,
  ]) assert.throws(() => networkMode(arena, mode), /不支持/);
});

const assets = new URL('../.local/cordon/assets/maps/cordon-field/1/', import.meta.url);
test('online and training stadium views interpolate the same two snapshots on their own clocks',
  { skip: !existsSync(new URL('actors.json', assets)) }, async t => {
    t.mock.method(globalThis, 'fetch', async url =>
      new Response(await readFile(new URL(url.pathname.split('/').pop(), assets))));
    const element = () => Object.assign(new EventTarget(), { append() {}, remove() {}, setAttribute() {} });
    const root = Object.assign(element(), {
      ownerDocument: { createElement: element }, querySelector: () => ({ parentElement: element() }),
    });
    for (const [adapter, lead] of [[networkMode(field, cordon), ONLINE_TIMING.actorLeadSeconds], [trainingAdapter('cordon'), 0]]) {
      const gfx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(70, 1, .05, 200) };
      const create = await adapter.view();
      const view = create({ THREE, gfx, root, policy: { mobile: true }, signal: new AbortController().signal });
      try {
        assert.equal(typeof view.spectator, lead ? 'function' : 'undefined');
        await view.load({ ...field, mapId: field.id });
        for (const x of [0, 1]) view.update(.04, {
          tick: x + 1, phase: 'live', me: { alive: true }, room: { modeId: 'cordon' },
          zombies: [{ id: 1, kind: 0, x, y: 0, z: -4, yaw: 0 }],
        }, {});
        const actor = gfx.scene.getObjectByName('cordon-infected').children[1];
        assert.ok(Math.abs(actor.position.x - lead * 10) < 1e-6);
      } finally { view.dispose(); }
      assert.equal(gfx.scene.children.length, 0);
    }
  });

function squad() {
  const win = new EventTarget(), score = { getAttribute: () => String(score.open) };
  const element = () => Object.assign(new EventTarget(), {
    append(...children) { this.children = children; }, setAttribute() {}, remove() { this.removed = true; },
  });
  const root = Object.assign(element(), {
    dataset: {}, ownerDocument: { defaultView: win, createElement: element }, querySelector: () => score,
  });
  const row = (id, team = 0) => ({ id, team, connected: true, alive: id !== 1, name: '队员' + id });
  const me = row(1), players = [row(2, 1), row(3), row(4)];
  const room = { round: 3, players: [me, ...players].map(p => ({ ...p })) };
  const state = { me, players, room, phase: 'live', coop: { round: 3, self: { spectator: true } } };
  const watch = createCordonSpectator({ root, device: () => state.device });
  const bar = root.children[0];
  function draw(visible = true) {
    const target = watch.select(state);
    watch.show(visible && !!target, state);
    return target?.id;
  }
  return { win, score, root, bar, watch, state, me, players, room, draw };
}

test('spectating waits for confirmed bleed-out and a visible teammate, then stops on revival', () => {
  const { win, root, bar, watch, state, me, room, players, draw } = squad();
  me.alive = true;
  state.coop = { round: 3, self: { down: 0 } };
  assert.equal(draw(), undefined);
  me.alive = false;
  assert.equal(draw(), undefined);
  state.coop = { round: 3, self: { down: 1, interaction: '自救' } };
  state.coopAge = 2;
  assert.equal(draw(), undefined);
  state.coop = { round: 3, self: { down: 0 } };
  assert.equal(draw(false), 3);
  assert.equal(bar.hidden, true);
  assert.equal(draw(), 3);
  assert.equal(root.dataset.spectating, '3');
  room.players[2].connected = false;
  assert.equal(draw(), 4);
  assert.ok(bar.children[2].disabled);
  room.players[2].connected = true;
  room.players[2].team = 1;
  players[2].alive = false;
  assert.equal(draw(), undefined);
  room.players[2].team = 0;
  assert.equal(draw(), 3);
  me.alive = true;
  assert.equal(draw(), undefined);
  assert.ok(bar.hidden);
  assert.equal(root.dataset.spectating, undefined);
  watch.dispose();
  assert.equal(getEventListeners(win, 'keydown').length, 0);
  assert.ok(bar.removed);
});

test('late join cycles living teammates with touch, keyboard and gamepad without changing seats', () => {
  const { win, score, root, bar, watch, state, room, draw } = squad();
  const [back, label, next] = bar.children;
  const arrow = () => win.dispatchEvent(Object.assign(new Event('keydown'), { code: 'ArrowLeft' }));
  state.device = 'touch';
  assert.equal(draw(), 3);
  next.dispatchEvent(new Event('click'));
  assert.equal(draw(), 4);
  assert.match(label.textContent, /队员4.*切换队友/);
  score.open = true;
  back.dispatchEvent(new Event('click'));
  assert.equal(draw(), 4);
  score.open = false;
  root.hidden = true;
  arrow();
  assert.equal(draw(), 4);
  root.hidden = false;
  state.device = 'keyboard';
  arrow();
  assert.equal(draw(), 3);
  state.device = 'gamepad';
  const buttons = [];
  win.navigator = { getGamepads: () => [{ connected: true, mapping: 'standard', buttons }] };
  assert.equal(draw(), 3);
  buttons[5] = { pressed: true };
  draw();
  assert.equal(draw(), 4);
  assert.equal(draw(), 4);
  assert.equal(state.me.id, 1);
  room.round++;
  assert.equal(draw(), undefined);
  assert.ok(bar.hidden);
  watch.reset();
  watch.dispose();
});

test('gun changes are announced at the correct spawn boundary without changing offline menus', () => {
  const arena = map('arena', [tdm.id, hardpoint.id, blitz.id]);
  for (const mode of [tdm, hardpoint, blitz])
    assert.equal(networkMode(arena, mode).gunsmithHint, '下次出生生效 ›');
  for (const mode of [cordon, relay])
    assert.equal(networkMode(field, mode).gunsmithHint, '主枪下局生效 ›');
  assert.equal(trainingAdapter(tdm.id).gunsmithHint, undefined);
});
