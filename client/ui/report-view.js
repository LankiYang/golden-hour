import { attachReportClock } from '../report-clock.js';
import { startReportAnimation } from './report-animation.js';
import { resultBoard } from '../match-pause-board.js';
import { reportFrame } from './report-frame.js';
import { growthColumn } from './report-growth.js';
import { performanceColumn } from './report-performance.js';
import { installReportTabs } from './report-tabs.js';

// Reuse the page itself so its host keeps keyboard, gamepad and click ownership.
// This renderer only consumes a finished round. It never awards or saves XP.
export function renderReport(page, data) {
  const doc = page.ownerDocument;
  const nodes = reportFrame(doc, data, {
    growth: growthColumn(doc, data),
    performance: performanceColumn(doc, data),
    board: resultBoard(doc, data.match),
  });
  // An outgoing classic round can have pending unlock cues on a detached row.
  for (const row of page.querySelectorAll('.e-camo.new')) row.classList.remove('new');
  page.replaceChildren(...nodes);
  installReportTabs(page, { cooperative: data.match.cooperative });
}

// The caller owns the match transition. Neither this view nor its animation
// may invoke the award hook, change accounts or dispatch another onMatchEnd.
export function mountReport(menus, data) {
  const page = menus.pages.end;
  renderReport(page, data);
  const animation = startReportAnimation(page, {
    award: data.award,
    sound: name => menus.cb?.sound?.(name),
    reducedMotion: page.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    speed: menus.slow,
  });
  attachReportClock(menus, animation);
}
