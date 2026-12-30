import { clamp, localXZ } from './simulation.js';

// Reliable, bounded pane state; never infer permanent destruction from a
// cosmetic shot. Native glass supplies the meshes, shards, sounds and cascade.
// Panes authored in a rotated local frame (yaw / ox / oz, e.g. the school bus
// parked at an angle) cannot use the native axis-aligned renderer, so they are
// drawn by the small in-repo mesh below and share the same server schema.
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

// Shared material for the rotated panes; the native system owns its own. THREE
// is injected by the caller (the browser has no bare 'three' specifier), so the
// material is cached per renderer and keeps the last environment it was given.
const rotatedMaterials = new WeakMap();
let rotatedEnv = null, rotatedEnvIntensity = 1.15;
function rotatedMaterial(THREE, template) {
  let entry = rotatedMaterials.get(THREE);
  if (!entry || entry.template !== template) {
    // A rotated pane must look like the native panes of the same map (the
    // hotel's glass), so the native material is the template; the fallback
    // matches the values the native renderer ships with.
    const material = template?.isMeshStandardMaterial
      ? template.clone()
      : new THREE.MeshStandardMaterial({
        color: 0xb9d2d8, roughness: 0.035, metalness: 0, transparent: true, opacity: 0.13,
        side: THREE.DoubleSide, depthWrite: false,
      });
    material.name = 'map-glass-rotated';
    if (rotatedEnv) { material.envMap = rotatedEnv; material.envMapIntensity = rotatedEnvIntensity; }
    entry = { template, material };
    rotatedMaterials.set(THREE, entry);
  }
  return entry.material;
}
function setRotatedEnvironment(envMap, intensity) {
  rotatedEnv = envMap;
  rotatedEnvIntensity = intensity;
  for (const pane of rotatedPanes.values()) {
    const material = pane.mesh.material;
    material.envMap = envMap;
    material.envMapIntensity = intensity;
    material.needsUpdate = true;
  }
}

// Rotated panes of the currently mounted map, shared by the scene mount (any
// mode) and the online state sync, so a map never draws them twice.
const rotatedPanes = new Map();

function mountRotated(defs, scene, THREE, template) {
  if (!scene?.add) return;
  if (!THREE && defs.some(paneRotated)) throw Error('斜向玻璃缺少渲染器接口。');
  for (const [id, pane] of rotatedPanes) {
    if (!defs.some(d => d.id === id && paneRotated(d))) {
      pane.dispose();
      rotatedPanes.delete(id);
    }
  }
  for (const def of defs) {
    if (!paneRotated(def)) continue;
    const old = rotatedPanes.get(def.id);
    if (old && old.def === def && old.mesh.parent === scene) continue;
    old?.dispose();
    const pane = new RotatedPane(def, THREE, template);
    scene.add(pane.mesh);
    rotatedPanes.set(def.id, pane);
  }
}

function disposeRotated() {
  setRotatedEnvironment(null, 1.15);
  for (const pane of rotatedPanes.values()) pane.dispose();
  rotatedPanes.clear();
}

