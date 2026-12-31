// One active round and one animation loop. The host supplies input, display,
// a frame clock and an adapter that opens a match. No DOM or transport here.
export function createTrainingSession({
  openMatch, scene, hud, controls, clock, onScreen, onError, onEvent, suspended = () => false,
  visible = () => true,
}) {
  let stage = 'idle', selection, round, frameId, last, pauseRequested;
  function screen(next) {
    stage = next;
    onScreen(next, selection.map);
  }
  function stopFrames() {
    if (frameId != null) clock.cancel(frameId);
    frameId = null;
    controls.disable();
  }
  function closeRound() {
    const current = round;
    round = null;
    if (!current) return;
    if (current.match) current.match.dispose();
    else current.pending.abort();
  }
  function fail(error) {
    if (stage === 'disposed') return;
    dispose();
    onError(error);
  }
  function event(e) {
    const { state } = round.match;
    const me = state.me;
    // The local shot already drove recoil, sound and crosshair spread.
    if (e.type === 'shot' && !e.local && e.id === me?.id) return;
    onEvent?.(e, state);
    scene.event(e, me, state);
    hud.event(e, me, state);
  }

  async function prepareRound() {
    closeRound();
    scene.reset();
    hud.reset();
    const current = round = { pending: new AbortController() };
    const { map, weapon, build, partner } = selection;
    const opening = openMatch({
      ...selection, signal: current.pending.signal,
      onDeployment(ready) { if (round === current) current.present = ready; },
      onEvent(e) { if (round === current && current.match) event(e); },
      onError(error) { if (round === current) fail(error); },
    }).then(match => {
      if (round === current) current.match = match;
      else match.dispose();
    });
    await Promise.all([opening, scene.load(map), scene.models(weapon, build, partner)]);
    if (round !== current) return;
    const { mapData, world } = current.match;
    scene.prepare(map, { mapData, world });
    hud.prepare?.(mapData);
  }
  async function prepare(options) {
    if (!['idle', 'ready', 'paused', 'over'].includes(stage)) return;
    selection = options;
    screen('loading');
    try {
      await prepareRound();
      if (stage !== 'disposed') screen('ready');
    } catch (error) { fail(error); }
  }
  async function selectLoadout({ weapon, build, partner }) {
    if (stage !== 'ready') return false;
    screen('loading');
    try {
      // The scene commits a new rig only after all of its resources loaded.
      // A failed optional download leaves the last working selection playable.
      await scene.models(weapon, build, partner);
    } catch (error) {
      if (stage === 'disposed') return false;
      screen('ready');
      throw error;
    }
    if (stage === 'disposed') return false;
    selection = { ...selection, weapon, build, partner };
    screen('ready');
    return true;
  }
  function frame(now) {
    frameId = null;
    if (stage !== 'playing') return;
    try {
      // A visibility/rotation event can arrive after the first frame was
      // queued. Stop the host before polling controls or deploying.
      if (suspended()) return pause();
      const dt = Math.min(.1, Math.max(0, (now - last) / 1000));
      last = now;
      const { match } = round;
      const live = match.state.phase === 'live' && !!match.state.me?.alive;
      const input = controls.read(match.state.ads, scene.zoom, dt, live, hud.boardOpen);
      if (stage !== 'playing') return; // A controller button can pause synchronously.
      const state = match.update(dt, input);
      if (stage !== 'playing') return;
      const { aim, speed, optic, reticle } = scene.update(dt, state, input);
      hud.update(dt, state, aim, speed, optic, reticle, input);
      if (round?.present && !suspended() && visible()) {
        const ready = round.present;
        round.present = null;
        ready();
      }
      if (state.phase === 'over') {
        stopFrames();
        screen('over');
      } else frameId = clock.request(frame);
    } catch (error) { fail(error); }
  }
  function pause() {
    if (stage === 'starting') pauseRequested = true;
    if (stage !== 'playing') return;
    round.match.setPaused(true);
    stopFrames();
    screen('paused');
  }
  async function play(touch, nextLoadout) {
    if (!['ready', 'paused', 'over'].includes(stage) || suspended()) return;
    const previous = stage;
    pauseRequested = false;
    try {
      screen('starting');
      // A pointer lock request must stay in the original click, even on replay.
      controls.enable(touch);
      if (previous === 'over') {
        if (nextLoadout) {
          const { weapon, build, partner } = nextLoadout;
          selection = { ...selection, weapon, build, partner };
        }
        await prepareRound();
      }
      if (stage === 'disposed') return;
      const { match } = round;
      if (previous !== 'paused') {
        const { weapon, build, partner } = selection;
        await match.start(partner ? { weapon, build, partner } : { weapon, build });
      }
      if (stage === 'disposed') return;
      if (pauseRequested || suspended()) {
        match.setPaused(true);
        stopFrames();
        screen('paused');
        return;
      }
      match.setPaused(false);
      screen('playing');
      last = clock.now();
      frameId = clock.request(frame);
    } catch (error) { fail(error); }
  }
  function dispose() {
    if (stage === 'disposed') return;
    stage = 'disposed';
    stopFrames();
    closeRound();
  }
  return {
    prepare, selectLoadout, play, pause, dispose,
    interact() { return stage === 'playing' && round.match.interact?.() === true; },
    get stage() { return stage; },
    get state() { return round?.match?.state; },
    get inGame() { return stage === 'playing' || stage === 'paused' || stage === 'over'; },
  };
}
