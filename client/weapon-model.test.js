import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStandaloneThree } from './three-runtime.js';
import { loadWeaponModel } from './weapon-model.js';
import { WEAPON_BY_ID, WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';
import { weaponRig } from './weapon-sockets.js';
import { carbineSockets } from './carbine-model.js';
import { compactSockets } from './compact-model.js';

const THREE = await loadStandaloneThree();
const carbine = new URL('../assets/models/' + WEAPON_BY_ID.ar.model.file, import.meta.url);

// Decode the shipped GLB. Track ImageBitmap ownership separately because
// Three can assign two different Texture objects to the same decoded image.
function bitmaps(t, onDecode) {
  const { self, createImageBitmap } = globalThis;
  const images = [];
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => {
    const image = { width: 1, height: 1, closed: 0, close() { this.closed++; } };
    images.push(image);
    onDecode?.();
    return image;
  };
  t.after(() => Object.assign(globalThis, { self, createImageBitmap }));
  return images;
}

test('one factory mesh owns its batch, atlas, and shared source bitmaps exactly once', async t => {
  const images = bitmaps(t);
  const requests = [];
  const model = await loadWeaponModel({ THREE, id: 'ar', build: { optic: 'reflex' },
    fetcher: async url => { requests.push(url.href); return new Response(await readFile(url)); } });
  t.after(() => model.dispose());
  assert.deepEqual(requests, [carbine.href]);
  assert.equal(model.id, 'ar');
  assert.deepEqual(model.build, { optic: 'reflex', muzzle: 'none', underbarrel: 'none',
    magazine: 'std', stock: 'std', camo: 'factory' });
  assert.ok(Object.isFrozen(model.build));
  const { geometry, material } = model.mesh;
  assert.equal(geometry.groups.length, 0);
  const resources = new Set([geometry, material, material.map, material.metalnessMap,
    material.roughnessMap, material.normalMap]);
  const released = [];
  for (const resource of resources) resource.addEventListener('dispose', () => released.push(resource));
  assert.ok(images.length && images.every(image => !image.closed));
  model.dispose();
  model.dispose();
  assert.equal(released.length, resources.size);
  assert.equal(new Set(released).size, resources.size);
  assert.ok(images.every(image => image.closed === 1));
  assert.throws(() => model.mesh, /已释放/);
});

test('unknown models and mismatched attachment builds never fall back to a carbine', async () => {
  const options = { THREE, fetcher: () => assert.fail('invalid build attempted a request') };
  await assert.rejects(loadWeaponModel({ ...options, signal: AbortSignal.abort() }), { name: 'AbortError' });
  for (const id of ['', 'not-registered', '__proto__'])
    await assert.rejects(loadWeaponModel({ ...options, id }), /未适配的武器模型/);
  for (const build of [{ optic: 'acrholo' }, { magazine: 'acr45' }, { camo: 'another' }, { mag: 'std' }])
    await assert.rejects(loadWeaponModel({ ...options, id: 'ar', build }), /未适配的武器配件/);
});

for (const [id, magazines] of Object.entries({
  smg: ['std', 'ext', 'fast'], shotgun: ['std', 'ext'], pistol: ['std', 'ext'],
})) {
  test(id + ' draws one iron-sight mesh with four independent rigid parts for each feed option', async t => {
    const socket = compactSockets[id];
    const fetcher = () => assert.fail('procedural weapon requested an external asset');
    const variants = {};
    for (const magazine of magazines) {
      const model = await loadWeaponModel({ THREE, id, build: { magazine }, fetcher });
      t.after(() => model.dispose());
      assert.equal(model.build.magazine, magazine);
      assert.equal(model.build.optic, 'irons');
      if (id === 'pistol') assert.equal(model.build.stock, '');
      const { mesh } = model;
      const { geometry, material } = mesh;
      const { movingPart, position, normal, compactFinish } = geometry.attributes;
      assert.ok(mesh.isMesh && material.isMeshStandardMaterial && geometry.index);
      assert.equal(geometry.groups.length, 0);
      assert.ok(geometry.index.count < 15000 * 3);
      assert.equal(movingPart.itemSize, 3);
      assert.equal(movingPart.count, position.count);
      assert.equal(compactFinish.count, position.count);
      assert.ok(compactFinish.normalized);
      const point = new THREE.Vector3(), labels = [], bounds = [0,1,2,3].map(() => new THREE.Box3());
      for (let i = 0; i < position.count; i++) {
        const x = movingPart.getX(i), y = movingPart.getY(i), z = movingPart.getZ(i);
        assert.ok(x + y + z <= 1);
        assert.ok(Math.abs(point.fromBufferAttribute(normal, i).length() - 1) < 1e-5);
        const label = x + 2*y + 3*z;
        bounds[label].expandByPoint(point.fromBufferAttribute(position, i));
        labels.push(label);
      }
      assert.ok(bounds.every(b => !b.isEmpty()));
      const indices = geometry.index.array;
      for (let i = 0; i < indices.length; i += 3) {
        const a = labels[indices[i]];
        assert.equal(a, labels[indices[i+1]], 'moving part joined to another surface');
        assert.equal(a, labels[indices[i+2]]);
      }
      assert.ok(Math.abs(bounds[0].min.z - socket.muzzle[2]) < 1e-6);
      assert.ok(bounds[2].getSize(point).x < .008 && bounds[2].max.y < .002);
      // A parallel ray on the ADS axis must reach the illuminated front
      // post through the rear aperture. Half a millimetre above it is clear.
      const ray = new THREE.Raycaster(point.fromArray(socket.aim).negate(), new THREE.Vector3(0, 0, -1));
      const [post] = ray.intersectObject(mesh);
      assert.ok(post && Math.abs(post.point.z - socket.muzzle[2]) < .055);
      assert.ok(compactFinish.getZ(post.face.a) > .5);
      ray.ray.origin.y += .0005;
      assert.equal(ray.intersectObject(mesh).length, 0);
      if (id === 'shotgun') {
        assert.ok(bounds[1].getCenter(point).distanceTo(new THREE.Vector3(...socket.magazine)) < .0002);
        // The empty section of the fixed tube extends in front of the pump.
        const tube = new THREE.Raycaster(new THREE.Vector3(0, .0145, -.7), new THREE.Vector3(0, 0, 1));
        variants[magazine] = tube.intersectObject(mesh)[0].point.z;
      } else variants[magazine] = bounds[1].min.y;
      let released = 0;
      for (const resource of [geometry, material]) resource.addEventListener('dispose', () => released++);
      model.dispose();
      model.dispose();
      assert.equal(released, 2);
    }
    assert.ok(variants.ext < variants.std - .02);
    if (id === 'smg') assert.ok(variants.ext < variants.fast && variants.fast < variants.std);
    for (const build of [{ optic: 'prism' }, { magazine: 'drum' }, { camo: 'gold' }])
      await assert.rejects(loadWeaponModel({ THREE, id, build, fetcher }), /未适配的武器配件/);
  });
}

test('cancelling during GLB decode releases the completed textures', async t => {
  const controller = new AbortController();
  const images = bitmaps(t, () => controller.abort());
  await assert.rejects(loadWeaponModel({ THREE, signal: controller.signal,
    fetcher: async url => new Response(await readFile(url)) }), { name: 'AbortError' });
  assert.ok(images.length && images.every(image => image.closed === 1));
});

test('failed model downloads and incompatible moving parts do not leave a partial model', async t => {
  const images = bitmaps(t);
  await assert.rejects(loadWeaponModel({ THREE, fetcher: async () => new Response(null, { status: 404 }) }), /404/);
  const file = await readFile(carbine);
  const position = file.indexOf('IndexPaddle');
  assert.ok(position >= 0);
  file.write('Unsupported', position);
  await assert.rejects(loadWeaponModel({ THREE, fetcher: async () => new Response(file) }), /几何体不兼容/);
  assert.ok(images.length && images.every(image => image.closed === 1));
});

function inspectRifle(mesh, triggerFaces = 80, boltFaces = 0) {
  assert.ok(mesh.isMesh && mesh.material.isMeshStandardMaterial);
  const { geometry } = mesh;
  const { position, movingPart, rifleFinish } = geometry.attributes;
  assert.equal(geometry.groups.length, 0);
  assert.ok(geometry.index);
  assert.equal(movingPart.count, position.count);
  assert.equal(movingPart.itemSize, boltFaces ? 3 : 2);
  assert.ok(rifleFinish.normalized && rifleFinish.count === position.count);
  // A moving triangle spanning the fixed receiver and an animated part would
  // stretch when firing or reloading, even if all the part bounds looked right.
  const triangles = [0, 0, 0, 0, 0];
  const island = i => movingPart.getX(i) + 2 * movingPart.getY(i) + (boltFaces ? 4 * movingPart.getZ(i) : 0);
  const index = geometry.index.array;
  for (let i = 0; i < index.length; i += 3) {
    const label = island(index[i]);
    assert.ok(label === 0 || label === 1 || label === 2 || label === 4);
    assert.equal(island(index[i + 1]), label);
    assert.equal(island(index[i + 2]), label);
    triangles[label]++;
  }
  const fixed = [], mag = new THREE.Box3(), trigger = new THREE.Box3(), bolt = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    if (island(i) === 4) bolt.expandByPoint(v);
    if (island(i) === 2) trigger.expandByPoint(v);
    if (island(i) === 1) mag.expandByPoint(v);
    else fixed.push(v.x, v.y, v.z);
  }
  assert.equal(triangles[2], triggerFaces, 'complete machined trigger');
  assert.equal(triangles[4], boltFaces, 'complete bolt assembly');
  assert.ok(triangles[0] && triangles[1]);
  return { fixed, magWidth: mag.max.x - mag.min.x, mag, magFaces: triangles[1], bolt, trigger: trigger.getCenter(v) };
}

