import { MELEE_TIMING } from './session-timing.js';
import { releaseLostContext } from './scene-disposer.js';
import { mountStandaloneScene } from './maps/standalone.js';
import { mapCamera } from './maps/map-registry.js';
import { advanceScope, boltCycle, scopedFov, scopeZoom } from './m200-profile.js';
import { standalonePreset } from './weapon-presets.js';
import { createGunsmithPreview } from './gunsmith-preview.js';
import { createCombatRigs } from './combat-rigs.js';
import { createTrainingFx } from './training-fx.js';
import { createStandaloneGlass } from './standalone-glass.js';

// A camera-only vertical offset keeps the reticle parallel to the shot ray.
// Aiming and firing leave the stair motion continuous, even at steep pitch.
export function positionTrainingCamera(camera, { me, stepOff = 0 }) {
  camera.position.set(me.x, me.alive ? me.eyeY + stepOff : me.y + .82, me.z);
  camera.rotation.set(me.pitch, me.yaw, me.alive ? 0 : -.12, 'YXZ');
}

// One surface per tab, one map at a time, one set of shared actor and weapon
// resources across rounds. A reset drops only transient rigs and effects.
export function createTrainingScene({ THREE, surface, policy, audio, signal, onProgress, weaponCamo, viewFov, modeView, teamActors, networked = false }) {
  const { gfx } = surface;
  const { renderer, camera, scene } = gfx;
  let world, mapId, kit, weapon, actors, glass, fx, aimRate;
  const motion = { aim: 0, speed: 0, zoom: 1 };
  let inspection, turntable, opening, held, disposed = false;
  let hiddenBody = null, watching = null;
  const observed = {};
  let preset, scopeProgress = 0, previousAge = Infinity;
  const handPose = {};
  let aim = 0, grenadeTime = 0, life = -1, frames = 0, shadowTime = 0, lost = false;
  const shadowRate = { low: 10, medium: 15, high: 20, ultra: 30 };
  function configure() {
    surface.configure();
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    surface.resize();
  }
  configure();

  async function models(id, build, partner) {
    if (disposed) throw new DOMException('训练场景已释放', 'AbortError');
    if (!kit) {
      opening ??= createCombatRigs({ THREE, renderer, scene, camera, policy, signal, weaponCamo, teamActors, networked });
      try { kit = await opening; }
      finally { opening = null; }
      if (signal.aborted || disposed) {
        kit.dispose();
        throw signal.reason ?? new DOMException('训练场景已释放', 'AbortError');
      }
      actors = kit.actors;
    }
    const selected = await kit.select(id, build, partner);
    if (!selected || disposed) return;
    // A newer snapshot may already have drawn the other hand while a
    // primary decoded. The current snapshot always owns the active slot.
    useRig(networked ? held ?? id : id);
  }
  function useRig(id) {
    kit?.activate(id);
    weapon = kit?.weapon;
    // An authoritative loadout may arrive after its first snapshot. Hide
    // both the previous gun and its optic until the matching rig exists.
    preset = weapon ? standalonePreset(id, kit.model.build) : undefined;
    // Preserve the KR-7 curve and reach the HUD's .985 ADS threshold at
    // the configured aim time, including a slower RPK drum transition.
    aimRate = preset ? -Math.log(.015) / preset.adsTime : 0;
  }
  function restoreBody() {
    if (hiddenBody) hiddenBody.visible = true;
    hiddenBody = watching = null;
  }
  function follow(state, target) {
    const { me, snapshots } = state;
    if (!target || !snapshots || me.alive || state.phase !== 'live') return;
    const body = actors?.spectatorBody(target.id, me.team);
    if (!body?.visible) return;
    const { a, b, t } = snapshots;
    const player = b.byId.get(target.id), viewer = b.byId.get(me.id);
    if (!player?.alive || !player.connected || player.team !== me.team ||
        (viewer && (viewer.team !== me.team || viewer.alive))) return;
    // The actor pose already interpolated position and wrapped yaw. Pitch
    // is the raw eye angle, independent of recoil or a reload dip.
    const previous = a.byId.get(player.id);
    const continuous = previous?.connected && previous.alive && previous.deaths === player.deaths && previous.team === player.team;
    const pitch = continuous ? previous.pitch + (player.pitch - previous.pitch) * t : player.pitch;
    const yaw = body.rotation.y - Math.PI;
    const { x, y, z } = body.position;
    const eyeY = y + (player.sliding ? .78 : player.crouch ? 1.03 : 1.62);
    camera.position.set(x, eyeY, z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    body.visible = false;
    hiddenBody = body;
    watching = Object.assign(observed, player, { x, y, z, eyeY, yaw, pitch });
  }
  async function loadWorld(map) {
    if (mapId === map.id) return;
    world?.dispose();
    world = mapId = null;
    const next = await mountStandaloneScene({ THREE, gfx, mapData: { ...map, mapId: map.id },
      policy, signal, onProgress, staticShadows: false });
    if (signal.aborted) { next.dispose(); signal.throwIfAborted(); }
    world = next;
    mapId = map.id;
  }
  async function load(map) {
    await Promise.all([loadWorld(map), modeView?.load?.({ ...map, mapId: map.id })]);
  }
  function project(fov) {
    if (Math.abs(camera.fov - fov) < .001) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  function draw(dt = 0, play = false) {
    if (!world || lost || signal.aborted) return;
    if (inspection && !play) {
      turntable ??= createGunsmithPreview(THREE, renderer);
      turntable.render(kit.model, inspection);
      return;
    }
    renderer.info.reset();
    shadowTime += dt;
    if (!dt || shadowTime >= 1 / shadowRate[gfx.quality]) {
      renderer.shadowMap.needsUpdate = true;
      shadowTime = 0;
    }
    world.frame(dt);
    renderer.render(scene, camera);
    if (play) weapon?.render();
    if (play) surface.filters?.draw(dt, aim);
    frames++;
  }
  function prepare(map, { mapData, world: collisionWorld }) {
    const [x, y, z, yaw, pitch, fov] = mapCamera(map, mapData.spawns);
    camera.position.set(x, y, z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    project(fov);
    glass = createStandaloneGlass({ THREE, scene, defs: mapData.glass });
    fx = createTrainingFx({ THREE, gfx, world: collisionWorld, audio });
    modeView?.prepare?.(collisionWorld);
    draw();
  }
  function event(e, me, state) {
    glass?.event(e);
    modeView?.event?.(e, me, state);
    if (e.type === 'shot') {
      if (e.local) {
        grenadeTime = 0;
        if (!networked || (e.weapon ?? me?.weapon) === preset?.weapon) weapon?.fire();
      } else actors?.fire(e.id, e.weapon);
    }
    if (e.type === 'grenade-stock') grenadeTime = .45;
    if (e.type === 'melee' && e.local) grenadeTime = 0;
    fx?.event(e, me, preset, state);
  }
  function update(dt, state, input) {
    const { me, snapshots, ads, shotAge, reloadQueued } = state;
    const switched = (networked ? held : preset?.weapon) !== me.weapon;
    held = me.weapon;
    if (switched && preset?.weapon !== held) useRig(held);
    if (switched || life !== me.life) {
      life = me.life;
      aim = scopeProgress = grenadeTime = 0;
      previousAge = Infinity;
      renderer.shadowMap.needsUpdate = true;
    }
    const speed = Math.min(1, Math.hypot(me.vx, me.vz) / 5);
    const striking = state.meleeTime > 0;
    const acting = striking || grenadeTime > 0;
    const aiming = !!weapon && ads && !state.draw && me.alive && !me.reloading && !acting;
    if (!preset || (networked && !me.alive)) {
      aim = scopeProgress = 0;
      motion.zoom = 1;
    } else if (preset.boltAction) {
      scopeProgress = me.alive ? advanceScope(scopeProgress, dt, preset.adsTime, aiming && !reloadQueued, shotAge) : 0;
      aim = THREE.MathUtils.smoothstep(scopeProgress, 0, 1);
      motion.zoom = scopeZoom(preset.zoom, aim);
      if (Number.isFinite(shotAge)) {
        if (previousAge < boltCycle.eject && shotAge >= boltCycle.eject) audio.play('click', .56, .67);
        if (previousAge < boltCycle.close && shotAge >= boltCycle.close) audio.play('click', .46, .96);
      }
      previousAge = shotAge;
    } else {
      aim = THREE.MathUtils.damp(aim, aiming ? 1 : 0, aimRate, dt);
      // Preserve the iron-sight field of view and add the selected
      // optic's angular magnification as the weapon reaches the eye.
      const scale = preset.magnification;
      const base = viewFov?.(camera.aspect) ?? 70;
      const fov = base * (1 - 24 / 70 * aim);
      motion.zoom = scale === 1 ? 1 : Math.tan(base * Math.PI / 360) /
        Math.tan(fov * Math.PI / 360) * (1 + (scale - 1) * aim);
    }
    const base = viewFov?.(camera.aspect) ?? 70;
    project(preset?.boltAction || preset?.magnification > 1 ? scopedFov(base, motion.zoom) : base * (1 - 24 / 70 * aim));
    // Restore before posing. A teammate may die this frame and the fall
    // animation must retain control of visibility after it leaves the eye.
    restoreBody();
    const target = networked && modeView?.spectator?.(state);
    if (!target) positionTrainingCamera(camera, state);
    actors?.update(dt, modeView?.actorFrame?.(state) ?? snapshots, me.id, me.team, networked ? state : undefined);
    if (target) {
      follow(state, target);
      if (!watching) positionTrainingCamera(camera, state);
    }
    handPose.alive = me.alive;
    handPose.ads = aim;
    handPose.draw = state.draw;
    handPose.shotAge = preset?.boltAction ? shotAge : undefined;
    handPose.move = speed;
    const stance = state.classic?.stance;
    handPose.slide = !!me.sliding || stance === 'dive' || stance === 'bellyslide';
    handPose.sprint = input.sprint && !input.fire && !handPose.slide && !aiming && !acting && speed > .8;
    handPose.reloading = me.reloading;
    handPose.reloadProgress = me.reloadProgress;
    handPose.grenade = striking ? 0 : Math.sin(Math.PI * grenadeTime / .45);
    handPose.melee = striking ? 1 - state.meleeTime / MELEE_TIMING.duration : 0;
    weapon?.update(dt, handPose);
    grenadeTime = Math.max(0, grenadeTime - dt);
    fx.update(dt, me, speed, preset?.laser && aim < .75 && !state.draw && !me.reloading && !acting, state);
    modeView?.update(dt, state, input, !!watching);
    draw(dt, true);
    motion.aim = aim;
    motion.optic = preset?.build.optic;
    motion.reticle = preset?.reticle;
    motion.speed = speed;
    return motion;
  }
  function reset() {
    restoreBody();
    held = undefined;
    modeView?.reset();
    actors?.reset();
    weapon?.update(0, { alive: false });
    glass?.dispose();
    fx?.dispose();
    glass = fx = null;
    motion.zoom = 1;
    life = -1;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      reset();
      modeView?.dispose();
      turntable?.clear();
      kit?.dispose();
    } finally {
      try { world?.dispose(); }
      finally { surface.dispose(); }
    }
  }
  return {
    load, models, prepare, update, event, reset, dispose,
    setActorGear(gear) { if (networked) actors?.setGear(gear); },
    inspect(view) {
      inspection = view;
      if (!view) turntable?.clear();
      draw();
    },
    get watching() { return watching; },
    get zoom() { return preset?.boltAction || preset?.magnification > 1 ? motion.zoom : undefined; },
    redraw(play) { surface.resize(); draw(0, play); },
    contextLost() {
      lost = true;
      modeView?.contextLost?.();
      releaseLostContext(scene);
      kit?.contextLost();
    },
    recover(play) { lost = false; configure(); world?.recover(); draw(0, play); },
    quality(level) { gfx.quality = level; world?.quality(); draw(); },
    stats() {
      const pool = networked && actors?.stats();
      return { frames, lost, map: mapId, ...modeView?.stats?.(),
        ...(networked && {
          remoteActors: pool?.actors ?? [], spectatorId: watching?.id ?? null,
          camera: { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: camera.rotation.y, pitch: camera.rotation.x },
          actorModels: pool?.models ?? [], pendingActorWeapons: pool?.pending ?? [], failedActorWeapons: pool?.failed ?? [],
          actorVariants: pool?.variants ?? [], pendingActorVariants: pool?.pendingVariants ?? [],
          failedActorVariants: pool?.failedVariants ?? [],
        }),
        build: kit?.model?.build, inspecting: !!inspection, reticle: preset?.reticle,
        opticModel: kit?.model?.build.optic, zoom: motion.zoom, fov: camera.fov,
        weaponModel: kit?.model?.id, magazineModel: kit?.model?.build.magazine,
        actorWeapons: actors && Object.fromEntries(Array.from(actors.actors, ([id, rig]) => [id, rig.weaponId])),
        actors: actors?.actors.size || 0, quality: gfx.quality,
        calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, ...renderer.info.memory };
    },
  };
}
