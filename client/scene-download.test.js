import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { downloadSceneBuffer, readSceneBuffer } from './maps/scene-download.js';

function response(chunks) {
  return new Response(new ReadableStream({ start(controller) {
    for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
    controller.close();
  } }), { headers: { 'Content-Length': '1' } });
}

test('scene progress uses decoded manifest size and preserves downloaded bytes', async () => {
  const progress = [];
  const buffer = await readSceneBuffer(response([[1, 2], [3, 4, 5]]), 5, undefined,
    (loaded, total) => progress.push([loaded, total]));
  assert.deepEqual([...new Uint8Array(buffer)], [1, 2, 3, 4, 5]);
  assert.deepEqual(progress, [[2, 5], [5, 5]]);
});

test('partial and oversized models are rejected before parsing', async () => {
  await assert.rejects(readSceneBuffer(response([[1]]), 2), /下载不完整/);
  await assert.rejects(readSceneBuffer(response([[1, 2, 3]]), 2), /大小与服务器版本不一致/);
});

test('cancelled scene downloads stop reporting progress and release the reader', async () => {
  const controller = new AbortController();
  const res = response([[1], [2]]);
  let count = 0;
  await assert.rejects(readSceneBuffer(res, 2, controller.signal, () => {
    count++;
    controller.abort();
  }), { name: 'AbortError' });
  assert.equal(count, 1);
  assert.equal(res.body.locked, false);
});

test('a stalled map body times out, closes the request, and can be downloaded again', {timeout: 15000}, async () => {
  let requests = 0, disconnected;
  const closed = new Promise(resolve => { disconnected = resolve; });
  const server = createServer((request, reply) => {
    if (++requests === 1) {
      reply.on('close', disconnected);
      reply.write(Uint8Array.of(1));
    } else {
      reply.end(Uint8Array.of(1, 2));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port;
    // Give a cold, busy test runner time to establish the HTTP connection.
    // If it times out before the first byte, no reply exists to emit close.
    const progress = [];
    await assert.rejects(downloadSceneBuffer(url, 2, undefined, n => progress.push(n), { idleMs: 1500 }), /长时间没有进度/);
    assert.deepEqual(progress, [1]);
    await closed;
    assert.deepEqual([...new Uint8Array(await downloadSceneBuffer(url, 2))], [1, 2]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('downloadSceneBuffer forwards explicit cache mode for stale-cache reload retries', async () => {
  const seen = [];
  const fetcher = async (_url, opts) => {
    seen.push(opts.cache);
    return response([[7, 8]]);
  };
  const buf = await downloadSceneBuffer('http://example.test/scene.glb', 2, undefined, undefined, { fetcher, cache: 'reload' });
  assert.deepEqual([...new Uint8Array(buf)], [7, 8]);
  assert.deepEqual(seen, ['reload']);
});
