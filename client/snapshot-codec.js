// Shared wire format for the local Go worker and the PvP transports.
import { WEAPON_IDS as WEAPONS } from "./weapon-catalog.js";

const PHASES = ["lobby", "countdown", "live", "over"];
const HEADER_BYTES = 24;
const PLAYER_BYTES = 64;
const ACK_BYTES = 4;
export const MAX_PLAYERS = 10;

// Kind 5 keeps the header and omits zero bytes in groups of eight.
// Decoding is synchronous and no views escape. Every body byte is written
// on every successful expansion, including zeros omitted by the sender.
// The 10-player layout also fits the smaller 4-player / 22-infected layout.
const raw = new Uint8Array(HEADER_BYTES + MAX_PLAYERS * (PLAYER_BYTES + ACK_BYTES));
const expanded = new DataView(raw.buffer);
function expandBody(bytes, size) {
  if (bytes.length >= size || size > raw.length) return null;
  let j = HEADER_BYTES;
  for (let i = HEADER_BYTES; i < size;) {
    if (j >= bytes.length) return null;
    let mask = bytes[j++];
    for (let k = 0; k < 8 && i < size; k++, i++, mask >>= 1) {
      if (mask & 1) {
        if (j >= bytes.length || bytes[j] === 0) return null;
        raw[i] = bytes[j++];
      } else raw[i] = 0;
    }
    if (mask) return null;
  }
  return j === bytes.length ? expanded : null;
}

export function decodeSnapshot(bytes) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (bytes.byteLength < HEADER_BYTES) return null;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = header.getUint8(3);
  if (
    header.getUint16(0, true) !== 0x4748 ||
    header.getUint8(2) !== 1 ||
    (kind !== 2 && kind !== 4 && kind !== 5)
  )
    return null;
  const phase = header.getUint8(12);
  const count = header.getUint8(13);
  const zombieCount = header.getUint8(23);
  if (count > MAX_PLAYERS || zombieCount > 22 || (zombieCount && (count > 4 || phase !== 2)) ||
      phase >= PHASES.length) return null;
  const playerEnd = HEADER_BYTES + PLAYER_BYTES * count;
  const zombieEnd = playerEnd + 14 * zombieCount;
  const hasShotAcks = kind !== 2;
  const size = zombieEnd + (hasShotAcks ? ACK_BYTES * count : 0);
  if (kind !== 5 && bytes.byteLength !== size) return null;
  const v = kind === 5 ? expandBody(bytes, size) : header;
  if (!v) return null;
  const out = {
    tick: header.getUint32(4, true),
    time: header.getUint32(8, true),
    phase: PHASES[phase],
    scores: [header.getUint16(14, true), header.getUint16(16, true)],
    remaining: header.getUint32(18, true),
    winner: header.getInt8(22),
    players: [],
  };
  for (let i = 0; i < count; i++) {
    const o = HEADER_BYTES + i * PLAYER_BYTES,
      flags = v.getUint8(o + 57);
    // Mirror the fixed player layout in internal/game/protocol.go without
    // growing each object one computed property at a time.
    const p = {
      id: v.getUint32(o, true),
      ack: v.getUint32(o + 4, true),
      x: v.getFloat32(o + 8, true),
      y: v.getFloat32(o + 12, true),
      z: v.getFloat32(o + 16, true),
      vx: v.getFloat32(o + 20, true),
      vy: v.getFloat32(o + 24, true),
      vz: v.getFloat32(o + 28, true),
      yaw: v.getFloat32(o + 32, true),
      pitch: v.getFloat32(o + 36, true),
      hp: v.getUint16(o + 40, true),
      ammo: v.getUint16(o + 42, true),
      reserve: v.getUint16(o + 44, true),
      kills: v.getUint16(o + 46, true),
      deaths: v.getUint16(o + 48, true),
      score: v.getUint16(o + 50, true),
      respawn: v.getUint16(o + 52, true),
      reload: v.getUint16(o + 54, true),
      team: v.getUint8(o + 56),
      alive: !!(flags & 1),
      crouch: !!(flags & 2),
      ground: !!(flags & 4),
      connected: !!(flags & 8),
      protected: !!(flags & 16),
      jumpHeld: !!(flags & 32),
      bot: !!(flags & 64),
      sliding: !!(flags & 128),
      weapon: WEAPONS[v.getUint8(o + 58)],
      slideCooldown: v.getUint8(o + 59) / 100,
      cooldown: v.getUint16(o + 60, true),
      slideTime: v.getUint16(o + 62, true) / 1000,
    };
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z) ||
        !Number.isFinite(p.vx) || !Number.isFinite(p.vy) || !Number.isFinite(p.vz) ||
        !Number.isFinite(p.yaw) || !Number.isFinite(p.pitch)) return null;
    if (hasShotAcks) p.shotAck = v.getUint32(zombieEnd + ACK_BYTES * i, true);
    if (p.team > 1 || !p.weapon) return null;
    out.players.push(p);
  }
  if (zombieCount) {
    out.zombies = [];
    const ids = new Set();
    for (let i = 0; i < zombieCount; i++) {
      const o = playerEnd + i * 14;
      const id = v.getUint32(o, true), kind = v.getUint8(o + 12), flags = v.getUint8(o + 13);
      if (id < 0x80000000 || ids.has(id) || kind > 2 || flags > 3) return null;
      ids.add(id);
      out.zombies.push({
        id, kind, x: v.getInt16(o + 4, true) / 100, y: v.getInt16(o + 6, true) / 100,
        z: v.getInt16(o + 8, true) / 100, yaw: v.getInt16(o + 10, true) * Math.PI / 32767,
        moving: !!(flags & 1), attacking: !!(flags & 2),
      });
    }
  }
  return out;
}