function shaderMaps(material) {
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} };
  material.onBeforeCompile(shader);
  const maps = new Set([material.normalMap]);
  for (const { value } of Object.values(shader.uniforms)) if (value.isTexture) maps.add(value);
  return { maps, sight: shader.uniforms.rifleSight?.value };
}

test('RPK factory and drum share one source while keeping distinct moving magazines', async t => {
  const images = bitmaps(t), requests = [];
  const options = {
    THREE, id: 'rpk', signal: new AbortController().signal,
    async fetcher(url) { requests.push(url.pathname); return new Response(await readFile(url)); },
  };
  const [standard, drum] = await Promise.all([
    loadWeaponModel(options),
    loadWeaponModel({ ...options, build: { magazine: 'rpk75' } }),
  ]);
  t.after(() => { standard.dispose(); drum.dispose(); });
  assert.equal(requests.length, 1);
  assert.ok(requests[0].endsWith('/assets/models/rpk.glb'));
  assert.equal(standard.build.magazine, 'rpk40');
  assert.equal(drum.build.magazine, 'rpk75');
  assert.ok(Object.isFrozen(drum.build));
  const a = inspectRifle(standard.mesh), b = inspectRifle(drum.mesh);
  assert.deepEqual(a.fixed, b.fixed);
  assert.ok(Math.abs(a.magWidth - .04) < .001);
  assert.ok(Math.abs(b.magWidth - .181) < .001);
  const material = standard.mesh.material;
  assert.equal(material, drum.mesh.material);
  const { maps } = shaderMaps(material);
  assert.equal(maps.size, 10, 'wood, markings and normal maps');
  const releases = [];
  const parts = [standard.mesh.geometry, drum.mesh.geometry, material, ...maps];
  for (const resource of parts) resource.addEventListener('dispose', () => releases.push(resource));
  drum.dispose();
  drum.dispose();
  assert.deepEqual(releases, [parts[1]]);
  assert.ok(images.every(image => image.closed === 0));
  standard.dispose();
  assert.equal(releases.length, parts.length);
  assert.equal(new Set(releases).size, parts.length);
  assert.ok(images.length && images.every(image => image.closed === 1));
  const again = await loadWeaponModel(options);
  assert.equal(requests.length, 2, 'the last lease evicts the source');
  again.dispose();
  assert.ok(images.every(image => image.closed === 1));
});

