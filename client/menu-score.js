// The lobby owns the compressed track. Let the decoded audio go after each
// fade so gameplay does not pin a minute of stereo PCM in memory.
const track = new URL('../assets/first-light.mp3', import.meta.url);
export function createMenuScore(engine, original = () => {}) {
  const lifetime = new AbortController();
  let encoded;
  let wanted = false, source, gain, pending, failed = false;

  async function load(ctx) {
    if (!encoded) {
      const response = await fetch(track, { signal: lifetime.signal });
      if (!response.ok) throw Error('Music unavailable');
      const bytes = await response.arrayBuffer();
      if (lifetime.signal.aborted) return;
      encoded = bytes;
    }
    // decodeAudioData takes ownership of its input.
    if (wanted) return ctx.decodeAudioData(encoded.slice(0));
  }

  function start() {
    const ctx = engine.ctx;
    if (!ctx || !engine.musicDuck || failed) return original(true);
    if (source || pending) return;
    pending = load(ctx)
      .then(buffer => {
        if (!wanted || !buffer) return;
        const node = ctx.createBufferSource();
        const level = ctx.createGain();
        node.buffer = buffer;
        node.loop = true;
        // 100 ms of guard audio on each side of the 32-bar phrase.
        node.loopStart = (buffer.duration - 60) / 2;
        node.loopEnd = node.loopStart + 60;
        node.connect(level);
        level.connect(engine.musicDuck);
        node.onended = () => {
          node.disconnect();
          level.disconnect();
        };
        const now = ctx.currentTime;
        level.gain.setValueAtTime(0, now);
        level.gain.linearRampToValueAtTime(.34, now + .32);
        original(false);
        node.start(now, node.loopStart);
        source = node;
        gain = level.gain;
      })
      .catch(() => {
        encoded = null;
        failed = true;
        if (wanted) original(true);
      })
      .finally(() => { pending = null; });
  }

  function menu(on) {
    if (lifetime.signal.aborted) return;
    if (on && !wanted) failed = false;
    wanted = Boolean(on);
    if (wanted) return start();
    original(false);
    if (!source) return;
    const now = source.context.currentTime;
    const current = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
    gain.linearRampToValueAtTime(0, now + .28);
    source.stop(now + .3);
    source = gain = null;
  }
  function retry() {
    if (!failed || !wanted || lifetime.signal.aborted) return;
    failed = false;
    start();
  }
  function dispose() {
    menu(false);
    lifetime.abort();
    encoded = null;
  }
  return { menu, retry, dispose };
}

// Only the native compatibility layer needs to adapt an existing music bus.
export function installMenuScore(audio) {
  const engine = audio?._engine;
  if (!engine?.menu || !audio.music?.menu) return;
  const score = createMenuScore(engine, audio.music.menu.bind(audio.music));
  audio.music.menu = score.menu;
  if (engine.menu.want) audio.music.menu(true);
}
