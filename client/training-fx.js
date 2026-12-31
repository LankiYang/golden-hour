import { playerShotDistance, visitPellets } from './shot-pattern.js';
import { createGrenadeFlights } from './solo-grenades.js';
import { createCombatSounds } from './training-audio.js';
export { createEffectsAudio } from './training-audio.js';

// One bounded dynamic buffer for all shots, ricochets and blast sparks.
// No scene nodes, materials or GPU allocations per bullet.
function createSparks(T, scene) {
  const count = 256;
  const geometry = new T.BufferGeometry(), position = new T.BufferAttribute(new Float32Array(count * 6), 3);
  position.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  const lines = new T.LineSegments(geometry, new T.LineBasicMaterial({
    color: 0xffcf79, blending: T.AdditiveBlending, transparent: true, opacity: .72, depthWrite: false,
  }));
  lines.frustumCulled = false;
  lines.visible = false;
  scene.add(lines);
  const pool = Array.from({ length: count }, () => ({ point: new T.Vector3(), velocity: new T.Vector3(), life: 0 }));
  let cursor = 0;
  function emit(point, n, speed, normal) {
    for (let i = 0; i < n; i++) {
      const s = pool[cursor++ % count];
      s.point.copy(point);
      s.velocity.randomDirection().add(normal).multiplyScalar(speed * (.35 + Math.random()));
      s.life = (.06 + .13 * Math.random()) * (speed > 5 ? 3 : 1);
    }
  }
  function update(dt) {
    let n = 0;
    for (const s of pool) {
      if (s.life <= 0) continue;
      const { point: p, velocity: v } = s;
      const step = Math.min(.04, dt);
      p.addScaledVector(v, step);
      v.y -= 9.8 * step;
      position.setXYZ(n++, p.x, p.y, p.z);
      position.setXYZ(n++, p.x - v.x * .014, p.y - v.y * .014, p.z - v.z * .014);
      s.life -= dt;
    }
    lines.visible = n > 0;
    if (!n) return;
    geometry.setDrawRange(0, n);
    position.clearUpdateRanges();
    position.addUpdateRange(0, n * 3);
    position.needsUpdate = true;
  }
  return { emit, update, dispose() { lines.removeFromParent(); geometry.dispose(); lines.material.dispose(); } };
}

// Resolve the same pose as the actor view once per discharge. Reuse the
// compact list across pellets and never interpolate across a new life.
function sampleTargets(targets, e, me, state) {
  const frame = state?.snapshots;
  // In co-op every human is friendly. Infected hits use separate host
  // poses and cannot be inferred from the player roster.
  if (!frame || state.zombies) return 0;
  const { a, b, t } = frame;
  const team = e.local ? me.team : b.byId.get(Number(e.id))?.team;
  if (team == null) return 0;
  let count = 0;
  for (const row of b.players) {
    const self = row.id === me.id;
    const p = self ? me : row;
    if (p.team === team || !p.alive || !p.connected || p.protected) continue;
    const prev = self ? null : a.byId.get(p.id);
    const from = prev?.connected && prev.alive && prev.team === p.team && prev.deaths === p.deaths ? prev : p;
    const target = targets[count++] ??= {};
    target.x = from.x + (p.x - from.x) * t;
    target.y = from.y + (p.y - from.y) * t;
    target.z = from.z + (p.z - from.z) * t;
    target.height = p.sliding ? .95 : p.crouch ? 1.2 : 1.8;
  }
  return count;
}

