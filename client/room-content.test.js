import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomContent } from './room-content.js';

test('room broadcasts share one asset download and reuse the prepared result', async () => {
  const content = new RoomContent();
  let count = 0, finish;
  const load = () => { count++; return new Promise(resolve => { finish = resolve; }); };
  const first = content.prepare('one', load);
  const second = content.prepare('one', load);
  await Promise.resolve();
  assert.equal(count, 1);
  finish('scene');
  assert.equal(await second, 'scene');
  assert.equal(content.prepare('one', load), first);
  assert.equal(count, 1);
});

test('leaving aborts in-flight content and a new generation can retry', async () => {
  const content = new RoomContent();
  let signal;
  const first = content.prepare('one', async s => { signal = s; });
  await first;
  content.reset();
  assert.equal(signal.aborted, true);
  await content.prepare('two', async s => { assert.equal(s.aborted, false); });
  await assert.rejects(content.prepare('bad', async () => { throw Error('failed'); }), /failed/);
  assert.equal(await content.prepare('bad', async () => 'retried'), 'retried');
});
