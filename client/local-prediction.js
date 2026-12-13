import { motion } from "./simulation.js";

const MAX_INPUT_HISTORY = 120;
const TELEPORT_DISTANCE = 2;

export function rememberInput(pending, input) {
  pending.push(input);
  if (pending.length > MAX_INPUT_HISTORY) pending.shift();
}

// Inputs remain ordered and the movement solver owns only the new prediction.
// Compact the acknowledged prefix in place, keeping the previous state intact.
export function replayMotion(me, pending, world, movement, live) {
  const next = motion(me);
  let remaining = 0;
  for (const input of pending) {
    if (!(input.seq > me.ack)) continue;
    pending[remaining++] = input;
    if (live && me.alive) world.move(next, input, movement);
  }
  pending.length = remaining;
  return next;
}

// Translate both interpolation endpoints to keep a correction visually continuous.
export function smoothCorrection(before, next, previousPosition, error) {
  const dx = before.x - next.x, dy = before.y - next.y, dz = before.z - next.z;
  if (Math.hypot(dx, dy, dz) >= TELEPORT_DISTANCE) return false;
  error.x += dx;
  error.y += dy;
  error.z += dz;
  previousPosition.x -= dx;
  previousPosition.y -= dy;
  previousPosition.z -= dz;
  return true;
}
