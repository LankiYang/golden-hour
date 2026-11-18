import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareTeamHud, teamLobby } from './modes/teams.js';

test('team presentation uses room rules on every map and restores the training HUD', () => {
  for (const mapId of ['hotel', 'sublevel-07', 'future-map']) {
    const nodes = Object.fromEntries(['.i-map', '.i-mode', '.i-sub', '.bd-h span'].map(k => [k, {}]));
    const element = { querySelector: key => nodes[key] };
    const start = () => {}, board = () => {};
    const hud = { matchStart: start, board, e: { intro: element, board: element } };
    const cleanup = prepareTeamHud({ engine: { ctx: { hud } }, room: { mapId, mapName: mapId, modeId: 'future-team', modeName: '未来团队玩法', scoreLimit: 75 } });
    hud.matchStart(); hud.board();
    assert.equal(nodes['.i-map'].textContent, mapId);
    assert.equal(nodes['.i-mode'].textContent, '未来团队玩法');
    assert.equal(nodes['.i-sub'].textContent, '先到 75 分');
    assert.equal(nodes['.bd-h span'].textContent, `未来团队玩法 · ${mapId}`);
    cleanup(); assert.equal(hud.matchStart, start); assert.equal(hud.board, board);
  }
  assert.equal(teamLobby({ capacity: 6, teamCount: 1, teamSize: 6 }).length, 1);
  assert.deepEqual(teamLobby({ capacity: 8, teamCount: 2, teamSize: 4 }).map(t => t.capacity), [4, 4]);
});
