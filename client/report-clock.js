// A mounted result borrows the menu's frame loop. The host can still present
// classic rounds on the same page, including when the menu is already open.
const clocks = new WeakMap();

function markReady(page, clock) {
  if (clock.finished) page.setAttribute('aria-busy', 'false');
}

export function attachReportClock(menus, clock) {
  const page = menus.pages.end;
  releaseReportClock(page);
  if (menus.rolls) menus.rolls.length = 0;
  menus.endAward = null;
  menus.endT = -1;
  clocks.set(page, clock);
  page.setAttribute('aria-busy', String(!clock.finished));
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

export function installReportClock(menus) {
  // The original controller unconditionally starts and advances its animation
  // inside go() and _frame(). Dispatch only to the owner of this page.
  const start = menus._endStart, frame = menus._endFrame;
  if (start) menus._endStart = function() {
    if (!clocks.has(this.pages.end) && this.endAward) return start.call(this);
  };
  if (frame) menus._endFrame = function(dt) {
    const page = this.pages.end, clock = clocks.get(page);
    // The first callback can predate show(). Negative time is the host's
    // "finished" sentinel, and would freeze a legacy rank bar at its baseline.
    if (!clock) return frame.call(this, Math.max(0, dt));
    if (!clock.finished) {
      clock.update(dt);
      markReady(page, clock);
    }
  };
  let visible = menus.page === 'end';
  menus._router?.onVisibilityChange(() => {
    const leaving = visible && menus.page !== 'end';
    visible = menus.page === 'end';
    if (!leaving) return;
    const page = menus.pages.end;
    releaseReportClock(page);
    // Keeping the page element retains its original input delegate. Its
    // contents, including personal stats, belong to the finished session.
    for (const node of page.querySelectorAll('.e-camo.new')) node.classList.remove('new');
    page.replaceChildren();
    menus.endT = -1;
    menus.endAward = null;
    if (menus.rolls) menus.rolls.length = 0;
  });
}
