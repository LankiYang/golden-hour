import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createActorView } from './actor-view.js';
import { actorGearKey } from './actor-gear.js';
import { carbineSockets } from './carbine-model.js';
import { loadStandaloneThree } from './three-runtime.js';
import { loadWeaponModel } from './weapon-model.js';

const T = await loadStandaloneThree();

// Draw a factory gun and the same weapon with one replacement part. The
// loader uses the shipped meshes, skeleton and clips, with bitmap decoding stubbed.
async function pair(t, weapon, build) {
  const { self, createImageBitmap } = globalThis;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => Object.assign(globalThis, { self, createImageBitmap }));
  const fetcher = async url => new Response(await readFile(url));
  const load = build => loadWeaponModel({ THREE: T, id: weapon, build, fetcher });
  const factory = await load({}), variant = await load(build);
  const camera = new T.PerspectiveCamera();
  const view = await createActorView({ THREE: T, scene: new T.Scene(), camera, fetcher, weaponModel: factory });
  t.after(() => { view.dispose(); factory.dispose(); variant.dispose(); });
  const key = actorGearKey(weapon, build);
  view.addWeaponVariant(key, variant);
  const gear = new Map([[3, { weapon, deaths: 0, key }]]);
  const players = [2, 3].map(id => ({ id, weapon, team: 1, connected: true, alive: true,
    deaths: 0, ground: true, reload: 0, x: id - 2, y: 0, z: 0, yaw: .4, pitch: .2, vx: 0, vz: 0 }));
  const frame = { players, byId: new Map(players.map(p => [p.id, p])) };
  return distance => {
    camera.position.z = distance;
    view.update(.02, { a: frame, b: frame, t: 1 }, 1, 0, gear);
    return players.map(p => view.actors.get(p.id));
  };
}

function leftGlove({ root, gun, body }) {
  root.updateMatrixWorld(true);
  const { skinIndex, skinWeight } = body.geometry.attributes;
  const hand = body.skeleton.bones.indexOf(body.skeleton.getBoneByName('HandL'));
  const bounds = new T.Box3(), point = new T.Vector3();
  for (let i = 0; i < skinIndex.count; i++) {
    if (skinIndex.getX(i) !== hand || skinWeight.getX(i) < .5) continue;
    bounds.expandByPoint(gun.worldToLocal(body.localToWorld(body.getVertexPosition(i, point))));
  }
  return bounds;
}

// Probe from below the rail at each actual contact point. The Vector swaps
// a tall factory grip for a short mount. The Mk 14 adds a forward post.
for (const [weapon, underbarrel, z, y, bottom] of [
  ['mk14', 'mk14vgrip', -.398, -.052, -.105],
  ['vector', 'vecangled', -.244, -.035, -.053],
  ['vector', 'veclaser', -.244, -.035, -.056],
]) {
  test(underbarrel + ' sits in the remote support glove at both detail levels', async t => {
    const draw = await pair(t, weapon, { underbarrel });
    const ray = new T.Raycaster(new T.Vector3(.001, -.2, z), new T.Vector3(0, 1, 0));
    const underside = ({ gun }) => ray.intersectObject(new T.Mesh(gun.geometry, gun.material))[0].point.y;
    for (const distance of [2, 24]) {
      const [factory, variant] = draw(distance);
      const tip = underside(variant);
      assert.ok(Math.abs(tip - bottom) < .005, 'attachment extends to its measured lower face');
      assert.ok(Math.abs(underside(factory) - tip) > .04, 'replacement changes the rail silhouette');
      const gap = leftGlove(variant).distanceToPoint(new T.Vector3(0, y, z));
      assert.ok(gap < .005, underbarrel + ' hand misses grip by ' + Math.round(gap * 1000) + ' mm');
    }
  });
}

test('KR-7 with an optic alone keeps the factory flash 18 mm ahead of the muzzle', async t => {
  const draw = await pair(t, 'ar', { optic: 'prism' });
  for (const distance of [2, 24]) {
    for (const { gun, muzzle } of draw(distance)) {
      gun.geometry.computeBoundingBox();
      const gap = gun.geometry.boundingBox.min.z - muzzle.position.z;
      assert.ok(Math.abs(gap - .018) < .005, 'flash is ' + Math.round(gap * 1000) + ' mm ahead');
      assert.deepEqual(muzzle.position.toArray(), carbineSockets().muzzle);
    }
  }
});
