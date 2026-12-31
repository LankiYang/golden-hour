import test from 'node:test';
import assert from 'node:assert/strict';
import { SoloConnection } from './solo-connection.js';
import { fetchSoloResource, loadSoloFiles } from './solo-map.js';

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const workers = [], failures = [], events = [];
  const previous = globalThis.Worker;
  t.after(() => {
    if (previous) globalThis.Worker = previous;
    else delete globalThis.Worker;
  });
  globalThis.Worker = class Worker {
    constructor(url) { this.url = url.href; this.messages = []; workers.push(this); }
    postMessage(message) { this.messages.push(message); }
    terminate() { this.stopped = true; }
    receive(data) { this.onmessage({ data }); }
  };
  const net = new SoloConnection({ id: 'sublevel-07', version: '4' });
  net.addEventListener('disconnected', e => failures.push(e.detail));
  net.addEventListener('event', e => events.push(e.detail));
  return { net, workers, failures, events, advance: ms => t.mock.timers.tick(ms) };
}

test('a failed module import restarts the same map once, before the only join', async t => {
  const { net, workers, failures, events, advance } = fixture(t);
  const ready = net.load();
  assert.equal(net.load(), ready);
  const first = workers[0];
  first.onerror({});
  assert.ok(first.stopped);
  advance(200);
  assert.equal(workers.length, 2);
  assert.equal(workers[1].url, first.url);
  first.receive({ type: 'welcome', id: 2 });
  first.onerror({});
  workers[1].receive({ type: 'ready', classic: true });
  assert.ok((await ready).classic);
  await net.connect({ classic: true });
  advance(50000);
  assert.deepEqual(first.messages, []);
  assert.equal(workers[1].messages.length, 1);
  assert.equal(workers[1].messages[0].kind, 'join');
  assert.deepEqual([failures, events], [[], []]);
  await net.leave();
});

test('cancellation in retry backoff does not revive a discarded worker', async t => {
  const { net, workers, failures, advance } = fixture(t);
  const ready = net.load();
  workers[0].receive({ type: 'failed', retryable: true, message: 'offline' });
  await net.leave();
  await assert.rejects(ready, { name: 'AbortError' });
  advance(50000);
  assert.equal(workers.length, 1);
  assert.deepEqual(failures, []);
});

test('a second failed import reports only once and never starts a third bot match', async t => {
  const { net, workers, failures, advance } = fixture(t);
  const ready = net.load();
  workers[0].onerror({});
  advance(200);
  workers[1].onerror({});
  await assert.rejects(ready, /无法启动/);
  workers[1].onerror({});
  advance(50000);
  assert.equal(workers.length, 2);
  assert.ok(workers.every(w => w.stopped));
  assert.equal(failures.length, 1);
});

test('never replay a running match, even on a retryable error', async t => {
  const { net, workers, failures, advance } = fixture(t);
  const ready = net.load();
  workers[0].receive({ type: 'ready' });
  await ready;
  await net.connect({});
  workers[0].receive({ type: 'failed', retryable: true, message: 'stop' });
  advance(50000);
  assert.deepEqual(failures, ['stop']);
  assert.equal(workers.length, 1);
  assert.ok(workers[0].stopped);
  assert.equal(net.writer, false);
});

test('one deadline covers retries and a corrupt local manifest does not retry', async t => {
  const { net, workers, failures, advance } = fixture(t);
  const result = net.load();
  advance(44900);
  workers[0].onerror({});
  advance(300);
  await assert.rejects(result, /超时/);
  assert.equal(workers.length, 1);
  assert.equal(failures.length, 1);
  await assert.rejects(fetchSoloResource('x', async () => { throw TypeError('network'); }), { retryable: true });
  await assert.rejects(fetchSoloResource('x', async () => new Response('', { status: 503 })), { retryable: true });
  await assert.rejects(loadSoloFiles('hotel', '3', async () => Response.json({ schema: 2 })),
    error => /版本不一致/.test(error.message) && !error.retryable);
});
