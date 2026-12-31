import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineLobby } from './online-lobby.js';
import { OnlineGame } from './online-game.js';
import { createNetworkReport } from './network-report.js';

// Keep the directory and catalog inactive while rendering a room or pause board.
function fixture(t, engine) {
  const node = () => ({
    dataset: {}, children: [], options: [], setAttribute() {}, addEventListener() {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    get firstElementChild() { return this.children[0]; },
    querySelector(selector) { return this[selector] ??= node(); },
    querySelectorAll() { return []; },
  });
  const elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) elements.set(id, node());
    return elements.get(id);
  };
  const document = { createElement: node, createElementNS: node, createDocumentFragment: node,
    getElementById, querySelector: () => null, documentElement: node(), addEventListener() {} };
  for (const [key, value] of Object.entries({ document, location: { href: 'http://127.0.0.1/' } })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const scores = [node(), node()], time = node(), board = node();
  const pause = {
    ownerDocument: document,
    querySelector: key => key === '#p-board-in' ? board : key === '#p-score span' ? time : null,
    querySelectorAll: key => key === '#p-score b' ? scores : [],
  };
  const menus = {
    _page: node, pages: { pause }, page: 'pause',
    _refreshPause: t.mock.fn(),
  };
  const session = { engine, busy: false, recovering: false, inMatch: false };
  const lobby = createOnlineLobby({
    menus, session, ctx: { settings: { difficulty: 'normal' } }, router: { onVisibilityChange() {} }, authorizing: () => false, net: { id: 5, metrics: {} },
  });
  const runtime = { ctx: { hud: { menus } } };
  return { lobby, runtime, menus, scores, time, board, session, getElementById };
}

test('room instructions follow the host action after a match and never ask a guest to start', t => {
  const { lobby, session, getElementById } = fixture(t, {});
  const me = { id: 5, team: 0, name: '房主', kills: 1, deaths: 0 };
  session.current = me;
  session.room = { modeAdapter: 'teams', host: me.id, players: [me], difficulty: 'normal', scores: [40, 0], winner: 0 };
  const next = getElementById('online-next'), status = getElementById('online-status');
  for (const [phase, label] of [['lobby', '开始对局'], ['over', '再来一局']]) {
    session.room.phase = phase;
    lobby.render();
    assert.equal(next.hidden, false);
    assert.equal(next.querySelector('b').textContent, label);
    assert.ok(status.textContent.includes(label));
  }
  session.room.host = 8;
  lobby.render();
  assert.equal(next.hidden, true);
  assert.match(status.textContent, /^等待房主开始对局/);
});

test('switching teams respects reserved seats, replaceable bots and either side of a host transfer', t => {
  const { lobby, session, getElementById } = fixture(t, {});
  const me = session.current = { id: 5, team: 0, name: '本机', connected: true, kills: 1, deaths: 2 };
  const other = { id: 6, team: 1, name: '队友', connected: true, kills: 3, deaths: 4 };
  const reserved = { id: 7, team: 1, name: '掉线', connected: false, kills: 0, deaths: 0 };
  const room = session.room = { modeAdapter: 'teams', phase: 'lobby', host: me.id, teamSize: 2,
    scores: [0, 0], players: [me, other, reserved] };
  const a = getElementById('online-team-a'), b = getElementById('online-team-b');
  const next = getElementById('online-next');
  const legend = lobby.page.querySelector('#online-roster .sech span:last-child');
  function check(left, right) {
    session.canStart = room.host === me.id && !session.inMatch;
    lobby.render();
    assert.deepEqual([a.hidden, a.textContent, a.disabled], [false, ...left]);
    assert.deepEqual([b.hidden, b.textContent, b.disabled], [false, ...right]);
  }
  check(['已在先锋', true], ['余烬已满', true]);
  assert.equal(b.title, '该队伍的真人席位已满');
  assert.equal(legend.textContent, '真人优先 · 自动补位');
  assert.equal(next.hidden, false);
  reserved.bot = true;
  check(['已在先锋', true], ['加入余烬', false]);
  assert.equal(b.title, '');
  room.host = other.id;
  check(['已在先锋', true], ['加入余烬', false]);
  assert.equal(next.hidden, true);
  me.team = 1;
  reserved.team = 0;
  check(['加入先锋', false], ['已在余烬', true]);
  for (const lock of ['busy', 'recovering']) {
    session[lock] = true;
    check(['加入先锋', true], ['已在余烬', true]);
    session[lock] = false;
  }
  for (const phase of ['countdown', 'live']) {
    session.inMatch = true;
    room.phase = phase;
    check(['加入先锋', true], ['已在余烬', true]);
    assert.equal(a.title, '对局中不能换队');
    assert.equal(legend.textContent, '击杀 / 死亡');
  }
  session.inMatch = false;
  room.phase = 'over';
  check(['加入先锋', false], ['已在余烬', true]);
  assert.equal(a.title, '');
  assert.equal(b.title, '当前队伍');
  assert.equal(legend.textContent, '击杀 / 死亡');
  room.host = me.id;
  room.players.push({ ...other, id: 8, team: 0 });
  reserved.bot = false;
  check(['先锋已满', true], ['已在余烬', true]);
  assert.equal(next.hidden, false);
  room.phase = 'lobby';
  check(['先锋已满', true], ['已在余烬', true]);
  assert.equal(legend.textContent, '真人优先 · 自动补位');
});

