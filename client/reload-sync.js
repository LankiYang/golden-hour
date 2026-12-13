// Both offline co-op and online play use the Go clock. Native animation
// advances clipT before _events; translate that delta into presentation time
// without modifying the cached clip or the shared loadout definition.
export function beginReload(arsenal, spec, now, nonce) {
  const {slot} = arsenal;
  const duration = spec?.reload > 0 ? spec.reload : 0;
  return {
    nonce, slot, ammo: slot.ammo, reserve: slot.reserve,
    deadline: now + Math.max(2500, duration * 1000 + 500),
    duration, elapsed: 0, cursor: 0, remainingShells: Math.min(slot.reserve, slot.def.mag - slot.ammo),
  };
}

export function advanceReload(request, arsenal) {
  if (!request || arsenal.state !== 'reload' || arsenal.slot !== request.slot) return;
  const {clipName, clipT, clipDur, slot} = arsenal;
  if (!(clipDur > 0)) return;
  if (!request.duration) {
    if ((!slot.def.pump || clipName === 'reloadEnd') && clipT >= clipDur) arsenal.clipT = clipDur - 1e-6;
    return;
  }
  const delta = Math.max(0, clipT - request.cursor) / (slot.def.reloadRate || 1);
  let remaining = clipDur - request.cursor;
  if (slot.def.pump && clipName !== 'reloadEnd') {
    const clips = arsenal.ctx.vm.gun?.clips;
    const count = request.remainingShells - (clipName === 'reloadShell' ? 1 : 0);
    remaining += (clips?.reloadEnd?.duration || 0) + Math.max(0, count) * (clips?.reloadShell?.duration || 0);
  }
  const fraction = Math.min(1, delta / Math.max(.001, request.duration - request.elapsed));
  request.elapsed += delta;
  arsenal.clipT = request.cursor + remaining * fraction;
  request.cursor = arsenal.clipT;
  if (arsenal.clipT < clipDur) return;
  if (slot.def.pump && clipName !== 'reloadEnd') {
    if (clipName === 'reloadShell') request.remainingShells--;
    if (request.remainingShells <= 0) arsenal.wantStopReload = true;
    request.cursor = 0;
  } else {
    // Leave the final transition to the authoritative refill.
    arsenal.clipT = request.cursor = clipDur - 1e-6;
  }
}

export function reloadComplete(request, slot, me, now) {
  if (slot !== request.slot) return now >= request.deadline;
  if (me.reload > 0) {
    request.confirmed = true;
    request.deadline = now + me.reload + 500;
    request.duration = request.elapsed + me.reload / 1000;
    return false;
  }
  // A zero timer may be rounded down, or it may be from before the request.
  // A co-op supply pickup can increase reserve even while a refill spends it.
  return me.reserve < request.reserve ||
    (me.ammo > request.ammo && (request.confirmed || slot.ammo === slot.def.mag)) ||
    now >= request.deadline;
}
