import { STEP } from './session-timing.js';
export { STEP };
export const JUMP = 1,
  SPRINT = 2,
  CROUCH = 4,
  ADS = 8,
  SLIDE = 16;
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const motion = (s) => {
  const vx = s.vx || 0,
    vz = s.vz || 0,
    slideSpeed = Math.hypot(vx, vz) || 1;
  return {
    x: s.x,
    y: s.y,
    z: s.z,
    vx,
    vy: s.vy || 0,
    vz,
    ground: s.ground ?? true,
    crouch: !!s.crouch,
    sliding: !!s.sliding,
    slideTime: s.slideTime || 0,
    slideCooldown: s.slideCooldown || 0,
    slideX: s.slideX ?? (s.sliding ? vx / slideSpeed : 0),
    slideZ: s.slideZ ?? (s.sliding ? vz / slideSpeed : 0),
    slideHeld: false,
    crouchHeld: false,
    jumpHeld: !!s.jumpHeld,
  };
};

// Yaw-rotated colliders keep min/max in their own frame and turn about their
// XZ centre (three.js rotation.y). Mirrors Collider.local/overlaps in
// internal/game/world.go so client prediction matches the server exactly.
export function localXZ(c, x, z) {
  if (!c.yaw) return [x, z];
  const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
  const cx = (c.min[0] + c.max[0]) / 2, cz = (c.min[2] + c.max[2]) / 2;
  const dx = x - cx, dz = z - cz;
  return [cx + dx * cs - dz * sn, cz + dx * sn + dz * cs];
}
export function colliderOverlaps(c, x, z, r) {
  const [lx, lz] = localXZ(c, x, z);
  return lx + r > c.min[0] + 0.001 && lx - r < c.max[0] - 0.001 &&
    lz + r > c.min[2] + 0.001 && lz - r < c.max[2] - 0.001;
}
// Project a blocked step onto the contacted face in the wall's own axes.
// Keep the original axis solver for corners and for successful stair climbs.
export function wallSlide(c, x, z, dx, dz, r) {
  const [u, v] = localXZ(c, x, z);
  const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
  let nx, nz;
  if (u <= c.min[0]-r+.002 || u >= c.max[0]+r-.002) {
    nx = cs; nz = -sn;
  } else if (v <= c.min[2]-r+.002 || v >= c.max[2]+r-.002) {
    nx = sn; nz = cs;
  } else return null;
  const inward = dx*nx + dz*nz;
  return [dx-inward*nx, dz-inward*nz];
}
export function colliderBoundsXZ(c) {
  if (!c.yaw) return [c.min[0], c.max[0], c.min[2], c.max[2]];
  const cs = Math.abs(Math.cos(c.yaw)), sn = Math.abs(Math.sin(c.yaw));
  const hx = (c.max[0] - c.min[0]) / 2, hz = (c.max[2] - c.min[2]) / 2;
  const cx = (c.min[0] + c.max[0]) / 2, cz = (c.min[2] + c.max[2]) / 2;
  const ex = cs * hx + sn * hz, ez = sn * hx + cs * hz;
  return [cx - ex, cx + ex, cz - ez, cz + ez];
}

// Axis-aligned ladders, shared by prediction and native training.
// Require a forward approach between the rails. Mirror World.canClimb.
export function canClimb(ladders, x, y, z, yaw, r = .32, h = 1.8) {
  for (const { min, max } of ladders) {
    if (y + h + .1 < min[1] || y >= max[1]) continue;
    const alongX = max[0] - min[0] <= max[2] - min[2];
    const axis = alongX ? 0 : 2, side = 2 - axis;
    const depth = alongX ? x : z, across = alongX ? z : x;
    if (across < min[side] || across > max[side]) continue;
    const forward = alongX ? -Math.sin(yaw) : -Math.cos(yaw);
    if (Math.abs(forward) < .75) continue;
    const gap = forward < 0 ? depth - max[axis] : min[axis] - depth;
    if (gap >= r - .002 && gap <= r + .14) return true;
  }
  return false;
}

