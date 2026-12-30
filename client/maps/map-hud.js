import { mapProfile } from './map-profiles.js';

// The native HUD remains shared; only map data and labels change per room.
// Flatten a static bounds tree in preorder. Each missed branch skips its
// entire subtree without allocating a traversal stack per HUD query.
const subtreeEnd = Symbol("subtreeEnd");
function visibilityIndex(colliders) {
  const items = colliders.filter(box => !box.noRay);
  const nodes = [];
  function append(start, end) {
    if (end - start <= 8) {
      for (let i = start; i < end; i++) nodes.push(items[i]);
      return;
    }
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let j = start; j < end; j++) {
      const box = items[j];
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], box.min[i]);
        max[i] = Math.max(max[i], box.max[i]);
      }
    }
    const node = { min, max, [subtreeEnd]: 0 };
    nodes.push(node);
    const axis = max[0] - min[0] > max[2] - min[2] ? 0 : 2;
    const pivot = min[axis] + max[axis];
    let mid = start;
    for (let j = start; j < end; j++) {
      const box = items[j];
      if (box.min[axis] + box.max[axis] < pivot) {
        items[j] = items[mid];
        items[mid++] = box;
      }
    }
    // Large spanning floors can make the spatial split very uneven.
    const margin = Math.ceil((end - start) / 8);
    if (mid < start + margin || mid > end - margin) mid = (start + end) >> 1;
    append(start, mid);
    append(mid, end);
    node[subtreeEnd] = nodes.length;
  }
  append(0, items.length);
  return nodes;
}

export function mapRaycast(colliders) {
  const nodes = visibilityIndex(colliders);
  return (x, y, z, dx, dy, dz, distance) => {
    let nearest = distance, hit = false;
    for (let i = 0; i < nodes.length;) {
      const box = nodes[i++];
      let near = 0, far = nearest;
      for (let axis = 0; axis < 3; axis++) {
        const origin = axis === 0 ? x : axis === 1 ? y : z;
        const direction = axis === 0 ? dx : axis === 1 ? dy : dz;
        if (Math.abs(direction) < 1e-9) {
          if (origin < box.min[axis] || origin > box.max[axis]) { far = -1; break; }
        } else {
          const a = (box.min[axis] - origin) / direction, b = (box.max[axis] - origin) / direction;
          near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
          if (near > far) break;
        }
      }
      if (near > far || far < 0) {
        if (box[subtreeEnd]) i = box[subtreeEnd];
      } else if (!box[subtreeEnd]) {
        nearest = near; hit = true;
        if (nearest === 0) break;
      }
    }
    return hit ? { dist: nearest } : false;
  };
}

// Hills have no single floor plane. Project a regular navigation grid onto
// the radar once at load time. Merge stacked walkways and keep thin walls
// where adjacent cells lack a two-way connection.
function drawWalkablePlan(canvas, map, nodes, step) {
  const cells = new Map();
  for (const { pos: [x, , z], links } of nodes) {
    const key = x + ',' + z;
    let cell = cells.get(key);
    if (!cell) cells.set(key, cell = { x, z });
    for (const link of links) {
      const [nx, , nz] = nodes[link].pos;
      if (nz === z && nx === x - step) cell.left = true;
      if (nz === z && nx === x + step) cell.right = true;
      if (nx === x && nz === z - step) cell.top = true;
      if (nx === x && nz === z + step) cell.bottom = true;
    }
  }
  const ctx = canvas.getContext('2d');
  const scale = canvas.width / map.wm;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-map.minx - step / 2, -map.minz - step / 2);
  ctx.fillStyle = 'rgba(210,235,244,.26)';
  ctx.strokeStyle = 'rgba(242,249,252,.85)';
  ctx.lineWidth = .19;
  ctx.beginPath();
  for (const { x, z } of cells.values()) ctx.rect(x, z, step, step);
  ctx.fill();
  ctx.beginPath();
  for (const { x, z, left, right, top, bottom } of cells.values()) {
    if (!left) { ctx.moveTo(x, z); ctx.lineTo(x, z + step); }
    if (!right) { ctx.moveTo(x + step, z); ctx.lineTo(x + step, z + step); }
    if (!top) { ctx.moveTo(x, z); ctx.lineTo(x + step, z); }
    if (!bottom) { ctx.moveTo(x, z + step); ctx.lineTo(x + step, z + step); }
  }
  ctx.stroke();
  ctx.restore();
}

