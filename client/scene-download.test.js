import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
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

test('unpacked fetchers retain ownership even when they emit the same full buffer twice', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const body = new ReadableStream({ start(c) {
    c.enqueue(bytes);
    c.enqueue(bytes);
    c.enqueue(bytes.subarray(1));
    c.close();
  } });
  const data = await readSceneBuffer(new Response(body), 8);
  assert.deepEqual([...new Uint8Array(data)], [1, 2, 3, 1, 2, 3, 2, 3]);
  assert.deepEqual([...bytes], [1, 2, 3]);
});

// Apply the same table substitution as the packager to just the two reader
// modules. Observe one local stream without patching any browser prototypes.
async function packedScene(t) {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'packed-scene-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = name => pathToFileURL(join(dir, name));
  await mkdir(file('client/maps'), { recursive: true });
  await writeFile(file('package.json'), '{"type":"module"}');
  const source = await readFile(new URL('./packed-assets.js', import.meta.url), 'utf8');
  await writeFile(file('client/packed-assets.js'), source.replace('/* toy-assets */ {}', '{"scene.glb":"scene.bin"}'));
  await copyFile(new URL('./maps/scene-download.js', import.meta.url), file('client/maps/scene-download.js'));
  const { fetchAsset } = await import(file('client/packed-assets.js'));
  const { readSceneBuffer: read } = await import(file('client/maps/scene-download.js'));
  const bytes = Uint8Array.from({ length: 128 * 1024 + 13 }, (_, i) => i % 251);
  const open = () => fetchAsset(file('scene.glb'), {}, url => {
    assert.equal(url.href, file('scene.bin').href);
    return new Response(gzipSync(bytes));
  });
  return { bytes, open, read };
}

test('packed scene releases each private gzip output after copying, preserving progress and cloned responses', async t => {
  const { bytes, open, read } = await packedScene(t);
  const res = await open();
  const chunks = [], acquire = res.body.getReader.bind(res.body);
  t.mock.method(res.body, 'getReader', () => {
    const reader = acquire(), next = reader.read.bind(reader);
    t.mock.method(reader, 'read', async () => {
      const item = await next();
      if (!item.done) chunks.push({ view: item.value, size: item.value.byteLength });
      return item;
    });
    return reader;
  });
  let loaded = 0;
  const data = await read(res, bytes.length, undefined, (n, total) => {
    const { view, size } = chunks.at(-1);
    loaded += size;
    assert.equal(n, loaded);
    assert.equal(total, bytes.length);
    assert.equal(view.byteLength, typeof ArrayBuffer.prototype.transfer === 'function' ? 0 : size);
  });
  assert.equal(loaded, bytes.length);
  assert.equal(new Set(chunks.map(c => c.view.buffer)).size, chunks.length);
  assert.deepEqual(new Uint8Array(data), bytes);
  const original = await open(), copy = original.clone();
  assert.deepEqual(new Uint8Array(await read(original, bytes.length)), bytes);
  assert.deepEqual(new Uint8Array(await copy.arrayBuffer()), bytes);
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
