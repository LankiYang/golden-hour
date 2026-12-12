import { colliderOverlaps } from '../../client/simulation.js';

// Training adds ±0.4 m independently on both axes. Cover its entire square
// even in a rotated collider's frame, plus body radius and half a sample step.
const step = 0.25;
const clearance = 0.32 + Math.SQRT2 * 0.4 + step / 2;
export function nuketownSpawns(nodes, colliders, targets) {
  const solids = colliders.filter(c => !c.noMove && c.max[1] > 0.002 && c.min[1] < 1.9);
  function clear([x, , z], yaw) {
    for (let d = 0; d <= 4; d += step) {
      const px = x - Math.sin(yaw) * d, pz = z - Math.cos(yaw) * d;
      if (solids.some(c => colliderOverlaps(c, px, pz, clearance))) return false;
    }
    return true;
  }
  const picks = [];
  for (const team of [0, 1]) {
    const forward = team ? Math.PI / 2 : -Math.PI / 2;
    const options = [];
    for (const {pos} of nodes) {
      if (pos[1] !== 0 || Math.abs(pos[0]) < 26 || Math.abs(pos[2]) > 10 || (pos[0] > 0) !== Boolean(team)) continue;
      for (const degrees of [0, 15, -15, 30, -30, 45, -45, 60, -60]) {
        const yaw = forward + degrees * Math.PI / 180;
        if (clear(pos, yaw)) {
          options.push({ pos, yaw, team });
          break;
        }
      }
    }
    for (const [tx, tz] of targets[team]) {
      const cost = s => Math.hypot(s.pos[0]-tx, s.pos[2]-tz) + Math.abs(s.yaw-forward)*2;
      const best = options.sort((a,b) => cost(a)-cost(b)).find(s =>
        cost(s) < 10 && picks.every(p => Math.hypot(p.pos[0]-s.pos[0], p.pos[2]-s.pos[2]) >= 2.2));
      if (!best) throw Error(`No safe spawn for team ${team} near (${tx}, ${tz})`);
      picks.push(best);
    }
  }
  return picks;
}
