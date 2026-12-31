import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostedTrainingReport } from './hosted-training-report.js';
import { showReportNotice } from './round-hud.js';
import { pausePage } from './match-pause-board.js';

function fixture(cooperative = false, classic = false) {
  const reports = [], sounds = [];
  const oldStat = { medals: { HEADSHOT: 45 }, streak: 90, unlocked: [{ w: 'old' }] };
  const oldToasts = [{ w: 'old' }];
  const hud = {
    stat: oldStat, toasts: oldToasts,
    matchStart() { assert.fail('no second intro'); },
    record(data) { reports.push(data); },
  };
  const ctx = { hud, audio: { ui: name => sounds.push(name) },
    player: Object.freeze({ kills: 88 }), match: Object.freeze({ state: 'idle' }) };
  const base = { ar: { kills: 27 } };
  let events;
  const report = createHostedTrainingReport({ ctx, cooperative, classic, renderResult: (hud, data) => hud.record(data),
    bridge: {
      readProfile: () => ({ weapons: base }),
      bindMatchEvents(value) { events = value; return () => { events = null; }; },
    },
  });
  const seats = Array.from({ length: 10 }, (_, i) => ({
    id: i + 1, name: 'bot-' + i, team: i % 2, kills: 0, deaths: 0, score: 0,
  }));
  const room = { type: 'room', room: 'local', round: 1, scoreLimit: 40, scores: [0, 0], phase: 'live', players: seats };
  const [me, ...players] = [seats[1], ...seats.filter(p => p.id !== 2)].map(p => ({
    ...p, name: undefined, alive: true, kills: p.id, score: p.id * 100, deaths: 1,
  }));
  const state = { me, room, players, timeLeft: 173.1, scores: [31, 39], phase: 'live' };
  const send = report.onEvent;
  send({ type: 'welcome', room: 'local', id: 2 });
  send(room);
  function finish(shotStats) {
    send({ type: 'round-end', round: 1, winner: 1, shotStats });
    state.phase = 'over';
    room.phase = 'over';
    room.scores = [31, 40];
    room.winner = 1;
    room.players = seats.map(p => ({ ...p, kills: p.id + 1, deaths: 2, score: 100 * (p.id + 1) }));
  }
  return { get events() { return events; }, reports, sounds, ctx, oldStat, oldToasts, base, report, state, room, send, finish };
}

test('classic equipment and takedown medals do not add a roster seat or a gun kill', () => {
  const { reports, send, state, finish, report } = fixture(false, true);
  send({ type: 'shot', local: true, id: 2, weapon: 'shotgun' });
  for (let i = 0; i < 5; ++i) send({ type: 'k9', killer: 2, action: 'hit' });
  assert.deepEqual(report.project(state).player.stats, { shots: 1, hits: 1, head: 0 });
  send({ type: 'k9', killer: 2, action: 'destroyed', local: true });
  send({ type: 'k9', killer: 1, action: 'destroyed' });
  send({ type: 'k9', killer: 2, action: 'destroyed' });
  const kill = { type: 'kill', killer: 2, victim: 1, weapon: 'k9', kills: 1, range: 1 };
  send(kill);
  send(kill);
  send({ ...kill, weapon: 'ar', kills: 2, range: 8, dive: true });
  finish();
  assert.ok(report.show(state));
  assert.equal(reports[0].match.actors.length, 10);
  assert.deepEqual(reports[0].stat.medals, { 'K9 DESTROYED': 1, 'K9 TAKEDOWN': 1, 'DIVE KILL': 1 });
});

test('pause projects ten live seats on the blue side without mutating the roster or native match', () => {
  const { ctx, state, report, reports } = fixture();
  state.players[0].alive = false;
  const before = structuredClone(state);
  const match = report.project(state);
  assert.equal(match.actors.length, 10);
  assert.equal(match.actors.filter(p => p.team === 0).length, 5);
  assert.equal(match.player, match.actors.find(p => p.isPlayer));
  assert.equal(match.player.team, 0);
  assert.equal(match.player.score, 200);
  assert.equal(match.actors[0].team, 1);
  assert.equal(match.actors[0].name, 'bot-0');
  assert.equal(match.actors[0].alive, false);
  assert.equal(match.actors[0].kills, 1);
  assert.equal(match.time, 173.1);
  assert.equal(match.scoreLimit, 40);
  assert.deepEqual(match.scores, [39, 31]);
  match.player.kills = 100;
  match.scores[0] = 40;
  assert.deepEqual(state, before);
  assert.equal(report.show(state), false);
  assert.equal(reports.length, 0);
  assert.deepEqual(ctx.match, { state: 'idle' });
  assert.deepEqual(ctx.player, { kills: 88 });
  report.dispose();
});

