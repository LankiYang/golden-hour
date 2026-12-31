import { renderRadarPlan } from './maps/radar-plan.js';

// Use room identities but live snapshot counters. A final room event can
// arrive before the next snapshot, including the game-winning elimination.
export function standings(state) {
  const { me, players, room } = state;
  const teams = [[], []];
  for (const player of [me, ...players]) {
    if (!player.connected) continue;
    const seat = room?.players?.find(p => p.id === player.id);
    const squad = room?.modeAdapter === 'zombies';
    if (squad && !seat) continue;
    const stats = room?.phase === 'over' && seat ? seat : player;
    const local = player.id === me.id;
    const name = seat?.name || '干员 ' + player.id;
    teams[Number(player.team !== me.team)].push({
      id: player.id, name: local ? '你' : squad && seat.connected === false ? name + ' · 已断线' : name, local,
      kills: stats.kills, deaths: stats.deaths, score: stats.score,
    });
  }
  for (const team of teams) team.sort((a, b) =>
    b.score - a.score || b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
  return teams;
}

// A ping records the muzzle location at discharge. Do not follow a hidden
// player, even if their current position is available in the next snapshot.
export function radarPings() {
  const pings = new Map();
  return {
    pings, clear: () => pings.clear(),
    event(e, state) {
      if (e.type === 'kill') pings.delete(e.victim);
      if (e.type !== 'shot' || e.local || e.suppressed || state.phase !== 'live') return;
      const speaker = state.players.find(p => p.id === e.id);
      if (!speaker?.alive || !speaker.connected || speaker.team === state.me.team ||
          !Number.isFinite(e.x) || !Number.isFinite(e.z)) return;
      pings.set(e.id, { x: e.x, z: e.z, life: 1.25 });
    },
    advance(dt, state) {
      for (const [id, ping] of pings) {
        const player = state.players.find(p => p.id === id);
        if ((ping.life -= dt) <= 0 || !player?.connected || !player.alive || player.team === state.me.team)
          pings.delete(id);
      }
    },
  };
}

export function createRadar(canvas, modeRadar) {
  const sheet = canvas.ownerDocument.createElement('canvas'), ctx = canvas.getContext('2d');
  const contacts = radarPings();
  const radius = canvas.width / 2;
  let centre, metres, rotation;
  function mark(x, z, size, color, outline, icon) {
    if (icon === 'rescue') {
      // Keep the cross upright, clear of the player's arrow and wholly
      // within the circular cutout, even on the smallest touch radar.
      const dx = (x - centre.x) * metres, dz = (z - centre.z) * metres;
      const d = Math.hypot(dx, dz), offset = Math.min(radius - 24, Math.max(40, d));
      ctx.save();
      ctx.translate(d ? dx * offset / d : 0, d ? dz * offset / d : -offset);
      ctx.rotate(-rotation);
      ctx.beginPath();
      ctx.arc(0, 0, 21, 0, 2 * Math.PI);
      ctx.fillStyle = '#101416';
      ctx.fill();
      ctx.fillStyle = color;
      ctx.fillRect(-16, -6, 32, 12);
      ctx.fillRect(-6, -16, 12, 32);
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.arc((x - centre.x) * metres, (z - centre.z) * metres, Math.max(5, size * metres), 0, 2 * Math.PI);
    ctx.strokeStyle = outline ? color : '#101416';
    ctx.lineWidth = 3;
    if (!outline) { ctx.fillStyle = color; ctx.fill(); }
    ctx.stroke();
  }
  let plan, source, observerId, elapsed = 0, life = -1;
  function prepare(map) {
    const key = map.mapId + '@' + map.version;
    if (key !== source) {
      plan = renderRadarPlan(sheet, map);
      source = key;
    }
  }
  function arrow(x, z, heading, color, size) {
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(-heading);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * .75, size * .7);
    ctx.lineTo(0, size * .36);
    ctx.lineTo(-size * .75, size * .7);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }
  function draw(dt, state, hide, observer) {
    // Follow the same interpolated teammate as the camera. Keep the local
    // player's identity for scoring, interaction and the rest of the HUD.
    const me = observer ?? state.me;
    if (observerId !== me.id || life !== me.life) {
      contacts.clear();
      observerId = me.id;
      life = me.life;
      elapsed = 1;
    }
    elapsed += dt;
    if (elapsed < 1 / 20) return;
    contacts.advance(elapsed, state);
    elapsed = 0;
    const orientation = canvas.dataset?.minimap;
    canvas.hidden = hide || !me.alive || orientation === 'off';
    if (canvas.hidden || !plan) return;
    const scale = radius / Math.max(14, Math.min(30, .35 * Math.max(plan.wm, plan.hm)));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(radius, radius);
    rotation = orientation === 'fixed' ? 0 : me.yaw;
    ctx.rotate(rotation);
    ctx.drawImage(sheet, (plan.minx - me.x) * scale, (plan.minz - me.z) * scale,
      sheet.width * scale / plan.scale, sheet.height * scale / plan.scale);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#001522e6';
    const squad = state.room?.modeAdapter === 'zombies' && state.room.players;
    for (const p of state.players) {
      if (p.id === me.id || p.team !== me.team || !p.alive || !p.connected) continue;
      if (squad && !squad.some(seat => seat.id === p.id && seat.team === me.team && seat.connected)) continue;
      const dx = (p.x - me.x) * scale, dz = (p.z - me.z) * scale;
      const clamp = Math.min(1, (radius - 16) / Math.hypot(dx, dz));
      arrow(dx * clamp, dz * clamp, p.yaw, '#72ddff', clamp < 1 ? 10 : 13);
    }
    if ((state.coop || state.classic) && modeRadar) {
      centre = me;
      metres = scale;
      modeRadar(state, mark, me);
      centre = null;
    }
    for (const ping of contacts.pings.values()) {
      ctx.globalAlpha = Math.min(1, ping.life * 3);
      ctx.beginPath();
      ctx.arc((ping.x - me.x) * scale, (ping.z - me.z) * scale, 8, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.fillStyle = '#ff5448';
      ctx.fill();
    }
    ctx.restore();
    ctx.save();
    // In north-up mode the view cone turns together with the local arrow.
    if (orientation === 'fixed') {
      ctx.translate(radius, radius);
      ctx.rotate(-me.yaw);
      ctx.translate(-radius, -radius);
    }
    ctx.fillStyle = '#ffe9a931';
    ctx.beginPath();
    ctx.moveTo(radius, radius);
    ctx.lineTo(radius * .4, radius * .13);
    ctx.lineTo(radius * 1.6, radius * .13);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#101719';
    ctx.lineWidth = 5;
    arrow(radius, radius, 0, '#ffd36a', 18);
    ctx.restore();
  }
  return {
    prepare, draw, event: contacts.event,
    reset() { contacts.clear(); life = -1; canvas.hidden = true; },
    dispose() { sheet.width = sheet.height = 0; contacts.clear(); },
  };
}

function createStandings(panel, cooperative) {
  const doc = panel.ownerDocument ?? document;
  const [heading, context] = panel.firstElementChild.children;
  const columns = ['干员', '得分', '击杀', '阵亡'];
  const teams = (cooperative ? ['抗感染小队'] : ['我方', '敌方']).map(label => {
    const table = doc.createElement('table');
    const title = table.createCaption(), score = doc.createElement('b');
    title.append(label, score);
    const header = table.createTHead().insertRow();
    for (const name of columns) {
      const th = doc.createElement('th');
      th.textContent = name;
      header.append(th);
    }
    const body = table.createTBody();
    panel.lastElementChild.append(table);
    return { score, body };
  });
  const text = (node, value) => { if (node.textContent !== String(value)) node.textContent = value; };
  return (stage, state) => {
    const { me, winner, scores, room } = state;
    const outcome = winner < 0 ? '平局' : winner === me.team ? '胜利' : '战败';
    text(heading, stage === 'over' ? outcome : stage === 'paused' ? '训练暂停' : '对局战绩');
    text(context, (room?.mapName || '') + '　/　' + (state.classic ? '经典训练' : room?.modeName || '团队死斗'));
    const board = standings(state);
    teams.forEach(({ score, body }, i) => {
      const rows = board[i];
      text(score, cooperative ? rows.reduce((sum, row) => sum + row.score, 0) : scores[i ? 1 - me.team : me.team]);
      while (body.rows.length > rows.length) body.deleteRow(-1);
      rows.forEach((player, j) => {
        const row = body.rows[j] || body.insertRow();
        row.classList.toggle('self', player.local);
        const values = [player.name, player.score, player.kills, player.deaths];
        for (let c = 0; c < columns.length; c++) text(row.cells[c] || row.insertCell(), values[c]);
      });
    });
  };
}

// Position one board in the live HUD, pause screen or final summary. Reuse
// the match clock, so neither a board nor a radar creates a background loop.
export function withTacticalDisplay(hud, signal, scope = document, options = {}) {
  const root = scope.querySelector('#hud'), menu = scope.querySelector('main');
  const panel = scope.querySelector('#standings'), toggle = scope.querySelector('#score-toggle');
  const actions = menu?.querySelector('.actions');
  const radar = createRadar(scope.querySelector('#radar'), options.radar);
  const render = createStandings(panel, options.cooperative);
  // Narrow or short layouts clip feed rows. Cache the breakpoint so the
  // frame loop never has to measure the feed after a DOM change.
  const small = root.ownerDocument?.defaultView?.matchMedia?.('(max-width: 680px), (max-height: 705px)');
  let compact = !!small?.matches;
  small?.addEventListener('change', e => { compact = e.matches; }, { signal });
  let tapped = false, stage, refresh = 0;
  toggle.addEventListener('click', () => { tapped = !tapped; }, { signal });
  root.addEventListener('click', event => {
    if (tapped && !event.target.closest('button')) tapped = false;
  }, { signal });
  signal.addEventListener('abort', radar.dispose, { once: true });
  return {
    prepare: radar.prepare,
    get boardOpen() { return tapped; },
    reset() { hud.reset(); radar.reset(); },
    unlock(item) { hud.unlock?.(item); },
    clearUnlocks() { hud.clearUnlocks?.(); },
    screen(next, state) {
      stage = next;
      tapped = false;
      toggle.setAttribute('aria-expanded', 'false');
      const summary = !!actions && (next === 'paused' || next === 'over') && !!state?.me;
      menu?.classList.toggle('summary', summary);
      panel.hidden = !summary;
      if (summary) {
        actions.before(panel);
        render(next, state);
      } else if (next === 'playing') root.append(panel);
    },
    event(e, me, state) {
      hud.event(e, me, state);
      if (me) radar.event(e, state);
      if (e.type === 'room' && stage === 'over' && me) render(stage, state);
    },
    update(dt, state, aim, speed, optic, reticle, input) {
      const show = tapped || !!input.scoreboard;
      hud.update(dt, state, aim, speed, optic, reticle, show, compact);
      if (panel.hidden === show) {
        panel.hidden = !show;
        toggle.setAttribute('aria-expanded', String(show));
        refresh = 0;
      }
      if (show && (refresh -= dt) <= 0) { render(stage, state); refresh = .2; }
      radar.draw(dt, state, show, options.observer?.());
    },
  };
}
