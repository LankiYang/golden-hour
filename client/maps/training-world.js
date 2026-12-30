import { attachRotatedTrainingGlass, glassCollider, paneRotated } from '../glass.js';
import { World, canClimb, clamp, colliderBoundsXZ, colliderOverlaps, localXZ, wallSlide } from '../simulation.js';

// K9's hotel graph is small enough for a precomputed all-pairs table. The
// asset maps have thousands of nodes, so compute routes only to active goals.
export function trainingRoutes(nodes) {
  const incoming = nodes.map(() => []);
  for (const node of nodes) for (const link of node.links) incoming[link.to].push({ from: node.i, cost: link.c });
  const emptyRow = () => ({
    distance: new Float32Array(incoming.length).fill(1e9),
    next: new Int16Array(incoming.length).fill(-1),
  });
  const rows = new Map();
  let unreachable;
  return {
    row(goal) {
      if (!Number.isInteger(goal) || goal < 0 || goal >= incoming.length) return unreachable ??= emptyRow();
      if (rows.has(goal)) {
        const row = rows.get(goal);
        rows.delete(goal);
        rows.set(goal, row);
        return row;
      }
      const row = emptyRow();
      const { distance, next } = row;
      distance[goal] = 0;
      next[goal] = goal;
      const heap = [[goal, 0]];
      while (heap.length) {
        const [to, cost] = heap[0], last = heap.pop();
        if (heap.length) {
          let i = 0, child = 1;
          while (child < heap.length) {
            if (child + 1 < heap.length && heap[child + 1][1] < heap[child][1]) child++;
            if (last[1] <= heap[child][1]) break;
            heap[i] = heap[child];
            i = child;
            child = i * 2 + 1;
          }
          heap[i] = last;
        }
        if (cost > distance[to]) continue;
        for (const edge of incoming[to]) {
          const candidate = Math.fround(cost + edge.cost);
          if (candidate >= distance[edge.from]) continue;
          distance[edge.from] = candidate;
          next[edge.from] = to;
          let i = heap.length;
          while (i > 0) {
            const parent = (i - 1) >> 1;
            if (heap[parent][1] <= candidate) break;
            heap[i] = heap[parent];
            i = parent;
          }
          heap[i] = [edge.from, candidate];
        }
      }
      if (rows.size >= 8) rows.delete(rows.keys().next().value);
      rows.set(goal, row);
      return row;
    },
  };
}

const skin = 0.001, epsilon = 0.0001;

// Index the enclosing bounds in the native grid, then test the authored shape
// in its own frame. Unrotated training maps keep the native movement path.
function addMapCollider(world, shape, pane = null) {
  const [x0, x1, z0, z1] = colliderBoundsXZ(shape);
  const { min, max, noMove, noRay, water } = shape;
  return world.addCollider(x0, min[1], z0, x1, max[1], z1, shape.surf || 'concrete',
    { noMove, noRay, water, pane, shape });
}

