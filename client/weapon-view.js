import { releaseLostContext } from './scene-disposer.js';
import { configureTrainingGrip } from './first-person-grip.js';
import { carbineSockets } from './carbine-model.js';
import { compactRig } from './compact-model.js';
import { compactReload, configureCompactGrip, installCompactMotion, updateCompactMotion } from './compact-view.js';
import { m200ScopeState } from './m200-profile.js';
import { createM200Bolt } from './m200-view.js';
import { MELEE_TIMING } from './session-timing.js';
import { balance } from './weapon-balance.js';
import { WEAPON_BY_ID } from './weapon-catalog.js';
import { standalonePreset } from './weapon-presets.js';
import { weaponRig } from './weapon-sockets.js';
import { fetchAsset } from './packed-assets.js';
import { hydrateGrips } from './startup-geometry.js';
import { bindThree } from './three-runtime.js';
import { createViewArms } from './view-arms.js';

// The baked pack supplies finger flexion and wrist orientation. Use the base
// rifle pose only as a starting point. The selected weapon and magazine still
// drive every contact, sight line and muzzle position via their own profiles.
function poseSource(id, { build, kickScale = 1, flashScale = 1 }) {
  const weapon = WEAPON_BY_ID[id];
  const kind = weapon.model?.shell ?? id;
  const base = {
    kind, name: id, build: standalonePreset(kind).build, flashScale,
    kick: kickScale * (id === 'rpk' ? 1 : balance[id].stats.kick / balance.ar.stats.kick),
  };
  const compact = compactRig(id, build);
  if (compact) {
    const { aim, muzzle, sight } = compact;
    return { ...base, compact: true, aim, muzzle, sight };
  }
  if (weapon?.model?.key === 'carbine') {
    return { ...base, name: 'carbine', ...carbineSockets(build) };
  }
  const scoped = weapon?.model?.action === 'm200';
  if (!scoped && weapon?.model?.action !== 'rifle') throw Error('没有匹配武器的握持动作 ' + id);
  const rig = weaponRig(weapon);
  const sight = rig.sights[build.optic];
  return {
    ...base, build: scoped ? rig.shellBuild : base.build, sight, scope: scoped ? sight : null,
    aim: [-sight.line[0], -sight.line[1], -sight.line[2] - sight.adsDist],
    muzzle: [0, rig.muzzleY, rig.muzzleEnds[build.muzzle]],
  };
}

// The scene owns the shared weapon and the decoded arms. Only this layer
// needs the pose library and a private material for the moving parts.
export async function createWeaponView({ THREE: T, weaponModel, id = weaponModel?.id, signal, fetcher, grips, ...options }) {
  signal?.throwIfAborted();
  if (!weaponModel || weaponModel.id !== id) throw Error('没有对应的第一人称模型 ' + id);
  const preset = standalonePreset(id, weaponModel.build);
  const source = poseSource(id, preset);
  bindThree(T);
  if (grips === undefined) {
    const url = new URL('../assets/grips.json', import.meta.url);
    const response = await fetchAsset(url, { credentials: 'omit', signal }, fetcher);
    if (!response.ok) throw Error(`握持动作加载失败 (${response.status})`);
    grips = (await response.json()).grips;
    signal?.throwIfAborted();
  }
  const template = weaponModel.mesh;
  const gun = { build: source.build, hip: { pos: new T.Vector3(), rot: new T.Euler() } };
  const required = source.compact ? ['fire', 'trigger', 'press']
    : ['support', 'fire', 'trigger', 'press', 'mag', 'magRel', 'magPush', 'thumbSel'];
  if (!hydrateGrips(source.kind, gun, grips, () => new T.Vector3(), () => new T.Quaternion()) ||
      !required.every(key => gun.grips[key]))
    throw Error('没有匹配武器的握持动作 ' + id);
  let model, flash, aperture;
  function release() {
    gun.arms?.dispose();
    model?.material.dispose();
    flash?.material.dispose();
    flash?.geometry.dispose();
    aperture?.material.dispose();
    aperture?.geometry.dispose();
  }
  try {
    gun.build = preset.build;
    gun.arms = createViewArms(T, options.arms);
    if (source.compact) configureCompactGrip(T, gun, id);
    configureTrainingGrip(gun, id);
    model = new T.Mesh(template.geometry, template.material.clone());
    flash = muzzleFlash(T, source.muzzle);
    flash.scale.setScalar(source.flashScale);
    // Open sights have an actual window. Only mask the glass and inner
    // barrel of a tube, leaving its ocular ring and the HUD reticle intact.
    const { sight, scope } = source;
    if (scope || (sight?.portalR && !sight.openFrame)) {
      aperture = new T.Mesh(new T.CircleGeometry(1, 64), new T.MeshBasicMaterial({ colorWrite: false }));
      aperture.name = scope ? 'm200-aperture' : 'optic-aperture';
      aperture.position.set(sight.line[0], sight.line[1], scope ? scope.lensZ : sight.portalZ);
      aperture.renderOrder = -1;
    }
    return createWeaponRig({ THREE: T, ...options, gun, source, model, template, flash, aperture, release });
  } catch (error) {
    release();
    throw error;
  }
}

