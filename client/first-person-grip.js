// Weapon-local wrist sockets, measured on the assembled models in mm (+Y up,
// -Z toward muzzle). Quaternions use XYZW, before the rig mirrors the left hand.
// Each finger has knuckle flexion, spread, middle and distal flexion in degrees.
// The last six entries are the five thumb axes and palm cup. Thenar weights
// control contact with the furniture and the outer contour independently.
const support = {
  ar: {
    thenar: [0, .8],
    wrist: [-35, -1, -194], rotation: [-.6488, -.2470, -.2445, .6770],
    fingers: [19, -5, 72, 15, 55, -2, 61, 14, 77, -1, 34, 8, 87, 9, 18, 14, 12, 13, -14, -10, -5, 0],
  },
  m200: {
    thenar: [1.3, .82],
    // Behind the bipod, above the recessed carry handle.
    wrist: [-54, -8, -139], rotation: [-.6091, -.0784, -.3907, .6858],
    fingers: [23, -11, 60, 17, 54, 6, 46, 7, 71, 6, 28, 6, 82, 1, 13, 12, 8, 6, -18, -15, -1, 4],
  },
  rpk: {
    thenar: [.7, 1],
    wrist: [-29, -18, -165], rotation: [-.6316, -.2069, -.2657, .6983],
    fingers: [34, -8, 56, 15, 62, 4, 42, 14, 81, 1, 20, 8, 90, 9, 14, 4, -.75, 16, -115, 4, 18, 1],
  },
  acr: {
    thenar: [.44, 1],
    wrist: [-31, -23, -197], rotation: [-.6395, -.1919, -.2681, .6945],
    fingers: [33, -6, 58, 14, 65, 5, 37, 13, 83, 1, 15, 8, 90, 8, 15, 2, 5.2, 17.6, -115, 4.3, 20, 1],
  },
  scar: {
    thenar: [1.4, 1],
    wrist: [-31, -19, -199], rotation: [-.6319, -.2037, -.2725, .6964],
    fingers: [29, -8, 60, 15, 63, 6, 35, 13, 83, 2, 12, 7, 90, 5, 11, 2, -1, 19, -115, 6, 21, 2],
  },
  mk14: {
    thenar: [0, .85],
    wrist: [-34, -18, -195], rotation: [-.6413, -.2022, -.2833, .6838],
    fingers: [24, -9, 69, 17, 55, 0, 53, 11, 75, 3, 27, 8, 88, 7, 12, 4, -4, 18, -115, 10, 18, 0],
  },
  acrangled: {
    thenar: [.9, .9],
    wrist: [-28, -64, -224], rotation: [-.6479, -.1964, -.2545, .6906],
    fingers: [32, -7, 69, 13, 68, 9, 30, 10, 86, 6, 9, 5, 90, 0, 17, 0, 1, 10, -115, 1, 22, 2],
  },
  vecangled: {
    thenar: [1.45, .75],
    wrist: [-62, -63, -200], rotation: [-.6197, -.2625, -.3953, .6252],
    fingers: [40, -2, 57, 8, 63, 8, 32, 8, 67, 4, 30, 7, 71, -10, 24, 3, 8, 8, -39, -15, 0, 0],
  },
  veclaser: {
    thenar: [1.2, .75],
    wrist: [-55, -68, -193], rotation: [-.6462, -.2291, -.3913, .6139],
    fingers: [42, 1, 60, 12, 61, 6, 47, 7, 76, 2, 28, 7, 80, 8, 26, 4, 1, 18, -107, 2, 17, 0],
  },
};

// The foregrips share a 32 mm diameter. Their handles sit at different depths.
function vertical(y, z) {
  return {
    wrist: [-36, y - 23, z + 54], rotation: [-.4162, .5137, -.4308, .6142],
    fingers: [74, -13, 75, 22, 89, -8, 72, 12, 90, -1, 68, 21, 86, 15, 58, 15, -26, -12, -21, 17, 29, 0],
    vertical: true,
  };
}

// Hip transform is independent of the optic's eye relief and aim axis. The
// trigger hand keeps its native trigger/selector poses relative to the grip.
const profiles = {
  ar:     { hip: [.091, -.151, -.285], rot: [.027, .053, -.015], left: support.ar, factoryOnly: true },
  m200:   { hip: [.063, -.140, -.348], rot: [.024, .030, -.018], left: support.m200, poleX: .44, right: [12, -23, 204], mag: [-44, -141, -134] },
  rpk:    { hip: [.081, -.154, -.367], rot: [.007, .020, -.015], left: support.rpk, drum: 'rpk75', right: [12, -24, 232], mag: [-44, -151, -128] },
  acr:    { hip: [.085, -.148, -.343], rot: [.024, .044, -.018], left: support.acr, right: [12, -23, 230], mag: [-44, -151, -151],
    mounts: { acrvgrip: vertical(-48, -295), acrangled: support.acrangled } },
  vector: { hip: [.087, -.135, -.333], rot: [.030, .049, -.022], left: vertical(-70, -246), right: [12, -20, 227], mag: [-44, -193, -127],
    mounts: { vecangled: support.vecangled, veclaser: support.veclaser } },
  scar:   { hip: [.085, -.150, -.351], rot: [.023, .043, -.017], left: support.scar, right: [12, -24, 231], mag: [-44, -151, -157],
    mounts: { scarvgrip: vertical(-49, -305) } },
  mk14:   { hip: [.084, -.152, -.365], rot: [.021, .040, -.017], left: support.mk14, right: [12, -25, 231], mag: [-44, -151, -153],
    mounts: { mk14vgrip: vertical(-52, -398) } },
};

