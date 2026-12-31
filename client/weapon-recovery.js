import { beginReload } from './reload-sync.js';
import { boltCycle } from './m200-profile.js';
import { WEAPON_BY_ID } from './weapon-catalog.js';

// A paused renderer freezes arsenal.cool, but the remote seat keeps moving.
// Only track the recovered timer until the player resumes or it reaches zero.
export function refreshRecoveryCooldown(engine, me) {
  const { arsenal } = engine.ctx;
  if (engine.game.state !== 'paused' || !me.alive || engine.phase !== 'live' ||
      engine.recoverySlot !== arsenal.slot || arsenal.slot.def.id !== me.weapon) {
    engine.recoverySlot = null;
    return;
  }
  setCooldown(engine, me);
}

function setCooldown(engine, me) {
  const { arsenal } = engine.ctx;
  // FireAt includes ReloadAt. A cancelled reload must not block the next
  // weapon until that cancelled timer expires.
  arsenal.cool = me.cooldown > (me.reload || 0) ? me.cooldown / 1000 : 0;
  engine.recoverySlot = arsenal.cool > 0 && engine.game.state === 'paused' ? arsenal.slot : null;
}

// Called once, on the first local snapshot of a restored live seat. A
// regular snapshot may predate a swap or melee and must never undo either.
export function recoverWeapon(engine, me, newLife = false) {
  const { arsenal, vm } = engine.ctx;
  const primary = WEAPON_BY_ID[me.weapon]?.slot === 'primary';
  let index = arsenal.slots.findIndex(slot => slot.def.id === me.weapon);
  if (newLife || (index < 0 && primary)) {
    // A new primary selected for respawn may not have reached the server.
    // Only an actual new life replenishes the other gun and equipment.
    const sidearm = !newLife && arsenal.slots[1];
    engine.resetArsenal(primary ? me.weapon : engine.supportedPrimary(), newLife);
    if (sidearm) arsenal.slots[1] = sidearm;
    engine.applySpecs();
    index = arsenal.slots.findIndex(slot => slot.def.id === me.weapon);
  }
  if (index < 0) return;
  const slot = arsenal.slots[index];
  const changed = arsenal.slot !== slot;
  // A frozen clip can still dispatch an old equip, strike or grenade release
  // on the next frame, or hide a reload the substitute started afterwards.
  const interrupted = changed || arsenal.state === 'holster' ||
    arsenal.state === 'melee' || arsenal.state === 'throw' ||
    (arsenal.state === 'reload' && !me.reload);
  if (interrupted) {
    arsenal.cur = index;
    arsenal.state = 'ready';
    arsenal.clip = null;
    arsenal.pumpWait = 0;
    if (changed) {
      slot.drawn = true;
      vm.show(slot.def.id, slot.def.build);
    }
    engine.runtime.releaseWeaponPose();
  }
  arsenal.next = -1;
  arsenal.semiBuf = 0;
  arsenal.triggerDown = arsenal.trigHeld = false;
  setCooldown(engine, me);

  const previous = engine.reloadRequest;
  engine.reloadRequest = null;
  if (!me.reload || engine.phase !== 'live') return;
  // Preserve the cursor but detach it from any late rejection of the old
  // connection's write. reconcileAmmo sets the new authoritative deadline.
  if (!interrupted && arsenal.state === 'reload' && previous?.slot === slot) {
    engine.reloadRequest = { ...previous, nonce: 0, ammo: me.ammo, reserve: me.reserve };
    return;
  }
  // A substitute may have started a reload. Play it locally without
  // submitting a second request. Only the authoritative refill can finish it.
  // Native startReload checks the slot before playing a clip. The old local
  // count can still be full, and a frozen M200 bolt may still block reload.
  slot.ammo = me.ammo;
  slot.reserve = me.reserve;
  if (me.weapon === 'm200') arsenal.sinceFire = Math.max(arsenal.sinceFire, boltCycle.duration);
  arsenal.state = 'ready';
  engine.nativeRoom.reload();
  if (arsenal.state !== 'reload') return;
  engine.reloadRequest = beginReload(arsenal, { reload: me.reload / 1000 }, engine.now(), 0);
}