// One quad per cell in the pane's own frame; the server mask zeroes dead cells.
class RotatedPane {
  constructor(def, THREE, template) {
    this.def = def;
    this.axis = def.axis;
    this.support = def.support;
    this.cos = Math.cos(def.yaw || 0);
    this.sin = Math.sin(def.yaw || 0);
    this.THREE = THREE;
    this.total = def.nx * def.ny;
    this.alive = new Uint8Array(this.total).fill(1);
    this.count = this.total;
    this.gone = false;
    const w = def.a1 - def.a0, h = def.y1 - def.y0;
    const positions = new Float32Array(this.total * 18);
    for (let j = 0; j < def.ny; j++) {
      for (let i = 0; i < def.nx; i++) {
        const k = (j * def.nx + i) * 18;
        const a0 = def.a0 + i * w / def.nx, a1 = def.a0 + (i + 1) * w / def.nx;
        const y0 = def.y0 + j * h / def.ny, y1 = def.y0 + (j + 1) * h / def.ny;
        const quad = [a0, y0, a1, y0, a1, y1, a0, y0, a1, y1, a0, y1];
        for (let n = 0; n < 6; n++) {
          const a = quad[n * 2], y = quad[n * 2 + 1];
          positions[k + n * 3] = def.axis === 0 ? def.pos : a;
          positions[k + n * 3 + 1] = y;
          positions[k + n * 3 + 2] = def.axis === 0 ? a : def.pos;
        }
      }
    }
    this.home = positions.slice();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    this.mesh = new THREE.Mesh(geometry, rotatedMaterial(THREE, template));
    this.mesh.name = 'glass-rotated-' + def.id;
    this.mesh.position.set(def.ox || 0, 0, def.oz || 0);
    this.mesh.rotation.y = def.yaw || 0;
    this.mesh.layers?.set?.(1);
    this.mesh.userData.ghRender = { castShadow: false, receiveShadow: false };
  }
  worldPoint(a, y) {
    const def = this.def, lx = def.axis === 0 ? def.pos : a, lz = def.axis === 0 ? a : def.pos;
    return new this.THREE.Vector3((def.ox || 0) + lx * this.cos + lz * this.sin,
      y, (def.oz || 0) - lx * this.sin + lz * this.cos);
  }
  localPoint(x, z) {
    return this.localDirection(x - (this.def.ox || 0), z - (this.def.oz || 0));
  }
  localDirection(x, z) {
    return [x * this.cos - z * this.sin, x * this.sin + z * this.cos];
  }
  cell(a, y) {
    const { nx, ny, a0, a1, y0, y1 } = this.def;
    const u = clamp(Math.floor((a - a0) * nx / (a1 - a0)), 0, nx - 1);
    const v = clamp(Math.floor((y - y0) * ny / (y1 - y0)), 0, ny - 1);
    return v * nx + u;
  }
  rayHit(x, y, z, dx, dy, dz, limit) {
    if (this.gone) return null;
    const { axis, pos, a0, a1, y0, y1 } = this.def;
    const plane = axis === 0 ? 0 : 1, along = 1 - plane;
    const origin = this.localPoint(x, z), dir = this.localDirection(dx, dz);
    if (Math.abs(dir[plane]) < 1e-6) return null;
    const t = (pos - origin[plane]) / dir[plane];
    if (t <= .001 || t >= limit) return null;
    const a = origin[along] + dir[along] * t, height = y + dy * t;
    if (a < a0 || a > a1 || height < y0 || height > y1 || !this.alive[this.cell(a, height)]) return null;
    return { t, a, y: height, pane: this };
  }
  localDamage(a, y, dir, hooks, power = 1, shatter = false) {
    if (this.gone) return;
    const { a0, a1, y0, y1, nx, ny, support } = this.def;
    const impact = { a, y, dir: [dir.x, dir.y, dir.z] };
    if (shatter) {
      this.col.off = true;
      this.apply({ broken: true }, null, true, impact, hooks);
      return;
    }
    const cw = (a1 - a0) / nx, ch = (y1 - y0) / ny;
    const radius = (.13 + Math.random() * .11) * power, target = this.cell(a, y);
    const intact = this.alive.slice();
    for (let i = 0; i < intact.length; i++) {
      const distance = Math.hypot(a0 + (i % nx + .5) * cw - a, y0 + (Math.floor(i / nx) + .5) * ch - y);
      const noise = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
      if (i === target || distance < radius * (.7 + .6 * noise)) intact[i] = 0;
    }
    // Drop fragments no longer connected to their frame or bottom edge.
    const supported = new Uint8Array(this.total), todo = [];
    const visit = i => {
      if (intact[i] && !supported[i]) { supported[i] = 1; todo.push(i); }
    };
    for (let x = 0; x < nx; x++) {
      visit(x);
      if (support === 'frame') visit((ny - 1) * nx + x);
    }
    if (support === 'frame') {
      for (let y = 0; y < ny; y++) { visit(y * nx); visit(y * nx + nx - 1); }
    }
    let count = 0;
    while (todo.length) {
      const i = todo.pop(), x = i % nx, y = Math.floor(i / nx);
      count++;
      if (x > 0) visit(i - 1);
      if (x + 1 < nx) visit(i + 1);
      if (y > 0) visit(i - nx);
      if (y + 1 < ny) visit(i + nx);
    }
    const broken = count < this.total * .42;
    const mask = new Uint8Array(Math.ceil(this.total / 8));
    for (let i = 0; i < supported.length; i++) if (!supported[i]) mask[i >> 3] |= 1 << (i & 7);
    this.col.off = broken;
    this.apply({ broken }, mask, true, impact, hooks);
  }
  apply(state, mask, audible, impact, hooks) {
    const def = this.def, attr = this.mesh.geometry.attributes.position, arr = attr.array;
    const dir = Array.isArray(impact.dir) && impact.dir.every(Number.isFinite) ? impact.dir : [0, 0, 1];
    const point = this.worldPoint(Number.isFinite(impact.a) ? impact.a : (def.a0 + def.a1) / 2,
      Number.isFinite(impact.y) ? impact.y : (def.y0 + def.y1) / 2);
    const burst = () => {
      hooks?.audio?.glassCrack?.(point);
      hooks?.fx?.chips?.(point.x, point.y, point.z, dir[0] * .6, .2, dir[2] * .6, 5, [.85, .95, 1], { speed: 3 });
      hooks?.fx?.glassBurst?.(point, new this.THREE.Vector3(dir[0], dir[1], dir[2]), .3);
    };
    if (state.broken) {
      if (audible && !this.gone) burst();
      arr.fill(0); attr.needsUpdate = true;
      this.alive.fill(0); this.count = 0; this.gone = true;
      return;
    }
    if (this.gone) return;
    let changed = false;
    for (let i = 0; i < this.total; i++) {
      if ((mask[i >> 3] & (1 << (i & 7))) && this.alive[i]) {
        this.alive[i] = 0; this.count--; changed = true;
        arr.fill(0, i * 18, i * 18 + 18);
      }
    }
    if (changed) attr.needsUpdate = true;
    if (audible) burst();
  }
  reset() {
    this.alive.fill(1); this.count = this.total; this.gone = false;
    if (this.col) this.col.off = false;
    const attr = this.mesh.geometry.attributes.position;
    attr.array.set(this.home); attr.needsUpdate = true;
  }
  dispose() {
    this.mesh.parent?.remove?.(this.mesh);
    this.mesh.geometry.dispose();
  }
}

