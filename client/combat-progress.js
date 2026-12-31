import { CAMO_CATALOG, legacyCamoUnlocked } from "./camo-catalog.js";
import { weaponCamoUnlocked } from "./weapon-challenges.js";
import { CAMO_CHALLENGE_WEAPONS, isKnownWeapon } from "./weapon-catalog.js";

const challengeFields = [
  ["ads", "adsKills"], ["hipfire", "hipfireKills"],
  ["longshot", "longshots"], ["multikill", "multikills"],
];

function checkChallenges(stats, challenge, strict) {
  for (const [flag, field] of challengeFields) {
    if ((strict ? challenge[flag] === true : challenge[flag]) && stats[field] === Number.MAX_SAFE_INTEGER)
      throw new RangeError("challenge counter overflow");
  }
}

function countChallenges(stats, challenge, strict) {
  let changed = false;
  for (const [flag, field] of challengeFields) {
    if (strict ? challenge[flag] === true : challenge[flag]) {
      stats[field]++;
      changed = true;
    }
  }
  return changed;
}

// Classic training has already credited the kill. Its separate challenge
// event requires boolean flags, while the combined kill accepts truthy flags.
export function recordCombatChallenge(profile, weapon, challenge) {
  if (!isKnownWeapon(weapon) || !challenge || typeof challenge !== "object") return false;
  checkChallenges(profile.weapons[weapon], challenge, true);
  return countChallenges(profile.weapons[weapon], challenge, true);
}

// The caller owns this normalized profile and persists it after the whole kill.
export function recordCombatKill(profile, weapon, head, delta = 1, challenge = null) {
  if (!Number.isSafeInteger(delta) || delta < 1 || !Number.isSafeInteger(profile.kills + delta))
    throw new RangeError("invalid kill count");
  if (!isKnownWeapon(weapon)) {
    profile.kills += delta;
    return [];
  }

  const stats = profile.weapons[weapon];
  if (delta === 1 && challenge) checkChallenges(stats, challenge, false);
  const challengeCamos = CAMO_CHALLENGE_WEAPONS.has(weapon);
  const unlocked = challengeCamos ? weaponCamoUnlocked : legacyCamoUnlocked;
  const locked = CAMO_CATALOG.filter(camo => !unlocked(profile, weapon, camo.id));

  // A counter gap identifies only the final weapon and headshot.
  profile.kills += delta;
  stats.kills++;
  if (head) stats.headshots++;
  const earned = locked.filter(camo => unlocked(profile, weapon, camo.id));

  // Kill and headshot rewards precede challenge rewards, even when the
  // latter appear earlier in the catalog.
  if (delta === 1 && challenge) {
    const changed = countChallenges(stats, challenge, false);
    if (changed && challengeCamos) {
      for (const camo of locked) {
        if (!earned.includes(camo) && unlocked(profile, weapon, camo.id)) earned.push(camo);
      }
    }
  }
  return earned;
}
