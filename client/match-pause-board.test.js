import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pausePage, resultBoard } from './match-pause-board.js';

function boardDocument() {
  const nodes = {};
  function node(tag) {
    return {
      tag, children: [], textContent: '', attrs: {},
      set innerHTML(value) { assert.fail('names must be plain text'); },
      get firstElementChild() { return this.children[0]; },
      setAttribute(key, value) { this.attrs[key] = value; },
      append(...items) {
        for (const item of items) item.parentNode = this;
        this.children.push(...items);
      },
      replaceChildren(...items) { this.children = []; this.append(...items); },
      remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); },
      cloneNode(deep) {
        const copy = node(tag);
        copy.className = this.className;
        if (deep) copy.append(...this.children.map(child => child.cloneNode(true)));
        return copy;
      },
    };
  }
  return { nodes, querySelector: key => nodes[key], createElement: node, createElementNS: (_, tag) => node(tag) };
}

const cells = row => row.children.map(cell => cell.textContent);

test('results preserve team IDs, clone both badges and rank non-K9 players without interpreting names', () => {
  const doc = boardDocument();
  const badges = ['#p-score .emblem.t0', '#embB .emblem'].map((selector, team) => {
    const badge = doc.nodes[selector] = doc.createElement('svg');
    badge.className = 'emblem t' + team;
    badge.append(doc.createElement('path'));
    return badge;
  });
  const name = '<b>队友 & "名字"</b>';
  const player = { team: 1, isPlayer: true, alive: false, score: 120, kills: 5, deaths: 3 };
  const actors = Object.freeze([
    player, { team: 1, name: '同分', score: 120, kills: 5 },
    { team: 0, name, score: 150, kills: 3, deaths: 0 },
    { team: 1, name: '击杀领先', score: 120, kills: 6 },
    { team: 1, isK9: true, score: 999 },
    { team: 1, name: '得分领先', score: 130, kills: 1 },
  ]);
  const board = resultBoard(doc, { player, actors, scores: [12, 22] });
  assert.equal(board.id, 'e-board');
  const table = board.firstElementChild;
  assert.equal(table.className, 'tbl');
  assert.deepEqual(table.children.map(col => col.className), ['t0', 't1']);
  for (const [team, column] of table.children.entries()) {
    const [heading, header] = column.children;
    assert.equal(heading.className, 'th');
    const badge = heading.firstElementChild;
    assert.equal(badge.className, 'emblem t' + team);
    assert.notEqual(badge, badges[team]);
    assert.equal(badge.firstElementChild.tag, 'path');
    assert.notEqual(badge.firstElementChild, badges[team].firstElementChild);
    assert.deepEqual(cells(heading).slice(1), team ? ['余烬', '22'] : ['先锋', '12']);
    assert.equal(header.className, 'rw hd');
    assert.deepEqual(cells(header), ['#', '干员', '得分', 'K', 'D', 'K/D']);
    assert.equal(header.children[2].className, 'srt');
    assert.equal(header.children[2].firstElementChild.attrs.class, 'ic');
  }
  const [other, mine] = table.children;
  assert.deepEqual(cells(other.children[2]), ['1', name, '150', '3', '0', '3.00']);
  assert.equal(other.children[2].children[1].children.length, 0);
  const rows = mine.children.slice(2);
  assert.deepEqual(rows.map(row => cells(row)[1]), ['得分领先', '击杀领先', '你', '同分']);
  assert.deepEqual(rows.map(row => row.className), ['rw', 'rw', 'rw me', 'rw']);
  assert.deepEqual(cells(rows[2]), ['3', '你', '120', '5', '3', '1.67']);
  assert.equal(rows[2].children[2].className, 'sc');
});

test('a missing badge or empty enemy roster does not turn a team match into co-op', () => {
  const board = resultBoard(boardDocument(), { scores: [1, 0], actors: [{ team: 0, name: '新加入' }] });
  const [first, second] = board.firstElementChild.children;
  assert.deepEqual(cells(first.children[2]), ['1', '新加入', '0', '0', '0', '0.00']);
  assert.deepEqual(cells(second.firstElementChild), ['余烬', '0']);
  assert.equal(second.children.length, 2);
});

test('co-op results keep a single squad and remain independent of live pause refreshes', () => {
  const doc = boardDocument(), host = doc.nodes['#p-board-in'] = doc.createElement('div');
  const page = { ownerDocument: doc, querySelector: doc.querySelector, querySelectorAll: () => [] };
  const pause = pausePage({ pages: { pause: page } }, {}, {}, { cooperative: true });
  const player = { team: 0, isPlayer: true, score: 100, kills: 1 };
  const match = { cooperative: true, scores: [350, 0], time: 12,
    actors: [player, { team: 0, name: '队友', score: 250, kills: 2 }] };
  pause.update(match);
  const result = resultBoard(doc, match).firstElementChild;
  const live = host.firstElementChild.firstElementChild, firstRow = live.children[2];
  assert.equal(result.children.length, 1);
  const final = result.firstElementChild;
  assert.equal(final.className, 't0');
  assert.deepEqual(cells(final.firstElementChild), ['抗感染小队', '350']);
  assert.deepEqual(final.children.map(cells), live.children.map(cells));
  pause.update({ ...match, scores: [100, 0], actors: [player] });
  assert.equal(live.children[2], firstRow);
  assert.equal(firstRow.className, 'rw me');
  assert.equal(live.children.length, 3);
  assert.equal(final.children.length, 4);
  assert.equal(cells(final.children[2])[1], '队友');
  assert.equal(final.children[3].className, 'rw me');
  pause.dispose();
});
