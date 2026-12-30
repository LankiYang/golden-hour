// Scene-only feedback. Authoritative hits arrive separately on the reliable lane.
import { rayBoxContact } from "./simulation.js";
import { wallImpact } from "./impact-surfaces.js";
import { WEAPON_BY_ID } from "./weapon-catalog.js";
import { samePlayer } from "./remote-actors.js";

export function feedbackRange(specs, id) {
  return specs?.find(w => w.id === id)?.range || (id === "m200" ? 180 : 140);
}

export function meleePropFeedback(scene, actor, eye, dir) {
  const actors = scene.ctx?.match?.actors || [];
  for (const target of actors) {
    if (target === actor || !target.alive || target.team === actor.team) continue;
    const dx = target.pos.x - eye.x, dy = target.pos.y + 1.1 - eye.y, dz = target.pos.z - eye.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > 0 && d <= 2.2 && (dx * dir.x + dy * dir.y + dz * dir.z) / d >= 0.55) return;
  }
  const physics = scene.mapRuntime?.physics;
  const hitProp = scene._propHit;
  if (physics?.raycastProps?.(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, 2, hitProp)) {
    const body = hitProp.body;
    const point = eye.clone().addScaledVector(dir, hitProp.t);
    physics.impulse?.(body, point.x, point.y, point.z, dir.x * 60, 22, dir.z * 60);
    if (body.breakable) physics.breakProp?.(body, dir);
    else scene.ctx?.audio?.propHit?.(point, body.mat, 0.9);
    return;
  }
  const wall = scene.world?.raycast?.(eye, dir, 1.7);
  if (wall && wall.distance > 1e-5) {
    const point = eye.clone().addScaledVector(dir, wall.distance);
    const normal = eye.clone().set(wall.normal.x, wall.normal.y, wall.normal.z);
    scene.ctx?.audio?.impact?.(wall.surface, point);
    scene.ctx?.fx?.smoke?.(point.x, point.y, point.z, 2, { size: 0.12, life: 0.6, a: 0.25 });
    wall.collider?.nativeCol?.onShot?.(point, normal, dir, actor);
  }
}

export function shotFeedback(scene, shooter, origin, dir, muzzle, range = 140, opts = null) {
  const limit = Math.min(180, Math.max(1, range));
  const pellets = opts?.weapon?.pellets > 1 ? opts.weapon.pellets : 1;
  const spreadRad = pellets > 1 && opts?.spread > 0 ? opts.spread * Math.PI / 180 : 0;
  const soundState = { count: 0 };
  if (pellets === 1 || !spreadRad) {
    traceShotRay(scene, shooter, origin, dir, muzzle, limit, opts, true, soundState);
    return;
  }
  const base = typeof dir.clone === "function" ? dir : origin.clone().set(dir.x, dir.y, dir.z);
  const axisA = origin.clone().set(0, 1, 0);
  if (Math.abs(base.y) > 0.95) axisA.set(1, 0, 0);
  axisA.cross(base).normalize();
  const axisB = base.clone().cross(axisA);
  for (let i = 0; i < pellets; i++) {
    const angle = Math.random() * Math.PI * 2, radius = Math.sqrt(Math.random()) * spreadRad;
    const rayDir = base.clone().addScaledVector(axisA, Math.cos(angle) * radius)
      .addScaledVector(axisB, Math.sin(angle) * radius).normalize();
    traceShotRay(scene, shooter, origin, rayDir, muzzle, limit, opts, i === 0 || i % 3 === 0, soundState);
  }
}

function traceShotRay(scene, shooter, origin, dir, muzzle, limit, opts, drawTracer, soundState) {
  const wall = scene.world.raycast(origin, dir, limit);
  let distance = wall?.distance ?? limit, blockedByActor = false, propHit = null;
  for (const actor of scene.ctx.match.actors) {
    if (actor === shooter || !actor.alive || actor.team === shooter.team) continue;
    const p = actor.pos, height = actor.e?.h || 1.8;
    const hit = rayBoxContact(origin, dir, [p.x - .3, p.y + .15, p.z - .3], [p.x + .3, p.y + height, p.z + .3], distance);
    if (hit && hit.distance < distance) { distance = hit.distance; blockedByActor = true; }
  }
  const physics = scene.mapRuntime?.physics;
  const hitProp = scene._propHit;
  if (physics?.raycastProps?.(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, distance, hitProp)) {
    distance = hitProp.t;
    blockedByActor = false;
    propHit = hitProp;
  }
  const point = origin.clone().addScaledVector(dir, distance);
  if (drawTracer) scene.ctx.fx.tracer?.(muzzle || origin, point);
  if (propHit) {
    const body = propHit.body;
    const surf = body.mat === "soft" ? "fabric" : (body.mat || "wood");
    const normal = origin.clone().set(propHit.nx, propHit.ny, propHit.nz);
    scene.ctx.fx?.impact?.(surf, point, normal);
    if (soundState.count++ < 3) scene.ctx.audio?.impact?.(surf, point);
    const pellets = opts?.weapon?.pellets > 1 ? 0.55 : 1;
    const baseImpulse = opts?.weapon?.impulse ?? WEAPON_BY_ID[opts?.weapon?.id ?? opts?.weaponId]?.impulse ?? 6;
    const imp = Math.min(28, baseImpulse * pellets * 5);
    physics.impulse?.(body, point.x, point.y, point.z, dir.x * imp, dir.y * imp + imp * 0.12, dir.z * imp);
    if (body.breakable) physics.breakProp?.(body, dir);
    return;
  }
  if (wall && wall.distance > 1e-5 && !blockedByActor) {
    const normal = origin.clone().set(wall.normal.x, wall.normal.y, wall.normal.z);
    const nativeCol = wall.collider?.nativeCol;
    nativeCol?.onShot?.(point, normal, dir, shooter);
    if (!nativeCol?.silent) {
      const floor = scene.world.groundAt(point.x, point.z, point.y);
      wallImpact(scene.ctx.fx, wall.surface, point, normal, Number.isFinite(floor) ? floor : -1e9,
        scene.effectWorld, scene.impactSurfaces);
      if (soundState.count++ < 3) scene.ctx.audio.impact?.(wall.surface, point);
    }
  }
}

