import { teamPalette } from './allegiance.js';
import { bindThree } from './three-runtime.js';
import { fetchAsset } from './packed-assets.js';
import { createSceneDisposer } from './maps/map-scene.js';

// The Meridian GLB has ten primitives on one skeleton. The cloth shares a
// weave normal map. Carry the per-primitive PBR values as vertex data so that
// a whole operator takes one skinned draw, including both team palettes.
const opposition = { TeamFabric: 0x984634, TeamShell: 0xaf5540, TeamAccent: 0xff603d };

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

function bakeSuit(T, gltf, mergeGeometries) {
  const pieces = [];
  gltf.scene.traverse(node => { if (node.isSkinnedMesh) pieces.push(node); });
  const geometry = mergeGeometries(pieces.map(m => m.geometry));
  const count = geometry.attributes.position.count;
  const color = new T.BufferAttribute(new Float32Array(count * 3), 3);
  const opponent = new T.BufferAttribute(new Float32Array(count * 3), 3);
  const finish = new T.BufferAttribute(new Uint8Array(count * 3), 3, true);
  let offset = 0, normalMap;
  for (const piece of pieces) {
    const m = piece.material;
    normalMap ??= m.normalMap;
    const red = opposition[m.name] ? new T.Color(opposition[m.name]) : m.color;
    const end = offset + piece.geometry.attributes.position.count;
    for (; offset < end; offset++) {
      color.setXYZ(offset, m.color.r, m.color.g, m.color.b);
      opponent.setXYZ(offset, red.r, red.g, red.b);
      finish.setXYZ(offset, m.roughness, m.metalness, m.normalMap ? m.normalScale.x : 0);
    }
  }
  geometry.setAttribute('color', color);
  geometry.setAttribute('opponent', opponent);
  geometry.setAttribute('finish', finish);
  // The legs and torso use authored planted-foot cycles. The arms are fitted
  // once to the actual weapon below, and stay locked to it through blends.
  for (const clip of gltf.animations) {
    clip.tracks = clip.tracks.filter(track => track.name === 'root.position' ||
      /^(pelvis|chest|neck|head|Thigh[LR]|Shin[LR]|Foot[LR])\.quaternion$/.test(track.name));
  }
  fitStances(T, pieces[0].skeleton, gltf.animations);
  return { geometry, source: pieces[0], clips: gltf.animations,
    palettes: [uniform(T, normalMap, 0), uniform(T, normalMap, 1)] };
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
    if (name === 'movingPart') continue;
    const data = new attr.array.constructor(vertices.length * attr.itemSize);
    const copy = new T.BufferAttribute(data, attr.itemSize, attr.normalized);
    for (let i = 0; i < vertices.length; i++) copy.copyAt(i, attr, vertices[i]);
    result.setAttribute(name, copy);
  }
  result.setIndex(kept);
  return result;
}

