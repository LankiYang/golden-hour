// Simulation time is shared by prediction and the local WASM host.
export const STEP = 1 / 60;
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
