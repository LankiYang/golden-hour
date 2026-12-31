import { bakeActorKit } from './actor-kit.js';
import { teamPalette } from './allegiance.js';
import { bindThree } from './three-runtime.js';
import { fetchAsset } from './packed-assets.js';
import { createSceneDisposer, releaseLostContext } from './scene-disposer.js';
import { WEAPON_BY_ID } from './weapon-catalog.js';
import { weaponRig } from './weapon-sockets.js';
import { boltCycle } from './m200-profile.js';
import { createM200Bolt } from './m200-view.js';
import { compactRig, compactSockets } from './compact-model.js';
import { carbineSockets } from './carbine-model.js';
import { installCompactMotion, updateCompactMotion } from './compact-view.js';
import { balance } from './weapon-balance.js';
import { standalonePreset } from './weapon-presets.js';

function uniform(T, normalMap, enemy) {
  const material = new T.MeshStandardMaterial({
    vertexColors: true, normalMap, normalScale: new T.Vector2(1, -1), side: T.DoubleSide,
  });
  material.customProgramCacheKey = () => 'meridian-1';
  material.onBeforeCompile = shader => {
    shader.uniforms.opposition = { value: enemy };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 opponent, finish;
        uniform float opposition;
        varying vec3 vFinish;`)
      .replace('#include <color_vertex>', `
        vColor = mix(color, opponent, opposition);
        vFinish = finish;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFinish;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;')
      .replace('#include <normal_fragment_maps>', `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 bump = texture2D(normalMap, vNormalMapUv).xyz * 2. - 1.;
          bump.xy *= normalScale * vFinish.z;
          normal = normalize(tbn * bump);
        #endif`);
  };
  return material;
}

function bakeSuit(T, gltf, own) {
  const pieces = [];
  gltf.scene.traverse(node => { if (node.isSkinnedMesh) pieces.push(node); });
  const geometry = own(bakeActorKit(T, pieces));
  const normalMap = pieces.find(piece => piece.material.normalMap).material.normalMap;
  // The legs and torso use authored planted-foot cycles. The arms are fitted
  // once to the actual weapon below, and stay locked to it through blends.
  for (const clip of gltf.animations) {
    clip.tracks = clip.tracks.filter(track => track.name === 'root.position' ||
      /^(pelvis|chest|neck|head|Thigh[LR]|Shin[LR]|Foot[LR])\.quaternion$/.test(track.name));
  }
  fitStances(T, pieces[0].skeleton, gltf.animations);
  return { geometry, source: pieces[0], clips: gltf.animations,
    palettes: [own(uniform(T, normalMap, 0)), own(uniform(T, normalMap, 1))] };
}

// Beyond 16 m, collapse subpixel receiver/rail detail on an 8 mm grid.
// Only discard faces whose snapped endpoints coincide. Preserve hard-edge
// normals and atlas UVs on the remaining vertices in a compact, independent LOD.
function distantRifle(T, geometry) {
  const result = new T.BufferGeometry();
  const position = geometry.attributes.position.clone();
  for (let i = 0; i < position.array.length; i++) {
    position.array[i] = Math.round(position.array[i] * 125) / 125;
  }
  const p = position.array, index = geometry.index.array, kept = [], vertices = [];
  const remap = new Int32Array(position.count).fill(-1);
  const same = (a, b) => p[3*a] === p[3*b] && p[3*a+1] === p[3*b+1] && p[3*a+2] === p[3*b+2];
  function vertex(i) {
    if (remap[i] === -1) remap[i] = vertices.push(i) - 1;
    return remap[i];
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    if (!same(a, b) && !same(b, c) && !same(c, a)) kept.push(vertex(a), vertex(b), vertex(c));
  }
  for (const [name, attr] of Object.entries({ ...geometry.attributes, position })) {
    // Keep the three-channel weights for the bolt, pump, slide and charging handle.
    if (name === 'movingPart' && attr.itemSize < 3) continue;
    const data = new attr.array.constructor(vertices.length * attr.itemSize);
    const copy = new T.BufferAttribute(data, attr.itemSize, attr.normalized);
    for (let i = 0; i < vertices.length; i++) copy.copyAt(i, attr, vertices[i]);
    result.setAttribute(name, copy);
  }
  result.setIndex(kept);
  return result;
}

