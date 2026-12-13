import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bakeAudio } from './audio-bake.js';

test('worker PCM matches every renderer cue including composite and transferred samples', () => {
  const source = readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('var qc=Math.PI*2,qt='), source.indexOf('var Xd={crack:'));
  const worker = readFileSync(new URL('audio-bake-worker.js', import.meta.url), 'utf8');
  assert.ok(worker.includes(code), 'regenerate with node tools/adapt-audio-worker.mjs');
  for (const rate of [44100, 48000]) {
    const { queue, bake } = Function(code + ';return { queue:B$(), bake:Nb }')();
    const pending = new Set(queue);
    let done = false;
    const self = { postMessage(message, transfer) {
      if (!message) { done = true; return; }
      const { key, pcm } = structuredClone(message, { transfer });
      assert.ok(pending.delete(key));
      assert.deepEqual(pcm, bake(rate, key), key);
    }};
    Function('self', worker)(self);
    self.onmessage({ data: { rate, queue } });
    assert.equal(pending.size, 0);
    assert.ok(done);
  }
});

test('audio worker failure preserves on-demand sounds and schedules only missing entries', t => {
  const previous = globalThis.Worker;
  t.after(() => { if (previous) globalThis.Worker = previous; else delete globalThis.Worker; });
  let instance, remaining;
  globalThis.Worker = class {
    constructor() { instance = this; }
    postMessage() {}
    terminate() { this.stopped = true; }
  };
  const cache = {};
  assert.ok(bakeAudio(48000, ['a','b','c'], cache, queue => { remaining = queue; }));
  cache.a = 1;
  instance.onmessage({ data: { key:'a', pcm:2 } });
  instance.onmessage({ data: { key:'b', pcm:3 } });
  instance.onerror();
  assert.deepEqual(cache, { a:1, b:3 });
  assert.deepEqual(remaining, ['c']);
  assert.equal(instance.stopped, true);
  delete globalThis.Worker;
  assert.equal(bakeAudio(48000, ['a'], {}, () => {}), false);
});
