import { socketURL } from "./api-config.js";

// A failed handshake can fall back to another transport. An application
// rejection (expired room, denied identity, etc.) cannot be fixed by retrying.
export function transportOrder(config, resume, previous, platform = globalThis) {
  const rtc = config.rtc && typeof platform.RTCPeerConnection === "function";
  const socket = typeof platform.WebSocket === "function" && socketURL(config);
  const kinds = [];
  if (typeof platform.WebTransport === "function" && !(rtc && config.preferredTransport === "webrtc"))
    kinds.push("webtransport");
  if (rtc) kinds.push("webrtc");
  if (socket) kinds.push("websocket");
  if (resume && kinds.includes(previous)) {
    // Retry the known path first. If UDP has stopped working, try TCP before
    // waiting for a second UDP handshake. Only reorder supported transports.
    const preferred = [previous, "websocket"].filter(kind => kinds.includes(kind));
    return [...new Set([...preferred, ...kinds])];
  }
  return kinds;
}

const DELAYS = [500, 1000, 2000, 4000];
// A PvP seat lasts 20 s. Leave room for 5 s of snapshot silence and the
// watchdog's polling interval before the client detects the interruption.
const RECOVERY_WINDOW_MS = 14000;

export class ReconnectPolicy {
  constructor({
    schedule = (fn, ms) => globalThis.setTimeout(fn, ms),
    cancel = timer => globalThis.clearTimeout(timer),
    delays = DELAYS,
    now = () => performance.now(),
  } = {}) {
    this.schedule = schedule;
    this.cancel = cancel;
    this.delays = delays;
    this.now = now;
    this.reset();
  }
  get remainingMs() {
    return this.expires == null ? RECOVERY_WINDOW_MS : Math.max(0, this.expires - this.now());
  }
  reset() {
    if (this.timer != null) this.cancel(this.timer);
    this.timer = null;
    this.attempt = 0;
    this.expires = null;
    this.token = {};
  }
  retry(connect, failed) {
    if (this.timer != null) return;
    this.expires ??= this.now() + RECOVERY_WINDOW_MS;
    const exhausted = () => failed("恢复连接失败，请重新加入房间。");
    if (this.attempt >= this.delays.length || this.delays[this.attempt] >= this.remainingMs) return exhausted();
    const token = this.token;
    this.timer = this.schedule(async () => {
      if (this.token !== token) return;
      this.timer = null;
      if (!this.remainingMs) return exhausted();
      try {
        await connect();
      } catch (error) {
        if (this.token !== token) return;
        if (error.application) failed(error.message);
        else this.retry(connect, failed);
      }
    }, this.delays[this.attempt++]);
  }
}