test('RPK cancellation is isolated from a parallel scene and preflight rejects unsupported builds', async t => {
  const aborting = new AbortController(), other = new AbortController();
  // Hold the second request until the cancelled scene has begun decoding.
  // Otherwise filesystem scheduling can abort before its first bitmap exists.
  const decoding = Promise.withResolvers();
  const images = bitmaps(t, () => { aborting.abort(); decoding.resolve(); });
  let requests = 0;
  const options = { THREE, id: 'rpk', async fetcher(url) {
    requests++;
    if (requests === 2) await decoding.promise;
    return new Response(await readFile(url));
  } };
  for (const build of [{ magazine: 'fast' }, { magazine: 'rpk75', optic: 'm200scope' }])
    await assert.rejects(loadWeaponModel({ ...options, build }), /未适配的武器配件/);
  assert.equal(requests, 0);
  const [aborted, drum] = await Promise.allSettled([
    loadWeaponModel({ ...options, signal: aborting.signal }),
    loadWeaponModel({ ...options, signal: other.signal, build: { magazine: 'rpk75' } }),
  ]);
  assert.equal(requests, 2);
  assert.equal(aborted.reason.name, 'AbortError');
  assert.equal(drum.value.build.magazine, 'rpk75');
  assert.ok(images.some(image => image.closed) && images.some(image => !image.closed));
  drum.value.dispose();
  assert.ok(images.every(image => image.closed === 1));
});

