import { canSpectate, hideSpectated, restoreSpectated, samePlayer } from '../remote-actors.js';

const eyeHeight = { stand: 1.62, crouch: 1.03, slide: .78 };

export function prepareTeamSpectator(engine, canWatch = () => true) {
  const { camera, uniforms } = engine.ctx.gfx;
  const { map } = engine.ctx.hud;
  const mapUpdate = map.update;
  const previous = engine.modeSpectate;
  const controls = new AbortController();
  const options = { signal: controls.signal };
  const watch = document.createElement('div');
  watch.className = 'gh-spectate-controls';
  watch.hidden = true;
  watch.innerHTML = '<button type="button" aria-label="上一位队友">‹</button><span role="status"></span><button type="button" aria-label="下一位队友">›</button>';
  document.querySelector('#dresp').after(watch);
  const [back, label, next] = watch.children;
  const candidates = [];
  let viewing, focused, padMask = 0;

  const cycle = direction => {
    if (!focused || candidates.length < 2) return;
    const index = candidates.indexOf(viewing);
    viewing = candidates[(index + direction + candidates.length) % candidates.length];
  };
  for (const [button, direction] of [[back, -1], [next, 1]]) {
    button.addEventListener('pointerdown', event => event.stopPropagation(), options);
    button.addEventListener('click', () => cycle(direction), options);
  }
  window.addEventListener('keydown', event => {
    if (!focused || event.repeat || (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight')) return;
    event.preventDefault();
    cycle(event.code === 'ArrowLeft' ? -1 : 1);
  }, options);

  const state = { id: 0, pos: null, yaw: 0, team: 0 };
  map.update = function(dt, player, ...args) {
    if (!focused) return mapUpdate.call(this, dt, player, ...args);
    state.id = focused.actor.id;
    state.pos = focused.state.pos;
    state.yaw = focused.state.yaw;
    state.team = player.team;
    return mapUpdate.call(this, dt, state, ...args);
  };

  function hide() {
    viewing = null;
    candidates.length = 0;
    padMask = 0;
    restoreSpectated(focused);
    focused = null;
    if (watch.hidden) return;
    watch.hidden = true;
    document.body.classList.remove('gh-spectating');
  }

  engine.modeSpectate = () => {
    const { player, lastSnapshot, roster, remotes } = engine;
    if (engine.game.state !== 'playing' || engine.phase !== 'live' || player.alive || !lastSnapshot || !canWatch()) {
      hide();
      return;
    }
    // A roster event may lead the snapshot, which in turn leads the drawn
    // frame. Only list teammates that can actually be followed this frame.
    restoreSpectated(focused);
    candidates.length = 0;
    const team = player.team, localID = Number(engine.net.id);
    const self = roster?.get(localID);
    if (self?.connected === false || (self?.team != null && self.team !== team)) return hide();
    for (const p of lastSnapshot.players) {
      if (samePlayer(p.id, localID)) {
        if (p.team !== team || p.alive) return hide();
        continue;
      }
      if (p.team !== team || !p.alive || !p.connected) continue;
      const member = roster?.get(p.id);
      if ((self && !member) || member?.connected === false || (member?.team != null && member.team !== team)) continue;
      if (canSpectate(engine, remotes.get(p.id))) candidates.push(p.id);
    }
    if (!candidates.includes(viewing)) viewing = candidates[0];
    focused = remotes.get(viewing);
    if (!hideSpectated(engine, focused)) return hide();

    const { pos, yaw, pitch, stance } = focused.state;
    camera.position.copy(pos);
    camera.position.y += eyeHeight[stance];
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    if (uniforms?.uLowHealth) uniforms.uLowHealth.value = 0;
    if (uniforms?.uHurt) uniforms.uHurt.value = 0;

    if (watch.hidden) {
      watch.hidden = false;
      document.body.classList.add('gh-spectating');
    }
    const single = candidates.length < 2;
    back.disabled = next.disabled = single;
    const input = globalThis.GHInput?.effective;
    const keys = input === 'gamepad' ? 'LB / RB' : input === 'touch' ? '切换队友' : '← / →';
    const name = engine.roster?.get(viewing)?.name || '队友';
    const text = '观战 · ' + name + (single ? '' : ' · ' + keys);
    if (label.textContent !== text) label.textContent = text;

    const pad = input === 'gamepad' && navigator.getGamepads?.()?.find(device => device?.connected);
    const mask = pad ? Number(!!pad.buttons[4]?.pressed) + 2 * Number(!!pad.buttons[5]?.pressed) : 0;
    const entered = mask & ~padMask;
    padMask = mask;
    if (entered === 1 || entered === 2) cycle(entered === 1 ? -1 : 1);
    return true;
  };

  return () => {
    hide();
    controls.abort();
    engine.modeSpectate = previous;
    map.update = mapUpdate;
    watch.remove();
  };
}
