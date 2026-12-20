import { prepareTeamSpectator } from './team-spectator.js';

// Borrow the native team strip and field-upgrade slot for the duration of this match.
export function prepareCordonHud(engine, onInteract) {
  const byId = (id) => document.getElementById(id);
  const score = byId('score'),
    ability = byId('fu');
  const labels = score.querySelectorAll('.tm .nm');
  const saved = [score, ability]
    .flatMap((root) => [root, ...root.querySelectorAll('*')])
    .map((node) => ({
      node,
      children: [...node.childNodes],
      attrs: [...node.attributes].map((a) => [a.name, a.value]),
      text: node.childElementCount ? null : node.textContent,
    }));
  const events = new AbortController();
  const text = (node, value) => {
    const str = String(value);
    if (node.textContent !== str) node.textContent = str;
  };
  const meter = (id, value) => {
    const node = byId(id),
      transform = 'scaleX(' + Math.min(1, Math.max(0, value)) + ')';
    if (node.style.transform !== transform) node.style.transform = transform;
  };
  const marker = document.createElement('div');
  marker.className = 'coop-marker';
  marker.hidden = true;
  byId('safe').append(marker);
  document.body.classList.add('cordon-session');
  ability.setAttribute('role', 'button');
  ability.setAttribute('aria-label', '无人机扫描');
  const icon = byId('fu-ico');
  icon.innerHTML =
    '<svg viewBox="0 0 48 48" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="24" cy="24" r="3" fill="currentColor"/><path d="M16 16a11 11 0 0 0 0 16M32 16a11 11 0 0 1 0 16"/><path d="M11 11a18 18 0 0 0 0 26M37 11a18 18 0 0 1 0 26"/></svg>';
  const scanIcon = icon.firstChild;
  let current, standingState,
    canAct = false,
    lastWave = 0;
  const disposeSpectator = prepareTeamSpectator(engine, () =>
    // Wait for a post-death coop-state so a stale standing update cannot
    // hide the rescue prompt at the moment the player is knocked down.
    current?.self && (current.self.spectator || (current !== standingState && current.self.down === 0)),
  );
  const use = (event) => {
    if (!canAct || !onInteract()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  ability.addEventListener('pointerdown', use, { signal: events.signal });
  // The native HUD writes the PvP scores during update, so apply the mode's values just afterwards.
  engine.modeHud = () => {
    if (!current) return;
    const now = performance.now() / 1000;
    const { self, relay, flight, wave, killed, alive, pending, status } = current;
    const elapsed = Math.max(0, now - current.received);
    const seconds = Math.ceil(Math.max(0, current.remaining - elapsed));
    const rest = status === '整备',
      left = alive + pending,
      total = Math.max(1, killed + left);
    const action = self.acting || self.interaction;
    const rescue = action && action !== '无人机扫描';
    const scan = Math.max(0, (self.scan || 0) - elapsed);
    const active = scan > 0 && !rescue;
    const objective = relay
      ? '信标 ' +
        'ABC'[relay.index] +
        ' · ' +
        relay.status +
        ' ' +
        Math.floor(relay.seconds) +
        '/' +
        relay.required
      : '';
    text(labels[0], relay ? '上传' : '已清除');
    text(labels[1], '剩余');
    text(byId('sA'), relay ? Math.floor((relay.seconds / relay.required) * 100) + '%' : killed);
    text(byId('sB'), left);
    meter('pA', relay ? relay.seconds / relay.required : killed / total);
    meter('pB', left / total);
    const clock = byId('clock');
    text(
      clock,
      relay
        ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
        : rest
          ? '整备 ' + seconds + 's'
          : '第 ' + wave + ' 波',
    );
    clock.classList.toggle('low', !!relay && seconds <= 30);
    const standing = self.roof
      ? '上方遮挡 · 请移至开阔处'
      : objective || (self.chain > 1
          ? self.chain + ' 连杀 · +' + Math.min(250, (self.chain - 1) * 25)
          : (self.score || 0) + ' 分');
    const fallen = self.spectator ? '等待下一波入场' : self.down > 0
      ? '倒地 · ' + Math.ceil(Math.max(0, self.down - elapsed)) + 's'
      : '等待下一波复活';
    const message = engine.player.alive ? standing : fallen;
    text(byId('slim'), message);
    const ready = !!action && !self.acting;
    ability.classList.remove('hidden');
    ability.classList.toggle('st-ready', ready && !active);
    ability.classList.toggle('st-active', active);
    ability.setAttribute('aria-disabled', String(!canAct));
    const phase = flight?.phase;
    const label = rescue
      ? action
      : flight && flight.job !== 'scan'
        ? '空投'
        : phase === 'launch'
          ? '升空'
          : phase === 'return' || phase === 'descend'
            ? '返航'
            : self.drones
              ? '扫描 ×' + self.drones
              : (self.scanProgress || 0) + '/8';
    if (rescue) text(icon, '✚');
    else if (icon.firstChild !== scanIcon) icon.replaceChildren(scanIcon);
    text(
      byId('fu-key'),
      globalThis.GHInput?.effective === 'gamepad'
        ? 'LB'
        : document.body.classList.contains('touch-playing')
          ? '点按'
          : globalThis.GHInput?.keyBindings?.label('interact') || 'H',
    );
    text(
      byId('fu-pct'),
      self.acting ? Math.max(0.1, self.actionRemaining - elapsed).toFixed(1) + 's' : label,
    );
    text(byId('fu-kills'), Math.ceil(scan) + 's');
    meter('fu-hp', scan / 25);
    byId('fu-arc').style.strokeDashoffset =
      276.46 * (1 - (active ? scan / 25 : ready ? 1 : (self.scanProgress || 0) / 8));
  };
  return {
    marker,
    render(state) {
      current = engine.gh.G.state === 'playing' && engine.phase === 'live' ? state : null;
      if (current && engine.player.alive) standingState = current;
      canAct = !!current?.self?.interaction && !current.self.acting;
      if (!current) {
        marker.hidden = true;
        lastWave = 0;
        return;
      }
      if (lastWave && state.wave > lastWave)
        engine.ctx.hud.banner?.(
          '第 ' + lastWave + ' 波清场',
          '小队整备 · ' + (state.relay ? 3 : 5) + ' 秒',
          't0',
          1.8,
        );
      lastWave = state.wave;
    },
    dispose() {
      events.abort();
      disposeSpectator();
      engine.modeHud = null;
      marker.remove();
      document.body.classList.remove('cordon-session');
      for (const { node, children, attrs, text } of saved) {
        for (const attr of [...node.attributes]) node.removeAttribute(attr.name);
        for (const [name, value] of attrs) node.setAttribute(name, value);
        if (text !== null) node.textContent = text;
        else node.replaceChildren(...children);
      }
    },
  };
}
