// coop-state carries the local interaction and timers. The room snapshot
// supplies the objective before the first personal update arrives.
const scanAction = '无人机扫描';
const actions = { A2: '弹药补给', A3: '弹药补给', M1: '医疗补给', M2: '医疗补给' };

function remaining(value, age) {
  return Math.ceil(Math.max(0, value - age));
}

function clock(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function hint({ self, wave, status }, cue, age, alive, rescue) {
  if (self?.spectator) return '等待下一波入场';
  if (self?.down > age) return '倒地 · ' + remaining(self.down, age) + ' 秒';
  if (!alive) return '等待下一波复活';
  if (rescue) return rescue;
  if (self?.roof) return '上方遮挡 · 请移至开阔处';
  if (cue?.direction) return cue.direction + '发现感染者';
  if (status === '整备') return wave > 1 ? '第 ' + (wave - 1) + ' 波清场' : '靠近补给自动拾取';
  if (self?.chain > 1) return self.chain + ' 连杀 · +' + Math.min(250, (self.chain - 1) * 25);
  return '';
}

function describeAction({ self, flight }, age) {
  const action = self.acting || self.interaction;
  if (action && action !== scanAction) {
    return [actions[action] || action, self.acting ? Math.max(.1, self.actionRemaining - age).toFixed(1) + 's' : '', 1];
  }
  if (flight && flight.job !== 'scan') {
    return [flight.job === 'med' ? '医疗' : '弹药', flight.age >= 4 ? '已送达' : '空投', flight.age / 4];
  }
  if (flight?.phase === 'launch') return ['扫描', '升空', 1];
  if (flight?.phase === 'return' || flight?.phase === 'descend') return ['扫描', '返航', 0];
  const scan = Math.max(0, (self.scan || 0) - age);
  if (scan > 0) return ['扫描', Math.ceil(scan) + 's', scan / 25];
  if (self.drones) return ['扫描', '×' + self.drones, 1];
  const progress = self.scanProgress || 0;
  return ['扫描', progress + '/8', progress / 8];
}

function text(node, value) {
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}

function meter(node, ratio) {
  const value = Math.round(1000 * Math.max(0, Math.min(1, ratio))) / 10 + '%';
  if (node.style.getPropertyValue('--progress') !== value) node.style.setProperty('--progress', value);
}

export function createCordonTrainingHud({ root, interact, interactLabel = () => 'H' }) {
  const toggle = root.querySelector('#score-toggle');
  function add(parent, className, tag = 'span') {
    const node = root.ownerDocument.createElement(tag);
    node.className = className;
    parent.append(node);
    return node;
  }

  // Preserve the score button, its touch position and the standard HUD's
  // cached nodes. None of this mode's fields share a writer with that HUD.
  const strip = add(toggle.parentElement, 'cordon-strip');
  strip.id = 'gh-cordon';
  const team = add(strip, 'cordon-team'), center = add(strip, 'cordon-center'), enemies = add(strip, 'cordon-left');
  const total = add(team, '', 'strong'), metric = add(team, '');
  const headline = add(center, '', 'strong'), detail = add(center, '');
  const count = add(enemies, '', 'strong');
  add(enemies, '').textContent = '剩余';
  const objective = add(strip, 'cordon-objective'), prompt = add(strip, 'cordon-prompt');
  prompt.setAttribute('role', 'status');

  const button = add(root, 'cordon-action', 'button');
  button.id = 'gh-cordon-interact';
  button.type = 'button';
  const label = add(button, ''), value = add(button, '', 'strong'), key = add(button, 'cordon-key');
  strip.hidden = button.hidden = button.disabled = true;
  let disposed = false, seen, lastCue, lastAlive, lastRescue, refresh = 0;

  function use(event) {
    event.stopPropagation();
    if (!button.hidden && !button.disabled && !root.hidden && toggle.getAttribute('aria-expanded') !== 'true') interact();
  }
  button.addEventListener('click', use);

  function reset() {
    seen = lastCue = lastAlive = lastRescue = undefined;
    if (strip.hidden) return;
    strip.hidden = button.hidden = button.disabled = true;
    delete root.dataset.cordon;
  }

  function update(dt, match, rescue) {
    if (disposed) return;
    const { room, phase, me, coop, cue } = match;
    const relay = room?.modeId === 'cordon-relay';
    if ((!relay && room?.modeId !== 'cordon') || !me || match.paused ||
        (phase !== 'live' && phase !== 'countdown')) return reset();
    const live = phase === 'live';
    const current = live && coop && (coop.round == null || coop.round === room.round) ? coop : null;
    const state = current || room.modeState;
    if (!state) return reset();
    if (root.dataset.cordon === phase && seen === state && lastCue === cue && lastAlive === me.alive &&
        lastRescue === rescue && (refresh -= dt) > 0) return;
    refresh = .1;
    seen = state;
    lastCue = cue;
    lastAlive = me.alive;
    lastRescue = rescue;
    const age = current ? match.coopAge || 0 : 0;
    const { self, relay: zone, wave, killed = 0, alive = 0, pending = 0 } = state;
    const left = alive + pending, size = Math.max(1, left + killed);
    const time = remaining(current?.remaining ?? (live ? match.timeLeft : room.timeLimit) ?? 0, age);
    const rest = state.status === '整备';
    const waveLabel = '第 ' + (wave || 1) + ' 波';
    if (strip.hidden) strip.hidden = false;
    if (root.dataset.cordon !== phase) root.dataset.cordon = phase;
    text(count, left);
    meter(enemies, left / size);
    center.classList.toggle('urgent', relay && live && time <= 30);
    objective.hidden = !zone;
    if (relay && zone) {
      // Never predict capture. During a contest the game can stop upload
      // while the match clock and a scan continue counting down.
      const progress = zone.required > 0 ? Math.min(1, zone.seconds / zone.required) : 0;
      text(metric, '信标 ' + 'ABC'[zone.index]);
      text(total, Math.floor(progress * 100) + '%');
      meter(team, progress);
      text(headline, clock(time));
      text(detail, rest ? waveLabel + '整备' : waveLabel);
      objective.classList.toggle('blocked', zone.status === '清除圈内感染者');
      text(objective, zone.status + ' · ' + Math.floor(zone.seconds) + '/' + zone.required + ' 秒');
    } else {
      text(metric, '小队击杀');
      text(total, match.scores?.[0] ?? killed);
      meter(team, killed / size);
      text(headline, waveLabel);
      text(detail, !current ? '准备部署' : rest ? '整备 ' + time + 's' : '本波 ' + killed);
    }

    const message = current ? hint(current, cue, age, me.alive, rescue) : '';
    prompt.hidden = !message;
    text(prompt, message);
    // A death snapshot may arrive before the server replaces the standing
    // interaction. Only a current downed offer can be used while incapacitated.
    button.hidden = !current || !self || !!self.spectator ||
      (!me.alive && (!(self.down > age) || (!self.acting && !self.interaction)));
    button.disabled = button.hidden || !self.interaction || !!self.acting;
    if (button.hidden) return;
    const [name, status, progress] = describeAction(current, age);
    text(label, name);
    text(value, status);
    meter(button, progress);
    button.classList.toggle('active', !!self.acting || !!current.flight || self.scan > age);
    key.hidden = button.disabled;
    if (!key.hidden) text(key, interactLabel());
    const description = [key.hidden ? '' : key.textContent, actions[self.interaction] || self.interaction || name, status]
      .filter(Boolean).join(' · ');
    if (button.getAttribute('aria-label') !== description) button.setAttribute('aria-label', description);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    reset();
    button.removeEventListener('click', use);
    button.remove();
    strip.remove();
  }
  return { update, reset, dispose };
}