test('a missing RPK drum does not silently substitute a factory clip or corrupt the sibling view', async t => {
  const images = bitmaps(t);
  const file = await readFile(new URL('../assets/models/rpk.glb', import.meta.url));
  const offset = file.indexOf('"name":"rpk75"');
  assert.ok(offset >= 0);
  file.write('"name":"other"', offset);
  const options = { THREE, id: 'rpk', fetcher: async () => new Response(file) };
  const model = await loadWeaponModel(options);
  await assert.rejects(loadWeaponModel({ ...options, build: { magazine: 'rpk75' } }), /缺少步枪配件 rpk75/);
  assert.ok(inspectRifle(model.mesh).magWidth < .05);
  assert.ok(images.every(image => !image.closed));
  model.dispose();
  assert.ok(images.every(image => image.closed === 1));
});

// Check the exported positions in metres, before the hand rig and muzzle flash
// are attached. A plausible-looking carbine substitute must not pass this test.
function inspectSockets(model) {
  const { id, build, mesh } = model;
  const rig = weaponRig(WEAPON_BY_ID[id]);
  const { position, movingPart, rifleFinish } = mesh.geometry.attributes;
  const muzzle = new THREE.Box3(), sight = new THREE.Box3(), slots = new Set();
  const grip = new THREE.Vector3(...rig.gripR), point = new THREE.Vector3();
  const barrel = new THREE.Vector3(0, rig.muzzleY, rig.muzzleEnds[build.muzzle]);
  let contact = Infinity, window = false;
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    const code = rifleFinish.array[i * 4 + 3];
    slots.add(code);
    if (!code && rifleFinish.getZ(i) === 1) sight.expandByPoint(point);
    if (!code && rifleFinish.getZ(i) > 0 && rifleFinish.getZ(i) < 1) window = true;
    if (movingPart.getX(i) || movingPart.getY(i)) continue;
    if (point.z < barrel.z + .001) muzzle.expandByPoint(point);
    contact = Math.min(contact, point.distanceTo(grip));
  }
  assert.ok(contact < .007, 'pistol grip');
  assert.ok(muzzle.getCenter(point).distanceTo(barrel) < .001, 'muzzle tip');
  assert.ok(Math.abs(sight.getCenter(point).y - rig.sights[build.optic].line[1]) < .001, 'luminous sight');
  assert.equal(window, build.magazine === 'acr30', 'smoked magazine window');
  assert.deepEqual(slots, new Set([0, 1, 2, 16, 32, 48, 64]), 'two decals and four normal maps');
}