export function prepareMapHud({ engine, mapData, room }) {
  const ctx = engine.ctx, hud = ctx.hud, map = hud?.map;
  if (!map?.cv || !map._plan || !hud.update || !hud.matchStart || !hud.board)
    throw Error('当前 HUD 不支持地图切换。');
  const saved = Object.fromEntries(['minx', 'minz', 'wm', 'hm', 'cv'].map(key => [key, map[key]]));
  const { minX, maxX, minZ, maxZ } = mapData.bounds;
  const { radarCell } = mapProfile(mapData.mapId, mapData.version);
  const walkable = radarCell && mapData.nodes?.length;
  const cols = walkable ? null : mapData.colliders.map(box => ({
    x0: box.min[0], y0: box.min[1], z0: box.min[2],
    x1: box.max[0], y1: box.max[1], z1: box.max[2], noRay: box.noRay,
  }));
  const pixelsPerMeter = Math.round(saved.cv[0].width / saved.wm);
  Object.assign(map, { minx: minX - 1, minz: minZ - 1, wm: maxX - minX + 2, hm: maxZ - minZ + 2 });
  const canvases = saved.cv.map((old, level) => {
    const canvas = old.ownerDocument.createElement('canvas');
    canvas.width = Math.round(map.wm * pixelsPerMeter); canvas.height = Math.round(map.hm * pixelsPerMeter);
    canvas.style.width = `calc(var(--mpm) * ${map.wm})`;
    canvas.style.height = `calc(var(--mpm) * ${map.hm})`;
    canvas.style.opacity = level ? 0 : 1;
    if (!walkable) map._plan(canvas, { cols }, {}, 0, null);
    return canvas;
  });
  if (walkable) {
    drawWalkablePlan(canvases[0], map, mapData.nodes, radarCell);
    for (const layer of canvases.slice(1)) layer.getContext('2d').drawImage(canvases[0], 0, 0);
  }
  saved.cv.forEach((old, i) => old.replaceWith(canvases[i]));
  map.cv = canvases;
  map.reset(); map._lay = true;
  const update = hud.update, matchStart = hud.matchStart;
  const mapUpdate = map.update;
  const world = Object.create(ctx.world);
  world.raycast = mapRaycast(mapData.colliders);
  const title = room.mapName || mapData.mapId;
  const zoneTitle = map.zone.title;
  const zoneText = map.zone.textContent;
  // The native intro is built lazily by matchStart, so there may be no
  // heading at room preparation time. Save styles when the node exists.
  const introStyles = new Map();
  const saveIntroStyle = heading => {
    if (heading && !introStyles.has(heading)) introStyles.set(heading, heading.getAttribute('style'));
  };
  saveIntroStyle(hud.e.intro.querySelector('.i-map'));
  map.update = function(...args) {
    const value = mapUpdate.apply(this, args);
    this.zone.textContent = title.split(' · ').at(-1);
    this.zone.title = title;
    return value;
  };
  hud.update = function(dt, state) {
    const originalWorld = ctx.world;
    ctx.world = world;
    try { return update.call(this, dt, { ...state, world }); }
    finally { ctx.world = originalWorld; }
  };
  hud.matchStart = function(...args) {
    const value = matchStart.apply(this, args);
    const heading = this.e.intro.querySelector('.i-map');
    saveIntroStyle(heading);
    if (heading) {
      heading.textContent = title;
      Object.assign(heading.style, { fontSize: 'clamp(20px, 4vw, 58px)', maxWidth: '88vw', textAlign: 'center' });
    }
    return value;
  };
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    hud.update = update; hud.matchStart = matchStart; map.update = mapUpdate;
    canvases.forEach((canvas, i) => canvas.replaceWith(saved.cv[i]));
    Object.assign(map, saved);
    map.zone.title = zoneTitle;
    map.zone.textContent = zoneText;
    for (const [heading, style] of introStyles) {
      if (style === null) heading.removeAttribute('style');
      else heading.setAttribute('style', style);
    }
    map.reset(); map._lay = true;
  };
}
