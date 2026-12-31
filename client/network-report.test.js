import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNetworkReport } from './network-report.js';
import { OnlineKills } from './online-kills.js';

function reportDocument(body) {
  const doc = {
    body, querySelector: () => null, createElementNS: (ns, tag) => doc.createElement(tag),
    createElement(tag) {
      return {
        ownerDocument: doc, tag, children: [], textContent: '', className: '', attrs: {},
        set innerHTML(value) { assert.fail('a player name cannot be markup'); },
        get firstElementChild() { return this.children[0]; },
        setAttribute(key, value) { this.attrs[key] = value; },
        append(...items) {
          for (const item of items) if (typeof item === 'object') item.parentNode = this;
          this.children.push(...items);
        },
        replaceChildren(...items) { this.children.length = 0; this.append(...items); },
        remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); },
        cloneNode(deep) {
          const copy = doc.createElement(tag);
          copy.className = this.className;
          copy.attrs = { ...this.attrs };
          if (deep) copy.append(...this.children.map(node => node.cloneNode(true)));
          return copy;
        },
      };
    },
  };
  return doc;
}

const cells = row => row.children.map(node => node.textContent);

function fixture({ cooperative = false, team = 1 } = {}) {
  const results = [], sounds = [], notices = [], listeners = new Set();
  const body = { dataset: {} };
  const ownerDocument = reportDocument(body);
  const node = textContent => ({ textContent, querySelector: () => null });
  const board = ownerDocument.createElement('div'), strip = ownerDocument.createElement('div');
  const scores = [node(''), node('')], clock = node('');
  const badges = [0, 1].map(team => {
    const badge = ownerDocument.createElement('svg');
    badge.className = 'emblem t' + team;
    const path = ownerDocument.createElement('path');
    path.setAttribute('d', 'badge-' + team);
    badge.append(path);
    return badge;
  });
  strip.append(badges[0], scores[0], node('—'), scores[1], badges[1], clock);
  const fields = {
    '.kicker': node('原地图'), '#p-board .sech span:last-child': node('原规则'),
    '[data-act="gunsmith"] em': node('原提示'), '#p-board-in': board, '#p-score': strip, '#p-score span': clock,
    '#p-score .emblem.t0': badges[0], '#p-score .emblem.t1': badges[1],
    '.e-k': node(''), '.e-stats > div:nth-child(5) b': node('0%'),
    '.e-stats > div:nth-child(8) b': node('—'),
    '.e-cols > .e-col:nth-child(2) > .sech span:last-child': node(''),
    '.e-xp + .e-xpl span:first-child': node(''), '.e-xp + .e-xpl span:last-child': node(''),
    '.e-cols > .e-col': { ownerDocument, replaceChildren(note) { notices.splice(0, notices.length, note.children[1]); } },
    '.e-rule': { after(item) { fields.summary = item; } },
  };
  const page = { ownerDocument, querySelector: key => fields[key], querySelectorAll: key => key === '#p-score b' ? scores : [] };
  const menus = { page: 'pause', pages: { pause: page, end: page } };
  const router = { onVisibilityChange(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const oldStat = { streak: 98 }, oldToasts = [];
  const hud = {
    menus, stat: oldStat, toasts: oldToasts,
    record({ outcome, match, award, stat }) {
      results.push({ outcome, match, award, stat });
      const stats = match.player.stats;
      if (stats) {
        fields['.e-stats > div:nth-child(5) b'].textContent = stats.shots ? Math.round(100 * stats.hits / stats.shots) + '%' : '0%';
        fields['.e-stats > div:nth-child(8) b'].textContent = String(stats.shots);
      }
    },
    matchStart() { assert.fail('cannot launch a native round'); },
  };
  const runtime = { ctx: { hud, audio: { ui: sound => sounds.push(sound) },
    match: Object.freeze({ state: 'idle' }), player: Object.freeze({ kills: 55 }) } };
  const account = Object.assign(new EventTarget(), { state: { status: 'ready' }, identityKey: 'a' });
  const switchTo = key => { account.identityKey = key; account.dispatchEvent(new Event('change')); };
  let events;
  const bridge = { readProfile: () => ({ weapons: { ar: { kills: 15 } } }),
    bindMatchEvents(value) { events = value; return () => { if (events === value) events = null; }; },
    finish() { assert.fail('the report cannot award XP'); }, kill() { assert.fail('the report cannot save kills'); } };
  const mode = cooperative ? { id: 'cordon', name: '无尽尸潮' } : { id: 'hardpoint', name: '热点争夺' };
  const map = { id: 'test', name: '测试场' };
  const createReport = changedAccount => createNetworkReport({
    runtime, bridge, account, map, mode, adapter: { cooperative }, router, changedAccount,
    renderResult: (hud, data) => hud.record(data),
  });
  const report = createReport();
  const welcome = { type: 'welcome', room: 'A', id: 7, modeId: mode.id, mapId: map.id };
  const players = [
    { id: 7, team, name: '我', kills: 5, deaths: 2, score: 520 },
    { id: 2, team: cooperative ? team : 1 - team, name: '另一个人', kills: 3, deaths: 0, score: 310 },
  ];
  const room = { type: 'room', room: 'A', round: 4, phase: 'live', scores: [20, 15], scoreLimit: 100, players,
    mapId: map.id, mapName: map.name, modeId: mode.id, modeName: mode.name };
  const state = { room, phase: 'live', timeLeft: 105.3, scores: [22, 24],
    me: { ...players[0], alive: true, kills: 6, score: 630 },
    players: [{ ...players[1], name: undefined, score: 350, alive: false }] };
  const over = { ...room, phase: 'over', winner: 1, scores: [39, 100],
    players: [{ ...players[0], kills: 10, deaths: 3, score: 1150 }, players[1]] };
  const settlement = { room: 'A', round: 4, won: team === 1, score: 200, award: { gained: 350 } };
  const send = report.event;
  return { board, results, fields, scores, body, listeners, notices, oldStat, oldToasts, sounds, hud,
    report, createReport, room, state, send, welcome, over, switchTo, account, settlement, get events() { return events; } };
}

test('the pause board retains server team IDs, supports late join and refreshes when returning from settings', () => {
  const f = fixture();
  const { report, send, body, fields, state, board, listeners } = f;
  send(f.welcome);
  send(f.room); // Joined a live round without round-start.
  assert.equal(report.pause({ ...state, me: { ...state.me, id: 2 } }), false);
  assert.equal(report.pause({ ...state, room: { ...state.room, round: 3 } }), false);
  assert.equal(report.pause(state), true);
  assert.equal(board.children.length, 1);
  const table = board.firstElementChild;
  assert.equal(table.className, 'tbl');
  assert.deepEqual(table.children.map(node => node.className), ['t0', 't1']);
  const [other, mine] = table.children;
  for (const [team, column] of table.children.entries()) {
    const [heading, header, player] = column.children;
    assert.equal(heading.className, 'th');
    const [badge, label, score] = heading.children;
    assert.equal(badge.className, 'emblem t' + team);
    assert.notEqual(badge, fields['#p-score .emblem.t' + team]);
    assert.equal(badge.children[0].attrs.d, 'badge-' + team);
    assert.equal(label.textContent, team ? '余烬' : '先锋');
    assert.equal(score.textContent, team ? '24' : '22');
    assert.equal(header.className, 'rw hd');
    assert.deepEqual(cells(header), ['#', '干员', '得分', 'K', 'D', 'K/D']);
    assert.equal(header.children[2].className, 'srt');
    assert.equal(header.children[2].firstElementChild.attrs.class, 'ic');
    assert.equal(player.children[2].className, 'sc');
  }
  assert.equal(other.children[2].className, 'rw');
  assert.equal(mine.children[2].className, 'rw me');
  assert.deepEqual(cells(other.children[2]), ['1', '另一个人', '350', '3', '0', '3.00']);
  assert.deepEqual(cells(mine.children[2]), ['1', '你', '630', '6', '2', '3.00']);
  assert.equal(body.dataset.teamView, '1');
  assert.equal(fields['.kicker'].textContent, '热点争夺 · 测试场');
  assert.equal(fields['#p-board .sech span:last-child'].textContent, '先到 100 分');
  assert.equal(fields['[data-act="gunsmith"] em'].textContent, '下局生效 ›');
  assert.equal(fields['#p-score span'].textContent, '剩余 1:46');
  f.hud.menus.page = 'settings';
  state.scores = [23, 25];
  for (const refresh of listeners) refresh();
  assert.deepEqual(f.scores.map(el => el.textContent), ['22', '24']);
  f.hud.menus.page = 'pause';
  board.replaceChildren({ className: 'old' });
  for (const refresh of listeners) refresh();
  assert.equal(board.firstElementChild, table);
  assert.equal(mine.firstElementChild.children[2].textContent, '25');
  assert.deepEqual(f.scores.map(el => el.textContent), ['23', '25']);
  mine.children[2].children[3].textContent = '99';
  assert.equal(state.me.kills, 6);
  report.dispose();
  assert.equal(fields['.kicker'].textContent, '原地图');
  assert.equal(fields['[data-act="gunsmith"] em'].textContent, '原提示');
  assert.equal(body.dataset.teamView, undefined);
  assert.equal(listeners.size, 0);
  assert.equal(f.hud.stat, f.oldStat);
  assert.equal(f.hud.toasts, f.oldToasts);
  assert.equal(report.pause(state), false);
});

test('the pause roster displays names as text, ranks by score then kills and moves the highlight on refresh', () => {
  const f = fixture();
  const name = '<b>队友 & "空格"</b>';
  const peers = [
    { id: 10, team: 1, name, score: 710, kills: 3, deaths: 2 },
    { id: 11, team: 1, name: '击杀领先', score: 630, kills: 7, deaths: 3 },
    { id: 12, team: 1, name: '同分同击杀', score: 630, kills: 6, deaths: 1 },
  ];
  f.room.players.push(...peers);
  f.send(f.welcome);
  f.send(f.room);
  f.report.pause(f.state);
  const mine = f.board.firstElementChild.children[1];
  const names = () => mine.children.slice(2).map(row => row.children[1].textContent);
  assert.deepEqual(names(), [name, '击杀领先', '你', '同分同击杀']);
  assert.deepEqual(mine.children[2].children[1].children, []);
  assert.equal(mine.children[3].children[5].textContent, '2.33');
  assert.equal(mine.children[4].className, 'rw me');
  f.state.me.score = 820;
  f.send({ ...f.room, players: f.room.players.slice(0, -1) });
  f.report.pause(f.state);
  assert.deepEqual(names(), ['你', name, '击杀领先']);
  assert.deepEqual(mine.children.slice(2).map(row => row.className), ['rw me', 'rw', 'rw']);
  assert.deepEqual(cells(mine.children[2]), ['1', '你', '820', '6', '2', '3.00']);
  assert.deepEqual(f.room.players.map(seat => seat.id), [7, 2, 10, 11, 12]);
  f.report.dispose();
});

test('reliable kills and a single existing award survive same-seat resume, excluding the bot baseline', () => {
  const f = fixture();
  const { report, state, welcome, room, over, account, hud } = f;
  const credits = [], tracker = new OnlineKills(account);
  account.record = (channel, amount) => credits.push([channel, amount]);
  account.flush = () => credits.push('flush');
  tracker.progression = {
    kill() {},
    finish(score, won) { credits.push([score, won]); return f.settlement.award; },
  };
  function wire(e) {
    report.event(e);
    return tracker.event(e, welcome.id);
  }
  wire(welcome);
  wire(room);
  const kill = { type: 'kill', round: 4, killer: 7, victim: 2, kills: 6, head: true, weapon: 'ar', multikill: true };
  f.send({ ...kill, round: 3, kills: 12 });
  f.send({ ...kill, local: true });
  f.send({ ...kill, room: 'B' });
  f.send({ ...kill, killer: 2 });
  f.send({ ...kill, kills: 5 });
  f.send({ type: 'shot', local: true, id: 7, weapon: 'ar' });
  f.send({ type: 'damage', attacker: 7, id: 2, weapon: 'ar', head: true });
  wire(kill);
  wire(kill);
  f.events.unlock({ w: 'ar', camo: { id: 'dune' } });
  wire(welcome);
  f.send({ ...kill, kills: 14 });
  wire({ ...room, players: [{ ...room.players[0], kills: 9, deaths: 3 }, room.players[1]] });
  wire({ ...kill, kills: 10, head: false, range: 42 });
  wire({ type: 'round-end', round: 4, winner: 1 });
  assert.equal(report.show({ ...state, phase: 'over' }, f.settlement), false);
  const settlement = wire(over);
  assert.equal(wire(over), undefined);
  over.players[0].score = 100;
  over.scores[1] = 24;
  assert.equal(report.show(state, settlement), true);
  assert.equal(report.show(state, settlement), false);
  assert.deepEqual(credits, [['online', 1], ['online', 1], [200, true], 'flush']);
  assert.deepEqual(f.sounds, ['victory']);
  assert.equal(f.results.length, 1);
  const { match, stat, award, outcome } = f.results[0];
  assert.equal(outcome, 0);
  assert.deepEqual(match.scores, [39, 100]);
  assert.equal(match.player.team, 1);
  assert.equal(match.player.score, 1150);
  assert.equal(match.player.stats, undefined);
  assert.equal(stat.streak, 1);
  assert.deepEqual(stat.medals, { HEADSHOT: 1, LONGSHOT: 1 });
  assert.deepEqual(stat.unlocked, [{ w: 'ar', camo: { id: 'dune' } }]);
  assert.deepEqual(stat.base, { ar: { kills: 15 } });
  assert.equal(award, settlement.award);
  assert.equal(f.fields['.e-k'].textContent, '热点争夺 · 测试场');
  assert.equal(f.fields['.e-stats > div:nth-child(5) b'].textContent, '—');
  assert.equal(f.fields['.e-cols > .e-col:nth-child(2) > .sech span:last-child'].textContent, '余烬');
  assert.equal(f.fields['.e-xp + .e-xpl span:first-child'].textContent, '计入成长的得分 +200');
  assert.equal(f.fields['.e-xp + .e-xpl span:last-child'].textContent, '胜利奖励 +150');
  assert.equal(hud.stat, f.oldStat);
  f.switchTo('b');
  assert.match(f.notices[0], /切换了账号/);
  report.dispose();
  report.dispose();
});

test('account switches and mismatched awards suppress all growth, while a final roster alone still yields a result', () => {
  for (const reason of ['account', 'round', 'room', 'missing']) {
    const f = fixture({ team: 0 });
    const { report, send, room, welcome, over, hud, results, settlement } = f;
    send(welcome);
    send({ type: 'round-start', round: 4 });
    send({ ...room, round: 3 });
    send(room);
    f.events.unlock({ w: 'ar', camo: { id: 'dune' } });
    if (reason === 'account') { f.switchTo('b'); f.switchTo('a'); }
    if (reason === 'round') settlement.round++;
    if (reason === 'room') settlement.room = 'other';
    send(over);
    assert.equal(report.show({ room: over, me: null }, reason === 'missing' ? undefined : settlement), true);
    assert.equal(results[0].outcome, 1);
    assert.equal(results[0].award, undefined);
    assert.equal(results[0].stat.base, null);
    assert.deepEqual(results[0].stat.unlocked, []);
    assert.match(f.notices[0], reason === 'account' ? /切换了账号/ : /尚未收到完整结算/);
    report.dispose();
  }
});

test('co-op displays squad points and personal results without a PvP award', () => {
  const f = fixture({ cooperative: true, team: 0 });
  f.send(f.welcome);
  f.send(f.room);
  f.report.pause(f.state);
  assert.deepEqual(f.scores.map(node => node.textContent), ['980', '0']);
  const columns = f.board.firstElementChild.children;
  assert.equal(columns.length, 1);
  assert.equal(columns[0].className, 't0');
  assert.deepEqual(cells(columns[0].firstElementChild).slice(1), ['抗感染小队', '980']);
  assert.equal(columns[0].children.length, 4);
  f.send({ type: 'zombie-hit', attacker: 2, kill: true, head: true });
  f.send({ type: 'zombie-hit', attacker: 7, kill: true, head: true });
  const modeState = { wave: 3, result: '行动结束', personal: { 7: { assists: 4, rescues: 1, bestChain: 8, kicks: 2 } } };
  f.send({ ...f.over, modeState });
  assert.equal(f.report.show(f.state, f.settlement), true);
  assert.equal(f.results[0].award, undefined);
  assert.equal(f.results[0].stat.streak, 8);
  assert.deepEqual(f.results[0].stat.medals, { HEADSHOT: 1 });
  assert.match(f.fields.summary.textContent, /第 3 波 · 协助 4 · 救援 1 · 最高连杀 8/);
  f.report.dispose();
});

test('a missing seat or incomplete final score cannot claim the report before the real result', () => {
  const f = fixture();
  f.send(f.welcome);
  f.send(f.room);
  const over = f.over;
  for (const invalid of [
    { room: 'elsewhere' }, { round: 3 }, { modeId: 'tdm' }, { winner: 2 },
    { players: [over.players[1]] }, { players: [{ ...over.players[0], bot: true }] },
    { scores: undefined }, { scores: [25] }, { players: [{ ...over.players[0], score: undefined }] },
  ]) {
    f.send({ ...over, ...invalid });
    assert.equal(f.report.show(f.state, f.settlement), false);
  }
  assert.equal(f.results.length, 0);
  f.send({ ...over, winner: -1, scores: [43, 43] });
  assert.equal(f.report.show(f.state), true);
  assert.equal(f.results[0].outcome, -1);
  f.report.dispose();
});

test('the native report receives one private discharge count after resume, independent of award and kill medals', () => {
  const f = fixture();
  f.send(f.welcome);
  f.send(f.room);
  const stats = { shots: 8, hits: 6, head: 3 };
  f.send(f.welcome);
  f.send({ type: 'round-end', round: 4, shotStats: { shots: 0, hits: 0, head: 0 } });
  f.send(f.room);
  f.send({ type: 'kill', round: 4, killer: 7, victim: 2, kills: 6, weapon: 'ar', head: true });
  f.send({ type: 'round-end', round: 4, winner: 1, shotStats: stats });
  stats.shots = 99;
  f.send({ type: 'round-end', round: 4, winner: 1, shotStats: stats });
  f.report.pause(f.state);
  assert.deepEqual(cells(f.board.firstElementChild.children[1].children[2]), ['1', '你', '630', '6', '2', '3.00']);
  assert.equal(f.fields['.e-stats > div:nth-child(5) b'].textContent, '0%');
  f.send(f.over);
  assert.equal(f.report.show(f.state), true);
  const [{ match, award, stat }] = f.results;
  assert.deepEqual(match.player.stats, { shots: 8, hits: 6, head: 3 });
  assert.equal(match.actors[1].stats, undefined);
  assert.deepEqual(stat.medals, { HEADSHOT: 1 });
  assert.equal(award, undefined);
  assert.equal(f.fields['.e-stats > div:nth-child(5) b'].textContent, '75%');
  assert.equal(f.fields['.e-stats > div:nth-child(8) b'].textContent, '8');
  f.switchTo('b');
  assert.equal(f.fields['.e-stats > div:nth-child(5) b'].textContent, '—');
  assert.equal(f.fields['.e-stats > div:nth-child(8) b'].textContent, '—');
  f.report.dispose();
});

for (const [scenario, changes] of [
  ['a same-account sync', ['a']], ['a switch to another account', ['b']], ['switching away and back', ['b', 'a']],
]) {
  test('the next report respects the connection owner after ' + scenario, () => {
    const f = fixture();
    const tracker = new OnlineKills(f.account);
    tracker.bindOwner('a');
    f.send(f.welcome);
    f.send(f.room);
    f.send(f.over);
    assert.ok(f.report.show(f.state, f.settlement));
    f.report.dispose();

    // The room connection and owner guard outlive each individual report.
    for (const uid of changes) f.switchTo(uid);
    const report = f.createReport(() => tracker.changedAccount);
    const room = { ...f.room, round: 5 };
    const shotStats = { shots: 8, hits: 6, head: 3 };
    report.event(f.welcome);
    report.event(room);
    report.event({ type: 'round-end', round: 5, winner: 1, shotStats });
    report.event({ ...f.over, round: 5 });
    assert.ok(report.show({ ...f.state, room }, { ...f.settlement, round: 5 }));
    const { match, award } = f.results.at(-1);
    const changed = changes.includes('b');
    assert.equal(tracker.changedAccount, changed);
    assert.deepEqual(match.player.stats, changed ? undefined : shotStats);
    assert.equal(award, changed ? undefined : f.settlement.award);
    assert.equal(f.fields['.e-stats > div:nth-child(5) b'].textContent, changed ? '—' : '75%');
    assert.equal(f.fields['.e-stats > div:nth-child(8) b'].textContent, changed ? '—' : '8');
    if (changed) assert.match(f.notices.at(-1), /切换了账号/);
    report.dispose();
    tracker.reset();
  });
}

test('zero confirmed discharges are distinct from an unavailable counter', () => {
  const f = fixture();
  f.send(f.welcome);
  f.send(f.room);
  const shotStats = { shots: 0, hits: 0, head: 0 };
  f.send({ type: 'round-end', id: 7, room: 'A', round: 4, progressRound: 4, winner: 1, shotStats });
  f.send(f.over);
  assert.ok(f.report.show(f.state, f.settlement));
  assert.deepEqual(f.results[0].match.player.stats, shotStats);
  assert.equal(f.results[0].award, f.settlement.award);
  assert.equal(f.fields['.e-stats > div:nth-child(5) b'].textContent, '0%');
  assert.equal(f.fields['.e-stats > div:nth-child(8) b'].textContent, '0');
  f.report.dispose();
});

test('old servers, malformed private counts, unrelated events and account changes never expose shot stats', () => {
  const valid = { shots: 10, hits: 4, head: 2 };
  const malformed = [undefined, null, [], {}, { shots: 10, hits: 4 }, { ...valid, shots: Number.MAX_SAFE_INTEGER + 1 },
    { ...valid, hits: 4.5 }, { ...valid, head: -1 }, { ...valid, shots: '10' }, { ...valid, head: 5 }, { ...valid, hits: 11 }];
  for (const patch of [
    ...malformed.map(shotStats => ({ shotStats })),
    { local: true }, { room: 'B' }, { id: 2 }, { round: 3 }, { progressRound: 3 },
    { type: 'shot' }, { type: 'damage' }, { type: 'snapshot' }, { type: 'room' },
    { changed: 'before' }, { changed: 'after' },
  ]) {
    const f = fixture();
    f.send(f.welcome);
    f.send(f.room);
    if (patch.changed === 'before') { f.switchTo('b'); f.switchTo('a'); }
    f.send({ type: 'round-end', round: 4, winner: 1, shotStats: valid, ...patch });
    f.send({ ...f.over, shotStats: valid });
    if (patch.changed === 'after') { f.switchTo('b'); f.switchTo('a'); }
    assert.ok(f.report.show({ ...f.state, shotStats: valid }, f.settlement));
    assert.equal(f.results[0].match.player.stats, undefined);
    assert.equal(f.results[0].award, patch.changed ? undefined : f.settlement.award);
    assert.equal(f.fields['.e-stats > div:nth-child(5) b'].textContent, '—');
    assert.equal(f.fields['.e-stats > div:nth-child(8) b'].textContent, '—');
    f.report.dispose();
  }
});

test('a resumed final roster restores private shots without replaying a missed award', () => {
  const f = fixture();
  f.send(f.welcome);
  f.send(f.room);
  const counts = { shots: 8, hits: 6, head: 1 };
  f.send({ ...f.welcome, completedShots: { ...counts, round: 4 } });
  f.send(f.over);
  assert.equal(f.report.show(f.state), true);
  assert.deepEqual(f.results[0].match.player.stats, counts);
  assert.equal(f.results[0].award, undefined);
  assert.equal(f.results.length, 1);
  assert.equal(f.report.show(f.state), false);
  f.report.dispose();
});

test('resume counts require a matching terminal handshake, valid numbers and an unchanged identity', () => {
  for (const variant of ['wrong-round', 'invalid', 'changed', 'other-room', 'other-seat', 'playing']) {
    const f = fixture();
    f.send(f.welcome);
    f.send(f.room);
    f.send({ ...f.welcome, id: variant === 'other-seat' ? 2 : 7, room: variant === 'other-room' ? 'B' : 'A',
      completedShots: { round: variant === 'wrong-round' ? 3 : 4, shots: 8, hits: 6, head: variant === 'invalid' ? 7 : 1 } });
    if (variant === 'changed') f.switchTo('b');
    if (variant === 'playing') f.send(f.room);
    f.send(f.over);
    assert.equal(f.report.show(f.state), true);
    assert.equal(f.fields['.e-stats > div:nth-child(8) b'].textContent, '—', variant);
    f.report.dispose();
  }
});

test('a host switching accounts synchronously while displaying a result retires the old award and shot stats', () => {
  const f = fixture({ team: 1 });
  const end = f.hud.record;
  f.hud.record = function(...args) {
    end.apply(this, args);
    f.switchTo('b');
    f.switchTo('a');
  };
  f.send(f.welcome);
  f.send(f.room);
  f.send({ type: 'round-end', round: 4, shotStats: { shots: 16, hits: 12, head: 2 } });
  f.send(f.over);
  assert.equal(f.report.show(f.state, f.settlement), true);
  assert.equal(f.notices.length, 1);
  assert.match(f.notices[0], /切换了账号/);
  for (const n of [5, 8]) assert.equal(f.fields['.e-stats > div:nth-child(' + n + ') b'].textContent, '—');
  f.report.dispose();
});
