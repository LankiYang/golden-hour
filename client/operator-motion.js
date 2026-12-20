// Cosmetic secondary motion on the native 34-bone rig. Native matrices are
// rebuilt from joints each frame. Never feed the offset back into simulation,
// ragdoll velocities, hand anchors, the first-person body or the hit volumes.
const installed = new WeakSet();
const clamp = (x, max) => Math.max(-max, Math.min(max, x));
const chest = 2;
const weights = [
  [1, 0.48],
  [2, 1],
  [3, 0.68],
  [4, 0.28],
  [5, 1],
  [6, 0.95],
  [7, 0.73],
  [8, 0.53],
  [9, 0.24],
  [10, 0.11],
  [12, 1],
  [13, 0.95],
  [14, 0.73],
  [15, 0.53],
  [16, 0.24],
  [17, 0.11],
];

export function bindOperatorMotion(rig) {
  const bones = rig?.body?.skeleton?.bones;
  if (
    installed.has(rig) ||
    bones?.length !== 34 ||
    !rig.update ||
    !bones.every((b) => b.parent === rig.root && !b.matrixAutoUpdate)
  )
    return rig;
  installed.add(rig);
  const update = rig.update;
  let ready = false,
    x,
    y,
    z,
    heading,
    lagX,
    lagZ,
    lagY,
    turn,
    strength;
  rig.update = function (dt, state) {
    const reset = !ready || this._live === false;
    const result = update.call(this, dt, state);
    if (!state?.pos || state.dead || !(dt > 0 && dt <= 0.1)) {
      ready = false;
      return result;
    }
    const p = state.pos,
      yaw = state.yaw || 0;
    const dx = p.x - x,
      dy = p.y - y,
      dz = p.z - z;
    const change = yaw - heading;
    const angle = Math.atan2(Math.sin(change), Math.cos(change));
    x = p.x;
    y = p.y;
    z = p.z;
    heading = yaw;
    if (reset || dx * dx + dy * dy + dz * dz > 1 || Math.abs(angle) > 1.35) {
      lagX = lagZ = turn = strength = 0;
      lagY = bones[chest].matrix.elements[13] - y;
      ready = true;
      return result;
    }

    // Filter translation independently from yaw; a stopped actor still turns.
    // Blend out for authored special poses rather than fighting their curves.
    const blend = 1 - Math.exp(-16 * dt);
    const active = !state.airborne && (state.stance === 'stand' || state.stance === 'crouch');
    strength += ((active ? 1 : 0) - strength) * blend;
    turn += (clamp((-angle / dt) * 0.011, 0.094) - turn) * blend;
    const vx = clamp(dx / dt, 8),
      vz = clamp(dz / dt, 8);
    lagX += (vx - lagX) * blend;
    lagZ += (vz - lagZ) * blend;
    const center = bones[chest].matrix.elements;
    const cx = center[12],
      cy = center[13],
      cz = center[14];
    const height = cy - y;
    if (!Number.isFinite(lagY) || !strength) lagY = height;
    lagY += (height - lagY) * blend;
    const tx = clamp((lagX - vx) * 0.003, 0.014) * strength;
    const tz = clamp((lagZ - vz) * 0.003, 0.014) * strength;
    const ty = clamp((lagY - height) * 0.32, 0.013) * strength;
    const yawLag = turn * strength;
    if (Math.abs(tx) + Math.abs(ty) + Math.abs(tz) + Math.abs(yawLag) < 0.0001) return result;
    const sin = Math.abs(yawLag) > 0.0001 ? Math.sin(yawLag) : 0;
    for (let i = 0; i < weights.length; i++) {
      const bone = bones[weights[i][0]],
        w = weights[i][1],
        m = bone.matrix.elements;
      // One small rotation about the chest, fading to zero before the wrists.
      const s = sin * w,
        c = Math.sqrt(1 - s * s);
      if (sin) {
        for (let j = 0; j < 12; j += 4) {
          const a = m[j],
            b = m[j + 2];
          m[j] = c * a + s * b;
          m[j + 2] = c * b - s * a;
        }
        const a = m[12] - cx,
          b = m[14] - cz;
        m[12] = cx + c * a + s * b;
        m[14] = cz + c * b - s * a;
      }
      m[12] += tx * w;
      m[13] += ty * w;
      m[14] += tz * w;
      bone.matrixWorldNeedsUpdate = true;
    }
    return result;
  };
  return rig;
}

export function installOperatorMotion({ match, ctx }) {
  for (const bot of match.bots) bindOperatorMotion(bot.char);
  const factory = ctx.botCtx;
  const create = factory.createCharacter;
  factory.createCharacter = function (options) {
    return bindOperatorMotion(create.call(this, options));
  };
}
