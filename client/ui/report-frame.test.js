import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportFrame } from './report-frame.js';

function fixture({ badges = false, outcome = 0, cooperative = false, boardRule } = {}) {
  const doc = {
    createElement(tag) {
      return {
        tag, children: [], dataset: {}, textContent: '',
        append(...items) { this.children.push(...items); },
        set innerHTML(value) { assert.fail('Report labels must be plain text'); },
      };
    },
  };
  const emblems = [0, 1].map(team => ({
    className: 'emblem t' + team,
    cloneNode(deep) { assert.equal(deep, true); return { className: this.className }; },
  }));
  if (badges) doc.querySelector = selector => ({
    '#embA .emblem': emblems[0], '#embB .emblem': emblems[1],
  })[selector];
  const parts = { growth: { className: 'e-col' }, performance: { className: 'e-col' }, board: { id: 'e-board' } };
  const match = { actors: [], scores: [0, 37], scoreLimit: 50, cooperative, player: { team: 1 } };
  const nodes = reportFrame(doc, { outcome, match, heading: '团队死斗 · <酒店>', boardRule }, parts);
  return { nodes, parts, emblems };
}

test('report keeps both team IDs, copies HUD badges and leaves the counters ready to roll', () => {
  const { nodes, parts, emblems } = fixture({ badges: true });
  assert.deepEqual(nodes.map(n => n.className), ['e-k', 'e-t win', 'e-rule', 'e-s', 'e-cols', 'e-btns', 'legend']);
  const [heading, verdict, , strip, columns] = nodes;
  assert.equal(heading.textContent, '团队死斗 · <酒店>');
  assert.equal(verdict.textContent, '胜利');
  const [left, first, a, dash, b, second, right] = strip.children;
  assert.notEqual(left, emblems[0]);
  assert.notEqual(right, emblems[1]);
  assert.deepEqual([left, first, second, right].map(n => n.className), ['emblem t0', 't0', 't1', 'emblem t1']);
  assert.deepEqual([first, a, dash, b, second].map(n => n.textContent), ['先锋', '0', '—', '0', '余烬']);
  assert.deepEqual([a.dataset.roll, b.dataset.roll], ['0', '37']);
  const [growth, performance, standings] = columns.children;
  assert.equal(growth, parts.growth);
  assert.equal(performance, parts.performance);
  assert.equal(standings.className, 'e-col');
  assert.equal(standings.children[1], parts.board);
  const header = standings.children[0];
  assert.equal(header.className, 'sech');
  assert.deepEqual(header.children.map(n => n.textContent), ['记分板', '先到 50 分']);
});

test('loss, draw, missing badges and co-op preserve the menu layout and supplied rule', () => {
  const { nodes } = fixture({ outcome: 1, cooperative: true, boardRule: '抗感染小队' });
  assert.equal(nodes[1].className, 'e-t lose');
  assert.equal(nodes[1].textContent, '失败');
  assert.equal(nodes[3].hidden, true);
  assert.equal(nodes[4].children.length, 3);
  assert.equal(nodes[4].children[2].children[0].children[1].textContent, '抗感染小队');
  const { nodes: draw } = fixture({ outcome: -1 });
  assert.equal(draw[1].className, 'e-t lose');
  assert.equal(draw[1].textContent, '平局');
  assert.deepEqual(draw[3].children.map(n => n.tag), ['span', 'b', 'i', 'b', 'span']);
});

test('report returns delegated replay and menu actions with the original keyboard legend', () => {
  const { nodes } = fixture();
  const [actions, legend] = nodes.slice(-2);
  assert.deepEqual(actions.children.map(n => [n.tag, n.className, n.dataset, n.textContent]), [
    ['button', 'btn', { nav: '', act: 'again' }, '再来一局'],
    ['button', 'btn ghost', { nav: '', act: 'tomenu' }, '主菜单'],
  ]);
  assert.equal(legend.tag, 'footer');
  assert.deepEqual(legend.children.map(group => group.children.map(n => n.textContent ?? n.trim())), [
    ['←', '→', '选择'], ['ENTER', '选择'],
  ]);
});
