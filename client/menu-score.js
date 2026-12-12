// The native menu hook fires on every pointerdown, including volume changes.
// Reuse its mixer and ducking, but keep only one score voice and no combat loop.
const track = new URL('../assets/first-light.mp3', import.meta.url);
export function installMenuScore(audio) {
  const engine = audio?._engine;
  if (!engine?.menu || !audio.music?.menu) return;
  const original = audio.music.menu.bind(audio.music);
  let wanted = false, source, gain, pending, failed = false;

  function start() {
    const ctx = engine.ctx;
    if (!ctx || !engine.musicDuck || failed) return original(true);
    if (source || pending) return;
    pending = fetch(track)
      .then(response => {
        if (!response.ok) throw Error('Music unavailable');
        return response.arrayBuffer();
      })
      .then(bytes => wanted ? ctx.decodeAudioData(bytes) : null)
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
        failed = true;
        if (wanted) original(true);
      })
      .finally(() => { pending = null; });
  }

  audio.music.menu = on => {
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
  };
  if (engine.menu.want) audio.music.menu(true);
}