test('training fills an empty pause page with the local team first and no host board', () => {
  const { report, state } = fixture();
  const node = tag => ({
    tag, children: [], append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }, setAttribute() {},
    get firstElementChild() { return this.children[0]; },
  });
  const board = node('div'), strip = node('div'), rule = node('span'), gunsmith = node('em');
  const page = {
    ownerDocument: { createElement: node, createElementNS: (_, tag) => node(tag), querySelector: () => null },
    querySelector: key => ({
      '#p-board-in': board, '#p-score': strip, '#p-score span': strip.children.find(child => child.tag === 'span'),
      '#p-board .sech span:last-child': rule, '[data-act="gunsmith"] em': gunsmith,
    })[key],
    querySelectorAll: key => key === '#p-score b' ? strip.children.filter(child => child.tag === 'b') : [],
  };
  const pause = pausePage({ pages: { pause: page } }, { name: '测试场' }, { name: '训练' },
    { pauseRule: '限时作战', gunsmithHint: '下回合生效' });
  pause.update(report.project(state));
  const [ours, theirs] = board.firstElementChild.children;
  assert.equal(ours.className, 't0');
  assert.equal(ours.children.length, 7);
  assert.equal(theirs.children.length, 7);
  assert.equal(ours.children[6].className, 'rw me');
  assert.equal(ours.children[6].children[1].textContent, '你');
  assert.deepEqual(strip.children.map(node => node.textContent), ['39', '—', '31', '剩余 2:54']);
  assert.equal(rule.textContent, '限时作战');
  assert.equal(gunsmith.textContent, '下回合生效');
  state.timeLeft = -1;
  state.scores = [32, 39];
  pause.update(report.project(state));
  assert.deepEqual(strip.children.map(node => node.textContent), ['39', '—', '32', '剩余 0:00']);
  pause.dispose();
  report.dispose();
});

test('independent results get the final roster, per-discharge accuracy, best life, camos and one existing award', () => {
  const { ctx, report, send, state, reports, oldStat, oldToasts, base, sounds, finish, events } = fixture();
  base.ar.kills++;
  const camo = { w: 'ar', camo: { id: 'topo' } };
  assert.equal(ctx.hud.stat, oldStat);
  assert.equal(ctx.hud.toasts, oldToasts);
  events.unlock(camo);
  events.credit('ar');
  send({ type: 'shot', id: 2, weapon: 'ar' });
  send({ type: 'shot', local: true, id: 2, weapon: 'ar' });
  send({ type: 'damage', weapon: 'frag', attacker: 2, id: 1 });
  send({ type: 'damage', weapon: 'ar', attacker: 1, id: 2 });
  send({ type: 'shot', local: true, id: 2, weapon: 'shotgun' });
  for (const head of [false, true, true]) send({ type: 'damage', weapon: 'shotgun', attacker: 2, id: 1, head });
  const first = { type: 'kill', round: 1, killer: 2, victim: 1, weapon: 'shotgun', kills: 1, head: true };
  send(first);
  send(first);
  send({ ...first, round: 2, kills: 5 });
  send({ ...first, kills: 2, head: false, multikill: true });
  send({ ...first, killer: 1, victim: 2 });
  send({ ...first, kills: 3, weapon: 'melee', head: false });
  assert.deepEqual(report.project(state).player.stats, { shots: 2, hits: 1, head: 1 });
  // Only the shotgun discharged. The earlier predicted rifle shot was refused.
  finish({ shots: 1, hits: 1, head: 1 });
  send({ ...first, kills: 4 });
  const award = { gained: 900, before: { rank: 1 }, after: { rank: 2 } };
  const settlement = { room: 'local', round: 1, award };
  assert.equal(report.show(state, settlement), true);
  assert.equal(report.show(state, settlement), false);
  report.dispose();
  assert.deepEqual(sounds, ['victory']);
  assert.equal(reports.length, 1);
  const result = reports[0];
  assert.equal(result.award, award);
  assert.equal(result.confirmedKills.ar, 1);
  assert.equal(result.outcome, 0);
  assert.deepEqual(result.match.scores, [40, 31]);
  assert.equal(result.match.actors.length, 10);
  assert.equal(result.match.actors[9].score, 1100);
  assert.equal(result.match.player.kills, 3);
  assert.equal(result.match.player.score, 300);
  assert.equal(result.match.player.deaths, 2);
  assert.deepEqual(result.match.player.stats, { shots: 1, hits: 1, head: 1 });
  assert.deepEqual(result.stat, { streak: 2, medals: { HEADSHOT: 1, 'DOUBLE KILL': 1, KNOCKOUT: 1 },
    unlocked: [camo], base: { ar: { kills: 27 } } });
  assert.equal(ctx.hud.stat, oldStat);
  assert.equal(ctx.hud.toasts, oldToasts);
  assert.equal(oldStat.unlocked.length, 1);
  assert.equal(oldToasts.length, 1);
});