// Authored panes share the same hit interface as the native axis-aligned
// panes. The scene already owns their meshes; only training installs input.
export function attachRotatedTrainingGlass(glass, defs, addCollider) {
  const panes = defs.filter(paneRotated).map(def => {
    const pane = rotatedPanes.get(def.id);
    if (pane?.def !== def) throw Error('训练地图的旋转玻璃未加载。');
    return pane;
  });
  if (!panes.length) return () => {};
  for (const pane of panes) pane.col = addCollider(pane.def, pane);
  const methods = {
    raycast(x, y, z, dx, dy, dz, limit, hit) {
      const nativeHit = original.raycast.call(this, x, y, z, dx, dy, dz, limit, hit);
      let closest;
      for (const pane of panes) {
        const candidate = pane.rayHit(x, y, z, dx, dy, dz, closest?.t ?? (nativeHit ? hit.t : limit));
        if (candidate) closest = candidate;
      }
      if (!closest) return nativeHit;
      Object.assign(hit, closest);
      return true;
    },
    hit(pane, a, y, dir, power) {
      if (pane instanceof RotatedPane) pane.localDamage(a, y, dir, this.hooks, power);
      else original.hit.call(this, pane, a, y, dir, power);
    },
    bodyHit(pane, x, y, z, vx, vy, vz, force) {
      if (!(pane instanceof RotatedPane)) return original.bodyHit.call(this, pane, x, y, z, vx, vy, vz, force);
      if (pane.gone) return true;
      const { axis, a0, a1, y0, y1 } = pane.def;
      const [lx, lz] = pane.localPoint(x, z);
      const speed = Math.abs(pane.localDirection(vx, vz)[axis === 0 ? 0 : 1]);
      if (!force && speed < 4.6 && pane.count >= pane.total * .8) return false;
      const length = Math.hypot(vx, vy, vz) || 1;
      pane.localDamage(clamp(axis === 0 ? lz : lx, a0, a1), clamp(y, y0, y1),
        { x: vx / length, y: vy / length, z: vz / length }, this.hooks, 1, true);
      return true;
    },
    blast(point, radius) {
      original.blast.call(this, point, radius);
      for (const pane of panes) {
        if (pane.gone) continue;
        const { axis, a0, a1, y0, y1 } = pane.def;
        const [x, z] = pane.localPoint(point.x, point.z);
        const a = clamp(axis === 0 ? z : x, a0, a1), y = clamp(point.y, y0, y1);
        const offset = pane.worldPoint(a, y).sub(point);
        const distance = offset.length();
        if (distance <= radius) pane.localDamage(a, y, offset.normalize(), this.hooks, 2.2, distance < radius * .7);
      }
    },
    reset() {
      original.reset.call(this);
      for (const pane of panes) pane.reset();
    },
  };
  const original = Object.fromEntries(Object.keys(methods).map(key => [key, glass[key]]));
  Object.assign(glass, methods);
  return () => {
    Object.assign(glass, original);
    for (const pane of panes) pane.col = null;
  };
}