// Fit the two-bone chain with the bind elbow as the pole. Preserve segment
// lengths and default to the authored wrist roll. Only run on the template.
export function fitLimb(T, shoulder, elbow, wrist, target, poleOverride, wristTurn) {
  const position = bone => bone.getWorldPosition(new T.Vector3());
  const origin = position(shoulder), joint = position(elbow), tip = position(wrist);
  const orientation = wrist.getWorldQuaternion(new T.Quaternion());
  if (wristTurn) orientation.premultiply(wristTurn);
  const upper = joint.distanceTo(origin), lower = joint.distanceTo(tip);
  const axis = target.clone().sub(origin), reach = axis.length();
  axis.normalize();
  const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
  const bend = Math.sqrt(Math.max(0, upper * upper - along * along));
  const pole = poleOverride || joint.sub(origin);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  function align(bone, child, direction) {
    const from = position(child).sub(position(bone)).normalize();
    const turn = new T.Quaternion().setFromUnitVectors(from, direction.normalize());
    bone.quaternion.copy(bone.parent.getWorldQuaternion(new T.Quaternion()).invert()
      .multiply(turn).multiply(bone.getWorldQuaternion(new T.Quaternion())));
  }
  align(shoulder, elbow, axis.multiplyScalar(along).addScaledVector(pole, bend));
  align(elbow, wrist, target.sub(position(elbow)));
  wrist.quaternion.copy(elbow.getWorldQuaternion(new T.Quaternion()).invert().multiply(orientation));
}

// The running clip leans 12–13 cm forward and dips up to 14 cm below
// standing head height. Shift the hips under the head volume and retain
// most of the bob. Leave a little knee flex even on the longest stride.
function fitRun(T, root, bone, left, right) {
  root.position.z -= .085;
  let rise = .04 - .25 * root.position.y;
  for (const side of ['L', 'R']) {
    const hip = bone('Thigh' + side).getWorldPosition(new T.Vector3());
    const { x, y, z } = hip.sub(side === 'L' ? left : right);
    const reach = bone('Shin' + side).position.length() + bone('Foot' + side).position.length() - .015;
    rise = Math.min(rise, Math.sqrt(Math.max(0, reach * reach - x * x - z * z)) - y);
  }
  root.position.y += rise;
}

// Server head centres are 1.03 m crouched and .78 m sliding. Lower the
// authored hips in clip space, keeping the planted ankle targets. Sliding
// carries the feet ahead of the hips and tips the upper body back. Solve
// once at load time; normal animation blending then handles transitions.
function fitStances(T, skeleton, clips) {
  const root = skeleton.getBoneByName('root').clone();
  const bone = name => root.getObjectByName(name);
  const slide = clips.find(clip => clip.name === 'Crouch').clone();
  slide.name = 'Slide';
  clips.push(slide);
  for (const clip of clips) {
    if (clip !== slide && clip.name !== 'Run' && !clip.name.startsWith('Crouch')) continue;
    const channels = clip.tracks.map(track => {
      const [name, key] = track.name.split('.');
      return { target: bone(name)[key], values: track.values, size: track.getValueSize() };
    });
    // Meridian exports one common 24 Hz timeline for the retained tracks.
    for (let i = 0; i < clip.tracks[0].times.length; i++) {
      for (const c of channels) c.target.fromArray(c.values, i * c.size);
      const left = bone('FootL').getWorldPosition(new T.Vector3());
      const right = bone('FootR').getWorldPosition(new T.Vector3());
      if (clip.name === 'Run') {
        fitRun(T, root, bone, left, right);
      } else if (clip === slide) {
        root.position.y -= .371;
        root.position.z += .142;
        bone('pelvis').rotateX(-.42);
        bone('neck').rotateX(.36);
      } else {
        root.position.y -= clip.name === 'Crouch' ? .155 : .175;
        root.position.z -= .112;
      }
      for (const side of ['L', 'R']) {
        const foot = bone('Foot' + side), target = side === 'L' ? left : right;
        if (clip === slide) {
          target.z += .8;
          foot.rotateX(-.61);
        }
        fitLimb(T, bone('Thigh' + side), bone('Shin' + side), foot, target,
          clip === slide ? new T.Vector3(0, 1, 0) : null);
      }
      for (const c of channels) c.target.toArray(c.values, i * c.size);
    }
  }
}

const armBones = ['UpperArmR', 'ForearmR', 'HandR', 'UpperArmL', 'ForearmL', 'HandL'];

// Work in the aim pivot's local space. Each solve starts from the same fitted
// arm so the elbow pole and wrist orientation stay consistent across a track.
function armPose(T, aim, side, target) {
  const arm = aim.getObjectByName('UpperArm' + side).clone();
  const elbow = arm.getObjectByName('Forearm' + side), wrist = arm.getObjectByName('Hand' + side);
  new T.Group().add(arm);
  fitLimb(T, arm, elbow, wrist, target);
  return [arm.quaternion.clone(), elbow.quaternion.clone(), wrist.quaternion.clone()];
}

