import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachReportClock, installReportClock, revokeReportClock, releaseReportClock } from './report-clock.js';

function fixture(t) {
  let visibility;
  const attributes = new Map();
  const page = {
    querySelectorAll: () => [], replaceChildren: t.mock.fn(),
    getAttribute: key => attributes.get(key),
    setAttribute(key, value) { attributes.set(key, value); },
    removeAttribute(key) { attributes.delete(key); },
  };
  const nativeStart = t.mock.fn(), nativeFrame = t.mock.fn();
  const menus = {
    pages: { end: page }, page: 'end', endAward: { old: true }, rolls: [{}],
    _endStart: nativeStart, _endFrame: nativeFrame,
    _router: { onVisibilityChange(callback) { visibility = callback; } },
  };
  installReportClock(menus);
  return { page, menus, nativeStart, nativeFrame, visibility };
}

test('the menu only advances its mounted report and restores the classic path on leave', t => {
  const { page, menus, nativeStart, nativeFrame, visibility } = fixture(t);
  const clock = { update: t.mock.fn(), revoke: t.mock.fn(), dispose: t.mock.fn() };
  attachReportClock(menus, clock);
  menus._endStart();
  menus._endFrame(.01);
  assert.deepEqual(clock.update.mock.calls[0].arguments, [.01]);
  assert.equal(page.getAttribute('aria-busy'), 'true');
  assert.equal(menus.endAward, null);
  assert.equal(menus.rolls.length, 0);
  assert.equal(nativeStart.mock.callCount() + nativeFrame.mock.callCount(), 0);
  clock.finished = true;
  revokeReportClock(page);
  menus._endFrame(.02);
  assert.equal(clock.revoke.mock.callCount(), 1);
  assert.equal(clock.update.mock.callCount(), 1);
  assert.equal(page.getAttribute('aria-busy'), 'false');
  menus.page = null;
  visibility();
  releaseReportClock(page);
  assert.equal(clock.dispose.mock.callCount(), 1);
  assert.equal(page.getAttribute('aria-busy'), undefined);
  assert.equal(page.replaceChildren.mock.callCount(), 1);
  visibility();
  assert.equal(page.replaceChildren.mock.callCount(), 1);
  menus.endAward = { gained: 250 };
  menus._endStart();
  menus._endFrame(-.01);
  assert.equal(nativeStart.mock.callCount(), 1);
  assert.deepEqual(nativeFrame.mock.calls[0].arguments, [0]);
});

test('rebuilding in place disposes the outgoing clock before another result is displayed', t => {
  const { page, menus } = fixture(t);
  const first = { dispose: t.mock.fn() }, last = { finished: true, dispose: t.mock.fn() };
  attachReportClock(menus, first);
  attachReportClock(menus, last);
  assert.equal(first.dispose.mock.callCount(), 1);
  assert.equal(page.getAttribute('aria-busy'), 'false');
  releaseReportClock(page);
  assert.equal(last.dispose.mock.callCount(), 1);
});
