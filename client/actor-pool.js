import { teamPalette } from './allegiance.js';
import { releaseLostContext } from './scene-disposer.js';
import { isKnownWeapon } from './weapon-catalog.js';

function seat(rows, id) {
  for (const row of rows) if (row.id === id) return row;
}

// Both room renderers share the same interpolation and lazy factory models.
// The host owns the factory map, including templates added during play.
// Only the pool owns the short-lived models for remote players' builds.
export function createActorPool({ view, models, policy, loadModel }) {
  const pending = new Set(), failed = new Set();
  const variants = new Map(), pendingVariants = new Set();
  const displayed = new Map();
  let tick, gearTick;
  const concurrency = policy?.mobile ? 1 : 2;
  const busy = () => pending.size + pendingVariants.size >= concurrency;
  let latest, gear, viewer, viewerTeam, disposed = false, frames = 0, shots = 0, round = 0;

  function release(model) {
    try { model?.dispose(); }
    catch { globalThis.GHDiagnostics?.record('online-actor-cleanup-error'); }
  }

  // Keep at most one factory build per catalogue ID across rounds. Only the
  // next real frame can equip it, so a late decode cannot rewind a switch.
  async function loadExtra(id) {
    const startedIn = round;
    pending.add(id);
    let model;
    try {
      model = await loadModel(id);
      if (disposed) return;
      if (!view.addWeaponModel(model)) throw Error('第三人称武器无法注册。');
      models.set(id, model);
      model = null;
    } catch {
      // A late success is reusable. A failure can only suppress retries
      // in the round that requested the model.
      if (!disposed && startedIn === round) {
        failed.add(id);
        globalThis.GHDiagnostics?.record('online-weapon-fallback', id);
      }
    } finally {
      pending.delete(id);
      release(model);
    }
  }

  function matchingGear(player) {
    // An AI can take over a disconnected human's ID before the reliable
    // roster drops the old attachment set.
    if (player.id === viewer || !player.connected || !player.alive || player.bot) return;
    const item = gear.get(player.id);
    if (item?.key && item.weapon === player.weapon &&
        Number.isInteger(item.deaths) && item.deaths === player.deaths) return item;
  }

  // Reliable equipment can lead the interpolated pose by several snapshots.
  // Keep only the gun already in hand, until the pose reaches the switch or
  // starts its fall. Never borrow another life, seat or connection's gear.
  function gearForFrame(b, state) {
    if (!gear || (!gear.size && !displayed.size) || !state?.room?.players || !state.players) return gear;
    for (const id of displayed.keys()) if (!b.byId.has(id)) displayed.delete(id);
    for (const p of b.players) {
      const old = displayed.get(p.id), item = matchingGear(p);
      if (!old && !item) continue;
      const member = seat(state.room.players, p.id), current = seat(state.players, p.id);
      // A reserved human seat still has connected in the binary frame even
      // while its AI is playing. Only the room roster can rule that out.
      if (member?.connected && !member.bot && member.team === p.team &&
          current?.connected && !current.bot && current.team === p.team) {
        if (item) {
          if (item !== old) displayed.set(p.id, item);
          continue;
        }
        // The reliable change can arrive just before the matching datagram.
        // Wait at most until the next snapshot or the end of the buffer.
        const rig = view.actors.get(p.id);
        if (p.id !== viewer && p.connected && !p.bot && p.alive && b.tick < tick &&
            rig?.alive && rig.team === p.team && rig.rifle.key === old.key &&
            old.weapon === p.weapon && old.deaths === p.deaths &&
            (gearTick === tick || !current.alive || current.deaths !== p.deaths || current.weapon !== p.weapon)) continue;
      }
      if (old) displayed.delete(p.id);
    }
    return displayed;
  }

  async function loadVariant({ weapon, key, build }) {
    const startedIn = round;
    pendingVariants.add(key);
    // Gear can be replaced between two render frames. Only register a
    // finished decode if some current seat still wants precisely this key.
    function current() {
      if (!gear || startedIn !== round) return;
      for (const player of latest.values()) {
        if (matchingGear(player)?.key === key) return variants.get(key);
      }
    }
    let model;
    try {
      model = await loadModel(weapon, build);
      const slot = current();
      if (!slot) return;
      if (!view.addWeaponVariant(key, model)) throw Error('第三人称武器配件无法注册。');
      slot.model = model;
      model = null;
    } catch {
      const slot = current();
      if (slot) {
        slot.failed = true;
        globalThis.GHDiagnostics?.record('online-weapon-variant-fallback', weapon);
      }
    } finally {
      pendingVariants.delete(key);
      release(model);
    }
  }

  // Mark one slot per distinct build, with no per-frame request queue.
  // A falling body can still borrow the old gun after a death or switch.
  function retireVariants(all = false) {
    for (const slot of variants.values()) {
      if (!all && slot.frame === frames) continue;
      if (slot.model && view && !view.removeWeaponVariant(slot.key)) continue;
      variants.delete(slot.key);
      release(slot.model);
    }
  }

  function reset() {
    round++;
    displayed.clear();
    tick = gearTick = undefined;
    latest = gear = null;
    failed.clear();
    view?.reset();
    retireVariants(true);
  }

  return {
    actors: view.actors, reset,
    dispose() {
      if (disposed) return;
      disposed = true;
      pending.clear();
      pendingVariants.clear();
      failed.clear();
      displayed.clear();
      latest = gear = null;
      const active = view;
      view = null;
      try { active.dispose(); }
      finally { retireVariants(true); }
    },
    setGear(map) {
      if (disposed) return;
      // Only a fresh welcome uses null. A stock roster is an empty Map.
      // Retire falls too, before another connection supplies its first pose.
      if (map === null) return reset();
      gear = map;
      gearTick = tick;
    },
    update(dt, frame, localID, localTeam, state) {
      if (!view || !frame) return;
      viewer = Number(localID);
      tick = state?.tick;
      const visible = gearForFrame(frame.b, state);
      view.update(dt, frame, viewer, localTeam, visible);
      frames++;
      latest = frame.b.byId;
      viewerTeam = localTeam;
      for (const player of frame.b.players) {
        if (busy()) break;
        if (player.id === viewer || !player.connected || !player.alive) continue;
        const id = player.weapon;
        if (isKnownWeapon(id) && !models.has(id) && !pending.has(id) && !failed.has(id)) void loadExtra(id);
      }
      if (gear?.size) for (const player of frame.b.players) {
        const item = matchingGear(player);
        if (!item || visible.get(player.id) !== item || !models.has(item.weapon)) continue;
        const { key } = item;
        let slot = variants.get(key);
        if (!slot) {
          slot = { key, model: null, failed: false };
          variants.set(key, slot);
        }
        slot.frame = frames;
        if (!slot.model && !slot.failed && !busy() && !pendingVariants.has(key)) void loadVariant(item);
      }
      if (variants.size) retireVariants();
    },
    spectatorBody(id, team) {
      // A falling operator is still visible but no longer has a live view.
      const rig = view?.actors.get(id);
      return rig?.alive && team === viewerTeam && rig.team === team ? rig.root : null;
    },
    fire(id, weapon) {
      const shooter = Number(id), rig = view?.actors.get(shooter);
      // Reliable shots can lead the interpolation clock. Let the host show
      // its flash when the next pose would clear ours on reload or re-equip.
      if (!rig?.alive || rig.compact?.reloading || (weapon && weapon !== rig.weaponId)) return false;
      const requested = latest.get(shooter).weapon;
      if (requested !== rig.weaponId && models.has(requested)) return false;
      view.fire(shooter);
      shots++;
      return true;
    },
    contextLost() {
      if (!view) return;
      view.contextLost();
      // The scene sweep covers attached meshes. A cached bolt or
      // compact material can be detached after switching back to a rifle.
      const resources = Array.from(models.values(), model => model.mesh);
      for (const { model } of variants.values()) if (model) resources.push(model.mesh);
      for (const { gun, bolt, compacts } of view.actors.values()) {
        if (bolt && bolt.material !== gun.material) resources.push(bolt.material);
        if (compacts) for (const { material } of compacts.values())
          if (material !== gun.material) resources.push(material);
      }
      releaseLostContext(...resources);
    },
    stats() {
      const actors = [];
      if (view) for (const [id, rig] of view.actors) {
        const player = latest.get(id);
        const { x, y, z } = rig.root.position;
        actors.push({ id, team: rig.team, palette: teamPalette(rig.team, viewerTeam),
          weapon: rig.weaponId, requestedWeapon: player.weapon, reloading: player.reload > 0,
          build: rig.rifle.build, variant: rig.rifle.key ?? null,
          alive: rig.alive, visible: rig.root.visible, motion: rig.motion, muzzle: rig.muzzle.visible, x, y, z });
      }
      const loaded = [], failedVariants = [];
      for (const slot of variants.values()) {
        if (slot.model) loaded.push(slot.key);
        if (slot.failed) failedVariants.push(slot.key);
      }
      return { actors, models: [...models.keys()], pending: [...pending], failed: [...failed],
        variants: loaded, pendingVariants: [...pendingVariants], failedVariants, frames, shots, disposed };
    },
  };
}
