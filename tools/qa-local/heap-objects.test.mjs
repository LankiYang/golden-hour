import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { heapObjectCounts, recordHeapObjects } from './heap-objects.mjs';

const graph = {
  snapshot: { meta: { node_fields: ['name', 'self_size', 'type'], node_types: [
    'string', 'number', ['object', 'native', 'code', 'string'],
  ] } },
  nodes: [0, 200, 0, 0, 12, 1, 1, 2, 1, 1, 3, 1, 2, 55, 0, 3, 27, 2, 0, 32, 2, 1, 4, 3],
  strings: ['ArrayBuffer', 'WebGLProgram', 'private-test-name', 'source-text'],
};

test('heap counts follow graph metadata, separate native resources and omit page content', () => {
  assert.deepEqual(heapObjectCounts(graph), {
    codeBytes: 59, object: { ArrayBuffer: 1 }, native: { WebGLProgram: 2, ArrayBuffer: 1 },
  });
  assert.throws(() => heapObjectCounts({ ...graph, nodes: [1] }), /Unsupported/);
});

const event = 'HeapProfiler.addHeapSnapshotChunk';
function pageWithGraph(dump) {
  const page = new EventEmitter();
  page.send = async method => {
    if (method === 'Runtime.getHeapUsage') return { usedSize: 99, backingStorageSize: 70 };
    if (method !== 'HeapProfiler.takeHeapSnapshot') return;
    page.emit(event, { chunk: dump.slice(0, 10) });
    page.emit(event, { chunk: dump.slice(10) });
  };
  return page;
}

test('heap checks sample the first, middle and final exits without keeping raw events', async () => {
  const page = pageWithGraph(JSON.stringify(graph)), report = {};
  for (let i = 1; i <= 9; ++i) await recordHeapObjects(page, report, i, 9);
  assert.deepEqual(report.heapObjects.map(s => s.round), [1, 5, 9]);
  assert.ok(report.heapObjects.every(s => s.codeBytes === 59 && s.usedSize === 99 && s.backingStorageSize === 70));
  assert.doesNotMatch(JSON.stringify(report), /private-test-name|source-text/);
  assert.equal(page.listenerCount(event), 0);
});

test('interrupted dumps leave no listeners and malformed contents are not echoed', async () => {
  const page = pageWithGraph('private-test-name');
  await assert.rejects(recordHeapObjects(page, {}, 1, 1), { message: 'Incomplete Chromium heap graph' });
  assert.equal(page.listenerCount(event), 0);
  page.send = async method => {
    if (method === 'HeapProfiler.takeHeapSnapshot') throw Error('closed');
    return {};
  };
  await assert.rejects(recordHeapObjects(page, {}, 1, 1), /closed/);
  assert.equal(page.listenerCount(event), 0);
});
