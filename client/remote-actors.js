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
  restoreSpectated(remote);
  // Native disposal releases the per-rig skeleton / bone texture and fade
  // materials. Body and weapon geometry/materials belong to shared caches.
  const { rig } = remote;
  if (rig) {
    rig.dispose?.();
    sceneLayers?.forget(rig.root);
    rig.root.removeFromParent();
  }
  remotes.delete(id);
}

// The latest roster and the interpolated frame can be on opposite sides of
// a team change. Never attach the camera to a pose from the previous side.
function spectatorBody(engine, remote) {
  const team = engine.player.team;
  if (!remote?.spectatorFrame || remote.team !== team) return null;
  const viewer = remote.spectatorFrame.byId?.get(Number(engine.net.id));
  if (viewer && viewer.team !== team) return null;
  return remote.rig?.root ?? engine.onlineActorView?.spectatorBody?.(remote.actor.id, team);
}

export function canSpectate(engine, remote) {
  return !!spectatorBody(engine, remote)?.visible;
}

export function hideSpectated(engine, remote) {
  const body = spectatorBody(engine, remote);
  if (!body?.visible) return false;
  remote.hiddenBody = body;
  body.visible = false;
  return true;
}

export function restoreSpectated(remote) {
  if (!remote?.hiddenBody) return;
  remote.hiddenBody.visible = true;
  remote.hiddenBody = null;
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

// The HUD, hit feedback and prop physics use this seat with either renderer.
export function createRemoteSeat(p, player) {
  return {
    team: p.team,
    visualTeam: teamPalette(p.team, player.team),
    weapon: p.weapon,
    actor: {
      id: p.id,
      isPlayer: false,
      lastShot: -100,
      pos: player.pos.clone(),
      e: { h: 1.8 },
      def: { id: p.weapon },
    },
    state: { pos: player.pos.clone(), yaw: p.yaw, pitch: p.pitch, stance: "stand" },
    spectatorFrame: null,
    hiddenBody: null,
  };
}

export function createRemote(p, player, ctx, sceneLayers, ground, readyModels) {
  const seat = createRemoteSeat(p, player);
  const rig = ctx.createCharacter({
    team: seat.visualTeam,
    gunFactory: (id) => ctx.worldGun(id),
    ground,
  });
  rig.setWeapon(p.weapon);
  rig.root.visible = p.alive;
  ctx.scene.add(rig.root);
  sceneLayers?.share(rig.root);
  configureMeshes(rig.root);
  return {
    ...seat,
    rig,
    readyModels,
    modelReady: readyModels?.has(p.weapon),
    pos: player.pos.clone(),
    state: {
      ...seat.state,
      speed: 0,
      moveX: 0,
      moveZ: 0,
      sprint: false,
      airborne: false,
      reloading: false,
      dead: false,
    },
  };
}

const stanceHeight = p => p.sliding ? 0.95 : p.crouch ? 1.2 : 1.8;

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
      protected: p.protected,
      connected: p.connected,
      kills: p.kills,
      deaths: p.deaths,
      score: p.score,
    });
    actor.def.id = p.weapon;
    actor.e.h = stanceHeight(p);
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
    const { rig, state } = r;
    const previous = a.byId.get(p.id) || p;
    // Match the independent actor view's interpolation boundary on rejoin,
    // team changes and respawns that skip the dead snapshot.
    const continuous = previous.alive === p.alive && (rig ||
      (previous.connected && previous.team === p.team && previous.deaths === p.deaths));
    const prev = continuous ? previous : p;
    const visible = p.alive && p.connected;
    // Undo the camera mask before either renderer handles deaths and
    // respawns. A hidden native actor must not reset its gait every frame.
    restoreSpectated(r);
    r.spectatorFrame = visible && prev.team === p.team && r.team === p.team ? b : null;
    if (rig) {
      if (visible && !rig.root.visible) {
        rig.reset?.();
        state.sprint = false;
      }
      rig.root.visible = visible;
    }
    if (!visible) continue;
    // A remote may have spawned with a placeholder during streaming.
    // Spread cosmetic replacements across frames. Real changes always apply
    // immediately and never delay movement, animation or hit feedback.
    const changed = r.weapon !== p.weapon;
    if (rig && (changed || (!refreshedArt && !r.modelReady && r.readyModels?.has(p.weapon)))) {
      if (!changed) refreshedArt = true;
      rig.setWeapon(p.weapon);
      if (rig.gun) configureMeshes(rig.gun.root);
      r.modelReady = r.readyModels?.has(p.weapon);
    }
    r.weapon = p.weapon;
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
    state.stance = p.sliding ? "slide" : p.crouch ? "crouch" : "stand";
    const vx = prev.vx + (p.vx - prev.vx) * t;
    const vz = prev.vz + (p.vz - prev.vz) * t;
    r.actor.pos.copy(state.pos);
    r.actor.yaw = state.yaw;
    // The latest packet can already show a slide while the sampled body
    // is still standing. Trace against the same stance as the visible pose.
    const h = stanceHeight(p);
    if (r.actor.e) r.actor.e.h = h;
    if (physics && Math.hypot(p.x - prev.x, p.z - prev.z) < 1.8) {
      const cvx = Math.max(-7, Math.min(7, vx));
      const cvz = Math.max(-7, Math.min(7, vz));
      physics.pushFrom?.(state.pos.x, state.pos.y, state.pos.y + h, state.pos.z, 0.4, cvx, cvz);
    }
    if (!rig) continue;
    state.speed = Math.hypot(vx, vz);
    // Character rigs use the native bot convention (positive Z is back),
    // unlike the first-person player's forward-positive viewmodel contract.
    state.moveX =
      (vx * Math.cos(state.yaw) - vz * Math.sin(state.yaw)) / (state.speed || 1);
    state.moveZ =
      (vx * Math.sin(state.yaw) + vz * Math.cos(state.yaw)) / (state.speed || 1);
    // Avoid toggling the run cycle every packet near the speed boundary.
    state.sprint = state.stance === "stand" && state.speed > (state.sprint ? 4.7 : 5);
    state.airborne = !p.ground;
    state.reloading = p.reload > 0;
    state.dead = false;
    rig.update(dt, state);
  }
}
