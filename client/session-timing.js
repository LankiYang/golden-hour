// Simulation time is shared by prediction and the local WASM host.
export const STEP = 1 / 60;
// Both first-person views and the local contact command follow the same
// clip as internal/game/melee.go. Timings are in simulation seconds.
export const MELEE_TIMING = Object.freeze({ duration: .45, contact: .185 });

export const ONLINE_TIMING = Object.freeze({
  inputEveryTicks: 2,
  interpolationMs: 100,
  actorLeadSeconds: .008,
});

export const SOLO_TIMING = Object.freeze({
  inputEveryTicks: 1,
  // One two-tick snapshot plus one tick of scheduling tolerance.
  interpolationMs: 3 * STEP * 1000,
  actorLeadSeconds: 0,
});