function horizontalContact(shape, x, z, axis, delta, radius) {
  const [lx, lz] = localXZ(shape, x, z);
  const [endX, endZ] = localXZ(shape, x + (axis === 0 ? delta : 0), z + (axis === 2 ? delta : 0));
  let entry = -Infinity, exit = Infinity;
  for (const [start, end, i] of [[lx, endX, 0], [lz, endZ, 2]]) {
    const low = shape.min[i] - radius + epsilon, high = shape.max[i] + radius - epsilon;
    const change = end - start;
    if (Math.abs(change) < 1e-10) {
      if (start <= low || start >= high) return null;
      continue;
    }
    const a = (low - start) / change, b = (high - start) / change;
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  // Let actors that start inside a box move out, as in the native world.
  return entry >= 0 && entry <= 1 && entry < exit ? entry : null;
}

function moveAxis(actor, axis, delta, onPane) {
  if (!delta) return null;
  const { x, y, z, r, h } = actor;
  const endX = x + (axis === 0 ? delta : 0), endZ = z + (axis === 2 ? delta : 0);
  const candidates = this.query(Math.min(x, endX) - r, Math.min(z, endZ) - r,
    Math.max(x, endX) + r, Math.max(z, endZ) + r);
  const contacts = [];
  for (const col of candidates) {
    if (col.off || col.noMove) continue;
    let t;
    if (axis === 1) {
      if (!colliderOverlaps(col.shape, x, z, r)) continue;
      const edge = delta > 0 ? col.y0 - h : col.y1;
      const depth = (edge - y) * Math.sign(delta);
      if (depth > Math.abs(delta) || depth < -0.5 ||
          (delta > 0 ? y >= col.y1 - epsilon : y + h <= col.y0 + epsilon)) continue;
      t = Math.max(0, depth / Math.abs(delta));
    } else {
      if (y + h <= col.y0 + epsilon || y >= col.y1 - epsilon) continue;
      t = horizontalContact(col.shape, x, z, axis, delta, r);
      if (t === null) continue;
    }
    contacts.push({ col, t });
  }
  contacts.sort((a, b) => a.t - b.t);
  const key = axis === 0 ? 'x' : axis === 1 ? 'y' : 'z';
  for (const { col, t } of contacts) {
    actor[key] += delta * t;
    if (col.pane && (!onPane || onPane(col.pane, axis, delta))) {
      actor[key] -= delta * t;
      continue;
    }
    if (axis === 1) actor.y = delta > 0 ? col.y0 - h - skin : col.y1 + skin;
    else actor[key] -= Math.sign(delta) * Math.min(Math.abs(delta) * t, skin);
    return col;
  }
  actor[key] += delta;
  return null;
}

// Native actors and K9 retain their stance, navigation, and step-up routines.
// Only their queries against imported collision data change.
function orientedQueries(colliders) {
  const rayWorld = new World(colliders);
  return {
    _axis: moveAxis,
    groundAt(x, z, y, tolerance = .05) {
      let top = -Infinity;
      this.groundCol = null;
      for (const col of this.query(x, z, x, z)) {
        if (col.off || col.noMove || col.pane || col.y1 > y + tolerance || col.y1 <= top) continue;
        const [lx, lz] = localXZ(col.shape, x, z);
        const { min, max } = col.shape;
        if (lx < min[0] || lx > max[0] || lz < min[2] || lz > max[2]) continue;
        top = col.y1;
        this.groundCol = col;
      }
      return top;
    },
    overlap(x0, y0, z0, x1, y1, z1, includePanes = false) {
      const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
      const hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
      for (const col of this.query(x0, z0, x1, z1)) {
        if (col.off || col.noMove || (col.pane && !includePanes) ||
            y1 <= col.y0 + epsilon || y0 >= col.y1 - epsilon ||
            x1 <= col.x0 + epsilon || x0 >= col.x1 - epsilon || z1 <= col.z0 + epsilon || z0 >= col.z1 - epsilon) continue;
        const { min, max, yaw = 0 } = col.shape;
        if (!yaw) return col;
        const [lx, lz] = localXZ(col.shape, x, z);
        const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
        const ex = hx * c + hz * s, ez = hx * s + hz * c;
        if (lx + ex > min[0] + epsilon && lx - ex < max[0] - epsilon &&
            lz + ez > min[2] + epsilon && lz - ez < max[2] - epsilon) return col;
      }
      return null;
    },
    raycast(x, y, z, dx, dy, dz, limit, hit, skipWater = false) {
      const result = rayWorld.raycast({ x, y, z }, { x: dx, y: dy, z: dz }, limit, { skipWater, ignoreInside: true });
      if (!result) return false;
      if (hit) Object.assign(hit, { t: result.distance, col: result.collider.nativeCol,
        nx: result.normal.x, ny: result.normal.y, nz: result.normal.z });
      return true;
    },
  };
}

// Native movement owns stepping, glass and ground snapping. Recover only
// short, level steps that lost progress against a rotated face.
function trainingMove(move, ladders, player) {
  return function (actor, dx, dy, dz, options) {
    const { x, y, z, r, h } = actor;
    if (ladders.length && actor === player.e && player.mode === 'normal' && h > 1.7) {
      // A long frame can carry a sprinter underneath a raised first rung.
      // Stop within reach before the next vertical sweep.
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / .13));
      for (let i = 0; i < steps; i++) {
        const t = i / steps;
        if (!canClimb(ladders, x + dx*t, y, z + dz*t, player.yaw, r, h)) continue;
        const { input } = player.ctx, { vel } = player;
        const forward = Number(input.any(['KeyW', 'ArrowUp'])) - Number(input.any(['KeyS', 'ArrowDown'])) +
          (input.enabled ? input.touchForward : 0);
        const right = Number(input.any(['KeyD', 'ArrowRight'])) - Number(input.any(['KeyA', 'ArrowLeft'])) +
          (input.enabled ? input.touchRight : 0);
        const speed = Math.hypot(vel.x, vel.y, vel.z);
        if (forward <= .25 || Math.abs(right) >= .5 || !speed) break;
        if (i) return move.call(this, actor, dx*t, dy, dz*t, options);
        // Native movement receives velocity times a variable time step.
        const dt = Math.hypot(dx, dy, dz) / speed;
        vel.x = vel.z = 0;
        vel.y = 4;
        return move.call(this, actor, 0, vel.y * dt, 0, options);
      }
    }
    const result = move.call(this, actor, dx, dy, dz, options);
    const wall = actor.hitWall?.shape;
    if (!wall?.yaw || Math.abs(actor.y-y) > .002 || dx*dx+dz*dz > .04) return result;
    const slide = wallSlide(wall, x, z, dx, dz, r);
    if (!slide || slide[0]**2 + slide[1]**2 <= (actor.x-x)**2 + (actor.z-z)**2 + 1e-9) return result;
    const tx = x + slide[0], tz = z + slide[1];
    let supported = !actor.onGround;
    for (const col of this.query(tx-r, tz-r, tx+r, tz+r)) {
      if (col.off || col.noMove || !colliderOverlaps(col.shape, tx, tz, r)) continue;
      if (col.y0 < actor.y+h-.002 && col.y1 > actor.y+.002) return result;
      if (Math.abs(col.y1-actor.y) < .003) supported = true;
    }
    if (supported) { actor.x = tx; actor.z = tz; }
    return result;
  };
}

