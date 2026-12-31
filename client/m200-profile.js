// Shared by the practice presets and the scope view. The host still owns
// magazine counts, reload durations, movement, accuracy and hit detection.
export const scopeProfiles = Object.freeze({
  m200scope: Object.freeze({ label: '原厂', zoom: 1, adsTime: .93, adsMove: 1 }),
  m200prism: Object.freeze({ label: '棱镜', zoom: .78, adsTime: .84, adsMove: 1.09 }),
  m200long: Object.freeze({ label: '远望', zoom: 1.55, adsTime: 1.11, adsMove: .82 }),
});

const smooth = (start, end, time) => {
  const k = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return k * k * (3 - 2 * k);
};

// Stage world magnification so lifting the heavy rifle from hip does not surge
// the background before the ocular aligns with the eye, then ramp smoothly to
// full optical magnification in lockstep with the scope reticle crossfade.
export function m200EffectiveZoom(baseZoom, adsK) {
  if (!(adsK > 1e-4) || !(baseZoom > 1)) return baseZoom;
  const shoulder = Math.min(baseZoom, 1.24);
  const optical = smooth(.46, .96, adsK);
  const targetMag = 1 + (shoulder - 1) * adsK + Math.max(0, baseZoom - shoulder) * optical;
  return 1 + (targetMag - 1) / adsK;
}

export function m200ScopeState(adsK, active = true) {
  const k = active && Number.isFinite(adsK) ? Math.max(0, Math.min(1, adsK)) : 0;
  const portalOpen = smooth(.16, .64, k);
  const scopeBlend = smooth(.68, .94, k);
  return {
    portalActive: k > .14,
    veilOpacity: 1 - portalOpen * .94,
    lensOpacity: .92 * (1 - portalOpen * .9),
    scopeBlend,
    scopeScale: .93 + .07 * scopeBlend,
    hideRig: scopeBlend >= .985,
  };
}

export function m200BoltPose(time, out = {}) {
  out.lift = smooth(.14, .27, time) * (1 - smooth(.94, 1.08, time));
  out.pull = smooth(.27, .46, time) * (1 - smooth(.69, .94, time));
  out.hand = smooth(.09, .23, time) * (1 - smooth(1.02, 1.23, time));
  return out;
}

// Seconds on the running match clock. Both views must agree about when
// the bolt has closed and the firing hand is free to grab a magazine.
export const boltCycle = Object.freeze({ duration: 1.25, lift: .10, eject: .32, close: .94, resume: 1.10 });

// Match the Go host's linear aim progress and ease only the visual result.
export function advanceScope(progress, dt, adsTime, held, age) {
  const cycling = age >= boltCycle.lift && age < boltCycle.resume;
  return Math.max(0, Math.min(1, progress + (held && !cycling ? 1 : -1.25) * dt / adsTime));
}

export function scopeZoom(zoom, aim) {
  return 1 + (m200EffectiveZoom(zoom, aim) - 1) * aim;
}

export function scopedFov(baseFov, zoom) {
  return Math.atan(Math.tan(baseFov * Math.PI / 360) / zoom) * 360 / Math.PI;
}
