const COLOR_NEUTRAL = 0xe8f1fa;
const COLOR_ALLY = 0x3ca4ff;
const COLOR_ENEMY = 0xff4d4d;
const COLOR_CONTEST = 0xffb830;

function formatTimer(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function describeHardpointState(state, myTeam, secondsSince = 0) {
  if (!state || !state.hillPos) {
    return {
      tone: 'neutral',
      badge: 'P1',
      name: '热点准备中',
      status: '等待开局',
      timer: '1:00',
      nextText: '',
      colorHex: COLOR_NEUTRAL,
    };
  }
  const idx = (state.hillIndex ?? 0) + 1;
  const rem = Math.max(0, (state.remaining ?? 60) - secondsSince);
  const contested = Boolean(state.contested);
  const owner = state.owner ?? -1;
  let tone = 'neutral';
  let status = '待占领';
  let colorHex = COLOR_NEUTRAL;
  if (contested) {
    tone = 'contested';
    const c = Array.isArray(state.counts) ? state.counts : [0, 0];
    status = `争夺中 ${c[myTeam] || 0}v${c[1 - myTeam] || 0}`;
    colorHex = COLOR_CONTEST;
  } else if (owner === myTeam) {
    tone = 'ally';
    status = '我方占领 +1/s';
    colorHex = COLOR_ALLY;
  } else if (owner >= 0) {
    tone = 'enemy';
    status = '敌方占领';
    colorHex = COLOR_ENEMY;
  }
  const nextReady = Boolean(state.nextReady) || rem <= 10.2;
  const nextText = nextReady && state.nextName
    ? `下一热点 P${(state.nextIndex ?? idx) + 1} · ${state.nextName}`
    : '';
  return {
    tone,
    badge: `P${idx}`,
    name: state.hillName || `热点 P${idx}`,
    status,
    timer: formatTimer(rem),
    nextText,
    nextReady,
    colorHex,
  };
}

function createHills(T, scene) {
  function group(name) {
    const root = new T.Group();
    root.name = name;
    root.visible = false;
    scene.add(root);
    return root;
  }
  function mesh(parent, geometry, side = T.DoubleSide) {
    const material = new T.MeshBasicMaterial({
      side, transparent: true, depthWrite: false, toneMapped: false,
    });
    parent.add(new T.Mesh(geometry, material));
    return material;
  }
  const hill = group('gh-hardpoint-hill'), next = group('gh-hardpoint-next');
  const ring = mesh(hill, new T.RingGeometry(.955, 1, 56).rotateX(-Math.PI / 2).translate(0, .08, 0));
  const wall = mesh(hill, new T.CylinderGeometry(1, 1, 2.1, 48, 1, true).translate(0, 1.05, 0));
  const pillar = mesh(hill, new T.CylinderGeometry(.08, .18, 22, 10, 1, true).translate(0, 11, 0), T.FrontSide);
  const preview = mesh(next, new T.RingGeometry(.92, 1, 32).rotateX(-Math.PI / 2).translate(0, .1, 0));

  function place(group, pos, radius = 6) {
    group.position.set(pos.X, pos.Y, pos.Z);
    group.scale.set(radius, 1, radius);
    group.visible = true;
  }

  function update(state, desc, time) {
    place(hill, state.hillPos, state.hillRadius);
    const contested = desc.tone === 'contested';
    const pulse = contested ? .55 + .45 * Math.sin(time * 14) : 1;
    ring.color.setHex(desc.colorHex);
    ring.opacity = .88 * pulse;
    wall.color.setHex(desc.colorHex);
    wall.opacity = (contested ? .22 : .13) * pulse;
    pillar.color.setHex(desc.colorHex);
    pillar.opacity = .22 * pulse;
    next.visible = Boolean(desc.nextReady && state.nextPos);
    if (next.visible) {
      place(next, state.nextPos, state.nextRadius);
      preview.opacity = .28 + .28 * Math.sin(time * 10);
    }
  }
  return {
    update,
    reset() { hill.visible = next.visible = false; },
    dispose() {
      for (const group of [hill, next]) {
        group.removeFromParent();
        for (const child of group.children) {
          child.geometry.dispose();
          child.material.dispose();
        }
      }
    },
  };
}

function write(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function createHud(root, T, gfx) {
  const doc = root.ownerDocument;
  const panel = doc.createElement('section');
  panel.id = 'gh-hardpoint';
  panel.innerHTML =
    '<span class="ghhp-badge"></span>' +
    '<span class="ghhp-name"></span>' +
    '<span class="ghhp-status" aria-live="polite"></span>' +
    '<span class="ghhp-timer"></span>' +
    '<span class="ghhp-next" hidden></span>';
  const [badge, name, status, timer, next] = panel.children;
  function waypoint(id, isNext) {
    const el = doc.createElement('div');
    el.id = id;
    el.className = isNext ? 'ghhp-pin is-next' : 'ghhp-pin';
    el.hidden = true;
    el.innerHTML = '<span class="ghhp-diamond">' + (isNext ? '◇' : '◆') + '</span>' +
      '<span class="ghhp-pin-tag"></span><span class="ghhp-pin-dist"></span>';
    return { el, tag: el.children[1], dist: el.children[2] };
  }
  const pin = waypoint('gh-hp-pin', false), nextPin = waypoint('gh-hp-next', true);
  root.append(panel, pin.el, nextPin.el);

  const point = T && new T.Vector3(), viewport = T && new T.Vector2();
  // Read layout on resize, not during camera motion. The top strip moves
  // with safe insets, handedness, the kill feed and portrait touch controls.
  const notice = root.querySelector('#notice'), feed = root.querySelector('#feed');
  let top = 86, noticeTop = 0, noticeBottom = 0;
  function measure() {
    top = Math.max(panel.getBoundingClientRect().bottom, next.getBoundingClientRect().bottom,
      feed?.getBoundingClientRect().bottom ?? 0) + 14;
    const rect = notice.getBoundingClientRect();
    noticeTop = rect.top - 14;
    noticeBottom = rect.bottom + 14;
  }
  const observer = notice && new doc.defaultView.ResizeObserver(measure);
  if (observer) {
    for (const el of [root, panel, next, notice, feed]) if (el) observer.observe(el);
  }
  function project(marker, pos, label, me, other) {
    const { camera } = gfx;
    const { x: width, y: height } = viewport;
    point.set(pos.X, pos.Y + 2, pos.Z).applyMatrix4(camera.matrixWorldInverse);
    // Mirror the back hemisphere onto the bottom edge. Avoid dividing by
    // zero when crossing the waypoint or looking exactly perpendicular to it.
    const behind = point.z >= 0;
    point.z = -Math.max(.001, Math.abs(point.z));
    point.applyMatrix4(camera.projectionMatrix);
    let x = (1 + point.x) * width / 2;
    let y = behind ? height - 56 : (1 - point.y) * height / 2;
    x = Math.max(48, Math.min(width - 48, x));
    y = Math.max(top, Math.min(height - 54, y));
    if (notice) {
      if (y > noticeTop && y < noticeBottom) y = noticeBottom;
      if (Math.abs(x - width / 2) < 66 && Math.abs(y - height / 2) < 32) {
        const above = height / 2 - 32;
        y = above >= top && (above <= noticeTop || above >= noticeBottom) ? above : height / 2 + 32;
      }
    }
    if (other && Math.abs(other.x - x) < 94 && Math.abs(other.y - y) < 22) {
      const direction = other.x < width / 2 ? 1 : -1;
      x = other.x + direction * 94;
      if (notice && Math.abs(x - width / 2) < 66 && Math.abs(y - height / 2) < 32)
        x = width / 2 + direction * 66;
    }
    marker.x = x;
    marker.y = y;
    if (marker.el.hidden) marker.el.hidden = false;
    const transform = 'translate3d(' + x.toFixed(1) + 'px, ' + y.toFixed(1) + 'px, 0) translate(-50%, -50%)';
    if (marker.el.style.transform !== transform) marker.el.style.transform = transform;
    write(marker.tag, label);
    if (me) {
      const d = Math.round(Math.hypot(pos.X - me.x, pos.Z - me.z));
      const dy = pos.Y - me.y;
      write(marker.dist, d + 'm' + (dy > 2 ? ' ↑' : dy < -2 ? ' ↓' : ''));
    }
  }
  function update(state, desc, me) {
    if (panel.hidden) panel.hidden = false;
    if (panel.dataset.tone !== desc.tone) panel.dataset.tone = pin.el.dataset.tone = desc.tone;
    write(badge, desc.badge);
    write(name, desc.name);
    write(status, desc.status);
    write(timer, desc.timer);
    if (next.hidden !== !desc.nextText) next.hidden = !desc.nextText;
    write(next, desc.nextText);
    if (!gfx?.camera || !point) return;
    if (notice && !viewport.x) measure();
    // CSS pixels, independent of render scale and device pixel ratio.
    if (gfx.renderer?.getSize) gfx.renderer.getSize(viewport);
    else viewport.set(doc.defaultView.innerWidth, doc.defaultView.innerHeight);
    gfx.camera.updateMatrixWorld();
    project(pin, state.hillPos, desc.badge, me);
    if (desc.nextReady && state.nextPos)
      project(nextPin, state.nextPos, 'P' + ((state.nextIndex ?? 0) + 1), me, pin);
    else if (!nextPin.el.hidden) nextPin.el.hidden = true;
  }
  return {
    update,
    reset() { panel.hidden = pin.el.hidden = nextPin.el.hidden = true; },
    dispose() { observer?.disconnect(); panel.remove(); pin.el.remove(); nextPin.el.remove(); },
  };
}

// A room event replaces modeState. Interpolate only between those updates,
// on the same simulation clock as the match. No timers or host frame hooks.
export function createHardpointView({ THREE, gfx, root }) {
  let hills, hud, seenState, elapsed = 0, time = 0, disposed = false;
  function reset() {
    seenState = null;
    elapsed = time = 0;
    hud?.reset();
    hills?.reset();
  }
  function update(dt, match) {
    if (disposed) return;
    const { room, phase, me, paused } = match;
    const state = room?.modeState;
    if (room?.modeId !== 'hardpoint' || !state?.hillPos || phase === 'lobby' || phase === 'over') {
      if (seenState) reset();
      return;
    }
    if (paused) return;
    if (THREE && gfx?.scene) hills ??= createHills(THREE, gfx.scene);
    if (root) hud ??= createHud(root, THREE, gfx);
    const step = phase === 'countdown' ? 0 : dt;
    time += step;
    elapsed = seenState === state ? elapsed + step : 0;
    seenState = state;
    const desc = describeHardpointState(state, me?.team ?? 0, elapsed);
    hills?.update(state, desc, time);
    hud?.update(state, desc, me);
  }
  // The scene drops old GPU bindings during context loss. Keep the clock
  // and pins, and let the first restored frame rebuild only our four meshes.
  function contextLost() {
    hills?.dispose();
    hills = null;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    seenState = null;
    hud?.dispose();
    contextLost();
  }
  return { update, reset, contextLost, dispose };
}
