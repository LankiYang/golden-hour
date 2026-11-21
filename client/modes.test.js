import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareTeamHud, teamLobby } from './modes/teams.js';

test('team presentation uses room rules on every map and restores the training HUD', () => {
  for (const mapId of ['hotel', 'sublevel-07', 'future-map']) {
    const nodes = Object.fromEntries(['.i-map', '.i-mode', '.i-sub', '.bd-h span'].map(k => [k, {}]));
    const element = { querySelector: key => nodes[key] };
    const start = () => {}, board = () => {};
    const pauseHeading = { textContent: '酒店训练' }, pauseRule = { textContent: '先到 40 分' }, endHeading = {}, performanceTeam = {};
    const buildEnd = () => { endHeading.textContent = '酒店训练'; };
    const menus = { buildEnd, pages: {
      pause: { querySelector: key => key === '.kicker' ? pauseHeading : pauseRule },
      end: { querySelector: key => key === '.e-k' ? endHeading : key === '.e-cols > .e-col:nth-child(2) > .sech span:last-child' ? performanceTeam : null },
    } };
    const hud = { matchStart: start, board, menus, e: { intro: element, board: element } };
    const cleanup = prepareTeamHud({ engine: { ctx: { hud } }, room: { mapId, mapName: mapId, modeId: 'future-team', modeName: '未来团队玩法', scoreLimit: 75 } });
    hud.matchStart(); hud.board();
    assert.equal(nodes['.i-map'].textContent, mapId);
    assert.equal(nodes['.i-mode'].textContent, '未来团队玩法');
    assert.equal(nodes['.i-sub'].textContent, '先到 75 分');
    assert.equal(nodes['.bd-h span'].textContent, `未来团队玩法 · ${mapId}`);
    menus.buildEnd(null, { player: { team: 1 } });
    assert.equal(pauseHeading.textContent, `未来团队玩法 · ${mapId}`);
    assert.equal(endHeading.textContent, `未来团队玩法 · ${mapId}`);
    assert.equal(pauseRule.textContent, '先到 75 分');
    assert.equal(performanceTeam.textContent, '余烬');
    cleanup(); assert.equal(hud.matchStart, start); assert.equal(hud.board, board);
    assert.equal(menus.buildEnd, buildEnd);
    assert.equal(pauseHeading.textContent, '酒店训练');
    assert.equal(pauseRule.textContent, '先到 40 分');
  }
  assert.equal(teamLobby({ capacity: 6, teamCount: 1, teamSize: 6 }).length, 1);
  assert.deepEqual(teamLobby({ capacity: 8, teamCount: 2, teamSize: 4 }).map(t => t.capacity), [4, 4]);
});
