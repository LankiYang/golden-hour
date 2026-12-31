const MAX_RANK = 55;
const TITLES = [
  "RECRUIT", "OPERATOR", "SPECIALIST", "SERGEANT", "LIEUTENANT", "CAPTAIN",
  "MAJOR", "COLONEL", "COMMANDER", "VANGUARD", "LEGEND",
];

export function xpForRank(rank) {
  const r = Math.max(1, Math.min(MAX_RANK, Math.floor(rank)));
  return 350 * (r - 1) * (r - 1) + 650 * (r - 1);
}

export function rankForXP(xp = 0) {
  const value = Math.max(0, Number(xp) || 0);
  let rank = 1;
  while (rank < MAX_RANK && value >= xpForRank(rank + 1)) rank++;
  return rank;
}

export function rankProgress(xp = 0) {
  if (!Number.isFinite(xp) || xp < 0 || xp > Number.MAX_SAFE_INTEGER) throw new RangeError("invalid rank XP");
  const rank = rankForXP(xp);
  const start = xpForRank(rank);
  const into = xp - start;
  // At the cap, keep counting XP while the progress bar stays full.
  const span = rank === MAX_RANK ? 1 : xpForRank(rank + 1) - start;
  const t = rank === MAX_RANK ? 1 : into / span;
  return { rank, into, span, t, title: TITLES[Math.floor((rank - 1) / 5)] };
}

function checkCounters({ xp, matches, wins }) {
  for (const value of [xp, matches, wins]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("invalid progress counter");
  }
  if (wins > matches) throw new RangeError("wins exceed matches");
}

// The caller owns the mutable profile and handles persistence after success.
export function awardCombatMatch(profile, score, won) {
  if (!Number.isFinite(score) || score < 0) throw new RangeError("invalid match score");
  if (typeof won !== "boolean") throw new TypeError("invalid match outcome");
  checkCounters(profile);
  const gained = Math.round(score + (won ? 600 : 250));
  const next = {
    xp: profile.xp + gained,
    matches: profile.matches + 1,
    wins: profile.wins + (won ? 1 : 0),
  };
  checkCounters(next);
  const before = rankProgress(profile.xp);
  const after = rankProgress(next.xp);
  Object.assign(profile, next);
  return { gained, before, after };
}
