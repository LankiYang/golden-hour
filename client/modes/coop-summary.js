// The native end page is rebuilt on every result. Project only verified
// final room data; the co-op modes have no PvP or training XP award.
export function renderCoopSummary(page, room, summary, id) {
  const cordon = room.modeId === 'cordon' || room.modeId === 'cordon-relay';
  page.querySelector('.coop-end-summary')?.remove();
  const heading = page.querySelector('.e-k');
  if (heading) heading.textContent = cordon ? room.mapName + ' · ' + room.modeName : '灰港隔离区 · 合作僵尸';
  const verdict = page.querySelector('.e-t');
  if (verdict && summary?.result && !cordon) verdict.textContent = summary.result;
  if (cordon) {
    page.querySelector('.tbl > .t1')?.remove();
    const team = page.querySelector('.tbl > .t0 .th b');
    if (team) team.textContent = '抗感染小队';
    const score = page.querySelector('.tbl > .t0 .th em');
    if (score) score.textContent = [...page.querySelectorAll('.tbl .rw .sc')].reduce((sum, cell) => sum + Number(cell.textContent), 0);
    const label = page.querySelector('.e-col:nth-child(2) .sech span:last-child');
    if (label) label.textContent = room.modeName;
  }
  const boardLabel = page.querySelector('.e-col:last-child .sech span:last-child');
  if (boardLabel) boardLabel.textContent = cordon ? '抗感染小队' : '灰港行动小队';
  const personal = summary?.personal?.[id];
  if (personal && heading) {
    const row = page.ownerDocument.createElement('p');
    row.className = 'coop-end-summary';
    row.textContent = cordon ? `第 ${summary.wave} 波 · 协助 ${personal.assists} · 救援 ${personal.rescues} · 最高连杀 ${personal.bestChain} · 滑铲踢击 ${personal.kicks}` : `第 ${Math.min(8, summary.wave)} 波 · ${personal.extracted ? '已撤离' : '未撤离'} · 协助 ${personal.assists} · 救援 ${personal.rescues} · 设备 ${personal.objectives}/2`;
    if (cordon) {
      row.textContent = summary.result + ' · ' + row.textContent;
      page.querySelector('.e-rule')?.after(row);
    } else heading.after(row);
  }
}