// The bundle's Verlet solver treats every query result as a solid AABB.
// A rotated fence's enclosing rectangle can cover several metres of empty
// street. Keep those boxes in the spatial grid only, and resolve contacts
// in the fence's own axes. Move both Verlet samples on depenetration.
function resolveRotated(body, col) {
  const { min, max, yaw } = col.shape;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2;
  const { x, o, r } = body;
  for (let j = 0; j < body.n; j++) {
    const i = j * 3, radius = r[j], y = x[i+1];
    if (y <= min[1]-radius || y >= max[1]+radius) continue;
    const dx = x[i]-cx, dz = x[i+2]-cz;
    const u = cx + dx*c - dz*s, v = cz + dx*s + dz*c;
    let nx = u-clamp(u,min[0],max[0]), ny = y-clamp(y,min[1],max[1]), nz = v-clamp(v,min[2],max[2]);
    const d2 = nx*nx + ny*ny + nz*nz;
    if (d2 >= radius*radius) continue;
    let depth;
    if (d2 > 1e-12) {
      const d = Math.sqrt(d2);
      nx /= d; ny /= d; nz /= d;
      depth = radius-d;
    } else {
      const a = Math.min(u-min[0],max[0]-u), b = Math.min(y-min[1],max[1]-y), f = Math.min(v-min[2],max[2]-v);
      depth = radius + Math.min(a,b,f);
      if (a <= b && a <= f) nx = u < cx ? -1 : 1;
      else if (b <= f) ny = y < (min[1]+max[1])/2 ? -1 : 1;
      else nz = v < cz ? -1 : 1;
    }
    const wx = nx*c + nz*s, wz = nz*c - nx*s;
    const approach = (x[i]-o[i])*wx + (y-o[i+1])*ny + (x[i+2]-o[i+2])*wz;
    const previous = depth + Math.min(0,approach)*(1+(body.rest || 0));
    x[i] += depth*wx; x[i+1] += depth*ny; x[i+2] += depth*wz;
    o[i] += previous*wx; o[i+1] += previous*ny; o[i+2] += previous*wz;
  }
}

