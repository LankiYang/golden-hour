import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { portScene } from './import-port-map.mjs';
import { World } from '../client/simulation.js';

const root = new URL('../assets/maps/port/1/', import.meta.url);
const readJSON = async file => JSON.parse(await fs.readFile(new URL(file, root)));

test('port import preserves embedded compressed geometry/textures and decodes with the shipped Meshopt decoder', async () => {
  const scene = await fs.readFile(new URL('scene.glb', root));
  const imported = portScene(scene);
  const bin = bytes => bytes.subarray(28 + bytes.readUInt32LE(12));
  assert.deepEqual(bin(imported), bin(scene), 'lighting adaptation cannot rewrite geometry or textures');
  const gltf = JSON.parse(scene.subarray(20, 20 + scene.readUInt32LE(12)));
  const view = gltf.bufferViews.find(v => v.extensions?.EXT_meshopt_compression);
  assert.ok(view);
  const spec = view.extensions.EXT_meshopt_compression;
  const output = new Uint8Array(spec.count * spec.byteStride);
  await MeshoptDecoder.ready;
  MeshoptDecoder.decodeGltfBuffer(output, spec.count, spec.byteStride,
    bin(scene).subarray(spec.byteOffset, spec.byteOffset + spec.byteLength), spec.mode, spec.filter);
  assert.ok(output.some(byte => byte !== 0));
  assert.equal(output.length, view.byteLength);
  assert.ok(gltf.images.every(image => image.bufferView !== undefined));
});

test('port spawn network has clear headroom, continuous ground and collision-safe links', async () => {
  const data = await readJSON('world.json'), gameplay = await readJSON('gameplay.json');
  const world = new World(data.colliders, data.bounds);
  assert.equal(gameplay.spawns.filter(p => p.team === 0).length, 5);
  assert.equal(gameplay.spawns.filter(p => p.team === 1).length, 5);
  assert.ok(data.nodes.length > 1000);
  for (const spawn of gameplay.spawns) {
    const [x, y, z] = spawn.pos;
    assert.equal(world.blockedAt(x, y + .015, z, 1.8), false);
    assert.equal(world.groundAt(x, z, y), y);
    assert.ok(data.nodes.some(n => n.pos.every((v, i) => v === spawn.pos[i])));
  }
  const reached = new Set([0]), pending = [0];
  for (let at = 0; at < pending.length; at++) for (const link of data.nodes[pending[at]].links) {
    const a = data.nodes[pending[at]].pos, b = data.nodes[link].pos;
    for (let step = 0; step <= 8; step++) {
      const x = a[0] + (b[0] - a[0]) * step / 8, z = a[2] + (b[2] - a[2]) * step / 8;
      assert.equal(world.blockedAt(x, .015, z, 1.8), false, `blocked route ${pending[at]} -> ${link}`);
    }
    if (!reached.has(link)) { reached.add(link); pending.push(link); }
  }
  assert.equal(reached.size, data.nodes.length, 'all spawns must share the same navigable yard');
});