function newPose(T) {
  return { pos: new T.Vector3(), quat: new T.Quaternion(), pose: new Float32Array(22) };
}

function mixPose(out, from, to, t) {
  out.pos.lerpVectors(from.pos, to.pos, t);
  out.quat.slerpQuaternions(from.quat, to.quat, t);
  for (let i = 0; i < out.pose.length; i++) out.pose[i] = from.pose[i] + (to.pose[i] - from.pose[i]) * t;
}

// Leave a vertical handle along its axis before turning towards the well.
// The reverse path seats the hand from below, including after a palm strike.
function mixSupport(left, support, target, grasp) {
  const vertical = support.nk > 1;
  const slide = vertical ? Math.min(1, grasp / .28) : 0;
  const turn = vertical ? Math.max(0, (grasp - .28) / .72) : grasp;
  const transfer = vertical ? turn * turn * (3 - 2 * turn) : turn;
  mixPose(left, support, target, transfer);
  if (vertical) left.pos.addScaledVector(support.n, -.118 * slide * slide * (3 - 2 * slide) * (1 - transfer));
  return Math.sin(Math.PI * transfer);
}

function muzzleFlash(T, position) {
  const material = new T.ShaderMaterial({
    depthWrite: false, transparent: true, blending: T.AdditiveBlending,
    vertexShader: `
      varying vec2 p;
      void main() {
        p = uv * 2. - 1.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 p;
      void main() {
        float a = atan(p.y,p.x);
        float d = length(p);
        float rays = pow(abs(sin(3.*a)), 9.) * pow(1.-min(1.,d),1.7);
        float intensity = exp(-7.*d)+.74*rays;
        gl_FragColor = vec4(vec3(2.,1.05,.32)*intensity,1.);
      }`,
  });
  const flash = new T.Mesh(new T.PlaneGeometry(.17, .17), material);
  flash.position.fromArray(position);
  flash.visible = false;
  return flash;
}

// The baked carbine pose curls the index finger around a much closer trigger.
// Seat the whole hand once, then flex only that finger for the 3 mm pull.
// The ACR, SCAR and Mk 14 share the same trigger profile in the source GLBs.
function fitTrigger(id, grips) {
  if (id === 'carbine') return;
  const poses = ['fire', 'trigger', 'press', 'magRel'];
  if (id === 'm200') {
    for (const name of poses) grips[name].pose.set([28, 0, 74, 45, 23, -2, 63, 53, 8, -4, 39, 44], 4);
    grips.trigger.pose.set([10, 14, 25, 29]);
    grips.press.pose.set([7, 14, 31, 32]);
    return;
  }
  if (id === 'rpk') {
    for (const name of poses) grips[name].pos.z -= .01;
    grips.trigger.pose.set([16, 11, 15, 13]);
    grips.press.pose.set([13, 11, 22, 21]);
    return;
  }
  const vector = id === 'vector';
  // The Vector's shorter grip takes the baked curl. Wrap the remaining
  // fingers a little further around the three longer grips.
  const wrap = [50, 5, 82, 20, 36, -4, 87, 27, 18, -1, 63, 45];
  for (const name of poses) {
    const { pos: wrist, pose } = grips[name];
    wrist.set(wrist.x, vector ? -.009 : -.020, vector ? .198 : .191);
    if (!vector) pose.set(wrap, 4);
  }
  grips.trigger.pose.set([17, 20, 13, 15]);
  grips.press.pose.set([12, 20, 21, 22]);
}

