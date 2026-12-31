import { createMatchView } from './match-view.js';
import { contextDiagnostics } from './webgl-context.js';

// The scene lives for a room. Each round supplies its own collision world,
// player state and interactions. Only the host starts or stops the frame loop.
export async function createOnlineMatchView({
  runtime, root, target, map, adapter, signal, onProgress, onPause, onError,
}, mount = createMatchView) {
  signal.throwIfAborted();
  const createModeView = await adapter.view?.();
  signal.throwIfAborted();
  const doc = target.ownerDocument, win = doc.defaultView;
  const { renderer } = runtime.gfx, canvas = renderer.domElement;
  const lifetime = new AbortController(), options = { signal: lifetime.signal };
  let view, match, playing = false, blurred = false, lost = false, loaded = false;
  const closed = () => lifetime.signal.aborted;
  function suspended() {
    if (closed() || doc.hidden || blurred || runtime.touch?.portrait) return true;
    if (!lost) return false;
    // Three restores its context before the lobby has finished its own GPU
    // rebuild. A resume must wait for both before reconfiguring the surface.
    const status = contextDiagnostics(canvas)?.status;
    return renderer.getContext().isContextLost() || status === 'restoring' || status === 'failed';
  }
  function requestPause() {
    if (playing) onPause();
  }
  function pause() {
    if (!playing) return;
    playing = false;
    view.controls.disable();
    view.screen('paused', match?.state);
  }
  function play(drag = false) {
    if (!match || suspended()) return false;
    if (playing) return true;
    if (lost) {
      view.scene.recover(false);
      lost = false;
    }
    view.configure();
    view.enableAudio();
    playing = true;
    view.controls.enable(runtime.devices?.effective === 'touch', drag);
    if (playing) view.screen('playing', match.state);
    return playing;
  }
  function reset() {
    if (closed()) return;
    pause();
    match = null;
    view.controls.rearm();
    view.scene.reset();
    view.hud.reset();
  }
  function event(e, state = match?.state) {
    if (closed() || !match) return;
    // Server confirmations still update damage and kills. A shot echo
    // would play the muzzle, recoil and sound a second time.
    const me = state?.me;
    if (e.type === 'shot' && !e.local && e.id === me?.id) return;
    // Keep the roster and glass current while paused, without queueing
    // stale hit markers, gunfire or grenade effects for the first frame back.
    if (!playing && e.type !== 'room' && e.type !== 'glass' && e.type !== 'round-start') return;
    view.scene.event(e, me, state);
    view.hud.event(e, me, state);
  }
  function prepare(next) {
    if (closed() || match === next) return;
    if (match) reset();
    match = next;
    const { mapData, world, state } = match;
    view.scene.prepare(map, { mapData, world });
    view.hud.prepare(mapData);
    // The network adapter can synchronously deliver the initial room
    // before this view has a world. Seed already broken panes and names.
    if (state?.room) event(state.room, state);
  }
  function dispose() {
    if (closed()) return;
    signal.removeEventListener('abort', dispose);
    playing = false;
    match = null;
    lifetime.abort(signal.reason);
    view?.dispose();
  }
  signal.addEventListener('abort', dispose, { once: true });
  try {
    view = mount({ runtime, root, target, adapter, signal: lifetime.signal, createModeView, onProgress,
      networked: true, onPause: requestPause, interact: () => playing && match?.interact?.() === true });
    view.screen('loading');
    win.addEventListener('blur', () => { blurred = true; }, options);
    win.addEventListener('focus', () => { blurred = false; }, options);
    win.addEventListener('pagehide', requestPause, options);
    win.addEventListener('resize', () => {
      if (playing && !lost) {
        try { view.scene.redraw(true); } catch (error) { onError(error); }
      }
    }, options);
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      if (!loaded) return onError(Error('显卡连接已中断，请在画面恢复后重试。'));
      lost = true;
      try { view.scene.contextLost(); requestPause(); } catch (error) { onError(error); }
    }, options);
    await view.scene.load(map);
    lifetime.signal.throwIfAborted();
    loaded = true;
    return {
      prepare, event, play, pause, reset, dispose,
      unlock(item) { if (!closed() && playing) view.hud.unlock?.(item); },
      clearUnlocks() { if (!closed()) view.hud.clearUnlocks?.(); },
      setActorGear(gear) {
        if (match && !closed()) view.scene.setActorGear(gear);
      },
      get suspended() { return suspended(); },
      async models({ weapon, build, partner }) {
        lifetime.signal.throwIfAborted();
        await view.scene.models(weapon, build, partner);
        lifetime.signal.throwIfAborted();
      },
      read(dt, state) {
        if (!playing) return;
        const live = state.phase === 'live' && !!state.me?.alive;
        return view.controls.read(state.ads, view.scene.zoom, dt, live, view.hud.boardOpen);
      },
      draw(dt, state, input) {
        if (!playing || !state.me) return;
        view.syncGraphics();
        const { aim, speed, optic, reticle } = view.scene.update(dt, state, input);
        view.hud.update(dt, state, aim, speed, optic, reticle, input);
      },
      stats() { return { device: view.controls.device, ...view.scene.stats() }; },
    };
  } catch (error) { dispose(); throw error; }
}
