// This presentation is shared by all maps exposing the defusal adapter.
// Native minimap coordinates are in CSS pixels before the mobile HUD scale.
// Rotate the offset, keeping the letters upright. Distant sites stay on the rim.
export function radarOffset(dx, dz, yaw, limit) {
  const x = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  const y = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const scale = limit / Math.max(limit, Math.abs(x), Math.abs(y));
  return [Math.round(x * scale), Math.round(y * scale)];
}

export function roundView(engine, mapData, button, controls) {
  const camera = engine.ctx.gfx.camera;
  const { hud } = engine.ctx;
  const map = hud.map;
  const clip = map.root.querySelector('.clip');
  const marks = ['A', 'B', '◆'].map(label => {
    const mark = document.createElement('b');
    mark.className = 'ghd-mark';
    mark.textContent = label;
    mark.hidden = true;
    clip.append(mark);
    return mark;
  });
  const watch = document.createElement('div');
  watch.className = 'ghd-watch';
  watch.hidden = true;
  watch.innerHTML = '<button aria-label="上一位队友">‹</button><span></span><button aria-label="下一位队友">›</button>';
  document.querySelector('#dresp').after(watch);
  const progress = document.createElement('i');
  progress.className = 'ghd-progress';
  button.append(progress);
  let hidden = true;
  const nativeBanner = hud._banner;
  hud._banner = function(event) {
    // The shared end animation normally announces a final kill, even on a timeout.
    if (event.kind?.startsWith('big') && engine.phase === 'over') return;
    return nativeBanner.call(this, event);
  };
  let viewing = 0, candidates = [], round, lastBeep, lastPulse = 0, wasPlanted, ended, wasDropped;
  const playing = new Set();
  function note(hz, duration, level, delay = 0, music = false) {
    const mixer = engine.ctx.audio?._engine;
    const bus = music ? mixer?.musicDuck : mixer?.sfxVol;
    if (!bus || mixer.ctx.state !== 'running') return;
    const ctx = mixer.ctx, at = ctx.currentTime + delay;
    const src = ctx.createOscillator(), amp = ctx.createGain();
    src.type = music ? 'triangle' : 'sine';
    src.frequency.value = hz;
    amp.gain.setValueAtTime(0, at);
    amp.gain.linearRampToValueAtTime(level, at + .012);
    amp.gain.exponentialRampToValueAtTime(.0001, at + duration);
    src.connect(amp);
    amp.connect(bus);
    playing.add(src);
    src.onended = () => { src.disconnect(); amp.disconnect(); playing.delete(src); };
    src.start(at);
    src.stop(at + duration + .01);
  }
  const cycle = dir => {
    if (hidden || !viewing || candidates.length < 2) return;
    const i = candidates.findIndex(p => p.id === viewing);
    viewing = candidates[(i + dir + candidates.length) % candidates.length].id;
  };
  const options = { signal: controls.signal };
  watch.querySelectorAll('button').forEach((btn,i) => {
    btn.addEventListener('pointerdown', e => e.stopPropagation(), options);
    btn.addEventListener('click', () => cycle(i ? 1 : -1), options);
  });
  window.addEventListener('keydown', e => {
    if (e.repeat || !viewing || hidden) return;
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      e.preventDefault();
      cycle(e.code === 'ArrowLeft' ? -1 : 1);
    }
  }, options);
  let padMask = 0;
  const previous = engine.modeSpectate;
  const uniforms = engine.ctx.gfx.uniforms;
  const viewPosition = engine.ctx.gfx.vmScene?.position;
  const restY = viewPosition?.y;
  let lower = false;
  function animate(dt) {
    if (!viewPosition) return;
    const target = restY - (lower && engine.player.alive && engine.phase === 'live' ? .28 : 0);
    viewPosition.y += (target - viewPosition.y) * (1 - Math.exp(-14 * dt));
  }
  engine.modeSpectate = () => {
    if (!viewing || hidden || engine.phase !== 'live') return;
    const remote = engine.remotes.get(viewing);
    if (!remote?.rig.root.visible || remote.team !== engine.player.team) return;
    const { pos, stance, pitch, yaw } = remote.state;
    remote.rig.root.visible = false;
    if (uniforms?.uLowHealth) uniforms.uLowHealth.value = 0;
    if (uniforms?.uDamage) uniforms.uDamage.value = 0;
    camera.position.copy(pos);
    camera.position.y += stance === 'stand' ? 1.62 : stance === 'slide' ? .78 : 1.03;
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const pad = globalThis.GHInput?.effective === 'gamepad' && Array.from(navigator.getGamepads?.() || []).find(Boolean);
    const mask = pad ? Number(pad.buttons[4]?.pressed) + 2 * Number(pad.buttons[5]?.pressed) : 0;
    if (mask && !padMask) cycle(mask === 1 ? -1 : 1);
    padMask = mask;
  };
  const mapUpdate = map.update;
  function markAt(node, point, player, other) {
    if (!point) { if (!node.hidden) node.hidden = true; return; }
    const offset = radarOffset(((point.X ?? point.x) - player.pos.x) * map.mpm,
      ((point.Z ?? point.z) - player.pos.z) * map.mpm,
      map.mode === 'rotate' ? player.yaw : 0, Math.max(1, map.half - 13));
    // Keep the local arrow and objective diamond at their actual positions.
    // Offset text only when it would cover that arrow or the other letter.
    if (node !== marks[2]) {
      const limit = Math.max(1, map.half - 13);
      if (Math.max(Math.abs(offset[0]), Math.abs(offset[1])) < 17) offset[1] = -17;
      if (other && Math.abs(offset[0]-other[0]) < 19 && Math.abs(offset[1]-other[1]) < 19) {
        const axis = Math.abs(other[0]) > Math.abs(other[1]) ? 1 : 0;
        offset[axis] = other[axis] + (other[axis] > limit-20 ? -20 : 20);
      }
    } else if (Math.max(Math.abs(offset[0]), Math.abs(offset[1])) < 9) {
      if (!node.hidden) node.hidden = true;
      return;
    }
    if (node.hidden) node.hidden = false;
    const [x, y] = offset;
    const transform = 'translate(-50%, -50%) translate(' + x + 'px, ' + y + 'px)';
    if (node.style.transform !== transform) node.style.transform = transform;
    return offset;
  }
  map.update = function(dt, player, ...args) {
    const target = viewing && !player.alive && engine.remotes.get(viewing);
    const focus = target ? { pos: target.state.pos, yaw: target.state.yaw, team: player.team } : player;
    const value = mapUpdate.call(this, dt, focus, ...args);
    if (hidden || map.mode === 'off') return value;
    const state = engine.room?.modeState;
    const carrier = state?.carrier !== engine.net.id && state?.carrier !== viewing &&
      engine.remotes.get(state?.carrier)?.state.pos;
    const a = markAt(marks[0], mapData.anchors.A[0], focus);
    markAt(marks[1], mapData.anchors.B[0], focus, a);
    markAt(marks[2], state?.planted ? state.bombPos : state?.dropPos || carrier, focus);
    return value;
  };
  function render(current, state, elapsed, operating, phase, names) {
    hidden = false;
    const team = engine.player.team, live = phase === 'live';
    const roster = engine.lastSnapshot?.players || [];
    const name = id => current.players.find(p => p.id === id)?.name || '队友';
    const allies = roster.filter(p => p.team === team && p.alive);
    const enemies = roster.filter(p => p.team !== team && p.alive).length;
    names.forEach((node, side) => {
      const count = side === team ? allies.length : enemies;
      const label = (side ? '防守 ' : '进攻 ') + count;
      if (node.textContent !== label) node.textContent = label;
    });
    if (round !== current.round) {
      round = current.round;
      wasPlanted = ended = wasDropped = false;
      lastBeep = viewing = padMask = 0;
    }
    candidates = allies.filter(p => p.id !== engine.net.id && p.connected);
    if (!live || engine.player.alive) viewing = 0;
    else if (!candidates.some(p => p.id === viewing)) viewing = candidates[0]?.id || 0;
    watch.hidden = !viewing;
    document.body.classList.toggle('ghd-watching', !!viewing);
    if (viewing) {
      watch.firstElementChild.disabled = watch.lastElementChild.disabled = candidates.length < 2;
      const keys = globalThis.GHInput?.effective === 'gamepad' ? 'LB / RB' : globalThis.GHInput?.effective === 'touch' ? '切换队友' : '← / →';
      watch.querySelector('span').textContent = '观战  ' + name(viewing) + '  ·  ' + keys;
    }
    if (!ended && phase === 'over' && current.winner >= 0) {
      const won = current.winner === team;
      const detail = [state.lastLabel, state.clutch ? '残局逆转 · ' + name(state.clutch) :
        state.mvp ? '本轮最佳 · ' + name(state.mvp) : '', state.sideSwap ? '下一回合交换攻守' : ''].filter(Boolean).join(' / ');
      // Native banner takes HTML. Assign player-supplied names as plain text.
      nativeBanner.call(hud, { text: won ? '回合胜利' : '回合失利', sub: ' ',
        kind: 'big t' + current.winner, hold: 3.6 });
      hud.e.banner.querySelector('span').textContent = detail;
      (won ? [293,440,587] : [330,262,196]).forEach((hz,i)=>note(hz,.65,.12,i*.13,true));
      ended = true;
    }
    const planted = live && state.planted;
    const now = performance.now();
    if (planted && !wasPlanted) { note(660,.2,.09); note(988,.3,.1,.18); }
    if (planted && now >= lastBeep) {
      const left = Math.max(0,state.bombRemaining-elapsed);
      note(left < 5 ? 1320 : 880,.095,.065);
      lastBeep = now + (left < 5 ? 220 : left < 12 ? 480 : 1000);
    }
    if (live && state.dropped && !wasDropped) note(250,.4,.1);
    wasPlanted = planted;
    wasDropped = state.dropped;
    if (live && allies.length === 1 && enemies && engine.player.alive && now >= lastPulse) {
      note(73,.42,.16,0,true);
      note(110,.28,.08,.18,true);
      lastPulse = now + 950;
    }
    lower = Boolean(operating);
    progress.hidden = !operating;
    if (operating) {
      const fraction = 1 - (state.actionRemaining-elapsed)/(state.action === 'plant' ? 3.2 : 5);
      progress.style.transform = 'scaleX(' + Math.max(0,Math.min(1,fraction)) + ')';
    }
    return live && allies.length === 1 && engine.player.alive && enemies ? '1v'+enemies : '';
  }
  return { render, animate, hide() { lower = false; hidden = true; document.body.classList.remove('ghd-watching'); },
    dispose() {
      if (viewPosition) viewPosition.y = restY;
      engine.modeSpectate = previous;
      for (const src of playing) src.stop();
      map.update = mapUpdate;
      hud._banner = nativeBanner;
      marks.forEach(mark => mark.remove());
      watch.remove();
      document.body.classList.remove('ghd-watching');
    } };
}
