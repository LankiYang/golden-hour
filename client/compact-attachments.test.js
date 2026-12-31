import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadStandaloneThree } from './three-runtime.js';
import { loadWeaponModel } from './weapon-model.js';
import { compactRig, compactSockets } from './compact-model.js';
import { WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';

const THREE = await loadStandaloneThree();
const forward = new THREE.Vector3(0, 0, -1);
const back = new THREE.Vector3(0, 0, 1);
const laserTips = { smg: [-.002, -.3235], shotgun: [-.016, -.5535], pistol: [-.026, -.1365] };

function checkMuzzle(mesh, socket, base) {
  const { geometry } = mesh;
  const tip = new THREE.Vector3(...socket.muzzle);
  geometry.computeBoundingBox();
  assert.ok(Math.abs(geometry.boundingBox.min.z - tip.z) < 1e-6, 'flash at front face');
  const { position, movingPart } = geometry.attributes;
  const lip = new THREE.Box3(), point = new THREE.Vector3();
  for (let i=0; i<position.count; i++) {
    if (position.getZ(i) > tip.z + .0001) continue;
    assert.equal(movingPart.getX(i) + movingPart.getY(i) + movingPart.getZ(i), 0, 'fixed muzzle');
    lip.expandByPoint(point.fromBufferAttribute(position, i));
  }
  assert.ok(lip.getCenter(point).distanceTo(tip) < .0001, 'flash centred on bore');
  tip.z -= .01;
  tip.x += .002;
  const ray = new THREE.Raycaster(tip, back, 0, base.muzzle[2] - tip.z + .001);
  assert.equal(ray.intersectObject(mesh).length, 0, 'open from front lip through original muzzle');
}

function checkSight(mesh, id, optic, { aim, sight }) {
  const eye = new THREE.Vector3(...aim).negate();
  const ray = new THREE.Raycaster(eye, forward);
  if (optic === 'irons') {
    assert.equal(sight, null);
    const post = ray.intersectObject(mesh)[0];
    assert.ok(mesh.geometry.attributes.compactFinish.getZ(post.face.a) > .5);
    ray.ray.origin.y += .0005;
    assert.equal(ray.intersectObject(mesh).length, 0);
    return;
  }
  assert.ok(eye.equals(new THREE.Vector3(...sight.eye)));
  assert.equal(sight.reticle, optic === 'holo' ? 'ring' : 'dot');
  for (const [x,y] of [[0,0],[-.7,0],[.7,0],[0,-.7],[0,.7]]) {
    ray.ray.origin.set(x*sight.portalR, eye.y + y*sight.portalR, eye.z);
    assert.equal(ray.intersectObject(mesh).length, 0, 'clear optical window');
  }
  ray.ray.origin.set(0, eye.y + 1.09*sight.portalR, eye.z);
  const [hood] = ray.intersectObject(mesh);
  assert.ok(hood && Math.abs(hood.point.z - sight.portalZ) < .004, 'rear rim surrounds reticle');
  assert.equal(mesh.geometry.attributes.movingPart.getZ(hood.face.a), +(id === 'pistol'), 'slide carries optic');
}

function checkMount(mesh, id, underbarrel, socket) {
  if (underbarrel === 'laser') {
    const [y,z] = laserTips[id];
    const ray = new THREE.Raycaster(new THREE.Vector3(0, y, -1), back);
    const [lens] = ray.intersectObject(mesh);
    assert.ok(lens && Math.abs(lens.point.z - z) < .0001, 'unobstructed beam');
    const { compactFinish, movingPart, color } = mesh.geometry.attributes;
    assert.equal(compactFinish.getZ(lens.face.a), 1);
    assert.ok(color.getX(lens.face.a) > color.getY(lens.face.a));
    assert.equal(movingPart.getZ(lens.face.a), 0, 'laser clear of moving slide or pump');
  } else if (underbarrel === 'vgrip') {
    const ray = new THREE.Raycaster(new THREE.Vector3(-.05, -.043, -.237), new THREE.Vector3(1, 0, 0));
    const [handle] = ray.intersectObject(mesh);
    assert.ok(handle && Math.abs(handle.point.x + .016) < .001);
    assert.ok(handle.point.distanceTo(new THREE.Vector3(...socket.gripL)) < .012);
  }
}

for (const id of Object.keys(compactSockets)) {
  test(id + ' keeps sights, muzzle devices and mounts registered on a single moving mesh', async () => {
    const choices = WEAPON_ATTACHMENT_CHOICES[id];
    // Pair every muzzle with each sight, exercise all mounts with the
    // largest magazine and optional stock to catch clearance/budget issues.
    for (const optic of choices.optic) for (const muzzle of choices.muzzle) for (const underbarrel of choices.underbarrel) {
      const build = { optic, muzzle, underbarrel, stock: choices.stock.at(-1) ?? '', magazine: 'ext' };
      const model = await loadWeaponModel({ THREE, id, build, fetcher: () => assert.fail('external asset') });
      try {
        const { mesh } = model, { geometry } = mesh;
        const socket = compactRig(id, model.build);
        assert.ok(mesh.isMesh && mesh.material.isMeshStandardMaterial && geometry.groups.length === 0);
        assert.ok(geometry.index.count < 15000 * 3);
        checkMuzzle(mesh, socket, compactSockets[id]);
        checkSight(mesh, id, optic, socket);
        checkMount(mesh, id, underbarrel, socket);
        const heel = { smg: .167, shotgun: .338, pistol: .0425 }[id];
        assert.ok(Math.abs(geometry.boundingBox.max.z - heel) < .0001, 'rear extent');
      } finally {
        model.dispose();
      }
    }
  });
}
