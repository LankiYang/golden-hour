import { apiOrigin } from "./api-config.js";

export const ROOM_CODE_LENGTH = 8;
// Room entry is a fixed credential, never free-form content. Strip anything
// that is not a hexadecimal room-code character and cap it at eight.
export function normalizeRoomCode(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-F0-9]/g, "").slice(0, ROOM_CODE_LENGTH);
}
export function isRoomCode(value) {
  return /^[A-F0-9]{8}$/.test(value);
}

// Matchmaking belongs to the server, including replacement of an active bot.
export function joinHello(mode, name, room, isPublic = true) {
  if (mode === "quick") return { name, quick: true };
  if (mode === "create") return { name, create: true, public: isPublic };
  return { name, room };
}

export class RoomDirectory {
  constructor({ origin, pageURL, onChange, EventSource = globalThis.EventSource }) {
    this.origin = origin;
    this.pageURL = pageURL;
    this.onChange = onChange;
    this.EventSource = EventSource;
    this.active = false;
    this.generation = 0;
    this.source = null;
  }
  setActive(active) {
    if (active === this.active) return;
    this.active = active;
    this.close();
    if (active) this.open();
  }
  retry() {
    this.close();
    if (this.active) this.open();
  }
  close() {
    this.generation++;
    this.source?.close();
    this.source = null;
  }
  open() {
    const generation = this.generation;
    this.onChange({ state: "loading", rooms: [] });
    let approved;
    const offline = (message) => {
      const trustURL = approved && approved !== new URL(this.pageURL).origin && approved.startsWith("https:")
        ? new URL("/api/health", approved).href : null;
      this.onChange({ state: "offline", rooms: [], message, trustURL });
    };
    try {
      approved = apiOrigin(this.origin, this.pageURL);
      if (typeof this.EventSource !== "function") throw Error("当前浏览器不支持实时房间列表。");
      const source = new this.EventSource(new URL("/api/rooms/events", approved).href, { withCredentials: false });
      this.source = source;
      const current = () => this.active && generation === this.generation && source === this.source;
      source.addEventListener("rooms", (event) => {
        if (!current()) return;
        try {
          const data = JSON.parse(event.data);
          if (data?.type !== "rooms" || !Array.isArray(data.rooms) || !data.rooms.every((room) =>
            room && /^[A-F0-9]{8}$/.test(room.room) && typeof room.hostName === "string" &&
            ["lobby", "countdown", "live", "over"].includes(room.phase) && room.capacity === 10 &&
            Number.isInteger(room.humans) && room.humans > 0 && room.humans <= 10 &&
            Number.isInteger(room.bots) && room.bots >= 0 && room.bots <= 10 && typeof room.joinable === "boolean"
          )) throw Error("房间列表数据无效，请重试。");
          this.onChange({ state: "ready", rooms: data.rooms });
        } catch (error) {
          offline(error.message);
        }
      });
      source.addEventListener("error", () => {
        if (current()) offline("实时列表连接中断，正在等待恢复。你仍可快速加入或输入房间码。");
      });
    } catch (error) {
      offline(error.message);
    }
  }
}
