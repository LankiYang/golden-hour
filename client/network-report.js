import { setTeamPerspective } from './allegiance.js';
import { createMatchReport } from './hosted-training-report.js';
import { hideShotStats, showReportNotice } from './round-hud.js';
import { pausePage } from './match-pause-board.js';
import { teamLobby } from './modes/team-lobby.js';
import { verifiedShots } from './shot-stats.js';

const counter = value => Number.isSafeInteger(value) && value >= 0;

// This adapter only presents one round. RoomSession owns the connection,
// reliable progression events and the one completed settlement.
export function createNetworkReport({
  runtime, bridge, account, map, mode, adapter, cooperative = adapter.cooperative, router, changedAccount, deployedPrimary, notifications, renderResult,
}) {
  const { ctx } = runtime;
  const { menus } = ctx.hud;
  const body = menus.pages.pause.ownerDocument?.body ?? globalThis.document?.body;
  const previousTeam = body?.dataset.teamView;
  const page = pausePage(menus, map, mode, adapter);
  const report = createMatchReport({
    ctx, bridge, cooperative, networked: true, deployedPrimary, swatches: runtime.swatches,
    renderResult, onUnlock: item => { if (!changed && !closed) notifications?.unlock?.(item); },
    heading: mode.name + ' · ' + map.name, boardRule: adapter.pauseRule,
  });
  const identity = () => account?.state?.authenticated === false ? null :
    account?.onlineIdentityKey ?? account?.identityKey ?? account?.state?.uid ?? null;
  const owner = identity(), status = account?.state?.status;
  let id, roomID, round, room, paused, recovering = true, changed = false, shown = false, closed = false;
  let displayed, shotStats, completed;
  function revoke() {
    if (!displayed || displayed.page !== menus.pages.end || displayed.title !== displayed.page.firstElementChild) return;
    if (cooperative) hideShotStats(displayed.page);
    else showReportNotice(displayed.page, true, menus);
  }
  function checkOwner() {
    // The authenticated connection spans the lobby and all rounds. A switch
    // before this report was created still disqualifies the old connection.
    if (changed || (!changedAccount?.() && owner === identity() && account?.state?.status === status)) return;
    changed = true;
    notifications?.clearUnlocks?.();
    shotStats = null;
    revoke();
  }
  checkOwner();
  account?.addEventListener?.('change', checkOwner);

  function event(e) {
    if (closed || shown || room?.phase === 'over' || !e || e.local ||
        (e.room != null && roomID && e.room !== roomID) ||
        (e.mapId != null && e.mapId !== map.id) || (e.modeId != null && e.modeId !== mode.id)) return;
    if (e.type === 'welcome') {
      if (!e.room || !Number.isSafeInteger(e.id) || e.id <= 0 || (id && id !== e.id)) return;
      id = e.id;
      roomID = e.room;
      // A resumed seat can miss round-end altogether. Statistics carried
      // by welcome may fill the display only, never replay a reward event.
      completed = e.completedShots;
      recovering = true;
      report.onEvent(e);
      return;
    }
    if (!id || (round && e.round != null && e.round !== round)) return;
    if (e.type === 'round-start' && Number.isSafeInteger(e.round) && e.round > 0) {
      round = e.round;
      return;
    }
    if (e.type === 'room') {
      if (e.room !== roomID || !Number.isSafeInteger(e.round) || e.round <= 0 ||
          !['countdown', 'live', 'over'].includes(e.phase) || !Array.isArray(e.players)) return;
      const seat = e.players.find(p => p?.id === id);
      if (!seat || seat.bot || seat.connected === false || ![0, 1].includes(seat.team) ||
          !counter(seat.kills) || !counter(seat.deaths)) return;
      if (e.phase === 'over' && (![-1, 0, 1].includes(e.winner) || !counter(e.scores?.[0]) ||
          !counter(e.scores[1]) || !e.players.every(p => counter(p?.score) && counter(p.kills) && counter(p.deaths)))) return;
      // A late join or a resume does not receive another round-start.
      round = e.round;
      // Late datagrams may still refresh the lobby while the outro plays.
      room = e.phase === 'over' ? { ...e, scores: [e.scores[0], e.scores[1]], players: e.players.map(p => ({ ...p })) } : e;
      if (recovering) {
        report.baseline(seat);
        checkOwner();
        if (!changed && e.phase === 'over' && completed?.round === round && shotStats === undefined)
          shotStats = verifiedShots(completed);
        completed = null;
      }
      recovering = false;
      setTeamPerspective(body, seat.team);
      report.onEvent(e);
      return;
    }
    if (recovering) return;
    if (e.type === 'kill' || e.type === 'round-end') {
      if (e.round !== round || (e.progressRound != null && e.progressRound !== round)) return;
      if (e.type === 'round-end') {
        if (e.id != null && e.id !== id) return;
        checkOwner();
        // Only the first private end event on this room's reliable stream
        // can supply these counters. Older servers omit the field entirely.
        if (shotStats === undefined) shotStats = verifiedShots(e.shotStats);
      }
      report.onEvent(e);
    } else if (cooperative && e.type === 'zombie-hit') report.onEvent(e);
  }

  function projection(state) {
    if (!room || (state?.me && state.me.id !== id) ||
        (state?.room && (state.room.room !== roomID || state.room.round !== round))) return;
    // The final reliable roster can arrive before the first snapshot, or
    // between the last snapshot and the deciding elimination.
    const seat = room.players.find(p => p.id === id);
    const me = { ...(state?.me ?? seat), team: seat.team };
    return { ...state, room, me, phase: room.phase === 'over' ? 'over' : state?.phase ?? room.phase,
      scores: state?.scores ?? room.scores, timeLeft: state?.timeLeft ?? 0 };
  }

  function pause(state) {
    if (closed || shown) return false;
    const view = projection(state);
    if (!view || view.phase === 'over') return false;
    paused = state;
    page.update(report.project(view));
    return true;
  }
  // The native controller repopulates its board on every return from settings,
  // the gunsmith or the room. Replace it immediately with the current roster.
  const offPage = router?.onVisibilityChange(() => {
    if (paused && menus.page === 'pause') pause(paused);
  });

  function show(state, settlement) {
    if (closed || shown || room?.phase !== 'over') return false;
    const view = projection(state);
    if (!view) return false;
    checkOwner();
    shown = true;
    paused = null;
    const result = !changed && !cooperative && !recovering && settlement?.room === roomID &&
      settlement.round === round ? settlement : undefined;
    const alreadyChanged = changed;
    if (!report.show(view, result, changed, shotStats)) return false;
    const end = menus.pages.end;
    if (!end || closed) return true;
    // The host may refresh the account synchronously while presenting the UI.
    checkOwner();
    displayed = { page: end, title: end.firstElementChild };
    if (!alreadyChanged && changed) revoke();
    function label(selector, value) {
      const el = end.querySelector(selector);
      if (el) el.textContent = value;
    }
    if (cooperative) return true;
    label('.e-k', mode.name + ' · ' + map.name);
    label('.e-cols > .e-col:nth-child(2) > .sech span:last-child', teamLobby(room)[view.me.team].name);
    if (adapter.pauseRule) label('.e-col:last-child .sech span:last-child', adapter.pauseRule);
    return true;
  }

  function dispose() {
    if (closed) return;
    closed = true;
    displayed = paused = room = null;
    offPage?.();
    account?.removeEventListener?.('change', checkOwner);
    report.dispose();
    page.dispose();
    setTeamPerspective(body, Number(previousTeam));
  }

  return { event, pause, show, dispose };
}
