import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createShellAudio } from './shell-audio.js';
import { installMenuScore } from './menu-score.js';
import { createEffectsAudio } from './training-audio.js';

function fixture(t, { master = .8, music = .6, sfx = 1 } = {}) {
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { defaultView: win });
  const contexts = [], sources = [], tracks = [];
  const node = () => ({
    connect(next) { this.next = next; },
    disconnect() { this.next = null; },
  });
  win.AudioContext = class {
    constructor() {
      contexts.push(this);
      this.currentTime = 0;
      this.sampleRate = 8000;
      this.destination = {};
      this.state = 'suspended';
    }
    createGain() {
      return { ...node(), gain: { value: 1, cancelScheduledValues() {},
        setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; } } };
    }
    createBuffer(channels, length) {
      return { getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      return { ...node(), context: this, playbackRate: {}, start() { sources.push(this); },
        stop() { this.stopped = true; this.onended?.(); } };
    }
    async decodeAudioData() { return { duration: 60.2 }; }
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
  };
  t.mock.method(globalThis, 'fetch', async url => {
    tracks.push(url.pathname);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) };
  });
  const runtime = { ctx: { settings: { master, sfx, music } } };
  const audio = createShellAudio(runtime, { doc });
  // Shared boot code can call the legacy installer without wrapping twice.
  installMenuScore(audio);
  t.after(audio.dispose);
  return { audio, mixer: audio._engine, contexts, sources, tracks, doc, win,
    gesture: (type = 'pointerdown') => doc.dispatchEvent(new Event(type)),
    page: (type, persisted) => win.dispatchEvent(Object.assign(new Event(type), { persisted })) };
}

test('a gesture unlocks one context, menu and report effects use the saved mix and mute promptly', async t => {
  const { audio, mixer, sources, contexts, tracks, gesture } = fixture(t, { master: .5, sfx: .25, music: 0 });
  audio.ui('hover');
  assert.equal(contexts.length, 0);
  gesture('keydown');
  gesture();
  gesture('click');
  await setImmediate();
  assert.deepEqual(contexts, [mixer.ctx]);
  assert.equal(tracks.length, 0);
  audio.ui('click');
  audio.ui('click');
  audio.ui('confirm');
  audio.ui('unknown');
  assert.equal(sources.length, 2);
  assert.notEqual(sources[0].buffer, sources[1].buffer);
  const level = sources[0].next.gain.value;
  assert.equal(level, .28 * .5 * .25);
  audio.setVolumes({ master: -1, sfx: 2, music: NaN });
  assert.ok(sources.every(s => s.stopped));
  audio.ui('confirm');
  assert.equal(sources.length, 2);
  audio.setVolumes({ master: .5 });
  audio.ui('click');
  assert.equal(sources[2].next.gain.value, 4 * level);
  for (const cue of ['hover', 'error', 'deploy', 'countdown', 'go', 'victory', 'defeat', 'rankup', 'unlock'])
    audio.ui(cue);
  assert.equal(sources.length, 12);
  assert.equal(tracks.length, 0);
});

test('deployment cancels a pending track, combat borrows the context and return starts one menu loop', async t => {
  const { audio, mixer, contexts, sources, tracks, gesture } = fixture(t);
  gesture();
  await Promise.resolve(); // Let resume start the fetch before deployment.
  assert.equal(tracks.length, 1);
  audio.music.menu(false);
  await setImmediate();
  assert.equal(sources.length, 0);
  const battle = createEffectsAudio({ sharedContext: mixer.ctx });
  battle.enable(true);
  battle.play('shot', .5);
  gesture('keydown');
  gesture('click');
  audio.init();
  assert.equal(sources.length, 1);
  battle.dispose();
  assert.equal(mixer.ctx.state, 'running');
  audio.music.menu(true);
  audio.music.menu(true);
  gesture();
  await setImmediate();
  assert.equal(contexts.length, 1);
  assert.equal(tracks.length, 1, 'return to the menu should reuse the downloaded track');
  assert.ok(tracks.every(path => path.endsWith('/assets/first-light.mp3')));
  assert.equal(sources.length, 2);
  assert.equal(sources[1].loop, true);
  assert.equal(sources[1].next.next, mixer.musicDuck);
  assert.equal(mixer.musicDuck.gain.value, .48);
  audio.setVolumes({ music: 0 });
  audio.setVolumes({ music: .25 });
  assert.equal(mixer.musicDuck.gain.value, .2);
  assert.equal(tracks.length, 1);
  audio.music.menu(false);
  assert.ok(sources[1].stopped);
});