function damageFeedback(scene, e) {
  if (samePlayer(e.id, scene.net.id)) return;
  const victim = scene.actor(e.id), attacker = scene.actor(e.attacker);
  const valid = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  let point;
  if (valid(e.point)) point = scene.player.pos.clone().set(...e.point);
  else if (victim?.pos) point = victim.pos.clone().set(victim.pos.x,
    victim.pos.y + (e.head ? (victim.e?.h || 1.8) - .17 : (victim.e?.h || 1.8) * .6), victim.pos.z);
  else return;
  const direction = point.clone();
  if (valid(e.dir)) direction.set(...e.dir);
  else if (attacker?.pos) direction.copy(point).sub(attacker.pos).setY(0);
  else direction.set(0, 0, -1);
  if (direction.lengthSq() < 1e-9) direction.set(0, 0, -1);
  direction.normalize();
  feedback(() => scene.ctx.fx?.impact?.('flesh', point, direction.clone().negate()));
  feedback(() => scene.ctx.fx?.bodyHit?.(point, direction, e.hp <= 0, !!e.head));
  feedback(() => scene.ctx.audio.impact?.('flesh', point));
}

function feedback(effect) {
  try { effect(); } catch {
    globalThis.GHDiagnostics?.record("online-feedback-error");
  }
}

// Native hit() throttles sound and animation together for 45 ms. A burst of
// reliable confirmations can arrive in one frame. Refresh the visual even
// when audio is throttled, especially when a headshot follows a body hit.
export function confirmedHit(hud, head, kill) {
  const animation = hud.a?.[kill ? "hmKill" : head ? "hmHead" : "hmBody"];
  const before = hud.hitT;
  feedback(() => hud.hit(head, kill, false));
  if (!animation) return;
  feedback(() => {
    if (before === hud.hitT || animation.playState === "idle") {
      animation.currentTime = 0;
      animation.play();
    }
  });
}

// Keep reliable hit markers independent from optional sound and particles.
export function applyCombatFeedback(scene, e) {
  const p = scene.player;
  if (e.type === "shot" && !samePlayer(e.id, scene.net.id)) {
    const r = scene.remotes.get(Number(e.id));
    feedback(() => r?.rig.kick());
    if (r) r.actor.lastShot = scene.ctx.time();
    const pos = p.pos.clone().set(e.x, e.y, e.z),
      dir = p.pos.clone().set(e.dx, e.dy, e.dz);
    feedback(() => scene.ctx.audio.gunshot(e.weapon, pos));
    feedback(() => scene.ctx.fx.muzzle?.(pos, dir, 1, true));
    if (r) feedback(() => scene.shotFeedback(
      r.actor, pos, dir, pos,
      feedbackRange(scene.specs, e.weapon),
      { weaponId: e.weapon },
    ));
  }
  if (e.type === "damage" && samePlayer(e.id, scene.net.id)) {
    p.health = e.hp;
    feedback(() => p.addShake(0.25));
    feedback(() => { scene.debug.gfx.uniforms.uDamage.value = 0.6; });
    feedback(() => scene.ctx.audio.hurt(0.4));
    feedback(() => scene.ctx.fx?.playerHurt?.(e.amount || 20));
  }
  if (e.type === "damage" && samePlayer(e.attacker, scene.net.id) && !samePlayer(e.id, scene.net.id)) {
    confirmedHit(scene.ctx.hud, e.head, false);
    if (e.weapon === "melee") {
      feedback(() => scene.ctx.audio.foley("melee_hit"));
      feedback(() => p.addShake(0.2));
    }
  }
  if (e.type === "damage") damageFeedback(scene, e);
  if (e.type === "zombie-hit") {
    if (samePlayer(e.attacker, scene.net.id)) {
      confirmedHit(scene.ctx.hud, e.head, e.kill);
      if (e.weapon === "melee") feedback(() => scene.ctx.audio.foley?.("melee_hit"));
    }
    damageFeedback(scene, { ...e, hp: e.kill ? 0 : 1 });
  }
  if (e.type === "kill") {
    const killer = scene.actor(e.killer),
      victim = scene.actor(e.victim);
    const localKill = samePlayer(e.killer, scene.net.id);
    // A kill can outrun the snapshot that creates the victim's rig.
    if (localKill) confirmedHit(scene.ctx.hud, e.head, true);
    if (victim) {
      victim.alive = false;
      if (localKill) feedback(() => scene.ctx.hud.kill(victim, []));
      if (samePlayer(e.victim, scene.net.id)) feedback(() => scene.ctx.hud.died(killer, e.weapon));
      feedback(() => scene.ctx.hud.killfeed(killer, victim, e.weapon, e.head));
    }
  }
}
