import { isKnownWeapon } from "./weapon-catalog.js";

export function trainingIdentity(account) {
  if (account.state?.status !== "ready" || account.state.authenticated === false) return null;
  return account.identityKey ?? account.state.uid ?? null;
}

// A training round uses the guest save until a cloud profile is ready.
// Even a brief change (including A -> guest -> A) ends the original binding.
export function watchTrainingOwner(account, onChange) {
  const owner = trainingIdentity(account);
  let changed = false, closed = false;
  function dispose() {
    if (closed) return;
    closed = true;
    account.removeEventListener?.('change', check);
  }
  function check() {
    if (closed || owner === trainingIdentity(account)) return;
    changed = true;
    dispose();
    onChange?.(owner != null);
  }
  account.addEventListener?.('change', check);
  return { get changedAccount() { check(); return changed; }, dispose };
}

// Only ordered server kill events earn credit. Unreliable snapshots are render
// state, and resumed seats can include kills made by the temporary server AI.
export class MatchProgress {
  constructor(account, channel, progression, canCredit = () => true) {
    this.canCredit = canCredit;
    this.channel = channel;
    this.progression = progression;
    this.account = account;
    this.reset();
  }
  reset() {
    this.room = null;
    this.recovering = false;
    this.settled = -1;
    this.beginRound(-1);
  }
  beginRound(round) {
    this.round = round;
    this.count = 0;
    this.earnedScore = 0;
    this.confirmedKills = Object.create(null);
    this.ending = null;
  }
  event(event, playerID) {
    if (!this.canCredit()) return;
    // Objective modes may retain cumulative stats across several combat rounds.
    if (Number.isSafeInteger(event.progressRound)) event = { ...event, round: event.progressRound };
    if (event.type === "welcome") {
      if (event.room !== this.room) {
        this.room = event.room;
        this.beginRound(-1);
        this.settled = -1;
      }
      // A resume can land between round-end and its final roster.
      this.recovering = true;
      return;
    }
    if (event.type === "room" && event.room === this.room && Number.isSafeInteger(event.round)) {
      if (event.round < this.round) return;
      if (event.round > this.round) this.beginRound(event.round);
      if (this.recovering) {
        this.count = Math.max(this.count, event.players.find(player => player?.id === playerID)?.kills ?? 0);
        this.recovering = false;
      }
      if (this.progression && this.ending?.round === this.round && event.phase === "over" && this.settled !== this.round) {
        const me = event.players.find(player => player?.id === playerID);
        if (me) {
          this.settled = this.round;
          const won = this.ending.winner === me.team;
          const award = this.progression.finish(this.earnedScore, won);
          if (!this.canCredit()) return;
          this.account.flush();
          if (!this.canCredit()) return;
          return { room: event.room, round: this.round, score: this.earnedScore, won, award };
        }
      }
      return;
    }
    if (event.type === "round-start" && Number.isSafeInteger(event.round) && event.round > this.round) {
      this.beginRound(event.round);
      return;
    }
    if (event.round !== this.round || this.recovering) return;
    if (event.type === "kill" && event.killer === playerID && Number.isSafeInteger(event.kills) && event.kills > this.count) {
      const delta = event.kills - this.count;
      this.count = event.kills;
      // Current authoritative PvP awards 100 score per confirmed kill. Keep
      // resume/AI baselines out of XP as well as out of the kill leaderboard.
      this.earnedScore += delta * 100;
      this.account.record(this.channel, delta);
      // Saving can synchronously notify account listeners. Recheck ownership
      // before forwarding the same event to another persistence hook.
      if (!this.canCredit()) return;
      const challenge = isKnownWeapon(event.weapon) &&
        typeof event.ads === "boolean" && Number.isFinite(event.range)
        ? { ads: event.ads, hipfire: !event.ads, longshot: event.range >= 35, multikill: event.multikill === true }
        : null;
      this.progression?.kill(event.weapon, event.head, delta, challenge);
      // A gap in the cumulative total cannot identify the earlier weapons.
      // The native report, like the growth rules, credits only this event.
      if (this.canCredit() && isKnownWeapon(event.weapon))
        this.confirmedKills[event.weapon] = (this.confirmedKills[event.weapon] ?? 0) + 1;
    }
    if (event.type === "round-end") {
      this.ending = event;
      if (!this.progression) this.account.flush();
    }
  }
}