function straightReload(T, id, gun) {
  const { smoothstep } = T.MathUtils;
  const carbine = id === 'carbine', vector = id === 'vector';
  const { support, mag } = gun.grips;
  const wide = gun.build.magazine === 'acr45';
  // Leave room for the flared, 46 mm wide lower body of the ACR 45.
  if (wide) mag.pose.set([80, 0, 11, 9, 82, -1, 10, 9, 84, -3, 11, 4], 4);
  // The Vector's magazine well angles back 0.28 rad. Draw along its axis
  // before tucking the magazine in. The ACR and SCAR draw straight down.
  const travel = vector ? .31 : carbine ? .28 : .35;
  const down = vector ? travel * Math.cos(.28) : travel;
  const back = vector ? travel * Math.sin(.28) : 0;
  function update(p, left, grasp, motion) {
    const removed = smoothstep(p, .26, .45) * (1 - smoothstep(p, .49, .72));
    const side = smoothstep(removed, .22, 1);
    motion.set(-side * (carbine ? .068 : .035), -removed * down,
      removed * back + side * (carbine ? .045 : .104), motion.w);
    const arc = mixSupport(left, support, mag, grasp);
    left.pos.x -= (wide ? .077 : vector ? .075 : .06) * arc;
    left.pos.add(motion);
  }
  return carbine ? { depth: .024, pitch: .12, roll: .62, update }
    : { depth: .09, pitch: .07, roll: .72, update };
}

// RPK and Mk 14 magazines rock around their front lug before the hand lowers them.
// The shader and hand skeleton apply exactly the same rigid transform, without
// splitting the weapon into more draws or editing the third-person template.
function rockingReload(T, id, gun) {
  const drum = gun.build.magazine === 'rpk75';
  const mk14 = id === 'mk14';
  const axis = new T.Vector3(1, 0, 0);
  const pivot = mk14 ? new T.Vector3(0, -.024, -.138) : new T.Vector3(0, -.012, -.1);
  const angle = mk14 ? .19 : drum ? .215 : .285;
  const rotation = new T.Quaternion(), offset = new T.Vector3();
  const tilt = new T.Vector2(1, 0);
  function update(p, left, grasp, motion) {
    const reach = mixSupport(left, gun.grips.support, gun.grips.mag, grasp);
    if (p <= 0 || p >= 1) {
      tilt.set(1, 0);
      motion.set(0, 0, 0, motion.w);
      return;
    }
    const { smoothstep } = T.MathUtils;
    const swing = smoothstep(p, .255, .36) * (1 - smoothstep(p, .61, .72));
    const lower = smoothstep(p, .31, .465) * (1 - smoothstep(p, .5, .66));
    rotation.setFromAxisAngle(axis, swing * angle);
    tilt.set(1 - 2 * rotation.x ** 2, 2 * rotation.x * rotation.w);
    offset.copy(pivot).applyQuaternion(rotation).negate().add(pivot);
    // Clear the magwell first, then pull the empty mag below the frame.
    const tuck = smoothstep(lower, .33, 1);
    motion.x = tuck * (drum ? .026 : 0);
    motion.y = offset.y - lower * (drum ? .31 : .32);
    motion.z = offset.z + tuck * (drum ? .162 : .149);
    // Pass outside the drum on approach and cradle it from underneath.
    left.pos.x -= reach * (drum ? .145 : .07);
    left.pos.y -= reach * (drum ? .092 : .02);
    left.pos.applyQuaternion(rotation).add(motion);
    left.quat.premultiply(rotation);
  }
  // Keep the Mk 14's high cheek rest to the right of the camera.
  return { depth: mk14 ? .018 : .122, pitch: .045, roll: .84, tilt, update };
}