// Fixed-step prediction, kept numerically equivalent to internal/game/world.go.
export class World {
  constructor(colliders, bounds = {}, requireSupport = false) {
    this.requireSupport = requireSupport;
    this.colliders = colliders;
    this.ladders = colliders.filter(c => c.ladder && !c.noMove && !c.yaw);
    this.bounds = {
      minX: bounds.minX ?? -31,
      maxX: bounds.maxX ?? 31,
      minZ: bounds.minZ ?? -24,
      maxZ: bounds.maxZ ?? 25,
    };
    this.grid = new Map();
    this.seen = new Uint32Array(colliders.length);
    this.queryId = 0;
    this.nearbyBuffer = [];
    for (let index = 0; index < colliders.length; index++) {
      const c = colliders[index];
      const [bx0, bx1, bz0, bz1] = colliderBoundsXZ(c);
      for (
        let x = Math.floor(bx0 / 4);
        x <= Math.floor(bx1 / 4);
        x++
      ) {
        for (
          let z = Math.floor(bz0 / 4);
          z <= Math.floor(bz1 / 4);
          z++
        ) {
          if (!this.grid.has(x)) this.grid.set(x, new Map());
          const column = this.grid.get(x);
          if (!column.has(z)) column.set(z, []);
          column.get(z).push(index);
        }
      }
    }
  }
  nearby(x, z) {
    const out = this.nearbyBuffer;
    out.length = 0;
    this.queryId = (this.queryId + 1) >>> 0;
    if (this.queryId === 0) {
      this.seen.fill(0);
      this.queryId = 1;
    }
    for (
      let i = Math.floor((x - 0.33) / 4);
      i <= Math.floor((x + 0.33) / 4);
      i++
    )
      for (
        let j = Math.floor((z - 0.33) / 4);
        j <= Math.floor((z + 0.33) / 4);
        j++
      )
        for (const index of this.grid.get(i)?.get(j) || []) {
          if (this.seen[index] !== this.queryId) {
            this.seen[index] = this.queryId;
            out.push(this.colliders[index]);
          }
        }
    return out;
  }
  // Match World.hasLanding, including layers below a walkable ledge.
  hasLanding(x, y, z) {
    for (const c of this.nearby(x, z))
      if (!c.noMove && c.max[1] <= y + .002 && colliderOverlaps(c, x, z, .32)) return true;
    return false;
  }
  blockerAt(x, y, z, h) {
    for (const c of this.nearby(x, z))
      if (
        !c.noMove &&
        colliderOverlaps(c, x, z, 0.32) &&
        y + h > c.min[1] + 0.002 &&
        y < c.max[1] - 0.002
      )
        return c;
    return null;
  }
  blockedAt(x, y, z, h) {
    return !!this.blockerAt(x, y, z, h);
  }
  blocked(p, h) {
    return this.blockedAt(p.x, p.y, p.z, h);
  }
  groundAt(x, z, y, tolerance = .05) {
    let height = -Infinity;
    for (const box of this.nearby(x, z)) {
      if (box.noMove || box.max[1] > y + tolerance) continue;
      const [lx, lz] = localXZ(box, x, z);
      if (lx >= box.min[0] && lx <= box.max[0] && lz >= box.min[2] && lz <= box.max[2])
        height = Math.max(height, box.max[1]);
    }
    return height;
  }
  // Cosmetic bullet traces use the same 4 m broadphase as movement/server rays,
  // never a triangle raycast over the imported map's million vertices.
  raycast(origin, dir, limit = 140, { skipWater = false, ignoreInside = false } = {}) {
    if (!Number.isFinite(limit) || limit <= 0) return null;
    let hit = null;
    this.queryId = (this.queryId + 1) >>> 0;
    if (!this.queryId) { this.seen.fill(0); this.queryId = 1; }
    let x = Math.floor(origin.x / 4), z = Math.floor(origin.z / 4), travelled = 0;
    const sx = Math.sign(dir.x), sz = Math.sign(dir.z);
    const dx = sx ? Math.abs(4 / dir.x) : Infinity, dz = sz ? Math.abs(4 / dir.z) : Infinity;
    let tx = sx ? ((x + (sx > 0 ? 1 : 0)) * 4 - origin.x) / dir.x : Infinity;
    let tz = sz ? ((z + (sz > 0 ? 1 : 0)) * 4 - origin.z) / dir.z : Infinity;
    while (travelled <= limit) {
      for (const index of this.grid.get(x)?.get(z) || []) {
        if (this.seen[index] === this.queryId) continue;
        this.seen[index] = this.queryId;
        const box = this.colliders[index];
        if (box.noRay || box.nativeCol?.off || (skipWater && box.water)) continue;
        let contact;
        if (box.yaw) {
          const cs = Math.cos(box.yaw), sn = Math.sin(box.yaw);
          const [lx, lz] = localXZ(box, origin.x, origin.z);
          contact = rayBoxContact({ x: lx, y: origin.y, z: lz },
            { x: dir.x * cs - dir.z * sn, y: dir.y, z: dir.x * sn + dir.z * cs }, box.min, box.max, limit);
          if (contact) {
            const { x: nx, z: nz } = contact.normal;
            contact.normal = { x: nx * cs + nz * sn, y: contact.normal.y, z: -nx * sn + nz * cs };
          }
        } else contact = rayBoxContact(origin, dir, box.min, box.max, limit);
        if (contact && contact.distance < limit && (!ignoreInside || contact.distance > 0)) {
          limit = contact.distance;
          hit = { ...contact, surface: box.surf || 'concrete', collider: box };
        }
      }
      if (tx <= tz) { travelled = tx; tx += dx; x += sx; }
      else { travelled = tz; tz += dz; z += sz; }
    }
    return hit;
  }
  move(m, input, movement) {
    let stepped = 0;
    const crouch = !!(input.buttons & CROUCH),
      slideInput = !!(input.buttons & SLIDE),
      slidePressed = (slideInput && !m.slideHeld) || (crouch && !m.crouchHeld),
      wasCrouched = m.crouch,
      preSlideSpeed = Math.hypot(m.vx, m.vz),
      wantsSprint = !!(input.buttons & SPRINT) && !(input.buttons & ADS) &&
        Math.hypot(input.forward, input.right) > 0.01;
    m.slideHeld = slideInput;
    m.crouchHeld = crouch;
    m.slideCooldown = Math.max(0, m.slideCooldown - STEP);
    if ((slidePressed || slideInput) && wantsSprint && !m.sliding && !wasCrouched && m.ground &&
        preSlideSpeed > 5.2 && m.slideCooldown <= 0) {
      m.sliding = true;
      m.slideTime = 0;
      m.crouch = false;
      m.slideX = m.vx / preSlideSpeed;
      m.slideZ = m.vz / preSlideSpeed;
      const boosted = clamp(preSlideSpeed * 1.3, 8.6, 11);
      m.vx = m.slideX * boosted;
      m.vz = m.slideZ * boosted;
    }
    const sliding = m.sliding;
    let height = 1.8;
    if (sliding) {
      m.crouch = false;
      height = 0.95;
      m.slideTime += STEP;
      const speed = Math.max(0, Math.hypot(m.vx, m.vz) * Math.exp(-0.75 * STEP) -
        (1.2 + m.slideTime * 3.2) * STEP);
      m.vx = m.slideX * speed;
      m.vz = m.slideZ * speed;
    } else {
      const waitingForSlideSpeed = slideInput && wantsSprint && !wasCrouched;
      if (crouch && !waitingForSlideSpeed) m.crouch = true;
      else if (!this.blocked(m, 1.8)) m.crouch = false;
      if (m.crouch) height = 1.2;
      let speed = m.crouch ? 2.7 : wantsSprint && !m.crouch ? 7.5 : 4.6;
      if (input.buttons & ADS) speed *= 0.65 * (movement?.adsMove ?? 1);
      speed *= movement?.mobility ?? 1;
      let f = input.forward,
        r = input.right;
      const len = Math.hypot(f, r);
      if (len > 1) {
        f /= len;
        r /= len;
      }
      const sy = Math.sin(input.yaw),
        cy = Math.cos(input.yaw);
      let ax = (-sy * f + cy * r) * speed - m.vx,
        az = (-cy * f - sy * r) * speed - m.vz;
      const accel = Math.hypot(ax, az);
      if (accel > 36 * STEP) {
        ax *= (36 * STEP) / accel;
        az *= (36 * STEP) / accel;
      }
      m.vx += ax;
      m.vz += az;
    }
    const jump = !!(input.buttons & JUMP);
    if (jump && !m.jumpHeld && m.ground) {
      m.vy = 7;
      m.ground = false;
    }
    m.jumpHeld = jump;
    m.vy -= 22 * STEP;
    if (!sliding && !m.crouch && input.forward > .25 && Math.abs(input.right) < .5 &&
        canClimb(this.ladders, m.x, m.y, m.z, input.yaw)) {
      m.vx = m.vz = 0;
      m.vy = 4;
    }
    const startX = m.x, startZ = m.z, startY = m.y;
    let wall;
    for (let axis = 0; axis < 2; axis++) {
      const x = m.x + (axis === 0 ? m.vx * STEP : 0);
      const z = m.z + (axis === 1 ? m.vz * STEP : 0);
      const hit = this.blockerAt(x, m.y, z, height);
      if (hit?.yaw) wall = hit;
      if (!hit) {
        if (this.requireSupport && !this.hasLanding(x, m.y, z)) continue;
        m.x = x;
        m.z = z;
      } else if (m.ground) {
        // Climb onto the actual tread, rather than launching 42 cm into the
        // air and falling back onto every stair. Keep the same step limit.
        let top = m.y;
        for (const c of this.nearby(x, z))
          if (!c.noMove && colliderOverlaps(c, x, z, .32) &&
              c.max[1] > top && c.max[1] <= m.y + .42)
            top = c.max[1];
        if (top > m.y && !this.blockedAt(x, top, z, height)) {
          m.x = x;
          stepped += top - m.y;
          m.y = top;
          m.z = z;
        }
      }
    }
    if (wall && m.y === startY) {
      const slide = wallSlide(wall, startX, startZ, m.vx*STEP, m.vz*STEP, .32);
      if (slide && slide[0]**2+slide[1]**2 > (m.x-startX)**2+(m.z-startZ)**2 + 1e-9) {
        const x = startX + slide[0], z = startZ + slide[1];
        if (!this.blockedAt(x, m.y, z, height) && (!this.requireSupport || this.hasLanding(x, m.y, z))) {
          m.x = x; m.z = z;
        }
      }
    }
    let dy = m.vy * STEP;
    const oldY = m.y;
    m.ground = false;
    for (const c of this.nearby(m.x, m.z)) {
      if (c.noMove || !colliderOverlaps(c, m.x, m.z, 0.32)) continue;
      if (dy <= 0 && oldY >= c.max[1] - 0.02 && oldY + dy <= c.max[1]) {
        dy = Math.max(dy, c.max[1] - oldY);
        m.ground = true;
      }
      if (
        dy > 0 &&
        oldY + height <= c.min[1] + 0.002 &&
        oldY + height + dy >= c.min[1]
      )
        dy = Math.min(dy, c.min[1] - height - oldY);
    }
    m.y += dy;
    if (m.ground || Math.abs(dy - m.vy * STEP) > 0.00001) m.vy = 0;
    if (sliding && (Math.hypot(m.vx, m.vz) < 3.6 || m.slideTime > 1.25 ||
        (m.slideTime > 0.28 && crouch))) {
      m.sliding = false;
      m.slideTime = 0;
      m.slideCooldown = 0.4;
      m.crouch = crouch || this.blocked(m, 1.8);
    }
    m.x = clamp(m.x, this.bounds.minX, this.bounds.maxX);
    m.z = clamp(m.z, this.bounds.minZ, this.bounds.maxZ);
    return stepped;
  }
}

const RAY_AXES = ['x', 'y', 'z'];
export function rayBoxContact(origin, dir, min, max, limit) {
  let near = 0, far = limit, axis = -1, sign = 0;
  for (let i = 0; i < 3; i++) {
    const o = origin[RAY_AXES[i]], d = dir[RAY_AXES[i]];
    if (Math.abs(d) < 1e-9) { if (o < min[i] || o > max[i]) return null; continue; }
    let a = (min[i] - o) / d, b = (max[i] - o) / d;
    if (a > b) [a, b] = [b, a];
    if (a > near) { near = a; axis = i; sign = d > 0 ? -1 : 1; }
    far = Math.min(far, b);
    if (near > far) return null;
  }
  if (far < 0) return null;
  const normal = { x: 0, y: 0, z: 0 };
  if (axis >= 0) normal[RAY_AXES[axis]] = sign;
  else { normal.x = -dir.x; normal.y = -dir.y; normal.z = -dir.z; }
  return { distance: near, normal };
}