export function createTrainingFx({ THREE: T, gfx, world, audio }) {
  const { scene, camera } = gfx;
  const sparks = createSparks(T, scene);
  const targets = [];
  const point = new T.Vector3(), dir = new T.Vector3(), up = new T.Vector3(0, .7, 0);
  const shell = new T.Mesh(new T.SphereGeometry(.031, 10, 7), new T.MeshStandardMaterial({ color: 0x647244 }));
  const cap = new T.Mesh(new T.BoxGeometry(.024, .016, .047), new T.MeshStandardMaterial({ color: 0x343730 }));
  cap.position.y = .031;
  shell.add(cap);
  // Additive flash avoids shader recompilation from changing scene light counts.
  const flash = new T.Mesh(new T.IcosahedronGeometry(1, 1), new T.MeshBasicMaterial({
    color: 0xffb04e, blending: T.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  flash.visible = false;
  scene.add(flash);
  let blast = 0;
  const sounds = createCombatSounds(audio);
  const flights = createGrenadeFlights({
    gfx, buildGrenade: () => shell.clone(),
    onBounce: sounds.bounce,
    onExplosion(p) {
      sounds.explosion(p);
      sparks.emit(p, 88, 10, up);
      flash.position.copy(p);
      blast = .23;
    },
  });
  function event(e, me, preset, state) {
    sounds.event(e, me, preset, state);
    if (e.type === 'grenade') return flights.event(e);
    if (!me) return;
    if (e.type === 'k9' && e.action === 'hit' && e.point && e.dir)
      sparks.emit(point.fromArray(e.point), 8, 3, dir.fromArray(e.dir).negate());
    if (e.type === 'shot' && (e.local || e.id !== me.id)) {
      dir.set(e.dx, e.dy, e.dz);
      const range = e.local && e.range > 0 ? e.range : 100;
      const pellets = e.local ? e.pellets : 1;
      const count = sampleTargets(targets, e, me, state);
      visitPellets(dir, pellets, e.spread, (x, y, z) => {
        point.set(e.x, e.y, e.z);
        dir.set(x, y, z);
        const wall = world.raycast(point, dir, range, { ignoreInside: true });
        if (!wall) return;
        for (let i = 0; i < count; i++) {
          const target = targets[i];
          if (playerShotDistance(point, dir, wall.distance, target, target.height) < wall.distance) return;
        }
        point.addScaledVector(dir, wall.distance - .01);
        if (camera.position.distanceToSquared(point) < 48 ** 2)
          sparks.emit(point, pellets > 1 ? 2 : 6, 2, wall.normal);
      });
    }
  }
  let spot;
  function updateLaser(active) {
    if (spot) spot.visible = false;
    if (!active) return;
    // Project from under the barrel toward a point 15 m down the centre
    // line. Only draw at a world contact. Limit apparent size near a wall.
    point.set(.028, -.035, 0).applyQuaternion(camera.quaternion).add(camera.position);
    dir.set(-.028, .035, -15).normalize().applyQuaternion(camera.quaternion);
    const hit = world.raycast(point, dir, 46, { ignoreInside: true, skipWater: true });
    if (!hit || hit.distance < .09) return;
    if (!spot) {
      spot = new T.Mesh(new T.CircleGeometry(1, 12),
        new T.MeshBasicMaterial({ color: 0xff291c, depthWrite: false, toneMapped: false }));
      spot.name = 'laser-contact';
      scene.add(spot);
    }
    spot.visible = true;
    spot.position.copy(point).addScaledVector(dir, hit.distance - .008);
    spot.quaternion.copy(camera.quaternion);
    const pixel = 2 * hit.distance * Math.tan(camera.fov * Math.PI / 360) / gfx.renderer.domElement.clientHeight;
    spot.scale.setScalar(Math.min(.035, 2.2 * pixel));
  }
  function update(dt, me, speed, laser, state) {
    sounds.update(dt, me, speed, state);
    updateLaser(laser && me.alive);
    flights.update(dt);
    sparks.update(dt);
    flash.visible = blast > 0;
    if (flash.visible) {
      flash.scale.setScalar(.45 + (.23 - blast) * 6);
      flash.material.opacity = blast * 3.7;
      blast -= dt;
    }
  }
  function dispose() {
    flights.reset();
    sparks.dispose();
    flash.removeFromParent();
    if (spot) { spot.removeFromParent(); spot.geometry.dispose(); spot.material.dispose(); }
    for (const mesh of [shell, cap, flash]) { mesh.geometry.dispose(); mesh.material.dispose(); }
  }
  return { update, event, dispose };
}