for (const [id, standard, extended, floorY, extendedY, triggerY, triggerZ] of [
  ['acr', 'acr30', 'acr45', -.206, -.255, -.0136, .021],
  ['vector', 'vec25', 'vec40', -.253, -.336, .001, .0265],
  ['scar', 'scar20', 'scar30', -.188, -.264, -.0136, .021],
  ['mk14', 'mk1420', 'mk1430', -.179, -.260, -.0126, .021],
]) {
  test(id + ' shares one decode and shader across distinct factory and extended magazines', async t => {
    const images = bitmaps(t), requests = [];
    const options = { THREE, id, signal: new AbortController().signal, async fetcher(url) {
      requests.push(url.pathname);
      return new Response(await readFile(url));
    } };
    await assert.rejects(loadWeaponModel({ ...options, build: { magazine: 'rpk75' } }), /未适配的武器配件/);
    const [large, base] = await Promise.all([
      loadWeaponModel({ ...options, build: { magazine: extended } }),
      loadWeaponModel(options),
    ]);
    t.after(() => { large.dispose(); base.dispose(); });
    assert.equal(requests.length, 1);
    assert.ok(requests[0].endsWith('/assets/models/' + id + '.glb'));
    assert.equal(base.build.magazine, standard);
    assert.equal(large.build.magazine, extended);
    const a = inspectRifle(base.mesh, 28), b = inspectRifle(large.mesh, 28);
    assert.deepEqual(a.fixed, b.fixed);
    assert.ok(a.trigger.distanceTo(new THREE.Vector3(0, triggerY, triggerZ)) < .0001);
    assert.ok(Math.abs(a.mag.min.y - floorY) < .001 && Math.abs(b.mag.min.y - extendedY) < .001);
    assert.ok(b.magWidth > a.magWidth && Math.abs(a.mag.max.y - b.mag.max.y) < .001);
    inspectSockets(base);
    inspectSockets(large);
    assert.equal(base.mesh.material, large.mesh.material);
    const { maps, sight } = shaderMaps(base.mesh.material);
    assert.equal(maps.size, 6);
    assert.ok(sight.g > .9 && sight.r < sight.g && sight.b < sight.g, 'green tritium dots');
    let releases = 0;
    for (const source of [base.mesh.material, ...maps]) source.addEventListener('dispose', () => releases++);
    base.dispose();
    assert.equal(releases, 0);
    assert.ok(images.every(image => !image.closed));
    large.dispose();
    assert.equal(releases, 7);
    assert.ok(images.length && images.every(image => image.closed === 1));
  });
}

test('a changed trigger material fails safely and a retry can reload the source', async t => {
  const images = bitmaps(t);
  const file = await readFile(new URL('../assets/models/acr.glb', import.meta.url));
  const offset = file.indexOf('"name":"Parkerized steel"');
  assert.ok(offset >= 0);
  file.write('"name":"Unassigned steel"', offset);
  const options = { THREE, id: 'acr', fetcher: async () => new Response(file) };
  await assert.rejects(loadWeaponModel(options), /缺少独立扳机/);
  assert.ok(images.length && images.every(image => image.closed === 1));
  file.write('"name":"Parkerized steel"', offset);
  const next = await loadWeaponModel(options);
  inspectRifle(next.mesh, 28);
  next.dispose();
  assert.ok(images.every(image => image.closed === 1));
});

// Look straight into both ends, slightly off-centre to avoid shared vertices.
// An inward-facing cap or the prism housing would otherwise hide the coating.
function inspectM200Scope(mesh, optic) {
  const sight = weaponRig(WEAPON_BY_ID.m200).sights[optic];
  const { geometry } = mesh, { rifleFinish, color } = geometry.attributes;
  const top = { m200scope: .15819, m200prism: .13331, m200long: .16408 }[optic];
  geometry.computeBoundingBox();
  assert.ok(Math.abs(geometry.boundingBox.max.y - top) < .0001);
  assert.ok(Math.abs(geometry.boundingBox.min.z + .84) < .0001, 'factory muzzle');
  for (const [end, y] of [[-1, .001], [1, .001], [1, -.82 * sight.lensR]]) {
    const eye = new THREE.Vector3(.002, sight.line[1] + y, end);
    const ray = new THREE.Raycaster(eye, new THREE.Vector3(0, 0, -end));
    const [hit] = ray.intersectObject(mesh);
    assert.ok(hit && hit.face.normal.z * end > .8);
    if (end > 0) {
      assert.ok(hit.point.z < sight.lensZ && sight.lensZ < sight.rearZ, optic + ' aperture clears glass');
      assert.ok(sight.rearZ - hit.point.z < .036);
    }
    const i = hit.face.a;
    assert.ok(Math.abs(rifleFinish.getX(i) - .17) < .003, 'glass roughness');
    assert.ok(Math.abs(rifleFinish.getY(i) - .52) < .003, 'glass metalness');
    assert.ok(color.getZ(i) > color.getY(i) && color.getY(i) > color.getX(i), 'blue-green coating');
  }
}

