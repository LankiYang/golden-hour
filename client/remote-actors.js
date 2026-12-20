import { teamPalette, syncTeamRadar } from "./allegiance.js";

const playerId = value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
export const samePlayer = (a, b) => playerId(a) !== null && playerId(a) === playerId(b);

// A reliable roster update and a datagram can arrive in either order.
// Both must invalidate rigs when the viewer switches sides.
export function pruneRemotes(remotes, roster, viewerTeam, sceneLayers) {
  for (const [id, remote] of remotes) {
    const member = roster.get(id);
    if (!member || member.team !== remote.team ||
        (viewerTeam != null && remote.visualTeam !== undefined &&
         remote.visualTeam !== teamPalette(member.team, viewerTeam))) {
      removeRemote(remotes, id, sceneLayers);
    }
  }
}

export function removeRemote(remotes, id, sceneLayers) {
  const remote = remotes.get(id);
  if (!remote) return;
  // Native disposal releases the per-rig skeleton / bone texture and fade
  // materials. Body and weapon geometry/materials belong to shared caches.
  remote.rig.dispose?.();
  sceneLayers?.forget(remote.rig.root);
  remote.rig.root.removeFromParent();
  remotes.delete(id);
}

function configureMeshes(root) {
  root.traverse((n) => {
    if (n.isMesh) {
      // Remote rigs are cosmetic. Let Three.js cull off-screen meshes (including
      // body SkinnedMesh whose boundingSphere tracks live pelvis) and keep them
      // out of the expensive shadow-map pass.
      n._ghShadow = false;
      n.castShadow = false;
      n.receiveShadow = false;
      n.frustumCulled = n.name === "body" || !n.isSkinnedMesh;
    }
  });
}

export function createRemote(p, player, ctx, sceneLayers, ground, readyModels) {
  // Native palette 0 is blue and palette 1 is red. Keep the authoritative
  // team on actors; choose model colours relative to the local player.
  const visualTeam = teamPalette(p.team, player.team);
  const rig = ctx.createCharacter({
    team: visualTeam,
    gunFactory: (id) => ctx.worldGun(id),
    ground,
  });
  rig.setWeapon(p.weapon);
  rig.root.visible = p.alive;
  ctx.scene.add(rig.root);
  sceneLayers?.share(rig.root);
  configureMeshes(rig.root);
  return {
    rig,
    team: p.team,
    visualTeam,
    weapon: p.weapon,
    readyModels,
    modelReady: readyModels?.has(p.weapon),
    actor: {
      id: p.id,
      isPlayer: false,
      lastShot: -100,
      pos: player.pos.clone(),
      e: { h: 1.8 },
      def: { id: p.weapon },
    },
    pos: player.pos.clone(),
    state: {
      pos: player.pos.clone(),
      yaw: p.yaw,
      pitch: p.pitch,
      speed: 0,
      moveX: 0,
      moveZ: 0,
      stance: "stand",
      sprint: false,
      airborne: false,
      reloading: false,
      dead: false,
    },
  };
}

export function syncActors(s, remotes, player, viewerId, ctx, names) {
  const actors = ctx.match.actors;
  actors.length = 1;
  actors[0] = player;
  for (const p of s.players) {
    if (p.id === viewerId) continue;
    const r = remotes.get(p.id);
    if (!r) continue;
    const actor = r.actor;
    Object.assign(actor, {
      id: p.id,
      name: names?.get(p.id)?.name || "干员",
      team: p.team,
      yaw: p.yaw,
      health: p.hp,
      alive: p.alive,
      kills: p.kills,
      deaths: p.deaths,
      score: p.score,
    });
    actor.def.id = p.weapon;
    actor.e.h = p.sliding ? 0.95 : p.crouch ? 1.2 : 1.8;
    actor.pos.set(p.x, p.y, p.z);
    actors.push(actor);
  }
  syncTeamRadar(ctx.hud.map, actors);
}

export function renderRemoteFrame(remotes, { a, b, t }, dt, physics) {
  let refreshedArt = false;
  for (const p of b.players) {
    const r = remotes.get(p.id);
    if (!r) continue;
    const previous = a.byId.get(p.id) || p;
    const prev = previous.alive === p.alive ? previous : p;
    const visible = p.alive && p.connected;
    if (visible && !r.rig.root.visible) {
      r.rig.reset?.();
      r.state.sprint = false;
    }
    r.rig.root.visible = visible;
    if (!r.rig.root.visible) continue;
    // A remote may have spawned with a placeholder during streaming.
    // Spread cosmetic replacements across frames. Real changes always apply
    // immediately and never delay movement, animation or hit feedback.
    const changed = r.weapon !== p.weapon;
    if (changed || (!refreshedArt && !r.modelReady && r.readyModels?.has(p.weapon))) {
      if (!changed) refreshedArt = true;
      r.rig.setWeapon(p.weapon);
      if (r.rig.gun) configureMeshes(r.rig.gun.root);
      r.weapon = p.weapon;
      r.modelReady = r.readyModels?.has(p.weapon);
    }
    const state = r.state;
    state.pos.set(
      prev.x + (p.x - prev.x) * t,
      prev.y + (p.y - prev.y) * t,
      prev.z + (p.z - prev.z) * t,
    );
    let delta = (p.yaw - prev.yaw) % (2 * Math.PI);
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;
    state.yaw = prev.yaw + delta * t;
    state.pitch = prev.pitch + (p.pitch - prev.pitch) * t;
    const vx = prev.vx + (p.vx - prev.vx) * t;
    const vz = prev.vz + (p.vz - prev.vz) * t;
    state.speed = Math.hypot(vx, vz);
    // Character rigs use the native bot convention (positive Z is back),
    // unlike the first-person player's forward-positive viewmodel contract.
    state.moveX =
      (vx * Math.cos(state.yaw) - vz * Math.sin(state.yaw)) / (state.speed || 1);
    state.moveZ =
      (vx * Math.sin(state.yaw) + vz * Math.cos(state.yaw)) / (state.speed || 1);
    state.stance = p.sliding ? "slide" : p.crouch ? "crouch" : "stand";
    // Avoid toggling the run cycle every packet near the speed boundary.
    state.sprint = state.stance === "stand" && state.speed > (state.sprint ? 4.7 : 5);
    state.airborne = !p.ground;
    state.reloading = p.reload > 0;
    state.dead = false;
    r.actor.pos.copy(state.pos);
    r.actor.yaw = state.yaw;
    if (physics && Math.hypot(p.x - prev.x, p.z - prev.z) < 1.8) {
      const h = p.sliding ? 0.95 : p.crouch ? 1.2 : 1.8;
      const cvx = Math.max(-7, Math.min(7, vx));
      const cvz = Math.max(-7, Math.min(7, vz));
      physics.pushFrom?.(state.pos.x, state.pos.y, state.pos.y + h, state.pos.z, 0.4, cvx, cvz);
    }
    r.rig.update(dt, state);
  }
}