// Fit the two-bone chain with the bind elbow as the pole. Keep the authored
// wrist roll and segment lengths. This is done on the template, never per frame.
function fitLimb(T, shoulder, elbow, wrist, target, poleOverride) {
  const position = bone => bone.getWorldPosition(new T.Vector3());
  const origin = position(shoulder), joint = position(elbow), tip = position(wrist);
  const orientation = wrist.getWorldQuaternion(new T.Quaternion());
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
    if (clip !== slide && !clip.name.startsWith('Crouch')) continue;
    const channels = clip.tracks.map(track => {
      const [name, key] = track.name.split('.');
      return { target: bone(name)[key], values: track.values, size: track.getValueSize() };
    });
    // Meridian exports one common 24 Hz timeline for the retained tracks.
    for (let i = 0; i < clip.tracks[0].times.length; i++) {
      for (const c of channels) c.target.fromArray(c.values, i * c.size);
      const left = bone('FootL').getWorldPosition(new T.Vector3());
      const right = bone('FootR').getWorldPosition(new T.Vector3());
      if (clip === slide) {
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

function carryPose(T, skeleton) {
  const root = skeleton.getBoneByName('root').clone();
  const bone = name => root.getObjectByName(name);
  fitLimb(T, bone('UpperArmR'), bone('ForearmR'), bone('HandR'), new T.Vector3(-.151, 1.34, .264));
  fitLimb(T, bone('UpperArmL'), bone('ForearmL'), bone('HandL'), new T.Vector3(-.088, 1.347, .458));
  const aim = new T.Group();
  aim.name = 'aim';
  aim.position.set(0, 1.449, .008);
  bone('chest').attach(aim);
  aim.attach(bone('UpperArmR'));
  aim.attach(bone('UpperArmL'));
  // Turn only the lower-body stride toward strafing velocity.
  const gait = new T.Group();
  gait.name = 'gait';
  bone('pelvis').add(gait);
  gait.add(bone('ThighL'), bone('ThighR'));
  return root;
}

function createRig(T, suit, template, rifle, flash) {
  const root = new T.Group(), bones = template.clone();
  const source = suit.source.skeleton;
  const skin = new T.Skeleton(source.bones.map(b => bones.getObjectByName(b.name)), source.boneInverses);
  const body = new T.SkinnedMesh(suit.geometry, suit.palettes[0]);
  body.name = 'body';
  body.bind(skin, suit.source.bindMatrix);
  // Avoid Three's initial per-vertex CPU skinning pass for the bounds.
  body.boundingSphere = new T.Sphere(new T.Vector3(0, .9, 0), 1.25);
  const aim = bones.getObjectByName('aim');
  const gun = rifle.clone(), muzzle = flash.clone(), gait = bones.getObjectByName('gait');
  gun.rotation.y = Math.PI;
  gun.position.set(-.122, -.074, .27);
  muzzle.position.set(0, .046, -.55);
  muzzle.visible = false;
  gun.add(muzzle);
  aim.add(gun);
  root.add(body, bones);
  const mixer = new T.AnimationMixer(bones);
  const actions = {};
  for (const clip of suit.clips) actions[clip.name] = mixer.clipAction(clip);
  return { root, body, mixer, actions, aim, gun, rest: aim.rotation.x, muzzle, gait,
    alive: false, flash: 0, death: Infinity, dip: 0, elapsed: 0, motion: null };
}

const lerp = (a, b, t) => a + (b - a) * t;
const lean = { Idle: 2, Walk: 5, Run: 12, Crouch: 13, CrouchWalk: 15, Slide: -11 };

function pose(rig, p, prev, t, dt, camera, nearGun, farGun) {
  const { root, mixer, actions } = rig;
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
  rig.gun.geometry = distanceSq > (rig.gun.geometry === farGun ? 225 : 256) ? farGun : nearGun;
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

export async function createActorView({ THREE: T, scene, worldGun, signal, camera, fetcher }) {
  signal?.throwIfAborted();
  bindThree(T);
  const url = new URL('../assets/models/hotel-operator.glb', import.meta.url);
  const [{ GLTFLoader }, { mergeGeometries }, response] = await Promise.all([
    import('./vendor/gltf-loader.js'), import('./vendor/buffer-geometry-utils.js'),
    fetchAsset(url, { credentials: 'omit', signal }, fetcher),
  ]);
  if (!response.ok) throw Error(`干员模型加载失败 (${response.status})`);
  const buffer = await response.arrayBuffer();
  signal?.throwIfAborted();
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  const release = createSceneDisposer(gltf);
  try {
    signal?.throwIfAborted();
    const suit = bakeSuit(T, gltf, mergeGeometries);
    const template = carryPose(T, suit.source.skeleton);
    const farGun = distantRifle(T, worldGun.geometry);
    const flash = new T.Mesh(new T.OctahedronGeometry(1),
      new T.MeshBasicMaterial({ color: 0xffe599, blending: T.AdditiveBlending, transparent: true, depthWrite: false }));
    flash.scale.set(.058, .058, .14);
    const shadow = contactDisc(T), placement = new T.Matrix4();
    const actors = new Map();
    let disposed = false;
    function remove(id, rig) {
      actors.delete(id);
      rig.root.removeFromParent();
      rig.mixer.stopAllAction();
      rig.mixer.uncacheRoot(rig.mixer.getRoot());
      rig.body.skeleton.dispose();
    }
    function reset() {
      shadow.removeFromParent();
      for (const [id, rig] of actors) remove(id, rig);
    }
    return {
      actors, reset,
      update(dt, snapshots, viewerId, viewerTeam) {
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
          if (!rig) {
            if (!p.alive) continue;
            rig = createRig(T, suit, template, worldGun, flash);
            rig.team = p.team;
            actors.set(p.id, rig);
            scene.add(rig.root);
          }
          rig.body.material = suit.palettes[teamPalette(p.team, viewerTeam)];
          const prev = a.byId.get(p.id);
          const continuous = prev?.connected && prev.alive === p.alive && prev.team === p.team && prev.deaths === p.deaths;
          pose(rig, p, continuous ? prev : p, t, dt, camera, worldGun.geometry, farGun);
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
        if (rig?.alive) rig.flash = .115;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        reset();
        for (const item of [suit.geometry, ...suit.palettes, farGun, flash.geometry,
          flash.material, shadow, shadow.geometry, shadow.material.map, shadow.material]) item.dispose();
        release();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
