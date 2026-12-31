import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStandaloneThree } from './three-runtime.js';
import { createWeaponCamos } from './weapon-camo.js';
import { createCombatRigs } from './combat-rigs.js';
import { WEAPON_IDS, WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';
import { standalonePreset } from './weapon-presets.js';

const T = await loadStandaloneThree();
function shaderFor(material) {
  const shader = { ...T.ShaderLib.standard, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
}

test('training borrows images and releases shared textures only after both weapons leave the scene', () => {
  const image = { data: new Uint8Array(1024 * 1024 * 4).fill(123), width: 1024, height: 1024 };
  const orm = { width: 512, height: 512, close() { assert.fail('closed the lobby bitmap'); } };
  let reads = 0;
  const camos = createWeaponCamos(T, () => { reads++; return { image, orm, repeat: 4, emissive: image }; });
  const a = camos('obsidian'), b = camos('obsidian');
  assert.equal(reads, 1);
  assert.equal(a.textures, b.textures);
  const [color, surface, glow] = a.textures;
  assert.equal(surface.image, orm);
  assert.equal(color.image.width, 512);
  assert.equal(color.image.data.at(-2), 123);
  assert.equal(image.width, 1024);
  assert.equal(glow.colorSpace, T.SRGBColorSpace);
  const disposed = [];
  for (const texture of a.textures) texture.addEventListener('dispose', () => disposed.push(texture));
  a.dispose();
  assert.equal(disposed.length, 0);
  b.dispose();
  assert.deepEqual(disposed, a.textures);
});

test('painted rigs retain the same moving parts and finishes across all ten weapons, leaving bots in factory colours', async t => {
  const { self, createImageBitmap, fetch } = globalThis;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  globalThis.fetch = async (url, opts) => {
    if (url.protocol === 'file:') return new Response(await readFile(url));
    assert.equal(new URL(url.url ?? url).protocol, 'blob:');
    return fetch(url, opts);
  };
  t.after(() => Object.assign(globalThis, { self, createImageBitmap, fetch }));
  const image = { width: 1, height: 1, close() { assert.fail('closed a borrowed image'); } };
  const renderer = { autoClear: true, clearDepth() {}, render(layer) { this.layer = layer; } };
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(70, 16/9);
  const kit = await createCombatRigs({ THREE: T, renderer, camera, scene, policy: { textureLimit: 512 },
    signal: new AbortController().signal, weaponCamo: id => id === 'obsidian' ?
      { image, orm: image, emissive: image, repeat: 5 } : undefined });
  t.after(() => kit.dispose());
  for (const id of WEAPON_IDS) {
    const choice = standalonePreset(id, { camo: 'obsidian', optic: WEAPON_ATTACHMENT_CHOICES[id].optic.at(-1) });
    await kit.select(id, choice.build);
    assert.equal(kit.model.build, choice.build);
    const { geometry, material } = kit.model.mesh;
    const { camoMask, position, compactFinish, rifleFinish } = geometry.attributes;
    assert.equal(camoMask.count, position.count);
    assert.ok(camoMask.array.some(Boolean) && camoMask.array.includes(0), id);
    assert.equal(geometry.groups.length, 0);
    if (id === 'ar') {
      const cast = new T.Raycaster(new T.Vector3(0, .116, 0), new T.Vector3(0, 0, -1));
      const [hit] = cast.intersectObject(kit.model.mesh);
      assert.ok(Math.abs(hit.point.z + .141) < .00001, 'ray strikes the prism objective');
      for (const v of [hit.face.a, hit.face.b, hit.face.c]) assert.equal(camoMask.getX(v), 0);
      cast.ray.direction.set(.2, 0, -1).normalize();
      const [wall] = cast.intersectObject(kit.model.mesh);
      assert.ok(Math.abs(wall.point.x - .0195) < .00001, 'off-axis ray strikes the inner tube');
      for (const v of [wall.face.a, wall.face.b, wall.face.c]) assert.equal(camoMask.getX(v), 0);
    }
    for (let i = 0; i < position.count; i++) {
      if (compactFinish?.getZ(i) || (rifleFinish && rifleFinish.getW(i) === 0 && rifleFinish.getZ(i) > 0))
        assert.equal(camoMask.getX(i), 0, id + ' sight, lens or lamp');
    }
    kit.weapon.render();
    const view = renderer.layer.getObjectByName(id === 'ar' ? 'carbine' : id);
    assert.equal(view.geometry, geometry);
    const world = shaderFor(material), fp = shaderFor(view.material);
    assert.equal(world.uniforms.paintColor.value, fp.uniforms.paintColor.value);
    assert.equal(fp.uniforms.paintGlow.value.image, image);
    assert.equal(fp.uniforms.paintRepeat.value, 5);
    assert.ok(fp.uniforms.motion);
    if (id === 'm200') assert.ok(fp.uniforms.m200Bolt);
    if (compactFinish) assert.ok(fp.uniforms.compactTravel);
    if (id === 'ar' || id === 'rpk') {
      const bot = { id: 2, connected: true, alive: true, team: 1, weapon: id,
        x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, ground: true, reload: 0 };
      const frame = { players: [bot], byId: new Map([[2, bot]]) };
      kit.actors.update(.02, { a: frame, b: frame, t: 1 }, 1, 0);
      const { gun } = kit.actors.actors.get(2);
      assert.notEqual(gun.material, material);
      assert.equal(gun.geometry.attributes.camoMask, undefined);
      assert.equal(shaderFor(gun.material).uniforms.paintColor, undefined);
    }
  }
  const last = kit.model;
  await assert.rejects(kit.select('ar', { camo: 'obsidian' }, { weapon: 'pistol', build: { camo: 'gold' } }), /缺少武器迷彩/);
  assert.equal(kit.model, last);
  await kit.select('ar', {});
  assert.equal(kit.model.mesh.geometry.attributes.camoMask, undefined);
  assert.equal(shaderFor(kit.model.mesh.material).uniforms.paintColor, undefined);
});
