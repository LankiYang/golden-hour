import { boltCycle } from './m200-profile.js';
import { MELEE_TIMING } from './session-timing.js';
import { isKnownWeapon } from './weapon-catalog.js';

const unit = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

// Sample at HUD time, after both the arsenal and native view model have
// advanced. The native clips own transitions, sounds and equipment release.
export function createOnlineWeaponMotion() {
  const state = { alive: true };
  let pending = null, pendingSlot = null, boltSlot = null, age = Infinity;

  function reset() {
    pending = pendingSlot = boltSlot = null;
    age = Infinity;
  }

  function fallback() {
    reset();
    return null;
  }

  function sample(engine, dt, weaponId) {
    const { player, ctx } = engine;
    const arsenal = ctx?.arsenal, slot = arsenal?.slot;
    // A snapshot can equip player.def before the old gun finishes holstering.
    if (!player?.alive || !isKnownWeapon(weaponId) ||
        slot?.def?.id !== weaponId || ctx.vm?.id !== weaponId)
      return fallback();

    // Engine keeps the standing stance during a slide. Crouch may take
    // over on exit, when the movement mode is already normal again.
    const slide = player.mode === 'slide' && player.stance === 'stand';
    const normal = player.mode === 'normal' && (player.stance === 'stand' || player.stance === 'crouch');
    if (!slide && !normal) return fallback();

    const { state: action, clipName, clipT, clipDur } = arsenal;
    let draw = 0, grenade = 0, melee = 0, reloadProgress = 0;
    if (action !== 'ready') {
      if (!Number.isFinite(clipT) || !Number.isFinite(clipDur) || clipDur <= 0) return fallback();
      // advanceReload already scales this cursor to the acknowledged duration.
      const progress = unit(clipT / clipDur);
      switch (action) {
        case 'draw':
          if (clipName !== 'first' && clipName !== 'draw') return fallback();
          draw = 1 - progress;
          break;
        case 'holster':
          if (clipName !== 'holster') return fallback();
          draw = progress;
          break;
        case 'reload':
          if (weaponId === 'shotgun') {
            // Only an insert clip should bring another shell into view.
            if (clipName === 'reloadShell') reloadProgress = progress;
            else if (clipName === 'reloadEnd') reloadProgress = 1;
            else if (clipName !== 'reloadStart') return fallback();
          } else {
            if (clipName !== 'reload' && clipName !== 'reloadEmpty') return fallback();
            reloadProgress = progress;
          }
          break;
        case 'pump':
          // The view animates the M12 pump from the original fire cue.
          if (weaponId !== 'shotgun' || clipName !== 'pump') return fallback();
          break;
        case 'melee':
          // Contact is dispatched by the host at a fixed time in this clip.
          if (clipName !== 'melee' || clipDur !== MELEE_TIMING.duration || clipT < 0 || clipT > clipDur)
            return fallback();
          melee = progress;
          break;
        case 'throw': {
          // Keep the native pin pull and held grenade until the release cue.
          if (clipName !== 'throw' || !arsenal.did) return fallback();
          const release = arsenal.clip?.releaseT || .24;
          if (!(release > 0 && release < clipDur)) return fallback();
          const follow = unit((clipT - release) / (clipDur - release));
          grenade = 1 - follow * follow * (3 - 2 * follow);
          break;
        }
        default:
          return fallback();
      }
    }

    // sinceFire also restarts on dry fire. Only combat.fire may start a
    // bolt cycle, and the same gun in a fresh respawn slot must start clean.
    const fired = pending === weaponId && (!pendingSlot || pendingSlot === slot) && action === 'ready';
    pending = pendingSlot = null;
    if (weaponId !== 'm200' || action !== 'ready') reset();
    else if (fired) {
      boltSlot = slot;
      age = 0;
    } else if (slot === boltSlot) {
      const elapsed = Number.isFinite(arsenal.sinceFire) ? arsenal.sinceFire : age + dt;
      if (elapsed >= age && elapsed < boltCycle.duration) age = elapsed;
      else reset();
    } else reset();

    state.fired = fired;
    state.shotAge = age;
    // adsK already includes the native easing and M200 unscoping.
    state.ads = unit(player.adsK);
    state.move = player.e?.onGround === false ? 0 : unit(player.speed / 5);
    state.slide = slide;
    state.melee = melee;
    state.sprint = !slide && !!player.sprinting && player.stance === 'stand' && action === 'ready' &&
      state.move > 0 && state.ads < .3 && !arsenal.triggerDown && !arsenal.adsHeld && !fired;
    state.draw = draw;
    state.grenade = grenade;
    state.reloading = action === 'reload';
    state.reloadProgress = reloadProgress;
    return state;
  }

  return { sample, reset, fire(id, slot) { pending = id; pendingSlot = slot; } };
}
