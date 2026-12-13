import { socketURL } from "./api-config.js";

// A failed handshake can fall back to another transport. An application
// rejection (expired room, denied identity, etc.) cannot be fixed by retrying.
export function transportOrder(config, resume, previous, platform = globalThis) {
  const rtc = config.rtc && typeof platform.RTCPeerConnection === "function";
  const socket = typeof platform.WebSocket === "function" && socketURL(config);
  const kinds = [];
  if (resume && previous === "websocket" && socket) kinds.push("websocket");
  if (typeof platform.WebTransport === "function" && !(rtc && config.preferredTransport === "webrtc"))
    kinds.push("webtransport");
  if (rtc) kinds.push("webrtc");
  if (socket && !kinds.includes("websocket")) kinds.push("websocket");
  return kinds;
}

const DELAYS = [500, 1000, 2000, 4000];

export class ReconnectPolicy {
  constructor({
    schedule = (fn, ms) => globalThis.setTimeout(fn, ms),
    cancel = timer => globalThis.clearTimeout(timer),
    delays = DELAYS,
  } = {}) {
    this.schedule = schedule;
    this.cancel = cancel;
    this.delays = delays;
    this.reset();
  }
  reset() {
    if (this.timer != null) this.cancel(this.timer);
    this.timer = null;
    this.attempt = 0;
    this.token = {};
  }
  retry(connect, failed) {
    if (this.timer != null) return;
    if (this.attempt >= this.delays.length) {
      failed("恢复连接失败，请重新加入房间。");
      return;
    }
    const token = this.token;
    this.timer = this.schedule(async () => {
      if (this.token !== token) return;
      this.timer = null;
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
