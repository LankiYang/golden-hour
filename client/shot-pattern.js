import { rayBoxContact } from './simulation.js';

// Local, cosmetic traces only. Human multi-pellet shots in
// internal/game/combat_aim.go use a fixed equal-area pattern in the aim
// plane. Only a damage event can confirm a hit. Bots have their own random
// spread and a remote shot event carries just the barrel direction.
export function visitPellets(dir, count, spread, visit) {
  if (!Number.isInteger(count) || count < 2 || count > 64 || !(spread > 0) || !Number.isFinite(spread)) {
    visit(dir.x, dir.y, dir.z, 0);
    return;
  }
  // Use the same yaw/pitch convention as the shot command. The horizontal
  // right axis stays stable even when aiming almost straight up or down.
  const yaw = Math.atan2(-dir.x, -dir.z);
  const pitch = Math.max(-1.5, Math.min(1.5, Math.asin(Math.max(-1, Math.min(1, dir.y)))));
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  for (let i = 0; i < count; i++) {
    const angle = i * 2.399963;
    const radius = spread * Math.sqrt((i + 1) / count);
    const right = Math.cos(angle) * radius, up = Math.sin(angle) * radius;
    const horizontal = up * sp - cp;
    const scale = 1 / Math.sqrt(1 + radius * radius);
    visit((sy * horizontal + cy * right) * scale, (sp + cp * up) * scale,
      (cy * horizontal - sy * right) * scale, i);
  }
}

// Mirror the player's torso and head in Hub.shootWithRules. Only shorten
// the cosmetic ray. In particular a shoulder-height miss must still reach
// the wall. The slab test consumes its bounds synchronously.
const min = [0, 0, 0], max = [0, 0, 0];
export function playerShotDistance(origin, dir, limit, pos, height) {
  min[0] = pos.x - .3; min[1] = pos.y + .15; min[2] = pos.z - .3;
  max[0] = pos.x + .3; max[1] = pos.y + height - .3; max[2] = pos.z + .3;
  const body = rayBoxContact(origin, dir, min, max, limit);
  if (body) limit = body.distance;

  const x = origin.x - pos.x, y = origin.y - (pos.y + height - .17), z = origin.z - pos.z;
  const b = x * dir.x + y * dir.y + z * dir.z;
  const disc = b * b - (x * x + y * y + z * z) + .19 * .19;
  if (disc < 0) return limit;
  const head = -b - Math.sqrt(disc);
  return head >= 0 && head < limit ? head : limit;
}