// Mounts a GLTF map's authored destructible glass panes onto the shared native
// GlassSystem (single InstancedMesh draw call + shared shard buffer), restoring
// the previous map's panes, mesh, world reference and reflections on dispose.
export function mountMapGlass(glass, scene, defs, { envMap = null, envMapIntensity = 1.15, colliders = null, THREE = null } = {}) {
  if (!glass?.addPane || !glass?.build) return null;
  const prevPanes = glass.panes;
  const prevIntact = glass.intact;
  const prevWorld = glass.world;
  const prevShardsVisible = glass.shards?.visible;
  const prevEnvMap = glass.material?.envMap;
  const prevEnvIntensity = glass.material?.envMapIntensity;
  const hasDefs = Array.isArray(defs) && defs.length > 0;
  let mountedIntact = null;
  let disposed = false;

  const groundAt = Array.isArray(colliders) ? (x, z, maxY) => {
    let best = -Infinity;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.noMove) continue;
      if (c.max[1] > maxY || c.max[1] <= best) continue;
      const [lx, lz] = localXZ(c, x, z);
      if (lx >= c.min[0] && lx <= c.max[0] && lz >= c.min[2] && lz <= c.max[2]) {
        best = c.max[1];
      }
    }
    return best;
  } : (x, z, maxY) => prevWorld?.groundAt?.(x, z, maxY) ?? -Infinity;

  const proxyWorld = { addCollider: () => ({ off: false }), groundAt };
  const setEnvironment = nextEnvMap => {
    if (disposed || !nextEnvMap) return;
    if (glass.material) {
      glass.material.envMap = nextEnvMap;
      glass.material.envMapIntensity = envMapIntensity;
      glass.material.needsUpdate = true;
    }
    setRotatedEnvironment(nextEnvMap, envMapIntensity);
  };

  try {
    glass.reset?.();
    if (prevIntact) prevIntact.visible = false;
    if (!hasDefs) {
      if (glass.shards) glass.shards.visible = false;
    } else {
      glass.panes = [];
      glass.world = proxyWorld;
      // Rotated panes are drawn by RotatedPane; the native system only takes axis-aligned ones.
      for (const pane of defs.filter(p => !paneRotated(p))) {
        const axis = (pane.axis === 0 || pane.axis === 'x') ? 'x' : 'z';
        const cell = pane.nx > 0 ? (pane.a1 - pane.a0) / pane.nx : 0.2;
        const added = glass.addPane({
          axis, pos: pane.pos, a0: pane.a0, a1: pane.a1,
          y0: pane.y0, y1: pane.y1, support: pane.support || 'frame', cell,
        });
        if (added && pane.nx > 0 && pane.ny > 0 && (added.nx !== pane.nx || added.ny !== pane.ny)) {
          added.nx = pane.nx;
          added.ny = pane.ny;
          added.count = pane.nx * pane.ny;
          added.total = pane.nx * pane.ny;
        }
      }
      glass.build();
      mountRotated(defs, scene, THREE, glass.material);
      mountedIntact = glass.intact;
      if (mountedIntact) {
        mountedIntact.layers?.set?.(1);
        mountedIntact.visible = true;
      }
      if (glass.shards) {
        glass.shards.layers?.set?.(1);
        glass.shards.visible = true;
      }
      setEnvironment(envMap);
    }
  } catch (failure) {
    glass.panes = prevPanes;
    glass.intact = prevIntact;
    glass.world = prevWorld;
    if (prevIntact) prevIntact.visible = true;
    if (glass.shards && prevShardsVisible !== undefined) glass.shards.visible = prevShardsVisible;
    throw failure;
  }

  return {
    setEnvironment,
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeRotated();
      if (hasDefs) {
        try { glass.reset?.(); } catch {}
        if (mountedIntact) {
          try { scene?.remove?.(mountedIntact); } catch {}
          try { mountedIntact.geometry?.dispose?.(); } catch {}
          try { mountedIntact.dispose?.(); } catch {}
        }
      }
      glass.panes = prevPanes;
      glass.intact = prevIntact;
      glass.world = prevWorld;
      if (prevIntact) prevIntact.visible = true;
      if (glass.shards && prevShardsVisible !== undefined) glass.shards.visible = prevShardsVisible;
      if (glass.material) {
        glass.material.envMap = prevEnvMap;
        if (prevEnvIntensity !== undefined) glass.material.envMapIntensity = prevEnvIntensity;
        glass.material.needsUpdate = true;
      }
      if (prevIntact) {
        try { glass.reset?.(); } catch {}
      }
    },
  };
}

