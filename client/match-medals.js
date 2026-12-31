// These are kill medals, not hit counts. A head impact can fail to kill,
// and each round can include uncredited substitutions on the same seat.
export function createMatchMedals(stat, { networked = true, classic = false } = {}) {
  const chains = new Map();
  let kills = 0, deaths = 0, streak = 0;
  function medal(name) {
    stat.medals[name] = (stat.medals[name] || 0) + 1;
  }
  // The first roster after a welcome can include eliminations by a temporary
  // bot. Keep earned medals, but do not start a chain with its eliminations.
  function baseline(seat) {
    if (!Number.isSafeInteger(seat?.deaths) || !Number.isSafeInteger(seat.kills)) return;
    if (seat.deaths > deaths) streak = 0;
    if (seat.deaths > deaths || seat.kills > kills) chains.clear();
    deaths = Math.max(deaths, seat.deaths);
    kills = Math.max(kills, seat.kills);
  }
  function elimination(e, id) {
    if (e.local) return;
    if (classic && e.type === 'k9' && e.action === 'destroyed' && e.killer === id) {
      medal('K9 DESTROYED');
      return;
    }
    if (e.type === 'zombie-hit') {
      if (e.attacker === id && e.kill) {
        if (e.head) medal('HEADSHOT');
        if (e.weapon === 'melee') medal('KNOCKOUT');
      }
      return;
    }
    if (e.type !== 'kill') return;
    if (e.victim === id) {
      deaths++;
      streak = 0;
      chains.clear();
      return;
    }
    if (e.killer !== id || !Number.isSafeInteger(e.kills) || e.kills <= kills) return;
    kills = e.kills;
    stat.streak = Math.max(stat.streak, ++streak);
    if (e.head) medal('HEADSHOT');
    if (classic && e.dive) medal('DIVE KILL');
    if (classic && e.weapon === 'k9') medal('K9 TAKEDOWN');
    else if (e.weapon === 'melee') medal('KNOCKOUT');
    else if (e.weapon === 'frag') medal('FRAGGED');
    else if (e.range >= 35) medal('LONGSHOT');
    else if (e.range < 3 && e.weapon !== 'shotgun') medal('POINT BLANK');
    if (streak === 5) medal('BLOODTHIRSTY');
    if (streak === 10) medal('MERCILESS');
    const chain = e.multikill ? (chains.get(e.weapon) ?? (networked ? 0 : 1)) + 1 : 1;
    chains.set(e.weapon, chain);
    if (chain > 1) medal(['DOUBLE KILL', 'TRIPLE KILL', 'FURY KILL', 'FRENZY KILL'][Math.min(3, chain - 2)]);
  }
  return { elimination, baseline, get streak() { return streak; } };
}
