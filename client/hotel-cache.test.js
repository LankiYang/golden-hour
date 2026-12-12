import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { hotelBuffer } from './maps/hotel-baked.js';

const manifest = text => ({
  sceneBytes: text.length,
  sceneSHA256: createHash('sha256').update(text).digest('hex'),
});

test('hotel cache validates hits, repairs corruption and only retains one scene', async () => {
  const values = new Map();
  const store = { open: async () => ({
    match: async key => values.get(key)?.clone(),
    put: async (key, response) => { values.set(key, response); },
  }) };
  let requests = 0;
  const read = async text => {
    const buffer = await hotelBuffer(manifest(text), async () => {
      requests++;
      return new Response(text);
    }, store);
    assert.equal(new TextDecoder().decode(buffer), text);
  };
  await read('one');
  await read('one');
  assert.equal(requests, 1);
  const [key, response] = [...values][0];
  values.set(key, new Response('bad', { headers: response.headers }));
  await read('one');
  assert.equal(requests, 2);
  await read('two');
  await read('two');
  assert.equal(requests, 3);
  assert.equal(values.size, 1);
});

test('cache denial or quota errors cannot stop startup or bypass the digest', async () => {
  const denied = async () => { throw Error('denied'); };
  for (const store of [{ open: denied }, { open: async () => ({ match: async () => undefined, put: denied }) }]) {
    const buffer = await hotelBuffer(manifest('abc'), async () => new Response('abc'), store);
    assert.equal(buffer.byteLength, 3);
    await assert.rejects(hotelBuffer(manifest('abc'), async () => new Response('xyz'), store), /checksum/);
  }
});