// After insertion, turn the palm underneath the actual floorplate
// (including any pull loop) before returning to the fore-end.
function seatMagazine(smoothstep, left, { support, mag, magPush }, p) {
  if (p <= .82) {
    const seat = smoothstep(p, .72, .82);
    mixPose(left, mag, magPush, seat);
    left.pos.x -= .046 * Math.sin(Math.PI * seat);
    left.pos.y -= .055 * Math.sin(Math.PI * seat);
    return;
  }
  const arc = mixSupport(left, support, magPush, 1 - smoothstep(p, .82, .97));
  left.pos.x -= .087 * arc;
}

function m200Reload(T, gun) {
  const { smoothstep } = T.MathUtils;
  const { support, mag } = gun.grips;
  mag.pose.set([80, 0, 11, 9, 82, -1, 10, 9, 84, -3, 11, 4], 4);
  function update(p, left, grasp, motion) {
    const lower = smoothstep(p, .26, .45) * (1 - smoothstep(p, .51, .72));
    const tuck = smoothstep(lower, .2, 1);
    motion.set(-.03 * tuck, -.36 * lower, .12 * tuck, motion.w);
    mixPose(left, support, mag, grasp);
    left.pos.x -= .08 * Math.sin(Math.PI * grasp);
    left.pos.add(motion);
  }
  // The long stock clears the eye when the rifle comes off the shoulder.
  return { depth: .133, pitch: .065, roll: .84, update };
}

// The gloved hand opens to clear the stock, then follows the knob centre
// along the same arc as the batched bolt, including its 75 mm slide.
const closed = [39, 1, 68, 28, 47, 0, 74, 28, 55, -1, 70, 32, 61, -3, 66, 36, 28, 24, -85, 29, 18, 5];
function graspBolt(right, { x: cos, y: sin, z: slide }, hand) {
  const reach = 4 * hand * (1 - hand);
  right.pos.x += .051 * hand + .052 * reach + .05391 * (cos - 1) + .0535 * sin;
  right.pos.y += .044 * hand + .05391 * sin + .0535 * (1 - cos);
  right.pos.z += .038 * hand + slide;
  for (let i = 0; i < closed.length; i++) {
    const relax = i < 16 && i % 4 !== 1 ? .52 : 0;
    right.pose[i] += (closed[i] - right.pose[i]) * hand;
    right.pose[i] *= 1 - reach * relax;
  }
}