// Fit three poses once on the gun's aim pivot. The wrist stays just behind
// the M200's bolt knob as it turns up and slides 75 mm towards the shoulder.
function boltPoses(T, aim, offset) {
  function reach(x, y, z) {
    return armPose(T, aim, 'R', new T.Vector3(-x, y, -z).add(offset));
  }
  return { grasp: reach(.077, -.025, .163), lift: reach(.099, .034, .163), pull: reach(.099, .034, .238) };
}

// Bake the supporting arm against the same travel curves as the hardware.
// At runtime only the three quaternions are interpolated, even for a full squad.
function compactPoses(T, aim, offset, id, socket) {
  const rest = aim.worldToLocal(aim.getObjectByName('HandL').getWorldPosition(new T.Vector3()));
  const pump = socket.action === 'pump' ? Array.from({ length: 9 }, (_, i) => {
    const target = rest.clone();
    target.z -= socket.travel * i / 8;
    return armPose(T, aim, 'L', target);
  }) : null;
  // The shell starts inside the tube. Reach for it below the loading gate
  // before it comes into view. For a box magazine, grasp its exposed base.
  const palm = pump ? [-.026, -.044, .04] : id === 'pistol' ? [-.033, -.15, .07] : [-.028, -.1, .04];
  const grip = new T.Vector3().fromArray(socket.magazine).add(new T.Vector3().fromArray(palm));
  const parts = { motion: new T.Vector4(), action: { value: 0 } };
  const reload = Array.from({ length: 41 }, (_, i) => {
    const p = i / 40;
    updateCompactMotion(parts, id, Infinity, pump ? Math.max(.12, p) : p);
    const { x, y, z } = parts.motion;
    const reach = T.MathUtils.smoothstep(p, 0, pump ? .12 : .24) * (1 - T.MathUtils.smoothstep(p, .74, .97));
    const target = new T.Vector3(-grip.x - x, grip.y + y, -grip.z - z).add(offset);
    target.lerp(rest, 1 - reach);
    target.y -= .24 * reach * (1 - reach);
    return armPose(T, aim, 'L', target);
  });
  return { pump, reload };
}