function trainingPhysics(physics, world, colliders) {
  const step = physics._step, rotated = [];
  // Invisible perimeter fences block physical objects even when bullet rays
  // ignore them. The player and combat ray queries retain their own flags.
  const solids = colliders.filter(box => !box.noMove).map(box => box.noRay ? {...box, noRay:false} : box);
  const projectileRay = orientedQueries(solids).raycast;
  const proxy = Object.create(world);
  proxy.query = (x0,z0,x1,z1,out) => {
    const list = world.query(x0,z0,x1,z1,out);
    if (out !== physics._cands) return list;
    let count = 0;
    for (const col of list) {
      if (!col.shape?.yaw || col.pane) list[count++] = col;
      else if (!col.off && !col.noMove) rotated.push(col);
    }
    list.length = count;
    return list;
  };
  proxy.groundAt = world.groundAt.bind(world);
  proxy.raycast = projectileRay;
  return { world: proxy, _step(body, dt, ratio) {
    rotated.length = 0;
    step.call(this,body,dt,ratio);
    if (body.dead || !rotated.length) return;
    for (const col of rotated) resolveRotated(body,col);
    this._centroid(body);
  }};
}

export function prepareTrainingWorld(engine, data) {
  const { ctx, debug } = engine;
  const { world, nav, physics, glass, match, fx } = debug;
  const k9 = match.k9;
  if (!world?.addCollider || !nav?.add || !physics?.reset || !Array.isArray(glass?.panes) ||
      !k9?.navDistance)
    throw Error('当前游戏版本不支持这张训练地图。');

  // The prototype keeps closures over these objects (physics, audio, weapons,
  // bot rigs). Swap the map-owned data behind the shared native interfaces.
  const collision = new world.constructor();
  const colliders = data.colliders.map(box => ({ ...box, nativeCol: addMapCollider(collision, box) }));
  const panes = data.glass || [];
  const pathing = new nav.constructor(world);
  for (const { pos } of data.nodes) pathing.add(...pos);
  for (const node of pathing.nodes) {
    node.links = data.nodes[node.i].links.map(to => {
      const target = pathing.nodes[to];
      return { to, c: Math.hypot(target.x - node.x, target.y - node.y, target.z - node.z) };
    });
  }
  const spawns = data.spawns.map(({ pos: [x, y, z], yaw = 0, team }) => ({ x, y, z, yaw, side: team }));
  const routes = trainingRoutes(pathing.nodes);
  const undo = [];
  const swap = (object, fields) => {
    const saved = Object.fromEntries(Object.keys(fields).map(key => [key, object[key]]));
    undo.push(() => Object.assign(object, saved));
    Object.assign(object, fields);
  };
  const clearProps = () => {
    // K9 caches node indices on actors that survive a map change.
    for (const actor of match.actors) actor._k9n = -1;
    physics.reset();
    for (const bot of match.bots) {
      bot.corpses.length = 0;
      bot.e.groundCol = bot.e.hitWall = null;
    }
    debug.player.e.groundCol = debug.player.e.hitWall = null;
    fx.reset?.();
  };
  const restore = () => { while (undo.length) undo.pop()(); };
  try {
    // Reset any remnants of the previous hotel round before hiding its props.
    clearProps();
    glass.reset();
    if (!panes.length) swap(glass, { panes: [] });
    const aligned = panes.filter(pane => !paneRotated(pane));
    if (aligned.length !== glass.panes.length)
      throw Error('训练地图的玻璃与场景配置不一致。');
    aligned.forEach((def, i) => {
      const pane = glass.panes[i];
      swap(pane, { col: addMapCollider(collision, glassCollider(def), pane) });
    });
    undo.push(attachRotatedTrainingGlass(glass, panes, (def, pane) => addMapCollider(collision, glassCollider(def), pane)));
    if (panes.length) swap(glass, { world });
    swap(ctx, { spawns, resetWorld: () => glass.reset() });
    swap(world, { cols: collision.cols, grid: collision.grid, _q: collision._q, _stamp: 0, groundCol: null });
    const ladders = colliders.filter(c => c.ladder && !c.noMove && !c.yaw);
    if (ladders.length || colliders.some(box => box.yaw) || panes.some(pane => pane.yaw)) {
      swap(world, orientedQueries(colliders));
      if (world.move) swap(world, { move: trainingMove(world.move, ladders, debug.player) });
    }
    if (physics._step) swap(physics, trainingPhysics(physics, world, colliders));
    swap(nav, { nodes: pathing.nodes, islands: [] });
    swap(k9, { nn: pathing.nodes.length, ghRoutes: routes });
  } catch (failure) {
    restore();
    throw failure;
  }
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    try { clearProps(); } finally { restore(); }
  };
}