function animateParts(material, original, motion, tilt, bolt) {
  const base = bolt ? material : original;
  const key = base.customProgramCacheKey();
  const prepare = base.onBeforeCompile.bind(base);
  material.customProgramCacheKey = () => key + (tilt ? ':view-rock' : ':view');
  material.onBeforeCompile = (shader, renderer) => {
    prepare(shader, renderer);
    shader.uniforms.motion = { value: motion };
    if (tilt) {
      shader.uniforms.magTilt = { value: tilt };
      shader.vertexShader = `uniform vec2 magTilt;
        vec2 tiltMagazine(vec2 p, float weight) {
          return p + weight * ((magTilt.x - 1.) * p + magTilt.y * vec2(-p.y, p.x));
        }
      ` + shader.vertexShader
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal.yz = tiltMagazine(objectNormal.yz, movingPart.x);');
    }
    shader.vertexShader = (bolt ? '' : 'attribute vec2 movingPart; ') + 'uniform vec4 motion;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `
        vec3 transformed = position;
        ${tilt ? 'transformed.yz = tiltMagazine(transformed.yz, movingPart.x);' : ''}
        transformed += motion.xyz * movingPart.x;
        transformed.z += motion.w * movingPart.y;`);
  };
}

// Camera-space offsets in metres and radians. Apply them to the whole rig
// before the elbow solver, keeping the authored local wrist sockets intact.
function offsetRig({ position, rotation }, weight, x, y, z, pitch, yaw, roll) {
  position.x += x * weight;
  position.y += y * weight;
  position.z += z * weight;
  rotation.set(rotation.x + pitch * weight, rotation.y + yaw * weight, rotation.z + roll * weight);
}

// All sockets and clips are weapon-local. The GLB template stays at its
// authored origin so world actors can share its buffers and textures.
function createWeaponRig({ THREE: T, renderer, camera, scene, gun, source, model, template, flash, aperture, release }) {
  const { hip, arms: rig } = gun;
  const compact = source.compact && installCompactMotion(T, model.material, template.material);
  const pump = source.name === 'shotgun';
  const pistol = source.name === 'pistol';
  const motion = compact ? compact.motion : new T.Vector4(0, 0, 0, 0);
  if (!compact) fitTrigger(source.name, gun.grips);
  const bolt = source.scope && createM200Bolt(T, model.material, template.material);
  const magazine = compact ? compactReload(source.name, gun.grips, mixPose, mixSupport)
    : bolt ? m200Reload(T, gun) : source.name === 'rpk' || source.name === 'mk14'
    ? rockingReload(T, source.name, gun) : straightReload(T, source.name, gun);
  const seat = !compact && (bolt || gun.build.magazine === 'ext' || gun.build.magazine.endsWith('fast'));
  const runDrop = bolt ? .048 : .033, runPitch = bolt ? .135 : .23;
  model.name = source.name;
  if (!compact) animateParts(model.material, template.material, motion, magazine.tilt, bolt);
  const { support, fire, trigger: ready, press, magRel } = gun.grips;
  rig.rest = { L: support, R: fire };
  rig.clip = { L: newPose(T), R: newPose(T) };
  const { L, R } = rig.clip;
  const extended = newPose(T);
  extended.pose.set([10, -6, 15, 7, 12, -1, 19, 9, 16, 3, 23, 11, 23, 7, 29, 16, 15, 20, -26, 8, 11, 2]);
  const palm = new T.Quaternion().setFromEuler(new T.Euler(-1.54, -.42, -1.84, 'ZYX'));
  const layer = new T.Scene();
  const eye = new T.PerspectiveCamera(56, camera.aspect, .012, 2);
  const key = new T.DirectionalLight(0xfff0d8, 2.3);
  const rim = new T.DirectionalLight(0xddefff, 1.6);
  key.position.set(-2, 4, 2);
  rim.position.set(2, 1, -3);
  const root = new T.Group();
  root.add(model, rig.L.mesh, rig.R.mesh, flash);
  if (aperture) root.add(aperture);
  layer.add(root, key, rim, new T.HemisphereLight(0xf2f8ff, 0xecceb1, 1.45));
  const { lerp, smoothstep } = T.MathUtils;
  let disposed = false, alive = true, shotAge = Infinity;
  let clock = 0, stride = 0, running = 0, walking = 0, sliding = 0, loading = 0;

  function update(dt, state = {}) {
    if (disposed) return;
    alive = state.alive !== false;
    if (!alive) {
      shotAge = Infinity;
      running = walking = sliding = loading = 0;
      return;
    }
    const { ads = 0, move = 0, melee = 0 } = state;
    // Sample the host's clock directly. The hands stay on the weapon as
    // the fore-end sweeps across, hits, then drops on the follow-through.
    let wind = 0, strike = 0, follow = 0;
    if (melee > 0 && melee < 1) {
      const t = melee * MELEE_TIMING.duration;
      const hit = smoothstep(t, .09, MELEE_TIMING.contact);
      const rebound = smoothstep(t, MELEE_TIMING.contact, .25);
      wind = smoothstep(t, 0, .09) - hit;
      strike = hit - rebound;
      follow = rebound - smoothstep(t, .25, MELEE_TIMING.duration);
      // The strike interrupts a previous pump, bolt cycle or shell insert.
      shotAge = Infinity;
      loading = 0;
    }
    const swing = wind + strike + follow;
    const reloading = state.reloading && !swing;
    const p = reloading ? state.reloadProgress ?? 0 : 0;
    const grenade = swing ? 0 : state.grenade ?? 0;
    const draw = smoothstep((state.draw ?? 0) ** 2, 0, 1) * (1 - swing);
    // Shell progress wraps every .4 s. Keep the loading gate facing the
    // player between rounds and shoulder the M12 once at the end.
    if (pump) {
      loading = reloading ? Math.min(1, Math.max(loading + dt / .12, p / .3))
        : shotAge < .12 ? 0 : Math.max(0, loading - dt / .12);
      if (reloading && shotAge >= .095) shotAge = Infinity;
    }
    const reload = pump ? smoothstep(loading, 0, 1) : smoothstep(p, 0, .2) * (1 - smoothstep(p, .75, 1));
    const aim = ads * (1 - reload) * (1 - grenade) * (1 - draw) * (1 - swing);
    // Settle onto the optical axis just before the eye reaches the lens.
    const align = bolt ? lerp(aim, 1, smoothstep(aim, .24, .8))
      : source.sight?.reticle ? lerp(aim, 1, smoothstep(aim, .6, .9)) : aim;
    if (bolt && !swing) shotAge = reloading ? Infinity : state.shotAge ?? shotAge;
    const hand = bolt ? bolt.update(shotAge) : 0;
    const cycle = hand * (1 - align);
    clock += dt;
    walking = lerp(walking, move, 1 - Math.exp(-12 * dt));
    running = lerp(running, state.sprint ? 1 : 0, 1 - Math.exp(-13 * dt));
    // Coast through the slide without footfalls. Blend out completely at
    // the sight line and yield to the authored magazine and bolt actions.
    sliding = state.slide ? Math.min(1, sliding + dt / .14) : Math.max(0, sliding - dt / .19);
    const glide = smoothstep(sliding, 0, 1);
    const footfalls = (1 - glide) * (1 - swing);
    const step = walking * footfalls;
    stride += dt * (8 + 4 * running) * step;
    const run = running * footfalls * (1 - align) * (1 - reload);
    const slide = glide * (1 - swing) * (1 - align) * (1 - reload) * (1 - cycle) * (1 - draw) * (1 - grenade);
    const sway = (.004 + .006 * run) * step * (1 - align);
    const breathe = .0012 * Math.sin(2.65 * clock) * (1 - align);
    const kick = shotAge >= 1 ? 0 : source.kick * (bolt
      ? Math.exp(-15 * shotAge) * Math.cos(17 * shotAge) * (1 - .8 * align)
      : Math.exp(-21 * shotAge) * Math.cos(22 * shotAge));
    const pull = compact ? updateCompactMotion(compact, source.name, shotAge, p) : 1 - smoothstep(shotAge, .025, .095);
    flash.visible = shotAge < .034;
    shotAge += dt;
    root.position.set(
      lerp(hip.pos.x, source.aim[0], align) + sway * Math.sin(stride) + .037 * reload + .08 * grenade - .065 * cycle + .06 * draw,
      lerp(hip.pos.y, source.aim[1], align) + sway * Math.cos(stride * 2) + breathe - runDrop * run + .047 * reload - .24 * grenade - .29 * draw,
      lerp(hip.pos.z, source.aim[2], aim) + kick * .015 - magazine.depth * reload - .116 * cycle);
    root.rotation.set(
      hip.rot.x * (1 - align) + kick * (.046 - .033 * aim) - runPitch * run + magazine.pitch * reload - .35 * grenade + .035 * cycle - .54 * draw,
      hip.rot.y * (1 - align) + .32 * run + (magazine.yaw ?? -.08) * reload - .047 * cycle + .09 * draw,
      hip.rot.z * (1 - align) - .34 * run - magazine.roll * reload + sway * Math.sin(stride) - .4 * grenade + .118 * cycle - .28 * draw);
    if (slide) offsetRig(root, slide, .014, -.026, -.016, -.032, .055, -.26);
    if (wind) offsetRig(root, wind * (1 - align), .068, -.03, .016, -.095, .21, -.34);
    if (strike) {
      // Without a stock, lead with the joined fists and extend farther.
      if (pistol) offsetRig(root, strike, -.12, -.016, -.18, -.035, .55, -.8);
      else offsetRig(root, strike, -.05, .005, -.126, -.035, .94, -.8);
    }
    if (follow) offsetRig(root, follow * (1 - align), pistol ? -.05 : .02, -.05, -.075, -.19, pistol ? .5 : .86, -.74);

    // Clear the handguard before reaching across to grasp the magazine.
    // Release and insertion follow the same local displacement as the hand.
    const grasp = smoothstep(p, .035, .24) * (1 - smoothstep(p, .72, .95));
    if (!compact) motion.w = pull * .003;
    magazine.update(p, L, grasp, motion, reload, compact && compact.action.value);
    if (seat && p > .72) seatMagazine(smoothstep, L, gun.grips, p);
    if (grenade > 0) {
      // The server already released the projectile. Let the support hand
      // follow through independently of the rifle as it drops away.
      extended.quat.copy(root.quaternion).invert();
      extended.pos.set(-.11, -.08, -.44).sub(root.position).applyQuaternion(extended.quat);
      extended.quat.multiply(palm);
      mixPose(L, L, extended, grenade);
    }
    mixPose(R, fire, ready, Math.max(aim, pull));
    mixPose(R, R, press, pull);
    if (magRel) mixPose(R, R, magRel, smoothstep(p, .1, .23) * (1 - smoothstep(p, .28, .45)));
    if (hand) graspBolt(R, bolt.motion, hand);
    root.updateMatrix();
    if (source.scope) {
      const scope = m200ScopeState(aim);
      // At full zoom the HUD owns the sight. Keep an empty pass so a host
      // borrowing this layer cannot mistake it for an unavailable weapon.
      layer.visible = !scope.hideRig;
      aperture.visible = scope.portalActive && layer.visible;
      // Punch out only the glass. Magnify the private view camera to bring
      // the intact ocular ring out to the HUD rim as it takes over.
      const { lensR, lensZ } = source.scope;
      aperture.scale.setScalar(lensR * (1 - scope.veilOpacity) / .94);
      const distance = -root.position.z - lensZ;
      const fill = distance * Math.tan(T.MathUtils.degToRad(eye.fov / 2)) / lensR;
      const zoom = lerp(1, fill, scope.scopeBlend);
      if (eye.zoom !== zoom) {
        eye.zoom = zoom;
        eye.updateProjectionMatrix();
      }
    } else if (aperture) {
      const open = smoothstep(aim, .35, .86);
      aperture.visible = open > 0;
      aperture.scale.setScalar(open * source.sight.portalR);
    }
    rig.update(root.matrix);
  }
  update(0);

  const pass = { scene: layer, camera: eye };
  function preparePass() {
    if (disposed || !alive) return null;
    if (eye.aspect !== camera.aspect) {
      eye.aspect = camera.aspect;
      eye.updateProjectionMatrix();
    }
    layer.environment = scene.environment;
    return pass;
  }

  return {
    update, preparePass,
    contextLost() { if (!disposed) releaseLostContext(layer); },
    fire() {
      if (!alive || disposed) return;
      shotAge = 0;
      flash.rotation.z += 1.79;
    },
    render() {
      if (!preparePass() || !layer.visible) return;
      const autoClear = renderer.autoClear;
      try {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(layer, eye);
      } finally {
        renderer.autoClear = autoClear;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      layer.environment = null;
      release();
    },
  };
}