test('defusal intermission keeps teams locked until the match is finished', t => {
  const { lobby, session, getElementById } = fixture(t, {});
  const me = session.current = { id: 5, team: 0, name: '本机', connected: true, kills: 0, deaths: 0 };
  const room = session.room = { phase: 'over', host: me.id, teamSize: 5, modeAdapter: 'defusal',
    modeState: { matchFinished: false }, scores: [1, 0], players: [me] };
  session.canStart = true;
  const a = getElementById('online-team-a'), b = getElementById('online-team-b');
  const next = getElementById('online-next');
  lobby.render();
  assert.equal(a.textContent, '已在进攻方');
  assert.equal(b.textContent, '加入防守方');
  assert.deepEqual([a.disabled, b.disabled, next.hidden, next.disabled], [true, true, true, true]);
  assert.equal(getElementById('online-result').hidden, true);
  assert.match(getElementById('online-status').textContent, /下一回合自动开始/);
  room.modeState.matchFinished = true;
  lobby.render();
  assert.deepEqual([a.disabled, b.disabled, next.hidden, next.disabled], [true, false, false, false]);
  assert.equal(getElementById('online-result').hidden, false);
});

test('the lobby keeps seats between snapshots and clears the previous roster when leaving', t => {
  const { lobby, session, getElementById } = fixture(t, {});
  const me = { id: 5, name: '本机', team: 0, connected: true };
  const bot = { id: 7, name: '回声', team: 1, bot: true };
  session.current = me;
  const room = session.room = { modeAdapter: 'teams', teamSize: 5, phase: 'lobby', host: 5, players: [me, bot] };
  lobby.render();
  const table = getElementById('online-teams');
  const [a, b] = table.children;
  const first = a.children[1], second = b.children[1];
  assert.equal(first.children[1].children[0].textContent, '本机（你）');
  assert.equal(first.children[1].children[1].textContent, '房主');
  assert.equal(second.children[2].textContent, '人机 · 就绪');
  room.players[1] = { id: 8, name: '<玩家>', team: 1, connected: true };
  room.host = 8;
  lobby.render();
  assert.equal(table.children[1], b);
  assert.equal(b.children[1], second);
  assert.equal(first.children[1].children[1].textContent, '真人干员');
  assert.doesNotMatch(first.className, /room-host/);
  assert.equal(second.children[1].children[0].textContent, '<玩家>');
  assert.equal(second.children[1].children[1].textContent, '房主');
  assert.equal(second.children[2].textContent, '在线');
  me.team = 1;
  lobby.render();
  assert.equal(a.children.length, 1);
  assert.equal(b.children.length, 3);
  assert.match(b.children[1].className, / me/);
  room.phase = 'over';
  room.scores = [0, 40];
  Object.assign(me, { kills: 3, deaths: 1 });
  lobby.render();
  assert.equal(b.children[0].children[1].textContent, '40');
  assert.equal(b.children[1].children[2].textContent, '3 / 1');
  room.modeAdapter = 'zombies';
  room.phase = 'lobby';
  me.team = 0;
  room.players = [me];
  lobby.render();
  assert.equal(table.children.length, 1);
  assert.equal(table.children[0].children.length, 2);
  const legend = lobby.page.querySelector('#online-roster .sech span:last-child');
  assert.equal(legend.textContent, '最多四人合作');
  room.phase = 'over';
  lobby.render();
  assert.equal(legend.textContent, '击杀 / 死亡');
  for (const id of ['online-team-a', 'online-team-b']) {
    assert.equal(getElementById(id).hidden, true);
    assert.equal(getElementById(id).disabled, true);
  }
  session.current = null;
  session.room = null;
  lobby.render();
  assert.deepEqual(table.children, []);
});

test('periodic pause refresh reads the live online round and never restores the native training board', t => {
  const engine = Object.create(OnlineGame.prototype);
  const { lobby, runtime, menus, scores, time, board } = fixture(t, engine);
  const report = createNetworkReport({ runtime, adapter: {}, map: { name: '测试场' }, mode: { name: '团队死斗' } });
  t.after(report.dispose);
  const players = [
    { id: 5, team: 1, name: '我', score: 100, kills: 1, deaths: 0 },
    { id: 8, team: 0, name: '对手', score: 0, kills: 0, deaths: 1 },
  ];
  const room = { type: 'room', room: 'A', round: 2, phase: 'live', players, scores: [0, 1], scoreLimit: 40 };
  report.event({ type: 'welcome', room: room.room, id: 5 });
  report.event(room);
  const state = { room, phase: 'live', me: players[0], players: [players[1]], scores: room.scores, timeLeft: 90 };
  engine.round = { report, match: { state } };
  report.pause(state);
  const columns = board.firstElementChild.children;
  const totals = () => columns.map(column => column.firstElementChild.children.at(-1).textContent);
  const opponent = columns[0].children[2];
  assert.deepEqual(totals(), ['0', '1']);
  assert.equal(opponent.children[1].textContent, '对手');
  assert.equal(opponent.children[2].textContent, '0');
  state.scores = [1, 1];
  state.timeLeft = 88;
  state.players = [{ ...players[1], kills: 1, score: 100 }];
  lobby.refreshRoster();
  assert.deepEqual(totals(), ['1', '1']);
  assert.equal(opponent.children[2].textContent, '100');
  assert.deepEqual(scores.map(el => el.textContent), ['1', '1']);
  assert.equal(time.textContent, '剩余 1:28');
  menus.page = 'end';
  state.timeLeft = 60;
  lobby.refreshRoster();
  menus.page = 'pause';
  engine.round = null;
  lobby.refreshRoster();
  assert.equal(time.textContent, '剩余 1:28');
  assert.equal(menus._refreshPause.mock.callCount(), 0);
});

test('native online matches keep the original pause refresh', t => {
  const { lobby, menus } = fixture(t, {});
  lobby.refreshRoster();
  menus.page = 'settings';
  lobby.refreshRoster();
  assert.equal(menus._refreshPause.mock.callCount(), 1);
});
