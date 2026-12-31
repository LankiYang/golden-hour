import { el, sectionHeader } from './primitives.js';
import { rankEmblem } from './rank-emblem.js';
import { camoRows } from './report-camos.js';

const format = value => Math.round(value ?? 0).toLocaleString('en-US');

function rankCard(doc, before) {
  return el('div', { doc, className: 'e-rank' },
    el('span', { doc, id: 'e-emb' }, rankEmblem(doc, before.rank)),
    el('div', { doc, className: 'pc-id', style: { flex: '1' } },
      el('div', { doc, className: 'pc-lvl' },
        el('b', { doc, id: 'e-lv', text: before.rank }),
        el('span', { doc, id: 'e-tt', text: before.title }),
        el('em', { doc, className: 'e-up', id: 'e-up', text: '军衔提升' })),
      el('div', { doc, className: 'xpbar' },
        el('i', { doc, id: 'e-bar', style: { transition: 'none', transform: 'scaleX(' + before.t + ')' } })),
      el('div', { doc, className: 'e-xpl' },
        el('span', { doc, id: 'e-into' }), el('span', { doc, id: 'e-next' }))));
}

function experience(doc, outcome, match, gained, score) {
  // The board can include objective points or bot substitutions. Only older
  // callers omit the player's confirmed contribution to the award.
  const credited = Number.isSafeInteger(score) && score >= 0 && Number.isSafeInteger(gained) && score <= gained;
  const points = credited ? score : match.player.score;
  const bonus = Math.max(0, gained - points);
  const fixed = credited ? '计入成长的得分 +' + points : '对局得分 +' + format(points);
  const reward = credited
    ? (outcome === 0 ? '胜利奖励 +' : '完赛奖励 +') + bonus
    : (outcome === 0 ? '胜利奖励 +' : '完成奖励 +') + format(bonus);
  return el('div', { doc, style: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', margin: '1.6rem 0 .2rem',
  } },
    el('div', { doc, className: 'e-xp' },
      el('span', { doc, text: '+' }),
      el('span', { doc, dataset: { roll: gained, fmt: 1 }, text: 0 }),
      el('small', { doc, text: '经验' })),
    el('div', { doc, className: 'e-xpl', style: {
      flexDirection: 'column', alignItems: 'flex-end', gap: '.2rem', margin: '0',
    } }, el('span', { doc, text: fixed }), el('span', { doc, text: reward })));
}

function career(doc, profile) {
  const stat = (value, label) => el('div', { doc },
    el('b', { doc, text: format(value) }), el('span', { doc, text: label }));
  return el('div', { doc, className: 'pc-stats e-career' },
    stat(profile.matches, '对局'), stat(profile.wins, '胜场'),
    stat(profile.kills, '击杀'), stat(profile.xp, '总经验'));
}

export function growthColumn(doc, { outcome, match, award, score, stat, primary, profile, swatches, confirmedKills }) {
  const column = el('div', { doc, className: 'e-col' });
  if (!profile || !award?.before) return column;

  column.append(
    sectionHeader({ doc, title: '进度', meta: '', metaId: 'e-rk' }),
    rankCard(doc, award.before),
    experience(doc, outcome, match, award.gained, score),
  );
  const rows = camoRows(doc, { stat, primary, profile, swatches, confirmedKills });
  if (rows.length) {
    const camos = sectionHeader({ doc, title: '迷彩进度' });
    camos.style.margin = '1.6rem 0 0';
    column.append(camos, ...rows);
  }
  column.append(career(doc, profile));
  return column;
}
