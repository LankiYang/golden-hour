// Reuse the native map's scale, clipping and rotation. Leave the floor plans intact.
export function createCordonRadar(map) {
  const canvas = map.cv[0].cloneNode(false);
  canvas.style.opacity = '1';
  canvas.style.pointerEvents = 'none';
  canvas.className = 'cordon-radar';
  map.layer.before(canvas);
  const ctx = canvas.getContext('2d');
  const sx = canvas.width / map.wm, sz = canvas.height / map.hm;
  let next = 0;
  function mark(x, z, radius, color, outline = false) {
    ctx.beginPath();
    ctx.arc((x - map.minx) * sx, (z - map.minz) * sz, radius * sx, 0, Math.PI * 2);
    ctx.strokeStyle = outline ? color : '#101416';
    ctx.lineWidth = Math.max(1, sx * .16);
    if (!outline) {
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.stroke();
  }
  return {
    update(state, enemies, observer, drone) {
      const now = performance.now() / 1000;
      if (now < next && state) return;
      next = now + .08;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!state) return;
      const zone = state.relay;
      if (zone) mark(zone.point[0], zone.point[2], 3, zone.status === '清除圈内感染者' ? '#ff6249' : '#78ebff', true);
      for (const item of state.supplies || [])
        mark(item.pos[0], item.pos[2], .45, item.kind === 'med' ? '#38ef98' : '#ffb439');
      if (state.flight) mark(drone.x, drone.z, .58, '#93cbff');
      const scanning = state.self?.scan > now - state.received;
      for (const enemy of enemies) {
        if (scanning || Math.hypot(observer.x - enemy.x, observer.z - enemy.z) < 9)
          mark(enemy.x, enemy.z, .53, '#ff5642');
      }
    },
    dispose() { canvas.remove(); },
  };
}
