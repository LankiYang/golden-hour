import { MatchProgress, watchTrainingOwner } from './online-kills.js';
import { defaultTrainingMode, trainingAdapter } from './training-modes.js';

// The lobby creates one listener per disposable solo worker. The independent
// training page has neither a progress store nor a global event receiver.
export function createHostedTrainingProgress({ account, progression, modeId = defaultTrainingMode, training, onOwnerChange }) {
  const adapter = trainingAdapter(modeId, training);
  let entered = false, playerID, closed = false, stopped = false;

  // Bind this round at loadout selection. The worker can take seconds to
  // issue welcome, during which the account or cloud profile may change.
  const owner = watchTrainingOwner(account, signed => {
    if (!closed && (signed || entered)) onOwnerChange?.(signed);
  });

  // Queue records synchronously in wire order. The account owns sync/retry
  // status, and an unavailable save must not abort the local simulation.
  async function sync(operation) {
    try { await operation(); } catch {}
  }
  // The SDK can discover a different owner during the final upload. Stop
  // accepting events now, but keep watching until the results page closes.
  function stopEvents() {
    if (stopped) return;
    stopped = true;
    if (!playerID || owner.changedAccount) return;
    void sync(() => account.flush());
  }
  function dispose() {
    if (closed) return;
    closed = true;
    try { stopEvents(); } finally { owner.dispose(); }
  }
  const match = new MatchProgress({
    record(mode, count) { void sync(() => account.record(mode, count)); },
    flush: stopEvents,
  }, 'training', progression, () => !closed && !owner.changedAccount);

  function onEvent(event) {
    if (closed || stopped || !event || event.local) return;
    if (event.type === 'welcome') {
      if (entered || event.modeId !== modeId || !event.room ||
          !Number.isSafeInteger(event.id) || event.id <= 0 || owner.changedAccount) return;
      // Co-op still owns private shot totals, but must never join the XP ledger.
      entered = true;
      if (!adapter?.teamProgress) return;
      playerID = event.id;
      return match.event(event, playerID);
    }
    if (!playerID || !Number.isSafeInteger(event.round) || event.round <= 0 ||
        (event.room != null && event.room !== match.room) ||
        (event.progressRound != null && event.progressRound !== event.round)) return;

    // This worker never resumes a different seat or runs a second round.
    // The first countdown/live roster, not a snapshot, sets the kill baseline.
    if (event.type === 'room') {
      if (event.room !== match.room || event.modeId !== modeId ||
          (training && event.modeAdapter !== adapter.clientAdapter) ||
          !Array.isArray(event.players) || (match.round > 0 && event.round !== match.round)) return;
      const me = event.players.find(player => player.id === playerID);
      if (!me || me.bot || ![0, 1].includes(me.team) || !Number.isSafeInteger(me.kills) || me.kills < 0) return;
      if (event.phase === 'over') {
        if (!match.ending || event.winner !== match.ending.winner) return;
      } else if (event.phase !== 'countdown' && event.phase !== 'live') return;
    } else {
      if (match.ending || event.round !== match.round) return;
      if (event.type === 'kill') {
        if (event.killer !== playerID || event.victim === playerID) return;
      } else if (event.type !== 'round-end' || ![-1, 0, 1].includes(event.winner)) return;
    }
    // Never award the previous player's kills or XP to a replacement account.
    if (owner.changedAccount) return;
    const settlement = match.event(event, playerID);
    if (settlement && !owner.changedAccount) return settlement;
  }

  return { onEvent, stopEvents, dispose, get changedAccount() { return owner.changedAccount; } };
}