// The native Verlet solver stores the last displacement, not velocity. Its
// variable-step correction clamps increases but allows decreases, so frame
// jitter repeatedly drains momentum in free flight. Keep only these moving
// props on a fixed clock, downstream of the active map's collision adapter.
const flightStep = 1 / 120;
export function prepareTrainingFlight({ physics, gfx, player, world }) {
  const launch = physics.throwGrenade, step = physics._step;
  const hit = {};
  physics.throwGrenade = function(model, origin, velocity, fuse, owner) {
    const body = launch.call(this, model, origin, velocity, fuse, owner);
    body.flightTime = 0;
    const {x, o} = body;
    // The view ray can ignore map boundaries. Don't spawn through a thin
    // physical boundary when the camera is right against it.
    if (owner === player && player?.eye && this.world !== world) {
      const eye = player.eye;
      const dx = x[0]-eye.x, dy = x[1]-(eye.y-.12), dz = x[2]-eye.z;
      const len = Math.hypot(dx,dy,dz);
      if (len > .001 && this.world.raycast(eye.x,eye.y-.12,eye.z,dx/len,dy/len,dz/len,len+.06,hit)) {
        const t = Math.max(0,hit.t-.06)/len;
        x[0] = eye.x+dx*t; x[1] = eye.y-.12+dy*t; x[2] = eye.z+dz*t;
        this._centroid(body);
      }
    }
    o[0] = x[0]-velocity.x*flightStep;
    o[1] = x[1]-velocity.y*flightStep;
    o[2] = x[2]-velocity.z*flightStep;
    // The native clone starts at scene origin until its first physics update.
    model.position.fromArray(x);
    model.visible = true;
    model.updateMatrixWorld(true);
    return body;
  };
  physics._step = function(body, dt, ratio) {
    if (body.type !== 'nade' || body.flightTime === undefined) return step.call(this,body,dt,ratio);
    body.flightTime += dt;
    while (body.flightTime + 1e-9 >= flightStep && !body.dead) {
      body.flightTime -= flightStep;
      step.call(this,body,flightStep,1);
    }
    if (body.dead) {
      body.obj.removeFromParent();
      return;
    }
    // Keep the silhouette legible at low resolution. The visual radius
    // never exceeds the collision radius, and normal depth testing applies.
    const camera = gfx.camera;
    const distance = Math.hypot(body.cx-camera.position.x, body.cy-camera.position.y, body.cz-camera.position.z);
    const projected = .031 * gfx.renderer.domElement.height * camera.projectionMatrix.elements[5];
    body.obj.scale.setScalar(clamp(5*distance/projected, 1, body.r[0]/.031));
  };
  return () => {
    physics.throwGrenade = launch;
    physics._step = step;
  };
}