test('only the first private worker result for this seat and round supplies final shots', () => {
  for (const cooperative of [false, true]) {
    const { report, send, state, reports, finish } = fixture(cooperative);
    send({ type: 'shot', local: true, id: 2, weapon: 'ar' });
    send({ type: cooperative ? 'zombie-hit' : 'damage', attacker: 2, id: 3, weapon: 'ar', head: true });
    assert.deepEqual(report.project(state).player.stats, { shots: 1, hits: 1, head: 1 });
    const end = { type: 'round-end', room: 'local', round: 1, progressRound: 1, id: 2, winner: 1 };
    const other = { shots: 99, hits: 1, head: 0 };
    for (const patch of [{ local: true }, { room: 'other' }, { round: 2 }, { round: undefined },
      { progressRound: 2 }, { id: 3 }]) send({ ...end, shotStats: other, ...patch });
    const shotStats = { shots: 0, hits: 0, head: 0 };
    send({ ...end, shotStats });
    shotStats.shots = 50;
    finish(other);
    assert.ok(report.show(state));
    assert.deepEqual(reports[0].match.player.stats, { shots: 0, hits: 0, head: 0 });
    assert.ok(reports[0].match.actors.every(actor => actor.isPlayer || !actor.stats));
  }
});

test('missing or invalid worker results never fall back to predicted shots or a misleading zero percent', () => {
  for (const cooperative of [false, true]) for (const scenario of [
    'legacy', 'invalid', 'timeout', 'account', 'bot', 'disconnected', 'team', 'round',
  ]) {
    const { ctx, send, state, room, report, reports, finish } = fixture(cooperative);
    const accuracy = { textContent: '0%' }, count = { textContent: '0' };
    ctx.hud.menus = { pages: { end: { querySelector: selector => ({
      '.e-stats > div:nth-child(5) b': accuracy, '.e-stats > div:nth-child(8) b': count,
    })[selector] } } };
    send({ type: 'shot', local: true, id: 2, weapon: 'ar' });
    const stats = { shots: 3, hits: 2, head: 1 };
    finish(scenario === 'legacy' ? undefined : scenario === 'invalid' ? { ...stats, hits: 4 } : stats);
    if (scenario === 'timeout') room.phase = 'live';
    if (scenario === 'bot') room.players[1].bot = true;
    if (scenario === 'disconnected') room.players[1].connected = false;
    if (scenario === 'team') room.players[1].team = 0;
    if (scenario === 'round') room.progressRound = 2;
    room.shotStats = state.shotStats = stats;
    assert.ok(report.show(state, undefined, scenario === 'account'));
    assert.equal(reports[0].match.player.stats, undefined, scenario);
    assert.deepEqual([accuracy.textContent, count.textContent], ['—', '—'], scenario);
  }
});

test('early disposal and failed display both release the observer without changing HUD ownership', () => {
  const f = fixture();
  f.report.dispose();
  f.send({ type: 'welcome', room: 'other', id: 1 });
  f.finish();
  assert.equal(f.report.show(f.state), false);
  assert.equal(f.ctx.hud.stat, f.oldStat);
  assert.equal(f.ctx.hud.toasts, f.oldToasts);
  assert.deepEqual(f.reports, []);

  const failed = fixture();
  failed.finish();
  assert.equal(f.events, null);
  failed.ctx.hud.record = () => { throw Error('cannot render'); };
  assert.throws(() => failed.report.show(failed.state), /cannot render/);
  assert.equal(failed.events, null);
  assert.equal(failed.ctx.hud.stat, failed.oldStat);
  assert.equal(failed.ctx.hud.toasts, failed.oldToasts);
});

