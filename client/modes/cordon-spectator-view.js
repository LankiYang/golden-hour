// Select from the latest roster and snapshot. The scene decides whether the
// corresponding interpolated body is ready before showing the controls.
export function createCordonSpectator({ root, device = () => 'keyboard' }) {
  const doc = root.ownerDocument, win = doc.defaultView, score = root.querySelector('#score-toggle');
  const bar = doc.createElement('div'), label = doc.createElement('span');
  bar.className = 'gh-spectate-controls';
  bar.hidden = true;
  label.setAttribute('role', 'status');
  const candidates = [];
  let standing, selected, padMask = 3;

  function cycle(direction) {
    if (root.hidden || bar.hidden || candidates.length < 2 || score.getAttribute('aria-expanded') === 'true') return;
    const index = candidates.findIndex(p => p.id === selected);
    selected = candidates[(index + direction + candidates.length) % candidates.length].id;
    return true;
  }
  function button(direction) {
    const node = doc.createElement('button');
    node.type = 'button';
    node.textContent = direction < 0 ? '‹' : '›';
    node.setAttribute('aria-label', direction < 0 ? '上一位队友' : '下一位队友');
    node.addEventListener('click', () => cycle(direction));
    return node;
  }
  const back = button(-1), next = button(1);
  bar.append(back, label, next);
  root.append(bar);
  function key(event) {
    if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return;
    if (cycle(event.code === 'ArrowLeft' ? -1 : 1)) event.preventDefault();
  }
  win?.addEventListener('keydown', key);

  function select({ me, players, room, coop, phase, paused }) {
    candidates.length = 0;
    if (me?.alive) standing = coop;
    const self = coop?.self;
    // A death snapshot can precede the downed state. Wait for the server
    // to end the rescue window, even if the local timer has reached zero.
    if (phase !== 'live' || paused || !me || me.alive || !self || !room || coop.round !== room.round ||
        standing === coop || (!self.spectator && self.down !== 0)) {
      selected = null;
      return null;
    }
    const roster = room.players;
    const ally = p => p?.connected && p.team === me.team;
    if (!ally(me) || !ally(roster?.find(p => p.id === me.id))) return null;
    for (const p of players) {
      if (p.id !== me.id && p.alive && ally(p) && ally(roster.find(member => member.id === p.id))) candidates.push(p);
    }
    const target = candidates.find(p => p.id === selected) ?? candidates[0];
    selected = target?.id;
    return target ?? null;
  }
  function show(watching, state) {
    if (!watching || selected == null) {
      if (!bar.hidden) {
        bar.hidden = true;
        delete root.dataset.spectating;
      }
      padMask = 3;
      return;
    }
    const id = String(selected);
    if (root.dataset.spectating !== id) root.dataset.spectating = id;
    if (bar.hidden) bar.hidden = false;
    const single = candidates.length < 2;
    if (back.disabled !== single) back.disabled = next.disabled = single;
    const input = device();
    const keys = input === 'gamepad' ? 'LB / RB' : input === 'touch' ? '切换队友' : '← / →';
    const name = state.room.players.find(p => p.id === selected)?.name || '队友';
    const text = '观战 · ' + name + (single ? '' : ' · ' + keys);
    if (label.textContent !== text) label.textContent = text;
    if (input !== 'gamepad' || single) { padMask = 3; return; }
    let pad;
    try { pad = win.navigator.getGamepads?.()?.find(p => p?.connected && p.mapping === 'standard'); }
    catch { return; }
    const mask = Number(!!pad?.buttons[4]?.pressed) + 2 * Number(!!pad?.buttons[5]?.pressed);
    const edge = mask & ~padMask;
    padMask = mask;
    if (edge === 1 || edge === 2) cycle(edge === 1 ? -1 : 1);
  }
  function reset() {
    selected = standing = null;
    candidates.length = 0;
    show(false);
  }
  return {
    select, show, reset,
    dispose() { reset(); win?.removeEventListener('keydown', key); bar.remove(); },
  };
}
