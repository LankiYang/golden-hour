import { createMatchMedals } from './match-medals.js';
import { verifiedShots } from "./shot-stats.js";

// One joined seat, including reconnects. Only ordered events reach this
// adapter. Take the counters once, when the corresponding final roster arrives.
export class RoundRecord {
  #performance;
  #seat;
  #round = 0;
  #current;
  #restoring = false;
  #completed;
  #result = null;

  resetRound(round) {
    if (Number.isSafeInteger(round) && round > this.#round) this.#round = round;
    this.#current = this.#completed = this.#result = null;
  }

  #matches(e, id) {
    const seat = this.#seat;
    return !seat || (id === seat.id && (e.room == null || e.room === seat.room) &&
      (e.modeId == null || seat.modeId == null || e.modeId === seat.modeId) &&
      (e.mapId == null || seat.mapId == null || e.mapId === seat.mapId) &&
      (e.mapVersion == null || seat.mapVersion == null || e.mapVersion === seat.mapVersion));
  }

  // A stale start must not erase a pending end. A stale end must not
  // start the next round's outro. Unbound legacy sessions have no counts.
  acceptRoundEvent(e, id) {
    if (e.local) return false;
    if (!this.#seat) return true;
    if (!this.#matches(e, id) || !Number.isSafeInteger(e.round) || e.round <= 0) return false;
    if (e.type === "round-start") return e.round > this.#round;
    const current = this.#current;
    if (this.#restoring || !current || current.end || e.round !== this.#round ||
        (e.id != null && e.id !== id) || (e.progressRound != null && e.progressRound !== current.progressRound) ||
        e.modeState?.matchFinished === false) return false;
    // Even a missing field on an older server consumes the one end event.
    current.end = { stats: verifiedShots(e.shotStats), winner: e.winner };
    return true;
  }

  elimination(e, id) {
    const current = this.#current;
    if (this.#restoring || !current || current.end || !this.#matches(e, id) ||
        (e.round != null && e.round !== this.#round) ||
        (e.progressRound != null && e.progressRound !== current.progressRound)) return;
    this.#performance.tracker.elimination(e, id);
  }

  event(e, id) {
    this.#result = null;
    if (e.local || !Number.isSafeInteger(id) || id <= 0 || !this.#matches(e, id)) return;
    if (e.type === "welcome") {
      if (e.id !== id || !e.room || typeof e.room !== "string") return;
      this.#seat ??= { id, room: e.room, modeId: e.modeId, mapId: e.mapId, mapVersion: e.mapVersion };
      this.#restoring = true;
      this.#completed = this.#current && e.completedShots?.round === this.#round
        ? verifiedShots(e.completedShots) : null;
      return;
    }
    if (!this.#seat || !Number.isSafeInteger(e.round) || e.round <= 0 || e.round < this.#round ||
        e.room !== this.#seat.room || !Array.isArray(e.players)) return;
    const me = e.players.find(p => p?.id === id);
    if (!me || me.bot || me.connected === false) return;
    if (e.round > this.#round) this.resetRound(e.round);
    const progressRound = e.progressRound ?? e.round;
    if (!Number.isSafeInteger(progressRound) || progressRound <= 0 || progressRound > e.round) return;
    if (e.phase === "countdown" || e.phase === "live") {
      // Defusal can span several combat rounds with one cumulative report.
      if (!this.#current || this.#restoring) {
        if (this.#performance?.progressRound !== progressRound) {
          const stat = { medals: {}, streak: 0 };
          this.#performance = { progressRound, stat, tracker: createMatchMedals(stat) };
        }
        this.#performance.tracker.baseline(me);
        this.#current = { progressRound, end: this.#current?.end };
      }
    } else if (e.phase === "over" && this.#current?.progressRound === progressRound) {
      const { end } = this.#current;
      if (e.modeState?.matchFinished !== false && (end?.winner == null || end.winner === e.winner)) {
        const { stat } = this.#performance;
        const best = e.modeState?.personal?.[id]?.bestChain;
        this.#result = {
          shots: end ? end.stats : this.#completed,
          performance: { medals: { ...stat.medals }, streak: Number.isSafeInteger(best) && best >= 0 ? best : stat.streak },
        };
      }
      this.#current = null;
    }
    this.#restoring = false;
    this.#completed = null;
  }

  take() {
    const result = this.#result;
    this.#result = null;
    return result;
  }
}
