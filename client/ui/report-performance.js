import { comparePlayers, killDeathRatio, teamEmblem } from '../match-pause-board.js';
import { teamLobby } from '../modes/team-lobby.js';
import { el, sectionHeader } from './primitives.js';
import { svgNode } from './rank-emblem.js';
import { k9Icon, medalCount, medalList } from './report-medals.js';

const format = value => Math.round(value ?? 0).toLocaleString('en-US');

function starIcon(doc) {
  const svg = svgNode(doc, 'svg', { class: 'ic', viewBox: '0 0 24 24', 'aria-hidden': true });
  svg.append(svgNode(doc, 'path', {
    fill: 'currentColor', d: 'M12 1.8 14.9 8.3 22 9 16.7 13.8 18.2 20.8 12 17.2 5.8 20.8 7.3 13.8 2 9 9.1 8.3Z',
  }));
  return svg;
}

function matchMVP(doc, actors) {
  const best = actors.filter(actor => !actor.isK9).sort(comparePlayers)[0];
  if (!best) return null;
  return el('div', { doc, className: 'e-mvp' },
    starIcon(doc),
    el('div', { doc },
      el('span', { doc, text: '全场 MVP' }),
      el('b', { doc, className: 't' + best.team, text: best.isPlayer ? '你' : best.name })),
    teamEmblem(doc, best.team),
    el('i', { doc, text: `${best.kills} 杀 ${best.deaths} 死 ${format(best.score)} 分` }));
}

function statsGrid(doc, player, { medals, streak }) {
  const { score, kills, deaths, stats } = player;
  const accuracy = stats?.shots ? Math.min(100, Math.round(stats.hits / stats.shots * 100)) : 0;
  const roll = (value, tag = 'b', fmt) => el(tag, { doc, dataset: { roll: value, fmt }, text: 0 });
  const cell = (label, value, className) => el('div', { doc, className }, value, el('span', { doc, text: label }));
  const k9 = (label, count) => count
    ? cell(label, el('b', { doc }, k9Icon(doc), roll(count, 'em')), 'k9c') : null;

  // hideShotStats replaces the fifth and eighth values when a player switches accounts.
  return el('div', { doc, className: 'e-stats' },
    cell('得分', roll(score, 'b', 1), 'hl'),
    cell('击杀', roll(kills)),
    cell('死亡', roll(deaths)),
    cell('K/D 比', el('b', { doc, text: killDeathRatio(player) })),
    cell('精准度', stats ? el('b', { doc }, roll(accuracy, 'em'), '%') : el('b', { doc, text: '—' })),
    cell('爆头', roll(medals.HEADSHOT ?? 0)),
    cell('最佳连杀', roll(streak)),
    cell('开火数', el('b', { doc, text: stats ? format(stats.shots) : '—' })),
    k9('K9 击倒', medals['K9 TAKEDOWN']),
    k9('敌方 K9 已击毁', medals['K9 DESTROYED']));
}

export function performanceColumn(doc, { match, stat }) {
  const { actors, player } = match;
  const team = teamLobby({ capacity: actors.length })[player.team];
  const heading = sectionHeader({ doc, title: '勋章', meta: medalCount(stat.medals) });
  heading.style.margin = '2rem 0 .6rem';
  return el('div', { doc, className: 'e-col' },
    sectionHeader({ doc, title: '你的表现', meta: team.name }),
    statsGrid(doc, player, stat),
    heading,
    medalList(doc, stat.medals),
    matchMVP(doc, actors));
}