test('hidden and cached pages go quiet, permanent exit releases the context and gesture listeners', async t => {
  const { audio, mixer, doc, sources, tracks, gesture, page } = fixture(t);
  gesture();
  await setImmediate();
  audio.ui('confirm');
  doc.hidden = true;
  gesture('visibilitychange');
  assert.equal(mixer.ctx.state, 'suspended');
  assert.ok(sources[1].stopped);
  gesture();
  audio.ui('click');
  assert.equal(sources.length, 2);
  doc.hidden = false;
  gesture('visibilitychange');
  assert.equal(mixer.ctx.state, 'running');
  page('pagehide', true);
  assert.equal(mixer.ctx.state, 'suspended');
  page('pageshow', true);
  assert.equal(mixer.ctx.state, 'running');
  assert.equal(tracks.length, 1);
  assert.ok(!sources[0].stopped);
  page('pagehide', false);
  gesture();
  audio.dispose();
  assert.equal(mixer.ctx.state, 'closed');
  assert.ok(sources[0].stopped);
  assert.equal(mixer.musicDuck.next, null);
});

test('the first click survives an async unlock, a rejected resume retries on the next gesture', async t => {
  const { audio, sources, win, gesture } = fixture(t, { music: 0 });
  let attempts = 0;
  win.AudioContext.prototype.resume = async function () {
    if (++attempts === 1) throw Error('gesture required');
    await Promise.resolve();
    this.state = 'running';
  };
  gesture();
  await setImmediate();
  gesture('click');
  audio.ui('click');
  assert.equal(sources.length, 0);
  await setImmediate();
  assert.equal(sources.length, 1);
});

test('no Web Audio or disposal while loading leaves the menu usable and silent', async t => {
  const { audio, win, gesture, contexts, sources, tracks } = fixture(t);
  const Context = win.AudioContext;
  delete win.AudioContext;
  gesture();
  audio.ui('click');
  assert.equal(contexts.length, 0);
  win.webkitAudioContext = Context;
  gesture();
  await Promise.resolve();
  assert.equal(tracks.length, 1);
  audio.dispose();
  await setImmediate();
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].state, 'closed');
  assert.equal(sources.length, 0);
});

test('a late suspend cannot strand a visible menu without sound', async t => {
  const { mixer, doc, win, gesture, tracks } = fixture(t);
  win.AudioContext.prototype.suspend = async function () {
    await Promise.resolve();
    this.state = 'suspended';
  };
  gesture();
  await setImmediate();
  doc.hidden = true;
  gesture('visibilitychange');
  doc.hidden = false;
  gesture('visibilitychange');
  await setImmediate();
  assert.equal(mixer.ctx.state, 'running');
  assert.equal(tracks.length, 1);
});

test('a late unlock cannot restart audio in a hidden tab', async t => {
  const { mixer, doc, win, gesture, tracks } = fixture(t);
  win.AudioContext.prototype.resume = async function () {
    await Promise.resolve();
    this.state = 'running';
  };
  gesture();
  doc.hidden = true;
  gesture('visibilitychange');
  await setImmediate();
  assert.equal(mixer.ctx.state, 'suspended');
  assert.equal(tracks.length, 0);
});

test('network recovery retries a failed download only in the lobby and subsequent returns work offline', async t => {
  const { audio, win, gesture, sources } = fixture(t);
  let attempts = 0, decodes = 0;
  globalThis.fetch.mock.mockImplementation(async () => {
    if (++attempts === 1) throw TypeError('transient connection failure');
    return new Response(Uint8Array.of(1, 2, 3));
  });
  win.AudioContext.prototype.decodeAudioData = async data => {
    assert.equal(data.byteLength, 3);
    structuredClone(data, { transfer: [data] });
    decodes++;
    return { duration: 60.2 };
  };
  gesture();
  await setImmediate();
  assert.equal(attempts, 1);
  assert.equal(sources.length, 0);
  win.dispatchEvent(new Event('online'));
  win.dispatchEvent(new Event('online'));
  await setImmediate();
  assert.equal(attempts, 2);
  assert.equal(sources.length, 1);
  for (let i = 0; i < 3; i++) {
    audio.music.menu(false);
    assert.equal(sources.at(-1).stopped, true);
    win.dispatchEvent(new Event('online'));
    await setImmediate();
    assert.equal(sources.length, i + 1);
    audio.music.menu(true);
    await setImmediate();
    assert.equal(sources.length, i + 2);
  }
  assert.equal(decodes, 4);
  assert.equal(attempts, 2);
  audio.dispose();
  win.dispatchEvent(new Event('online'));
  assert.equal(sources.at(-1).stopped, true);
});