// Fit once per assembled weapon. The two wrist pivots sit behind the palms
// of the Meridian mesh. They are independent of the first-person glove rig.
function carryPose(T, skeleton, model) {
  const root = skeleton.getBoneByName('root').clone();
  const bone = name => root.getObjectByName(name);
  const aim = new T.Group();
  aim.name = 'aim';
  aim.position.set(0, 1.449, .008);
  const offset = new T.Vector3(-.122, -.074, .27);
  const muzzle = new T.Vector3();
  const right = new T.Vector3(-.151, 1.34, .264);
  const left = new T.Vector3(-.088, 1.347, .458);
  const weapon = WEAPON_BY_ID[model.id];
  const boltAction = weapon?.model?.action === 'm200';
  const compact = compactRig(model.id, model.build);
  let extensionZ = .256;
  let leftTurn, rightTurn;
  if (compact) {
    muzzle.fromArray(compact.muzzle);
    right.fromArray(compact.gripR);
    left.fromArray(compact.gripL);
    // Fit the sculpted index fingertip to each trigger face in gun space.
    if (model.id === 'pistol') {
      // Both arms extend towards the centreline. Cup the supporting hand
      // under the firing hand and keep the knuckles below the sliding steel.
      offset.set(-.035, -.034, 0);
      extensionZ = .432;
      right.add(new T.Vector3(.027, -.010, -.004));
      left.add(new T.Vector3(-.031, -.041, .017));
    } else {
      offset.x = -.102;
      if (compact.action === 'pump') {
        right.add(new T.Vector3(.013, -.013, -.010));
        left.add(new T.Vector3(-.014, -.031, .064));
      } else {
        extensionZ = .30;
        right.add(new T.Vector3(.015, -.012, .006));
        left.add(new T.Vector3(.003, -.031, .042));
      }
    }
  } else if (weapon?.model?.key === 'carbine') {
    muzzle.fromArray(carbineSockets(model.build).muzzle);
    if (model.build?.underbarrel === 'angled') left.y -= .038;
    if (model.build?.underbarrel === 'vgrip') {
      left.copy(aim.position).add(offset).add(new T.Vector3(.040, -.002, .229));
      leftTurn = new T.Quaternion().setFromEuler(new T.Euler(1.396, 0, -.524, 'ZYX'));
    }
  } else if (weapon?.model?.action === 'rifle' || boltAction) {
    const sockets = weaponRig(weapon);
    muzzle.set(0, sockets.muzzleY, sockets.muzzleEnds[model.build.muzzle]);
    // A carried rifle is turned 180 degrees about Y in the operator's space.
    // Keep the firing wrist near its rest position and limit forward travel
    // so the opposite arm can reach the handguard with a slight elbow bend.
    if (boltAction) {
      // Bring the long stock inboard and follow the rake of the pistol grip.
      offset.x = -.102;
      right.fromArray(sockets.gripR).add(new T.Vector3(.015, -.019, -.006));
      rightTurn = new T.Quaternion().setFromEuler(new T.Euler(.28, -.07, 0, 'ZYX'));
    } else {
      // The RPK's bakelite pistol grip sits further aft of the trigger guard.
      right.fromArray(sockets.gripR).add(new T.Vector3(.015, -.020, model.id === 'rpk' ? .036 : .020));
    }
    if (model.build.underbarrel.endsWith('vgrip')) {
      // The Vector and Mk 14 posts sit well ahead of their fore-end
      // sockets. Place the wrist 41 mm behind each post's centre.
      if (model.id === 'vector') left.set(-.040, -.044, -.205);
      else if (model.id === 'mk14') left.set(-.040, -.044, -.357);
      else left.fromArray(sockets.gripL).add(new T.Vector3(-.012, -.052, .042));
      leftTurn = new T.Quaternion().setFromEuler(new T.Euler(1.396, 0, -.524, 'ZYX'));
    } else if (model.id === 'vector') {
      // Cup the shorter mount ahead of the magazine well. Keep the
      // fingertips behind the laser's front lens.
      left.set(-.033, -.064, model.build.underbarrel === 'veclaser' ? -.200 : -.212);
    } else if (boltAction) {
      // The M200's carry handle is recessed between magazine and bipod.
      left.fromArray(sockets.gripL).add(new T.Vector3(-.006, -.014, .007));
    } else left.fromArray(sockets.gripL).add(new T.Vector3(-.001, -.027, .080));
  }
  if (compact || weapon?.model?.action === 'rifle' || boltAction) {
    const origin = aim.position.clone().add(offset);
    offset.z = extensionZ + right.z;
    const upper = bone('UpperArmL'), lower = bone('ForearmL'), hand = bone('HandL');
    const shoulder = upper.getWorldPosition(new T.Vector3());
    const reach = .97 * (lower.position.length() + hand.position.length());
    const dx = origin.x - left.x - shoulder.x, dy = origin.y + left.y - shoulder.y;
    const extension = Math.sqrt(Math.max(0, reach * reach - dx * dx - dy * dy));
    offset.z = Math.min(offset.z, shoulder.z + extension + left.z - aim.position.z);
    origin.z = aim.position.z + offset.z;
    for (const p of [right, left]) p.set(origin.x - p.x, origin.y + p.y, origin.z - p.z);
  }
  fitLimb(T, bone('UpperArmR'), bone('ForearmR'), bone('HandR'), right, null, rightTurn);
  fitLimb(T, bone('UpperArmL'), bone('ForearmL'), bone('HandL'), left, null, leftTurn);
  bone('chest').attach(aim);
  aim.attach(bone('UpperArmR'));
  aim.attach(bone('UpperArmL'));
  // Turn only the lower-body stride toward strafing velocity.
  const gait = new T.Group();
  gait.name = 'gait';
  bone('pelvis').add(gait);
  gait.add(bone('ThighL'), bone('ThighR'));
  return { root, offset, muzzle, rotations: armBones.map(name => bone(name).quaternion),
    compact: compact ? compactPoses(T, aim, offset, model.id, compact) : null,
    boltPoses: boltAction ? boltPoses(T, aim, offset) : null };
}

