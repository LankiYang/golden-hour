// A mounted result borrows the menu's frame loop. The host can still present
// classic rounds on the same page, including when the menu is already open.
const clocks = new WeakMap();

function markReady(page, clock) {
  if (clock.finished) page.setAttribute('aria-busy', 'false');
}

function resetLegacyAnimation(menus) {
  if (menus.rolls) menus.rolls.length = 0;
  menus.endAward = null;
  menus.endT = -1;
}

export function attachReportClock(menus, clock) {
  const page = menus.pages.end;
  releaseReportClock(page);
  clocks.set(page, clock);
  page.setAttribute('aria-busy', String(!clock.finished));
  if (menus.onReportReady) menus.onReportReady();
  else resetLegacyAnimation(menus);
}

export function reportRunning(page) {
  const clock = clocks.get(page);
  return !!clock && !clock.finished;
}

// A finished clock still owns the page. Only an unmounted page should
// fall back to the legacy rank animation.
export function advanceReportClock(page, dt) {
  const clock = clocks.get(page);
  if (!clock) return false;
  if (!clock.finished) {
    clock.update(Math.max(0, dt));
    markReady(page, clock);
  }
  return true;
}

export function revokeReportClock(page) {
  const clock = clocks.get(page);
  if (clock) {
    clock.revoke();
    markReady(page, clock);
  }
}

export function releaseReportClock(page) {
  const clock = clocks.get(page);
  if (!clock) return;
  clocks.delete(page);
  clock.dispose();
  page.removeAttribute('aria-busy');
}

export function clearReportPage(page) {
  releaseReportClock(page);
  // Retain the page and its input delegate, but remove the finished
  // session's personal stats and any outstanding unlock highlights.
  for (const node of page.querySelectorAll('.e-camo.new')) node.classList.remove('new');
  page.replaceChildren();
}

export function installReportClock(menus) {
  if (menus.onReportReady) return;
  // The original controller unconditionally starts and advances its animation
  // inside go() and _frame(). Dispatch only to the owner of this page.
  const start = menus._endStart, frame = menus._endFrame;
  if (start) menus._endStart = function() {
    if (!clocks.has(this.pages.end) && this.endAward) return start.call(this);
  };
  if (frame) menus._endFrame = function(dt) {
    // The first callback can predate show(). Negative time is the host's
    // "finished" sentinel, and would freeze a legacy rank bar at its baseline.
    if (!advanceReportClock(this.pages.end, dt)) return frame.call(this, Math.max(0, dt));
  };
  let visible = menus.page === 'end';
  menus._router?.onVisibilityChange(() => {
    const leaving = visible && menus.page !== 'end';
    visible = menus.page === 'end';
    if (!leaving) return;
    clearReportPage(menus.pages.end);
    resetLegacyAnimation(menus);
  });
}
