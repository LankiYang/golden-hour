import { el } from './ui/primitives.js';
import { teamLobby } from './modes/team-lobby.js';

function text(node, value) {
  const next = String(value ?? '');
  if (node && node.textContent !== next) node.textContent = next;
}

export function comparePlayers(a, b) {
  return (b.score ?? 0) - (a.score ?? 0) || (b.kills ?? 0) - (a.kills ?? 0);
}

export function killDeathRatio({ kills, deaths }) {
  return ((kills ?? 0) / (deaths || 1)).toFixed(2);
}

// The score strip and each heading need independent copies of the HUD badge.
export function teamEmblem(doc, team, page = doc) {
  const source = page.querySelector?.('#p-score .emblem.t' + team) ??
    doc.querySelector?.(team ? '#embB .emblem' : '#embA .emblem');
  return source?.cloneNode(true);
}

function sortIcon(doc) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg'), path = doc.createElementNS(ns, 'path');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('d', 'M5 8.5h14L12 17z');
  svg.append(path);
  return svg;
}

// Keep one row per rank. A scoreboard refresh only changes the cells and
// local highlight that moved, even when two players trade places.
function teamColumn(doc, team, name, emblem) {
  const score = el('em', { doc });
  const cell = (value, className) => el('span', { doc, className, text: value });
  const sorted = cell('得分', 'srt');
  sorted.append(sortIcon(doc));
  const root = el('div', { doc, className: 't' + team },
    el('div', { doc, className: 'th' }, emblem, el('b', { doc, text: name }), score),
    el('div', { doc, className: 'rw hd' }, cell('#'), cell('干员'), sorted, cell('K'), cell('D'), cell('K/D')));
  const rows = [];
  function update(match) {
    text(score, match.scores[team] ?? 0);
    const actors = match.actors.filter(p => p.team === team && !p.isK9).sort(comparePlayers);
    while (rows.length > actors.length) rows.pop().remove();
    actors.forEach((player, i) => {
      if (!rows[i]) {
        rows[i] = el('div', { doc }, cell(i + 1), cell(), cell('', 'sc'), cell(), cell(), cell());
        root.append(rows[i]);
      }
      const row = rows[i], cells = row.children;
      const className = player.isPlayer ? 'rw me' : 'rw';
      if (row.className !== className) row.className = className;
      text(cells[1], player.isPlayer ? '你' : player.name);
      text(cells[2], player.score ?? 0);
      text(cells[3], player.kills ?? 0);
      text(cells[4], player.deaths ?? 0);
      text(cells[5], killDeathRatio(player));
    });
  }
  return { root, update };
}

function scoreTable(doc, match, cooperative, page) {
  const teams = cooperative ? [{ id: 0, name: '抗感染小队' }] : teamLobby({ capacity: match.actors.length });
  const columns = teams.map(({ id, name }) => teamColumn(doc, id, name, teamEmblem(doc, id, page)));
  const root = el('div', { doc, className: 'tbl' }, columns.map(column => column.root));
  function update(next) {
    for (const column of columns) column.update(next);
  }
  update(match);
  return { root, update };
}

export function resultBoard(doc, match) {
  return el('div', { doc, id: 'e-board' }, scoreTable(doc, match, match.cooperative).root);
}

export function pausePage(menus, map, mode, adapter) {
  const page = menus.pages.pause, doc = page.ownerDocument;
  const title = page.querySelector('.kicker'), rule = page.querySelector('#p-board .sech span:last-child');
  const gunsmith = page.querySelector('[data-act="gunsmith"] em');
  const saved = [title, rule, gunsmith].filter(Boolean).map(node => [node, node.textContent]);
  let table;
  return {
    update(match) {
      if (!match) return;
      text(title, mode.name + ' · ' + map.name);
      text(rule, adapter.pauseRule ?? '先到 ' + match.scoreLimit + ' 分');
      text(gunsmith, adapter.gunsmithHint ?? '下局生效 ›');

      // The menu may replace the score strip and table on a return from
      // settings. Reuse current scores and badges, or fill an empty strip.
      const strip = page.querySelector('#p-score');
      let scores = page.querySelectorAll('#p-score b'), clock = page.querySelector('#p-score span');
      if (strip && (scores.length !== 2 || !clock)) {
        scores = [0, 1].map(team => el('b', { doc, className: 't' + team }));
        clock = el('span', { doc });
        strip.replaceChildren(...[teamEmblem(doc, 0, page), scores[0], el('i', { doc, text: '—' }),
          scores[1], teamEmblem(doc, 1, page), clock].filter(Boolean));
      }
      scores.forEach((node, index) => text(node, match.scores[index]));
      const time = Math.max(0, Math.ceil(match.time));
      text(clock, '剩余 ' + Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0'));

      const board = page.querySelector('#p-board-in');
      if (table) table.update(match);
      else table = scoreTable(doc, match, adapter.cooperative, page);
      if (board.firstElementChild !== table.root) board.replaceChildren(table.root);
    },
    dispose() { for (const [node, original] of saved) node.textContent = original; },
  };
}