function equip(T, rig, rifle) {
  // A matching build can finish loading mid-shot. Keep the action clock
  // across that cosmetic change, but never across a new weapon or life.
  const sameGun = rig.alive && rig.rifle.id === rifle.id;
  const age = sameGun ? rig.compact?.age ?? rig.bolt?.age : undefined;
  if (!sameGun) {
    if (rig.compact || rifle.compact) rig.dip = 0;
    rig.muzzle.visible = false;
    rig.flash = 0;
  }
  // Only factory uniforms can outlive a switch. Variant shaders close over
  // the borrowed material, which the pool may release after this frame.
  if (rig.compact) {
    updateCompactMotion(rig.compact, rig.rifle.id);
    if (rig.rifle.key && rig.rifle !== rifle) {
      rig.compacts.delete(rig.rifle);
      rig.compact.material.dispose();
    }
  }
  if (rig.bolt && rig.bolt.rifle !== rifle && (rig.bolt.rifle.key || rifle.boltPoses)) {
    rig.bolt.material.dispose();
    rig.bolt = null;
  }
  rig.compact = null;
  rig.rifle = rifle;
  rig.gun.geometry = rifle.mesh.geometry;
  rig.gun.material = rifle.mesh.material;
  rig.gun.position.copy(rifle.offset);
  rig.muzzle.position.copy(rifle.muzzle);
  rig.muzzle.scale.set(.058, .058, .14).multiplyScalar(rifle.flashScale);
  const skin = rig.body.skeleton;
  if (rifle.compact) {
    // The pistol and primary may switch repeatedly on one skeleton. Cache
    // one private set of uniforms per equipped model, retaining its own finish.
    rig.compacts ??= new Map();
    rig.support ??= armBones.slice(3).map(name => skin.getBoneByName(name).quaternion);
    if (!rig.compacts.has(rifle)) {
      const material = rifle.mesh.material.clone();
      rig.compacts.set(rifle, { ...installCompactMotion(T, material, rifle.mesh.material), material });
    }
    rig.compact = rig.compacts.get(rifle);
    rig.compact.age = age ?? Infinity;
    rig.compact.reloading = false;
    rig.gun.material = rig.compact.material;
  } else if (rifle.boltPoses) {
    // Keep an independent uniform for each shooter. Geometry, maps and the
    // compiled shader stay shared, even as actors fire at different times.
    if (!rig.bolt) {
      const material = rifle.mesh.material.clone();
      const arm = armBones.slice(0, 3).map(name => skin.getBoneByName(name).quaternion);
      rig.bolt = { ...createM200Bolt(T, material, rifle.mesh.material), material, arm, rifle };
    }
    rig.gun.material = rig.bolt.material;
    rig.bolt.age = age ?? null;
    rig.bolt.update(0);
  }
  for (let i = 0; i < armBones.length; i++)
    skin.getBoneByName(armBones[i]).quaternion.copy(rifle.rotations[i]);
}

function cycleCompact({ rifle, compact, support }, dt, p, prev, t) {
  const reloading = p.alive && p.reload > 0;
  if (!reloading && !compact.reloading && compact.age === Infinity) return;
  compact.age += dt;
  if (!p.alive || reloading || compact.age >= .8) compact.age = Infinity;
  // The host sends the remaining milliseconds for a whole reload. Smooth
  // the countdown only between snapshots of that same reload and weapon.
  const remaining = prev.weapon === p.weapon && prev.reload > p.reload ? lerp(prev.reload, p.reload, t) : p.reload;
  const progress = reloading ? Math.max(0, 1 - remaining / (1000 * rifle.reloadTime)) : 0;
  updateCompactMotion(compact, rifle.id, compact.age, progress);
  const { pump, reload } = rifle.compact;
  if (!pump && !reloading && !compact.reloading) return;
  compact.reloading = reloading;
  const track = reloading || !pump ? reload : pump;
  const position = (reloading ? progress : compact.action.value / compactSockets[rifle.id].travel) * (track.length - 1);
  const i = Math.min(track.length - 2, Math.floor(position));
  for (let j = 0; j < support.length; j++)
    support[j].slerpQuaternions(track[i][j], track[i + 1][j], position - i);
}

function cycleBolt({ rifle, bolt }, dt, reset) {
  if (!rifle.boltPoses || bolt.age === null) return;
  bolt.age += dt;
  if (reset || bolt.age >= boltCycle.duration) bolt.age = null;
  const hand = bolt.update(bolt.age ?? 0);
  const { grasp, lift, pull } = rifle.boltPoses;
  for (let i = 0; i < bolt.arm.length; i++) {
    bolt.arm[i].slerpQuaternions(grasp[i], lift[i], bolt.pose.lift)
      .slerp(pull[i], bolt.pose.pull).slerp(rifle.rotations[i], 1 - hand);
  }
}

