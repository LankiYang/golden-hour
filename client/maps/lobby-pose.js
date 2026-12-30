// The native mannequin measures the arm to the wrist (255 mm), but skins
// the forearm to the palm centre (310 mm). Solve to the wrist so the glove
// can turn around the grip without stretching the sleeve.
const upper = .3, lower = .255, palm = .055;

export function createIdlePose(rig, T) {
  const { joints, hints, gunQuat, gunPos } = rig;
  const axis = new T.Vector3(), pole = new T.Vector3(), wrist = new T.Vector3();
  const shoulder = new T.Vector3(), elbow = new T.Vector3();
  const angles = new T.Euler(0, 0, 0, 'YXZ');
  const palmAxis = new T.Vector3(0, 0, 1);
  const gripL = new T.Vector3(), gripR = new T.Vector3();
  const left = new T.Quaternion(), right = new T.Quaternion();
  let previousGun, extension;

  // Keep hand targets in the weapon frame. Custom world models have a
  // single fore-end socket even when the furniture moves along the rail.
  function fitGrips(gun) {
    gripR.copy(rig._gripR);
    gripL.copy(rig._gripL);
    right.setFromAxisAngle(palmAxis, -.44).premultiply(rig._gripRq);
    left.setFromAxisAngle(palmAxis, -.5).premultiply(rig._gripLq);
    const mount = gun.build?.underbarrel ?? (gun.id === 'vector' ? 'vecvgrip' : '');
    const vertical = mount.endsWith('vgrip');
    if (!vertical && !mount.endsWith('angled') && mount !== 'veclaser') return;
    const part = gun.root.getObjectByName('Underbarrel');
    if (part) {
      part.updateWorldMatrix(true, false);
      const bounds = new T.Box3().setFromObject(part);
      if (!bounds.isEmpty()) {
        gun.root.worldToLocal(bounds.getCenter(gripL));
        gripL.x -= .023;
        gripL.y -= vertical ? .012 : .018;
        gripL.z += vertical ? -.006 : .016;
      }
    }
    // Curl around the vertical post instead of cupping the underside.
    if (vertical) left.set(-.1278, -.1545, -.5918, .7807).normalize();
  }

  function arm(i, grip, rotation) {
    const joint = (4 + 3 * i) * 3;
    const orientation = hints.handQ[i].multiplyQuaternions(gunQuat, rotation);
    const hand = hints.handP[i].copy(grip).applyQuaternion(gunQuat).add(gunPos);
    hints.handW[i] = 1;
    shoulder.fromArray(joints, joint);
    wrist.set(0, -palm, 0).applyQuaternion(orientation).add(hand);
    axis.subVectors(wrist, shoulder);
    const reach = Math.max(.001, axis.length());
    axis.normalize();
    const along = Math.min(upper, (upper * upper - lower * lower + reach * reach) / (2 * reach));
    pole.set(i ? -.26 : .352, -1, i ? .84 : .19);
    pole.addScaledVector(axis, -pole.dot(axis)).normalize();
    elbow.copy(shoulder).addScaledVector(axis, along)
      .addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)));
    elbow.toArray(joints, joint + 3);
    wrist.sub(elbow).normalize().multiplyScalar(lower + palm).add(elbow).toArray(joints, joint + 6);
  }

  function joint(id, x, y, z) {
    const k = id * 3;
    joints[k] = x;
    joints[k + 1] = y;
    joints[k + 2] = z;
  }

  // Slight weight shift to the rear leg. The ankle targets never follow
  // the breathing cycle, and both soles use the ground plane as their up.
  hints.footW = 1;
  for (let i = 0; i < 2; i++) {
    const side = i ? -1 : 1;
    hints.footF[i].set(i ? -.26 : .32, 0, 1).normalize();
    joint(10 + i * 3, .017 + side * .098, .94 + side * .004, -.003 - side * .012);
    joint(11 + i * 3, .007 + side * .16, .508 + side * .005, .046 + side * .012);
    joint(12 + i * 3, side * .207, .095, side * .030);
  }

  return elapsed => {
    const breath = Math.sin(elapsed * 1.7);
    const sway = Math.sin(elapsed * .65);
    const lift = .005 * breath;
    const shift = .007 * sway;
    const yaw = .227 + .022 * sway;
    joint(0, shift + .033, 1.648 + lift, .070);
    joint(1, shift + .021, 1.522 + lift, .047);
    joint(2, shift + .014, 1.325 + lift, .024);
    joint(3, .017, .990, 0);
    hints.headFwd.set(.096 + .078 * sway, -.167 + .014 * breath, 1).normalize();
    hints.headUp.set(.139, 1, 0);
    // Follow the tilt of the spine so shoulders pivot at the carrier straps.
    for (let i = 0; i < 2; i++) {
      const side = i ? -1 : 1;
      joint(4 + i * 3, shift + .019 + side * .195 * Math.cos(yaw),
        1.463 + lift - side * .004, .04 - side * .195 * Math.sin(yaw));
    }
    if (rig.gun) {
      if (rig.gun !== previousGun) {
        fitGrips(rig.gun);
        // Bring a long foregrip across the body rather than reaching out
        // towards the camera. A short carbine can rest at a steeper angle.
        extension = T.MathUtils.smoothstep(gripL.distanceTo(gripR), .33, .53);
      }
      gunQuat.setFromEuler(angles.set(-.495 + .12 * extension + .014 * breath,
        -2.138 + .235 * extension + .019 * sway, .11));
      gunPos.copy(gripR).applyQuaternion(gunQuat).negate();
      gunPos.x += -.046 + shift - .038 * extension;
      gunPos.y += 1.292 + lift + .028 * extension;
      gunPos.z += .338;
      // If a custom mount is still beyond the arm span, move the gun as
      // a whole. Both palms stay on their sockets with a slight elbow bend.
      shoulder.fromArray(joints, 12);
      wrist.set(0, -palm, 0).applyQuaternion(left).add(gripL)
        .applyQuaternion(gunQuat).add(gunPos).sub(shoulder);
      const reach = wrist.length();
      const relaxed = upper + lower - .012;
      if (reach > relaxed) gunPos.addScaledVector(wrist, relaxed / reach - 1);
      arm(0, gripL, left);
      arm(1, gripR, right);
    } else {
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1;
        joint(5 + i * 3, shift + side * .276, 1.176 + lift, -.02);
        joint(6 + i * 3, shift + side * .299, .88 + lift, .062);
        hints.handW[i] = 0;
      }
    }
    previousGun = rig.gun;
    rig.renderHinted();
  };
}
