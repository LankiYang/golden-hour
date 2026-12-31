// Hills have no single floor plane. Project a regular navigation grid onto
// the radar once at load time. Merge stacked walkways and keep thin walls
// where adjacent cells lack a two-way connection.
export function drawWalkablePlan(canvas, map, nodes, step) {
  const cells = new Map();
  for (const { pos: [x, , z], links } of nodes) {
    const key = x + ',' + z;
    let cell = cells.get(key);
    if (!cell) cells.set(key, cell = { x, z });
    for (const link of links || []) {
      const [nx, , nz] = nodes[link].pos;
      if (nz === z && Math.abs(nx - x + step) < .001) cell.left = true;
      if (nz === z && Math.abs(nx - x - step) < .001) cell.right = true;
      if (nx === x && Math.abs(nz - z + step) < .001) cell.top = true;
      if (nx === x && Math.abs(nz - z - step) < .001) cell.bottom = true;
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

// A new grid-based map needs no hand-authored floor image. Infer its pitch
// from horizontal neighbours, ignoring diagonals and vertical transitions.
export function navigationSpacing(nodes) {
  const frequency = new Map();
  let count = 0, pitch = 0;
  for (const { pos: [x, , z], links } of nodes) {
    for (const index of links || []) {
      const [a, , b] = nodes[index].pos;
      if (a !== x && b !== z) continue;
      const key = Math.round((Math.abs(a - x) + Math.abs(b - z)) * 100);
      if (key < 10 || key > 500) continue;
      const n = (frequency.get(key) || 0) + 1;
      frequency.set(key, n);
      if (n > count) { count = n; pitch = key / 100; }
    }
  }
  return count >= nodes.length ? pitch : 0;
}

export function renderRadarPlan(canvas, { nodes = [], colliders, bounds, spawns }) {
  const { minX, maxX, minZ, maxZ } = bounds;
  const wm = maxX - minX + 4, hm = maxZ - minZ + 4;
  const scale = Math.min(9, 1024 / Math.max(wm, hm));
  canvas.width = Math.ceil(wm * scale);
  canvas.height = Math.ceil(hm * scale);
  const plan = { minx: minX - 2, minz: minZ - 2, wm, hm, scale: canvas.width / wm };
  const pitch = navigationSpacing(nodes);
  if (pitch) {
    drawWalkablePlan(canvas, plan, nodes, pitch);
  } else {
    // Irregular navigation graphs have no meaningful cell size.
    const ctx = canvas.getContext('2d'), height = (spawns?.[0]?.pos[1] || 0) + 1;
    ctx.scale(plan.scale, plan.scale);
    ctx.translate(-plan.minx, -plan.minz);
    ctx.fillStyle = '#3d5362';
    ctx.fillRect(minX, minZ, maxX - minX, maxZ - minZ);
    ctx.fillStyle = '#15222c';
    for (const { min, max, noRay } of colliders) if (!noRay && min[1] <= height && max[1] >= height)
      ctx.fillRect(min[0], min[2], max[0] - min[0], max[2] - min[2]);
  }
  return plan;
}