test('M200 batches all nine scope and magazine pairs with independent bolt, trigger and magazine', async t => {
  const images = bitmaps(t), requests = [];
  const options = { THREE, id: 'm200', signal: new AbortController().signal, async fetcher(url) {
    requests.push(url.pathname);
    return new Response(await readFile(url));
  } };
  for (const build of [{ optic: 'irons' }, { magazine: 'acr45' }, { muzzle: 'acrquiet' },
    { underbarrel: 'rpkfold' }, { stock: 'heavy' }, { camo: 'gold' }])
    await assert.rejects(loadWeaponModel({ ...options, build }), /未适配的武器配件/);
  assert.equal(requests.length, 0);
  const magazines = { m200ext: [960, -.16120], m200fast: [980, -.13626], std: [1212, -.12222] };
  const scopes = ['m200prism', 'm200long', 'm200scope'];
  const builds = scopes.flatMap(optic => Object.keys(magazines).map(magazine => ({ optic, magazine })));
  const models = await Promise.all(builds.map((build, i) =>
    loadWeaponModel({ ...options, build: i === builds.length - 1 ? {} : build })));
  t.after(() => models.forEach(model => model.dispose()));
  assert.deepEqual(requests, [new URL('../assets/models/m200.glb', import.meta.url).pathname]);
  const { material } = models[0].mesh, { maps } = shaderMaps(material);
  assert.equal(maps.size, 2, 'surface grain and identification stencil');
  const { rifleFinish, position, uv } = models[0].mesh.geometry.attributes;
  const stencil = [];
  for (let i = 0; i < position.count; i++) {
    if (rifleFinish.array[i * 4 + 3] === 1) stencil.push([position.getY(i), uv.getY(i)]);
  }
  assert.equal(stencil.length, 4);
  assert.ok(stencil.every(([height, v]) => v === (height > .04 ? 0 : 1)), 'upright M200 lettering');
  const fixed = new Map();
  for (const [i, model] of models.entries()) {
    const { optic, magazine } = builds[i];
    assert.equal(model.id, 'm200');
    assert.ok(Object.isFrozen(model.build));
    assert.deepEqual(model.build, { optic, magazine, muzzle: 'none', stock: 'std',
      underbarrel: 'm200bipod', camo: 'factory' });
    assert.equal(model.mesh.material, material);
    const part = inspectRifle(model.mesh, 104, 780);
    if (!fixed.has(optic)) fixed.set(optic, part.fixed);
    else assert.deepEqual(part.fixed, fixed.get(optic));
    const [faces, floor] = magazines[magazine];
    assert.equal(part.magFaces, faces);
    assert.ok(Math.abs(part.mag.min.y - floor) < .0001);
    assert.ok(part.trigger.distanceTo(new THREE.Vector3(0, -.030375, .04192)) < .0001);
    assert.ok(part.bolt.min.distanceTo(new THREE.Vector3(-.01496, -.02670, -.06385)) < .0001);
    assert.ok(part.bolt.max.distanceTo(new THREE.Vector3(.06554, .05584, .15360)) < .0001);
    inspectM200Scope(model.mesh, optic);
  }

  const released = [];
  const resources = [...models.map(model => model.mesh.geometry), material, ...maps];
  for (const resource of resources) resource.addEventListener('dispose', () => released.push(resource));
  for (const model of models.slice(1)) { model.dispose(); model.dispose(); }
  assert.deepEqual(released, resources.slice(1, models.length));
  assert.ok(images.length && images.every(image => !image.closed));
  inspectM200Scope(models[0].mesh, 'm200prism');
  models[0].dispose();
  assert.equal(released.length, resources.length);
  assert.equal(new Set(released).size, resources.length);
  assert.ok(images.every(image => image.closed === 1));
});

