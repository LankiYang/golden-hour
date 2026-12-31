import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankProgress } from '../rank-progress.js';
import { growthColumn } from './report-growth.js';

function documentForReport(draws) {
  return {
    createElementNS(ns, tag) { return this.createElement(tag); },
    createElement(tag) {
      return {
        tag, children: [], style: {}, dataset: {}, attrs: {}, textContent: '',
        setAttribute(name, value) { this.attrs[name] = value; },
        append(...children) { this.children.push(...children); },
        getContext() { return draws && { drawImage: source => draws.push(source) }; },
      };
    },
  };
}

function result(outcome = 0, score = 1200) {
  const gained = score + (outcome === 0 ? 600 : 250);
  const xp = 11700 + gained;
  return {
    outcome, score, match: { player: { score: 2175 } },
    award: { gained, before: rankProgress(11700), after: rankProgress(xp) },
    profile: { matches: 16, wins: 8, kills: 1024, xp, weapons: { smg: { kills: 5 }, pistol: { kills: 0 } } },
    primary: 'smg', stat: { base: { smg: { kills: 4 } }, unlocked: [{ w: 'smg', camo: { id: 'dune' } }] },
  };
}

test('growth starts at the pre-match rank with unmodified inputs and post-match career totals', () => {
  const draws = [], input = result();
  const dune = { id: 'dune', width: 64, height: 64 };
  const timber = { id: 'timberline', width: 64, height: 64 };
  input.swatches = new Map([['dune', dune], ['timberline', timber]]);
  const original = structuredClone(input);
  const column = growthColumn(documentForReport(draws), input);
  assert.deepEqual(input, original);
  assert.equal(column.className, 'e-col');
  const [head, rank, , camoHead, unlocked, primary, sidearm, career] = column.children;
  assert.deepEqual([head.className, head.children[0].textContent, head.children[1].id], ['sech', '进度', 'e-rk']);
  assert.equal(rank.className, 'e-rank');
  const [emblem, card] = rank.children;
  assert.equal(emblem.id, 'e-emb');
  assert.equal(emblem.children[0].attrs.class, 'rank-svg');
  const [level, bar, progress] = card.children;
  assert.deepEqual(level.children.map(node => [node.id, node.textContent]),
    [['e-lv', '5'], ['e-tt', 'RECRUIT'], ['e-up', '军衔提升']]);
  assert.equal(bar.children[0].id, 'e-bar');
  assert.equal(bar.children[0].style.transform, 'scaleX(' + input.award.before.t + ')');
  assert.deepEqual(progress.children.map(node => node.id), ['e-into', 'e-next']);
  assert.equal(camoHead.children[0].textContent, '迷彩进度');
  assert.deepEqual([unlocked, primary, sidearm].map(node => node.className), ['e-camo new', 'e-camo', 'e-camo']);
  assert.deepEqual(draws, [dune, timber, dune]);
  assert.equal(career.className, 'pc-stats e-career');
  assert.deepEqual(career.children.map(cell => cell.children.map(node => node.textContent)),
    [['16', '对局'], ['8', '胜场'], ['1,024', '击杀'], ['13,500', '总经验']]);
});

test('a completed pair hides the empty camo section but still shows a final unlock', () => {
  const input = result();
  const gold = { kills: 150, headshots: 30 };
  input.profile.weapons = { ar: gold, smg: gold, shotgun: gold, pistol: gold };
  input.stat.unlocked = [];
  const render = () => growthColumn(documentForReport(), input).children;
  const complete = render();
  assert.deepEqual(complete.filter(node => node.className === 'sech').map(node => node.children[0].textContent), ['进度']);
  assert.equal(complete.at(-1).className, 'pc-stats e-career');

  input.stat.unlocked.push({ w: 'smg', camo: { id: 'obsidian' } });
  const withUnlock = render();
  assert.equal(withUnlock.at(-3).children[0].textContent, '迷彩进度');
  assert.equal(withUnlock.at(-2).className, 'e-camo new');
  assert.equal(withUnlock.at(-1).className, 'pc-stats e-career');
});

test('XP uses confirmed points even for a zero-credit round with a nonzero board score', () => {
  for (const [outcome, score, reward] of [[0, 1200, '胜利奖励 +600'], [1, 0, '完赛奖励 +250'], [-1, 100, '完赛奖励 +250']]) {
    const input = result(outcome, score);
    const [xp, explanation] = growthColumn(documentForReport(), input).children[2].children;
    assert.deepEqual([xp.className, explanation.className], ['e-xp', 'e-xpl']);
    assert.deepEqual(xp.children.map(node => node.textContent), ['+', '0', '经验']);
    assert.deepEqual(xp.children[1].dataset, { roll: String(input.award.gained), fmt: '1' });
    assert.deepEqual(explanation.children.map(node => node.textContent), ['计入成长的得分 +' + score, reward]);
  }
});

test('reports without a separate score use the original match breakdown', () => {
  const input = result(1);
  delete input.score;
  input.match.player.score = 1200;
  const breakdown = growthColumn(documentForReport(), input).children[2].children[1];
  assert.deepEqual(breakdown.children.map(node => node.textContent), ['对局得分 +1,200', '完成奖励 +250']);
});

test('a missing award or profile leaves only the empty slot for a notice or co-op layout', () => {
  for (const missing of [{ award: null }, { award: undefined }, { profile: null }, { profile: undefined }]) {
    const column = growthColumn(documentForReport(), { ...result(), ...missing });
    assert.equal(column.className, 'e-col');
    assert.deepEqual(column.children, []);
    assert.equal(column.textContent, '');
  }
});
