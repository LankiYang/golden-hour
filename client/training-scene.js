import { mountMapScene } from './maps/map-scene.js';
import { mapCamera } from './maps/map-registry.js';
import { createActorView } from './actor-view.js';
import { createWeaponView } from './weapon-view.js';
import { decodeStartupPack } from './startup-pack.js';
import { createTrainingFx } from './training-fx.js';
import { createStandaloneGlass } from './standalone-glass.js';

async function loadArms(policy, signal) {
  const response = await fetch(new URL('../assets/startup-pack.bin', import.meta.url), { signal });
  if (!response.ok) throw Error('无法读取第一人称模型。');
  const { arms } = await decodeStartupPack(await response.arrayBuffer(), null,
    { textureLimit: policy.textureLimit, armsOnly: true });
  if (!arms) throw Error('缺少第一人称手臂数据。');
  return arms;
}

function releaseArms(arms) {
  if (arms) for (const ref of [...Object.values(arms.atlas), arms.sleeve.weave]) ref?.image?.close?.();
}

// One surface per tab, one map at a time, one set of shared actor and weapon
// resources across rounds. A reset drops only transient rigs and effects.
export function createTrainingScene({ THREE, surface, policy, hud, audio, signal, onProgress }) {
  const { gfx } = surface;
  const { renderer, camera, scene } = gfx;
  let world, mapId, weapon, actors, arms, glass, fx;
  let aim = 0, actionTime = 0, life = -1, frames = 0, shadowTime = 0, lost = false;
  const shadowRate = { low: 10, medium: 15, high: 20, ultra: 30 };
  function configure() {
    surface.configure();
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    surface.resize();
  }
  configure();

  async function models() {
    if (actors) return;
    const data = await loadArms(policy, signal);
    if (signal.aborted) { releaseArms(data); signal.throwIfAborted(); }
    arms = data;
    weapon = await createWeaponView({ THREE, renderer, scene, camera, id: 'ar', arms, signal });
    actors = await createActorView({ THREE, scene, camera, worldGun: weapon.worldGun, signal });
  }
  async function load(map) {
    if (mapId === map.id) return;
    world?.dispose();
    world = mapId = null;
    const next = await mountMapScene({ THREE, gfx, mapData: { ...map, mapId: map.id },
      policy, signal, onProgress, staticShadows: false });
    if (signal.aborted) { next.dispose(); signal.throwIfAborted(); }
    world = next;
    mapId = map.id;
  }
  function project(fov) {
    if (Math.abs(camera.fov - fov) < .001) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  function draw(dt = 0, play = false) {
    if (!world || lost || signal.aborted) return;
    renderer.info.reset();
    shadowTime += dt;
    if (!dt || shadowTime >= 1 / shadowRate[gfx.quality]) {
      renderer.shadowMap.needsUpdate = true;
      shadowTime = 0;
    }
    world.frame(dt);
    renderer.render(scene, camera);
    if (play) weapon.render();
    frames++;
  }
  function prepare(map, match) {
    const [x, y, z, yaw, pitch, fov] = mapCamera(map, match.mapData.spawns);
    camera.position.set(x, y, z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    project(fov);
    glass = createStandaloneGlass({ THREE, scene, defs: match.mapData.glass });
    fx = createTrainingFx({ THREE, gfx, world: match.world, audio });
    draw();
  }
  function event(e, me) {
    glass?.event(e);
    if (e.type === 'shot') {
      if (e.local) { actionTime = 0; weapon.fire(); }
      else if (e.id === me?.id) return;
      else actors.fire(e.id);
    }
    if (e.type === 'grenade-stock' || (e.type === 'melee' && e.local)) actionTime = .45;
    fx?.event(e, me);
    hud.event(e, me);
  }
  function update(dt, state, input) {
    const { me, snapshots, ads } = state;
    if (life !== me.life) {
      life = me.life;
      aim = actionTime = 0;
      renderer.shadowMap.needsUpdate = true;
    }
    const speed = Math.min(1, Math.hypot(me.vx, me.vz) / 5);
    const aiming = ads && me.alive && !me.reloading && actionTime <= 0;
    aim = THREE.MathUtils.damp(aim, aiming ? 1 : 0, 19, dt);
    camera.position.set(me.x, me.alive ? me.eyeY : me.y + .82, me.z);
    camera.rotation.set(me.pitch, me.yaw, me.alive ? 0 : -.12, 'YXZ');
    project(70 - 24 * aim);
    actors.update(dt, snapshots, me.id, me.team);
    weapon.update(dt, { alive: me.alive, ads: aim, move: speed, sprint: input.sprint && !input.fire &&
      !aiming && speed > .8, reloading: me.reloading, reloadProgress: me.reloadProgress,
      grenade: Math.sin(Math.PI * actionTime / .45) });
    actionTime = Math.max(0, actionTime - dt);
    fx.update(dt, me, speed);
    hud.update(dt, state, aim, speed);
    draw(dt, true);
  }
  function reset() {
    actors?.reset();
    weapon?.update(0, { alive: false });
    glass?.dispose();
    fx?.dispose();
    glass = fx = null;
    life = -1;
    hud.reset();
  }
  function dispose() {
    reset();
    actors?.dispose();
    weapon?.dispose();
    releaseArms(arms);
    world?.dispose();
    renderer.dispose();
  }
  return {
    load, models, prepare, update, event, reset, dispose,
    redraw(play) { surface.resize(); draw(0, play); },
    contextLost() { lost = true; },
    recover(play) { lost = false; configure(); world?.recover(); draw(0, play); },
    quality(level) { gfx.quality = level; world?.quality(); draw(); },
    stats() {
      return { frames, lost, map: mapId, actors: actors?.actors.size || 0, quality: gfx.quality,
        calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, ...renderer.info.memory };
    },
  };
}
