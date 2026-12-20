import { STEP } from './session-timing.js';

const stepMs = STEP * 1000;
const maxStepsPerTurn = 2;
const maxBacklogSteps = 6;

// Keep fractional deadlines across wakeups. A delayed worker can catch up
// one snapshot at a time, yielding to input between batches.
export function createSoloClock(tick, {
  now = () => performance.now(),
  schedule = (callback, ms) => setTimeout(callback, ms),
  cancel = id => clearTimeout(id),
} = {}) {
  let joined = false, paused = false, timer = null, deadline;

  function queue() {
    timer = schedule(advance, Math.max(0, Math.ceil(deadline - now())));
  }

  function advance() {
    timer = null;
    if (paused) return;
    const current = now();
    deadline = Math.max(deadline, current - (maxBacklogSteps - 1) * stepMs);
    for (let i = 0; i < maxStepsPerTurn && current >= deadline; i++) {
      tick();
      deadline += stepMs;
    }
    queue();
  }

  function start() {
    if (!joined || paused || timer !== null) return;
    deadline = now() + stepMs;
    queue();
  }

  return {
    join() {
      joined = true;
      start();
    },
    setPaused(value) {
      if (paused === value) return;
      paused = value;
      if (timer !== null) cancel(timer);
      timer = null;
      start();
    },
  };
}