// Both renderers consume the same ordered, reliable room snapshots and
// incremental pane updates. They own only resetRendering() and render().
export class GlassState {
  constructor() {
    this.states = new Map();
    this.round = -1; this.revision = -1;
  }
  begin(round) {
    this.round = round; this.revision = -1; this.states.clear();
    this.resetRendering();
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
    this.render(state, audible, impact);
  }
}

export function decodeGlassMask(def, state) {
  try {
    const mask = Uint8Array.from(atob(state.mask), c => c.charCodeAt(0));
    if (mask.length === Math.ceil(def.nx * def.ny / 8)) return mask;
  } catch {}
  return null;
}

export class OnlineGlass extends GlassState {
  constructor(native, THREE) {
    super();
    this.native = native; this.THREE = THREE;
    this.defs = []; this.boxes = [];
    this.nativeIndex = new Map();
    if (!native) return;
    this.original = Object.fromEntries(['hit', 'shatter', 'bodyHit', 'blast'].map(key => [key, native[key]]));
    this.visible = [native.intact?.visible, native.shards?.visible];
    // Props/ragdolls may touch glass locally, but cannot change a room's state.
    native.hit = native.shatter = native.blast = () => {};
    native.bodyHit = pane => !!(pane.gone || pane.col.off);
    native.reset();
  }
  resetRendering() {
    this.native?.reset();
    for (const box of this.boxes) box.noMove = false;
    for (const pane of rotatedPanes.values()) pane.reset();
  }
  attach(room, defs, boxes) {
    this.receive(room); this.defs = defs; this.boxes = boxes;
    // Rotated panes are drawn in-repo (shared with the scene mount); axis-aligned ones stay on the native system.
    const aligned = defs.filter(p => !paneRotated(p));
    mountRotated(defs, this.native?.scene, this.THREE, this.native?.material);
    this.nativeIndex = new Map(aligned.map((d, i) => [d.id, i]));
    // Render whenever the active map mounted panes matching the server schema.
    this.renderable = aligned.length > 0 && this.native?.panes.length === aligned.length &&
      aligned.every((d, i) => ['axis', 'pos', 'a0', 'a1', 'y0', 'y1', 'nx', 'ny'].every(k => Math.abs(d[k] - this.native.panes[i][k]) < 1e-6));
    this.resetRendering();
    if (this.native) {
      this.native.intact.visible = !!this.renderable;
      this.native.shards.visible = !!this.renderable;
    }
    for (const state of this.states.values()) this.render(state, false);
  }
  render(state, audible, impact = {}) {
    const def = this.defs[state.id], box = this.boxes[state.id];
    if (!def || !box) return;
    const mask = state.broken ? null : decodeGlassMask(def, state);
    if (!state.broken && !mask) return;
    box.noMove = state.broken;
    const local = rotatedPanes.get(state.id);
    if (local) {
      local.apply(state, mask, audible, impact, this.native?.hooks);
      return;
    }
    if (!this.renderable) return;
    const g = this.native, p = g.panes[this.nativeIndex.get(state.id)];
    const a = Number.isFinite(impact.a) ? impact.a : (p.a0 + p.a1) / 2;
    const y = Number.isFinite(impact.y) ? impact.y : (p.y0 + p.y1) / 2;
    const dir = new this.THREE.Vector3(...(Array.isArray(impact.dir) && impact.dir.every(Number.isFinite) ? impact.dir : [0, 0, 1]));
    if (state.broken) {
      if (audible) this.original.shatter.call(g, p, a, y, dir, impact.radius > 0 ? .5 : impact.power || 1);
      else {
        if (p.mesh) { g.scene.remove(p.mesh); p.mesh.geometry.dispose(); p.mesh = null; }
        p.gone = true; p.cascade = null; p.col.off = true; p.count = 0;
        g.intact.setMatrixAt(p.id, new this.THREE.Matrix4().makeScale(0, 0, 0));
        g.intact.instanceMatrix.needsUpdate = true;
      }
      return;
    }
    if (p.gone || p.cascade) return;
    g._ensure(p);
    const radius = impact.radius || 0, power = impact.power || 1, speed = 2.2 + 2.2 * power;
    for (let i = 0; i < p.total; i++) {
      if ((mask[i >> 3] & (1 << (i & 7))) && p.alive[i]) {
        if (audible) g._breakCell(p, i, dir.x * speed, dir.y * speed * .5, dir.z * speed, 1.2);
        else { p.alive[i] = 0; p.count--; p.mesh.geometry.attributes.position.array.fill(0, i * 18, i * 18 + 18); }
      } else if (p.alive[i] && radius > 0) {
        const distance = Math.hypot(p.a0 + (i % p.nx + .5) * p.w / p.nx - a, p.y0 + (Math.floor(i / p.nx) + .5) * p.h / p.ny - y);
        const edge = radius * (.7 + .6 * (Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1));
        p.crack[i] = Math.max(p.crack[i], Math.max(0, Math.min(1, 1 - (distance - edge) / (radius * 2.6))));
      }
    }
    g._commit(p);
    if (audible) {
      const point = new this.THREE.Vector3(p.axis === 0 ? p.pos : a, y, p.axis === 2 ? p.pos : a);
      if (g.time - g._lastCrack > .04) { g.hooks.audio.glassCrack(point); g._lastCrack = g.time; }
      g.hooks.fx.chips(point.x, point.y, point.z, dir.x * .6, .2, dir.z * .6, 5, [.85, .95, 1], { speed: 3 });
      g.hooks.fx.glassBurst?.(point, dir, .3);
    }
  }
  dispose() {
    disposeRotated();
    if (this.native) {
      Object.assign(this.native, this.original); this.native.reset();
      [this.native.intact.visible, this.native.shards.visible] = this.visible;
    }
    this.states.clear(); this.defs = []; this.boxes = [];
  }
}