export class OnlineKills extends MatchProgress {
  constructor(account) {
    super(account, "online", undefined, () => !this.changedAccount);
  }
  reset() {
    super.reset();
    if (this.checkOwner) this.account.removeEventListener?.("change", this.checkOwner);
    this.checkOwner = null;
    this.changedAccount = false;
    this.playerID = null;
    this.combatRound = -1;
    this.phase = null;
  }
  // Bind the authenticated hello before asynchronous map/transport setup.
  // A switch back to the same UID cannot revive this connection's credit.
  bindOwner(uid = this.identity()) {
    if (this.checkOwner) return;
    const status = this.account.state?.status;
    this.checkOwner = () => {
      if (uid !== this.identity() || status !== this.account.state?.status || (!uid && this.account.isToy))
        this.changedAccount = true;
    };
    this.account.addEventListener?.("change", this.checkOwner);
    this.checkOwner();
  }
  identity() {
    const account = this.account;
    if (account.state?.authenticated === false) return "";
    if ("onlineIdentityKey" in account) return account.onlineIdentityKey ?? "";
    return account.identityKey ?? account.state?.uid ?? "";
  }
  event(event, playerID) {
    if (!event || event.local || !Number.isSafeInteger(playerID) || playerID <= 0) return;
    if (!["welcome", "room", "round-start", "kill", "round-end"].includes(event.type)) return;
    if (event.type === "welcome") {
      if (!event.room || typeof event.room !== "string" || (event.id != null && event.id !== playerID) ||
          (this.room && (this.room !== event.room || this.playerID !== playerID))) return;
      // Standalone consumers without a RoomSession bind on the first welcome.
      if (!this.checkOwner) this.bindOwner();
      this.playerID = playerID;
    } else if (!this.room || this.playerID !== playerID || (event.room != null && event.room !== this.room)) return;
    this.checkOwner();
    if (this.changedAccount) return;
    if (event.type === "welcome") return super.event(event, playerID);

    // A defusal match has one cumulative progressRound across combat rounds.
    const round = event.progressRound ?? event.round;
    if (!Number.isSafeInteger(event.round) || event.round < this.combatRound ||
        !Number.isSafeInteger(round) || round < 0 || round < this.round || round > event.round) return;
    if (event.type === "room") {
      if (event.room !== this.room || !Array.isArray(event.players)) return;
      const me = event.players.find(player => player?.id === playerID);
      if (!me || me.bot || me.connected === false || !Number.isSafeInteger(me.kills) || me.kills < 0) return;
      if (event.phase === "over" && this.ending?.round === round &&
          (event.round !== this.combatRound || me.kills < this.count || ![0, 1].includes(me.team) ||
           event.modeState?.matchFinished === false || (event.winner != null && event.winner !== this.ending.winner))) return;
      // Missing round-start on reconnect must not backfill AI kills.
      if (round > this.round) this.recovering = true;
      this.combatRound = event.round;
      this.phase = event.phase;
    } else if (event.type === "round-start") {
      if (this.recovering || event.round <= this.combatRound || round <= 0) return;
      this.combatRound = event.round;
      this.phase = "countdown";
    } else {
      if (this.recovering || this.ending || round <= 0 || round !== this.round ||
          this.phase === "lobby" || this.phase === "over") return;
      if (event.type === "kill" && event.victim === playerID) return;
      if (event.type === "round-end") {
        if (this.progression && ![-1, 0, 1].includes(event.winner)) return;
        this.combatRound = event.round;
      }
    }
    return super.event(event, playerID);
  }
}
