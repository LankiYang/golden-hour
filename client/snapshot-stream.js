import { ONLINE_TIMING } from './session-timing.js';
import { STEP, clamp } from "./simulation.js";

const HISTORY_SIZE = 12;
const CLOCK_PERIOD = 2 ** 32; // Server uptime in unsigned milliseconds.

const INITIAL_EVENT_TYPES = new Set(["shot", "damage", "kill"]);
const INITIAL_EVENT_LIMIT = 64;
const INITIAL_EVENT_MAX_AGE = 1500;

// Reliable events may precede the first usable datagram. One stream belongs
// to one round on one connection, including its interpolation clock.
export class SnapshotStream {
  constructor(delay = ONLINE_TIMING.interpolationMs) {
    this.delay = delay;
    this.history = [];
    this.initialEvents = [];
    this.reset();
  }
  reset() {
    this.history.length = 0;
    this.initialEvents.length = 0;
    this.renderTime = null;
    this.timeBase = 0;
    this.lastViewTick = 0;
    this.ready = false;
  }
  defer(event, now) {
    if (this.ready) return false;
    // A spawn predating the baseline must not mark the local player dead.
    if (event.type === "spawn") return true;
    if (!INITIAL_EVENT_TYPES.has(event.type)) return false;
    const queue = this.initialEvents;
    if (queue.length >= INITIAL_EVENT_LIMIT) {
      const cosmetic = queue.findIndex(item => item.event.type === "shot");
      if (cosmetic >= 0) queue.splice(cosmetic, 1);
      else if (event.type === "shot") return true;
      else queue.shift();
    }
    queue.push({ event, received: now });
    return true;
  }
  flush(now, apply) {
    if (this.ready) return;
    this.ready = true;
    const queue = this.initialEvents;
    this.initialEvents = [];
    for (const item of queue) {
      if (now - item.received <= INITIAL_EVENT_MAX_AGE) apply(item.event);
    }
  }
  push(snapshot, now) {
    // Both transports filter old ticks. A uint32 millisecond rollover can
    // still happen mid-round on a long-running server. Unwrap in history
    // only, keeping the packet and the tick counter on their own clocks.
    const previous = this.history.at(-1);
    let time = this.timeBase + snapshot.time;
    if (previous && previous.time - time > CLOCK_PERIOD / 2) {
      this.timeBase += CLOCK_PERIOD;
      time += CLOCK_PERIOD;
    }
    // Build this index once per datagram instead of searching for each actor
    // on every rendered frame. The packet itself stays untouched.
    const byId = new Map();
    for (const player of snapshot.players) byId.set(player.id, player);
    this.history.push({ ...snapshot, time, received: now, byId });
    if (this.history.length > HISTORY_SIZE) this.history.shift();
    return byId;
  }
  timeAt(now) {
    const latest = this.history.at(-1);
    if (!latest) return null;
    const desired = latest.time + (now - latest.received) - this.delay;
    // Delayed packets must not rewind an actor already shown to the viewer.
    this.renderTime = Math.max(this.renderTime ?? -Infinity, Math.min(latest.time, desired));
    return this.renderTime;
  }
  viewTick(now, fallback) {
    const latest = this.history.at(-1);
    if (!latest) return fallback;
    const target = this.timeAt(now);
    const behind = Math.round(Math.max(0, latest.time - target) / (1000 * STEP));
    let tick = Math.max(this.lastViewTick, latest.tick - behind);
    // A stalled host can advance wall time faster than its simulation.
    // Never rewind behind a frame already reached by the render clock.
    // Before the first buffered frame, keep the configured startup delay.
    for (let i = this.history.length - 1; i >= 0; i--) {
      const frame = this.history[i];
      if (frame.tick <= tick) break;
      if (frame.time <= target) {
        tick = frame.tick;
        break;
      }
    }
    this.lastViewTick = tick;
    return tick;
  }
  sample(now) {
    const history = this.history;
    if (!history.length) return null;
    const target = this.timeAt(now);
    let i = history.length - 1;
    while (i > 1 && history[i - 1].time >= target) i--;
    const a = history[Math.max(0, i - 1)], b = history[i];
    const t = clamp((target - a.time) / (b.time - a.time || 1), 0, 1);
    return { a, b, t };
  }
}
