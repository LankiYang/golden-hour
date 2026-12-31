import { createMenuScore } from './menu-score.js';
import { createEffectsAudio } from './training-audio.js';

// Keep UI events on the existing bank of short effects. Combat owns its
// own voices so a pause can silence the world while leaving menus audible.
const cues = {
  hover: ['click', .10, 1.5], click: ['click', .28, 1],
  confirm: ['reload', .32, 1.35], error: ['click', .32, .55],
  deploy: ['reload', .39, .92], countdown: ['countdown', .39, 1], go: ['countdown', .49, 1.4],
  victory: ['kill', .46, 1.12], defeat: ['hurt', .34, .96],
  unlock: ['kill', .32, 1.4], rankup: ['kill', .38, 1.25],
};

export function createShellAudio(runtime, { doc = document } = {}) {
  const win = doc.defaultView ?? globalThis;
  const events = new AbortController();
  const mixer = {}, score = createMenuScore(mixer), last = new Map();
  const volumes = { master: .8, sfx: 1, music: .6 };
  let effects, pending, inMenu = true, scoring = false, away = false;
  const active = () => !events.signal.aborted && !doc.hidden && !away;

  function sync() {
    if (!mixer.ctx) return;
    const master = active() ? volumes.master : 0;
    mixer.sfxVol.gain.value = master * volumes.sfx;
    mixer.musicDuck.gain.value = master * volumes.music;
    effects?.setActive(mixer.sfxVol.gain.value > 0);
    if (!mixer.sfxVol.gain.value) {
      last.clear();
      pending = null;
    }
    // Never load a track on a muted boot. Once playing, leave it in place
    // during slider changes and page suspension, until the match takes over.
    const start = inMenu && (scoring || (mixer.musicDuck.gain.value > 0 && mixer.ctx.state === 'running'));
    if (scoring !== start) {
      scoring = start;
      score.menu(start);
    }
  }

  function setVolumes(settings = runtime.ctx.settings) {
    for (const name of Object.keys(volumes)) {
      const value = settings[name];
      if (Number.isFinite(value)) volumes[name] = Math.min(1, Math.max(0, value));
    }
    sync();
  }

  function init() {
    if (!active() || mixer.ctx?.state === 'running') return;
    if (!mixer.ctx) {
      const Context = win.AudioContext || win.webkitAudioContext;
      if (!Context) return;
      let ctx;
      try { ctx = new Context(); } catch { return; }
      mixer.ctx = ctx;
      for (const name of ['sfxVol', 'musicDuck']) {
        mixer[name] = ctx.createGain();
        mixer[name].connect(ctx.destination);
      }
      sync();
    }
    const { ctx } = mixer;
    if (ctx.state === 'running') return;
    void ctx.resume().then(() => {
      if (events.signal.aborted || ctx.state !== 'running') return;
      if (!active()) return visibility();
      sync();
      const cue = pending;
      pending = null;
      if (cue && performance.now() - cue.time < 150) ui(cue.name);
    }, () => {}); // A later gesture can retry a blocked resume.
  }

  function ui(name) {
    if (!active() || !Object.hasOwn(cues, name) || !mixer.sfxVol?.gain.value) return;
    const { ctx } = mixer;
    if (ctx.state !== 'running') {
      if (name !== 'hover') pending = { name, time: performance.now() };
      return;
    }
    if (ctx.currentTime - last.get(name) < .025) return;
    last.set(name, ctx.currentTime);
    if (!effects) {
      effects = createEffectsAudio({ sharedContext: ctx, volume: () => mixer.sfxVol.gain.value });
      effects.enable(true);
    }
    effects.play(...cues[name]);
  }

  function menu(on) {
    if (events.signal.aborted) return;
    inMenu = Boolean(on);
    sync();
  }

  function visibility() {
    if (!mixer.ctx) return;
    sync();
    if (active()) return init();
    // A brief app switch can finish before Web Audio acknowledges suspension.
    void mixer.ctx.suspend().then(init, () => {});
  }

  function dispose() {
    if (events.signal.aborted) return;
    events.abort();
    inMenu = false;
    sync();
    score.dispose();
    effects?.dispose();
    mixer.sfxVol?.disconnect();
    mixer.musicDuck?.disconnect();
    void mixer.ctx?.close().catch(() => {});
  }

  setVolumes();
  const { signal } = events;
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'click'])
    doc.addEventListener(type, init, { capture: true, signal });
  doc.addEventListener('visibilitychange', visibility, { signal });
  win.addEventListener?.('online', () => {
    if (active() && inMenu && mixer.musicDuck?.gain.value > 0) score.retry();
  }, { signal });
  win.addEventListener?.('pagehide', event => {
    if (!event.persisted) return dispose();
    away = true;
    visibility();
  }, { signal });
  win.addEventListener?.('pageshow', () => { away = false; visibility(); }, { signal });
  return { init, ui, setVolumes, music: { menu }, dispose, _engine: mixer };
}
