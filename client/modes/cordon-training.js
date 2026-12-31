import { loadInfectedAssets, createInfectedView } from './infected-view.js';
import { createCordonSupplies } from './cordon-supplies.js';
import { createCordonTrainingHud } from './cordon-training-hud.js';
import { createCordonSquad, drawCordonContacts } from './cordon-radar.js';
import { SOLO_TIMING } from '../session-timing.js';

// Keep the signal visible when the target is behind the player. Clamp to
// the inner part of the screen so it never moves into the trigger buttons.
function relayMarker(THREE, root, camera) {
  const marker = root.ownerDocument.createElement('div');
  marker.className = 'training-relay-marker';
  marker.hidden = true;
  root.append(marker);
  const target = new THREE.Vector3(), clip = new THREE.Vector3();
  return {
    dispose() { marker.remove(); },
    update(zone) {
      if (!zone?.point) { marker.hidden = true; return; }
      target.fromArray(zone.point);
      const distance = camera.position.distanceTo(target);
      if (distance < 3) { marker.hidden = true; return; }
      target.y += 1.5;
      clip.copy(target).project(camera);
      const yaw = Math.atan2(camera.position.x - target.x, camera.position.z - target.z) - camera.rotation.y;
      const side = Math.sin(yaw) > 0 ? -1 : 1;
      const projected = Math.abs(clip.z) < 1 && Math.abs(clip.x) < .54;
      let x = projected ? 50 + 50 * clip.x : 50 + side * 27;
      let y = projected ? Math.max(36, Math.min(63, 50 - 50 * clip.y)) : 43;
      if (Math.abs(x - 50) < 10 && Math.abs(y - 50) < 12) y = 38;
      const arrow = projected ? '◇' : side > 0 ? '›' : '‹';
      marker.hidden = false;
      marker.style.left = x.toFixed(2) + '%';
      marker.style.top = y.toFixed(2) + '%';
      const text = arrow + ' ' + 'ABC'[zone.index] + ' · ' + Math.round(distance) + 'm';
      if (marker.textContent !== text) marker.textContent = text;
    },
  };
}

// The host draws human players. This view owns the infected pool and its
// presentation clock, using the host's timing for motion between snapshots.
export function createCordonTrainingView({
  THREE, gfx, policy, root, signal, onProgress, interact, interactLabel, timing = SOLO_TIMING, createSpectator, device,
}) {
  const hud = createCordonTrainingHud({ root, interact, interactLabel });
  const spectator = createSpectator?.({ root, device });
  const squad = spectator && createCordonSquad();
  const marker = relayMarker(THREE, root, gfx.camera);
  let actors, assets, supplies, elapsed = 0, disposed = false;
  const ownCamera = !gfx.camera.parent;
  if (ownCamera) gfx.scene.add(gfx.camera);

  async function load(mapData) {
    if (assets) return;
    const next = await loadInfectedAssets({ THREE, mapData, signal, onProgress }, !!policy?.mobile);
    if (signal.aborted || disposed) { next.dispose(); signal.throwIfAborted(); return; }
    assets = next;
    if (!assets.props.drone) throw Error('运动场缺少补给资源。');
    actors = createInfectedView({ gfx, policy, timing, now: () => elapsed }, assets);
    supplies = createCordonSupplies({ gfx }, assets, mapData.mapId);
  }
  function update(dt, state, input, watching = false) {
    elapsed += dt;
    const live = state.phase === 'live';
    gfx.camera.updateMatrixWorld();
    actors.update(dt, state, watching);
    spectator?.show(watching, state);
    if (live && state.me.alive && input.torch) supplies.toggleTorch();
    supplies.update(live ? state.coop : null, dt, state.zombies, state.coopAge);
    hud.update(dt, state, squad?.update(state));
    marker.update(live && state.me.alive && state.coop?.relay);
  }
  function reset() {
    elapsed = 0;
    actors?.reset();
    spectator?.reset();
    squad?.reset();
    supplies?.reset();
    marker.update(null);
    hud.reset();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    marker.dispose();
    spectator?.dispose();
    hud.dispose();
    try { supplies?.dispose(); } finally {
      if (ownCamera) gfx.camera.removeFromParent();
      try { actors?.dispose(); } finally { assets?.dispose(); }
    }
  }
  return {
    load, update, reset, dispose, spectator: spectator?.select, actorFrame: squad?.actorFrame,
    event(e, me, state) {
      squad?.event(e, state);
      if (e.type === 'zombie-hit' && state.phase === 'live') actors.hit(e);
    },
    radar(state, mark, observer = state.me) {
      drawCordonContacts(mark, state.coop, state.zombies, observer, supplies.drone, state.coopAge);
      squad?.radar(mark);
    },
    contextLost() { actors?.contextLost(); },
    stats() { return { infected: actors?.stats(), torch: supplies?.torch }; },
  };
}
