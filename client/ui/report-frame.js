import { teamEmblem } from '../match-pause-board.js';
import { teamLobby } from '../modes/team-lobby.js';
import { actionButton, el, keyLegend, sectionHeader } from './primitives.js';

function scoreStrip(doc, match) {
  const teams = teamLobby({ capacity: match.actors?.length ?? 0 });
  const name = team => el('span', { doc, className: 't' + team, text: teams[team].name });
  const score = team => el('b', { doc, dataset: { roll: match.scores[team] ?? 0 }, text: 0 });
  return el('div', { doc, className: 'e-s', hidden: match.cooperative },
    teamEmblem(doc, 0), name(0), score(0), el('i', { doc, text: '—' }),
    score(1), name(1), teamEmblem(doc, 1));
}

// Keep all three column positions even in co-op. The report tabs and summary
// use their positions, while the menu owns navigation and the score animation.
export function reportFrame(doc, { outcome, match, heading, boardRule }, { growth, performance, board }) {
  const verdict = outcome === 0 ? '胜利' : outcome === 1 ? '失败' : '平局';
  const standings = el('div', { doc, className: 'e-col' },
    sectionHeader({ doc, title: '记分板', meta: boardRule ?? `先到 ${match.scoreLimit} 分` }), board);
  return [
    el('div', { doc, className: 'e-k', text: heading }),
    el('div', { doc, className: outcome === 0 ? 'e-t win' : 'e-t lose', text: verdict }),
    el('div', { doc, className: 'e-rule' }),
    scoreStrip(doc, match),
    el('div', { doc, className: 'e-cols' }, growth, performance, standings),
    el('div', { doc, className: 'e-btns' },
      actionButton({ doc, act: 'again', label: '再来一局' }),
      actionButton({ doc, act: 'tomenu', label: '主菜单', variant: 'ghost' })),
    keyLegend([{ keys: ['←', '→'], label: '选择' }, { keys: ['ENTER'], label: '选择' }], { doc }),
  ];
}
