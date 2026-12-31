// Shared by collision prediction and both glass renderers. Pane coordinates
// can be authored in a rotated local frame (yaw / ox / oz).
export const paneRotated = p => !!(p && (p.yaw || p.ox || p.oz));

export function glassCollider(p) {
  if (!paneRotated(p)) {
    return { min: p.axis === 0 ? [p.pos - .035, p.y0, p.a0] : [p.a0, p.y0, p.pos - .035],
      max: p.axis === 0 ? [p.pos + .035, p.y1, p.a1] : [p.a1, p.y1, p.pos + .035],
      noMove: false, noRay: true, surf: 'glass', paneId: p.id };
  }
  // Rotated pane: the box keeps its extents in the pane's own frame and turns
  // about its world-space centre, like the yawed colliders the bakers emit.
  const yaw = p.yaw || 0, half = (p.a1 - p.a0) / 2;
  const cl = p.axis === 0 ? [p.pos, (p.a0 + p.a1) / 2] : [(p.a0 + p.a1) / 2, p.pos];
  const h = p.axis === 0 ? [.035, half] : [half, .035];
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const cx = (p.ox || 0) + cl[0] * cs + cl[1] * sn, cz = (p.oz || 0) - cl[0] * sn + cl[1] * cs;
  return { min: [cx - h[0], p.y0, cz - h[1]], max: [cx + h[0], p.y1, cz + h[1]], noMove: false, noRay: true, surf: 'glass', paneId: p.id, yaw };
}
export function validGlass(defs = []) {
  return Array.isArray(defs) && defs.length <= 512 && defs.every((p, i) => p && p.id === i &&
    [0, 2].includes(p.axis) && [p.pos, p.a0, p.a1, p.y0, p.y1].every(v => Number.isFinite(v) && Math.abs(v) <= 10000) &&
    [p.yaw ?? 0, p.ox ?? 0, p.oz ?? 0].every(v => Number.isFinite(v) && Math.abs(v) <= 10000) &&
    p.a1 > p.a0 && p.y1 > p.y0 && ['frame', 'bottom'].includes(p.support) &&
    Number.isInteger(p.nx) && Number.isInteger(p.ny) && p.nx >= 2 && p.ny >= 2 && p.nx <= 128 && p.ny <= 128 && p.nx * p.ny <= 4096) &&
    defs.reduce((n, p) => n + p.nx * p.ny, 0) <= 65536;
}

// Only authoritative room snapshots and ordered pane events can remove
// glass. Consumers can observe resets and changes via the optional hooks.
export class GlassState {
  constructor() {
    this.states = new Map();
    this.round = -1; this.revision = -1;
  }
  begin(round) {
    this.round = round; this.revision = -1; this.states.clear();
    this.resetRendering?.();
  }
  receive(e, audible = false) {
    if (e.type === 'room') {
      const key = `${e.room}:${e.mapId}@${e.mapVersion}`;
      if (key !== this.key) { this.key = key; this.begin(e.round || 0); }
      else if (e.round > this.round) this.begin(e.round);
      if (e.round < this.round || !e.glass || e.glass.revision < this.revision) return;
      this.revision = e.glass.revision;
      for (const state of e.glass.panes || []) this.accept(state, false);
    } else if (e.type === 'round-start' && e.round > this.round) {
      this.begin(e.round);
    } else if (e.type === 'glass' && e.round === this.round && e.revision > this.revision) {
      this.revision = e.revision; this.accept(e.pane, audible, e);
    }
  }
  accept(state, audible, impact) {
    if (!state || !Number.isInteger(state.id) || state.id < 0 || state.id >= 512 || typeof state.broken !== 'boolean') return;
    const old = this.states.get(state.id);
    this.states.set(state.id, state);
    if (old?.broken === state.broken && old?.mask === state.mask) return;
    this.render?.(state, audible, impact);
  }
}

export function decodeGlassMask(def, state) {
  try {
    const mask = Uint8Array.from(atob(state.mask), c => c.charCodeAt(0));
    if (mask.length === Math.ceil(def.nx * def.ny / 8)) return mask;
  } catch {}
  return null;
}

// World indexes these boxes once. Toggle movement without rebuilding the
// static collision grid or making cosmetic bullet holes passable.
export class PaneCollisions extends GlassState {
  constructor(defs) {
    super();
    this.boxes = defs.map(glassCollider);
  }
  resetRendering() {
    for (const box of this.boxes) box.noMove = false;
  }
  render(pane) {
    const box = this.boxes[pane.id];
    if (box) box.noMove = pane.broken;
  }
}
