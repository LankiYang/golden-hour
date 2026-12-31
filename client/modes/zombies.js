import { createCordonSupplies } from './cordon-supplies.js';
import { renderCoopSummary } from './coop-summary.js';
import { loadInfectedAssets, createInfectedView } from './infected-view.js';
import { prepareCordonHud } from "./cordon-hud.js";
import { createCordonRadar } from "./cordon-radar.js";
import { prepareTeamHud } from './teams.js';

const places = {
  P1: '供电大厅', P2: '北侧通信站', P3: '中央撤离场',
  A2: '弹药补给', A3: '弹药补给', M1: '医疗补给', M2: '医疗补给',
};
const angleDelta = (target, source) => Math.atan2(Math.sin(target - source), Math.cos(target - source));

function prepareHud({ engine, room }, onInteract) {
  const hud = engine.ctx.hud;
  const relay = room.modeId === 'cordon-relay';
  const cordon = relay || room.modeId === 'cordon';
  const cleanup = prepareTeamHud({ engine, room });
  document.body.classList.add('coop-session');
  const beforeStart = hud.matchStart, menus = hud.menus, beforeEnd = menus.buildEnd;
  const pauseRule = menus.pages.pause.querySelector('#p-board .sech span:last-child');
  if (pauseRule) pauseRule.textContent = relay ? '3 分钟 · 依次上传三处信标' : cordon ? '无尽尸潮 · 清场后整备 5 秒' : '八轮行动 · 守卫两处设施后撤离';
  hud.matchStart = function (...args) {
    const value = beforeStart.apply(this, args);
    this.e.intro.querySelector('.i-sub').textContent = relay ? '依次守住 A、B、C · 感染者进圈时暂停' : cordon ? '抵御尸潮 · 靠近补给自动拾取 · L 手电筒' : '恢复供电 · 接通通信 · 呼叫撤离';
    return value;
  };
  menus.buildEnd = function (...args) {
    const value = beforeEnd.apply(this, args);
    const page = this.pages.end, summary = engine.ending?.modeState ?? engine.room?.modeState;
    renderCoopSummary(page, room, summary, engine.net.id);
    return value;
  };
  if (cordon) {
    const native = prepareCordonHud(engine, onInteract);
    return { ...native, dispose() {
      native.dispose();
      hud.matchStart = beforeStart;
      menus.buildEnd = beforeEnd;
      cleanup();
      document.body.classList.remove('coop-session');
    } };
  }
  const block = document.createElement('aside');
  block.className = 'coop-hud';
  block.hidden = true;
  block.innerHTML = '<div class="coop-header"><b data-wave></b><span data-clock></span></div><strong data-status></strong><small data-detail></small><progress max="60" hidden></progress>';
  const interact = document.createElement('button');
  interact.type = 'button';
  interact.className = 'coop-interact';
  interact.hidden = true;
  interact.addEventListener('pointerdown', event => event.stopPropagation());
  interact.addEventListener('click', onInteract);
  const marker = document.createElement('div');
  marker.className = 'coop-marker';
  marker.hidden = true;
  document.querySelector('#hud').append(block, marker);
  document.body.append(interact);
  const wave = block.querySelector('[data-wave]'), clock = block.querySelector('[data-clock]');
  const status = block.querySelector('[data-status]'), detail = block.querySelector('[data-detail]');
  const progress = block.querySelector('progress');
  const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  let refreshedAt = -1, rendered = null;
  return {
    marker,
    render(state, now, cue) {
      const playing = engine.game.state === 'playing' && engine.phase === 'live';
      block.hidden = !playing || !state;
      interact.hidden = block.hidden || !state.self?.interaction && !state.self?.acting;
      if (block.hidden) {
        marker.hidden = true;
        return;
      }
      if (state === rendered && now - refreshedAt < .10) return;
      refreshedAt = now;
      rendered = state;
      const self = state.self || {};
      const since = now - state.received, seconds = Math.ceil(Math.max(0, state.remaining - since));
      setText(wave, state.wave > 8 ? '最终撤离' : `第 ${state.wave} / 8 波`);
      setText(clock, `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
      setText(status, self.spectator ? '观战中 · 下轮入场' : self.down > 0 ? `倒地 · ${Math.ceil(Math.max(0, self.down - since))} 秒` : state.status);
      setText(detail, self.spectator ? '正在等待下一次整备' : cue ? `${cue.direction}发现感染者` : self.point && state.status !== '防守设备' && state.status !== '等待撤离'
        ? places[self.point] : state.alive + state.pending > 0 ? `剩余 ${state.alive + state.pending} · 本波击杀 ${state.killed}`
          : '整备弹药与医疗物资');
      progress.hidden = state.status !== '防守设备';
      if (!progress.hidden) progress.value = state.progress;
      if (!interact.hidden) {
        const action = self.acting || self.interaction;
        interact.disabled = !!self.acting;
        const key = globalThis.GHInput?.effective === 'gamepad' ? 'LB  ·  ' : document.body.classList.contains('touch-playing') ? '' : (globalThis.GHInput?.keyBindings?.label('interact') || 'H') + '  ·  ';
        setText(interact, self.acting ? `${places[action] || action} · ${Math.max(.1, self.actionRemaining - since).toFixed(1)} 秒`
          : `${key}${places[action] || action}`);
      }
    },
    dispose() {
      hud.matchStart = beforeStart;
      menus.buildEnd = beforeEnd;
      cleanup();
      document.body.classList.remove('coop-session');
      block.remove();
      interact.remove();
      marker.remove();
    },
  };
}

export async function prepareZombies(context) {
  const { engine, mapData, signal, onProgress } = context;
  const policy = engine.runtime?.policy;
  const assets = await loadInfectedAssets({ THREE: engine.three, mapData, signal, onProgress }, !!policy?.mobile);
  const previousFrame = engine.modeFrame;
  let actors, hud, state, cue, supplies;
  const events = new AbortController();
  const cleanup = () => {
    events.abort();
    engine.modeFrame = previousFrame;
    try { hud?.dispose(); } finally {
      try { supplies?.dispose(); } finally { try { actors?.dispose(); } finally { assets.dispose(); } }
    }
  };
  try {
    actors = createInfectedView({ gfx: engine.ctx.gfx, policy, timing: engine.timing, layers: engine.sceneLayers }, assets);
    if (assets.props.drone) {
      supplies = createCordonSupplies({ gfx: engine.ctx.gfx, layers: engine.sceneLayers,
        radar: createCordonRadar(engine.ctx.hud.map) }, assets, mapData.mapId);
      window.addEventListener('keydown', event => {
        if (event.code === 'KeyL' && !event.repeat && engine.phase === 'live' && engine.game.state === 'playing')
          supplies.toggleTorch();
      }, { signal: events.signal });
    }
    const markerPosition = new assets.THREE.Vector3();
    const projected = new assets.THREE.Vector3();
    const interact = () => {
      if (engine.game.state !== 'playing' || !state?.self?.interaction || state.self.acting) return false;
      engine.net.send({ type: 'coop-interact' }).catch(() => {});
      return true;
    };
    hud = prepareHud(context, interact);
    engine.net.addEventListener('event', ({ detail: event }) => {
      if (event.type === 'coop-state' && event.round === engine.room?.round) state = { ...event, received: performance.now() / 1000 };
      if (event.type === 'coop-cue' && event.round === engine.room?.round) cue = { ...event, until: performance.now() / 1000 + event.seconds + 1 };
      if (event.type === 'round-start') {
        state = cue = null;
        actors.reset();
        supplies?.reset();
      }
      if (event.type !== 'zombie-hit' || !engine.roundStarted || engine.phase !== 'live') return;
      actors.hit(event);
    }, { signal: events.signal });
    engine.modeFrame = (dt, watching) => {
      actors.update(dt, engine.lastSnapshot, watching);
      const playing = engine.game.state === 'playing' && engine.phase === 'live';
      const time = performance.now() / 1000;
      supplies?.update(state, dt, engine.lastSnapshot?.zombies, state ? Math.max(0, time - state.received) : 0);
      hud.render(state, time, cue && cue.until > time ? cue : null);
      const keyPressed = engine.input.down.has('KeyH') || engine.input.touchDown.has('KeyH');
      if (playing && keyPressed) interact();
      const point = playing && (state?.relay?.point || mapData.anchors?.[state?.self?.point]?.[0]);
      const coords = Array.isArray(point) ? point : point ? [point.x, point.y, point.z] : null;
      if (!coords?.every(Number.isFinite)) {
        hud.marker.hidden = true;
        return;
      }
      const camera = engine.ctx.gfx.camera;
      markerPosition.set(coords[0], coords[1] + 1.5, coords[2]);
      projected.copy(markerPosition).project(camera);
      const delta = angleDelta(Math.atan2(camera.position.x - coords[0], camera.position.z - coords[2]), camera.rotation.y);
      const onScreen = projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < .9 && Math.abs(projected.y) < .68;
      const x = onScreen ? (projected.x + 1) * 50 : 50 + 39 * Math.sin(delta);
      const y = onScreen ? 50 - projected.y * 50 : 18;
      hud.marker.hidden = false;
      hud.marker.style.setProperty('--coop-x', x + '%');
      hud.marker.style.setProperty('--coop-y', y + '%');
      const place = state.relay ? "信标 " + "ABC"[state.relay.index] : places[state.self.point];
      const description = `${onScreen ? '◇' : delta < -.15 ? '‹' : delta > .15 ? '›' : '◇'} ${place} · ${Math.round(camera.position.distanceTo(markerPosition))} m`;
      if (hud.marker.textContent !== description) hud.marker.textContent = description;
    };
    return cleanup;
  } catch (error) {
    cleanup();
    throw error;
  }
}
