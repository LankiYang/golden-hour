import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hideShotStats } from '../round-hud.js';
import { performanceColumn } from './report-performance.js';

function reportDocument() {
  const node = tag => ({
    tag, className: '', dataset: {}, style: {}, attrs: {}, childNodes: [],
    get children() { return this.childNodes.filter(item => typeof item === 'object'); },
    get textContent() { return this.childNodes.map(item => item.textContent ?? item).join(''); },
    set textContent(value) { this.childNodes = [String(value)]; },
    set innerHTML(_) { assert.fail('Player names must be plain text'); },
    append(...items) { this.childNodes.push(...items); },
    setAttribute(key, value) { this.attrs[key] = value; },
    cloneNode(deep) {
      assert.equal(deep, true);
      return Object.assign(node(tag), { className: this.className });
    },
  });
  const sources = {
    '#embA .emblem': Object.assign(node('svg'), { className: 'emblem t0' }),
    '#embB .emblem': Object.assign(node('svg'), { className: 'emblem t1' }),
  };
  return { createElement: node, createElementNS: (_, tag) => node(tag), querySelector: key => sources[key] };
}

const self = { team: 1, name: '本机', isPlayer: true, score: 1250, kills: 10, deaths: 3 };
const stat = { medals: {}, streak: 0 };

test('performance keeps the report layout, translated labels and numeric animation targets', () => {
  const doc = reportDocument();
  const player = { ...self, stats: { shots: 1200, hits: 800, head: 6 } };
  const medals = { HEADSHOT: 4, LONGSHOT: 1 };
  const column = performanceColumn(doc, { match: { player, actors: [player] }, stat: { medals, streak: 7 } });
  assert.equal(column.className, 'e-col');
  assert.deepEqual(column.children.map(n => n.className), ['sech', 'e-stats', 'sech', 'e-medals', 'e-mvp']);
  const [heading, grid, total, list, mvp] = column.children;
  assert.deepEqual(heading.children.map(n => n.textContent), ['你的表现', '余烬']);
  assert.deepEqual(total.children.map(n => n.textContent), ['勋章', '5']);
  assert.equal(list.children.length, 2);
  assert.deepEqual(grid.children.map(n => n.children[1].textContent),
    ['得分', '击杀', '死亡', 'K/D 比', '精准度', '爆头', '最佳连杀', '开火数']);
  assert.equal(grid.children[0].className, 'hl');
  const values = grid.children.map(n => n.children[0]);
  assert.ok(values.every(n => n.tag === 'b'));
  assert.deepEqual(values.map(n => n.textContent), ['0', '0', '0', '3.33', '0%', '0', '0', '1,200']);
  assert.deepEqual(values.map(n => n.dataset), [
    { roll: '1250', fmt: '1' }, { roll: '10' }, { roll: '3' }, {}, {}, { roll: '4' }, { roll: '7' }, {},
  ]);
  assert.equal(values[4].children[0].tag, 'em');
  assert.equal(values[4].children[0].dataset.roll, '67');
  assert.equal(mvp.children[0].attrs.class, 'ic');
  assert.equal(mvp.children[1].textContent, '全场 MVP你');
  assert.equal(mvp.children[1].children[1].className, 't1');
  assert.equal(mvp.children[2].className, 'emblem t1');
  assert.notEqual(mvp.children[2], doc.querySelector('#embB .emblem'));
  assert.equal(mvp.children[3].textContent, '10 杀 3 死 1,250 分');

  hideShotStats({ querySelector: selector => ({
    '.e-stats > div:nth-child(5) b': values[4], '.e-stats > div:nth-child(8) b': values[7],
  })[selector] });
  assert.deepEqual(values.map(n => n.textContent), ['0', '0', '0', '3.33', '—', '0', '0', '—']);
});

test('no deaths, absent shot statistics, zero shots and excess hits have distinct results', () => {
  for (const [stats, percent, fired] of [
    [undefined, '—', '—'], [{ shots: 0, hits: 0 }, '0', '0'], [{ shots: 2, hits: 3 }, '100', '2'],
  ]) {
    const player = { ...self, team: 0, deaths: 0, stats };
    const column = performanceColumn(reportDocument(), { match: { player, actors: [player] }, stat });
    const [heading, grid, total, medals] = column.children;
    assert.equal(heading.children[1].textContent, '先锋');
    assert.equal(grid.children[3].children[0].textContent, '10.00');
    const accuracy = grid.children[4].children[0];
    if (stats) assert.equal(accuracy.children[0].dataset.roll, percent);
    else {
      assert.equal(accuracy.textContent, percent);
      assert.equal(accuracy.children.length, 0, 'a missing statistic cannot roll to zero');
    }
    assert.equal(grid.children[7].children[0].textContent, fired);
    assert.equal(total.children[1].textContent, '0');
    assert.equal(medals.textContent, '本局无勋章');
  }
});

test('MVP ranks both teams by score then kills, skips K9 and preserves tied roster order and literal names', () => {
  const best = { team: 0, score: 1250, kills: 11, deaths: 0, name: '<b>队员</b> & "42"' };
  const actors = Object.freeze([self, { ...best, score: 9999, isK9: true },
    { ...best, kills: 30, score: 1200 }, best, { ...best, name: '同分' }]);
  const medals = { 'K9 TAKEDOWN': 2, 'K9 DESTROYED': 1 };
  const column = performanceColumn(reportDocument(), { match: { player: self, actors }, stat: { ...stat, medals } });
  const [, grid, total, , mvp] = column.children;
  const name = mvp.children[1].children[1];
  assert.equal(name.className, 't0');
  assert.equal(name.textContent, best.name);
  assert.equal(mvp.children[2].className, 'emblem t0');
  assert.equal(mvp.children[3].textContent, '11 杀 0 死 1,250 分');
  assert.equal(total.children[1].textContent, '3');
  assert.deepEqual(grid.children.slice(8).map(cell => {
    const [value, label] = cell.children;
    const [icon, counter] = value.children;
    return [cell.className, label.textContent, icon.attrs.class, counter.dataset.roll];
  }), [['k9c', 'K9 击倒', 'ic', '2'], ['k9c', '敌方 K9 已击毁', 'ic', '1']]);
});
