import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareTeamHud, teamLobby } from './modes/teams.js';
import { describeHardpointState, prepareHardpointHud } from './modes/hardpoint.js';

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

test('hardpoint state presentation distinguishes neutral, ally, enemy, contested and 10s preview', () => {
  const base = { hillIndex: 2, hillName: '客机机舱', hillPos: { X: -24, Y: 3.15, Z: 20 }, remaining: 42.4, owner: -1, contested: false, counts: [0, 0], nextIndex: 3, nextName: '汉堡快餐区', nextReady: false };
  const neutral = describeHardpointState(base, 0);
  assert.equal(neutral.badge, 'P3');
  assert.equal(neutral.tone, 'neutral');
  assert.equal(neutral.timer, '0:43');
  assert.equal(neutral.nextText, '');

  const ally = describeHardpointState({ ...base, owner: 0, counts: [2, 0] }, 0);
  assert.equal(ally.tone, 'ally');
  assert.equal(ally.status, '我方占领 +1/s');

  const enemy = describeHardpointState({ ...base, owner: 1, counts: [0, 1] }, 0);
  assert.equal(enemy.tone, 'enemy');
  assert.equal(enemy.status, '敌方占领');

  const contested = describeHardpointState({ ...base, contested: true, counts: [2, 1], remaining: 8.5, nextReady: true }, 0);
  assert.equal(contested.tone, 'contested');
  assert.equal(contested.status, '争夺中 2v1');
  assert.match(contested.nextText, /P4.*汉堡快餐区/);

  // Ensure prepareHardpointHud restores modeFrame and team HUD cleanly even without DOM
  const hud = { matchStart: () => {}, board: () => {}, e: { intro: { querySelector: () => ({}) }, board: { querySelector: () => ({}) } } };
  const prevFrame = () => {};
  const engine = { ctx: { hud }, modeFrame: prevFrame, room: { modeId: 'hardpoint', modeState: base } };
  const cleanup = prepareHardpointHud({ engine, room: { mapId: 'terminal', mapName: '国际航站楼', modeId: 'hardpoint', modeName: '热点争夺', scoreLimit: 180 } });
  assert.notEqual(engine.modeFrame, prevFrame);
  cleanup();
  assert.equal(engine.modeFrame, prevFrame);
});

test('native training labels follow map rotation without replacing its result screen', () => {
  const title = { textContent: '团队死斗 · 暮色酒店' };
  const pause = {querySelector: key => key === '.kicker' ? title : null};
  const buildEnd = () => {};
  const hud = {menus:{pages:{pause},buildEnd},board(){},matchStart(){}};
  for (const mapName of ['核弹小镇','装卸货场','暮色酒店']) {
    const release = prepareTeamHud({engine:{ctx:{hud}}, room:{mapName,modeName:'团队死斗',scoreLimit:40}}, {nativeTraining:true});
    assert.equal(title.textContent,'团队死斗 · '+mapName);
    assert.equal(hud.menus.buildEnd,buildEnd);
    release();
    assert.equal(title.textContent,'团队死斗 · 暮色酒店');
  }
});