// Floorplate Y/Z in mm, including extended magazines and pull loops.
// An empty reload seats the base with the palm after the initial insertion.
const floorplates = {
  m200: [-122, -63], m200ext: [-161, -63], m200fast: [-136, -63],
  rpk: [-209, -100], rpk75: [-222, -76], rpkfast: [-239, -100],
  acr: [-206, -114], acr45: [-255, -110], acrfast: [-230, -114],
  vector: [-253, -59], vec40: [-336, -46], vecfast: [-277, -59],
  scar: [-188, -95], scar30: [-264, -95], scarfast: [-220, -95],
  mk14: [-179, -91], mk1430: [-260, -91], mk14fast: [-212, -91],
};

// Checked alongside model sockets at catalog generation time. Attachments
// without a distinct hold share the factory grip, but each magazine has its
// own contact point during the reload.
export function validateRifleGrip(id, choices) {
  const profile = profiles[id];
  if (!profile?.left) throw Error('Missing rifle grip: ' + id);
  for (const mount of Object.keys(profile.mounts ?? {})) {
    if (!choices.underbarrel.includes(mount)) throw Error('Unknown grip mount: ' + mount);
  }
  if (!profile.right) return;
  for (const magazine of [id, ...choices.magazine.slice(1)]) {
    if (!floorplates[magazine]) throw Error('Missing magazine floorplate: ' + magazine);
  }
  if (profile.drum && !choices.magazine.includes(profile.drum)) throw Error('Unknown drum: ' + profile.drum);
}

function atWrist(grip, wrist) {
  return { ...grip, pos: grip.pos.clone().fromArray(wrist).multiplyScalar(.001) };
}

// The clip and rest sockets are both weapon-local. Read them at draw time so
// aiming and recoil preserve contact, while any clip can release the grip.
function thenarUniform(arms, [contact, contour]) {
  const weights = new Float32Array(2);
  return {
    get value() {
      const travel = arms.clip.L.pos.distanceTo(arms.rest.L.pos);
      const t = Math.max(0, 1 - travel / .025);
      const pressure = t * t * (3 - 2 * t);
      weights[0] = contact * pressure;
      weights[1] = contour * pressure;
      return weights;
    },
  };
}

function supportGrip({ grips, arms }, left) {
  if (left.thenar) arms.L.material.userData.thenar = thenarUniform(arms, left.thenar);
  const hand = atWrist(grips.support, left.wrist);
  const quat = grips.support.quat.clone().fromArray(left.rotation).normalize();
  const n = hand.pos.clone().set(0, 0, 1).applyQuaternion(quat);
  // Slide off the bottom of a vertical grip before moving to the magazine.
  if (left.vertical) n.set(0, 1, -.035).normalize();
  return { ...hand, quat, n, nk: left.vertical ? 1.9 : 1, pose: new Float32Array(left.fingers) };
}

// Run once between the native grip solver (or its baked equivalent) and clip
// compilation. Solved grips and IK defaults can be shared by unrelated builds.
export function configureRifleGrip(gun, id, build = {}) {
  const profile = profiles[id];
  if (!profile) return;
  // Native accessory grips already follow the carbine's procedural mounts.
  if (profile.factoryOnly && (build.stock !== 'std' || build.camo !== 'factory' ||
      (build.underbarrel !== 'none' && build.underbarrel !== 'laser'))) return;
  fitRifle(gun, id, build);
}

// The training scene has only the baked factory wrists. Its carbine and
// VESPER handles use the same diameter as the imported vertical foregrips.
const trainingMounts = {
  ar: { vgrip: vertical(-28, -270), angled: { ...support.acrangled, wrist: [-28, -48, -194] } },
  smg: { vgrip: vertical(-43, -237) },
  rpk: { rpkfold: { ...support.acrangled, wrist: [-28, -60, -201] } },
};

export function configureTrainingGrip(gun, id) {
  const { build } = gun;
  const mount = trainingMounts[id]?.[build.underbarrel];
  if (!profiles[id]) {
    if (mount) gun.grips.support = supportGrip(gun, mount);
    return;
  }
  fitRifle(gun, id, build, mount);
  if (id === 'ar' && (build.magazine === 'ext' || build.magazine === 'fast')) {
    const [y, z] = build.magazine === 'ext' ? [-232, -175] : [-205, -164];
    gun.grips.magPush = atWrist(gun.grips.magPush, [-17, y - 25, z + 46]);
  }
}

function fitRifle(gun, id, build, mount) {
  const profile = profiles[id];
  const left = mount ?? profile.mounts?.[build.underbarrel] ?? profile.left;
  const { grips, arms, hip } = gun;
  const calibrated = { ...grips, support: supportGrip(gun, left) };
  if (profile.right) {
    for (const name of ['fire', 'trigger', 'press', 'magRel', 'thumbSel']) {
      calibrated[name] = atWrist(grips[name], profile.right);
    }
    const [baseY, baseZ] = floorplates[build.magazine] ?? floorplates[id];
    calibrated.magPush = atWrist(grips.magPush, [-17, baseY - 25, baseZ + 46]);
    // The drum is wider than a hand. Cradle its base instead of wrapping it.
    calibrated.mag = profile.drum && build.magazine === profile.drum
      ? { ...calibrated.magPush, name: 'mag' }
      : atWrist(grips.mag, profile.mag);
  }
  gun.grips = calibrated;
  const cfg = arms.cfg;
  arms.cfg = {
    ...cfg, reach: .93,
    shoulderL: cfg.shoulderL.clone().set(-.245, -.30, 0),
    pole: cfg.pole.clone().set(profile.poleX ?? .60, -1, .06),
    up: cfg.up.clone().set(-.5, 1, .30).normalize(),
  };
  hip.pos.fromArray(profile.hip);
  hip.rot.set(...profile.rot);
}
