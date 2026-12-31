// Only for loopback QA with disposable profiles. Discard the full heap graph
// in memory. Neither raw strings nor arbitrary constructor names go to reports.
const classes = new Map([
  ['native', new Set([
    'ArrayBuffer', 'ImageBitmap', 'WebGLBuffer', 'WebGLProgram', 'WebGLShader',
    'WebGLTexture', 'WebGLUniformLocation', 'WebGLVertexArrayObject', 'WebGLFramebuffer',
    'WebGLRenderbuffer', 'EventListener', 'blink::NetworkResourcesData::ResourceData',
  ])],
  ['object', new Set(['ArrayBuffer', 'GLTFParser', 'HTMLCanvasElement'])],
]);

export function heapObjectCounts({ snapshot, nodes, strings }) {
  const { node_fields: fields, node_types: types } = snapshot.meta;
  const type = fields.indexOf('type'), name = fields.indexOf('name'), size = fields.indexOf('self_size');
  if (Math.min(type, name, size) < 0 || !Array.isArray(types[type]) || nodes.length % fields.length)
    throw Error('Unsupported Chromium heap graph');
  const counts = { codeBytes: 0, native: {}, object: {} };
  for (let i = 0; i < nodes.length; i += fields.length) {
    const kind = types[type][nodes[i + type]];
    if (kind === 'code') counts.codeBytes += nodes[i + size];
    else if (classes.has(kind)) {
      const label = strings[nodes[i + name]];
      if (classes.get(kind).has(label)) counts[kind][label] = (counts[kind][label] ?? 0) + 1;
    }
  }
  return counts;
}

// Compare exits at the same point in the playlist. Limit full captures even
// during long runs. CDP sampling and snapshot collection are both intrusive.
export async function recordHeapObjects(cdp, report, round, total) {
  if (round !== 1 && round !== Math.ceil(total / 2) && round !== total) return;
  if (round === 1) await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize, backingStorageSize } = await cdp.send('Runtime.getHeapUsage');
  const parts = [];
  const collect = ({ chunk }) => parts.push(chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', collect);
  try {
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  } finally {
    cdp.off('HeapProfiler.addHeapSnapshotChunk', collect);
  }
  let graph;
  try { graph = JSON.parse(parts.join('')); }
  catch { throw Error('Incomplete Chromium heap graph'); }
  const stats = { round, usedSize, backingStorageSize, ...heapObjectCounts(graph) };
  (report.heapObjects ??= []).push(stats);
  console.log('heap objects', JSON.stringify(stats));
}
