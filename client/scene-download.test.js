import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSceneBuffer } from './maps/scene-download.js';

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
