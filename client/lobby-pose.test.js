import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { createIdlePose } from './maps/lobby-pose.js';

function mannequin() {
  const pair = Type => [new Type(), new Type()];
  return {
    joints: new Float32Array(48),
    gunPos: new T.Vector3(), gunQuat: new T.Quaternion(),
    _gripL: new T.Vector3(-.027, .025, -.27), _gripR: new T.Vector3(.017, -.042, .002),
    _gripLq: new T.Quaternion(-.641, -.166, -.298, .687).normalize(),
    _gripRq: new T.Quaternion(-.579, -.406, .579, .406).normalize(),
    hints: {
      handP: pair(T.Vector3), handQ: pair(T.Quaternion), handW: [0, 0],
      footF: pair(T.Vector3), headFwd: new T.Vector3(), headUp: new T.Vector3(),
    },
    renderHinted() {},
  };
}

function checkArms({ joints, hints, gunPos, gunQuat }, targets) {
  const muzzle = new T.Vector3(0, 0, -1).applyQuaternion(gunQuat);
  assert.ok(muzzle.x > .7 && muzzle.y < -.3, 'muzzle across the chest, below the stock');
  for (let i = 0; i < 2; i++) {
    const base = 12 + i * 9;
    const shoulder = new T.Vector3().fromArray(joints, base);
    const elbow = new T.Vector3().fromArray(joints, base + 3);
    const end = new T.Vector3().fromArray(joints, base + 6);
    const wrist = new T.Vector3(0, -.055, 0).applyQuaternion(hints.handQ[i]).add(hints.handP[i]);
    assert.ok(Math.abs(shoulder.distanceTo(elbow) - .3) < 1e-6);
    assert.ok(Math.abs(elbow.distanceTo(end) - .31) < 1e-6);
    assert.ok(wrist.distanceTo(elbow.lerp(end, .255 / .31)) < 1e-6, 'wrist joint stays attached');
    const local = hints.handP[i].clone().sub(gunPos).applyQuaternion(gunQuat.clone().invert());
    assert.ok(local.distanceTo(targets[i]) < 1e-6, 'palm stays on socket');
    assert.equal(hints.handW[i], 1);
  }
}

test('lobby keeps both grips and planted feet through breathing, weapon changes and disarm', () => {
  const rig = mannequin();
  const idle = createIdlePose(rig, T);
  idle(0);
  const legs = rig.joints.slice(30);
  for (const id of ['ar', 'm200']) {
    rig.gun = { id };
    if (id === 'm200') {
      rig._gripL.set(-.028, -.011, -.177);
      rig._gripR.set(.014, -.044, .13);
    }
    for (const time of [0, 1, 2.5, 4, 5.5, 7]) {
      idle(time);
      checkArms(rig, [rig._gripL, rig._gripR]);
      assert.deepEqual(rig.joints.slice(30), legs);
    }
  }
  rig.gun = null;
  idle(8);
  assert.deepEqual(rig.hints.handW, [0, 0]);
  assert.ok(rig.joints[19] < 1 && rig.joints[28] < 1);
});

test('lobby measures a newly mounted foregrip in weapon space before its first render', () => {
  const rig = mannequin();
  const root = new T.Group();
  root.position.set(0, 1.3, .25);
  root.rotation.set(-.5, -1.8, .09);
  const part = new T.Mesh(new T.BoxGeometry(.033, .12, .048));
  part.name = 'Underbarrel';
  part.position.set(0, -.043, -.398);
  root.add(part);
  rig.gun = { root, id: 'mk14', build: { underbarrel: 'mk14vgrip' } };
  rig._gripR.set(.014, -.048, .125);
  const idle = createIdlePose(rig, T);
  const target = part.position.clone().add(new T.Vector3(-.023, -.012, -.006));
  for (const time of [0, 1, 2.5, 4, 5.5, 7]) {
    idle(time);
    checkArms(rig, [target, rig._gripR]);
  }
});

test('idle stance keeps the limb roots on the torso and the knees over planted feet', () => {
  const rig = mannequin();
  rig.gun = { id: 'ar' };
  const idle = createIdlePose(rig, T);
  const joint = n => new T.Vector3().fromArray(rig.joints, n * 3);
  // Match the chest and pelvis frames used for skinning. The sleeve caps
  // must still meet the yoke as the shoulders turn during breathing.
  function checkPair(origin, up, first, halfSpan, rise) {
    up.normalize();
    const right = joint(first).sub(joint(first+3)).projectOnPlane(up).normalize();
    const centre = origin.addScaledVector(up, rise);
    for (let i = 0; i < 2; i++) {
      const mount = centre.clone().addScaledVector(right, i ? -halfSpan : halfSpan);
      assert.ok(mount.distanceTo(joint(first+3*i)) < .01, 'limb root within 10 mm of bind socket');
    }
  }
  for (let step = 0; step <= 40; step++) {
    idle(step * .25);
    checkPair(joint(2), joint(1).sub(joint(2)), 4, .19, .14);
    checkPair(joint(3), joint(2).sub(joint(3)), 10, .095, -.05);
    assert.ok(joint(5).x - joint(8).x < .62, 'relaxed elbows stay tucked');
    for (const hip of [10, 13]) {
      const knee = joint(hip+1), ankle = joint(hip+2);
      assert.ok(Math.abs(joint(hip).distanceTo(knee) - .44) < .005);
      assert.ok(Math.abs(knee.distanceTo(ankle) - .42) < .005);
      assert.ok(knee.z > ankle.z && Math.abs(knee.x) < Math.abs(ankle.x));
    }
  }
});
