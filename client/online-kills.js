// Only ordered server kill events earn credit. Unreliable snapshots are render
// state, and resumed seats can include kills made by the temporary server AI.
export class OnlineKills {
  constructor(account) {
    this.account = account;
    this.reset();
  }
  reset() {
    this.room = null;
    this.round = -1;
    this.count = 0;
    this.recovering = false;
  }
  event(event, playerID) {
    if (event.type === "welcome") {
      if (event.room !== this.room) {
        this.room = event.room;
        this.round = -1;
        this.count = 0;
      }
      this.recovering = true;
      return;
    }
    if (event.type === "room" && event.room === this.room && Number.isSafeInteger(event.round)) {
      if (event.round < this.round) return;
      if (event.round > this.round) {
        this.round = event.round;
        this.count = 0;
      }
      if (this.recovering) {
        this.count = event.players.find(player => player.id === playerID)?.kills || 0;
        this.recovering = false;
      }
      return;
    }
    if (event.type === "round-start" && Number.isSafeInteger(event.round) && event.round > this.round) {
      this.round = event.round;
      this.count = 0;
      return;
    }
    if (event.round !== this.round || this.recovering) return;
    if (event.type === "kill" && event.killer === playerID && Number.isSafeInteger(event.kills) && event.kills > this.count) {
      const delta = event.kills - this.count;
      this.count = event.kills;
      this.account.record("online", delta);
    }
    if (event.type === "round-end") this.account.flush();
  }
}
