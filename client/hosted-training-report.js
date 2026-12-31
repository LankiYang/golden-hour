import { createMatchMedals } from './match-medals.js';
import { renderCoopSummary } from './modes/coop-summary.js';
import { showRoundResult, showReportNotice, hideShotStats } from './round-hud.js';
import { isKnownWeapon, PRIMARY_WEAPON_IDS } from './weapon-catalog.js';
import { mountReport } from './ui/report-view.js';
import { releaseReportClock } from './report-clock.js';
import { verifiedShots } from './shot-stats.js';

// The host owns the end page and its input handlers. Only the confirmed
// settlement can supply career data to the independent presentation.
function present(hud, data) {
  const menus = hud.menus, page = menus.pages.end;
  mountReport(menus, data);
  try {
    // Restores menu input, unlocks the pointer and transitions the host to over.
    hud.cb.onMatchEnd(data.outcome, data.match, data.award);
  } catch (error) {
    releaseReportClock(page);
    throw error;
  }
}

export function createMatchReport({
  ctx, bridge, cooperative = false, networked = false, classic = false, primary = ctx.settings?.primary, swatches,
  heading, boardRule, deployedPrimary, onUnlock, renderResult = present,
}) {
  const { hud } = ctx;
  const stat = { medals: {}, streak: 0, unlocked: [], base: null };
  const liveStats = { shots: 0, hits: 0, head: 0 };
  let confirmedShots;
  const medals = createMatchMedals(stat, { networked, classic });
  const confirmedKills = Object.create(null);
  let unbind, id, roomID, round, shot, ended = false, closed = false;

  function dispose() {
    if (closed) return;
    closed = true;
    unbind?.();
    unbind = null;
  }

  function onEvent(e) {
    if (closed || ended) return;
    if (e.type === 'welcome' && !id) {
      if (e.local || !e.room || !Number.isSafeInteger(e.id) || e.id <= 0) return;
      id = e.id;
      roomID = e.room;
      if (!cooperative) stat.base = structuredClone(bridge?.readProfile?.()?.weapons ?? null);
      if (!cooperative) unbind = bridge?.bindMatchEvents?.({
        credit(weapon) {
          if (!closed) confirmedKills[weapon] = (confirmedKills[weapon] ?? 0) + 1;
        },
        unlock(item) {
          if (closed) return;
          if (item.camo) stat.unlocked.push(item);
          if (!ended) onUnlock?.(item);
        },
      });
      return;
    }
    if (!id || (e.room != null && e.room !== roomID)) return;
    if (!round && !e.local && (e.type === 'room' || e.type === 'round-start') &&
        Number.isSafeInteger(e.round) && e.round > 0) round = e.round;
    if (!round || (e.round != null && e.round !== round)) return;
    if (e.type === 'round-end') {
      if (e.local || e.round !== round || (e.id != null && e.id !== id) ||
          (e.progressRound != null && e.progressRound !== round)) return;
      // A solo worker serves only this seat. NetworkReport also handles
      // resumed sessions and supplies its verified counters at display time.
      if (!networked) confirmedShots = verifiedShots(e.shotStats);
      ended = true;
      return;
    }
    if (e.type === 'kill' || cooperative && e.type === 'zombie-hit' || classic && e.type === 'k9') medals.elimination(e, id);
    if (e.type === 'kill' && e.victim === id && !e.local) shot = null;

    // Keep predicted effects confined to the live pause projection. An ACK
    // can also acknowledge a rejected request or a cancelled buffered shot.
    if (e.type === 'shot' && e.local && e.id === id && isKnownWeapon(e.weapon)) {
      liveStats.shots++;
      shot = { weapon: e.weapon, hit: false, head: false };
    }
    if (classic && e.type === 'k9' && e.action === 'hit' && e.killer === id && shot && !shot.hit) {
      liveStats.hits++;
      shot.hit = true;
    }
    const hit = e.type === 'damage' ? e.id !== id : cooperative && e.type === 'zombie-hit';
    if (hit && e.attacker === id && shot && e.weapon === shot.weapon) {
      if (!shot.hit) { liveStats.hits++; shot.hit = true; }
      if (e.head && !shot.head) { liveStats.head++; shot.head = true; }
    }
  }

  // Keep the native player and match untouched. The pause page needs live
  // counters, but the final roster includes a kill that can beat the last tick.
  function project(state) {
    const { room, me } = state ?? {};
    if (!me || !room?.players?.length || me.id !== id || room.room !== roomID ||
        (round && room.round !== round)) return null;
    const final = room.phase === 'over';
    const snapshots = new Map((state.players ?? []).map(p => [p.id, p]));
    snapshots.set(id, me);
    const actors = room.players.map(seat => {
      const live = snapshots.get(seat.id);
      const { kills, deaths, score } = final ? seat : live ?? seat;
      return { id: seat.id, name: seat.name, team: networked ? seat.team : Number(seat.team !== me.team),
        kills, deaths, score, isPlayer: seat.id === id, alive: !!live?.alive };
    });
    const player = actors.find(actor => actor.isPlayer);
    if (!player) return null;
    if (!networked && !final && state.phase !== 'over') player.stats = { ...liveStats };
    if (!networked && final && confirmedShots && (room.progressRound == null || room.progressRound === round)) {
      const seat = room.players.find(p => p.id === id);
      if (!seat.bot && seat.connected !== false && [0, 1].includes(seat.team) && seat.team === me.team)
        player.stats = { ...confirmedShots };
    }
    if (cooperative) {
      // The room's first counter is an elimination count. The co-op board
      // displays the sum of individual scores, including objective bonuses.
      const best = room.modeState?.personal?.[id]?.bestChain;
      if (final && Number.isSafeInteger(best) && best >= 0) stat.streak = best;
      player.streak = final ? stat.streak : state.coop?.self?.chain ?? 0;
    } else player.streak = medals.streak;
    const scores = final ? room.scores ?? state.scores : state.scores;
    // Online team colours follow the viewer via CSS. The team name, emblem
    // and score must stay with the same server ID in the lobby and both menus.
    const first = networked ? 0 : me.team;
    const board = cooperative ? [actors.reduce((sum, p) => sum + (p.score || 0), 0), 0]
      : [scores[first], scores[1 - first]];
    return { player, actors, cooperative, scores: board,
      scoreLimit: room.scoreLimit ?? state.scoreLimit, time: state.timeLeft, state: state.phase };
  }

  function show(state, settlement, changedAccount = false, shotStats) {
    if (closed || state?.phase !== 'over') return false;
    const match = project(state);
    if (!match) return false;
    const { room, me } = state;
    if (networked && room.phase === 'over' && !changedAccount && shotStats)
      match.player.stats = { ...shotStats };
    if (changedAccount) delete match.player.stats;
    const winner = room.phase === 'over' ? room.winner ?? state.winner : state.winner;
    const outcome = winner < 0 ? -1 : Number(winner !== me.team);
    // A timeout may open this view with just the last snapshot. Only reuse
    // the award that belongs to a confirmed final roster of this round.
    const award = !changedAccount && !cooperative && room.phase === 'over' && settlement && settlement.room === room.room &&
      settlement.round === room.round ? settlement.award : undefined;
    try {
      if (!award) {
        stat.base = null;
        stat.unlocked.length = 0;
      }
      const score = award ? settlement.score : undefined;
      const render = result => renderResult(hud, {
        ...result, match, stat, swatches, heading, boardRule, confirmedKills: award ? confirmedKills : undefined,
        primary: PRIMARY_WEAPON_IDS.includes(me.weapon) ? me.weapon : deployedPrimary?.() ?? primary,
        profile: award ? bridge?.reportProfile?.() : undefined,
      });
      showRoundResult({ hud, audio: ctx.audio, match }, { ready: true, result: { outcome, award, score } }, render);
      const page = hud.menus?.pages?.end;
      if (!match.player.stats) hideShotStats(page);
      if (cooperative) {
        if (page) renderCoopSummary(page, room, room.modeState, me.id);
        return true;
      }
      if (!award) showReportNotice(page, changedAccount, hud.menus);
      return true;
    } finally { dispose(); }
  }

  return { onEvent, baseline: medals.baseline, project, show, dispose };
}

export { createMatchReport as createHostedTrainingReport };
