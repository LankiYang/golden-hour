const bearings = ['前方', '左前', '左侧', '左后', '后方', '右后', '右侧', '右前'];

// A reserved seat can still have its snapshot connection bit set. In this
// mode nobody takes over a disconnected teammate, so use the room roster.
export function createCordonSquad() {
  const lives = new Map(), down = [];
  let round, lastRoster, lastFrame, visible, lastStatus, reportsDowned = false;
  function reset() {
    lives.clear();
    down.length = 0;
    round = lastRoster = lastFrame = visible = lastStatus = undefined;
    reportsDowned = false;
  }
  function syncRound(room) {
    if (room?.round === round) return;
    reset();
    round = room?.round;
  }
  function actorFrame({ room, snapshots }) {
    const roster = room?.players, b = snapshots?.b;
    if (!roster || !b) return snapshots;
    if (lastFrame !== b || lastRoster !== roster) {
      lastFrame = b;
      lastRoster = roster;
      const present = p => roster.some(seat => seat.id === p.id && seat.connected && seat.team === p.team);
      visible = b;
      if (!b.players.every(present)) {
        const players = b.players.filter(present);
        visible = { ...b, players, byId: new Map(players.map(p => [p.id, p])) };
      }
    }
    return visible === b ? snapshots : { ...snapshots, b: visible };
  }
  function syncStatus({ room, players, coop }) {
    // Empty lists are omitted. Keep tracking observed lives on older hosts
    // until this room sends its first list.
    if (!room?.players || !coop || coop.round !== room.round || coop === lastStatus) return;
    lastStatus = coop;
    const ids = Array.isArray(coop.downed) ? coop.downed : null;
    reportsDowned ||= ids !== null;
    if (!reportsDowned) return;
    for (const seat of room.players) {
      if (!seat.connected || !ids?.includes(seat.id)) lives.delete(seat.id);
      else {
        // A new roster on reconnect can confirm a life missed entirely
        // while offline. A newer snapshot alone can indicate bleed-out.
        const p = players.find(p => p.id === seat.id) ?? seat;
        if (!lives.has(seat.id) || seat.deaths === p.deaths) lives.set(seat.id, p.deaths);
      }
    }
  }
  function event(e, state) {
    if (e.type !== 'spawn' && !(e.type === 'damage' && e.weapon === 'zombie' && e.hp === 0)) return;
    syncRound(state.room);
    // Consume any earlier report before the event, even between draws.
    syncStatus(state);
    if (e.type === 'spawn') return lives.delete(e.id);
    if (e.id === state.me?.id) return;
    const seat = state.players.find(p => p.id === e.id) ?? state.room?.players?.find(p => p.id === e.id);
    if (seat) lives.set(e.id, seat.deaths);
  }
  function update(state) {
    const { room, players, me, phase } = state;
    syncRound(room);
    down.length = 0;
    if (phase !== 'live' || !room?.players) { lives.clear(); return; }
    syncStatus(state);
    let nearest, distance = Infinity;
    for (const id of lives.keys()) {
      if (!room.players.some(p => p.id === id && p.connected)) lives.delete(id);
    }
    for (const p of players) {
      if (p.id === me.id || !p.connected || p.team !== me.team ||
          !room.players.some(seat => seat.id === p.id && seat.connected && seat.team === me.team)) continue;
      if (p.alive) {
        if (!reportsDowned || lives.has(p.id)) lives.set(p.id, p.deaths);
        continue;
      }
      // Keep the old count across a bleed-out. A delayed report must not
      // re-arm the same casualty before the next life.
      if (p.hp !== 0 || !lives.has(p.id) || lives.get(p.id) !== p.deaths) continue;
      down.push(p);
      const d = Math.hypot(p.x - me.x, p.z - me.z);
      if (d < distance) { nearest = p; distance = d; }
    }
    if (!nearest || !me.alive) return;
    const angle = Math.atan2(me.x - nearest.x, me.z - nearest.z) - me.yaw;
    const direction = bearings[Math.round(angle * 4 / Math.PI) & 7];
    return (down.length > 1 ? down.length + ' 人倒地' : '队友倒地') + ' · ' +
      (distance < .5 ? '身边' : direction + ' ' + Math.round(distance) + 'm');
  }
  function radar(mark) {
    for (const p of down) mark(p.x, p.z, 0, '#ffcb60', false, 'rescue');
  }
  return { event, update, radar, actorFrame, reset };
}

// Drawing hosts supply the coordinate transform. Keep sensor range and
// objective visibility identical in the native and independent radars.
export function drawCordonContacts(mark, state, enemies, observer, drone, age) {
  if (!state) return;
  const zone = state.relay;
  if (zone) mark(zone.point[0], zone.point[2], 3, zone.status === '清除圈内感染者' ? '#ff6249' : '#78ebff', true);
  for (const item of state.supplies || [])
    mark(item.pos[0], item.pos[2], .45, item.kind === 'med' ? '#38ef98' : '#ffb439');
  if (state.flight) mark(drone.x, drone.z, .58, '#93cbff');
  const scanning = state.self?.scan > age;
  for (const enemy of enemies) {
    if (scanning || Math.hypot(observer.x - enemy.x, observer.z - enemy.z) < 9)
      mark(enemy.x, enemy.z, .53, '#ff5642');
  }
}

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
      drawCordonContacts(mark, state, enemies, observer, drone, now - (state?.received ?? now));
    },
    dispose() { canvas.remove(); },
  };
}