test('a timeout uses the last live snapshot and a stale settlement cannot grant XP', () => {
  const { report, state, reports, sounds } = fixture();
  state.phase = 'over';
  state.winner = 0;
  report.show(state, { room: 'previous', round: 1, award: { gained: 5000 } });
  assert.deepEqual(sounds, ['defeat']);
  assert.deepEqual(reports[0].match.scores, [39, 31]);
  assert.equal(reports[0].outcome, 1);
  assert.equal(reports[0].award, undefined);
  const draw = fixture();
  draw.finish();
  draw.room.winner = -1;
  draw.report.show(draw.state);
  assert.equal(draw.reports[0].outcome, -1);
  assert.equal(draw.reports[0].award, undefined);
});

test('an account switch and an incomplete roster have different result notices with no XP or unlocks', () => {
  for (const change of [true, false]) {
    const { ctx, report, state, reports, finish } = fixture();
    let notice;
    const ownerDocument = { createElement: () => ({ append(title, value) { this.value = value; } }) };
    ctx.hud.menus = { pages: { end: { querySelector: () => ({ ownerDocument, replaceChildren(node) { notice = node; } }) } } };
    finish();
    assert.equal(report.show(state, undefined, change), true);
    assert.match(notice.value, change ? /切换了账号/ : /尚未收到完整结算/);
    assert.equal(reports[0].award, undefined);
    assert.equal(reports[0].stat.base, null);
    assert.deepEqual(reports[0].stat.unlocked, []);
  }
});

test('a solo squad shows points in pause and the confirmed best chain at the end, without awards', () => {
  const { state, room, finish, report, reports } = fixture(true);
  room.modeId = 'cordon';
  room.players = [room.players[1]];
  state.me.team = 0;
  state.me.score = 150;
  state.me.kills = 1;
  state.scores = [1, 0];
  state.coop = { self: { chain: 1 } };
  const paused = report.project(state);
  assert.deepEqual(paused.scores, [150, 0]);
  assert.equal(paused.player.streak, 1);
  assert.equal(paused.player.score, 150);
  finish();
  room.players = [{ ...room.players[1], team: 0, score: 325, kills: 2 }];
  room.scores = [2, 0];
  room.modeState = { personal: { 2: { bestChain: 2 } } };
  report.show(state, { room: 'local', round: 1, award: { gained: 999 } });
  assert.equal(reports[0].stat.streak, 2);
  assert.equal(reports[0].match.player.streak, 2);
  assert.deepEqual(reports[0].match.scores, [325, 0]);
  assert.equal(reports[0].award, undefined);
});

test('objective points stay on the performance board and only earned points enter the XP calculation', () => {
  for (const [winner, earned, bonus] of [[1, 100, 600], [0, 100, 250], [-1, 0, 250]]) {
    const { ctx, report, state, reports, finish, room } = fixture();
    const fields = {};
    ctx.hud.menus = { pages: { end: { querySelector: selector => fields[selector] ??= {} } } };
    finish();
    room.winner = winner;
    room.players.find(p => p.id === state.me.id).score = 300 + earned;
    report.show(state, { room: 'local', round: 1, score: earned, award: { gained: earned + bonus } });
    assert.equal(reports[0].match.player.score, 300 + earned);
    assert.equal(fields['.e-xp + .e-xpl span:first-child'].textContent, '计入成长的得分 +' + earned);
    assert.equal(fields['.e-xp + .e-xpl span:last-child'].textContent, (winner === 1 ? '胜利奖励 +' : '完赛奖励 +') + bonus);
  }
});

test('a report can replace a missing award notice with an account notice without piling up banners', () => {
  const notes = [];
  const doc = { createElement: () => ({
    append(title, message) { this.message = message; },
    replaceWith(note) { notes[notes.indexOf(this)] = note; },
  }) };
  const growth = { ownerDocument: doc, querySelector: () => notes[0], replaceChildren(note) { notes.splice(0, notes.length, note); } };
  const page = { querySelector: key => key === '.e-cols > .e-col' ? growth : null };
  const menus = { pages: { end: page }, endT: 1.3 };
  showReportNotice(page, false, menus);
  assert.equal(menus.endT, -1);
  assert.match(notes[0].message, /尚未收到/);
  for (let i = 0; i < 2; i++) showReportNotice(page, true, menus);
  assert.equal(notes.length, 1);
  assert.match(notes[0].message, /切换了账号/);
});
