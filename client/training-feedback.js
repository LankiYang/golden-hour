// A bearing is clockwise from world -Z. Camera yaw is positive to the left.
// Retain the source at impact, so walking or turning cannot reveal a moving
// attacker's new position. Grenade directions point away from the blast.
function bearing(x, z) {
  if (Number.isFinite(x) && Number.isFinite(z) && x * x + z * z > 1e-8)
    return Math.atan2(x, -z);
}

export function incomingBearing(e, me, players, zombies) {
  if (e.dir) {
    const angle = bearing(-e.dir[0], -e.dir[2]);
    if (angle !== undefined) return angle;
  }
  const infected = e.weapon === 'zombie';
  if (e.weapon === 'frag' || (!infected && e.attacker === me.id)) return;
  const attacker = (infected ? zombies : players)?.find(p => p.id === e.attacker);
  if (attacker) return bearing(attacker.x - me.x, attacker.z - me.z);
}

export function createTrainingFeedback() {
  const chains = new Map();
  const fx = { incoming: [], event, update, reset };
  let life, priority;
  function reset() {
    life = undefined;
    priority = 0;
    chains.clear();
    fx.incoming.length = 0;
    fx.hit = fx.wound = fx.notice = fx.chain = 0;
    fx.marker = '';
    fx.head = false;
  }
  function syncLife(me) {
    if (life === me.life) return;
    reset();
    life = me.life;
  }
  function mark(kind, head) {
    // Multiple pellets and blast targets may resolve in one host tick.
    // Don't let the final body hit erase a kill or headshot in that batch.
    const rank = kind === 'kill' ? 3 : head ? 2 : 1;
    if (rank < priority) return;
    priority = rank;
    fx.marker = kind;
    fx.head = !!head;
    fx.hit = kind === 'kill' ? .34 : head ? .23 : .18;
  }
  function event(e, me, state) {
    syncLife(me);
    if (e.type === 'k9' && e.killer === me.id) {
      if (e.action === 'hit' || e.action === 'destroyed') mark(e.action === 'hit' ? 'hit' : 'kill', false);
      return;
    }
    if (e.type === 'zombie-hit') {
      if (e.attacker !== me.id) return;
      mark(e.kill ? 'kill' : 'hit', e.head);
      if (e.kill) fx.notice = 1.15;
      return;
    }
    if (e.type === 'damage') {
      if (e.id === me.id) {
        fx.wound = .52;
        const angle = incomingBearing(e, me, state?.players, state?.zombies);
        if (angle === undefined) return;
        const index = fx.incoming.findIndex(a => a.id === e.attacker);
        if (index !== -1) fx.incoming.splice(index, 1);
        fx.incoming.unshift({ id: e.attacker, angle, remaining: .88 });
        if (fx.incoming.length > 3) fx.incoming.pop();
      } else if (e.attacker === me.id) mark('hit', e.head);
    } else if (e.type === 'kill') {
      if (e.victim === me.id) {
        chains.clear();
      } else if (e.killer === me.id) {
        mark('kill', e.head);
        // Go owns the four-second window independently for each weapon.
        fx.chain = e.multikill ? (chains.get(e.weapon) || 1) + 1 : 1;
        chains.set(e.weapon, fx.chain);
        fx.notice = 1.65;
      }
    }
  }
  function update(dt, me) {
    syncLife(me);
    priority = 0;
    fx.hit = Math.max(0, fx.hit - dt);
    fx.wound = Math.max(0, fx.wound - dt);
    fx.notice = Math.max(0, fx.notice - dt);
    for (const arc of fx.incoming) arc.remaining -= dt;
    while (fx.incoming.length && fx.incoming.at(-1).remaining <= 0) fx.incoming.pop();
  }
  reset();
  return fx;
}