function createRig(T, suit, rifle, flash) {
  const root = new T.Group(), bones = rifle.root.clone();
  const source = suit.source.skeleton;
  const skin = new T.Skeleton(source.bones.map(b => bones.getObjectByName(b.name)), source.boneInverses);
  const body = new T.SkinnedMesh(suit.geometry, suit.palettes[0]);
  body.name = 'body';
  body.bind(skin, suit.source.bindMatrix);
  // Avoid Three's initial per-vertex CPU skinning pass for the bounds.
  body.boundingSphere = new T.Sphere(new T.Vector3(0, .9, 0), 1.25);
  const aim = bones.getObjectByName('aim');
  const gun = rifle.mesh.clone(false), muzzle = flash.clone(), gait = bones.getObjectByName('gait');
  gun.rotation.y = Math.PI;
  gun.add(muzzle);
  aim.add(gun);
  root.add(body, bones);
  const mixer = new T.AnimationMixer(bones);
  const actions = {};
  for (const clip of suit.clips) actions[clip.name] = mixer.clipAction(clip);
  const rig = { root, body, mixer, actions, aim, gun, rest: aim.rotation.x, muzzle, gait,
    get weaponId() { return this.rifle.id; },
    alive: false, flash: 0, death: Infinity, dip: 0, elapsed: 0, motion: null };
  equip(T, rig, rifle);
  return rig;
}

const lerp = (a, b, t) => a + (b - a) * t;
const lean = { Idle: 2, Walk: 5, Run: 12, Crouch: 13, CrouchWalk: 15, Slide: -11 };

// A fallen body is cosmetic and can pass through the viewer after a
// corrected spawn or a close kill. Retire only that fall when the camera
// enters its torso/head, without hiding live opponents at point-blank range.
function insideFall(root, camera) {
  if (!camera) return false;
  const x = camera.position.x - root.position.x;
  const y = camera.position.y - root.position.y;
  const z = camera.position.z - root.position.z;
  const squared = x * x + y * y + z * z;
  if (squared > 4.41 || squared < .09) return false;
  // Local Y transformed by the body's YXZ rotation. The falling pose has
  // no X rotation. Use a bounded segment so the feet do not erase a body.
  const { y: yaw, z: tilt } = root.rotation;
  const along = y * Math.cos(tilt) - Math.sin(tilt) * (x * Math.cos(yaw) - z * Math.sin(yaw));
  const height = Math.max(.65, Math.min(1.76, along));
  return squared + height * (height - 2 * along) < .34 * .34;
}

function pose(rig, p, prev, t, dt, camera) {
  const { root, mixer, actions } = rig;
  if (rig.compact) {
    if (p.reload > 0) rig.flash = 0;
    cycleCompact(rig, dt, p, prev, t);
  } else cycleBolt(rig, dt, !p.alive || p.reload > 0);
  if (!p.alive) {
    if (rig.alive) {
      rig.alive = rig.muzzle.visible = false;
      rig.death = 0;
    }
    rig.death += dt;
    root.visible = rig.death < 1.4;
    if (!root.visible) return;
    const fall = Math.min(1, rig.death / .5);
    root.rotation.z = -1.52 * fall * fall;
    root.position.y = p.y + .18 * fall - Math.max(0, rig.death - .95);
    if (insideFall(root, camera)) {
      rig.death = Infinity;
      root.visible = false;
    }
    return;
  }
  if (!rig.alive) {
    rig.alive = root.visible = true;
    rig.dip = rig.flash = rig.elapsed = rig.gait.rotation.y = 0;
    rig.motion = null;
    mixer.stopAllAction();
  }
  const turn = p.yaw - prev.yaw;
  const yaw = prev.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
  root.rotation.set(0, yaw + Math.PI, 0, 'YXZ');
  root.position.set(lerp(prev.x, p.x, t), lerp(prev.y, p.y, t), lerp(prev.z, p.z, t));
  const vx = lerp(prev.vx, p.vx, t), vz = lerp(prev.vz, p.vz, t);
  const speed = Math.hypot(vx, vz);
  const sprint = speed > (rig.motion === 'Run' ? 4.7 : 5);
  const motion = p.sliding ? 'Slide' : p.crouch ? (speed > .2 ? 'CrouchWalk' : 'Crouch')
    : sprint ? 'Run' : speed > .2 ? 'Walk' : 'Idle';
  const action = actions[motion];
  if (!rig.motion) rig.lean = lean[motion];
  if (rig.motion !== motion) {
    const last = actions[rig.motion];
    action.reset().play();
    if (last) last.crossFadeTo(action, .12, false);
    rig.motion = motion;
  }
  const backwards = vx * Math.sin(yaw) + vz * Math.cos(yaw) > speed * .45;
  const stride = motion === 'Run' ? 5 : motion === 'CrouchWalk' ? 2 : motion === 'Walk' ? 3 : 0;
  action.timeScale = stride ? Math.min(1.6, Math.max(.55, speed / stride)) *
    (backwards ? -1 : 1) * (p.ground ? 1 : .25) : 1;
  const distanceSq = camera ? root.position.distanceToSquared(camera.position) : 0;
  const { mesh, far } = rig.rifle;
  rig.gun.geometry = distanceSq > (rig.gun.geometry === far ? 225 : 256) ? far : mesh.geometry;
  rig.elapsed += dt;
  // Translation, aim and hit feedback remain at render cadence at any distance.
  if (distanceSq < 900 || rig.elapsed >= 1 / 30 || !action.time) {
    mixer.update(rig.elapsed);
    rig.elapsed = 0;
  }
  const side = stride ? (vz * Math.sin(yaw) - vx * Math.cos(yaw)) / speed : 0;
  const twist = side * (backwards ? -.74 : .74);
  rig.gait.rotation.y = lerp(rig.gait.rotation.y, twist, 1 - Math.exp(-13 * dt));
  rig.dip = lerp(rig.dip, p.reload > 0 ? .57 : 0, 1 - Math.exp(-12 * dt));
  rig.muzzle.visible = rig.flash > .065;
  const pitch = Math.min(.95, Math.max(-.95, lerp(prev.pitch, p.pitch, t)));
  rig.lean = lerp(rig.lean, lean[motion], 1 - Math.exp(-20 * dt));
  rig.aim.rotation.x = rig.rest - rig.lean * Math.PI / 180 - pitch + rig.dip - rig.flash * .55;
  rig.flash = Math.max(0, rig.flash - dt);
}