test('M200 rejects an absent bolt and never silently replaces a missing scope', async t => {
  const images = bitmaps(t);
  const file = await readFile(new URL('../assets/models/m200.glb', import.meta.url));
  const bolt = file.indexOf('"name":"Bolt"'), optic = file.indexOf('"name":"m200long"');
  assert.ok(bolt >= 0 && optic >= 0);
  const options = { THREE, id: 'm200', fetcher: async () => new Response(file) };
  file.write('"name":"Gone"', bolt);
  await assert.rejects(loadWeaponModel(options), /部件不完整/);
  assert.ok(images.length && images.every(image => image.closed === 1));
  file.write('"name":"Bolt"', bolt);
  file.write('"name":"inactive"', optic);
  const base = await loadWeaponModel(options);
  t.after(() => base.dispose());
  await assert.rejects(loadWeaponModel({ ...options, build: { optic: 'm200long' } }), /缺少步枪配件 m200long/);
  inspectM200Scope(base.mesh, 'm200scope');
  base.dispose();
  assert.ok(images.every(image => image.closed === 1));
});

// Check the physical sight before drawing the HUD. An open frame must have
// no reticle or glass across its centre. For a tube, both the coated lens
// and the far side of the bore must sit behind the depth aperture.
function inspectSight(model) {
  const { id, build, mesh } = model;
  const sight = id === 'ar' ? carbineSockets(build).sight : weaponRig(WEAPON_BY_ID[id]).sights[build.optic];
  const origin = new THREE.Vector3(...sight.eye);
  if (id === 'm200') origin.z = sight.line[2] + sight.adsDist;
  const ray = new THREE.Raycaster(origin, new THREE.Vector3(0, 0, -1));
  if (build.optic === 'irons') {
    origin.x += .0002;
    const [front] = ray.intersectObject(mesh);
    assert.ok(front?.point.z < -.23, id + ' rear aperture');
    return;
  }
  const z = sight.portalZ ?? sight.lensZ;
  const radius = (sight.portalR ?? sight.lensR) * (sight.openFrame ? .22 : .75);
  for (const [x, y] of [[.0001, 0], [radius, 0], [-radius, 0], [0, radius], [0, -radius]]) {
    ray.ray.direction.set(x, y, z - origin.z).normalize();
    const [hit] = ray.intersectObject(mesh);
    if (sight.openFrame) assert.equal(hit, undefined, build.optic + ' open window');
    else assert.ok(!hit || hit.point.z < z, build.optic + ' clear aperture');
  }
}

