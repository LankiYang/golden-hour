import { setRoomActions, restoreNativeActions } from './action-policy.js';
import { createGrenadeView } from './solo-grenades.js';
import { clamp } from './simulation.js';

// The local renderer knows the animation action, stock field and effects.
// Only the room grants equipment and accepts a release.
const equipment = new Map([
  ['frag', {
    action: 'grenade', stock: 'grenades', cue: 'grenade_throw',
    createView: createGrenadeView, trajectory: 'grenade', receipt: 'grenade-stock',
  }],
]);

export class SessionEquipment {
  constructor(engine) {
    this.engine = engine;
    this.slots = new Map();
  }

  configure(state, modeActions = []) {
    // A roster refresh must not discard a flight, held input or spent stock.
    const previous = this.slots;
    this.slots = new Map();
    // Older cached solo workers published one numeric allowance.
    this.legacy = state?.equipment === undefined;
    const grants = this.legacy ? [{ id: 'frag', perLife: state?.grenadesPerLife }] : state.equipment;
    for (const grant of Array.isArray(grants) ? grants : []) {
      const spec = equipment.get(grant?.id);
      if (!spec || !Number.isSafeInteger(grant.perLife) || grant.perLife <= 0 || this.slots.has(spec.action)) continue;
      const slot = previous.get(spec.action);
      this.slots.set(spec.action, slot?.spec === spec && slot.limit === grant.perLife ? slot : {
        id: grant.id, spec, limit: grant.perLife, remaining: 0, view: spec.createView(this.engine),
      });
    }
    for (const [action, slot] of previous) {
      if (this.slots.get(action) === slot) continue;
      slot.view.reset();
      this.engine.ctx.arsenal[slot.spec.stock] = 0;
    }
    if (this.engine.input) setRoomActions(this.engine.input, [...modeActions, ...this.slots.keys()]);
  }

  resetArsenal(primary, respawn) {
    const { arsenal } = this.engine.ctx;
    arsenal.reset(primary);
    // Native reset grants default equipment. A weapon change in a room
    // must keep the acknowledged stock, and an unequipped slot stays empty.
    for (const spec of equipment.values()) arsenal[spec.stock] = 0;
    for (const slot of this.slots.values()) {
      if (respawn) slot.remaining = slot.limit;
      arsenal[slot.spec.stock] = slot.remaining;
    }
  }

  release(action) {
    const { active, net, phase, game, player, room } = this.engine;
    const slot = this.slots.get(action);
    if (!slot?.remaining || !active || !net.writer || phase !== 'live' || game.state !== 'playing' || !player.alive) return;
    const { x, y, z } = player.viewDir;
    const command = this.legacy ? { type: 'throw-grenade' } : { type: 'use-equipment', equipment: slot.id };
    net.send({ ...command, round: room.round,
      yaw: Math.atan2(-x, -z), pitch: Math.asin(clamp(y, -1, 1)) }).catch(() => {});
  }

  event(e) {
    const { phase, room, ctx } = this.engine;
    if (phase !== 'live' || (e.round != null && e.round !== room?.round)) return;
    for (const slot of this.slots.values()) {
      if (e.equipment != null && e.equipment !== slot.id) continue;
      if (e.type === slot.spec.trajectory) slot.view.event(e);
      if (e.type !== slot.spec.receipt || !Number.isSafeInteger(e.remaining) ||
          e.remaining < 0 || e.remaining >= slot.remaining) continue;
      slot.remaining = ctx.arsenal[slot.spec.stock] = e.remaining;
      ctx.audio.foley(slot.spec.cue);
    }
  }

  hudState(state) {
    for (const { view } of this.slots.values()) state = view.hudState(state);
    return state;
  }
  update(dt) {
    for (const { view } of this.slots.values()) view.update(dt);
  }
  reset() {
    for (const { view } of this.slots.values()) view.reset();
  }
  dispose() {
    this.reset();
    this.slots.clear();
    restoreNativeActions(this.engine.input);
  }
}