// Soft contact only. No actor or weapon is submitted to the shadow-map pass.
function contactDisc(T) {
  const size = 32, pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const x = (i % size + .5) / 16 - 1, z = (Math.floor(i / size) + .5) / 16 - 1;
    pixels[i * 4 + 3] = 140 * Math.max(0, 1 - x * x - z * z) ** 2;
  }
  const map = new T.DataTexture(pixels, size, size);
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  // One instance per possible player in the wire snapshot (at most 10).
  const disc = new T.InstancedMesh(new T.PlaneGeometry(1.16, .84).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }), 10);
  disc.instanceMatrix.setUsage(T.DynamicDrawUsage);
  disc.frustumCulled = false;
  return disc;
}

export async function createActorView({ THREE: T, scene, weaponModel, weaponModels, signal, camera, fetcher }) {
  signal?.throwIfAborted();
  bindThree(T);
  const url = new URL('../assets/models/hotel-operator.glb', import.meta.url);
  const [{ GLTFLoader }, response] = await Promise.all([
    import('./vendor/gltf-loader.js'),
    fetchAsset(url, { credentials: 'omit', signal }, fetcher),
  ]);
  if (!response.ok) throw Error(`干员模型加载失败 (${response.status})`);
  const buffer = await response.arrayBuffer();
  signal?.throwIfAborted();
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  const releaseSource = createSceneDisposer(gltf);
  const owned = new Set();
  function own(resource) {
    if (!resource) throw Error('干员模型部件不兼容。');
    owned.add(resource);
    return resource;
  }
  function release() {
    // The close-up rifle and its atlas are borrowed from the scene. The
    // reduced geometry belongs solely to this group of actors.
    for (const item of owned) item.dispose();
    owned.clear();
    releaseSource();
  }
  try {
    signal?.throwIfAborted();
    const suit = bakeSuit(T, gltf, own);
    // Keep the first factory model for each ID independent of the optional
    // remote builds. Both stores borrow their near meshes from the caller.
    const rifles = new Map(), variants = new Map(), actors = new Map();
    let disposed = false;
    function prepareRifle(model, key) {
      const { mesh, id, build } = model;
      const preset = key && standalonePreset(id, build);
      return { ...carryPose(T, suit.source.skeleton, model), id, build, mesh,
        flashScale: preset?.flashScale ?? 1, reloadTime: preset?.reloadTime ?? balance[id].reload,
        far: own(distantRifle(T, mesh.geometry)) };
    }
    function addWeaponModel(model) {
      if (disposed || rifles.has(model.id)) return false;
      rifles.set(model.id, prepareRifle(model));
      return true;
    }
    function addWeaponVariant(key, model) {
      if (disposed || typeof key !== 'string' || !key || variants.has(key)) return false;
      variants.set(key, { ...prepareRifle(model, key), key });
      return true;
    }
    function removeWeaponVariant(key) {
      const rifle = variants.get(key);
      if (!rifle) return true;
      for (const rig of actors.values()) if (rig.rifle === rifle) return false;
      variants.delete(key);
      owned.delete(rifle.far);
      rifle.far.dispose();
      return true;
    }
    const fallbackId = weaponModel.id;
    function rifleFor(player, gear) {
      const entry = gear?.get(player.id);
      if (entry && !player.bot && player.alive && entry.weapon === player.weapon &&
          Number.isInteger(entry.deaths) && entry.deaths === player.deaths) {
        const variant = variants.get(entry.key);
        if (variant && variant.id === player.weapon) return variant;
      }
      return rifles.get(player.weapon) ?? rifles.get(fallbackId);
    }
    addWeaponModel(weaponModel);
    for (const [id, model] of weaponModels ?? []) {
      if (model.id !== id) throw Error('第三人称武器模型与目录不一致 ' + id);
      addWeaponModel(model);
    }
    const flash = new T.Mesh(own(new T.OctahedronGeometry(1)),
      own(new T.MeshBasicMaterial({ color: 0xffe599, blending: T.AdditiveBlending, transparent: true, depthWrite: false })));
    const shadow = contactDisc(T), placement = new T.Matrix4();
    for (const resource of [shadow, shadow.geometry, shadow.material.map, shadow.material]) own(resource);
    function remove(id, rig) {
      actors.delete(id);
      rig.root.removeFromParent();
      rig.mixer.stopAllAction();
      rig.mixer.uncacheRoot(rig.mixer.getRoot());
      rig.body.skeleton.dispose();
      rig.bolt?.material.dispose();
      if (rig.compacts) for (const parts of rig.compacts.values()) parts.material.dispose();
    }
    function reset() {
      shadow.removeFromParent();
      for (const [id, rig] of actors) remove(id, rig);
    }
    return {
      actors, reset, addWeaponModel, addWeaponVariant, removeWeaponVariant,
      contextLost() { releaseLostContext(...owned); },
      update(dt, snapshots, viewerId, viewerTeam, gear) {
        if (disposed || !snapshots) return;
        const { a, b, t } = snapshots;
        shadow.count = 0;
        for (const [id, rig] of actors) {
          const player = b.byId.get(id);
          if (id === viewerId || !player?.connected || rig.team !== player.team) remove(id, rig);
        }
        for (const p of b.players) {
          if (p.id === viewerId || !p.connected) continue;
          let rig = actors.get(p.id);
          const rifle = rifleFor(p, gear);
          if (!rig) {
            if (!p.alive) continue;
            rig = createRig(T, suit, rifle, flash);
            rig.team = p.team;
            actors.set(p.id, rig);
            scene.add(rig.root);
          } else if (p.alive) {
            // A stalled render can jump from one live pose straight to the
            // next life. Compare with the last drawn life, since a single
            // snapshot pair can span several frames and a fresh shot.
            const missedDeath = rig.alive && rig.deaths !== p.deaths;
            if (missedDeath) rig.alive = false;
            if (missedDeath || rifle !== rig.rifle) equip(T, rig, rifle);
          }
          rig.deaths = p.deaths;
          rig.body.material = suit.palettes[teamPalette(p.team, viewerTeam)];
          const prev = a.byId.get(p.id);
          const continuous = prev?.connected && prev.alive === p.alive && prev.team === p.team && prev.deaths === p.deaths;
          pose(rig, p, continuous ? prev : p, t, dt, camera);
          // Keep the last gun through the fall. A hidden body can linger for
          // the whole round and must not pin a retired build in the pool.
          if (!p.alive && !rig.root.visible && rig.rifle.key) equip(T, rig, rifle);
          if (p.ground && p.alive) {
            const { x, y, z } = rig.root.position;
            shadow.setMatrixAt(shadow.count++, placement.makeTranslation(x, y + .018, z));
          }
        }
        if (!shadow.count) shadow.removeFromParent();
        else {
          if (!shadow.parent) scene.add(shadow);
          shadow.instanceMatrix.needsUpdate = true;
        }
      },
      fire(id) {
        const rig = actors.get(id);
        if (!rig?.alive) return;
        rig.flash = .115;
        if (rig.rifle.boltPoses) rig.bolt.age = 0;
        if (rig.compact) rig.compact.age = 0;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        reset();
        rifles.clear();
        variants.clear();
        release();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