test('KR-7 replacement parts use the factory atlas and keep all moving pieces rigid', async t => {
  const images = bitmaps(t);
  let requests = 0;
  const options = { THREE, id: 'ar', async fetcher(url) {
    requests++;
    return new Response(await readFile(url));
  } };
  const builds = [
    { optic: 'irons', muzzle: 'comp', underbarrel: 'laser', magazine: 'fast', stock: 'light' },
    { optic: 'holo', muzzle: 'brake', underbarrel: 'angled', magazine: 'ext', stock: 'heavy' },
    { optic: 'prism', muzzle: 'suppressor', underbarrel: 'vgrip', magazine: 'std', stock: 'std' },
    {},
  ];
  const models = await Promise.all(builds.map(build => loadWeaponModel({ ...options, build })));
  t.after(() => models.forEach(model => model.dispose()));
  assert.equal(requests, 1);
  const { material } = models[0].mesh;
  let freed = 0;
  for (const resource of [material, material.map, material.normalMap, material.roughnessMap])
    resource.addEventListener('dispose', () => freed++);
  for (const model of models) {
    const { build, mesh } = model;
    const { geometry } = mesh, { position, movingPart, normal, uv, uv1 } = geometry.attributes;
    assert.equal(mesh.material, material);
    assert.equal(geometry.groups.length, 0);
    assert.equal(movingPart.itemSize, 2);
    for (const attr of [normal, uv, uv1, movingPart]) assert.equal(attr.count, position.count);
    const pt = new THREE.Vector3(), body = new THREE.Box3(), mag = new THREE.Box3();
    const mount = new THREE.Box3();
    for (let i = 0; i < position.count; i++) {
      assert.ok(Math.abs(pt.fromBufferAttribute(normal, i).length() - 1) < .0001);
      assert.ok(Number.isFinite(uv.getX(i) + uv.getY(i)));
      assert.ok(uv1.getX(i) > 0 && uv1.getX(i) < 1 && Math.abs(uv1.getY(i) - .5) < .001);
      pt.fromBufferAttribute(position, i);
      if (movingPart.getX(i)) mag.expandByPoint(pt);
      else {
        body.expandByPoint(pt);
        if (pt.z < -.21 && pt.z > -.41) mount.expandByPoint(pt);
      }
    }
    const label = i => movingPart.getX(i) + 2 * movingPart.getY(i);
    const indices = geometry.index.array;
    let trigger = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const channel = label(indices[i]);
      assert.equal(channel, label(indices[i+1]));
      assert.equal(channel, label(indices[i+2]));
      assert.ok(channel < 3);
      if (channel === 2) trigger++;
    }
    assert.equal(trigger, 220);
    const { muzzle, aim, sight } = carbineSockets(build);
    assert.ok(Math.abs(body.min.z - muzzle[2] - .018) < .0005, 'flash clears muzzle');
    assert.ok(Math.abs(body.max.z - ({ std: .284, light: .245, heavy: .304 })[build.stock]) < .0001);
    assert.ok(Math.abs(mag.min.y - ({ std: -.18368, fast: -.205, ext: -.23168 })[build.magazine]) < .0001);
    assert.ok(Math.abs(mag.max.y + .02816) < .0001, 'feed lips remain seated');
    assert.ok(Math.abs(mount.min.y - ({ none: .024, laser: -.008, angled: -.033, vgrip: -.069 })[build.underbarrel]) < .001);
    assert.ok(new THREE.Vector3(...aim).add(new THREE.Vector3(...sight.eye)).length() < 1e-7);
    inspectSight(model);
  }
  for (const model of models.slice(1)) model.dispose();
  assert.equal(freed, 0);
  assert.ok(images.every(image => !image.closed));
  models[0].dispose();
  assert.equal(freed, 4);
  assert.ok(images.length && images.every(image => image.closed === 1));
  const again = await loadWeaponModel(options);
  assert.equal(requests, 2, 'last lease evicts the carbine source');
  again.dispose();
  assert.ok(images.every(image => image.closed === 1));
});

for (const id of ['rpk', 'acr', 'vector', 'scar', 'mk14', 'm200']) {
  test(id + ' can fit each GLB accessory and sight without changing the factory source', async t => {
    const images = bitmaps(t);
    let requests = 0;
    const options = { THREE, id, async fetcher(url) {
      requests++;
      return new Response(await readFile(url));
    } };
    const choices = WEAPON_ATTACHMENT_CHOICES[id];
    const factory = await loadWeaponModel(options);
    t.after(() => factory.dispose());
    const { geometry, material } = factory.mesh;
    const rig = weaponRig(WEAPON_BY_ID[id]);
    // Exercise each part alone, then combine the last part of every slot.
    const builds = Object.entries(choices).flatMap(([slot, parts]) => parts.slice(1).map(part => ({ [slot]: part })));
    builds.push(Object.fromEntries(Object.entries(choices).map(([slot, parts]) => [slot, parts.at(-1)])));
    for (const build of builds) {
      const model = await loadWeaponModel({ ...options, build });
      const { mesh } = model;
      const g = mesh.geometry;
      assert.equal(mesh.material, material);
      assert.equal(g.groups.length, 0);
      assert.ok(g.index && g.attributes.position.count === g.attributes.rifleFinish.count);
      assert.notDeepEqual(g.attributes.position.array, geometry.attributes.position.array);
      g.computeBoundingBox();
      assert.ok(Math.abs(g.boundingBox.min.z - rig.muzzleEnds[model.build.muzzle]) < .005);
      if (build.optic) inspectSight(model);
      model.dispose();
    }
    const restored = await loadWeaponModel(options);
    assert.equal(requests, 1);
    for (const key of Object.keys(geometry.attributes))
      assert.deepEqual(restored.mesh.geometry.attributes[key].array, geometry.attributes[key].array, key);
    restored.dispose();
    assert.ok(images.every(image => !image.closed));
    factory.dispose();
    assert.ok(images.length && images.every(image => image.closed === 1));
  });
}
