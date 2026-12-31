import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import * as Three from 'three';
import { mountMapScene } from './maps/map-scene.js';
import { createWetGround } from './maps/cordon-water.js';
import { prepareStaticMap } from './maps/static-batch.js';

test('wet ground follows native reflection presets and releases the mirror on downgrade', async t => {
  // A minimal embedded glTF exercises the real map profile and quality callbacks.
  const bytes = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ name: 'field', mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [{ componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0, 1] },
      { componentType: 5123, count: 4095, type: 'SCALAR' }],
  }));
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  const mapData = { mapId: 'cordon-field', version: '1', sceneAsset: 'assets/maps/cordon-field/1/scene.glb',
    sceneBytes: bytes.length, sceneSHA256: createHash('sha256').update(bytes).digest('hex') };
  let now = 1000, allocated = 0, disposed = 0, draws = 0, target = null;
  t.mock.method(performance, 'now', () => now);
  class Target extends Three.WebGLRenderTarget {
    constructor(...args) {
      super(...args);
      allocated++;
      this.addEventListener('dispose', () => disposed++);
    }
  }
  const THREE = { ...Three, WebGLRenderTarget: Target };
  const renderer = {
    shadowMap: { autoUpdate: true, needsUpdate: true },
    getRenderTarget: () => target, setRenderTarget: value => { target = value; }, clear() {},
    render(scene, mirror) {
      draws++;
      assert.equal(scene.getObjectByName('field').visible, false);
      assert.equal(mirror.position.y, -2);
      assert.equal(renderer.shadowMap.needsUpdate, false);
      assert.deepEqual([target.width, target.height], [512, 288]);
    },
  };
  const gfx = { quality: 'low', scene: new Three.Scene(), camera: new Three.PerspectiveCamera(), renderer };
  gfx.camera.position.y = 2;
  const policy = { mobile: false };
  const world = await mountMapScene({ THREE, gfx, policy, mapData });
  const field = world.root.getObjectByName('field');
  assert.notEqual(field.onBeforeRender, Three.Object3D.prototype.onBeforeRender);
  assert.equal(field.geometry.index.usage, Three.StaticDrawUsage);
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
  field.material.onBeforeCompile(shader, renderer);
  const { rainStrength, rainMirror } = shader.uniforms;
  function check(level, enabled) {
    gfx.quality = level;
    world.quality();
    assert.equal(world.continuous, enabled);
    const before = draws;
    world.frame();
    assert.equal(draws - before, Number(enabled));
    assert.equal(field.visible, true);
    assert.equal(target, null);
    assert.deepEqual(renderer.shadowMap, { autoUpdate: true, needsUpdate: true });
    assert.equal(rainStrength.value, Number(enabled));
    assert.equal(rainMirror.value?.name, enabled ? 'cordon-planar' : undefined);
  }
  policy.mobile = true;
  for (const level of ['low', 'medium', 'high']) check(level, false);
  assert.equal(allocated, 0);
  check('ultra', true);
  now += 40;
  world.frame();
  assert.equal(draws, 1);
  now += 11;
  world.frame();
  assert.equal(draws, 2);
  assert.equal(allocated, 1);
  check('low', false);
  assert.equal(disposed, 1);
  policy.mobile = false;
  check('high', true); // Re-enable immediately, inside the previous 50 ms interval.
  check('medium', false);
  assert.equal(disposed, 2);
  gfx.q = { refl: 0 };
  check('ultra', false);
  gfx.q.refl = .35;
  check('low', true);
  world.dispose();
  assert.equal(allocated, 3);
  assert.equal(disposed, allocated);
  assert.equal(rainMirror.value, null);
});

test('mirror-only geometry survives independent range trimming during strafes and sudden turns', t => {
  const scene = new Three.Scene(), camera = new Three.PerspectiveCamera(50, 1.8, .06, 2500);
  const field = new Three.Mesh();
  field.name = 'field';
  const geometry = new Three.BufferGeometry(), batch = new Three.Mesh(geometry);
  const positions = [], indices = [], size = 384 * 3;
  // A downward view sees only the low triangles. The reflected camera also
  // sees the high ones, with an independent pair on each side of the player.
  for (const [z, y] of [[-5, 5], [-5, .1], [5, .1], [5, 5]]) {
    const base = positions.length / 3;
    positions.push(-1, y, z, 1, y, z, 0, y + .1, z);
    for (let i = 0; i < size; i += 3) indices.push(base, base + 1, base + 2);
  }
  geometry.setAttribute('position', new Three.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  scene.add(field, batch);
  prepareStaticMap(scene, Three, true, false);
  let now = 1000, reflected;
  t.mock.method(performance, 'now', () => now);
  function range(view) {
    view.updateMatrixWorld();
    batch.onBeforeRender(null, scene, view);
    const { start, count } = geometry.drawRange;
    batch.onAfterRender();
    assert.deepEqual(geometry.drawRange, { start: 0, count: Infinity });
    return [start / size, count / size];
  }
  const renderer = {
    shadowMap: {}, getRenderTarget: () => null, setRenderTarget() {}, clear() {},
    render(_, mirror) { reflected = range(mirror); },
  };
  const wet = createWetGround(Three, scene, { camera, scene, renderer, quality: 'high' });
  for (const [x, reverse] of [[0, false], [.3, false], [.6, true], [-.6, false], [0, true]]) {
    camera.position.set(x, 2, 0);
    camera.rotation.set(-.58, reverse ? Math.PI : 0, 0, 'YXZ');
    now += 60;
    reflected = null;
    wet.render();
    assert.deepEqual(reflected, reverse ? [2, 2] : [0, 2]);
    assert.deepEqual(range(camera), reverse ? [2, 1] : [1, 1]);
  }
  assert.equal(geometry.index.version, 0);
  wet.dispose();
  geometry.dispose();
});
